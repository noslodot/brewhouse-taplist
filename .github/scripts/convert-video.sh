#!/usr/bin/env bash
# Turns an upload from the tap list app (video-manage.html) into the home page video.
#   convert-video.sh <incoming/ID/manifest.json> <checkout of main>
# The phone sends the original video in parts (part-0001, part-0002 ...) with a manifest.
# This joins them, converts to a portrait H.264 + AAC mp4 every browser plays (the sound is kept),
# writes videos/<date>-<id>.mp4 and video.json into the main checkout, and removes the previous video file.
# It does no git; the workflow commits. Every manifest value is checked before it is used.
set -euo pipefail
MAN="$1"; SITE="$2"; DIR="$(dirname "$MAN")"
MAX_SECONDS=120

HERE="$(cd "$(dirname "$0")" && pwd)"
eval "$(python3 "$HERE/helper.py" manifest "$MAN")"

WORK="$(mktemp -d)"; IN="$WORK/in.$EXT"; : > "$IN"
for n in $(seq 1 "$PARTS"); do cat "$DIR/part-$(printf %04d "$n")" >> "$IN"; done
GOT="$(wc -c < "$IN" | tr -d ' ')"
[ "$GOT" = "$SIZE" ] || { echo "the parts add up to $GOT bytes, the manifest says $SIZE" >&2; exit 1; }

OUT="videos/$FILMED-$ID.mp4"
mkdir -p "$SITE/videos"
# Longest side at most 1280 (a portrait 1080x1920 clip becomes 720x1280), 30 frames a second; ffmpeg turns an iPhone's rotated picture upright by itself.
ffmpeg -nostdin -loglevel error -y -i "$IN" -t "$MAX_SECONDS" \
  -vf "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))',fps=30" \
  -c:v libx264 -preset medium -crf 25 -maxrate 3000k -bufsize 6M -pix_fmt yuv420p -profile:v high \
  -c:a aac -b:a 128k -ac 2 -movflags +faststart -map_metadata -1 -metadata "creation_time=${FILMED}T20:00:00Z" \
  "$SITE/$OUT"
ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height -of csv=p=0 "$SITE/$OUT"

# The previous video file goes away (the new video.json replaces its pointer).
if [ -f "$SITE/video.json" ]; then
  OLD="$(python3 "$HERE/helper.py" old "$SITE/video.json")"
  if [ -n "$OLD" ] && [ "$OLD" != "$OUT" ]; then rm -f "$SITE/$OLD"; fi
fi

python3 "$HERE/helper.py" write "$SITE/video.json" "$OUT" "$FILMED" "$ID"
rm -rf "$WORK"
echo "done: $OUT"
