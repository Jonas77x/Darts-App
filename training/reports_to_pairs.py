"""
Turns the darts the stations sent (reports of kind "dart", downloaded with
scripts/station-reports.mjs) into before/after pairs for tip_model.py and
scripts/eval-pairs.ts.

    python reports_to_pairs.py REPORT_DIR OUT_DIR

The tip is the station's final answer. Unless the player corrected it, it is
only as good as the model, so look at the sheet OUT_DIR/check.jpg and fix
wrong tips in meta.json (or delete the entry) before training with them. A dart
marked "picked" has the right field but only a roughly right tip. If a dart was
sent twice (answered after its visit), the last report counts.
"""
from __future__ import annotations

import glob
import json
import os
import sys

import cv2
import numpy as np


def main():
    src, out = sys.argv[1:3]
    os.makedirs(out, exist_ok=True)
    meta, sheet = [], []
    last = {}
    for f in sorted(glob.glob(os.path.join(src, "*-dart.json"))):
        with open(f) as fh:
            r = json.load(fh)
        d = r["data"]
        # the numbers start again when the board is set up anew, so the window belongs to the name too
        last[(r["device"], r["session"], d["visit"], d["dart"], d["left"], d["top"])] = (f, r)
    for f, r in last.values():
        d, img = r["data"], cv2.imread(f[:-5] + ".jpg")
        if img is None or not d["tip"]:
            continue
        w = img.shape[1] // 2
        k = f"{d['visit']}.{r['session']}-{r['id']}"
        cv2.imwrite(os.path.join(out, f"{k}-b.png"), img[:, :w])
        cv2.imwrite(os.path.join(out, f"{k}-a.png"), img[:, w:])
        tip = [d["tip"]["x"], d["tip"]["y"]]
        meta.append({"k": k, "tip": tip, "score": d["score"], "corrected": d["corrected"], "picked": d.get("picked", False), "origin": [d["left"], d["top"]]})
        view = (255 * np.sqrt(img[:, w:] / 255)).astype(np.uint8)
        view = cv2.resize(view, None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC)
        cv2.drawMarker(view, (int(2 * tip[0]), int(2 * tip[1])), (0, 255, 0), cv2.MARKER_CROSS, 24, 1)
        cv2.putText(view, f"{k} {d['score']}{' (picked)' if d.get('picked') else ' (corrected)' if d['corrected'] else ''}", (8, 24), 0, 0.6, (0, 255, 255), 1)
        sheet.append(view)
    with open(os.path.join(out, "meta.json"), "w") as fh:
        json.dump(meta, fh, indent=1)
    while len(sheet) % 4:
        sheet.append(np.zeros_like(sheet[0]))
    if sheet:
        cv2.imwrite(os.path.join(out, "check.jpg"), np.vstack([np.hstack(sheet[i:i + 4]) for i in range(0, len(sheet), 4)]))
    print(len(meta), "darts")


if __name__ == "__main__":
    main()
