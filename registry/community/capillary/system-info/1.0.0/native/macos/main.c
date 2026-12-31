#include <stdio.h>
#include <stdint.h>
#include <string.h>
#include <sys/sysctl.h>

int main(void) {
    char input[8];
    if (fread(input, 1, sizeof input, stdin) != 7 || ferror(stdin) || memcmp(input, "\"about\"", 7)) return 1;
    uint64_t bytes;
    int cores;
    size_t size = sizeof bytes;
    if (sysctlbyname("hw.memsize", &bytes, &size, NULL, 0)) return 1;
    size = sizeof cores;
    if (sysctlbyname("hw.logicalcpu", &cores, &size, NULL, 0)) return 1;
    printf("{\"logicalCores\":%d,\"memoryMiB\":%llu}\n", cores, (unsigned long long)(bytes >> 20));
    return 0;
}
