#include "desktop.h"
#if CAP_COMPUTE
#include "compute.h"
#endif
#if CAP_DEV
#include <glib-unix.h>
#include <unistd.h>

static gboolean control(gint fd, GIOCondition condition, gpointer data) {
    Desktop *app = data;
    char buffer[32];
    ssize_t count = read(fd, buffer, sizeof buffer);
    if (count < 0 && errno == EINTR) return G_SOURCE_CONTINUE;
    if (count <= 0) {
        g_application_quit(G_APPLICATION(app->application));
        return G_SOURCE_REMOVE;
    }
    if (memchr(buffer, 'r', count)) {
        g_autofree gchar *parent = g_path_get_dirname(app->root);
        g_autofree gchar *path = g_build_filename(parent, "hot.json", NULL);
        g_autofree gchar *update = NULL;
        g_file_get_contents(path, &update, NULL, NULL);
        GVariantDict args;
        g_variant_dict_init(&args, NULL);
        if (update) g_variant_dict_insert(&args, "update", "s", update);
        g_autoptr(GVariant) values = g_variant_ref_sink(g_variant_dict_end(&args));
        for (guint i = 0; i < app->count; ++i) {
            Window *w = &app->windows[i];
            if (!w->view) continue;
            if (count > 1 || !update || !w->ready) { webkit_web_view_reload_bypass_cache(w->view); continue; }
            webkit_web_view_call_async_javascript_function(w->view,
                "if (globalThis.__capillaryReload) __capillaryReload(update); else location.reload()",
                -1, values, NULL, NULL, NULL, NULL, NULL);
        }
    }
    return G_SOURCE_CONTINUE;
}
#endif

static gboolean background_tick(gpointer data) {
    Desktop *app = data;
    if (app->closing || app->tick_pending) return G_SOURCE_CONTINUE;
    gboolean open = FALSE;
    for (guint i = 0; i < app->count; ++i)
        if (app->windows[i].widget) { open = TRUE; break; }
    g_autofree gchar *payload = g_strdup_printf("{\"intervalSeconds\":%u,\"windowsOpen\":%s}",
                                              app->tick_seconds, open ? "true" : "false");
    send_call(app, NULL, CAP_ACTIVATED, "background", payload, NULL, NULL);
    return G_SOURCE_CONTINUE;
}

static void prepare_for_sleep(GDBusConnection *bus, const gchar *sender, const gchar *path,
                              const gchar *interface, const gchar *signal, GVariant *parameters, gpointer data) {
    if (!g_variant_is_of_type(parameters, G_VARIANT_TYPE("(b)"))) return;
    gboolean sleeping;
    g_variant_get(parameters, "(b)", &sleeping);
    send_call(data, NULL, CAP_ACTIVATED, sleeping ? "suspend" : "resume", "null", NULL, NULL);
}

static void start_desktop(Desktop *app) {
    if (!app->desktop) return;
    if (json_object_has_member(app->desktop, "background")) {
        JsonObject *background = json_object_get_object_member(app->desktop, "background");
        gint64 seconds = NUMBER(background, "intervalSeconds");
        if (seconds >= 1 && seconds <= 86400) {
            app->tick_seconds = seconds;
            app->tick_timer = g_timeout_add_seconds(app->tick_seconds, background_tick, app);
        }
    }
    if (!json_object_has_member(app->desktop, "powerEvents") || !FLAG(app->desktop, "powerEvents")) return;
    app->system_bus = g_bus_get_sync(G_BUS_TYPE_SYSTEM, NULL, NULL);
    if (!app->system_bus) {
        g_printerr("Capillary: system bus unavailable for sleep events.\n");
        return;
    }
    app->power_subscription = g_dbus_connection_signal_subscribe(app->system_bus,
        "org.freedesktop.login1", "org.freedesktop.login1.Manager", "PrepareForSleep",
        "/org/freedesktop/login1", NULL, G_DBUS_SIGNAL_FLAGS_NONE, prepare_for_sleep, app, NULL);
}

static void activate(GtkApplication *application, Desktop *app) {
    if (!app->context) {
        app->context = webkit_web_context_new_ephemeral();
#if CAP_DEV
        if (g_getenv("CAP_DEV_ROOT")) g_unix_fd_add(STDIN_FILENO, G_IO_IN | G_IO_HUP, control, app);
#endif
        register_assets(app);
        g_autofree gchar *exe = g_file_read_link("/proc/self/exe", NULL);
        if (exe) {
            g_autofree gchar *base = g_path_get_dirname(exe);
            g_autofree gchar *icon = g_build_filename(base, "resources", "App.png", NULL);
            if (g_file_test(icon, G_FILE_TEST_IS_REGULAR)) gtk_window_set_default_icon_from_file(icon, NULL);
        }
        app->worker = g_thread_pool_new(process_call, NULL, 1, TRUE, NULL);
        if (!FLAG(app->config, "quit_on_last_close")) g_application_hold(G_APPLICATION(application));
        send_call(app, NULL, CAP_STARTED, "", "null", NULL, NULL);
        start_desktop(app);
    }
#if CAP_TEST
    const char *appearance = g_getenv("CAP_TEST_APPEARANCE");
    if (appearance) g_object_set(gtk_settings_get_default(), "gtk-application-prefer-dark-theme",
                                g_str_equal(appearance, "dark"), NULL);
#endif
    for (guint i = 0; i < app->count; ++i) {
        gboolean show = FLAG(app->windows[i].spec, "visible");
#if CAP_TEST
        show = show || !g_strcmp0(app->windows[i].id, g_getenv("CAP_TEST_WINDOW"));
#endif
        if (show) open_window(&app->windows[i]);
    }
}

