#include "desktop.h"

static void menu_action(GtkMenuItem *item, Window *w) {
    const char *id = g_object_get_data(G_OBJECT(item), "command");
    if (g_str_equal(id, ":quit")) g_application_quit(G_APPLICATION(w->app->application));
    else if (g_str_equal(id, ":close")) gtk_window_close(GTK_WINDOW(w->widget));
#if CAP_HYBRID
    else if (g_str_equal(id, ":settings")) gtk_window_present(GTK_WINDOW(w->settings));
    else if (*id == ':' && GTK_IS_EDITABLE(gtk_window_get_focus(GTK_WINDOW(w->widget)))) {
        GtkEditable *entry = GTK_EDITABLE(gtk_window_get_focus(GTK_WINDOW(w->widget)));
        if (g_str_equal(id, ":Cut")) gtk_editable_cut_clipboard(entry);
        else if (g_str_equal(id, ":Copy")) gtk_editable_copy_clipboard(entry);
        else if (g_str_equal(id, ":Paste")) gtk_editable_paste_clipboard(entry);
        else if (g_str_equal(id, ":SelectAll")) gtk_editable_select_region(entry, 0, -1);
    }
#endif
    else if (*id == ':') webkit_web_view_execute_editing_command(w->view, id + 1);
    else send_call(w->app, w, CAP_MENU, id, "null", NULL, NULL);
}

static GtkWidget *submenu(GtkWidget *bar, GHashTable *menus, const char *name) {
    GtkWidget *menu = g_hash_table_lookup(menus, name);
    if (menu) return menu;
    menu = gtk_menu_new();
    GtkWidget *top = gtk_menu_item_new_with_label(name);
    gtk_menu_item_set_submenu(GTK_MENU_ITEM(top), menu);
    gtk_menu_shell_append(GTK_MENU_SHELL(bar), top);
    g_hash_table_insert(menus, (gpointer)name, menu);
    return menu;
}

static void item(Window *w, GtkAccelGroup *accel, GtkWidget *menu, const char *label, const char *id, char key, gboolean shift) {
    GtkWidget *button = gtk_menu_item_new_with_label(label);
    g_object_set_data(G_OBJECT(button), "command", (gpointer)id);
#if CAP_TEST
    g_autofree char *test_key = g_strconcat("capillary-test-", id, NULL);
    g_object_set_data(G_OBJECT(w->widget), test_key, button);
#endif
    g_signal_connect(button, "activate", G_CALLBACK(menu_action), w);
    gtk_menu_shell_append(GTK_MENU_SHELL(menu), button);
    if (key) gtk_widget_add_accelerator(button, "activate", accel, key,
        GDK_CONTROL_MASK | (shift ? GDK_SHIFT_MASK : 0), GTK_ACCEL_VISIBLE);
}

GtkWidget *install_menu(Window *w, GtkWidget *box) {
    GtkWidget *bar = gtk_menu_bar_new();
    gtk_box_pack_start(GTK_BOX(box), bar, FALSE, FALSE, 0);
    g_autoptr(GtkAccelGroup) accel = gtk_accel_group_new();
    gtk_window_add_accel_group(GTK_WINDOW(w->widget), accel);
    g_autoptr(GHashTable) menus = g_hash_table_new(g_str_hash, g_str_equal);
    GtkWidget *file = submenu(bar, menus, "File");
    JsonArray *actions = json_object_get_array_member(w->app->config, "menu");
    for (guint i = 0; i < json_array_get_length(actions); ++i) {
        JsonObject *action = json_array_get_object_element(actions, i);
        item(w, accel, submenu(bar, menus, FIELD(action, "menu")), FIELD(action, "label"),
             FIELD(action, "id"), *FIELD(action, "key"), FLAG(action, "shift"));
    }
#if CAP_HYBRID
    if (json_array_get_length(json_object_get_array_member(w->spec, "settings")))
        item(w, accel, file, "Settings…", ":settings", ',', FALSE);
#endif
    item(w, accel, file, "Close Window", ":close", 'w', FALSE);
    item(w, accel, file, "Quit", ":quit", 'q', FALSE);
    GtkWidget *edit = submenu(bar, menus, "Edit");
    item(w, accel, edit, "Undo", ":Undo", 'z', FALSE);
    item(w, accel, edit, "Redo", ":Redo", 'z', TRUE);
    item(w, accel, edit, "Cut", ":Cut", 'x', FALSE);
    item(w, accel, edit, "Copy", ":Copy", 'c', FALSE);
    item(w, accel, edit, "Paste", ":Paste", 'v', FALSE);
    item(w, accel, edit, "Select All", ":SelectAll", 'a', FALSE);
    return bar;
}
