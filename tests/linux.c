// Linked only by capillary smoke.
#include "linux/desktop.h"

static void fail(const char *reason) {
    g_printerr("WebKit smoke failed: %s\n", reason);
    exit(1);
}

static void completed(GObject *object, GAsyncResult *result, gpointer data) {
    Desktop *app = data;
    g_autoptr(GError) error = NULL;
    cairo_surface_t *surface = webkit_web_view_get_snapshot_finish(WEBKIT_WEB_VIEW(object), result, &error);
    if (!surface) fail(error->message);
    if (cairo_surface_write_to_png(surface, g_getenv("CAP_TEST_SNAPSHOT")) != CAIRO_STATUS_SUCCESS)
        fail("Could not write the webview snapshot.");
    cairo_surface_destroy(surface);
    g_application_quit(G_APPLICATION(app->application));
}

static gboolean snapshot(gpointer data) {
    Window *window = data;
    webkit_web_view_get_snapshot(window->view, WEBKIT_SNAPSHOT_REGION_VISIBLE, WEBKIT_SNAPSHOT_OPTIONS_NONE,
                                 NULL, completed, window->app);
    return G_SOURCE_REMOVE;
}

static double ready_ms;

static void reported(GObject *object, GAsyncResult *result, gpointer data) {
    Window *window = data;
    Desktop *app = window->app;
    g_autoptr(GError) error = NULL;
    g_autoptr(JSCValue) value = webkit_web_view_call_async_javascript_function_finish(WEBKIT_WEB_VIEW(object), result, &error);
    if (!value) fail(error ? error->message : "No result from script.");
    g_autofree char *result_json = jsc_value_to_json(value, 0);
    g_autoptr(JsonNode) node = json_from_string(result_json ? result_json : "null", NULL);
    if (!node) fail("Expected a JSON test result.");
    g_autoptr(JsonBuilder) report = json_builder_new();
    json_builder_begin_object(report);
    json_builder_set_member_name(report, "platform");
    json_builder_add_string_value(report, "linux");
    json_builder_set_member_name(report, "readyMs");
    json_builder_add_double_value(report, ready_ms);
    json_builder_set_member_name(report, "result");
    json_builder_add_value(report, json_node_ref(node));
    json_builder_set_member_name(report, "windows");
    json_builder_begin_array(report);
    for (guint i = 0; i < app->count; i++)
        if (app->windows[i].widget) json_builder_add_string_value(report, app->windows[i].id);
    json_builder_end_array(report);
    json_builder_end_object(report);
    g_autoptr(JsonNode) root = json_builder_get_root(report);
    g_autofree char *json = json_to_string(root, FALSE);
    g_autofree char *path = g_build_filename(g_getenv("CAP_TEST_DIR"), "result.json", NULL);
    if (!g_file_set_contents(path, json, -1, NULL)) fail("Could not write smoke result.");
    if (g_getenv("CAP_TEST_SNAPSHOT")) g_timeout_add(150, snapshot, window);
    else g_application_quit(G_APPLICATION(app->application));
}

void smoke_ready(Window *window) {
    static gboolean ran;
    if (ran || g_strcmp0(window->id, g_getenv("CAP_TEST_WINDOW"))) return;
    ran = TRUE;
    ready_ms = (g_get_monotonic_time() - window->app->started) / 1000.0;
    g_autofree char *body = NULL;
    if (!g_file_get_contents(g_getenv("CAP_TEST_SCRIPT"), &body, NULL, NULL)) fail("Could not read smoke script.");
    webkit_web_view_call_async_javascript_function(window->view, body, -1, NULL, NULL, NULL, NULL, reported, window);
}

typedef struct {
    WebKitScriptMessageReply *reply;
    JSCContext *context;
} TestResult;

static void test_value(WebKitScriptMessageReply *reply, JSCContext *context, const char *text) {
    g_autoptr(JSCValue) result = jsc_value_new_string(context, text);
    webkit_script_message_reply_return_value(reply, result);
}

static void element_result(GObject *object, GAsyncResult *result, gpointer data) {
    TestResult *pending = data;
    g_autoptr(GError) error = NULL;
    g_autoptr(JSCValue) value = webkit_web_view_call_async_javascript_function_finish(WEBKIT_WEB_VIEW(object), result, &error);
    if (value) {
        g_autofree char *text = jsc_value_to_string(value);
        test_value(pending->reply, pending->context, text);
    } else webkit_script_message_reply_return_error_message(pending->reply, error ? error->message : "Test read failed.");
    webkit_script_message_reply_unref(pending->reply);
    g_object_unref(pending->context);
    g_free(pending);
}

