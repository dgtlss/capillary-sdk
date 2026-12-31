#include "runtime.h"
#if CAP_BUFFERS
#include "buffer.h"
#endif
#if defined(_WIN32) || defined(CAP_SHARED_BRIDGE)
#include "../bridge/deliver.h"
#define SINK(out) ((uintptr_t)&(cap_sink){cap_deliver, (uintptr_t)(out)})
#else
#define SINK(out) ((uintptr_t)(out))
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

bool cap_reserve(cap_budget *budget, size_t bytes) {
    if (budget->count >= 128 || bytes > CAP_MAX_REQUEST || bytes > (8 << 20) - budget->bytes)
        return false;
    budget->count++;
    budget->bytes += bytes;
    return true;
}

void cap_complete(cap_budget *budget, size_t bytes) {
    budget->count--;
    budget->bytes -= bytes;
}

// A handler can finish after a second document has taken over the same id.
// Closed notifications run only while that generation is still closed.
bool cap_accepts_result(enum cap_kind kind, uint64_t submitted, uint64_t current, bool open) {
    if (kind == CAP_STARTED || kind == CAP_QUITTING || (kind == CAP_ACTIVATED && submitted == 0 && current == 0)) return true;
    return submitted == current && (kind == CAP_CLOSED ? !open : open);
}

// cap_deliver runs inside the export. This is the only borrowed Blood slice
// crossing into C. Copy before the call returns, including for an empty slice.
void cap_deliver(uint64_t context, uint32_t tag, const uint8_t *bytes, size_t size) {
    cap_packet *out = (cap_packet *)(uintptr_t)context;
    if (!out || out->data) return;
    // The binary name and payload arrive within this invocation, before the
    // small acknowledgement. Failure replaces that acknowledgement atomically.
#if CAP_BUFFERS
    if (tag == 3 && size && size <= 64 && !memchr(bytes, 0, size)) {
        memcpy(out->buffer_name, bytes, size);
        out->buffer_name[size] = 0;
        return;
    }
    if (tag == 4 && cap_buffer_publish(out->buffer_name, bytes, size)) return;
#endif
    if (tag == 4) {
        static const char error[] = "{\"ok\":false,\"error\":{\"code\":\"bad_buffer\","
                                    "\"message\":\"Undeclared buffer or invalid output size.\"}}";
        tag = CAP_REPLY;
        bytes = (const uint8_t *)error;
        size = sizeof error - 1;
    }
    if (size > CAP_MAX_REPLY || tag > CAP_BATCH) return;
    out->data = malloc(size + 1);
    if (!out->data) return;
    if (size) memcpy(out->data, bytes, size);
    out->data[size] = 0;
    out->size = size;
    out->tag = tag;
}

void cap_release(cap_packet *packet) {
    free(packet->data);
    *packet = (cap_packet){0};
}

#if !CAP_LIVE
static bool failed(void) {
    int code = blood_last_trap_code();
    if (!code) return false;
    const char *message = blood_last_trap_msg();
    fprintf(stderr, "Capillary: Blood trap %d: %s\n", code, message ? message : "unknown");
    return true;
}

uint64_t cap_create(cap_packet *config) {
    *config = (cap_packet){0};
    uint64_t session = cap_start(SINK(config));
    if (failed()) return 0;
    if (!config->data && session) {
        cap_destroy(session);
        return 0;
    }
    return session;
}

cap_packet cap_dispatch(uint64_t session, enum cap_kind kind,
                        const char *window, const char *name, const char *json) {
    cap_packet packet = {0};
    bool ok = cap_call(session, kind, (const uint8_t *)window, strlen(window),
                       (const uint8_t *)name, strlen(name),
                       (const uint8_t *)json, strlen(json), SINK(&packet));
    if (failed() || !ok) cap_release(&packet);
    return packet;
}

void cap_destroy(uint64_t session) {
    bool ok = cap_stop(session);
#if CAP_BUFFERS
    if (ok) cap_buffers_clear();
#endif
    if (failed() || !ok) fprintf(stderr, "Capillary: session already closed or unavailable\n");
}
#endif

#if CAP_DEV || CAP_TEST
// Debug-only messages have names outside the Blood command alphabet. Keep
// terminal output bounded and strip control bytes even for raw IPC messages.
bool cap_diagnostic(const char *window, const char *name, const char *message) {
    bool failed = !strcmp(name, "!uncaught");
    if (!failed && strcmp(name, "!console")) return false;
    char line[16385];
    size_t i = 0;
    for (; message[i] && i < sizeof line - 1; ++i) {
        unsigned char c = (unsigned char)message[i];
        line[i] = c < 32 || c == 127 ? ' ' : (char)c;
    }
    line[i] = 0;
    fprintf(stderr, "[%s] %s\n", window, line);
#if CAP_TEST
    if (failed) exit(1);
#endif
    return true;
}
#endif
