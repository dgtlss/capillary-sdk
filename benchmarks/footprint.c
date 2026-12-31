// Use the same physical footprint counter for both hosts and helper processes.
#include <libproc.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>

int main(int argc, char **argv) {
    for (int i = 1; i < argc; ++i) {
        struct rusage_info_v0 usage;
        if (proc_pid_rusage(atoi(argv[i]), RUSAGE_INFO_V0, (rusage_info_t *)&usage)) {
            perror("proc_pid_rusage");
            return 1;
        }
        printf("%llu\n", (unsigned long long)usage.ri_phys_footprint);
    }
}
