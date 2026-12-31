#include "desktop.h"

static GtkClipboard *clipboard(void) {
#if CAP_TEST
    return gtk_clipboard_get(gdk_atom_intern_static_string("CAPILLARY_TEST_CLIPBOARD"));
#else
    return gtk_clipboard_get(GDK_SELECTION_CLIPBOARD);
#endif
}

static void clipboard_text(GtkClipboard *board, const gchar *text, gpointer data) {
    Call *call = data;
    if (text && strlen(text) > CAP_TEXT_LIMIT) {
        deliver(call, JSON_ERROR("too_large", "Clipboard text exceeds 1 MiB."));
        return;
    }
    g_autofree char *reply = ok_text(text);
    deliver(call, reply);
}

static gboolean is_save(Call *call) {
    return g_str_equal(call->name, "cap.dialog.saveText");
}

static gboolean is_confirm(Call *call) {
    return g_str_equal(call->name, "cap.dialog.confirm");
}

static void file_operation(GTask *task, gpointer object, gpointer path, GCancellable *cancel) {
    Call *call = g_async_result_get_user_data(G_ASYNC_RESULT(task));
    char *reply;
    if (is_save(call)) {
        JsonObject *op = json_node_get_object(call->packet);
        gboolean ok = g_file_set_contents_full(path, FIELD(op, "text"), -1,
                                               G_FILE_SET_CONTENTS_CONSISTENT, 0600, NULL);
        reply = g_strdup(ok ? "{\"ok\":true,\"value\":true}" : JSON_ERROR("write", "Could not save this file."));
    } else {
        size_t size;
        char *data = cap_read_text(path, &size);
        if (data && g_utf8_validate(data, size, NULL)) {
            g_autofree char *base = g_filename_display_basename(path);
            g_autofree char *name = quoted(base);
            g_autofree char *text = quoted(data);
            reply = g_strdup_printf("{\"ok\":true,\"value\":{\"name\":%s,\"text\":%s}}", name, text);
        } else reply = g_strdup(JSON_ERROR("read", "Choose a UTF-8 text file up to 1 MiB."));
        free(data);
    }
    g_task_return_pointer(task, reply, g_free);
}

static void file_done(GObject *object, GAsyncResult *result, gpointer data) {
    g_autofree char *reply = g_task_propagate_pointer(G_TASK(result), NULL);
    deliver(data, reply);
}

static void selected_file(Call *call, char *path) {
    if (g_str_equal(call->name, "cap.dialog.importFile")) {
        if (path && g_utf8_validate(path, -1, NULL)) {
            g_autofree char *escaped = quoted(path);
            g_autofree char *paths = g_strdup_printf("[%s]", escaped);
            send_call(call->app, call->source, CAP_ACTIVATED, "import", paths, NULL, NULL);
            deliver(call, "{\"ok\":true,\"value\":true}");
        } else deliver(call, JSON_ERROR("read", "Invalid file path."));
        g_free(path);
        return;
    }
    g_autoptr(GTask) task = g_task_new(NULL, NULL, file_done, call);
    g_task_set_task_data(task, path, g_free);
    g_task_run_in_thread(task, file_operation);
}

static void cancel_dialog(Call *call) {
    call->source->panel = NULL;
    deliver(call, (is_save(call) || is_confirm(call)) ? "{\"ok\":true,\"value\":false}" : EMPTY_REPLY);
}

static void dialog_closed(GtkWidget *dialog, gpointer data) {
    Call *call = g_object_steal_data(G_OBJECT(dialog), "call");
    if (call) cancel_dialog(call);
}

static void dialog_response(GtkDialog *dialog, gint response, gpointer data) {
    Call *call = g_object_steal_data(G_OBJECT(dialog), "call");
    if (!call) return;
    call->source->panel = NULL;
    if (GTK_IS_MESSAGE_DIALOG(dialog)) {
        gtk_widget_destroy(GTK_WIDGET(dialog));
        if (response != GTK_RESPONSE_ACCEPT) cancel_dialog(call);
        else deliver(call, is_confirm(call) ? "{\"ok\":true,\"value\":true}" : EMPTY_REPLY);
        return;
    }
    char *path = response == GTK_RESPONSE_ACCEPT ? gtk_file_chooser_get_filename(GTK_FILE_CHOOSER(dialog)) : NULL;
    gtk_widget_destroy(GTK_WIDGET(dialog));
    if (!path) { cancel_dialog(call); return; }
    selected_file(call, path);
}

static GtkWidget *message_panel(Call *call, JsonObject *op) {
    gboolean confirm = is_confirm(call);
    GtkWidget *widget = gtk_message_dialog_new(GTK_WINDOW(call->source->widget), 0,
        confirm ? GTK_MESSAGE_QUESTION : GTK_MESSAGE_INFO, GTK_BUTTONS_NONE, "%s", FIELD(op, "key"));
    gtk_message_dialog_format_secondary_text(GTK_MESSAGE_DIALOG(widget), "%s", FIELD(op, "text"));
    if (confirm) gtk_dialog_add_button(GTK_DIALOG(widget), "_Cancel", GTK_RESPONSE_CANCEL);
    GtkWidget *accept = gtk_button_new_with_label(FIELD(op, "accept"));
    gtk_widget_set_can_default(accept, TRUE);
    gtk_widget_show(accept);
    gtk_dialog_add_action_widget(GTK_DIALOG(widget), accept, GTK_RESPONSE_ACCEPT);
    gtk_dialog_set_default_response(GTK_DIALOG(widget), GTK_RESPONSE_ACCEPT);
    return widget;
}

