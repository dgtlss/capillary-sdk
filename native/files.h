#pragma once
#include <stddef.h>

#define CAP_ORIGIN "capillary://app/"
#define CAP_CSP "default-src 'none'; script-src 'self'; style-src 'self'; " \
    "img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; " \
    "connect-src 'self'; frame-src 'none'; frame-ancestors 'none'; " \
    "object-src 'none'; base-uri 'none'; form-action 'none'"

enum { CAP_ASSET_LIMIT = 32 << 20, CAP_TEXT_LIMIT = 1 << 20, CAP_STORE_LIMIT = 512 << 10 };

// Successful reads return a malloc-owned, NUL-terminated buffer. The size
// excludes the terminator. Always free it, including for an empty file.
char *cap_read_asset(const char *root, const char *relative, size_t *size);
char *cap_read_text(const char *path, size_t *size);
const char *cap_mime(const char *path);

// The host creates a per-application directory with mode 0700. On success
// *value is NULL for a missing key, or malloc-owned JSON for an existing key.
int cap_store(const char *root, const char *method, const char *key, const char *text, char **value);
