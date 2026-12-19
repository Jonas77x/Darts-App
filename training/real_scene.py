"""
Synthetic darts on real photos of an empty board.

From a photo and its calibration (the four points the station finds), the
camera's position is recovered, so 3D darts, their shadows and a hand can be
drawn into the real picture with the right perspective. Used for training
data and test sequences that look like the player's own board and light.

    python real_scene.py sequences OUT_DIR --photos calib.json --count 10
    python real_scene.py tips OUT.npz --photos calib.json --count 6000

calib.json: {"photo.jpg": {"width": W, "height": H, "calibration": [[x,y]*4], "focal": f}, ...}
(written by the station's automatic calibration, see scripts/real-calib.ts).
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random

import cv2
import numpy as np

from synth import Camera, Dart, calibration_points_mm, draw_darts, draw_hand


def camera_from_homography(H: np.ndarray, width: int, height: int, f: float) -> Camera:
    """Camera (principal point at the image centre) for a board->image homography."""
    K = np.array([[f, 0, width / 2], [0, f, height / 2], [0, 0, 1]], np.float64)
    M = np.linalg.inv(K) @ H
    lam = 1.0 / np.linalg.norm(M[:, 0])
    if (lam * M[:, 2])[2] < 0:  # board must be in front of the camera
        lam = -lam
    r1, r2, t = lam * M[:, 0], lam * M[:, 1], lam * M[:, 2]
    r3 = np.cross(r1, r2)
    U, _, Vt = np.linalg.svd(np.stack([r1, r2, r3], axis=1))
    R = U @ Vt
    C = -R.T @ t
    if C[2] < 0:
        raise ValueError("camera behind the board: mirrored calibration?")
    return Camera(width, height, f, R, C)


class RealScene:
    """Same interface as synth.Scene, with a photo as the empty board."""

    def __init__(self, photo: np.ndarray, calibration: np.ndarray, f: float, rng: random.Random, shadows: bool = True):
        h, w = photo.shape[:2]
        H = cv2.getPerspectiveTransform(calibration_points_mm().astype(np.float32), calibration.astype(np.float32)).astype(np.float64)
        self.cam = camera_from_homography(H, w, h, f)
        self.background = photo
        self.light_dir = None
        self.shadow_alpha = 0.0
        if shadows and rng.random() < 0.7:
            # the lamp: above and in front of the board, a bit to the side
            self.light_dir = np.array([rng.gauss(0, 0.35), rng.gauss(0.3, 0.3), 1.0])
            self.shadow_alpha = rng.uniform(0.15, 0.45)
        self.noise = rng.uniform(1.5, 4.5)
        self.gain = rng.uniform(0.85, 1.1)
        self.seed = rng.randrange(1 << 30)

    def render(self, darts: list[Dart], hand=None, frame_seed: int = 0, extra_gain: float = 1.0) -> np.ndarray:
        img = self.background.copy()
        draw_darts(img, self.cam, darts, self.light_dir, self.shadow_alpha)
        if hand is not None:
            draw_hand(img, hand[0], random.Random(hand[1]), scale=self.cam.width / 960)
        f = img.astype(np.float32) * self.gain * extra_gain
        f += np.random.default_rng(self.seed + frame_seed).normal(0, self.noise, f.shape)
        return np.clip(f, 0, 255).astype(np.uint8)

    def calibration_px(self) -> np.ndarray:
        P = np.concatenate([calibration_points_mm(), np.zeros((4, 1))], axis=1)
        return self.cam.project(P)[:, :2]

    def tip_px(self, d: Dart) -> np.ndarray:
        return self.cam.project(np.array([[d.x, d.y, 0.0]]))[0, :2]


def load_photos(path: str) -> list[tuple[str, np.ndarray, np.ndarray, float]]:
    with open(path) as fh:
        meta = json.load(fh)
    base = os.path.dirname(os.path.abspath(path))
    out = []
    for name, m in meta.items():
        file = name if os.path.isabs(name) else os.path.join(base, name)
        img = cv2.imread(file)
        if img is None:
            raise FileNotFoundError(file)
        assert img.shape[1] == m["width"] and img.shape[0] == m["height"], name
        out.append((name, img, np.array(m["calibration"], np.float64), float(m["focal"])))
    return out


def jitter_photo(img: np.ndarray, rng: random.Random) -> np.ndarray:
    """Small changes of exposure, colour and sharpness, like another evening at the board."""
    f = img.astype(np.float32)
    f *= np.array([rng.uniform(0.9, 1.1), rng.uniform(0.92, 1.08), rng.uniform(0.9, 1.1)]) * rng.uniform(0.75, 1.15)
    if rng.random() < 0.4:
        f = cv2.GaussianBlur(f, (0, 0), rng.uniform(0.4, 1.0))
    return np.clip(f, 0, 255).astype(np.uint8)


_PHOTOS: list = []
_ARGS = None


def _tip_scene(s: int):
    from make_tip_dataset import samples_from_scene

    rng = random.Random(_ARGS.seed * 104729 + s)
    name, img, cal, f = _PHOTOS[s % len(_PHOTOS)]
    scene = RealScene(jitter_photo(img, rng), cal, f, rng, shadows=not _ARGS.no_shadows)
    return samples_from_scene(scene, rng, 8)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["sequences", "tips"])
    ap.add_argument("out")
    ap.add_argument("--photos", required=True)
    ap.add_argument("--count", type=int, default=10)
    ap.add_argument("--seed", type=int, default=5)
    ap.add_argument("--no-shadows", action="store_true")
    args = ap.parse_args()
    photos = load_photos(args.photos)

    if args.mode == "sequences":
        from make_sequences import write_sequence

        os.makedirs(args.out, exist_ok=True)
        index = []
        for s in range(args.count):
            rng = random.Random(args.seed * 7919 + s)
            name, img, cal, f = photos[s % len(photos)]
            scene = RealScene(jitter_photo(img, rng), cal, f, rng, shadows=not args.no_shadows)
            folder = os.path.join(args.out, f"real{s:03d}")
            os.makedirs(folder, exist_ok=True)
            meta = write_sequence(scene, rng, folder, 4, 0.25, 90)
            meta["photo"] = name
            with open(os.path.join(folder, "sequence.json"), "w") as fh:
                json.dump(meta, fh, indent=1)
            index.append(f"real{s:03d}")
            print(index[-1], name, len(meta["frames"]), "frames", flush=True)
        with open(os.path.join(args.out, "index.json"), "w") as fh:
            json.dump(index, fh)
    else:
        from multiprocessing import Pool

        global _PHOTOS, _ARGS
        _PHOTOS, _ARGS = photos, args
        per = 8
        n_scenes = (args.count + per - 1) // per
        res = []
        with Pool(4) as pool:
            for i, chunk in enumerate(pool.imap_unordered(_tip_scene, range(n_scenes), chunksize=2)):
                res.extend(chunk)
                if i % 100 == 0:
                    print(len(res), "samples", flush=True)
        res = res[: args.count]
        np.savez_compressed(args.out, before=np.stack([r[0] for r in res]), after=np.stack([r[1] for r in res]), tips=np.stack([r[2] for r in res]))
        print("saved", args.out, len(res))


if __name__ == "__main__":
    main()
