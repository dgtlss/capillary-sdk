#include <gtk/gtk.h>
#include <glib-unix.h>
#include <cmath>
using Widget = GtkWidget *;
#include "host.hpp"

static string read_widget(Control &c) {
    if (c.kind == "button" || c.kind == "heading") return {};
    if (c.kind == "list") {
        GtkTreeIter iter;
        GtkTreeModel *model;
        auto *selection = gtk_tree_view_get_selection(GTK_TREE_VIEW(c.view));
        if (!gtk_tree_selection_get_selected(selection, &model, &iter)) return {};
        gchar *text;
        gtk_tree_model_get(model, &iter, 0, &text, -1);
        string result(text);
        g_free(text);
        return result;
    }
    if (c.kind == "editor" || c.kind == "memo") {
        auto *buffer = gtk_text_view_get_buffer(GTK_TEXT_VIEW(c.view));
        GtkTextIter start, end;
        gtk_text_buffer_get_bounds(buffer, &start, &end);
        auto *text = gtk_text_buffer_get_text(buffer, &start, &end, TRUE);
        string result(text);
        g_free(text);
        return result;
    }
    if (c.kind == "toggle") return gtk_toggle_button_get_active(GTK_TOGGLE_BUTTON(c.view)) ? "true" : "false";
    if (c.kind == "slider") return std::to_string(std::lround(gtk_range_get_value(GTK_RANGE(c.view))));
    if (c.kind == "progress")
        return std::to_string(std::lround(100 * gtk_progress_bar_get_fraction(GTK_PROGRESS_BAR(c.view))));
    if (c.kind == "select") {
        auto *id = gtk_combo_box_get_active_id(GTK_COMBO_BOX(c.view));
        return id ? id : "";
    }
    if (c.kind == "label") return gtk_label_get_text(GTK_LABEL(c.view));
    return gtk_entry_get_text(GTK_ENTRY(c.view));
}

static void write_widget(Control &c, const string &value) {
    if (c.kind == "heading") return;
    if (c.kind == "list") {
        auto *tree = GTK_TREE_VIEW(c.view);
        const auto &items = c.spec.at("items");
        int index = 0;
        while (items.at(index) != value) ++index;
        auto *path = gtk_tree_path_new_from_indices(index, -1);
        gtk_tree_view_set_cursor(tree, path, nullptr, FALSE);
        gtk_tree_view_scroll_to_cell(tree, path, nullptr, FALSE, 0, 0);
        gtk_tree_path_free(path);
    } else if (c.kind == "editor" || c.kind == "memo") {
        gtk_text_buffer_set_text(gtk_text_view_get_buffer(GTK_TEXT_VIEW(c.view)), value.c_str(), -1);
    } else if (c.kind == "toggle") gtk_toggle_button_set_active(GTK_TOGGLE_BUTTON(c.view), value == "true");
    else if (c.kind == "slider") gtk_range_set_value(GTK_RANGE(c.view), std::stoi(value));
    else if (c.kind == "progress") gtk_progress_bar_set_fraction(GTK_PROGRESS_BAR(c.view), std::stoi(value) / 100.0);
    else if (c.kind == "select") gtk_combo_box_set_active_id(GTK_COMBO_BOX(c.view), value.c_str());
    else if (c.kind == "label") gtk_label_set_text(GTK_LABEL(c.view), value.c_str());
    else if (c.kind != "button") gtk_entry_set_text(GTK_ENTRY(c.view), value.c_str());
}

