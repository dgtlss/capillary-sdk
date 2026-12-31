#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# Reuse the core library from tools/check-core.sh with the real AppKit host.
clang -O2 -Wall -Werror -fobjc-arc -mmacosx-version-min=15 -Ibuild -Inative \
    -DCAP_TEST=1 -DCAP_HYBRID=1 -Dmain=CapHostMain \
    tests/macos-hybrid.m tests/macos.m native/macos/*.m native/runtime.c native/files.c \
    build/libCapillary.a -framework AppKit -framework WebKit -o build/macos-hybrid-test
build/macos-hybrid-test
CAP_TEST_MINIMUM=1 CAP_TEST_APPEARANCE=light build/macos-hybrid-test
