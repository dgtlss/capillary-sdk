// Included by compute.c. All shard ownership changes run under its mutex.
// A queued/running job pins a shard. Only a successful poll publishes it.
#if CAP_BUFFERS
#include "buffer.h"
#endif
#define CPU_LIMIT ERROR_JSON("cpu_limit", "Worker CPU budget exceeded.")
#define UNKNOWN_INDEX ERROR_JSON("unknown_index", "This index is closed or unavailable.")
#define BUFFER_UNAVAILABLE ERROR_JSON("buffer_unavailable", "This buffer is unavailable.")
#define INDEX_COUNT 256
#define INDEX_LIMIT (128u << 20)

typedef struct shard {
    const void *owner;
    uint64_t id, token;
    size_t charge, refs;
    bool running;
} shard;

static shard indexes[INDEX_COUNT];
static size_t index_bytes;

static uint64_t cpu_ms(void) {
#ifdef _WIN32
    FILETIME created, exited, kernel, user;
    if (!GetThreadTimes(GetCurrentThread(), &created, &exited, &kernel, &user)) return UINT64_MAX;
    return ((((uint64_t)kernel.dwHighDateTime << 32) | kernel.dwLowDateTime) +
            (((uint64_t)user.dwHighDateTime << 32) | user.dwLowDateTime)) / 10000;
#else
    struct timespec ts;
    if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &ts)) return UINT64_MAX;
    return (uint64_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
#endif
}

// Parse only a canonical positive ID. Blood sees the query, never a caller's
// choice of box token. The close operation cannot affect another document.
static shard *lookup_index(const void *owner, const char *s, char end) {
    if (*s < '1' || *s > '9') return NULL;
    uint64_t id = 0;
    while (*s >= '0' && *s <= '9') {
        if (id > 900719925474099ULL) return NULL;
        id = id * 10 + (*s++ - '0');
    }
    if (*s != end) return NULL;
    for (shard *p = indexes; p < indexes + INDEX_COUNT; ++p)
        if (p->owner == owner && p->id == id) return p;
    return NULL;
}

static void release_task(job *item) {
    free(item->resources);
    if (item->index && !--item->index->refs && !item->index->owner) wake();
}

// Never call a Blood destructor on the UI thread or with the pool locked.
static bool collect_index(void) {
    for (shard *p = indexes; p < indexes + INDEX_COUNT; ++p) {
        if (!p->charge || p->refs || p->owner) continue;
        uint64_t token = p->token;
        p->refs = 1;
        unlock();
        if (token) cap_task_drop(token);
        lock();
        index_bytes -= p->charge;
        *p = (shard){0};
        return true;
    }
    return false;
}

static const char *prepare_task(job *item, const char *window, const char *resources) {
    if (!strcmp(item->name, "indexFiles")) {
        // Charge for postings, term keys, documents and the per-shard tables.
        size_t charge = 4096 + item->bytes * 32;
        if (charge + item->bytes > CAP_COMPUTE_MAX_MEMORY || charge > INDEX_LIMIT - index_bytes)
            return MEMORY_LIMIT;
        for (shard *p = indexes; p < indexes + INDEX_COUNT; ++p) {
            if (p->charge) continue;
            *p = (shard){.id = item->id, .charge = charge, .refs = 1};
            index_bytes += charge;
            item->index = p;
            return NULL;
        }
        return BUSY;
    }
    if (!strcmp(item->name, "search")) {
        if (item->input[0] != '[' || item->input[item->bytes - 1] != ']') return INVALID;
        item->index = lookup_index(item->owner, item->input + 1, ',');
        if (!item->index) return UNKNOWN_INDEX;
        ++item->index->refs;
        return NULL;
    }
    if (!strcmp(item->name, "sumBytes")) {
        if (!window || strlen(window) > 64 || item->bytes < 3 || item->bytes > 66 ||
            item->input[0] != '"' || item->input[item->bytes - 1] != '"') return INVALID;
        memcpy(item->window, window, strlen(window) + 1);
        if (resources && !(item->resources = copy(resources))) return BUSY;
        return NULL;
    }
#if CAP_CUSTOM_COMPUTE
    return NULL;
#else
    return INVALID;
#endif
}

static const char *sum_bytes(job *item, cap_packet *result) {
#if CAP_BUFFERS
    item->input[item->bytes - 1] = 0;
    cap_buffer *view = cap_buffer_named(item->resources, item->window, item->input + 1);
    if (!view) return BUFFER_UNAVAILABLE;
    if (view->size > CAP_COMPUTE_MAX_MEMORY - item->bytes) {
        cap_buffer_close(view);
        return MEMORY_LIMIT;
    }
    uint64_t total = 0;
    for (size_t offset = 0; offset < view->size;) {
        size_t n = view->size - offset;
        if (n > 65536) n = 65536;
        if (!checkpoint(item, n, (uint32_t)(offset * 100 / view->size))) break;
        for (size_t i = 0; i < n; i++) total += view->data[offset + i];
        offset += n;
    }
    cap_buffer_close(view);
    result->data = number(total);
    if (result->data) result->size = strlen(result->data);
    return NULL;
#else
    (void)item;
    (void)result;
    return BUFFER_UNAVAILABLE;
#endif
}

// No window pointers, file paths, session state or renderer-supplied native
// handles cross the Blood boundary. Only workers touch the shared index data.
static const char *run_task(job *item, cap_monitor *monitor, uintptr_t target, cap_packet *result) {
    if (!strcmp(item->name, "sumBytes")) return sum_bytes(item, result);
    if (!checkpoint(item, item->bytes, 0)) return NULL;
    if (!strcmp(item->name, "indexFiles")) {
        item->index->token = cap_task_index((const uint8_t *)item->input, item->bytes, (uintptr_t)monitor);
        if (blood_last_trap_code()) return FAILURE;
        if (!item->index->token) return INVALID;
        result->data = number(item->id);
        if (result->data) result->size = strlen(result->data);
        return NULL;
    }
    const char *query = strchr(item->input, ',') + 1;
    size_t bytes = (size_t)(item->input + item->bytes - 1 - query);
    if (bytes > 4096) return INVALID;
    // Fuzzy queries can visit every term in the shard.
    if (!checkpoint(item, (item->index->charge - 4096) / 32, 10)) return NULL;
    bool ok = cap_task_search(item->index->token, (const uint8_t *)query, bytes, target);
    if (blood_last_trap_code()) return FAILURE;
    return ok ? NULL : INVALID;
}
