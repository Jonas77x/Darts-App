"""
Learns from every dart the stations send, step by step. The collection (HOME)
is a folder outside the repository: it holds pictures from players' phones and
must never be committed.

    python learn.py collect REPORTS HOME          add new darts (reports from scripts/station-reports.mjs)
    python learn.py look HOME OUT                 pictures of the new darts, doubtful ones large
    python learn.py label HOME ID=x,y ID=ok ID=no a dart's true tip (px in its picture), or "no dart"
    python learn.py pairs HOME DIR                before/after pairs for tip_model.py
    python learn.py compare HOME LIVE.pt [FOLD0.pt FOLD1.pt ...]
    python learn.py done HOME VERSION             all labelled darts are now part of model VERSION
    python learn.py tidy HOME [--keep 6000]       give up the easiest, oldest darts

Only labelled darts are used. The station's own answer is no proof: a model
that learns from its own answers keeps its own mistakes. "compare" is honest
for darts no earlier model has seen (without "model") and for the folds, each
tested on the visits it never saw.
"""
from __future__ import annotations

import argparse
import glob
import json
import os

import cv2
import numpy as np

PPM = 720 / 464
SECTORS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
RINGS = [6.9, 16.3, 98.1, 107.2, 161.4, 170.8]  # middle of the wires, as WIRES in src/vision/board.ts
SURE = 0.65  # below this, or closer than NEAR_MM to a wire, a new dart is shown large
NEAR_MM = 3.0


def board(d, p) -> np.ndarray:
    """Picture position -> mm on the board (y up). "fix" corrects views from before the exact alignment."""
    x, y = p[0] + d["origin"][0], p[1] + d["origin"][1]
    if d.get("fix"):
        q = np.linalg.inv(np.array(d["fix"]).reshape(3, 3)) @ np.array([x, y, 1.0])
        x, y = q[:2] / q[2]
    return np.array([(x - 360) / PPM, (360 - y) / PPM])


def picture(d, mm) -> np.ndarray:
    x, y = 360 + mm[0] * PPM, 360 - mm[1] * PPM
    if d.get("fix"):
        q = np.array(d["fix"]).reshape(3, 3) @ np.array([x, y, 1.0])
        x, y = q[:2] / q[2]
    return np.array([x - d["origin"][0], y - d["origin"][1]])


