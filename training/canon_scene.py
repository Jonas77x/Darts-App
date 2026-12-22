"""
Training windows for the tip model, drawn directly in the top-down view.

Backgrounds are top-down pictures of empty boards (720x720, as the station
makes them) plus drawn boards in random colours. Darts, their shadows and the
camera noise are drawn on top with the perspective of a phone in a holder.
Dark boards are deliberately frequent: a steel point on a black field in a dim
room is the hardest case.

    python canon_scene.py OUT.npz --count 12000 [--backgrounds DIR] [--seed 1]

DIR holds *.png / *.jpg pictures of the players' own boards. They are private:
never commit them.
"""
from __future__ import annotations

import argparse
import glob
import math
import os
import random
from multiprocessing import Pool

import cv2
import numpy as np

from synth import BoardStyle, Dart, draw_darts, random_dart_position, render_board_texture

VIEW = 720
RADIUS = 232.0
PPM = VIEW / (2 * RADIUS)
CROP = 192
SS = 2  # drawn larger, then reduced

_BG: list[np.ndarray] = []


class CanonCamera:
    """Projects 3D points onto the board plane as seen from C, in px of one window of the top-down view."""

    def __init__(self, C, left: float, top: float):
        self.C = np.asarray(C, np.float64)
        self.left, self.top = left, top
        self.f = self.C[2] * PPM * SS  # so that f / depth is px per mm at the board
        self.width = self.height = CROP * SS

    def project(self, P):
        P = np.asarray(P, np.float64)
        H = self.C[2]
        k = H / (H - P[:, 2])
        x = self.C[0] + (P[:, 0] - self.C[0]) * k
        y = self.C[1] + (P[:, 1] - self.C[1]) * k
        u = (x * PPM + VIEW / 2 - self.left) * SS
        v = (-y * PPM + VIEW / 2 - self.top) * SS
        return np.stack([u, v, H - P[:, 2]], 1)


class RealDart(Dart):
    """Dart with a ringed barrel and a point whose look depends on the light."""

    def parts(self):
        p0 = np.array([self.x, self.y, 0.0])
        a = self.axis()
        L = self.length_scale
        q, br = self.point_len, 46 * L
        ref = np.array([1.0, 0, 0]) if abs(a[0]) < 0.9 else np.array([0, 1.0, 0])
        e1 = np.cross(a, ref)
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(a, e1)
        yield ("cyl", (p0, p0 + a * q, 0.9, 1.1), self.point_colour)
        yield ("cyl", (p0 + a * q, p0 + a * (q + 4), 1.4, self.barrel_r), self.barrel)
        yield ("cyl", (p0 + a * (q + 4), p0 + a * (q + br), self.barrel_r, self.barrel_r), self.barrel)
        for s in self.rings:
            c = p0 + a * (q + br * s)
            yield ("cyl", (c, c + a * 1.6, self.barrel_r + 0.1, self.barrel_r + 0.1), self.ring_colour)
        s0 = q + br
        yield ("cyl", (p0 + a * s0, p0 + a * (s0 + 38 * L), 2.4, 2.4), self.shaft)
        for k in range(4):
            ang = self.spin + k * math.pi / 2
            d = math.cos(ang) * e1 + math.sin(ang) * e2
            f0 = s0 + 26 * L
            w = 17 * self.flight_size
            yield ("fin", np.array([p0 + a * f0 + d * 2, p0 + a * (f0 + 13) + d * w, p0 + a * (f0 + 36) + d * w, p0 + a * (f0 + 42) + d * 2]), self.flight)


def grey(rng, lo, hi, tint=8):
    v = rng.uniform(lo, hi)
    return tuple(int(np.clip(v + rng.uniform(-tint, tint), 0, 255)) for _ in range(3))


