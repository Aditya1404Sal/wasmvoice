#!/usr/bin/env bash
# Usage: tools/transcribe/make-fixtures.sh
# Makes the decoder's test files in tests/fixtures/transcribe/ with ffmpeg: a 1 kHz tone for 3 s, 1 s of silence,
# then a 440 Hz tone for 2 s, at 44.1 kHz stereo. tone.wav is 8 kHz mono: 16-bit stereo at 44.1 kHz is 1 MB.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="$ROOT/tests/fixtures/transcribe"
mkdir -p "$OUT"

wave="if(lt(t,3),0.25*sin(2*PI*1000*t),if(lt(t,4),0,0.25*sin(2*PI*440*t)))"
tone=(-f lavfi -i "aevalsrc=exprs='$wave|$wave':s=44100:d=6")
video=(-f lavfi -i "color=c=gray:s=64x64:r=10:d=6")
# The last argument is the output; bitexact makes the same bytes on each run.
ff() { ffmpeg -hide_banner -loglevel error -y "${@:1:$#-1}" -map_metadata -1 -fflags +bitexact -flags +bitexact "${@: -1}"; }

ff "${tone[@]}" -c:a libmp3lame -b:a 64k "$OUT/tone.mp3"
ff "${tone[@]}" -c:a aac -b:a 64k "$OUT/tone.m4a"
ff "${tone[@]}" "${video[@]}" -c:a aac -b:a 64k -c:v mpeg4 -q:v 20 "$OUT/tone.mp4"
ff "${tone[@]}" -c:a libopus -b:a 48k "$OUT/tone.webm"
ff "${tone[@]}" -c:a vorbis -strict experimental -q:a 2 "$OUT/tone.ogg"
ff "${tone[@]}" -ar 8000 -ac 1 -c:a pcm_s16le "$OUT/tone.wav"
ff "${video[@]}" -c:v mpeg4 -q:v 20 "$OUT/noaudio.mp4"
# An audio track that the moov declares, with no samples: the bitstream filter drops every audio packet.
ff "${video[@]}" "${tone[@]}" -c:v mpeg4 -q:v 20 -c:a aac -bsf:a "noise=drop=1" -movflags frag_keyframe+empty_moov "$OUT/emptyaudio.mp4"

for f in "$OUT"/*; do
  size="$(stat -f %z "$f")"
  [ "$size" -lt 100000 ] || { echo "$f is $size bytes, not under 100 KB" >&2; exit 1; }
  printf '%s  %s bytes\n' "${f#"$ROOT"/}" "$size"
done
