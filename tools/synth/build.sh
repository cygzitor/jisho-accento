#!/bin/sh
# Ricompila docs/audio/synth.wasm.
# Uso: HTS_SRC=/percorso/hts_engine_API/src ZIG="python3 -m ziglang" sh tools/synth/build.sh
# I sorgenti di hts_engine sono inclusi nell'sdist di pyopenjtalk (PyPI).
set -e
cd "$(dirname "$0")"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
cp "$HTS_SRC"/lib/HTS_* "$TMP"
# fpos_t.__pos esiste solo in glibc: usa ftell().
sed -i.bak 's/return (size_t) pos\.__pos;/return (size_t) ftell((FILE *) fp->pointer);/' "$TMP/HTS_misc.c"
${ZIG:-zig} cc -target wasm32-wasi -O3 -mexec-model=reactor -s -w \
  -I"$HTS_SRC/include" -I"$TMP" synth.c "$TMP"/HTS_*.c \
  -Wl,-z,stack-size=1048576 -o ../../docs/audio/synth.wasm
