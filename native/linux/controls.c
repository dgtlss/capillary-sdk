#include "desktop.h"

#if CAP_HYBRID
const char *control_value(GtkWidget *widget) {
    if (GTK_IS_ENTRY(widget)) return gtk_entry_get_text(GTK_ENTRY(widget));
    if (GTK_IS_TOGGLE_BUTTON(widget)) return gtk_toggle_button_get_active(GTK_TOGGLE_BUTTON(widget)) ? "true" : "false";
    if (GTK_IS_COMBO_BOX(widget)) {
        const char *item = gtk_combo_box_get_active_id(GTK_COMBO_BOX(widget));
        return item ? item : "";
    }
    return "";
}

static gboolean valid_text(const char *text, gsize length, gsize used) {
    return used + length <= 4096 && !memchr(text, '\r', length) && !memchr(text, '\n', length);
}

// GTK's max-length counts characters. The Blood contract counts UTF-8 bytes.
static void inserting(GtkEntry *entry, const char *text, gint length, gint *position, gpointer data) {
    if (!valid_text(text, length < 0 ? strlen(text) : length, strlen(gtk_entry_get_text(entry))))
        g_signal_stop_emission_by_name(entry, "insert-text");
}

gboolean set_control_value(GtkWidget *widget, const char *value) {
    if (GTK_IS_ENTRY(widget)) {
        if (!valid_text(value, strlen(value), 0)) return FALSE;
        gtk_entry_set_text(GTK_ENTRY(widget), value);
    } else if (GTK_IS_TOGGLE_BUTTON(widget)) {
        if (!g_str_equal(value, "true") && !g_str_equal(value, "false")) return FALSE;
        gtk_toggle_button_set_active(GTK_TOGGLE_BUTTON(widget), g_str_equal(value, "true"));
    } else if (GTK_IS_COMBO_BOX(widget)) return gtk_combo_box_set_active_id(GTK_COMBO_BOX(widget), value);
    else return FALSE;
    return TRUE;
}

static void changed(GtkWidget *widget, Window *w) {
    if (!w->widget || !gtk_widget_is_sensitive(widget)) return;
    const char *id = g_object_get_data(G_OBJECT(widget), "control-id");
    g_autofree char *json = quoted(control_value(widget));
    send_call(w->app, w, CAP_CONTROL, id, json, NULL, NULL);
}

void update_control(Window *w, const char *id, const char *value) {
    GtkWidget *widget = g_hash_table_lookup(w->controls, id);
    if (!widget) return;
    g_signal_handlers_block_by_func(widget, changed, w);
    set_control_value(widget, value);
    g_signal_handlers_unblock_by_func(widget, changed, w);
}

static GtkWidget *make_control(Window *w, JsonObject *spec, gboolean horizontal) {
    const char *id = FIELD(spec, "id"), *label = FIELD(spec, "label"), *kind = FIELD(spec, "kind");
    GtkWidget *widget;
    const char *signal = "changed";
    if (g_str_equal(kind, "button")) {
        widget = gtk_button_new_with_label(label);
        signal = "clicked";
    } else if (g_str_equal(kind, "toggle")) {
        widget = horizontal ? gtk_toggle_button_new_with_label(label) : gtk_check_button_new_with_label(label);
        signal = "toggled";
    } else if (g_str_equal(kind, "select")) {
        widget = gtk_combo_box_text_new();
        JsonArray *items = json_object_get_array_member(spec, "items");
        for (guint i = 0; i < json_array_get_length(items); ++i) {
            const char *item = json_array_get_string_element(items, i);
            gtk_combo_box_text_append(GTK_COMBO_BOX_TEXT(widget), item, item);
        }
    } else {
        widget = g_str_equal(kind, "search") ? gtk_search_entry_new() : gtk_entry_new();
        gtk_entry_set_placeholder_text(GTK_ENTRY(widget), label);
        g_signal_connect(widget, "insert-text", G_CALLBACK(inserting), NULL);
    }
    set_control_value(widget, FIELD(spec, "value"));
    gtk_widget_set_sensitive(widget, FLAG(spec, "enabled"));
    gtk_widget_set_tooltip_text(widget, label);
    atk_object_set_name(gtk_widget_get_accessible(widget), label);
    g_hash_table_insert(w->controls, (gpointer)id, widget);
    g_object_set_data(G_OBJECT(widget), "control-id", (gpointer)id);
    g_signal_connect(widget, signal, G_CALLBACK(changed), w);

    if (GTK_IS_BUTTON(widget) || (horizontal && GTK_IS_ENTRY(widget))) return widget;
    GtkWidget *field = gtk_box_new(horizontal ? GTK_ORIENTATION_HORIZONTAL : GTK_ORIENTATION_VERTICAL, 4);
    GtkWidget *caption = gtk_label_new(label);
    gtk_label_set_xalign(GTK_LABEL(caption), 0);
    gtk_label_set_mnemonic_widget(GTK_LABEL(caption), widget);
    gtk_box_pack_start(GTK_BOX(field), caption, FALSE, FALSE, 0);
    gtk_box_pack_start(GTK_BOX(field), widget, FALSE, FALSE, 0);
    return field;
}