static void add_control(Form &form, Widget box, const Json &spec) {
    const string name = spec.at("id"), label = spec.at("label");
    const string kind = spec.at("kind") == "dropdown" ? "select" : spec.at("kind").get<string>();
    auto &c = form.controls[name];
    c.form = &form;
    c.id = name;
    c.spec = spec;
    c.kind = kind;
    const char *signal = "changed";
    Widget frame = nullptr;
    GObject *source = nullptr;
    if (kind == "heading") {
        c.view = gtk_label_new(label.c_str());
        gtk_label_set_xalign(GTK_LABEL(c.view), 0);
        auto *attrs = pango_attr_list_new();
        pango_attr_list_insert(attrs, pango_attr_weight_new(PANGO_WEIGHT_BOLD));
        gtk_label_set_attributes(GTK_LABEL(c.view), attrs);
        pango_attr_list_unref(attrs);
        signal = nullptr;
    } else if (kind == "button") {
        c.view = gtk_button_new_with_label(label.c_str());
        if (spec.at("row") == "") gtk_widget_set_halign(c.view, GTK_ALIGN_END);
        signal = "clicked";
    } else if (kind == "toggle") {
        c.view = gtk_check_button_new_with_label(label.c_str());
        signal = "toggled";
    } else {
        c.label = gtk_label_new(label.c_str());
        gtk_label_set_xalign(GTK_LABEL(c.label), 0);
        gtk_label_set_line_wrap(GTK_LABEL(c.label), TRUE);
        gtk_box_pack_start(GTK_BOX(box), c.label, FALSE, FALSE, 0);
        if (kind == "list" || kind == "editor" || kind == "memo") {
            frame = gtk_scrolled_window_new(nullptr, nullptr);
            gtk_widget_set_size_request(frame, -1, widget_height(spec));
            gtk_scrolled_window_set_shadow_type(GTK_SCROLLED_WINDOW(frame), GTK_SHADOW_IN);
            if (kind == "list") {
                auto *store = gtk_list_store_new(1, G_TYPE_STRING);
                for (const auto &item : spec.at("items")) {
                    GtkTreeIter iter;
                    gtk_list_store_insert_with_values(store, &iter, -1, 0, item.get_ref<const string &>().c_str(), -1);
                }
                c.view = gtk_tree_view_new_with_model(GTK_TREE_MODEL(store));
                g_object_unref(store);
                auto *tree = GTK_TREE_VIEW(c.view);
                gtk_tree_view_set_headers_visible(tree, FALSE);
                gtk_tree_view_insert_column_with_attributes(tree, -1, label.c_str(),
                    gtk_cell_renderer_text_new(), "text", 0, nullptr);
                auto *selection = gtk_tree_view_get_selection(tree);
                gtk_tree_selection_set_mode(selection, GTK_SELECTION_BROWSE);
                source = G_OBJECT(selection);
                if (spec.at("submit") != "")
                    g_signal_connect(tree, "row-activated", G_CALLBACK(+[](GtkTreeView *, GtkTreePath *,
                        GtkTreeViewColumn *, Control *control) { submit(*control); }), &c);
            } else {
                c.view = gtk_text_view_new();
                auto *text = GTK_TEXT_VIEW(c.view);
                gtk_text_view_set_wrap_mode(text, GTK_WRAP_WORD_CHAR);
                gtk_text_view_set_accepts_tab(text, FALSE);
                gtk_text_view_set_editable(text, kind == "editor");
                gtk_text_view_set_left_margin(text, 6);
                gtk_text_view_set_right_margin(text, 6);
                gtk_text_view_set_top_margin(text, 6);
                source = G_OBJECT(gtk_text_view_get_buffer(text));
                if (kind == "memo") signal = nullptr;
            }
            gtk_container_add(GTK_CONTAINER(frame), c.view);
        } else if (kind == "select") {
            c.view = gtk_combo_box_text_new();
            for (const string &item : spec.at("items").get<std::vector<string>>())
                gtk_combo_box_text_append(GTK_COMBO_BOX_TEXT(c.view), item.c_str(), item.c_str());
        } else if (kind == "slider") {
            c.view = gtk_scale_new_with_range(GTK_ORIENTATION_HORIZONTAL, 0, 100, 1);
            gtk_scale_set_digits(GTK_SCALE(c.view), 0);
            gtk_range_set_round_digits(GTK_RANGE(c.view), 0);
            signal = "value-changed";
        } else if (kind == "progress") {
            c.view = gtk_progress_bar_new();
            gtk_progress_bar_set_show_text(GTK_PROGRESS_BAR(c.view), TRUE);
            signal = nullptr;
        } else if (kind == "label") {
            c.view = gtk_label_new("");
            gtk_label_set_xalign(GTK_LABEL(c.view), 0);
            gtk_label_set_selectable(GTK_LABEL(c.view), TRUE);
            gtk_label_set_line_wrap(GTK_LABEL(c.view), TRUE);
            gtk_label_set_line_wrap_mode(GTK_LABEL(c.view), PANGO_WRAP_WORD_CHAR);
            signal = nullptr;
        } else {
            c.view = kind == "search" ? gtk_search_entry_new() : gtk_entry_new();
            gtk_entry_set_max_length(GTK_ENTRY(c.view), 4096);
            if (spec.at("submit") != "")
                g_signal_connect(c.view, "activate", G_CALLBACK(+[](Widget, Control *control) {
                    submit(*control);
                }), &c);
        }
    }
    gtk_widget_set_name(c.view, name.c_str());
    gtk_widget_set_sensitive(c.view, spec.at("enabled").get<bool>());
    auto *accessible = gtk_widget_get_accessible(c.view);
    atk_object_set_name(accessible, label.c_str());
    if (c.label) {
        auto *caption = gtk_widget_get_accessible(c.label);
        atk_object_add_relationship(accessible, ATK_RELATION_LABELLED_BY, caption);
        atk_object_add_relationship(caption, ATK_RELATION_LABEL_FOR, accessible);
    }
#if CAP_TEST
    if (kind == "slider" || kind == "progress" || kind == "select" ||
        kind == "list" || kind == "editor" || kind == "memo") {
        AtkRole role = kind == "slider" ? ATK_ROLE_SLIDER : kind == "progress" ? ATK_ROLE_PROGRESS_BAR :
                       kind == "select" ? ATK_ROLE_COMBO_BOX : kind == "list" ? ATK_ROLE_TABLE : ATK_ROLE_TEXT;
        if (atk_object_get_role(accessible) != role ||
            g_strcmp0(atk_object_get_name(accessible), label.c_str()) != 0) {
            std::fprintf(stderr, "Capillary: missing accessible role or caption for %s\n", name.c_str());
            std::exit(1);
        }
    }
#endif
    gtk_widget_set_margin_bottom(frame ? frame : c.view, 8);
    gtk_box_pack_start(GTK_BOX(box), frame ? frame : c.view, FALSE, FALSE, 0);
    update(c, spec.at("value"));
    if (signal) g_signal_connect(source ? source : G_OBJECT(c.view), signal, G_CALLBACK(+[](GObject *, Control *control) {
        changed(*control);
    }), &c);
}

