#include "desktop.h"
#if CAP_BUFFERS
#include "buffer.h"
#endif

typedef struct {
    WebKitURISchemeRequest *request;
    char *root, *path;
#if CAP_BUFFERS
    char *window;
#endif
    const char *type;
} Asset;

static void read_asset(GTask *task, gpointer object, gpointer data, GCancellable *cancel) {
    Asset *asset = data;
#if CAP_BUFFERS
    if (g_str_has_prefix(asset->path, CAP_BUFFER_PREFIX)) {
        g_autofree char *exe = g_file_read_link("/proc/self/exe", NULL);
        g_autofree char *base = exe ? g_path_get_dirname(exe) : NULL;
        g_autofree char *resources = base ? g_build_filename(base, "resources", NULL) : NULL;
        cap_buffer *reader = cap_buffer_open(resources, asset->window, asset->path);
        if (reader) {
            g_autoptr(GBytes) bytes = g_bytes_new_with_free_func(reader->data, reader->size, cap_buffer_close, reader);
            g_task_return_pointer(task, g_memory_input_stream_new_from_bytes(bytes), g_object_unref);
        } else g_task_return_new_error(task, G_IO_ERROR, G_IO_ERROR_NOT_FOUND, "Missing buffer.");
        return;
    }
#endif
    size_t size;
    char *bytes = cap_read_asset(asset->root, asset->path, &size);
    if (bytes) {
        g_task_return_pointer(task, g_memory_input_stream_new_from_data(bytes, size, free), g_object_unref);
    } else g_task_return_new_error(task, G_IO_ERROR, G_IO_ERROR_NOT_FOUND, "Missing local resource.");
}

static void asset_ready(GObject *object, GAsyncResult *result, gpointer data) {
    Asset *asset = data;
    g_autoptr(GError) error = NULL;
    g_autoptr(GInputStream) stream = g_task_propagate_pointer(G_TASK(result), &error);
    if (stream) {
        g_autoptr(WebKitURISchemeResponse) response = webkit_uri_scheme_response_new(stream, -1);
        webkit_uri_scheme_response_set_status(response, 200, "OK");
        webkit_uri_scheme_response_set_content_type(response, asset->type);
        SoupMessageHeaders *headers = soup_message_headers_new(SOUP_MESSAGE_HEADERS_RESPONSE);
        soup_message_headers_append(headers, "Content-Security-Policy", CAP_CSP);
        soup_message_headers_append(headers, "Content-Type", asset->type);
        soup_message_headers_append(headers, "X-Content-Type-Options", "nosniff");
        soup_message_headers_append(headers, "Cache-Control", "no-store");
        soup_message_headers_append(headers, "Referrer-Policy", "no-referrer");
        webkit_uri_scheme_response_set_http_headers(response, headers);
        webkit_uri_scheme_request_finish_with_response(asset->request, response);
    } else webkit_uri_scheme_request_finish_error(asset->request, error);
    g_object_unref(asset->request);
#if CAP_BUFFERS
    g_free(asset->window);
#endif
    g_free(asset->root);
    g_free(asset->path);
    g_free(asset);
}

static void request_asset(WebKitURISchemeRequest *request, gpointer user_data) {
    Desktop *app = user_data;
    const char *uri = webkit_uri_scheme_request_get_uri(request);
    const char *method = webkit_uri_scheme_request_get_http_method(request);
    gchar *path = NULL;
    if (g_str_has_prefix(uri, CAP_ORIGIN) && (!method || g_str_equal(method, "GET"))) {
        const char *start = uri + strlen(CAP_ORIGIN);
        path = g_uri_unescape_segment(start, start + strcspn(start, "?#"), NULL);
    }
    if (!path) {
        g_autoptr(GError) error = g_error_new_literal(G_IO_ERROR, G_IO_ERROR_PERMISSION_DENIED, "Invalid local URI.");
        webkit_uri_scheme_request_finish_error(request, error);
        return;
    }
    Asset *asset = g_new0(Asset, 1);
    asset->request = g_object_ref(request);
    asset->root = g_strdup(app->root);
    asset->path = path;
    asset->type = cap_mime(path);
#if CAP_BUFFERS
    if (g_str_has_prefix(path, CAP_BUFFER_PREFIX)) {
        WebKitWebView *view = webkit_uri_scheme_request_get_web_view(request);
        for (guint i = 0; view && i < app->count; ++i) {
            if (app->windows[i].view == view) {
                asset->window = g_strdup(app->windows[i].id);
                break;
            }
        }
        asset->type = "application/octet-stream";
    }
#endif
    g_autoptr(GTask) task = g_task_new(NULL, NULL, asset_ready, asset);
    g_task_set_task_data(task, asset, NULL);
    g_task_run_in_thread(task, read_asset);
}

void register_assets(Desktop *app) {
    WebKitSecurityManager *security = webkit_web_context_get_security_manager(app->context);
    webkit_security_manager_register_uri_scheme_as_secure(security, "capillary");
    webkit_security_manager_register_uri_scheme_as_cors_enabled(security, "capillary");
    webkit_web_context_register_uri_scheme(app->context, "capillary", request_asset, app, NULL);
}
