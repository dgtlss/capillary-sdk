// Snapshot the same counters for the host and each live helper.
#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/resource.h>

int main(int argc, char **argv) {
    mach_timebase_info_data_t timebase;
    if (mach_timebase_info(&timebase) != KERN_SUCCESS) return 1;
    for (int i = 1; i < argc; ++i) {
        int pid = atoi(argv[i]);
        struct rusage_info_v0 usage;
        unsigned long long energy = 0;
#ifdef RUSAGE_INFO_V6
        struct rusage_info_v6 full = {0};
        if (proc_pid_rusage(pid, RUSAGE_INFO_V6, (rusage_info_t *)&full) == 0) {
            usage.ri_user_time = full.ri_user_time;
            usage.ri_system_time = full.ri_system_time;
            usage.ri_phys_footprint = full.ri_phys_footprint;
            energy = full.ri_energy_nj;
        } else
#endif
        if (proc_pid_rusage(pid, RUSAGE_INFO_V0, (rusage_info_t *)&usage)) {
            perror("proc_pid_rusage");
            return 1;
        }
        // Darwin counts user and system time in Mach absolute time units.
        double ns = (double)(usage.ri_user_time + usage.ri_system_time) * timebase.numer / timebase.denom;
        printf("%llu %.0f %llu\n", (unsigned long long)usage.ri_phys_footprint, ns, energy);
    }
}
