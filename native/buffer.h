#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#define CAP_BUFFER_PREFIX ".capillary-buffer/"
#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    const uint8_t *data;
    size_t size;
} cap_buffer;

// Each read pins one immutable snapshot until the webview releases its stream.
cap_buffer *cap_buffer_open(const char *resources, const char *window, const char *path);
#if CAP_TASKS
cap_buffer *cap_buffer_named(const char *resources, const char *window, const char *name);
#endif
void cap_buffer_close(void *view);
bool cap_buffer_publish(const char *name, const uint8_t *data, size_t size);
void cap_buffers_clear(void);

#ifdef __cplusplus
}
#endif
