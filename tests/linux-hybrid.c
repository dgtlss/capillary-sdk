// Inspect the actual GTK hierarchy and signals from the shared hybrid fixture.
#include "linux/desktop.h"

static gboolean timeout(gpointer data) {
    g_error("Timed out waiting for the GTK window.");
}

static void check_window(Window *w, const char *mode) {
    Desktop *app = w->app;
    json_object_set_string_member(w->spec, "titlebar", mode);
    json_object_set_int_member(w->spec, "width", 480);
    json_object_set_int_member(w->spec, "height", 300);
    open_window(w);
    while (!w->ready || app->pending) g_main_context_iteration(NULL, TRUE);
    GtkWindow *window = GTK_WINDOW(w->widget);
    GtkWidget *header = gtk_window_get_titlebar(window);
    GtkWidget *query = g_hash_table_lookup(w->controls, "query");
    GtkWidget *toggle = g_hash_table_lookup(w->controls, "compact");
    GtkWidget *sort = g_hash_table_lookup(w->controls, "sort");
    GtkWidget *locked = g_hash_table_lookup(w->controls, "locked");
    g_assert_true(GTK_IS_SEARCH_ENTRY(query));
    g_assert_true(GTK_IS_CHECK_BUTTON(toggle));
    g_assert_true(GTK_IS_COMBO_BOX_TEXT(sort));
    g_assert_false(gtk_widget_is_sensitive(locked));
    g_assert_cmpint(gtk_window_get_decorated(window), ==, !g_str_equal(mode, "hidden"));
    if (g_str_equal(mode, "unified")) {
        g_assert_true(GTK_IS_HEADER_BAR(header));
        g_assert_true(gtk_widget_is_ancestor(query, header));
        g_assert_cmpstr(gtk_header_bar_get_title(GTK_HEADER_BAR(header)), ==, FIELD(w->spec, "title"));
        gtk_window_set_title(window, "Updated");
        g_assert_cmpstr(gtk_header_bar_get_title(GTK_HEADER_BAR(header)), ==, "Updated");
    } else g_assert_null(header);
    g_assert_cmpint(gtk_widget_get_allocated_width(GTK_WIDGET(w->view)), ==, 480);
    g_assert_cmpint(gtk_widget_get_allocated_height(GTK_WIDGET(w->view)), ==, 300);

    g_assert_false(gtk_widget_get_visible(w->settings));
    g_assert_true(gtk_accel_groups_activate(G_OBJECT(window), GDK_KEY_comma, GDK_CONTROL_MASK));
    g_assert_true(gtk_widget_get_visible(w->settings));
    g_assert_true(gtk_widget_is_ancestor(toggle, w->settings));
    g_assert_cmpstr(control_value(toggle), ==, "false");
    gtk_button_clicked(GTK_BUTTON(toggle));
    g_assert_cmpstr(control_value(toggle), ==, "true");
    g_assert_cmpuint(app->budget.count, ==, 1);
    gtk_button_clicked(GTK_BUTTON(locked));
    update_control(w, "compact", "false");
    update_control(w, "sort", "Date");
    update_control(w, "query", "Crème 🍎");
    g_assert_false(set_control_value(sort, "unknown"));
    g_assert_false(set_control_value(query, "two\nlines"));
    g_assert_cmpstr(control_value(toggle), ==, "false");
    g_assert_cmpstr(control_value(sort), ==, "Date");
    g_assert_cmpstr(control_value(query), ==, "Crème 🍎");
    g_assert_cmpuint(app->budget.count, ==, 1);
    gtk_window_close(GTK_WINDOW(w->settings));
    while (gtk_widget_get_visible(w->settings)) g_main_context_iteration(NULL, TRUE);
    g_assert_true(gtk_accel_groups_activate(G_OBJECT(window), GDK_KEY_comma, GDK_CONTROL_MASK));
    g_assert_cmpstr(control_value(sort), ==, "Date");
    gtk_widget_destroy(w->widget);
    g_assert_null(w->controls);
    g_assert_null(w->settings);
    while (app->pending) g_main_context_iteration(NULL, TRUE);
    g_assert_cmpuint(app->budget.count, ==, 0);
}

int main(int argc, char **argv) {
    gtk_init(&argc, &argv);
    Desktop app = { .count = 1, .root = "tests/hybrid/web" };
    cap_packet cfg;
    app.session = cap_create(&cfg);
    g_assert_true(app.session != 0);
    g_autoptr(JsonNode) config = json_from_string(cfg.data, NULL);
    cap_release(&cfg);
    app.config = json_node_get_object(config);
    app.metadata = json_object_new();
    g_assert_true(g_file_get_contents("renderer/bridge.js", &app.bridge, NULL, NULL));
    app.application = gtk_application_new(NULL, G_APPLICATION_NON_UNIQUE);
    g_assert_true(g_application_register(G_APPLICATION(app.application), NULL, NULL));
    app.context = webkit_web_context_new_ephemeral();
    register_assets(&app);
    app.worker = g_thread_pool_new(process_call, NULL, 1, TRUE, NULL);
    Window *w = &app.windows[0];
    w->app = &app;
    w->spec = json_array_get_object_element(json_object_get_array_member(app.config, "windows"), 0);
    w->id = FIELD(w->spec, "id");
    w->uri = CAP_ORIGIN "index.html";
    g_timeout_add_seconds(30, timeout, NULL);
    check_window(w, "unified");
    check_window(w, "standard");
    check_window(w, "hidden");
    g_thread_pool_free(app.worker, FALSE, TRUE);
    cap_destroy(app.session);
    json_object_unref(app.metadata);
    g_object_unref(app.application);
    g_object_unref(app.context);
    g_free(w->token);
    g_free(app.bridge);
    puts("Linux GTK hybrid control tests passed.");
}