static GtkWidget *file_panel(Call *call, JsonObject *op) {
#if CAP_TEST
    if (call->source->use_test_file) {
        call->source->use_test_file = FALSE;
        selected_file(call, g_build_filename(g_getenv("CAP_TEST_DIR"), "document.txt", NULL));
        return NULL;
    }
#endif
    gboolean save = is_save(call);
    GtkWidget *widget = gtk_file_chooser_dialog_new(save ? "Save Text" : "Open File",
        GTK_WINDOW(call->source->widget), save ? GTK_FILE_CHOOSER_ACTION_SAVE : GTK_FILE_CHOOSER_ACTION_OPEN,
        "_Cancel", GTK_RESPONSE_CANCEL, save ? "_Save" : "_Open", GTK_RESPONSE_ACCEPT, NULL);
#if CAP_TEST
    gtk_file_chooser_set_current_folder(GTK_FILE_CHOOSER(widget), g_getenv("CAP_TEST_DIR"));
#endif
    if (save) {
        gtk_file_chooser_set_current_name(GTK_FILE_CHOOSER(widget), FIELD(op, "key"));
        gtk_file_chooser_set_do_overwrite_confirmation(GTK_FILE_CHOOSER(widget), TRUE);
    }
    return widget;
}

static void dialog(Call *call, JsonObject *op) {
    if (call->source->panel) { deliver(call, JSON_ERROR("busy", "Finish the current dialog first.")); return; }
    gboolean message = is_confirm(call) || g_str_equal(call->name, "cap.dialog.message");
    GtkWidget *widget = message ? message_panel(call, op) : file_panel(call, op);
    if (!widget) return;
    call->source->panel = widget;
    gtk_window_set_destroy_with_parent(GTK_WINDOW(widget), TRUE);
    gtk_window_set_modal(GTK_WINDOW(widget), TRUE);
    g_object_set_data(G_OBJECT(widget), "call", call);
    g_signal_connect(widget, "response", G_CALLBACK(dialog_response), NULL);
    g_signal_connect(widget, "destroy", G_CALLBACK(dialog_closed), NULL);
    gtk_widget_show(widget);
}

void perform_native(Call *call, JsonObject *op) {
    const char *method = FIELD(op, "method");
    GtkWindow *w = GTK_WINDOW(call->source->widget);
    if (g_str_equal(method, "cap.window.title")) gtk_window_set_title(w, FIELD(op, "text"));
#if CAP_PRESENCE
    else if (g_str_equal(method, "cap.presence.available") || g_str_equal(method, "cap.presence.verify")) {
        deliver(call, "{\"ok\":true,\"value\":false}");
        return;
    }
#endif
    else if (g_str_equal(method, "cap.window.minimize")) gtk_window_iconify(w);
    else if (g_str_equal(method, "cap.window.zoom")) {
        if (gtk_window_is_maximized(w)) gtk_window_unmaximize(w);
        else gtk_window_maximize(w);
    } else if (g_str_equal(method, "cap.window.close")) {
        deliver(call, EMPTY_REPLY);
        gtk_window_close(w);
        return;
    } else if (g_str_equal(method, "cap.notifications.show")) {
        Desktop *app = call->app;
        if (!app->desktop || !json_object_has_member(app->desktop, "notifications") || !FLAG(app->desktop, "notifications")) {
            deliver(call, JSON_ERROR("forbidden", "Notifications disabled."));
            return;
        }
#if !CAP_TEST
        g_autoptr(GNotification) note = g_notification_new(FIELD(op, "key"));
        g_notification_set_body(note, FIELD(op, "text"));
        if (g_action_map_lookup_action(G_ACTION_MAP(app->application), "notification"))
            g_notification_set_default_action(note, "app.notification");
        g_application_send_notification(G_APPLICATION(app->application), NULL, note);
#endif
    } else if (g_str_equal(method, "cap.clipboard.read")) {
        gtk_clipboard_request_text(clipboard(), clipboard_text, call);
        return;
    } else if (g_str_equal(method, "cap.clipboard.write")) {
        GtkClipboard *board = clipboard();
        gtk_clipboard_set_text(board, FIELD(op, "text"), -1);
        gtk_clipboard_set_can_store(board, NULL, 0);
    } else if (g_str_equal(method, "cap.dialog.saveText") || g_str_equal(method, "cap.dialog.openText") ||
               g_str_equal(method, "cap.dialog.importFile") || g_str_equal(method, "cap.dialog.confirm") || g_str_equal(method, "cap.dialog.message")) {
        dialog(call, op);
        return;
    } else {
        deliver(call, JSON_ERROR("forbidden", "Unsupported native operation."));
        return;
    }
    deliver(call, EMPTY_REPLY);
}