static void menus(Form &form, Widget root) {
    if (config.at("menu").empty()) return;
    Widget bar = gtk_menu_bar_new();
    gtk_box_pack_start(GTK_BOX(root), bar, FALSE, FALSE, 0);
    std::map<string, Widget> groups;
    auto *accels = gtk_accel_group_new();
    gtk_window_add_accel_group(GTK_WINDOW(form.window), accels);
    for (const auto &def : config.at("menu")) {
        const string group = def.at("menu"), label = def.at("label"), key = def.at("key"), id = def.at("id");
        if (!groups.count(group)) {
            Widget top = gtk_menu_item_new_with_label(group.c_str());
            groups[group] = gtk_menu_new();
            gtk_menu_item_set_submenu(GTK_MENU_ITEM(top), groups[group]);
            gtk_menu_shell_append(GTK_MENU_SHELL(bar), top);
        }
        Widget item = gtk_menu_item_new_with_label(label.c_str());
        gtk_widget_set_name(item, id.c_str());
        gtk_menu_shell_append(GTK_MENU_SHELL(groups.at(group)), item);
        if (!key.empty()) gtk_widget_add_accelerator(item, "activate", accels, key[0],
            GdkModifierType(GDK_CONTROL_MASK | (def.at("shift").get<bool>() ? GDK_SHIFT_MASK : 0)), GTK_ACCEL_VISIBLE);
        g_signal_connect(item, "activate", G_CALLBACK(+[](Widget sender, Form *source) {
            send_event(CAP_MENU, source, gtk_widget_get_name(sender));
        }), &form);
    }
    g_object_unref(accels);
}

