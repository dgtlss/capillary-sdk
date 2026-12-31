#include "desktop.h"
#if CAP_COMPUTE
#include "compute.h"
#endif

static gboolean trusted(Window *window, const char *uri) {
    if (!uri || !window->uri || !g_str_has_prefix(uri, window->uri)) return FALSE;
    char suffix = uri[strlen(window->uri)];
    return suffix == 0 || suffix == '#';
}

static gboolean policy(WebKitWebView *view, WebKitPolicyDecision *decision,
                       WebKitPolicyDecisionType type, Window *window) {
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
    if (type == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
        WebKitNavigationAction *action = webkit_navigation_policy_decision_get_navigation_action(
            WEBKIT_NAVIGATION_POLICY_DECISION(decision));
        WebKitURIRequest *request = webkit_navigation_action_get_request(action);
        const char *method = webkit_uri_request_get_http_method(request);
        g_debug("Capillary navigation %s %s", method ? method : "default", webkit_uri_request_get_uri(request));
        if (trusted(window, webkit_uri_request_get_uri(request)) &&
            (!method || g_str_equal(method, "GET"))) return FALSE;
    }
    webkit_policy_decision_ignore(decision);
    return TRUE;
}

static gboolean refuse(WebKitScriptMessageReply *reply, JSCValue *value, const char *json) {
    g_autoptr(JSCValue) result = jsc_value_new_string(jsc_value_get_context(value), json);
    webkit_script_message_reply_return_value(reply, result);
    return TRUE;
}

static gboolean message(WebKitUserContentManager *manager, JSCValue *value,
                        WebKitScriptMessageReply *reply, Window *window) {
    if (!window->view || !trusted(window, webkit_web_view_get_uri(window->view)) || !jsc_value_is_string(value))
        return refuse(reply, value, JSON_ERROR("forbidden", "Untrusted document."));
    g_autoptr(GBytes) input = jsc_value_to_string_as_bytes(value);
    gsize length;
    const char *data = g_bytes_get_data(input, &length);
    size_t prefix = strlen(window->token);
    // WebKitGTK supplies no sender frame with the message. Only the top-frame
    // bootstrap has this per-view token. Navigation is restricted separately.
    if (length <= prefix + 2 || length > CAP_MAX_REQUEST + prefix + 66 ||
        memchr(data, 0, length) || memcmp(data, window->token, prefix) || data[prefix] != '\n')
        return refuse(reply, value, JSON_ERROR("forbidden", "Invalid request envelope."));
    g_autofree char *name = g_strndup(data + prefix + 1, length - prefix - 1);
    char *divider = strchr(name, '\n');
    if (!divider || divider == name || (divider - name) > 64 || strlen(divider + 1) > CAP_MAX_REQUEST)
        return refuse(reply, value, JSON_ERROR("invalid_argument", "Invalid command."));
    *divider = 0;
#if CAP_DEV || CAP_TEST
    if (cap_diagnostic(window->id, name, divider + 1)) return refuse(reply, value, EMPTY_REPLY);
#endif
#if CAP_COMPUTE
    if (g_str_has_prefix(name, "cap.compute.")) {
        const char *key = cap_compute_name(name);
        JsonArray *names = json_object_get_array_member(window->spec, "compute");
        gboolean allowed = FALSE;
        for (guint i = 0; key && names && i < json_array_get_length(names); i++)
            if (g_str_equal(key, json_array_get_string_element(names, i))) allowed = TRUE;
        g_autofree char *resources = NULL;
#if CAP_TASKS && CAP_BUFFERS
        if (allowed && g_str_equal(key, "sumBytes")) {
            g_autofree char *exe = g_file_read_link("/proc/self/exe", NULL);
            g_autofree char *base = exe ? g_path_get_dirname(exe) : NULL;
            if (base) resources = g_build_filename(base, "resources", NULL);
        }
#endif
        char *result = cap_compute_request_from(window, name, divider + 1, allowed, window->id, resources);
        refuse(reply, value, result ? result : JSON_ERROR("runtime", "Compute unavailable."));
        free(result);
        return TRUE;
    }
#endif
    if (window->pending >= CAP_MAX_PENDING || !cap_reserve(&window->app->budget, strlen(divider + 1)))
        return refuse(reply, value, JSON_ERROR("busy", "Too many pending commands."));
    send_call(window->app, window, CAP_INVOKE, name, divider + 1, jsc_value_get_context(value), reply);
    return TRUE;
}

void emit_event(Window *w, const char *name, const char *payload) {
    if (!w->view || !trusted(w, webkit_web_view_get_uri(w->view))) return;
    GVariantDict args;
    g_variant_dict_init(&args, NULL);
    g_variant_dict_insert(&args, "eventName", "s", name);
    g_variant_dict_insert(&args, "eventJSON", "s", payload);
    g_autoptr(GVariant) values = g_variant_ref_sink(g_variant_dict_end(&args));
    webkit_web_view_call_async_javascript_function(w->view,
        "globalThis.__capillaryDeliver(eventName, eventJSON)", -1, values, NULL, NULL, NULL, NULL, NULL);
}

static void loaded(WebKitWebView *view, WebKitLoadEvent event, Window *window) {
    g_debug("Capillary navigation event %d in %s", event, window->id);
    if (event == WEBKIT_LOAD_STARTED) {
#if CAP_COMPUTE
        cap_compute_forget(window);
#endif
        window->ready = FALSE;
        window->generation++;
    }
    if (event != WEBKIT_LOAD_FINISHED || !trusted(window, webkit_web_view_get_uri(view))) return;
    window->ready = TRUE;
#if CAP_DEV
    g_printerr("Capillary ready: %s\n", window->id);
#endif
    send_call(window->app, window, CAP_READY, "", "null", NULL, NULL);
#if CAP_TEST
    smoke_ready(window);
#endif
}

