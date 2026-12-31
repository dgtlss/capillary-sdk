#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdio.h>
#include <string.h>

int main(void) {
    char input[8];
    if (fread(input, 1, sizeof input, stdin) != 7 || ferror(stdin) || memcmp(input, "\"about\"", 7)) return 1;
    MEMORYSTATUSEX memory = {sizeof memory};
    SYSTEM_INFO info;
    GetNativeSystemInfo(&info);
    if (!GlobalMemoryStatusEx(&memory)) return 1;
    printf("{\"logicalCores\":%lu,\"memoryMiB\":%llu}\n", info.dwNumberOfProcessors, memory.ullTotalPhys >> 20);
    return 0;
}