static void title(Form &form, const string &value) { gtk_window_set_title(GTK_WINDOW(form.window), value.c_str()); }
static void create_window(Form &form) {
    auto &spec = form.spec;
    Widget window = form.window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    title(form, spec.at("title"));
    int width = spec.at("min_width"), height = spec.at("min_height");
    gtk_widget_set_size_request(window, width, height);
    bool minimum = CAP_TEST && std::getenv("CAP_TEST_MINIMUM") && *std::getenv("CAP_TEST_MINIMUM") == '1';
    gtk_window_set_default_size(GTK_WINDOW(window), minimum ? width : spec.at("width").get<int>(),
                                minimum ? height : spec.at("height").get<int>());
    gtk_window_set_resizable(GTK_WINDOW(window), spec.at("resizable").get<bool>());
    Widget root = gtk_box_new(GTK_ORIENTATION_VERTICAL, 0);
    gtk_container_add(GTK_CONTAINER(window), root);
    menus(form, root);
    Widget scroll = gtk_scrolled_window_new(nullptr, nullptr);
    gtk_box_pack_start(GTK_BOX(root), scroll, TRUE, TRUE, 0);
    Widget box = gtk_box_new(GTK_ORIENTATION_VERTICAL, 5);
    gtk_container_set_border_width(GTK_CONTAINER(box), 16);
    gtk_container_add(GTK_CONTAINER(scroll), box);
    for (const auto *group : {"toolbar", "sidebar", "controls", "settings"}) {
        if (!form.controls.empty() && !spec.at(group).empty())
            gtk_box_pack_start(GTK_BOX(box), gtk_separator_new(GTK_ORIENTATION_HORIZONTAL), FALSE, FALSE, 4);
        const auto &controls = spec.at(group);
        for (size_t i = 0; i < controls.size();) {
            auto end = row_end(controls, i);
            if (end == i + 1) {
                add_control(form, box, controls.at(i++));
                continue;
            }
            Widget row = gtk_box_new(GTK_ORIENTATION_HORIZONTAL, 14);
            gtk_box_set_homogeneous(GTK_BOX(row), TRUE);
            gtk_box_pack_start(GTK_BOX(box), row, FALSE, FALSE, 0);
            for (; i < end; ++i) {
                Widget column = gtk_box_new(GTK_ORIENTATION_VERTICAL, 5);
                gtk_box_pack_start(GTK_BOX(row), column, TRUE, TRUE, 0);
                add_control(form, column, controls.at(i));
            }
        }
    }
    g_signal_connect(window, "destroy", G_CALLBACK(+[](Widget, Form *source) { closed(*source); }), &form);
    g_signal_connect(window, "notify::is-active", G_CALLBACK(+[](Widget sender, GParamSpec *, Form *source) {
        if (source->open && source->window == sender)
            send_event(gtk_window_is_active(GTK_WINDOW(sender)) ? CAP_FOCUSED : CAP_BLURRED, source);
    }), &form);
}

static void present(Form &form) {
    gtk_widget_show_all(form.window);
    if (!CAP_TEST && !(CAP_DEV && std::getenv("CAP_DEV_BACKGROUND"))) gtk_window_present(GTK_WINDOW(form.window));
}
static void close_window(Form &form) { gtk_widget_destroy(form.window); }
static void quit() {
    quitting = true;
    if (gtk_main_level()) gtk_main_quit();
}

#if CAP_TEST
static void arrow(Control &c, bool right) {
    if (!gtk_bindings_activate(G_OBJECT(c.view), right ? GDK_KEY_Right : GDK_KEY_Left, GdkModifierType(0)))
        std::exit(1);
}

static void enter(Control &c) {
    if (c.kind == "list") {
        auto *tree = GTK_TREE_VIEW(c.view);
        GtkTreePath *path = nullptr;
        gtk_tree_view_get_cursor(tree, &path, nullptr);
        if (!path) std::exit(1);
        gtk_tree_view_row_activated(tree, path, gtk_tree_view_get_column(tree, 0));
        gtk_tree_path_free(path);
    } else g_signal_emit_by_name(c.view, "activate");
}

static void act(Control &c, const string &value) {
    if (c.kind == "button") gtk_button_clicked(GTK_BUTTON(c.view));
    else if (c.kind == "list") write_widget(c, value);
    else if (c.kind == "editor") {
        update(c, value);
        g_signal_emit_by_name(gtk_text_view_get_buffer(GTK_TEXT_VIEW(c.view)), "changed");
    }
    else {
        update(c, value);
        g_signal_emit_by_name(c.view, c.kind == "toggle" ? "toggled" :
                              c.kind == "slider" ? "value-changed" : "changed");
    }
}
#endif

static int run_host() {
    if (!gtk_init_check(nullptr, nullptr)) {
        std::fputs("Capillary: GTK needs a display. For CI, use xvfb-run.\n", stderr);
        return 1;
    }
    startup();
#if CAP_TEST
    g_idle_add(+[](gpointer) -> gboolean { smoke(); return G_SOURCE_REMOVE; }, nullptr);
#elif CAP_DEV
    if (std::getenv("CAP_DEV_ROOT")) g_unix_fd_add(0, GIOCondition(G_IO_HUP | G_IO_ERR),
        +[](int, GIOCondition, gpointer) -> gboolean { quit(); return G_SOURCE_REMOVE; }, nullptr);
#endif
    if (!quitting) gtk_main();
    return 0;
}
