#include "buffer.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>
#ifndef _WIN32
#include <unistd.h>
#endif

static cap_buffer *read_range(const char *path) {
    return cap_buffer_open("resources", "main", path);
}

int main(void) {
    const char *path = CAP_BUFFER_PREFIX "file/65535/3";
    assert(!cap_buffer_open("resources", "guest", path));
    assert(!cap_buffer_open("resources", NULL, path));
    assert(!read_range("file/0/1"));
    const char *invalid[] = {
        "file/65537/2", "file/65538/1", "file/1/0", "file/0/999999999999999999999999999",
        "file/-1/1", "file/+0/1", "file/1/2.js", "file/0//1", "file/1/1/", "file//1",
        "file/01/1", "file/0/01", "File/0/1", "unknown/0/1", "../file/0/1", "result/0/1",
    };
    for (size_t i = 0; i < sizeof invalid / sizeof *invalid; ++i) {
        char test[128];
        snprintf(test, sizeof test, CAP_BUFFER_PREFIX "%s", invalid[i]);
        assert(!read_range(test));
    }
    cap_buffer *mapped = read_range(path);
    assert(mapped && mapped->size == 3 && !memcmp(mapped->data, "end", 3));
    cap_buffer_close(mapped);
    assert(remove("resources/Buffer0.bin") == 0);
    assert(!read_range(path));
    FILE *short_file = fopen("resources/Buffer0.bin", "wb");
    assert(short_file && fclose(short_file) == 0);
    assert(!read_range(path));
#ifndef _WIN32
    assert(unlink("resources/Buffer0.bin") == 0);
    assert(symlink("../input", "resources/Buffer0.bin") == 0);
    assert(!read_range(path));
#endif

    uint8_t data[] = {0, 1, 2, 255};
    assert(!cap_buffer_publish("missing", data, 4));
    assert(!cap_buffer_publish("file", data, 4));
    assert(!cap_buffer_publish("result", data, 3));
    assert(cap_buffer_publish("result", data, 4));
    data[1] = 42;
    const char *result = CAP_BUFFER_PREFIX "result/1/3";
    cap_buffer *old = read_range(result);
    assert(old && old->size == 3 && old->data[0] == 1 && old->data[2] == 255);
    assert(cap_buffer_publish("result", data, 4));
    assert(!cap_buffer_publish("result", data, 1));
    assert(!cap_buffer_open("resources", "guest", result));
    cap_buffer *held[15];
    for (int i = 0; i < 15; ++i) {
        held[i] = read_range(result);
        assert(held[i] && held[i]->data[0] == 42);
    }
    assert(!read_range(result));
    cap_buffer_close(held[0]);
    held[0] = read_range(result);
    assert(held[0]);
    cap_buffers_clear();
    assert(old->data[0] == 1 && held[0]->data[0] == 42);
    cap_buffer_close(old);
    for (int i = 0; i < 15; ++i) cap_buffer_close(held[i]);
    assert(!read_range(result));
    cap_buffers_clear();
    return 0;
}
