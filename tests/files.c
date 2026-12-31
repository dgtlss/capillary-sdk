#include "files.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

int main(void) {
    char path[] = "/tmp/capillary-files.XXXXXX";
    assert(mkdtemp(path) && !chdir(path) && !mkdir("web", 0700));
    assert(!mkdir("web/sub", 0700) && !mkdir("data", 0700));
    FILE *out = fopen("web/sub/a.js", "w");
    assert(out && fputs("ok", out) >= 0 && !fclose(out));
    assert(!symlink("sub", "web/link"));
    assert(!symlink("sub/a.js", "web/file"));
    assert(!mkfifo("web/pipe", 0600));
    size_t size;
    const char *invalid[] = {
        "../web/sub/a.js", "./sub/a.js", "/sub/a.js", "sub//a.js", "sub/", "link/a.js",
        "file", "pipe", "sub", "sub/a.js?x", "sub/a.js#x", "sub/%2e%2e/a.js", "sub\\a.js"
    };
    for (size_t i = 0; i < sizeof invalid / sizeof *invalid; ++i)
        assert(!cap_read_asset("web", invalid[i], &size));
    char *read = cap_read_asset("web", "sub/a.js", &size);
    assert(read && size == 2 && !strcmp(read, "ok"));
    free(read);
    assert(!strcmp(cap_mime("main.MJS"), "text/javascript"));

    char *value;
    assert(!cap_store("data", "cap.store.get", "x", "", &value) && !value);
    assert(!cap_store("data", "cap.store.set", "x", "123", &value));
    assert(!cap_store("data", "cap.store.set", "X", "456", &value));
    assert(!cap_store("data", "cap.store.set", "x", "789", &value));
    assert(!cap_store("data", "cap.store.get", "x", "", &value) && !strcmp(value, "789"));
    free(value);
    assert(!cap_store("data", "cap.store.get", "X", "", &value) && !strcmp(value, "456"));
    free(value);
    assert(!cap_store("data", "cap.store.remove", "x", "", &value));
    assert(!cap_store("data", "cap.store.remove", "X", "", &value));
    assert(!symlink("../web/sub/a.js", "data/78.json"));
    assert(cap_store("data", "cap.store.get", "x", "", &value) && !value);
    assert(!unlink("data/78.json") && !rmdir("data"));
    assert(!unlink("web/pipe") && !unlink("web/link") && !unlink("web/file"));
    assert(!unlink("web/sub/a.js") && !rmdir("web/sub") && !rmdir("web"));
    assert(!chdir("/") && !rmdir(path));
    puts("File and store isolation OK.");
}
