"""
Training data for the tip model.

The tip model looks at a small window of the top-down (canonical) board view,
before and after a dart landed, and points at the exact spot where the dart
enters the board. The classical detector in the browser provides a rough
position; the window is centred there.

Each sample: before/after crops (128x128 RGB, 1.552 px/mm like the browser)
and the tip position inside the crop.

Usage: python make_tip_dataset.py OUT.npz --count 20000 [--workers 4] [--seed 1]
"""
from __future__ import annotations

import argparse
import math
import random
from multiprocessing import Pool

import cv2
import numpy as np

from synth import Dart, Scene, random_dart_position, R_BOARD

VIEW_SIZE = 720
VIEW_RADIUS = 232.0
PPM = VIEW_SIZE / (2 * VIEW_RADIUS)
CROP = 128


def canonical_to_board_h() -> np.ndarray:
    k = PPM
    s = VIEW_SIZE / 2
    return np.array([[1 / k, 0, -s / k], [0, -1 / k, s / k], [0, 0, 1]], np.float64)


def crop_warp(img: np.ndarray, H_board_to_img: np.ndarray, cx: float, cy: float) -> np.ndarray:
    """Crop CROPxCROP of the canonical view whose top-left canonical pixel is (cx, cy)."""
    T = np.array([[1, 0, cx], [0, 1, cy], [0, 0, 1]], np.float64)
    # browser samples at H*(u+0.5, v+0.5) - 0.5
    half = np.array([[1, 0, 0.5], [0, 1, 0.5], [0, 0, 1]], np.float64)
    mhalf = np.array([[1, 0, -0.5], [0, 1, -0.5], [0, 0, 1]], np.float64)
    M = mhalf @ H_board_to_img @ canonical_to_board_h() @ T @ half
    return cv2.warpPerspective(img, M, (CROP, CROP), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderValue=(0, 0, 0))


def noisy_calibration_h(scene: Scene, rng: random.Random, noise_px: float) -> np.ndarray:
    """Homography board->image from the 4 calibration points with tap noise, like a user calibration."""
    from synth import calibration_points_mm
    src = calibration_points_mm().astype(np.float32)
    dst = scene.calibration_px() + np.array([[rng.gauss(0, noise_px), rng.gauss(0, noise_px)] for _ in range(4)])
    return cv2.getPerspectiveTransform(src, dst.astype(np.float32)).astype(np.float64)


def tip_hidden(scene: Scene, others: list[Dart], d: Dart) -> bool:
    from make_sequences import barrel_hides
    tip = scene.tip_px(d)
    return any(barrel_hides(scene, o, tip) for o in others)


def make_scene_samples(seed: int, per_scene: int = 6):
    """Several samples from one rendered scene (rendering the board texture is the slow part)."""
    rng = random.Random(seed)
    width, height = rng.choice([(1280, 960), (1280, 720), (960, 720), (1440, 1080)])
    scene = Scene.random(rng, width, height, shadows=rng.random() < 0.6, ppm=2.0, radius=460.0)
    return samples_from_scene(scene, rng, per_scene)


def samples_from_scene(scene, rng: random.Random, per_scene: int):
    """Before/after crops and tip labels for new darts thrown into `scene`."""
    out = []
    attempts = 0
    while len(out) < per_scene and attempts < per_scene * 6:
        attempts += 1
        existing = [Dart.random_style(rng, *random_dart_position(rng)) for _ in range(rng.choice([0, 0, 1, 1, 2]))]
        x, y = random_dart_position(rng, miss_prob=0.06)
        if math.hypot(x, y) > R_BOARD - 8:
            continue
        new = Dart.random_style(rng, x, y)
        if tip_hidden(scene, existing, new):
            continue
        before = scene.render(existing, frame_seed=attempts * 2, extra_gain=rng.uniform(0.97, 1.03))
        after = scene.render(existing + [new], frame_seed=attempts * 2 + 1, extra_gain=rng.uniform(0.97, 1.03))
        H = noisy_calibration_h(scene, rng, 1.2)
        tu = x * PPM + VIEW_SIZE / 2
        tv = -y * PPM + VIEW_SIZE / 2
        # where would the classical detector put the crop? mostly close, sometimes far off
        if rng.random() < 0.7:
            ox, oy = rng.gauss(0, 3 * PPM), rng.gauss(0, 3 * PPM)
        else:
            ox, oy = rng.uniform(-35, 35) * PPM, rng.uniform(-35, 35) * PPM
        lim = CROP / 2 - 6
        ox, oy = float(np.clip(ox, -lim, lim)), float(np.clip(oy, -lim, lim))
        cx = round(tu + ox - CROP / 2)
        cy = round(tv + oy - CROP / 2)
        b = crop_warp(before, H, cx, cy)
        a = crop_warp(after, H, cx, cy)
        # The user's calibration is slightly off; the browser sees the tip where
        # the noisy calibration maps the true image position.
        exact = scene.cam.board_homography()
        timg = exact @ np.array([x, y, 1.0])
        tb = np.linalg.inv(H) @ (timg / timg[2])
        tb = tb[:2] / tb[2]
        lu = tb[0] * PPM + VIEW_SIZE / 2 - cx
        lv = -tb[1] * PPM + VIEW_SIZE / 2 - cy
        if not (2 <= lu < CROP - 2 and 2 <= lv < CROP - 2):
            continue
        out.append((b[..., ::-1].copy(), a[..., ::-1].copy(), np.array([lu, lv], np.float32)))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--count", type=int, default=20000)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--seed", type=int, default=1)
    args = ap.parse_args()
    per = 6
    seeds = [args.seed * 10_000_019 + i for i in range((args.count + per - 1) // per)]
    with Pool(args.workers) as pool:
        res = [s for chunk in pool.imap_unordered(make_scene_samples, seeds, chunksize=4) for s in chunk][: args.count]
    before = np.stack([r[0] for r in res])
    after = np.stack([r[1] for r in res])
    tips = np.stack([r[2] for r in res])
    np.savez_compressed(args.out, before=before, after=after, tips=tips)
    print("saved", args.out, before.shape)


if __name__ == "__main__":
    main()
