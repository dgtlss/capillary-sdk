#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Uses the header and library produced by tools/check-core.sh.
clang -O2 -Wall -Werror -fobjc-arc -mmacosx-version-min=15 -Ibuild -Inative \
    -DCAP_TEST=1 -DCAP_DESKTOP=1 -DCAP_PRESENCE=1 -Dmain=CapHostMain \
    tests/macos-desktop.m tests/macos.m native/macos/*.m native/runtime.c native/files.c \
    build/libCapillary.a -framework AppKit -framework WebKit -framework Carbon \
    -framework Quartz -framework ServiceManagement -framework UserNotifications -framework LocalAuthentication \
    -o build/macos-desktop-test
build/macos-desktop-test