static gboolean permission(WebKitWebView *view, WebKitPermissionRequest *request, Window *w) {
    webkit_permission_request_deny(request);
    return TRUE;
}

static gboolean file_picker(WebKitWebView *view, WebKitFileChooserRequest *request, Window *w) {
    webkit_file_chooser_request_cancel(request);
    return TRUE;
}

static void crashed(WebKitWebView *view, WebKitWebProcessTerminationReason reason, Window *w) {
    w->ready = FALSE;
    if (w->retried) {
        g_printerr("Capillary: content process repeatedly stopped in %s.\n", w->id);
        if (w->widget) gtk_window_close(GTK_WINDOW(w->widget));
    } else {
        w->retried = TRUE;
        webkit_web_view_reload(view);
    }
}

static gboolean focus(GtkWidget *widget, GdkEventFocus *event, Window *w) {
    send_call(w->app, w, event->in ? CAP_FOCUSED : CAP_BLURRED, "", "null", NULL, NULL);
    return FALSE;
}

static void closed(GtkWidget *widget, Window *w) {
#if CAP_COMPUTE
    cap_compute_forget(w);
#endif
    w->generation++;
    w->ready = FALSE;
    WebKitUserContentManager *manager = webkit_web_view_get_user_content_manager(w->view);
    g_signal_handlers_disconnect_by_data(manager, w);
    g_signal_handlers_disconnect_by_data(w->view, w);
#if CAP_HYBRID
    g_clear_pointer(&w->controls, g_hash_table_unref);
    w->settings = NULL;
#endif
    w->widget = NULL;
    w->view = NULL;
    send_call(w->app, w, CAP_CLOSED, "", "null", NULL, NULL);
}

void open_window(Window *w) {
    if (w->widget) { gtk_window_present(GTK_WINDOW(w->widget)); return; }
    Desktop *app = w->app;
    w->generation++;
    w->widget = gtk_application_window_new(app->application);
    w->retried = FALSE;
    GtkWindow *window = GTK_WINDOW(w->widget);
    gtk_window_set_title(window, FIELD(w->spec, "title"));
    gtk_window_set_resizable(window, FLAG(w->spec, "resizable"));
    GtkWidget *box = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
    gtk_container_add(GTK_CONTAINER(window), box);
    GtkWidget *menu = install_menu(w, box);

    g_autoptr(WebKitUserContentManager) manager = webkit_user_content_manager_new();
#if CAP_TEST
    smoke_install(manager, w);
#endif
    g_signal_connect(manager, "script-message-with-reply-received::capillary", G_CALLBACK(message), w);
    webkit_user_content_manager_register_script_message_handler_with_reply(manager, "capillary", NULL);
    g_free(w->token);
    w->token = g_uuid_string_random();
    g_autofree char *info = json_to_string(json_object_get_member(w->spec, "id"), FALSE);
    g_autoptr(JsonNode) node = json_node_new(JSON_NODE_OBJECT);
    json_node_set_object(node, app->metadata);
    g_autofree char *meta = json_to_string(node, FALSE);
    g_autofree char *source = g_strdup_printf("%s\n({app:%s,window:%s,token:'%s'});", app->bridge, meta, info, w->token);
    WebKitUserScript *script = webkit_user_script_new(source, WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
        WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, NULL, NULL);
    webkit_user_content_manager_add_script(manager, script);
    webkit_user_script_unref(script);
    w->view = g_object_new(WEBKIT_TYPE_WEB_VIEW, "web-context", app->context, "user-content-manager", manager, NULL);
    WebKitSettings *settings = webkit_web_view_get_settings(w->view);
    webkit_settings_set_javascript_can_open_windows_automatically(settings, FALSE);
    webkit_settings_set_enable_developer_extras(settings, CAP_DEV);
    g_signal_connect(w->view, "decide-policy", G_CALLBACK(policy), w);
    g_signal_connect(w->view, "load-changed", G_CALLBACK(loaded), w);
    g_signal_connect(w->view, "web-process-terminated", G_CALLBACK(crashed), w);
    g_signal_connect(w->view, "permission-request", G_CALLBACK(permission), w);
    g_signal_connect(w->view, "run-file-chooser", G_CALLBACK(file_picker), w);
    g_signal_connect(w->widget, "focus-in-event", G_CALLBACK(focus), w);
    g_signal_connect(w->widget, "focus-out-event", G_CALLBACK(focus), w);
    g_signal_connect(w->widget, "destroy", G_CALLBACK(closed), w);
    int width = NUMBER(w->spec, "width"), height = NUMBER(w->spec, "height");
    int min_width = NUMBER(w->spec, "min_width"), min_height = NUMBER(w->spec, "min_height");
#if CAP_TEST
    if (g_getenv("CAP_TEST_MINIMUM")) { width = min_width; height = min_height; }
#endif
    gtk_widget_set_size_request(GTK_WIDGET(w->view), min_width, min_height);
#if CAP_HYBRID
    install_controls(w, box, &width, &height);
#else
    gtk_box_pack_start(GTK_BOX(box), GTK_WIDGET(w->view), TRUE, TRUE, 0);
#endif
    // The Blood dimensions describe the webview. GTK places its menu inside
    // the client area, and its height varies with the theme and font scaling.
    gtk_widget_show_all(box);
    int menu_height = 0;
    gtk_widget_get_preferred_height_for_width(menu, width, NULL, &menu_height);
    gtk_window_set_default_size(window, width, height + menu_height);
    gtk_widget_show_all(w->widget);
    gtk_widget_grab_focus(GTK_WIDGET(w->view));
    webkit_web_view_load_uri(w->view, w->uri);
}
