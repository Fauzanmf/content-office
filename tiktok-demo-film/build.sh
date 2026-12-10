#!/bin/sh
# One command: picture, events, score, mux. Output: tiktok-demo.mp4 (1920x1080, 30 fps, about -14 LUFS).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
LIB=${LIB:-/Users/macbook/lemo-opuscar}
export LIB
[ -f "$LIB/core/render/video.mjs" ] || { echo "set LIB to the library folder"; exit 1; }
mkdir -p "$HERE/out"
cd "$LIB"
node core/render/events.mjs "$HERE"
node core/render/video.mjs "$HERE" --fps 30 --workers 3 --out "$HERE/out/video.mp4"
"$LIB/.venv/bin/python" "$HERE/mix.py"
sh core/render/mux.sh "$HERE/out/video.mp4" "$HERE/out/mix.wav" "$HERE/tiktok-demo.mp4" 30 0
