// dev --live only. The desktop host owns one session and serializes all calls
// on its Blood worker between startup and shutdown, including version changes.
#include "runtime.h"
#if CAP_BUFFERS
#include "buffer.h"
#endif
#include "../bridge/deliver.h"
#include <dlfcn.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#if !CAP_DEV || !CAP_LIVE
#error Live Blood requires a development host
#endif

#ifdef __APPLE__
#define SUFFIX ".dylib"
#else
#define SUFFIX ".so"
#endif
#define SINK(out) ((uintptr_t)&(cap_sink){cap_deliver, (uintptr_t)(out)})

typedef struct {
    void *image;
    uint64_t token;
    __typeof__(&cap_start) start;
    __typeof__(&cap_stop) stop;
    __typeof__(&cap_call) call;
    __typeof__(&cap_live_snapshot) snapshot;
    __typeof__(&cap_live_restore) restore;
    __typeof__(&blood_last_trap_code) trap;
    __typeof__(&blood_last_trap_msg) message;
} Bridge;

static Bridge current;
static uint64_t host_id;
static char attempted[17];

static bool failed(Bridge *bridge) {
    int code = bridge->trap();
    if (!code) return false;
    const char *message = bridge->message();
    fprintf(stderr, "Capillary: Blood trap %d: %s\n", code, message ? message : "unknown");
    return true;
}

static void retire(Bridge *bridge) {
    if (bridge->token) {
        bool ok = bridge->stop(bridge->token);
        if (failed(bridge) || !ok) fprintf(stderr, "Capillary: could not release Blood session\n");
    }
    if (bridge->image) dlclose(bridge->image);
    *bridge = (Bridge){0};
}

static bool load(Bridge *bridge, const char *path) {
    // Blood registers thread-exit hooks on worker threads. Their code must
    // remain mapped after the session and our dlopen reference are released.
    bridge->image = dlopen(path, RTLD_NOW | RTLD_LOCAL | RTLD_NODELETE);
    if (!bridge->image) goto error;
#define BIND(field, symbol) if (!(bridge->field = dlsym(bridge->image, #symbol))) goto error
    BIND(start, cap_start);
    BIND(stop, cap_stop);
    BIND(call, cap_call);
    BIND(snapshot, cap_live_snapshot);
    BIND(restore, cap_live_restore);
    BIND(trap, blood_last_trap_code);
    BIND(message, blood_last_trap_msg);
#undef BIND
    return true;
error:
    fprintf(stderr, "Capillary: cannot load live Blood bridge: %s\n", dlerror());
    retire(bridge);
    return false;
}

// The atomic marker carries only a fixed-width generation, never a path.
static bool candidate(Bridge *bridge) {
    const char *root = getenv("CAP_LIVE_DIR");
    char path[PATH_MAX], generation[sizeof attempted];
    if (!root || root[0] != '/' || strlen(root) + sizeof generation + sizeof SUFFIX >= sizeof path)
        return false;
    snprintf(path, sizeof path, "%s/current", root);
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) return false;
    ssize_t size = read(fd, generation, sizeof generation);
    close(fd);
    if (size != sizeof generation - 1) return false;
    generation[size] = 0;
    if (strspn(generation, "0123456789abcdef") != sizeof generation - 1 || !strcmp(generation, attempted)) return false;
    memcpy(attempted, generation, sizeof attempted);
    snprintf(path, sizeof path, "%s/%s" SUFFIX, root, attempted);
    return load(bridge, path);
}

uint64_t cap_create(cap_packet *config) {
    *config = (cap_packet){0};
    if (current.token) return 0;
    attempted[0] = 0;
    if (!candidate(&current)) return 0;
    current.token = current.start(SINK(config));
    if (failed(&current) || !current.token || !config->data) {
        retire(&current);
        return 0;
    }
    // The host handle stays stable. Each runtime only sees its own box token.
    return ++host_id;
}

static void update(void) {
    Bridge next = {0};
    if (!candidate(&next)) return;
    cap_packet snapshot = {0}, problem = {0};
    bool ok = current.snapshot(current.token, SINK(&snapshot));
    if (failed(&current) || !ok || !snapshot.data) {
        fprintf(stderr, "Capillary: Blood snapshot failed (4 MiB limit). Keeping previous version.\n");
    } else {
        next.token = next.restore((const uint8_t *)snapshot.data, snapshot.size, SINK(&problem));
        if (failed(&next) || !next.token) {
            fprintf(stderr, "Capillary: %s Keeping previous version.\n",
                    problem.data ? problem.data : "Incompatible Blood state. Restart dev to reset it.");
        } else {
            retire(&current);
            current = next;
            next = (Bridge){0};
            fprintf(stderr, "Capillary: live Blood updated. Session preserved.\n");
        }
    }
    cap_release(&snapshot);
    cap_release(&problem);
    retire(&next);
}

cap_packet cap_dispatch(uint64_t session, enum cap_kind kind,
                        const char *window, const char *name, const char *json) {
    cap_packet packet = {0};
    if (!current.token || session != host_id) return packet;
    if (kind != CAP_QUITTING) update();
    bool ok = current.call(current.token, kind, (const uint8_t *)window, strlen(window),
                           (const uint8_t *)name, strlen(name),
                           (const uint8_t *)json, strlen(json), SINK(&packet));
    if (failed(&current) || !ok) cap_release(&packet);
    return packet;
}

void cap_destroy(uint64_t session) {
    if (session != host_id) return;
#if CAP_BUFFERS
    cap_buffers_clear();
#endif
    retire(&current);
}
