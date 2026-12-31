#include "buffer.h"
#include <stdlib.h>
#include <stdio.h>
#include <string.h>

#ifdef _WIN32
#include <windows.h>
static SRWLOCK mutex = SRWLOCK_INIT;
static void lock(void) { AcquireSRWLockExclusive(&mutex); }
static void unlock(void) { ReleaseSRWLockExclusive(&mutex); }
extern HANDLE cap_open_buffer_file(const char *filename);
#else
#include <fcntl.h>
#include <pthread.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
static pthread_mutex_t mutex = PTHREAD_MUTEX_INITIALIZER;
static void lock(void) { pthread_mutex_lock(&mutex); }
static void unlock(void) { pthread_mutex_unlock(&mutex); }
#endif

typedef struct {
    size_t refs;
    uint8_t data[];
} Snapshot;

typedef struct {
    const char *name, *filename;
    size_t size;
    const char *windows[33];
    Snapshot *latest;
} Slot;

static Slot slots[] = {
#include "buffer_config.h"
};
#define SLOT_COUNT (sizeof slots / sizeof *slots)

typedef struct {
    cap_buffer view;
    Snapshot *snapshot;
    void *mapping;
    size_t charge;
} Reader;

static size_t readers, pinned;
enum { MAX_BYTES = 64 << 20, MAX_PINNED = 128 << 20, MAX_READERS = 16 };

static Slot *find(const char *name, size_t length) {
    if (!length || length > 64) return NULL;
    for (size_t i = 0; i < SLOT_COUNT; ++i)
        if (strlen(slots[i].name) == length && !memcmp(slots[i].name, name, length)) return &slots[i];
    return NULL;
}

static void drop(Snapshot *snapshot) {
    if (snapshot && !--snapshot->refs) free(snapshot);
}

bool cap_buffer_publish(const char *name, const uint8_t *data, size_t size) {
    Slot *slot = find(name, strlen(name));
    if (!slot || slot->filename || !data || !size || size != slot->size || size > MAX_BYTES) return false;
    Snapshot *next = malloc(sizeof *next + size);
    if (!next) return false;
    next->refs = 1;
    memcpy(next->data, data, size);
    lock();
    drop(slot->latest);
    slot->latest = next;
    unlock();
    return true;
}

void cap_buffers_clear(void) {
    lock();
    for (size_t i = 0; i < SLOT_COUNT; ++i) {
        drop(slots[i].latest);
        slots[i].latest = NULL;
    }
    unlock();
}

static void *map_file(const char *resources, const Slot *slot, size_t start, size_t span) {
    void *result = NULL;
#ifdef _WIN32
    (void)resources;
    HANDLE file = cap_open_buffer_file(slot->filename);
    if (!file) return NULL;
    LARGE_INTEGER size;
    if (GetFileSizeEx(file, &size) && size.QuadPart == (LONGLONG)slot->size) {
        HANDLE mapping = CreateFileMappingW(file, NULL, PAGE_READONLY, 0, 0, NULL);
        if (mapping) {
            result = MapViewOfFile(mapping, FILE_MAP_READ, 0, (DWORD)start, span);
            CloseHandle(mapping);
        }
    }
    CloseHandle(file);
#else
    if (!resources) return NULL;
    int dir = open(resources, O_DIRECTORY | O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    if (dir < 0) return NULL;
    int fd = openat(dir, slot->filename, O_RDONLY | O_NONBLOCK | O_CLOEXEC | O_NOFOLLOW);
    close(dir);
    if (fd < 0) return NULL;
    struct stat info;
    if (!fstat(fd, &info) && S_ISREG(info.st_mode) && info.st_size == (off_t)slot->size) {
        result = mmap(NULL, span, PROT_READ, MAP_PRIVATE, fd, (off_t)start);
        if (result == MAP_FAILED) result = NULL;
    }
    close(fd);
#endif
    return result;
}

void cap_buffer_close(void *view) {
    Reader *reader = view;
    if (!reader) return;
    if (reader->mapping) {
#ifdef _WIN32
        UnmapViewOfFile(reader->mapping);
#else
        munmap(reader->mapping, reader->charge);
#endif
    }
    lock();
    drop(reader->snapshot);
    pinned -= reader->charge;
    --readers;
    unlock();
    free(reader);
}

// Parse canonical decimal ranges only. Check the limit before multiplying.
static bool number(const char **cursor, char end, size_t *value) {
    const char *p = *cursor;
    if (*p < '0' || *p > '9' || (*p == '0' && p[1] != end)) return false;
    size_t n = 0;
    while (*p >= '0' && *p <= '9') {
        if (n > MAX_BYTES / 10) return false;
        n = n * 10 + (*p++ - '0');
    }
    if (*p != end || n > MAX_BYTES) return false;
    *cursor = p + 1;
    *value = n;
    return true;
}

cap_buffer *cap_buffer_open(const char *resources, const char *window, const char *path) {
    if (!window || !path || strncmp(path, CAP_BUFFER_PREFIX, sizeof CAP_BUFFER_PREFIX - 1)) return NULL;
    const char *name = path + sizeof CAP_BUFFER_PREFIX - 1;
    const char *p = strchr(name, '/');
    Slot *slot = p ? find(name, (size_t)(p - name)) : NULL;
    if (!slot || slot->size > MAX_BYTES) return NULL;
    size_t grant = 0;
    while (slot->windows[grant] && strcmp(window, slot->windows[grant])) ++grant;
    if (!slot->windows[grant]) return NULL;
    ++p;
    size_t offset, length;
    if (!number(&p, '/', &offset) || !number(&p, 0, &length) || !length ||
        offset >= slot->size || length > slot->size - offset) return NULL;

    // Map from the nearest allocation boundary. Dynamic reads pin the full
    // result because a new publication can replace it during transfer.
#ifdef _WIN32
    SYSTEM_INFO info;
    GetSystemInfo(&info);
    size_t page = info.dwAllocationGranularity;
#else
    long page = sysconf(_SC_PAGESIZE);
    if (page <= 0) return NULL;
#endif
    size_t delta = offset % page;
    size_t charge = slot->filename ? length + delta : slot->size;
    Reader *reader = calloc(1, sizeof *reader);
    if (!reader) return NULL;
    lock();
    if (readers >= MAX_READERS || charge > MAX_PINNED - pinned || (!slot->filename && !slot->latest)) {
        unlock();
        free(reader);
        return NULL;
    }
    ++readers;
    pinned += charge;
    reader->charge = charge;
    reader->snapshot = slot->latest;
    if (reader->snapshot) ++reader->snapshot->refs;
    unlock();
    if (reader->snapshot) {
        reader->view.data = reader->snapshot->data + offset;
    } else {
        reader->mapping = map_file(resources, slot, offset - delta, charge);
        if (!reader->mapping) { cap_buffer_close(reader); return NULL; }
        reader->view.data = (const uint8_t *)reader->mapping + delta;
    }
    reader->view.size = length;
    return &reader->view;
}

#if CAP_TASKS
cap_buffer *cap_buffer_named(const char *resources, const char *window, const char *name) {
    Slot *slot = find(name, strlen(name));
    if (!slot) return NULL;
    char path[128];
    snprintf(path, sizeof path, CAP_BUFFER_PREFIX "%s/0/%zu", name, slot->size);
    return cap_buffer_open(resources, window, path);
}
#endif
