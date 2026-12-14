#!/bin/sh
# Contact sheet of a colour-route directory: lights down, views across.
#   scripts/colour-sheet.sh <dir> [lights] [views] [tile-width]
# Side by side pairs: scripts/colour-sheet.sh --pair <before> <after> <out.jpg> <light-view> [...]
set -e
if [ "$1" = "--pair" ]; then
  A=$2; B=$3; OUT=$4; shift 4
  ARGS=""; FILTER=""; IN=""; LAYOUT=""; N=0; R=0
  for S in "$@"; do
    ARGS="$ARGS -i $A/$S.png -i $B/$S.png"
    FILTER="$FILTER[$N]scale=640:400[t$N];[$((N + 1))]scale=640:400[t$((N + 1))];"
    IN="$IN[t$N][t$((N + 1))]"; LAYOUT="$LAYOUT|0_$((R * 400))|640_$((R * 400))"
    N=$((N + 2)); R=$((R + 1))
  done
  ffmpeg -loglevel error -y $ARGS -filter_complex "$FILTER${IN}xstack=inputs=$N:layout=${LAYOUT#|}" -q:v 4 "$OUT"
  echo "$OUT"; exit 0
fi
DIR=$1
LIGHTS=${2:-clear-noon,overcast-noon,storm-noon,clear-gold,clear-dusk,clear-night}
VIEWS=${3:-shade,granite,interior,isles,hilltop}
TW=${4:-480}; TH=$((TW * 5 / 8))
ARGS=""; FILTER=""; IN=""; LAYOUT=""; N=0; R=0
for L in $(echo "$LIGHTS" | tr , ' '); do
  C=0
  for V in $(echo "$VIEWS" | tr , ' '); do
    ARGS="$ARGS -i $DIR/$L-$V.png"; FILTER="$FILTER[$N]scale=$TW:$TH[t$N];"; IN="$IN[t$N]"
    LAYOUT="$LAYOUT|$((C * TW))_$((R * TH))"; N=$((N + 1)); C=$((C + 1))
  done
  R=$((R + 1))
done
ffmpeg -loglevel error -y $ARGS -filter_complex "$FILTER${IN}xstack=inputs=$N:layout=${LAYOUT#|}" -q:v 4 "$DIR/sheet.jpg"
echo "$DIR/sheet.jpg"
