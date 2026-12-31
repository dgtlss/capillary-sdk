#include "compute.h"
#include "compute_callback.h"
#include "runtime.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if defined(_WIN32) || defined(CAP_SHARED_BRIDGE)
#include "../bridge/deliver.h"
#endif

#ifdef _WIN32
#include <windows.h>
#include <process.h>
static SRWLOCK mutex = SRWLOCK_INIT;
static CONDITION_VARIABLE ready = CONDITION_VARIABLE_INIT;
static void lock(void) { AcquireSRWLockExclusive(&mutex); }
static void unlock(void) { ReleaseSRWLockExclusive(&mutex); }
static void wait_for_work(void) { SleepConditionVariableSRW(&ready, &mutex, INFINITE, 0); }
static void wake(void) { WakeAllConditionVariable(&ready); }
static uint64_t now(void) { return GetTickCount64(); }
typedef HANDLE thread;
#define THREAD_ENTRY unsigned __stdcall
#else
#include <pthread.h>
#include <time.h>
static pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t ready = PTHREAD_COND_INITIALIZER;
static void lock(void) { pthread_mutex_lock(&mutex); }
static void unlock(void) { pthread_mutex_unlock(&mutex); }
static void wait_for_work(void) { pthread_cond_wait(&ready, &mutex); }
static void wake(void) { pthread_cond_broadcast(&ready); }
static uint64_t now(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}
typedef pthread_t thread;
#define THREAD_ENTRY void *
#endif

#define ERROR_JSON(code, message) "{\"ok\":false,\"error\":{\"code\":\"" code "\",\"message\":\"" message "\"}}"
#define BUSY ERROR_JSON("busy", "Compute queue is full.")
#define MEMORY_LIMIT ERROR_JSON("memory_limit", "Compute memory limit exceeded.")
#define TIMEOUT ERROR_JSON("timeout", "Compute deadline exceeded.")
#define INVALID ERROR_JSON("invalid_argument", "Invalid compute request.")
#define FAILURE ERROR_JSON("runtime", "Compute handler failed.")
#define COUNT (CAP_COMPUTE_WORKERS + CAP_COMPUTE_QUEUE)
#define PREFIX "cap.compute."

typedef struct {
    enum { EMPTY, QUEUED, RUNNING, DONE } state;
    const void *owner;
    uint64_t id, deadline, remaining;
    unsigned priority, progress;
    char name[51];
    char *input;
    size_t bytes;
#if CAP_TASKS
    struct shard *index;
    char window[65], *resources;
    uint64_t cpu_start;
#endif
    cap_packet result;
    const char *error;
} job;

// All state transitions are under mutex. RUNNING pins the input and slot until
// the Blood export returns, even when the owner disappears or cancels.
static job jobs[COUNT];
static thread workers[CAP_COMPUTE_WORKERS];
static unsigned started;
static bool stopping;
static uint64_t sequence;
static size_t input_bytes, output_bytes;

static char *copy(const char *text) {
    size_t size = strlen(text) + 1;
    char *out = malloc(size);
    if (out) memcpy(out, text, size);
    return out;
}

static char *number(uint64_t value);
static bool checkpoint(void *context, uint64_t work, uint32_t percent);
#if CAP_TASKS
#include "tasks.h"
#endif

static void release_input(job *item) {
    input_bytes -= item->bytes;
    free(item->input);
    item->input = NULL;
    item->bytes = 0;
}

static void clear(job *item) {
#if CAP_TASKS
    release_task(item);
#endif
    release_input(item);
    output_bytes -= item->result.size;
    cap_release(&item->result);
    *item = (job){0};
}

static void abandon(job *item) {
    if (item->state == RUNNING) item->owner = NULL;
    else clear(item);
}

static bool checkpoint(void *context, uint64_t work, uint32_t percent) {
    job *item = context;
    lock();
    if (!item->error) {
        if (now() >= item->deadline) item->error = TIMEOUT;
#if CAP_TASKS
        else if (item->cpu_start == UINT64_MAX || cpu_ms() - item->cpu_start >= CAP_TASK_CPU_MS)
            item->error = CPU_LIMIT;
#endif
        else if (work > item->remaining) item->error = ERROR_JSON("work_limit", "Compute work limit exceeded.");
        else if (percent > 100) item->error = INVALID;
        else {
            item->remaining -= work;
            if (percent > item->progress) item->progress = percent;
        }
    }
    bool active = item->owner && !item->error && !stopping;
    unlock();
    return active;
}

