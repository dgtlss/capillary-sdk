#include "deliver.h"

void cap_deliver(uint64_t context, uint32_t tag, const uint8_t *bytes, size_t size) {
    const cap_sink *sink = (const cap_sink *)(uintptr_t)context;
    sink->copy(sink->target, tag, bytes, size);
}
