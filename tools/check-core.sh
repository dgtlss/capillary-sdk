#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
compiler=${BLOOD:-$(command -v blood || printf '%s' "$HOME/.blood/bin/blood")}
"$compiler" check
"$compiler" lint
"$compiler" test
mkdir -p build
"$compiler" build bridge --emit staticlib --opt s --emit-header build/Capillary.h -o build/libCapillary.a
clang -O2 -Wall -Wextra -Werror -Ibuild -Inative tests/runtime.c native/runtime.c \
    build/libCapillary.a -lpthread -lm -o build/runtime-test
build/runtime-test
clang -O2 -Wall -Wextra -Werror -Inative tests/files.c native/files.c -o build/files-test
build/files-test