def new_dart(rng: random.Random, x: float, y: float, style: random.Random) -> RealDart:
    """`style` fixes the look (one player's set of darts), `rng` the position."""
    d = RealDart(x=x, y=y, tilt_x=rng.gauss(0, 0.13), tilt_y=rng.gauss(0.05, 0.2), spin=rng.uniform(0, math.pi / 2))
    d.length_scale = style.uniform(0.85, 1.12)
    d.flight_size = style.uniform(0.75, 1.2)
    d.barrel_r = style.uniform(2.8, 3.8)
    b = style.uniform(28, 150)
    warm = style.uniform(0, 0.35)
    d.barrel = (int(b * (1 - warm)), int(b * (1 - warm / 3)), int(b))
    d.ring_colour = grey(style, 90, 210)
    d.rings = sorted(style.uniform(0.4, 0.98) for _ in range(style.choice([0, 3, 4, 5])))
    d.shaft = grey(style, 15, 210, 25) if style.random() < 0.7 else tuple(int(style.uniform(0, 255)) for _ in range(3))
    d.flight = grey(style, 60, 235, 15) if style.random() < 0.5 else tuple(int(style.uniform(0, 255)) for _ in range(3))
    d.point_len = style.uniform(15, 29) * rng.uniform(0.8, 1.0)
    # steel mirrors its surroundings: sometimes bright, sometimes nearly black
    d.point_colour = grey(rng, 22, 210, 10)
    return d


def background(rng: random.Random) -> np.ndarray:
    if _BG and rng.random() < 0.7:
        img = rng.choice(_BG).astype(np.float32)
        img = img * np.array([rng.uniform(0.92, 1.08) for _ in range(3)])
        img *= rng.uniform(0.7, 1.5)
    else:
        img = render_board_texture(BoardStyle.random(rng), PPM, RADIUS, rng)
        img = cv2.resize(img, (VIEW, VIEW)).astype(np.float32)
        img = 255 * (img / 255) ** rng.uniform(1.0, 1.6) * rng.uniform(0.45, 1.0)
    return np.clip(img, 0, 255).astype(np.uint8)