static void notification_clicked(GSimpleAction *action, GVariant *parameter, gpointer data) {
    Desktop *app = data;
    if (app->closing) return;
    // A desktop notification can start a fresh process before its first activate.
    g_application_activate(G_APPLICATION(app->application));
    send_call(app, NULL, CAP_ACTIVATED, "notification", "null", NULL, NULL);
}

static void shutdown_app(Desktop *app) {
#if CAP_COMPUTE
    cap_compute_shutdown();
#endif
    app->closing = TRUE;
    if (app->tick_timer) g_source_remove(app->tick_timer);
    if (app->power_subscription)
        g_dbus_connection_signal_unsubscribe(app->system_bus, app->power_subscription);
    g_clear_object(&app->system_bus);
    for (guint i = 0; i < app->count; ++i) {
        if (app->windows[i].widget) gtk_widget_destroy(app->windows[i].widget);
    }
    if (app->worker) {
        g_thread_pool_free(app->worker, FALSE, TRUE);
        while (app->pending) g_main_context_iteration(NULL, TRUE);
        cap_packet final = cap_dispatch(app->session, CAP_QUITTING, "", "", "null");
        cap_release(&final);
    }
    cap_destroy(app->session);
    for (guint i = 0; i < app->count; ++i) {
        g_free(app->windows[i].uri);
        g_free(app->windows[i].token);
    }
    g_clear_object(&app->context);
    g_clear_object(&app->application);
    g_free(app->bridge);
    g_free(app->root);
    g_free(app->store);
}

int main(int argc, char **argv) {
    Desktop app = { .started = g_get_monotonic_time() };
    cap_packet cfg;
    app.session = cap_create(&cfg);
    if (!app.session) {
        g_printerr("Capillary: %s\n", cfg.data ? cfg.data : "could not start Blood");
        cap_release(&cfg);
        return 1;
    }
    if (argc == 2 && g_str_equal(argv[1], "--capillary-describe")) {
        puts(cfg.data);
        cap_release(&cfg);
        cap_destroy(app.session);
        return 0;
    }
    g_autoptr(JsonNode) config = json_from_string(cfg.data, NULL);
    cap_release(&cfg);
    g_autofree gchar *exe = g_file_read_link("/proc/self/exe", NULL);
    g_autofree gchar *base = g_path_get_dirname(exe ? exe : argv[0]);
    g_autofree gchar *meta_path = g_build_filename(base, "resources", "app.json", NULL);
    g_autofree gchar *bridge_path = g_build_filename(base, "resources", "bridge.js", NULL);
    g_autofree gchar *meta = NULL;
    if (!config || !g_file_get_contents(meta_path, &meta, NULL, NULL) ||
        !g_file_get_contents(bridge_path, &app.bridge, NULL, NULL)) {
        g_printerr("Capillary: missing app resources. Run capillary build.\n");
        cap_destroy(app.session);
        return 1;
    }
    g_autoptr(JsonNode) metadata = json_from_string(meta, NULL);
    if (!metadata) { cap_destroy(app.session); g_free(app.bridge); return 1; }
    app.config = json_node_get_object(config);
    app.metadata = json_node_get_object(metadata);
    app.root = g_build_filename(base, "resources", "web", NULL);
    const char *id = FIELD(app.metadata, "id");
    app.store = g_build_filename(g_get_user_data_dir(), id, "Store", NULL);
    GApplicationFlags flags = 0;
#if CAP_DEV
    flags |= G_APPLICATION_NON_UNIQUE;
    if (g_getenv("CAP_DEV_ROOT")) {
        g_free(app.root);
        app.root = g_strdup(g_getenv("CAP_DEV_ROOT"));
    }
#endif
#if CAP_TEST
    flags |= G_APPLICATION_NON_UNIQUE;
    g_free(app.store);
    app.store = g_build_filename(g_getenv("CAP_TEST_DIR"), "Store", NULL);
#endif
    g_set_application_name(FIELD(app.metadata, "name"));
    app.application = gtk_application_new(id, flags);
    if (json_object_has_member(app.metadata, "desktop"))
        app.desktop = json_object_get_object_member(app.metadata, "desktop");
    if (app.desktop && json_object_has_member(app.desktop, "notifications") && FLAG(app.desktop, "notifications") &&
        json_object_has_member(app.desktop, "notificationClicks") && FLAG(app.desktop, "notificationClicks")) {
        g_autoptr(GSimpleAction) action = g_simple_action_new("notification", NULL);
        g_signal_connect(action, "activate", G_CALLBACK(notification_clicked), &app);
        g_action_map_add_action(G_ACTION_MAP(app.application), G_ACTION(action));
    }
    JsonArray *windows = json_object_get_array_member(app.config, "windows");
    app.count = json_array_get_length(windows);
    g_assert(app.count <= G_N_ELEMENTS(app.windows));
    for (guint i = 0; i < app.count; ++i) {
        Window *w = &app.windows[i];
        w->app = &app;
        w->spec = json_array_get_object_element(windows, i);
        w->id = FIELD(w->spec, "id");
        g_autofree gchar *page = g_uri_escape_string(FIELD(w->spec, "page"), "/", FALSE);
        w->uri = g_strconcat(CAP_ORIGIN, page, NULL);
    }
    g_signal_connect(app.application, "activate", G_CALLBACK(activate), &app);
    int status = g_application_run(G_APPLICATION(app.application), argc, argv);
    shutdown_app(&app);
    return status;
}