def score(mm) -> str:
    r = float(np.hypot(*mm))
    if r < RINGS[0]:
        return "Bull"
    if r < RINGS[1]:
        return "25"
    if r >= RINGS[5]:
        return "0"
    s = SECTORS[int(((np.degrees(np.arctan2(mm[0], mm[1])) + 9) % 360) // 18)]
    return ("T" if RINGS[2] <= r < RINGS[3] else "D" if r >= RINGS[4] else "") + str(s)


def wire(mm) -> float:
    """Distance to the nearest wire in mm."""
    r = float(np.hypot(*mm))
    d = min(abs(r - w) for w in RINGS)
    if RINGS[1] < r < RINGS[5]:
        a = (np.degrees(np.arctan2(mm[0], mm[1])) + 9) % 18
        d = min(d, r * np.radians(min(a, 18 - a)))
    return d


class Home:
    def __init__(self, folder: str):
        self.folder = folder
        self.file = os.path.join(folder, "darts.json")
        os.makedirs(os.path.join(folder, "darts"), exist_ok=True)
        self.darts: list[dict] = []
        if os.path.exists(self.file):
            with open(self.file) as fh:
                self.darts = json.load(fh)

    def save(self):
        with open(self.file + ".new", "w") as fh:
            json.dump(self.darts, fh, separators=(",", ":"))
        os.replace(self.file + ".new", self.file)

    def picture(self, d) -> str:
        return os.path.join(self.folder, "darts", f"{d['id']}.jpg")

    def views(self, d) -> tuple[np.ndarray, np.ndarray]:
        img = cv2.imread(self.picture(d))
        w = img.shape[1] // 2
        return img[:, :w], img[:, w:]


def collect(home: Home, reports: str):
    last, wrong = {}, {}
    for f in sorted(glob.glob(os.path.join(reports, "*.json"))):
        if not f.endswith(("-dart.json", "-correction.json")):
            continue
        with open(f) as fh:
            r = json.load(fh)
        d = r["data"]
        if r["kind"] == "correction":
            # changed in the game without touching the dart: the field is known, the place is not
            if d.get("by") == "keypad":
                wrong[(r["device"], r["session"], d.get("visit"), d.get("dart"))] = d.get("to")
        elif d.get("tip") or d.get("model"):
            # sent again after a correction: the last one counts
            last[(r["device"], r["session"], d["visit"], d["dart"], d["left"], d["top"])] = (f, r)
    known = {d["id"] for d in home.darts}
    same = lambda d: (d["visit"], d.get("dart"), *d["origin"])
    new = 0
    for (dev, ses, visit, dart, *_), (f, r) in last.items():
        name = f"{r['session']}-{r['id']}"
        jpg = f[:-5] + ".jpg"
        if name in known or not os.path.exists(jpg):
            continue
        d, m = r["data"], r["data"].get("model")
        entry = {
            "id": name,
            "visit": f"{r['session']}-{visit}",
            "dart": dart,
            "at": r["created_at"][:16],
            "origin": [d["left"], d["top"]],
            # a field typed in has no tip: show where the model saw it
            "tip": [(d["tip"] or m)["x"], (d["tip"] or m)["y"]],
            "said": [m["x"], m["y"]] if m else None,
            "sure": m["sure"] if m else 0,
            "station": wrong.get((dev, ses, visit, dart)) or d["score"],
            "touched": bool(d["corrected"] or d.get("picked") or d["source"] != "auto" or (dev, ses, visit, dart) in wrong),
        }
        with open(jpg, "rb") as a, open(home.picture(entry), "wb") as b:
            b.write(a.read())
        # corrected after an earlier collection: replaces what was collected then
        home.darts = [d for d in home.darts if same(d) != same(entry)] + [entry]
        new += 1
    home.save()
    print(new, "new darts,", len(home.darts), "in total")


def tile(home: Home, d, side: int, reach: float) -> np.ndarray:
    """The dart after it landed, brightened, around its tip, with the real wires and the tip drawn in."""
    _, after = home.views(d)
    tip = np.array(d["tip"])
    k = side / (2 * reach)
    M = np.array([[k, 0, side / 2 - k * tip[0]], [0, k, side / 2 - k * tip[1]]])
    img = cv2.warpAffine((255 * np.sqrt(after / 255)).astype(np.uint8), M, (side, side), flags=cv2.INTER_CUBIC)
    to = lambda mm: M @ np.array([*picture(d, mm), 1.0])
    line = lambda pts: cv2.polylines(img, [np.int32([to(p) for p in pts])], False, (255, 200, 0), 1, cv2.LINE_AA)
    for r in RINGS:
        line([(r * np.sin(a), r * np.cos(a)) for a in np.linspace(0, 2 * np.pi, 361)])
    for i in range(20):
        a = np.radians(18 * i + 9)
        line([(r * np.sin(a), r * np.cos(a)) for r in np.linspace(RINGS[1], RINGS[5], 40)])
    c = int(side / 2)
    cv2.drawMarker(img, (c, c), (0, 255, 0), cv2.MARKER_CROSS, 16, 1)
    mm = board(d, tip)
    text = f"{d['id'].split('-')[-1]} {score(mm)} {d['sure']:.2f}" + (f" ({d['station']})" if d["station"] != score(mm) else "") + (" *" if d["touched"] else "")
    img[:24] //= 3
    cv2.putText(img, text, (5, 18), 0, 0.5, (0, 255, 255), 1, cv2.LINE_AA)
    if side >= 300:  # rulers in px of the dart's own picture, to read off a better tip
        for t in range(0, max(after.shape[:2]) + 1, 10):
            x, y = int(k * t + M[0, 2]), int(k * t + M[1, 2])
            n = 8 if t % 50 == 0 else 4
            if 0 <= x < side:
                cv2.line(img, (x, side), (x, side - n), (255, 255, 255), 1)
                if t % 20 == 0:
                    cv2.putText(img, str(t), (x - 9, side - 10), 0, 0.33, (255, 255, 255), 1, cv2.LINE_AA)
            if 0 <= y < side:
                cv2.line(img, (0, y), (n, y), (255, 255, 255), 1)
                if t % 20 == 0:
                    cv2.putText(img, str(t), (10, y + 4), 0, 0.33, (255, 255, 255), 1, cv2.LINE_AA)
    return img


def look(home: Home, out: str):
    os.makedirs(out, exist_ok=True)
    for f in glob.glob(os.path.join(out, "*.jpg")):
        os.remove(f)
    new = [d for d in home.darts if not d.get("label")]
    doubt = [d for d in new if d["touched"] or d["sure"] < SURE or wire(board(d, d["tip"])) < NEAR_MM or d["station"] != score(board(d, d["tip"]))]
    ids = {d["id"] for d in doubt}
    for name, ds, side, reach, cols, rows in (("doubt", doubt, 400, 36, 4, 3), ("clear", [d for d in new if d["id"] not in ids], 200, 28, 8, 6)):
        for i in range(0, len(ds), cols * rows):
            tiles = [tile(home, d, side, reach) for d in ds[i:i + cols * rows]]
            tiles += [np.zeros_like(tiles[0])] * (-len(tiles) % cols)
            sheet = np.vstack([np.hstack(tiles[j:j + cols]) for j in range(0, len(tiles), cols)])
            cv2.imwrite(os.path.join(out, f"{name}-{i // (cols * rows):02d}.jpg"), sheet)
    print(len(doubt), "doubtful,", len(new) - len(doubt), "clear")


def label(home: Home, answers: list[str]):
    for a in answers:
        name, value = a.split("=")
        if name == "rest":  # everything not named: the picture was looked at and the tip is right
            ds = [d for d in home.darts if not d.get("label")]
        else:
            ds = [d for d in home.darts if d["id"] == name or d["id"].endswith("-" + name)]
            if len(ds) != 1:
                raise SystemExit(f"{name}: {len(ds)} darts")
        for d in ds:
            if value == "no":
                d["label"] = "no"
                continue
            if value != "ok":
                d["tip"] = [float(v) for v in value.split(",")]
            d["label"] = score(board(d, d["tip"]))
    home.save()
    print(sum(bool(d.get("label")) for d in home.darts), "labelled,", sum(not d.get("label") for d in home.darts), "open")


def labelled(home: Home) -> list[dict]:
    return [d for d in home.darts if d.get("label") and d["label"] != "no"]


def visits(home: Home) -> dict[str, int]:
    """Every visit gets its number, so that darts of one visit are never split between learning and testing."""
    return {v: i for i, v in enumerate(dict.fromkeys(d["visit"] for d in home.darts))}


def pairs(home: Home, out: str):
    os.makedirs(out, exist_ok=True)
    number, meta = visits(home), []
    for d in labelled(home):
        k = f"{number[d['visit']]}.{d['id']}"
        for s, img in zip("ba", home.views(d)):
            cv2.imwrite(os.path.join(out, f"{k}-{s}.png"), img, [cv2.IMWRITE_PNG_COMPRESSION, 1])
        meta.append({"k": k, "tip": d["tip"], "score": d["label"], "origin": d["origin"]})
    with open(os.path.join(out, "meta.json"), "w") as fh:
        json.dump(meta, fh)
    print(len(meta), "darts")


_NETS: list = []


def _load(files):
    import torch

    from tip_model import TipNet

    torch.set_num_threads(1)
    for f in files:
        m = TipNet(24)
        m.load_state_dict(torch.load(f, map_location="cpu"))
        _NETS.append(m.eval())


def _measure(job):
    """What each model says about one dart: [(name, field, error in mm, confidence)]."""
    import torch

    from tip_model import decode, make_input

    home, d, number = job
    before, after = home.views(d)
    h, w = before.shape[:2]
    # the station cuts out the change; whole views are cut around the dart, a little off
    x0, y0 = (0, 0) if max(h, w) <= 400 else (int(np.clip(d["tip"][0] - 110, 0, w - 256)), int(np.clip(d["tip"][1] - 140, 0, h - 256)))
    if x0 or y0:
        before, after = (im[y0:y0 + 256, x0:x0 + 256] for im in (before, after))
    x = make_input(*(torch.from_numpy(im[..., ::-1].copy())[None] for im in (before, after)))
    folds = len(_NETS) - 1
    out = []
    for name, m in [("live", _NETS[0])] + ([("folds", _NETS[1 + number % folds])] if folds else []):
        with torch.no_grad():
            p, c = decode(m(x))
        tip = p[0].numpy() + [x0, y0]
        out.append((name, score(board(d, tip)), float(np.hypot(*(tip - d["tip"])) / PPM), float(c[0])))
    return out


def compare(home: Home, files: list[str]):
    from multiprocessing import Pool

    darts, number = labelled(home), visits(home)
    with Pool(4, _load, (files,)) as pool:
        results = pool.map(_measure, [(home, d, number[d["visit"]]) for d in darts], chunksize=4)
    count = {n: {"new": [0, 0], "all": [0, 0]} for n, *_ in results[0]}
    for d, res in zip(darts, results):
        for n, got, _, _ in res:
            for group in ["all"] + ([] if d.get("model") else ["new"]):
                count[n][group][0] += got == d["label"]
                count[n][group][1] += 1
        if any(got != d["label"] for _, got, _, _ in res):
            said = " | ".join(f"{n} {got}{'' if got == d['label'] else ' WRONG'} {e:.1f} mm {c:.2f}" for n, got, e, c in res)
            print(f"  {d['id']} is {d['label']}: {said}{'' if d.get('model') else '  (new)'}")
    for n, c in count.items():
        print(f"{n:5s} new darts {c['new'][0]}/{c['new'][1]}, all {c['all'][0]}/{c['all'][1]}")


def done(home: Home, version: int):
    for d in labelled(home):
        d.setdefault("model", version)
    home.save()


def tidy(home: Home, keep: int):
    """Hard darts are worth more than easy ones: give up sure ones far from any wire first, then the oldest."""
    if len(home.darts) <= keep:
        return print(len(home.darts), "darts, nothing to give up")
    easy = lambda d: bool(d.get("label")) and not d["touched"] and d["sure"] >= 0.8 and wire(board(d, d["tip"])) > 5
    order = sorted(home.darts, key=lambda d: (not easy(d), d["at"]))
    for d in order[: len(home.darts) - keep]:
        if os.path.exists(home.picture(d)):
            os.remove(home.picture(d))
        home.darts.remove(d)
    home.save()
    print(len(home.darts), "darts kept")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=["collect", "look", "label", "pairs", "compare", "done", "tidy"])
    ap.add_argument("args", nargs="+")
    ap.add_argument("--keep", type=int, default=6000)
    a = ap.parse_args()
    if a.what == "collect":
        return collect(Home(a.args[1]), a.args[0])
    home, rest = Home(a.args[0]), a.args[1:]
    if a.what == "look":
        look(home, rest[0])
    elif a.what == "label":
        label(home, rest)
    elif a.what == "pairs":
        pairs(home, rest[0])
    elif a.what == "compare":
        compare(home, rest)
    elif a.what == "done":
        done(home, int(rest[0]))
    else:
        tidy(home, a.keep)


if __name__ == "__main__":
    main()