static job *next_job(void) {
    job *best = NULL;
    uint64_t time = now();
    for (job *item = jobs; item < jobs + COUNT; item++) {
        if (item->state != QUEUED) continue;
#if CAP_TASKS
        // A shared Blood box can be borrowed by one worker at a time.
        // Leave other readers queued while unrelated shards run in parallel.
        if (item->index && item->index->running) continue;
#endif
        if (time >= item->deadline) {
            release_input(item);
            item->state = DONE;
            item->error = TIMEOUT;
        } else if (!best || item->priority > best->priority ||
                   (item->priority == best->priority && item->id < best->id)) best = item;
    }
    return best;
}

static const char *execute_job(job *item, cap_monitor *monitor, uintptr_t target, cap_packet *result) {
#if CAP_TASKS
    if (item->index || !strcmp(item->name, "sumBytes"))
        return run_task(item, monitor, target, result);
#else
    (void)result;
#endif
#if !CAP_TASKS || CAP_CUSTOM_COMPUTE
    bool ok = cap_compute((const uint8_t *)item->name, strlen(item->name),
                          (const uint8_t *)item->input, item->bytes, (uintptr_t)monitor, target);
    return blood_last_trap_code() || !ok ? FAILURE : NULL;
#else
    return INVALID;
#endif
}

static THREAD_ENTRY worker(void *unused) {
    (void)unused;
    lock();
    while (!stopping) {
#if CAP_TASKS
        if (collect_index()) continue;
#endif
        job *item = next_job();
        if (!item) { wait_for_work(); continue; }
        item->state = RUNNING;
#if CAP_TASKS
        if (item->index) item->index->running = true;
#endif
        unlock();

        cap_packet result = {0};
        cap_monitor monitor = {checkpoint, item, CAP_COMPUTE_MAX_THREADS, CAP_COMPUTE_MAX_MEMORY - item->bytes};
#if defined(_WIN32) || defined(CAP_SHARED_BRIDGE)
        cap_sink sink = {cap_deliver, (uintptr_t)&result};
        uintptr_t target = (uintptr_t)&sink;
#else
        uintptr_t target = (uintptr_t)&result;
#endif
#if CAP_TASKS
        item->cpu_start = cpu_ms();
#endif
        const char *failure = execute_job(item, &monitor, target, &result);
#if CAP_TASKS
        checkpoint(item, 0, 100);
#endif
        lock();
#if CAP_TASKS
        if (item->index) { item->index->running = false; wake(); }
#endif
        release_input(item);
        if (!item->owner || stopping) clear(item);
        else {
            item->state = DONE;
            if (!item->error && now() >= item->deadline) item->error = TIMEOUT;
            if (!item->error && (failure || !result.data)) item->error = failure ? failure : FAILURE;
            if (!item->error && result.size > monitor.max_memory_bytes) item->error = MEMORY_LIMIT;
            if (!item->error && result.size > (16u << 20) - output_bytes) item->error = BUSY;
            if (!item->error) {
                item->result = result;
                output_bytes += result.size;
                result = (cap_packet){0};
            }
            item->deadline = now();
        }
        cap_release(&result);
    }
    unlock();
    return 0;
}

static bool start(void) {
    while (started < CAP_COMPUTE_WORKERS) {
#ifdef _WIN32
        workers[started] = (HANDLE)_beginthreadex(NULL, 0, worker, NULL, 0, NULL);
        if (!workers[started]) return false;
#else
        if (pthread_create(&workers[started], NULL, worker, NULL)) return false;
#endif
        started++;
    }
    return true;
}

const char *cap_compute_name(const char *command) {
    if (strncmp(command, PREFIX, sizeof PREFIX - 1)) return NULL;
    const char *p = command + sizeof PREFIX - 1;
    if (*p < '0' || *p > '2' || p[1] != '.' || !p[2] || strlen(p + 2) > 50) return NULL;
    return p + 2;
}

static char *number(uint64_t value) {
    char text[64];
    snprintf(text, sizeof text, "{\"ok\":true,\"value\":%llu}", (unsigned long long)value);
    return copy(text);
}

