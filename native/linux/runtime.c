#include "desktop.h"

gchar *quoted(const char *text) {
    g_autoptr(JsonNode) node = json_node_new(JSON_NODE_VALUE);
    json_node_set_string(node, text);
    return json_to_string(node, FALSE);
}

gchar *ok_text(const char *value) {
    if (!value) return g_strdup(EMPTY_REPLY);
    g_autofree gchar *escaped = quoted(value);
    return g_strdup_printf("{\"ok\":true,\"value\":%s}", escaped);
}

static Window *lookup(Desktop *app, const char *id) {
    for (guint i = 0; i < app->count; ++i)
        if (g_str_equal(app->windows[i].id, id)) return &app->windows[i];
    return NULL;
}

static void apply_effects(Desktop *app, JsonArray *effects) {
    for (guint i = 0; i < json_array_get_length(effects) && !app->closing; ++i) {
        JsonObject *action = json_array_get_object_element(effects, i);
        const char *op = FIELD(action, "op"), *id = FIELD(action, "window");
        Window *target = lookup(app, id);
        if (g_str_equal(op, "event") || g_str_equal(op, "broadcast")) {
            for (guint j = 0; j < app->count; ++j) {
                Window *w = &app->windows[j];
                if (w->ready && (g_str_equal(op, "broadcast") || w == target)) emit_event(w, FIELD(action, "name"), FIELD(action, "data"));
            }
        } else if (g_str_equal(op, "quit")) {
            app->closing = TRUE;
            g_application_quit(G_APPLICATION(app->application));
        } else if (target && g_str_equal(op, "open")) open_window(target);
        else if (target && target->widget) {
            if (g_str_equal(op, "title")) gtk_window_set_title(GTK_WINDOW(target->widget), FIELD(action, "data"));
#if CAP_HYBRID
            else if (g_str_equal(op, "control")) update_control(target, FIELD(action, "name"), FIELD(action, "data"));
#endif
            else if (g_str_equal(op, "close")) gtk_window_close(GTK_WINDOW(target->widget));
        }
    }
}

void deliver(Call *call, const char *response) {
    if (call->reply) {
        g_autoptr(JSCValue) result = jsc_value_new_string(call->context, response);
        webkit_script_message_reply_return_value(call->reply, result);
        webkit_script_message_reply_unref(call->reply);
        g_object_unref(call->context);
        call->source->pending--;
        cap_complete(&call->app->budget, strlen(call->json));
    }
#if CAP_HYBRID
    if (call->kind == CAP_CONTROL) cap_complete(&call->app->budget, strlen(call->json));
#endif
    if (call->kind == CAP_ACTIVATED) {
        cap_complete(&call->app->budget, strlen(call->json));
        if (g_str_equal(call->name, "background")) call->app->tick_pending = FALSE;
    }
    if (call->packet) json_node_unref(call->packet);
    g_free(call->response);
    g_free(call->name);
    g_free(call->json);
    call->app->pending--;
    g_free(call);
}

static gboolean finish_call(gpointer data) {
    Call *call = data;
    Desktop *app = call->app;
    if (app->closing || (call->source && !cap_accepts_result(call->kind, call->generation,
            call->source->generation, call->source->widget != NULL))) {
        deliver(call, JSON_ERROR("closed", "Window closed."));
        return G_SOURCE_REMOVE;
    }
    if (call->packet) {
        JsonObject *op = json_node_get_object(call->packet);
        if (json_object_has_member(op, "effects")) {
            apply_effects(app, json_object_get_array_member(op, "effects"));
            deliver(call, FIELD(op, "reply"));
        } else if (call->reply) perform_native(call, op);
        else deliver(call, EMPTY_REPLY);
    } else {
        deliver(call, call->response ? call->response : JSON_ERROR("runtime", "Blood handler failed."));
    }
    return G_SOURCE_REMOVE;
}

static gchar *storage(Desktop *app, JsonObject *op) {
    char *value = NULL;
    if (g_mkdir_with_parents(app->store, 0700) ||
        cap_store(app->store, FIELD(op, "method"), FIELD(op, "key"), FIELD(op, "text"), &value) ||
        (value && !g_utf8_validate(value, -1, NULL))) {
        free(value);
        return g_strdup(JSON_ERROR("storage", "Could not access app data."));
    }
    gchar *response = ok_text(value);
    free(value);
    return response;
}

// One worker orders all state changes. WebKit values stay on GTK's thread.
void process_call(gpointer data, gpointer unused) {
    Call *call = data;
    cap_packet result = cap_dispatch(call->app->session, call->kind,
        call->source ? call->source->id : "", call->name, call->json);
    if (result.data) {
        if (result.tag == CAP_REPLY) call->response = g_strdup(result.data);
        else {
            call->packet = json_from_string(result.data, NULL);
            if (call->packet && result.tag == CAP_NATIVE) {
                JsonObject *op = json_node_get_object(call->packet);
                if (g_str_has_prefix(FIELD(op, "method"), "cap.store.")) {
                    call->response = storage(call->app, op);
                    g_clear_pointer(&call->packet, json_node_unref);
                }
            }
        }
    }
    cap_release(&result);
    g_idle_add_full(G_PRIORITY_DEFAULT, finish_call, call, NULL);
}

void send_call(Desktop *app, Window *source, enum cap_kind kind, const char *name,
               const char *json, JSCContext *context, WebKitScriptMessageReply *reply) {
    if (app->closing) {
        if (reply) {
            cap_complete(&app->budget, strlen(json));
            webkit_script_message_reply_return_error_message(reply, "Application closing.");
        }
        return;
    }
#if CAP_HYBRID
    if (kind == CAP_CONTROL && !cap_reserve(&app->budget, strlen(json))) return;
#endif
    if (kind == CAP_ACTIVATED) {
        if (!cap_reserve(&app->budget, strlen(json))) return;
        if (g_str_equal(name, "background")) app->tick_pending = TRUE;
    }
    Call *call = g_new0(Call, 1);
    call->app = app;
    call->source = source;
    call->kind = kind;
    call->name = g_strdup(name);
    call->json = g_strdup(json);
    call->generation = source ? source->generation : 0;
    if (reply) {
        call->context = g_object_ref(context);
        call->reply = webkit_script_message_reply_ref(reply);
        source->pending++;
    }
    app->pending++;
    g_thread_pool_push(app->worker, call, NULL);
}
