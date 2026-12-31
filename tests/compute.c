// Exercise the native scheduler with a controlled export. The example smoke
// test separately crosses the real generated ABI and WebKit message transport.
#include "compute.h"
#include "runtime.h"
#include <assert.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

extern bool cap_compute_step(uint64_t handle, uint64_t work, uint32_t percent);
extern uint64_t cap_compute_threads(uint64_t handle);
extern uint64_t cap_compute_memory(uint64_t handle);
static atomic_int blocked, order;
static int owner, other;

static void pause_ms(long ms) {
    struct timespec duration = {ms / 1000, ms % 1000 * 1000000};
    nanosleep(&duration, NULL);
}

int32_t blood_last_trap_code(void) { return 0; }

bool cap_compute(const uint8_t *name, size_t length, const uint8_t *input, size_t bytes,
                 uint64_t monitor, uint64_t sink) {
    assert(length == 3 && !memcmp(name, "run", 3));
    assert(bytes == 1);
    assert(cap_compute_threads(monitor) == 3);
    assert(cap_compute_memory(monitor) == 31);
    if (*input == '8') {
        const char *large = "{\"ok\":true,\"value\":123456789012345}";
        cap_deliver(sink, 0, (const uint8_t *)large, strlen(large));
        return true;
    }
    if (*input == '0') {
        assert(cap_compute_step(monitor, 1, 40));
        atomic_fetch_add(&blocked, 1);
        while (cap_compute_step(monitor, 0, 40)) pause_ms(1);
        atomic_fetch_sub(&blocked, 1);
    } else if (*input == '9') {
        assert(cap_compute_step(monitor, 3, 50));
        assert(!cap_compute_step(monitor, UINT64_MAX, 90));
    } else {
        assert(atomic_fetch_add(&order, 1) + 1 == *input - '0');
    }
    const char *result = "{\"ok\":true,\"value\":123}";
    cap_deliver(sink, 0, (const uint8_t *)result, strlen(result));
    return true;
}

static void expect(int *window, const char *command, const char *payload, const char *fragment) {
    char *text = cap_compute_request(window, command, payload, window == &owner);
    if (!text || !strstr(text, fragment)) {
        fprintf(stderr, "%s %s expected %s, got %s\n", command, payload, fragment, text ? text : "NULL");
        abort();
    }
    free(text);
}

static void finished(const char *id, const char *expected) {
    for (int i = 0; i < 3000; i++) {
        char *text = cap_compute_request(&owner, "cap.compute.poll", id, false);
        bool done = strstr(text, expected) != NULL;
        free(text);
        if (done) return;
        pause_ms(1);
    }
    abort();
}

static void wait_blocked(int count) {
    for (int i = 0; i < 3000 && atomic_load(&blocked) != count; i++) pause_ms(1);
    assert(atomic_load(&blocked) == count);
}

int main(void) {
    const char *run = "cap.compute.1.run", *poll = "cap.compute.poll", *cancel = "cap.compute.cancel";
    expect(&other, run, "0", "forbidden");
    expect(&owner, run, "12345678901234567890123456789012345678901", "too_large");
    expect(&owner, run, "123456789012345678901234567890123", "memory_limit");
    expect(&owner, "cap.compute.3.run", "0", "invalid_argument");
    expect(&owner, run, "0", "\"value\":1}");
    expect(&owner, run, "0", "\"value\":2}");
    wait_blocked(2); // Both exports have entered before either is released.
    expect(&other, poll, "1", "unknown_job");
    expect(&other, cancel, "1", "unknown_job");
    expect(&owner, poll, "1", "\"value\":40}");
    expect(&owner, "cap.compute.0.run", "3", "\"value\":3}");
    expect(&owner, "cap.compute.2.run", "1", "\"value\":4}");
    expect(&owner, "cap.compute.2.run", "2", "\"value\":5}");
    expect(&owner, run, "0", "busy");
    expect(&owner, cancel, "2", "\"value\":0}");
    // Only one worker is free, so priority and FIFO order are observable.
    for (int i = 3; i <= 5; i++) {
        char id[] = {(char)('0' + i), 0};
        finished(id, "\"value\":123");
    }
    assert(atomic_load(&order) == 3);
    expect(&owner, poll, "2", "unknown_job");
    expect(&owner, run, "9", "\"value\":6}");
    finished("6", "work_limit");
    expect(&owner, run, "0", "\"value\":7}");
    wait_blocked(2);
    cap_compute_forget(&owner);
    wait_blocked(0);
    expect(&owner, poll, "1", "unknown_job");
    expect(&owner, poll, "7", "unknown_job");
    expect(&owner, run, "0", "\"value\":8}");
    finished("8", "timeout");
    expect(&owner, run, "8", "\"value\":9}");
    finished("9", "memory_limit");
    cap_compute_shutdown();
    expect(&owner, run, "0", "closed");
}