static char *submit(const void *owner, const char *name, const char *input, unsigned priority,
                    const char *window, const char *resources) {
    size_t bytes = strlen(input);
    if (bytes > CAP_COMPUTE_MAX_INPUT) return copy(ERROR_JSON("too_large", "Compute input exceeds its limit."));
    if (bytes > CAP_COMPUTE_MAX_MEMORY) return copy(MEMORY_LIMIT);
    job *slot = NULL;
    uint64_t time = now();
    for (job *item = jobs; item < jobs + COUNT; item++) {
        if (item->state == DONE && time >= item->deadline + 60000) clear(item);
        if (item->state == EMPTY) slot = item;
    }
    if (!slot || bytes > (8u << 20) - input_bytes || !start()) return copy(BUSY);
    char *data = copy(input);
    if (!data) return copy(BUSY);
    *slot = (job){.state = QUEUED, .owner = owner, .id = ++sequence, .input = data, .bytes = bytes,
                  .priority = priority, .deadline = time + CAP_COMPUTE_TIMEOUT_MS, .remaining = CAP_COMPUTE_MAX_WORK};
    memcpy(slot->name, name, strlen(name) + 1);
    input_bytes += bytes;
#if CAP_TASKS
    const char *error = prepare_task(slot, window, resources);
    if (error) { clear(slot); return copy(error); }
#else
    (void)window;
    (void)resources;
#endif
    wake();
    return number(slot->id);
}

static char *poll_job(const void *owner, const char *json, bool cancel) {
    if (!*json || *json == '0' || strlen(json) > 16) return copy(INVALID);
    uint64_t id = 0;
    for (; *json; json++) {
        if (*json < '0' || *json > '9') return copy(INVALID);
        id = id * 10 + (*json - '0');
    }
    for (job *item = jobs; item < jobs + COUNT; item++) {
        if (item->owner != owner || item->id != id) continue;
        if (cancel) {
            abandon(item);
            return number(0);
        }
        if (item->state != DONE && now() >= item->deadline) {
            abandon(item);
            return copy(TIMEOUT);
        }
        if (item->state != DONE) return number(item->progress);
        char *reply;
        if (item->error) reply = copy(item->error);
        else {
            size_t capacity = item->result.size + 32;
            reply = malloc(capacity);
            if (reply) snprintf(reply, capacity, "{\"ok\":true,\"value\":%s}", item->result.data);
        }
#if CAP_TASKS
        if (reply && !item->error && item->index && !strcmp(item->name, "indexFiles"))
            item->index->owner = owner;
#endif
        clear(item);
        return reply;
    }
#if CAP_TASKS
    // Cancellation may cross the poll reply that transferred index ownership.
    if (cancel) {
        for (shard *p = indexes; p < indexes + INDEX_COUNT; ++p) {
            if (p->id != id || p->owner != owner) continue;
            p->owner = NULL;
            wake();
            return number(0);
        }
    }
#endif
    return copy(ERROR_JSON("unknown_job", "Compute job is unavailable."));
}

char *cap_compute_request(const void *owner, const char *command, const char *json, bool allowed) {
    return cap_compute_request_from(owner, command, json, allowed, NULL, NULL);
}

char *cap_compute_request_from(const void *owner, const char *command, const char *json, bool allowed,
                               const char *window, const char *resources) {
    const char *name = cap_compute_name(command);
    char *reply;
    lock();
    if (!owner || stopping) reply = copy(ERROR_JSON("closed", "Application closing."));
    else if (name && !allowed) reply = copy(ERROR_JSON("forbidden", "This window cannot run that job."));
    else if (name) reply = submit(owner, name, json, name[-2] - '0', window, resources);
#if CAP_TASKS
    else if (!strcmp(command, PREFIX "close")) {
        shard *p = lookup_index(owner, json, 0);
        if (p) { p->owner = NULL; wake(); }
        reply = number(0);
    }
#endif
    else if (!strcmp(command, PREFIX "poll")) reply = poll_job(owner, json, false);
    else if (!strcmp(command, PREFIX "cancel")) reply = poll_job(owner, json, true);
    else reply = copy(INVALID);
    unlock();
    return reply;
}

void cap_compute_forget(const void *owner) {
    lock();
    for (job *item = jobs; item < jobs + COUNT; item++)
        if (item->owner == owner) abandon(item);
#if CAP_TASKS
    for (shard *p = indexes; p < indexes + INDEX_COUNT; p++)
        if (p->owner == owner) p->owner = NULL;
    wake();
#endif
    unlock();
}

void cap_compute_shutdown(void) {
    lock();
    stopping = true;
    wake();
    unlock();
    for (unsigned i = 0; i < started; i++) {
#ifdef _WIN32
        WaitForSingleObject(workers[i], INFINITE);
        CloseHandle(workers[i]);
#else
        pthread_join(workers[i], NULL);
#endif
    }
    started = 0;
    lock();
    for (job *item = jobs; item < jobs + COUNT; item++) clear(item);
#if CAP_TASKS
    for (shard *p = indexes; p < indexes + INDEX_COUNT; p++) p->owner = NULL;
    while (collect_index()) {}
#endif
    unlock();
}
