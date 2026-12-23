#!/usr/bin/env bash
# The nightly learning run, step by step. HOME_DIR holds the darts, the bare
# boards (leer/), the reader key (lesen.key) and the weights of the model that
# is online (live.pt). It is private and lies outside the repository.
#
#   training/learn.sh get       fetch new reports, collect the darts, draw the sheets to look at
#   training/learn.sh test      learn twice on half of the visits, test on the other half (about 20 minutes)
#   training/learn.sh result    compare with the model that is online
#   training/learn.sh final     learn from all darts (about 15 minutes)
#   training/learn.sh drawn     drawn games: the new model against the one that is online
#   training/learn.sh ship 3    make it the app's model, version 3
#
# "test" and "final" run in the background: watch /tmp/learn/*.log.
# Between "get" and "test" someone has to look at the sheets and label the darts
# (learn.py label). README, "KI-Modell", tells when a new model may go online.
set -euo pipefail
cd "$(dirname "$0")/.."
HOME_DIR="${LEARN_HOME:-/mnt/project-files/erkennung-training/lernen/}"
PY="${LEARN_PYTHON:-/home/user/venv/bin/python}"
W=/tmp/learn
mkdir -p "$W"

if [ ! -x "$PY" ]; then
  python3 -m venv "$(dirname "$(dirname "$PY")")"
  "$PY" -m pip install -q -r training/requirements.txt
fi

prepare() {
  # the pictures come over a slow network drive: work on a copy
  rm -rf "$W/pairs"
  "$PY" training/learn.py pairs "$HOME_DIR" "$W/pairs"
  [ -f "$W/drawn.npz" ] || "$PY" training/canon_scene.py "$W/drawn.npz" --count 12000 --backgrounds "$HOME_DIR/leer"
}

learn() { # name, threads, steps, more options
  local name=$1 threads=$2 steps=$3
  shift 3
  nohup "$PY" training/tip_model.py train --data "$W/drawn.npz" --real "$W/pairs" --resume "$HOME_DIR/live.pt" \
    --out "$W/$name" --steps "$steps" --batch 24 --real-batch 12 --lr 5e-4 --threads "$threads" "$@" > "$W/$name.log" 2>&1 &
}

case "${1:-}" in
  get)
    rm -rf "$W/reports"
    STATION_READER_KEY="$(cat "$HOME_DIR/lesen.key")" NODE_USE_ENV_PROXY=1 \
      node scripts/station-reports.mjs "$W/reports" "$(cat "$HOME_DIR/last-id" 2>/dev/null || echo 0)" > "$W/reports.log"
    "$PY" training/learn.py collect "$W/reports" "$HOME_DIR"
    if [ -f "$W/reports/last-id" ]; then cp "$W/reports/last-id" "$HOME_DIR/last-id"; fi
    "$PY" training/learn.py look "$HOME_DIR" "$W/look"
    ;;
  test)
    prepare
    learn fold0 2 450 --folds 2 --fold 0
    learn fold1 2 450 --folds 2 --fold 1
    ;;
  result)
    "$PY" training/learn.py compare "$HOME_DIR" "$HOME_DIR/live.pt" "$W/fold0/last.pt" "$W/fold1/last.pt"
    ;;
  final)
    prepare
    learn final 4 550
    ;;
  drawn)
    "$PY" training/tip_model.py export --weights "$W/final/last.pt" --out "$W/new.onnx" > "$W/export.log" 2>&1
    if [ ! -d "$W/games" ]; then
      for i in 1 2 3 4; do
        "$PY" training/make_sequences.py "$W/games/$i" --count 6 --seed "7$i" > /dev/null &
      done
      wait
    fi
    for m in public/models/tip.onnx "$W/new.onnx"; do
      name=$(basename "$m" .onnx)
      for i in 1 2 3 4; do
        npx tsx scripts/eval-sequences.ts "$W/games/$i" --model "$m" --shadow-filter > "$W/drawn-$name-$i.json" &
      done
      wait
      jq -rs --arg n "$name" '(map(.darts) | add) as $d | "\($n): \(map(.darts * .dartAccuracyPercent / 100) | add | round)/\($d) darts right"' "$W"/drawn-"$name"-?.json
    done
    ;;
  ship)
    version=$2
    "$PY" training/tip_model.py export --weights "$W/final/last.pt" --out public/models/tip.onnx
    sed -i "s/TIP_MODEL_VERSION = [0-9]*/TIP_MODEL_VERSION = $version/" src/lib/tipModelBrowser.ts
    echo "Now run the checks, open the pull request and, once it is online:"
    echo "  cp $W/final/last.pt $HOME_DIR/live.pt && $PY training/learn.py done $HOME_DIR $version && $PY training/learn.py tidy $HOME_DIR"
    ;;
  *)
    sed -n 2,17p "$0"
    exit 1
    ;;
esac
