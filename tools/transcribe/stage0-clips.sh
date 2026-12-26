#!/usr/bin/env bash
# Usage: tools/transcribe/stage0-clips.sh [stage-0 folder]
# Cuts each "<kind> <link>" of clips.txt into clips/<kind>-16k.wav and -44k.wav (mono): minutes 5-15 of a clip of
# 15 min or more, else the whole clip up to 10 min. A download already in clips/ is used again.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STAGE0="${1:-$ROOT/.superpowers/transcribe-stage-0}"
OUT="$STAGE0/clips"
YTDLP="${YTDLP:-yt-dlp}"
FFMPEG="${FFMPEG:-ffmpeg}"
FFPROBE="${FFPROBE:-ffprobe}"
mkdir -p "$OUT"

# The tools read no stdin: it holds the rest of clips.txt.
while read -r kind link _; do
  case "$kind" in ''|'#'*) continue ;; esac
  audio="$OUT/$kind.audio"
  if [ ! -s "$audio" ]; then
    "$YTDLP" --quiet --no-playlist -f bestaudio -o "$audio.part-dl" -- "$link" < /dev/null
    mv "$audio.part-dl" "$audio"
  fi
  seconds="$("$FFPROBE" -v error -show_entries format=duration -of csv=p=0 "$audio" < /dev/null)"
  if awk -v s="$seconds" 'BEGIN { exit !(s >= 900) }'; then start=300; else start=0; fi
  for rate in 16000 44100; do
    wav="$OUT/$kind-$((rate / 1000))k.wav"
    "$FFMPEG" -nostdin -hide_banner -loglevel error -y -ss "$start" -t 600 -i "$audio" -map_metadata -1 \
      -ac 1 -ar "$rate" -c:a pcm_s16le "$wav"
    cut="$("$FFPROBE" -v error -show_entries format=duration -of csv=p=0 "$wav" < /dev/null)"
    printf '%s  %s s of %s s from %s s\n' "${wav#"$STAGE0"/}" "$cut" "$seconds" "$start"
  done
done < "$STAGE0/clips.txt"
