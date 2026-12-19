"""
Generate synthetic throw sequences for testing the browser tracker.

Each sequence is one camera set-up with several visits. For every visit it
writes the still images the station would capture: the board after each
dart, a hand pulling darts, the board after each dart is pulled, and finally
the empty board.

Usage: python make_sequences.py OUT_DIR --count 20 [--seed 1] [--quality 92]
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random

import cv2
import numpy as np

from synth import Dart, Scene, random_dart_position, score_at, R_BOARD


def barrel_hides(scene: Scene, front: Dart, back_tip: np.ndarray) -> bool:
    """True if the tip `back_tip` (image px) lies under the barrel/shaft of `front`."""
    cam = scene.cam
    a = front.axis()
    p0 = np.array([front.x, front.y, 0.0])
    pts = cam.project(np.array([p0 + a * 24, p0 + a * 110]))
    (u0, v0, z0), (u1, v1, z1) = pts
    d = np.array([u1 - u0, v1 - v0])
    L = np.linalg.norm(d)
    if L < 1:
        return False
    t = np.clip(np.dot(back_tip - [u0, v0], d) / L ** 2, 0, 1)
    closest = np.array([u0, v0]) + t * d
    width = 3.4 * cam.f / z0
    return np.linalg.norm(back_tip - closest) < width * 0.9


def hidden_position(scene: Scene, front: Dart, rng: random.Random):
    """A board position whose tip is hidden behind `front` from the camera."""
    foot = scene.cam.C[:2]
    away = np.array([front.x, front.y]) - foot
    away /= np.linalg.norm(away)
    for _ in range(50):
        dist = rng.uniform(6, 30)
        side = rng.uniform(-2, 2)
        perp = np.array([-away[1], away[0]])
        pos = np.array([front.x, front.y]) + away * dist + perp * side
        if math.hypot(*pos) > R_BOARD - 10:
            continue
        tip_px = scene.cam.project(np.array([[pos[0], pos[1], 0.0]]))[0, :2]
        if barrel_hides(scene, front, tip_px):
            return float(pos[0]), float(pos[1])
    return None


def write_sequence(scene, rng: random.Random, folder: str, n_visits: int = 4, hidden_prob: float = 0.25, quality: int = 92) -> dict:
    """Render one throw sequence of `scene` into `folder`; returns the metadata (sequence.json)."""
    frames = []
    fno = [0]

    def write(darts, hand=None, kind=""):
        img = scene.render(darts, hand=hand, frame_seed=fno[0], extra_gain=rng.uniform(0.97, 1.03))
        fn = f"{fno[0]:03d}.jpg"
        cv2.imwrite(os.path.join(folder, fn), img, [cv2.IMWRITE_JPEG_QUALITY, quality])
        frames.append({"file": fn, "kind": kind, "darts": len(darts), "hand": hand is not None})
        fno[0] += 1

    write([], kind="empty")
    visits = []
    for v in range(n_visits):
        darts: list[Dart] = []
        labels = []
        hidden_case = rng.random() < hidden_prob
        for i in range(3):
            if rng.random() < 0.04:
                labels.append({"label": "0", "bounce": True})
                continue  # bounce-out: nothing changes
            pos = None
            if hidden_case and i == 2 and darts:
                pos = hidden_position(scene, darts[0], rng)
            hidden = pos is not None
            if pos is None:
                pos = random_dart_position(rng)
            d = Dart.random_style(rng, *pos)
            darts.append(d)
            tip = scene.tip_px(d)
            labels.append({"label": score_at(d.x, d.y), "x": d.x, "y": d.y, "u": float(tip[0]), "v": float(tip[1]), "hidden": hidden})
            write(darts, kind="dart")
        # pulling
        centre = np.mean([scene.tip_px(d) for d in darts], axis=0) if darts else np.array([scene.cam.width / 2, scene.cam.height / 2])
        single = hidden_case or rng.random() < 0.3
        remaining = list(darts)
        if single:
            # pull the front darts one by one, the hidden one last
            while remaining:
                write(remaining, hand=((float(centre[0]), float(centre[1])), rng.randrange(1 << 20)), kind="hand")
                remaining.pop(0)
                write(remaining, kind="pulled")
        else:
            write(remaining, hand=((float(centre[0]), float(centre[1])), rng.randrange(1 << 20)), kind="hand")
            write([], kind="pulled")
        visits.append({"darts": labels, "singlePull": single})

    cal = scene.calibration_px()
    meta = {
        "width": scene.cam.width,
        "height": scene.cam.height,
        "calibration": cal.tolist(),
        "cameraCentre": scene.cam.C.tolist(),
        "frames": frames,
        "visits": visits,
    }
    return meta


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--count", type=int, default=10)
    ap.add_argument("--visits", type=int, default=4)
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--quality", type=int, default=92)
    ap.add_argument("--width", type=int, default=960)
    ap.add_argument("--height", type=int, default=720)
    ap.add_argument("--hidden-prob", type=float, default=0.25)
    ap.add_argument("--no-shadows", action="store_true")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    index = []
    for s in range(args.count):
        rng = random.Random(args.seed * 100003 + s)
        scene = Scene.random(rng, args.width, args.height, shadows=not args.no_shadows)
        name = f"seq{s:03d}"
        folder = os.path.join(args.out, name)
        os.makedirs(folder, exist_ok=True)
        meta = write_sequence(scene, rng, folder, args.visits, args.hidden_prob, args.quality)
        with open(os.path.join(folder, "sequence.json"), "w") as f:
            json.dump(meta, f, indent=1)
        index.append(name)
        print(name, len(meta["frames"]), "frames")
    with open(os.path.join(args.out, "index.json"), "w") as f:
        json.dump(index, f)


if __name__ == "__main__":
    main()
