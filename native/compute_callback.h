#pragma once
#include <stdbool.h>
#include <stdint.h>

// One borrowed descriptor per export, including across the Windows DLL boundary.
typedef struct {
    bool (*step)(void *, uint64_t, uint32_t);
    void *job;
    uint64_t max_threads, max_memory_bytes;
} cap_monitor;

bool cap_compute_step(uint64_t handle, uint64_t work, uint32_t percent) {
    const cap_monitor *monitor = (const cap_monitor *)(uintptr_t)handle;
    return monitor->step(monitor->job, work, percent);
}

uint64_t cap_compute_threads(uint64_t handle) {
    return ((const cap_monitor *)(uintptr_t)handle)->max_threads;
}

uint64_t cap_compute_memory(uint64_t handle) {
    return ((const cap_monitor *)(uintptr_t)handle)->max_memory_bytes;
}
