#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/Services.app/Contents/MacOS"
bin="$tmp/Services.app/Contents/MacOS"
# No Blood exports are called by the standalone service tests.
touch "$tmp/Capillary.h"
compile() {
    clang -Wall -Werror -O2 -fobjc-arc -mmacosx-version-min=15 -I native -I "$tmp" "$@"
}
compile -DCAP_SERVICES=0 -c native/macos/Services.m -o "$tmp/disabled.o"
test -z "$(nm -g "$tmp/disabled.o")"
compile -DCAP_SERVICES=1 -DCAP_TEST=0 -c native/macos/Services.m -o "$tmp/release.o"
compile -DCAP_SERVICES=1 -DCAP_TEST=1 tests/services-mac.m -framework Foundation -lsqlite3 -o "$bin/Services"
cp "$bin/Services" "$bin/helper"
ln -s helper "$bin/link"
CAP_TEST_DIR="$tmp" "$bin/Services"
