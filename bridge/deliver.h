#pragma once
#include <stdint.h>
#include <stddef.h>

// The Windows DLL borrows this descriptor only while cap_start/cap_call runs.
// The host copies and frees all results using its own C runtime.
typedef struct {
    void (*copy)(uint64_t, uint32_t, const uint8_t *, size_t);
    uint64_t target;
} cap_sink;
