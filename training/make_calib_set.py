"""
Hard test pictures for the automatic calibration: one still picture per
set-up, with bad light, colour casts, blur, clutter, coloured surrounds,
darts left in the board, steep angles and portrait pictures.

Usage: python make_calib_set.py OUT_DIR --count 60 [--seed 7]
Writes OUT_DIR/calNNN/{000.jpg, sequence.json} (same format as make_sequences).
"""
from __future__ import annotations

import argparse
import json
import os
import random

import cv2
import numpy as np

from synth import Dart, Scene, random_dart_position, render_board_texture


def clutter(img: np.ndarray, rng: random.Random, avoid: np.ndarray):
    h, w = img.shape[:2]
    cx, cy = avoid.mean(axis=0)
    rad = np.linalg.norm(avoid - [cx, cy], axis=1).max() * 1.45
    for _ in range(rng.randint(0, 5)):
        for _try in range(20):
            x, y = rng.uniform(0, w), rng.uniform(0, h)
            s = rng.uniform(0.05, 0.2) * w
            if np.hypot(x - cx, y - cy) > rad + s:
                break
        else:
            continue
        col = rng.choice([(30, 30, 200), (40, 160, 40), (200, 120, 30), (20, 200, 230), (240, 240, 240), (60, 40, 30)])
        if rng.random() < 0.5:
            cv2.rectangle(img, (int(x - s), int(y - s / 2)), (int(x + s), int(y + s / 2)), col, -1)
        else:
            cv2.circle(img, (int(x), int(y)), int(s / 2), col, -1)


def degrade(img: np.ndarray, rng: random.Random) -> np.ndarray:
    f = img.astype(np.float32)
    h, w = f.shape[:2]
    kind = rng.random()
    if kind < 0.3:  # warm light
        f *= np.array([rng.uniform(0.6, 0.85), rng.uniform(0.85, 1.0), rng.uniform(1.05, 1.3)])
    elif kind < 0.45:  # cool light
        f *= np.array([rng.uniform(1.05, 1.25), rng.uniform(0.95, 1.05), rng.uniform(0.75, 0.9)])
    if rng.random() < 0.3:  # dark room
        f *= rng.uniform(0.35, 0.6)
        f += np.random.default_rng(rng.randrange(1 << 30)).normal(0, rng.uniform(4, 9), f.shape)
    if rng.random() < 0.5:  # uneven lamp
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        a = rng.uniform(0, 2 * np.pi)
        ramp = ((xx / w - 0.5) * np.cos(a) + (yy / h - 0.5) * np.sin(a))
        f *= (1 + rng.uniform(0.3, 0.8) * ramp)[..., None]
    if rng.random() < 0.3:
        f = cv2.GaussianBlur(f, (0, 0), rng.uniform(1.2, 2.5))
    return np.clip(f, 0, 255).astype(np.uint8)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--count", type=int, default=60)
    ap.add_argument("--seed", type=int, default=7)
    args = ap.parse_args()
    rng = random.Random(args.seed)
    os.makedirs(args.out, exist_ok=True)
    names = []
    for i in range(args.count):
        w, h = rng.choice([(1280, 960), (1280, 720), (960, 1280), (720, 1280), (1920, 1080)])
        scene = Scene.random(rng, w, h, shadows=True)
        if rng.random() < 0.3:
            scene.style.surround = rng.choice([(30, 30, 160), (30, 110, 30), (130, 60, 20)])
            scene.texture = render_board_texture(scene.style, scene.tex_px_per_mm, scene.tex_radius, rng)
        darts = []
        if rng.random() < 0.35:
            for _ in range(rng.randint(1, 3)):
                x, y = random_dart_position(rng)
                darts.append(Dart.random_style(rng, x, y))
        img = scene.render(darts, frame_seed=i)
        cal = scene.calibration_px()
        clutter(img, rng, cal)
        img = degrade(img, rng)
        name = f"cal{i:03d}"
        os.makedirs(os.path.join(args.out, name), exist_ok=True)
        cv2.imwrite(os.path.join(args.out, name, "000.jpg"), img, [cv2.IMWRITE_JPEG_QUALITY, rng.randint(55, 90)])
        meta = {"width": w, "height": h, "calibration": cal.tolist(),
                "frames": [{"file": "000.jpg", "kind": "empty", "darts": len(darts), "hand": False}]}
        with open(os.path.join(args.out, name, "sequence.json"), "w") as fh:
            json.dump(meta, fh)
        names.append(name)
    with open(os.path.join(args.out, "index.json"), "w") as fh:
        json.dump(names, fh)


if __name__ == "__main__":
    main()