static gboolean test_action(WebKitUserContentManager *manager, JSCValue *value,
                            WebKitScriptMessageReply *reply, Window *source) {
    JSCContext *context = jsc_value_get_context(value);
    g_autofree char *json = jsc_value_to_json(value, 0);
    g_autoptr(JsonNode) node = json ? json_from_string(json, NULL) : NULL;
    JsonArray *args = node && JSON_NODE_HOLDS_ARRAY(node) ? json_node_get_array(node) : NULL;
    guint count = args ? json_array_get_length(args) : 0;
    guint expected = 3;
#if CAP_HYBRID
    if (count && json_node_get_value_type(json_array_get_element(args, 0)) == G_TYPE_STRING &&
        g_str_equal(json_array_get_string_element(args, 0), "control")) expected = 4;
#endif
    if (count != expected) {
        webkit_script_message_reply_return_error_message(reply, "Invalid test command.");
        return TRUE;
    }
    for (guint i = 0; i < count; ++i) {
        if (json_node_get_value_type(json_array_get_element(args, i)) != G_TYPE_STRING) {
            webkit_script_message_reply_return_error_message(reply, "Expected strings.");
            return TRUE;
        }
    }
    const char *op = json_array_get_string_element(args, 0);
    const char *id = json_array_get_string_element(args, 1);
    const char *selector = json_array_get_string_element(args, 2);
    if (g_str_equal(op, "shortcut")) {
        GdkModifierType modifiers = GDK_CONTROL_MASK;
        if (g_str_equal(selector, "shift")) modifiers |= GDK_SHIFT_MASK;
        if (strlen(id) == 1 && g_ascii_islower(*id) &&
            gtk_accel_groups_activate(G_OBJECT(source->widget), *id, modifiers))
            test_value(reply, context, "");
        else webkit_script_message_reply_return_error_message(reply, "Shortcut was not handled.");
        return TRUE;
    }
    if (g_str_equal(op, "menu")) {
        g_autofree char *key = g_strconcat("capillary-test-", id, NULL);
        GtkWidget *item = g_object_get_data(G_OBJECT(source->widget), key);
        if (item && *id != ':') {
            gtk_menu_item_activate(GTK_MENU_ITEM(item));
            test_value(reply, context, "");
        } else webkit_script_message_reply_return_error_message(reply, "Unknown menu item.");
        return TRUE;
    }
    Window *target = NULL;
    for (guint i = 0; i < source->app->count; ++i) {
        Window *other = &source->app->windows[i];
        if (g_str_equal(other->id, id)) target = other;
    }
    if (!target || !target->ready) {
        webkit_script_message_reply_return_error_message(reply, "Window is not ready.");
#if CAP_HYBRID
    } else if (g_str_equal(op, "control") || g_str_equal(op, "controlValue")) {
        GtkWidget *widget = g_hash_table_lookup(target->controls, selector);
        if (!widget) {
            webkit_script_message_reply_return_error_message(reply, "Unknown control.");
        } else if (g_str_equal(op, "controlValue")) {
            test_value(reply, context, control_value(widget));
        } else if (!gtk_widget_is_sensitive(widget)) {
            webkit_script_message_reply_return_error_message(reply, "Disabled control.");
        } else {
            const char *input = json_array_get_string_element(args, 3);
            if (GTK_IS_BUTTON(widget) && !*input) gtk_button_clicked(GTK_BUTTON(widget));
            else if (!set_control_value(widget, input)) {
                webkit_script_message_reply_return_error_message(reply, "Invalid control value.");
                return TRUE;
            }
            test_value(reply, context, "");
        }
#endif
    } else if (g_str_equal(op, "useTestFile")) {
        target->use_test_file = TRUE;
        test_value(reply, context, "");
    } else if (g_str_equal(op, "cancelDialog")) {
        gboolean open = target->panel && GTK_IS_FILE_CHOOSER_DIALOG(target->panel);
        if (open) gtk_dialog_response(GTK_DIALOG(target->panel), GTK_RESPONSE_CANCEL);
        test_value(reply, context, open ? "1" : "0");
    } else if (g_str_equal(op, "answer")) {
        gboolean open = target->panel && GTK_IS_MESSAGE_DIALOG(target->panel);
        gint response = g_str_equal(selector, "accept") ? GTK_RESPONSE_ACCEPT : GTK_RESPONSE_CANCEL;
        GtkWidget *button = open ? gtk_dialog_get_widget_for_response(GTK_DIALOG(target->panel), response) : NULL;
        if (button) gtk_button_clicked(GTK_BUTTON(button));
        test_value(reply, context, button ? "1" : "0");
    } else if (g_str_equal(op, "title")) {
        test_value(reply, context, gtk_window_get_title(GTK_WINDOW(target->widget)));
    } else if (g_str_equal(op, "size")) {
        GtkWidget *view = GTK_WIDGET(target->view);
        g_autofree char *size = g_strdup_printf("{\"width\":%d,\"height\":%d}",
            gtk_widget_get_allocated_width(view), gtk_widget_get_allocated_height(view));
        test_value(reply, context, size);
    } else if (g_str_equal(op, "close") && target != source) {
        gtk_widget_destroy(target->widget);
        test_value(reply, context, "");
    } else if (g_str_equal(op, "click") || g_str_equal(op, "read")) {
        GVariantDict dict;
        g_variant_dict_init(&dict, NULL);
        g_variant_dict_insert(&dict, "selector", "s", selector);
        g_variant_dict_insert(&dict, "operation", "s", op);
        g_autoptr(GVariant) values = g_variant_ref_sink(g_variant_dict_end(&dict));
        TestResult *pending = g_new0(TestResult, 1);
        pending->context = g_object_ref(context);
        pending->reply = webkit_script_message_reply_ref(reply);
        webkit_web_view_call_async_javascript_function(target->view,
            "const element = document.querySelector(selector); if (!element) throw Error('Missing element');"
            "if (operation === 'click') { element.click(); return ''; } return String(element.value ?? element.textContent);",
            -1, values, NULL, NULL, NULL, element_result, pending);
    } else webkit_script_message_reply_return_error_message(reply, "Unknown test command.");
    return TRUE;
}

void smoke_install(WebKitUserContentManager *manager, Window *window) {
    g_signal_connect(manager, "script-message-with-reply-received::capillaryTest", G_CALLBACK(test_action), window);
    webkit_user_content_manager_register_script_message_handler_with_reply(manager, "capillaryTest", NULL);
}