def scene(seed: int, per: int = 8):
    rng = random.Random(seed)
    nrng = np.random.default_rng(seed)
    bg = background(rng)
    phi = rng.uniform(0, 2 * math.pi)
    dist = rng.uniform(420, 950)
    ang = math.radians(rng.uniform(15, 52))
    C = (dist * math.sin(ang) * math.cos(phi), dist * math.sin(ang) * math.sin(phi), dist * math.cos(ang))
    lights = [np.array([rng.gauss(0, 0.45), rng.gauss(0.25, 0.4), 1.0]) for _ in range(rng.choice([0, 1, 1, 1, 2]))]
    alphas = [rng.uniform(0.1, 0.5) for _ in lights]
    style = random.Random(rng.randrange(1 << 30))
    style_seed = style.randrange(1 << 30)
    noise = rng.uniform(0.6, 4)
    blur = rng.uniform(0.35, 1.0)
    jpeg = rng.random() < 0.5
    out = []
    while len(out) < per:
        x, y = random_dart_position(rng, miss_prob=0.08)
        if math.hypot(x, y) > 218:
            continue
        # neighbours: often close by, like a good group
        others = []
        for _ in range(rng.choice([0, 0, 1, 1, 2])):
            s = rng.choice([10, 30, 80])
            others.append((x + rng.gauss(0, s), y + rng.gauss(0, s)))
        tu, tv = x * PPM + VIEW / 2, -y * PPM + VIEW / 2
        m = 5
        left = round(tu - rng.uniform(m, CROP - m))
        top = round(tv - rng.uniform(m, CROP - m))
        cam = CanonCamera(C, left, top)
        pad = np.full((CROP, CROP, 3), 0, np.uint8)
        x0, y0, x1, y1 = max(0, left), max(0, top), min(VIEW, left + CROP), min(VIEW, top + CROP)
        if x1 - x0 < 60 or y1 - y0 < 60:
            continue
        pad[y0 - top:y1 - top, x0 - left:x1 - left] = bg[y0:y1, x0:x1]
        big = cv2.resize(pad, None, fx=SS, fy=SS, interpolation=cv2.INTER_CUBIC)
        look = lambda: random.Random(style_seed)
        old = [new_dart(rng, ox, oy, look()) for ox, oy in others]
        new = new_dart(rng, x, y, look())
        inside = np.zeros((CROP, CROP), np.float32)
        inside[y0 - top:y1 - top, x0 - left:x1 - left] = 1

        def shoot(darts, shift, gain):
            img = big.copy()
            for L, al in zip(lights, alphas):
                draw_shadow(img, cam, darts, L, al)
            draw_darts(img, cam, darts, None, 0)
            f = cv2.GaussianBlur(img, (0, 0), blur * SS)
            M = np.float32([[1 / SS, 0, (0.5 / SS - 0.5) + shift[0]], [0, 1 / SS, (0.5 / SS - 0.5) + shift[1]]])
            f = cv2.warpAffine(f, M, (CROP, CROP), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
            # the phone smooths its noise: coarse grain
            n = cv2.GaussianBlur(nrng.normal(0, 1, f.shape).astype(np.float32), (0, 0), 0.8) * noise * 2.2
            f = np.clip(f * gain + n, 0, 255).astype(np.uint8)
            if jpeg:
                f = cv2.imdecode(cv2.imencode(".jpg", f, [cv2.IMWRITE_JPEG_QUALITY, 85])[1], cv2.IMREAD_COLOR)
            return (f * inside[..., None]).astype(np.uint8)

        # the station lines the pictures up to a fraction of a pixel
        s = (rng.gauss(0, 0.35), rng.gauss(0, 0.35))
        t = (rng.gauss(0, 0.35), rng.gauss(0, 0.35))
        before = shoot(old, s, rng.uniform(0.96, 1.04))
        after = shoot(old + [new], t, rng.uniform(0.96, 1.04))
        if hidden(cam, old, (x, y)):
            continue
        out.append((before[..., ::-1].copy(), after[..., ::-1].copy(), np.array([tu - left + t[0], tv - top + t[1]], np.float32)))
    return out


def draw_shadow(img, cam, darts, L, alpha):
    h, w = img.shape[:2]
    sh = np.zeros((h, w), np.uint8)
    for d in darts:
        for kind, geo, _ in d.parts():
            P = np.array([geo[0], geo[1]]) if kind == "cyl" else geo
            uv = cam.project(P - (P[:, 2] / L[2])[:, None] * L)[:, :2]
            if kind == "cyl":
                cv2.line(sh, tuple(int(v) for v in uv[0] * 16), tuple(int(v) for v in uv[1] * 16), 255, max(1, int((geo[2] + geo[3]) * PPM * SS)), cv2.LINE_AA, 4)
            else:
                cv2.fillConvexPoly(sh, np.int32(uv * 16), 255, cv2.LINE_AA, 4)
    sh = cv2.GaussianBlur(sh, (0, 0), 1.6 * SS)
    img[:] = (img * (1 - alpha * (sh.astype(np.float32) / 255))[..., None]).astype(np.uint8)


def hidden(cam, darts, tip) -> bool:
    """Is the spot covered by the barrel or flight of an earlier dart?"""
    if not darts:
        return False
    m = np.zeros((CROP * SS, CROP * SS, 3), np.uint8)
    for d in darts:
        e = RealDart(**{k: getattr(d, k) for k in ("x", "y", "tilt_x", "tilt_y", "spin")})
        e.__dict__.update(d.__dict__)
        e.barrel = e.shaft = e.flight = e.ring_colour = e.point_colour = (255, 255, 255)
        draw_darts(m, cam, [e], None, 0)
    u, v, _ = cam.project(np.array([[tip[0], tip[1], 0.0]]))[0]
    u, v = int(u), int(v)
    return bool(m[max(0, v - 1):v + 2, max(0, u - 1):u + 2].max() > 40)


def _init(folder):
    cv2.setNumThreads(1)
    if folder:
        for f in sorted(glob.glob(os.path.join(folder, "*.png")) + glob.glob(os.path.join(folder, "*.jpg"))):
            _BG.append(cv2.imread(f))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--count", type=int, default=12000)
    ap.add_argument("--backgrounds")
    ap.add_argument("--seed", type=int, default=1)
    a = ap.parse_args()
    n = (a.count + 7) // 8
    with Pool(4, _init, (a.backgrounds,)) as pool:
        res = [s for c in pool.imap_unordered(scene, [a.seed * 1_000_003 + i for i in range(n)], chunksize=8) for s in c][: a.count]
    np.savez(a.out, before=np.stack([r[0] for r in res]), after=np.stack([r[1] for r in res]), tips=np.stack([r[2] for r in res]))
    print("saved", a.out, len(res))


if __name__ == "__main__":
    main()
