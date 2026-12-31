#pragma once
#include <stdbool.h>

// Called on the UI thread after the platform has verified the sending frame.
// The owner is an opaque window identity, never dereferenced by the workers.
// Call forget before reusing the window or navigating to a new document.
const char *cap_compute_name(const char *command);
char *cap_compute_request(const void *owner, const char *command, const char *json, bool allowed);
void cap_compute_forget(const void *owner);
void cap_compute_shutdown(void);
