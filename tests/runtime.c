#include "runtime.h"
#include <assert.h>
#ifdef _WIN32
#include <windows.h>
#else
#include <pthread.h>
#endif
#include <stdio.h>
#include <string.h>
#include <time.h>

static void check(uint64_t session, const char *name, const char *input,
                  uint32_t tag, const char *expected) {
    cap_packet packet = cap_dispatch(session, CAP_INVOKE, "main", name, input);
    assert(packet.data && packet.tag == tag);
    assert(packet.size == strlen(packet.data) && strstr(packet.data, expected));
    cap_release(&packet);
    assert(!packet.data && !packet.size);
}

#ifdef _WIN32
static DWORD WINAPI worker(void *context) {
#else
static void *worker(void *context) {
#endif
    uint64_t id = *(uint64_t *)context;
    check(id, "change", "1", CAP_BATCH, "changed");
    check(id, "read", "null", CAP_REPLY, "\"value\":2");
    return 0;
}

int main(int argc, char **argv) {
    // A delayed handler must never commit actions into a replacement view.
    const enum cap_kind window_calls[] = {CAP_INVOKE, CAP_READY, CAP_MENU, CAP_CONTROL, CAP_FOCUSED, CAP_BLURRED};
    for (size_t i = 0; i < sizeof window_calls / sizeof *window_calls; ++i) {
        assert(cap_accepts_result(window_calls[i], 4, 4, true));
        assert(!cap_accepts_result(window_calls[i], 4, 4, false));
        assert(!cap_accepts_result(window_calls[i], 4, 5, true));
    }
    assert(cap_accepts_result(CAP_CLOSED, 5, 5, false));
    assert(!cap_accepts_result(CAP_CLOSED, 5, 6, true));
    assert(!cap_accepts_result(CAP_CLOSED, 5, 7, false));
    assert(cap_accepts_result(CAP_STARTED, 0, 0, false));

    cap_budget budget = {0};
    for (int i = 0; i < 8; ++i) assert(cap_reserve(&budget, CAP_MAX_REQUEST));
    assert(!cap_reserve(&budget, 1));
    for (int i = 0; i < 8; ++i) cap_complete(&budget, CAP_MAX_REQUEST);
    for (int i = 0; i < 128; ++i) assert(cap_reserve(&budget, 1));
    assert(!cap_reserve(&budget, 1));
    for (int i = 0; i < 128; ++i) cap_complete(&budget, 1);
    assert(!budget.bytes && !budget.count);
    cap_packet config;
    uint64_t id = cap_create(&config);
    assert(id && config.data && strstr(config.data, "\"id\":\"main\""));
    cap_release(&config);
    check(id, "cap.batch", "[{\"name\":\"change\",\"data\":\"1\"},{\"name\":\"missing\",\"data\":\"null\"}]", CAP_REPLY, "forbidden");
    check(id, "cap.batch", "[{\"name\":\"read\",\"data\":\"null\"},{\"name\":\"change\",\"data\":\"2\"}]", CAP_REPLY, "\"value\":0},{\"ok\":false");
    check(id, "change", "1", CAP_BATCH, "changed");
    check(id, "read", "null", CAP_REPLY, "\"value\":1");
    check(id, "change", "\"wrong\"", CAP_REPLY, "invalid_argument");
    check(id, "change", "\xff", CAP_REPLY, "invalid_argument");
    check(id, "cap.clipboard.read", "null", CAP_REPLY, "forbidden");

#ifdef _WIN32
    HANDLE thread = CreateThread(NULL, 0, worker, &id, 0, NULL);
    assert(thread && WaitForSingleObject(thread, INFINITE) == WAIT_OBJECT_0);
    CloseHandle(thread);
#else
    pthread_t thread;
    assert(pthread_create(&thread, NULL, worker, &id) == 0);
    assert(pthread_join(thread, NULL) == 0);
#endif
    check(id, "read", "null", CAP_REPLY, "\"value\":2");

    // Preflight must finish before reset can run. Every ordinary command,
    // including the two resets, still runs and produces its own effects.
    check(id, "cap.batch", "\"reset missing\"", CAP_REPLY, "forbidden");
    check(id, "cap.values", "\"reset missing\"", CAP_REPLY, "forbidden");
    check(id, "cap.values", "\"reset cap.values\"", CAP_REPLY, "forbidden");
    check(id, "cap.values", "\"read change read change\"", CAP_REPLY, "\"errors\":[1,3]");
    check(id, "cap.values", "\"read read\"", CAP_REPLY,
          "{\"ok\":true,\"value\":{\"items\":[2,2],\"errors\":[]}}");
    check(id, "read", "null", CAP_REPLY, "\"value\":2");
    cap_packet group = cap_dispatch(id, CAP_INVOKE, "main", "cap.batch", "\"read reset reset read\"");
    assert(group.data && group.tag == CAP_BATCH);
    const char *event = strstr(group.data, "changed");
    assert(event && strstr(event + 7, "changed"));
    cap_release(&group);
    check(id, "read", "null", CAP_REPLY, "\"value\":0");

    uint64_t second = cap_create(&config);
    assert(second && second != id);
    cap_release(&config);
    check(second, "read", "null", CAP_REPLY, "\"value\":0");
    cap_destroy(second);
    assert(!cap_dispatch(second, CAP_INVOKE, "main", "read", "null").data);

    cap_packet menu = cap_dispatch(id, CAP_MENU, "main", "reset", "null");
    assert(menu.data && menu.tag == CAP_BATCH);
    cap_release(&menu);
    const int iterations = 100000;
#ifdef _WIN32
    LARGE_INTEGER start, end, frequency;
    QueryPerformanceFrequency(&frequency);
    QueryPerformanceCounter(&start);
#else
    struct timespec start, end;
    clock_gettime(CLOCK_MONOTONIC, &start);
#endif
    for (int i = 0; i < iterations; ++i) {
        check(id, "read", "null", CAP_REPLY, "\"value\":0");
    }
#ifdef _WIN32
    QueryPerformanceCounter(&end);
    double ns = (end.QuadPart - start.QuadPart) * 1e9 / frequency.QuadPart;
#else
    clock_gettime(CLOCK_MONOTONIC, &end);
    double ns = (end.tv_sec - start.tv_sec) * 1e9 + end.tv_nsec - start.tv_nsec;
#endif
    if (argc == 2 && !strcmp(argv[1], "--json"))
        printf("{\"iterations\":%d,\"nsPerCall\":%.3f}\n", iterations, ns / iterations);
    else
        printf("Runtime OK. %d serial C-to-Blood read calls, %.0f ns/call (no webview).\n",
               iterations, ns / iterations);
    cap_destroy(id);
    return 0;
}
