# System info

Read the logical processor count and physical memory in MiB reported by the operating system. Windows reports the calling thread's processor group. The helper reads no serial numbers or host names.

## Usage

    const { logicalCores, memoryMiB } = await capillary.process.run("capillary_system-info", "about");

## Settings

Add "capillary_system-info" to services.process in capillary.json. Grant .Process only to trusted windows in src/main.blood. The grant covers every allowlisted helper. Each call starts a separate executable with the app's privileges. The helper accepts only "about" and exits after one response.
