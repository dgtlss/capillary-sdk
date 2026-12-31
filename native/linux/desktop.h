#pragma once
#include <gtk/gtk.h>
#include <webkit2/webkit2.h>
#include <json-glib/json-glib.h>
#include "runtime.h"
#include "files.h"

#define FIELD(obj, key) json_object_get_string_member(obj, key)
#define FLAG(obj, key) json_object_get_boolean_member(obj, key)
#define NUMBER(obj, key) json_object_get_int_member(obj, key)
#define EMPTY_REPLY "{\"ok\":true,\"value\":null}"
#define JSON_ERROR(code, msg) "{\"ok\":false,\"error\":{\"code\":\"" code "\",\"message\":\"" msg "\"}}"

typedef struct Desktop Desktop;
typedef struct {
    Desktop *app;
    JsonObject *spec;
    const char *id;
    char *uri;
    char *token;
    GtkWidget *widget;
    WebKitWebView *view;
    gboolean ready, retried;
    GtkWidget *panel;
#if CAP_HYBRID
    GHashTable *controls;
    GtkWidget *settings;
#endif
#if CAP_TEST
    gboolean use_test_file;
#endif
    guint generation, pending;
} Window;

struct Desktop {
    uint64_t session;
    GtkApplication *application;
    WebKitWebContext *context;
    GThreadPool *worker;
    JsonObject *config;
    JsonObject *metadata;
    gchar *root, *bridge, *store;
    Window windows[32];
    guint count, pending;
    cap_budget budget;
    JsonObject *desktop;
    guint tick_timer, tick_seconds, power_subscription;
    GDBusConnection *system_bus;
    gboolean tick_pending;
    gboolean closing;
    gint64 started;
};

typedef struct {
    Desktop *app;
    enum cap_kind kind;
    Window *source;
    guint generation;
    gchar *name, *json;
    WebKitScriptMessageReply *reply;
    JSCContext *context;
    JsonNode *packet;
    char *response;
} Call;

gchar *quoted(const char *text);
gchar *ok_text(const char *value);
void deliver(Call *call, const char *response);
void send_call(Desktop *app, Window *source, enum cap_kind kind, const char *name,
               const char *json, JSCContext *context, WebKitScriptMessageReply *reply);
void process_call(gpointer data, gpointer unused);
void perform_native(Call *call, JsonObject *op);
void open_window(Window *window);
void register_assets(Desktop *app);
void emit_event(Window *window, const char *name, const char *payload);
GtkWidget *install_menu(Window *window, GtkWidget *box);
#if CAP_HYBRID
void install_controls(Window *window, GtkWidget *box, int *width, int *height);
void update_control(Window *window, const char *id, const char *value);
const char *control_value(GtkWidget *control);
gboolean set_control_value(GtkWidget *control, const char *value);
#endif
#if CAP_TEST
void smoke_install(WebKitUserContentManager *manager, Window *window);
void smoke_ready(Window *window);
#endif