static GtkWidget *section(Window *w, const char *name, gboolean horizontal) {
    JsonArray *items = json_object_get_array_member(w->spec, name);
    if (!json_array_get_length(items)) return NULL;
    GtkWidget *box = gtk_box_new(horizontal ? GTK_ORIENTATION_HORIZONTAL : GTK_ORIENTATION_VERTICAL, horizontal ? 6 : 12);
    gtk_container_set_border_width(GTK_CONTAINER(box), horizontal ? 6 : 12);
    for (guint i = 0; i < json_array_get_length(items); ++i) {
        GtkWidget *widget = make_control(w, json_array_get_object_element(items, i), horizontal);
        gtk_box_pack_start(GTK_BOX(box), widget, FALSE, FALSE, 0);
    }
    GtkWidget *scroll = gtk_scrolled_window_new(NULL, NULL);
    gtk_scrolled_window_set_policy(GTK_SCROLLED_WINDOW(scroll), GTK_POLICY_AUTOMATIC,
                                   horizontal ? GTK_POLICY_NEVER : GTK_POLICY_AUTOMATIC);
    gtk_container_add(GTK_CONTAINER(scroll), box);
    gtk_widget_show_all(scroll);
    if (horizontal) {
        gtk_scrolled_window_set_propagate_natural_width(GTK_SCROLLED_WINDOW(scroll), TRUE);
        atk_object_set_role(gtk_widget_get_accessible(box), ATK_ROLE_TOOL_BAR);
    } else {
        int width;
        gtk_widget_get_preferred_width(box, NULL, &width);
        gtk_scrolled_window_set_min_content_width(GTK_SCROLLED_WINDOW(scroll), CLAMP(width, 160, 320));
    }
    return scroll;
}

static void vibrancy(Window *w) {
    GdkScreen *screen = gtk_widget_get_screen(w->widget);
    GdkVisual *visual = gdk_screen_get_rgba_visual(screen);
    if (!visual || !gdk_screen_is_composited(screen)) return;
    gtk_widget_set_visual(w->widget, visual);
    GdkRGBA transparent = {0};
    webkit_web_view_set_background_color(w->view, &transparent);
    g_autoptr(GtkCssProvider) css = gtk_css_provider_new();
    gtk_css_provider_load_from_data(css, "window { background-color: alpha(@theme_bg_color, 0.90); }", -1, NULL);
    gtk_style_context_add_provider(gtk_widget_get_style_context(w->widget), GTK_STYLE_PROVIDER(css),
                                   GTK_STYLE_PROVIDER_PRIORITY_APPLICATION);
}

void install_controls(Window *w, GtkWidget *box, int *width, int *height) {
    w->controls = g_hash_table_new(g_str_hash, g_str_equal);
    GtkWindow *window = GTK_WINDOW(w->widget);
    if (FLAG(w->spec, "vibrancy")) vibrancy(w);
    const char *titlebar = FIELD(w->spec, "titlebar");
    GtkWidget *toolbar = section(w, "toolbar", TRUE);
    if (g_str_equal(titlebar, "unified")) {
        GtkWidget *header = gtk_header_bar_new();
        gtk_header_bar_set_has_subtitle(GTK_HEADER_BAR(header), FALSE);
        gtk_header_bar_set_show_close_button(GTK_HEADER_BAR(header), TRUE);
        gtk_header_bar_set_title(GTK_HEADER_BAR(header), gtk_window_get_title(window));
        if (toolbar) gtk_header_bar_pack_start(GTK_HEADER_BAR(header), toolbar);
        gtk_window_set_titlebar(window, header);
        gtk_widget_show_all(header);
    } else {
        if (g_str_equal(titlebar, "hidden")) gtk_window_set_decorated(window, FALSE);
        if (toolbar) {
            gtk_style_context_add_class(gtk_widget_get_style_context(toolbar), GTK_STYLE_CLASS_TOOLBAR);
            gtk_box_pack_start(GTK_BOX(box), toolbar, FALSE, FALSE, 0);
            int extra;
            gtk_widget_get_preferred_height(toolbar, NULL, &extra);
            *height += extra;
        }
    }

    GtkWidget *sidebar = section(w, "sidebar", FALSE);
    if (sidebar) {
        GtkWidget *body = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 0);
        gtk_style_context_add_class(gtk_widget_get_style_context(sidebar), GTK_STYLE_CLASS_SIDEBAR);
        gtk_box_pack_start(GTK_BOX(box), body, TRUE, TRUE, 0);
        gtk_box_pack_start(GTK_BOX(body), sidebar, FALSE, FALSE, 0);
        int extra;
        gtk_widget_get_preferred_width(sidebar, NULL, &extra);
        *width += extra;
        box = body;
    }
    gtk_box_pack_start(GTK_BOX(box), GTK_WIDGET(w->view), TRUE, TRUE, 0);

    GtkWidget *settings = section(w, "settings", FALSE);
    if (settings) {
        w->settings = gtk_window_new(GTK_WINDOW_TOPLEVEL);
        GtkWindow *panel = GTK_WINDOW(w->settings);
        gtk_window_set_title(panel, "Settings");
        gtk_window_set_transient_for(panel, window);
        gtk_window_set_destroy_with_parent(panel, TRUE);
        gtk_window_set_default_size(panel, 360, 320);
        gtk_container_add(GTK_CONTAINER(panel), settings);
        g_signal_connect(panel, "delete-event", G_CALLBACK(gtk_widget_hide_on_delete), NULL);
    }
}
#endif
