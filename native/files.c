#include "files.h"
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <unistd.h>

static char *read_regular(int fd, size_t limit, size_t *size) {
    if (fd < 0) return NULL;
    struct stat st;
    char *data = NULL;
    if (fstat(fd, &st) || !S_ISREG(st.st_mode) || st.st_size < 0 ||
        (unsigned long long)st.st_size > limit) goto done;
    size_t length = (size_t)st.st_size;
    data = malloc(length + 1);
    if (!data) goto done;
    size_t offset = 0;
    while (offset < length) {
        ssize_t n = read(fd, data + offset, length - offset);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) { free(data); data = NULL; goto done; }
        offset += (size_t)n;
    }
    data[length] = 0;
    *size = length;
done:
    close(fd);
    return data;
}

static const int directory_flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC;
static const int read_flags = O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC;

char *cap_read_asset(const char *root, const char *relative, size_t *size) {
    if (!root || !relative || !*relative || strlen(relative) > 1024 ||
        strpbrk(relative, "\\:%?#")) return NULL;
    // Resolve a single component at a time relative to an open directory.
    // Neither a symlink nor swapping a parent during lookup can escape it.
    int dir = open(root, directory_flags);
    if (dir < 0) return NULL;
    const char *p = relative;
    for (;;) {
        size_t count = strcspn(p, "/");
        if (!count || count > 255 || *p == '.') break;
        char component[256];
        memcpy(component, p, count);
        component[count] = 0;
        for (size_t i = 0; i < count; ++i) {
            unsigned char c = (unsigned char)component[i];
            if (c < 32 || c == 127) { close(dir); return NULL; }
        }
        bool final = !p[count];
        int child = openat(dir, component, final ? read_flags : directory_flags);
        close(dir);
        if (child < 0) return NULL;
        if (final) return read_regular(child, CAP_ASSET_LIMIT, size);
        dir = child;
        p += count + 1;
    }
    close(dir);
    return NULL;
}

char *cap_read_text(const char *path, size_t *size) {
    char *data = read_regular(open(path, read_flags), CAP_TEXT_LIMIT, size);
    if (data && memchr(data, 0, *size)) { free(data); return NULL; }
    return data;
}

const char *cap_mime(const char *path) {
    static const struct { const char *ext, *type; } types[] = {
        {"html", "text/html"}, {"css", "text/css"}, {"js", "text/javascript"},
        {"mjs", "text/javascript"}, {"json", "application/json"}, {"svg", "image/svg+xml"},
        {"png", "image/png"}, {"jpg", "image/jpeg"}, {"jpeg", "image/jpeg"},
        {"webp", "image/webp"}, {"avif", "image/avif"}, {"gif", "image/gif"},
        {"ico", "image/x-icon"}, {"woff2", "font/woff2"}, {"woff", "font/woff"},
        {"ttf", "font/ttf"}, {"otf", "font/otf"}, {"txt", "text/plain"},
        {"mp4", "video/mp4"}, {"webm", "video/webm"}, {"mp3", "audio/mpeg"},
        {"wav", "audio/wav"}, {"wasm", "application/wasm"}
    };
    const char *ext = strrchr(path, '.');
    if (ext) {
        for (size_t i = 0; i < sizeof types / sizeof *types; ++i)
            if (!strcasecmp(ext + 1, types[i].ext)) return types[i].type;
    }
    return "application/octet-stream";
}

static int atomic_set(int dir, const char *name, const char *text) {
    size_t length = strlen(text);
    if (length > CAP_STORE_LIMIT) return -1;
    char pending[64];
    int fd = -1;
    for (int i = 0; i < 100; ++i) {
        snprintf(pending, sizeof pending, ".pending-%ld-%d", (long)getpid(), i);
        fd = openat(dir, pending, O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC | O_NOFOLLOW, 0600);
        if (fd >= 0 || errno != EEXIST) break;
    }
    if (fd < 0) return -1;
    size_t offset = 0;
    while (offset < length) {
        ssize_t n = write(fd, text + offset, length - offset);
        if (n < 0 && errno == EINTR) continue;
        if (n <= 0) break;
        offset += (size_t)n;
    }
    if (!close(fd) && offset == length && !renameat(dir, pending, dir, name)) return 0;
    unlinkat(dir, pending, 0);
    return -1;
}

int cap_store(const char *root, const char *method, const char *key, const char *text, char **value) {
    *value = NULL;
    size_t count = strlen(key);
    if (!count || count > 64) return -1;
    // Hex filenames keep keys distinct on case-insensitive filesystems.
    char name[134];
    for (size_t i = 0; i < count; ++i)
        snprintf(name + i * 2, 3, "%02x", (unsigned char)key[i]);
    memcpy(name + count * 2, ".json", 6);
    int dir = open(root, directory_flags);
    if (dir < 0) return -1;
    int result = -1;
    if (!strcmp(method, "cap.store.get")) {
        int fd = openat(dir, name, read_flags);
        size_t length = 0;
        if (fd < 0 && errno == ENOENT) result = 0;
        if (fd >= 0) {
            *value = read_regular(fd, CAP_STORE_LIMIT, &length);
            if (*value && !memchr(*value, 0, length)) result = 0;
            else { free(*value); *value = NULL; }
        }
    } else if (!strcmp(method, "cap.store.set")) {
        result = atomic_set(dir, name, text);
    } else if (!strcmp(method, "cap.store.remove")) {
        if (!unlinkat(dir, name, 0) || errno == ENOENT) result = 0;
    }
    close(dir);
    return result;
}
