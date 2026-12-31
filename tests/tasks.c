// Exercise the real pool and owner table with controlled Blood exports.
#include "compute.h"
#include "runtime.h"
#include <assert.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static int owner, guest;
static atomic_int dropped, borrowed;
static atomic_bool pause_search;
static const char *build = "cap.compute.1.indexFiles", *search = "cap.compute.1.search";
static const char *dispose = "cap.compute.close", *cancel = "cap.compute.cancel";

static void tick(void) {
    struct timespec delay = {0, 1000000};
    nanosleep(&delay, NULL);
}

int32_t blood_last_trap_code(void) { return 0; }

uint64_t cap_task_index(const uint8_t *json, size_t size, uint64_t monitor) {
    (void)monitor;
    assert(size);
    if (json[0] == '!') return 0;
    if (json[0] == 'C') {
        struct timespec start, t;
        clock_gettime(CLOCK_THREAD_CPUTIME_ID, &start);
        do {
            clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t);
        } while ((t.tv_sec - start.tv_sec) * 1000000000LL + t.tv_nsec - start.tv_nsec < 20000000);
    }
    return 987654321;
}

bool cap_task_drop(uint64_t token) {
    assert(token == 987654321 && !atomic_load(&borrowed));
    atomic_fetch_add(&dropped, 1);
    return true;
}

bool cap_task_search(uint64_t token, const uint8_t *query, size_t bytes, uint64_t sink) {
    assert(token == 987654321);
    assert(bytes == 2 && !memcmp(query, "{}", bytes));
    assert(atomic_fetch_add(&borrowed, 1) == 0);
    while (atomic_load(&pause_search)) tick();
    const char *result = "{\"ok\":true,\"value\":[]}";
    cap_deliver(sink, 0, (const uint8_t *)result, strlen(result));
    atomic_fetch_sub(&borrowed, 1);
    return true;
}

static void expect(int *sender, const char *name, const char *json, bool allowed, const char *part) {
    char *reply = cap_compute_request(sender, name, json, allowed);
    if (!reply || !strstr(reply, part)) {
        fprintf(stderr, "%s expected %s, got %s\n", name, part, reply ? reply : "(null)");
        abort();
    }
    free(reply);
}

static void poll(const char *id, const char *part) {
    for (int n = 0; n < 2000; ++n) {
        char *reply = cap_compute_request(&owner, "cap.compute.poll", id, false);
        assert(reply);
        bool ok = strstr(reply, part) != NULL;
        free(reply);
        if (ok) return;
        tick();
    }
    fprintf(stderr, "Job %s failed to return %s\n", id, part);
    abort();
}

static void wait_count(atomic_int *value, int count) {
    for (int n = 0; n < 2000 && atomic_load(value) != count; ++n) tick();
    assert(atomic_load(value) == count);
}

int main(void) {
    expect(&guest, build, "[]", false, "forbidden");
    expect(&owner, build, "[]", true, "\"value\":1}");
    poll("1", "\"ok\":true,\"value\":{");
    expect(&guest, search, "[1,{}]", true, "unknown_index");
    expect(&guest, dispose, "1", false, "\"value\":0}");
    expect(&owner, search, "[987654321,{}]", true, "unknown_index");
    expect(&owner, search, "[01,{}]", true, "unknown_index");
    expect(&owner, search, "[1,{}]", false, "forbidden");
    atomic_store(&pause_search, true);
    expect(&owner, search, "[1,{}]", true, "\"value\":5}");
    wait_count(&borrowed, 1);
    expect(&owner, search, "[1,{}]", true, "\"value\":6}");
    expect(&owner, dispose, "1", false, "\"value\":0}");
    expect(&owner, search, "[1,{}]", true, "unknown_index");
    assert(!atomic_load(&dropped));
    atomic_store(&pause_search, false);
    poll("5", "\"value\":[]");
    poll("6", "\"value\":[]");
    wait_count(&dropped, 1);

    expect(&owner, build, "[]", true, "\"value\":8}");
    poll("8", "\"value\":{");
    cap_compute_forget(&owner);
    expect(&owner, search, "[8,{}]", true, "unknown_index");
    wait_count(&dropped, 2);
    expect(&owner, build, "[]", true, "\"value\":10}");
    poll("10", "\"value\":{");
    expect(&owner, cancel, "10", false, "\"value\":0}");
    wait_count(&dropped, 3);

    expect(&owner, build, "CPU", true, "\"value\":11}");
    poll("11", "cpu_limit");
    wait_count(&dropped, 4);
    expect(&owner, build, "!", true, "\"value\":12}");
    poll("12", "invalid_argument");
    char large[201];
    memset(large, 'A', sizeof large - 1);
    large[200] = 0;
    expect(&owner, build, large, true, "memory_limit");
    large[80] = 0;
    expect(&owner, build, large, true, "\"value\":14}");
    poll("14", "work_limit");
    expect(&owner, build, "[]", true, "\"value\":15}");
    poll("15", "\"value\":{");
    cap_compute_shutdown();
    assert(atomic_load(&dropped) == 5);
}
