#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Exercise the webview and reuse its exact Blood configuration in the GTK test.
python3 capillary smoke tests/hybrid
work=tests/hybrid/.capillary/workspace
clang -O2 -Wall -Werror -Inative -I"$work" -DCAP_HYBRID=1 -DCAP_DEV=0 -DCAP_TEST=0 \
    tests/linux-hybrid.c native/linux/controls.c native/linux/menu.c native/linux/window.c \
    native/linux/runtime.c native/linux/operations.c native/linux/assets.c \
    native/runtime.c native/files.c "$work/libCapillary.a" \
    $(pkg-config --cflags --libs webkit2gtk-4.1 json-glib-1.0) -lpthread -lm -o "$work/linux-hybrid"
"$work/linux-hybrid"
