#pragma once
#include "Capillary.h"

enum cap_kind {
    CAP_INVOKE, CAP_STARTED, CAP_READY, CAP_FOCUSED, CAP_BLURRED,
    CAP_CLOSED, CAP_MENU, CAP_QUITTING, CAP_ACTIVATED, CAP_CONTROL
};
enum cap_tag { CAP_REPLY, CAP_NATIVE, CAP_BATCH };
enum { CAP_MAX_REQUEST = 1 << 20, CAP_MAX_REPLY = 4 << 20, CAP_MAX_PENDING = 64 };

// Accessed only on the platform UI thread. Each app shares one budget.
typedef struct { size_t bytes, count; } cap_budget;
bool cap_reserve(cap_budget *budget, size_t bytes);
void cap_complete(cap_budget *budget, size_t bytes);

typedef struct {
    uint32_t tag;
    char *data;
    size_t size;
#if CAP_BUFFERS
    char buffer_name[65];
#endif
} cap_packet;

bool cap_accepts_result(enum cap_kind kind, uint64_t submitted, uint64_t current, bool open);
void cap_deliver(uint64_t context, uint32_t tag, const uint8_t *bytes, size_t size);
uint64_t cap_create(cap_packet *config);
cap_packet cap_dispatch(uint64_t session, enum cap_kind kind,
                        const char *window, const char *name, const char *json);
void cap_destroy(uint64_t session);
void cap_release(cap_packet *packet);

#if CAP_DEV || CAP_TEST
bool cap_diagnostic(const char *window, const char *name, const char *message);
#endif
