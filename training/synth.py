"""
Synthetic dartboard renderer.

Renders photo-like camera images of a steel-tip dartboard with darts stuck in
it, seen from a phone mounted near the board. Every image comes with exact
labels: the four calibration points and the tip of every dart, both in image
pixels. Used for

  * automated tests of the browser detection pipeline (tests/fixtures), and
  * pre-training the keypoint model before fine-tuning on real photos.

Board coordinates: millimetres, origin at the bull, x right, y up, z out of
the board towards the player. Same conventions as src/vision/board.ts.
"""
from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

import cv2
import numpy as np

SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]
# middle of the wires, as WIRES in src/vision/board.ts
R_INNER_BULL = 6.9
R_OUTER_BULL = 16.3
R_TREBLE_IN = 98.1
R_TREBLE_OUT = 107.2
R_DOUBLE_IN = 161.4
R_DOUBLE_OUT = 170.8
R_CAL = 170.0  # nominal radius of the calibration points
R_BOARD = 225.5
CAL_ANGLES = [99, 279, 189, 9]  # top 5/20, bottom 17/3, left 8/11, right 13/6


def score_at(x: float, y: float) -> str:
    r = math.hypot(x, y)
    if r <= R_INNER_BULL:
        return "Bull"
    if r <= R_OUTER_BULL:
        return "25"
    if r > R_DOUBLE_OUT:
        return "0"
    ang = math.degrees(math.atan2(y, x))
    k = round((90 - ang) / 18) % 20
    seg = SEGMENTS[k]
    if r > R_DOUBLE_IN:
        return f"D{seg}"
    if R_TREBLE_IN < r <= R_TREBLE_OUT:
        return f"T{seg}"
    return str(seg)


def calibration_points_mm() -> np.ndarray:
    return np.array([[R_CAL * math.cos(math.radians(a)), R_CAL * math.sin(math.radians(a))] for a in CAL_ANGLES])


# --------------------------------------------------------------------------- board texture

@dataclass
class BoardStyle:
    black: tuple = (25, 25, 28)
    cream: tuple = (205, 222, 232)  # BGR
    red: tuple = (40, 40, 200)
    green: tuple = (60, 140, 30)
    wire: tuple = (200, 200, 200)
    number_ring: tuple = (20, 20, 22)
    surround: tuple = (60, 60, 60)
    wall: tuple = (180, 190, 200)
    wire_width_mm: float = 1.0
    noise: float = 10.0

    @staticmethod
    def random(rng: random.Random) -> "BoardStyle":
        def jitter(c, a=18):
            return tuple(int(np.clip(v + rng.uniform(-a, a), 0, 255)) for v in c)
        s = BoardStyle()
        s.black = jitter(s.black, 10)
        s.cream = jitter((rng.uniform(170, 220), rng.uniform(195, 235), rng.uniform(210, 245)), 10)
        s.red = jitter((rng.uniform(20, 60), rng.uniform(20, 60), rng.uniform(150, 220)), 10)
        s.green = jitter((rng.uniform(30, 90), rng.uniform(100, 160), rng.uniform(10, 50)), 10)
        s.wire = jitter((rng.uniform(150, 230),) * 3, 15)
        s.number_ring = jitter(s.number_ring, 10)
        s.surround = tuple(int(v) for v in rng.choice([(40, 40, 40), (30, 30, 120), (25, 25, 25), (90, 90, 90), (40, 60, 20), (200, 200, 200)]))
        s.wall = tuple(int(rng.uniform(60, 230)) for _ in range(3))
        s.wire_width_mm = rng.uniform(0.6, 1.4)
        s.noise = rng.uniform(4, 16)
        return s


def render_board_texture(style: BoardStyle, px_per_mm: float, radius_mm: float, rng: random.Random) -> np.ndarray:
    """Top-down texture (BGR uint8), square, covering +-radius_mm around the bull."""
    size = int(round(2 * radius_mm * px_per_mm))
    c = size / 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    x = (xx + 0.5 - c) / px_per_mm
    y = -(yy + 0.5 - c) / px_per_mm
    r = np.hypot(x, y)
    ang = np.degrees(np.arctan2(y, x))
    k = np.round((90 - ang) / 18).astype(np.int32) % 20
    even = (k % 2) == 0  # 20, 18, 13, ... are black singles with red rings

    img = np.zeros((size, size, 3), np.float32)
    img[:] = style.wall
    surround_r = R_BOARD + rng.uniform(20, 120)
    img[r <= surround_r] = style.surround
    img[r <= R_BOARD] = style.number_ring
    single = r <= R_DOUBLE_OUT
    img[single & even] = style.black
    img[single & ~even] = style.cream
    rings = ((r > R_DOUBLE_IN) & (r <= R_DOUBLE_OUT)) | ((r > R_TREBLE_IN) & (r <= R_TREBLE_OUT))
    img[rings & even] = style.red
    img[rings & ~even] = style.green
    img[r <= R_OUTER_BULL] = style.green
    img[r <= R_INNER_BULL] = style.red

    # sisal texture
    noise = np.random.default_rng(rng.randrange(1 << 30)).normal(0, style.noise, (size, size)).astype(np.float32)
    noise = cv2.GaussianBlur(noise, (0, 0), 0.8)
    inside = r <= R_BOARD
    img[inside] += noise[inside][:, None]

    out = np.clip(img, 0, 255).astype(np.uint8)
    # wires
    ww = max(1, int(round(style.wire_width_mm * px_per_mm)))
    for rr in [R_INNER_BULL, R_OUTER_BULL, R_TREBLE_IN, R_TREBLE_OUT, R_DOUBLE_IN, R_DOUBLE_OUT]:
        cv2.circle(out, (int(c * 16), int(c * 16)), int(rr * px_per_mm * 16), style.wire, ww, cv2.LINE_AA, 4)
    for i in range(20):
        a = math.radians(9 + 18 * i)
        p0 = (c + R_OUTER_BULL * math.cos(a) * px_per_mm, c - R_OUTER_BULL * math.sin(a) * px_per_mm)
        p1 = (c + R_DOUBLE_OUT * math.cos(a) * px_per_mm, c - R_DOUBLE_OUT * math.sin(a) * px_per_mm)
        cv2.line(out, (int(p0[0] * 16), int(p0[1] * 16)), (int(p1[0] * 16), int(p1[1] * 16)), style.wire, ww, cv2.LINE_AA, 4)
    # numbers
    font_scale = 0.6 * px_per_mm * rng.uniform(0.85, 1.1)
    for i, n in enumerate(SEGMENTS):
        a = math.radians(90 - 18 * i)
        rr = (R_DOUBLE_OUT + R_BOARD) / 2 + 3
        pos = (c + rr * math.cos(a) * px_per_mm, c - rr * math.sin(a) * px_per_mm)
        text = str(n)
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, font_scale, max(1, int(px_per_mm * 2)))
        cv2.putText(out, text, (int(pos[0] - tw / 2), int(pos[1] + th / 2)), cv2.FONT_HERSHEY_SIMPLEX, font_scale,
                    (235, 235, 235), max(1, int(px_per_mm * 2)), cv2.LINE_AA)
    return out


# --------------------------------------------------------------------------- camera

@dataclass
class Camera:
    width: int
    height: int
    f: float
    R: np.ndarray  # rows: right, down, forward (world -> camera)
    C: np.ndarray  # camera centre (mm)

    @property
    def K(self) -> np.ndarray:
        return np.array([[self.f, 0, self.width / 2], [0, self.f, self.height / 2], [0, 0, 1]], np.float64)

    def project(self, P: np.ndarray) -> np.ndarray:
        """Nx3 world points -> Nx3 (u, v, depth)."""
        Pc = (self.R @ (np.asarray(P, np.float64) - self.C).T).T
        z = Pc[:, 2:3]
        uv = Pc[:, :2] / z * self.f + np.array([self.width / 2, self.height / 2])
        return np.concatenate([uv, z], axis=1)

    def board_homography(self) -> np.ndarray:
        """board mm (x, y, 1) -> image px."""
        M = np.stack([self.R[:, 0], self.R[:, 1], -self.R @ self.C], axis=1)
        H = self.K @ M
        return H / H[2, 2]


def look_at(C, target, width, height, hfov_deg, roll_deg=0.0) -> Camera:
    C = np.asarray(C, np.float64)
    fwd = np.asarray(target, np.float64) - C
    fwd /= np.linalg.norm(fwd)
    up = np.array([0.0, 1.0, 0.0])
    right = np.cross(fwd, up)
    right /= np.linalg.norm(right)
    down = np.cross(fwd, right)
    roll = math.radians(roll_deg)
    r2 = math.cos(roll) * right + math.sin(roll) * down
    d2 = -math.sin(roll) * right + math.cos(roll) * down
    R = np.stack([r2, d2, fwd])
    f = (width / 2) / math.tan(math.radians(hfov_deg) / 2)
    return Camera(width, height, f, R, C)


def random_camera(rng: random.Random, width=960, height=720) -> Camera:
    """A phone in a holder near the board, looking at it at an angle."""
    for _ in range(100):
        dist = rng.uniform(420, 900)
        tilt = math.radians(rng.uniform(18, 55))  # angle between view ray and board normal
        az = rng.uniform(0, 2 * math.pi)
        C = np.array([dist * math.sin(tilt) * math.cos(az), dist * math.sin(tilt) * math.sin(az), dist * math.cos(tilt)])
        target = np.array([rng.uniform(-30, 30), rng.uniform(-30, 30), 0])
        cam = look_at(C, target, width, height, rng.uniform(55, 75), rng.uniform(-8, 8))
        # board must be fully in view
        ring = np.array([[R_BOARD * math.cos(t), R_BOARD * math.sin(t), 0] for t in np.linspace(0, 2 * math.pi, 24, endpoint=False)])
        uv = cam.project(ring)
        if (uv[:, 0].min() > 5 and uv[:, 1].min() > 5 and uv[:, 0].max() < width - 5 and uv[:, 1].max() < height - 5
                and uv[:, 2].min() > 50):
            span = max(uv[:, 0].max() - uv[:, 0].min(), uv[:, 1].max() - uv[:, 1].min())
            if span > 0.45 * min(width, height):
                return cam
    raise RuntimeError("no valid camera found")


# --------------------------------------------------------------------------- darts

@dataclass
class Dart:
    x: float
    y: float
    tilt_x: float = 0.0  # direction of the shaft: (tilt_x, tilt_y, 1) normalised
    tilt_y: float = 0.0
    spin: float = 0.0
    barrel: tuple = (110, 110, 115)
    shaft: tuple = (20, 20, 20)
    flight: tuple = (30, 160, 240)
    flight_size: float = 1.0
    length_scale: float = 1.0

    @staticmethod
    def random_style(rng: random.Random, x: float, y: float) -> "Dart":
        flights = [(30, 160, 240), (200, 60, 20), (20, 20, 220), (240, 240, 240), (20, 20, 20), (40, 200, 40),
                   (200, 0, 200), (0, 200, 230), (120, 60, 0)]
        barrels = [(110, 110, 115), (150, 150, 155), (70, 70, 75), (40, 40, 40), (90, 120, 160)]
        shafts = [(20, 20, 20), (230, 230, 230), (30, 30, 180), (160, 90, 20), (60, 60, 60)]
        return Dart(
            x=x, y=y,
            tilt_x=rng.gauss(0, 0.12), tilt_y=rng.gauss(0.08, 0.15),
            spin=rng.uniform(0, math.pi / 2),
            barrel=rng.choice(barrels), shaft=rng.choice(shafts), flight=rng.choice(flights),
            flight_size=rng.uniform(0.8, 1.2), length_scale=rng.uniform(0.9, 1.1),
        )

    def axis(self) -> np.ndarray:
        a = np.array([self.tilt_x, self.tilt_y, 1.0])
        return a / np.linalg.norm(a)

    def parts(self):
        """Yields (kind, polygon-or-cylinder, colour) in 3D."""
        p0 = np.array([self.x, self.y, 0.0])
        a = self.axis()
        L = self.length_scale
        # perpendicular basis for the flights
        ref = np.array([1.0, 0, 0]) if abs(a[0]) < 0.9 else np.array([0, 1.0, 0])
        e1 = np.cross(a, ref)
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(a, e1)
        cyl = [
            ("point", 0.0, 24 * L, 1.1, 1.0, (185, 185, 190)),
            ("barrel", 24 * L, 72 * L, 3.4, 3.4, self.barrel),
            ("shaft", 72 * L, 110 * L, 2.4, 2.4, self.shaft),
        ]
        for name, s0, s1, r0, r1, col in cyl:
            yield ("cyl", (p0 + a * s0, p0 + a * s1, r0, r1), col)
        fs = self.flight_size
        for k in range(4):
            ang = self.spin + k * math.pi / 2
            d = math.cos(ang) * e1 + math.sin(ang) * e2
            s_a, s_b, s_c = 100 * L, 112 * L, 140 * L
            quad = [p0 + a * s_a + d * 2, p0 + a * s_b + d * 17 * fs, p0 + a * s_c + d * 17 * fs, p0 + a * s_c + d * 2]
            yield ("fin", np.array(quad), self.flight)


def _shade(col, k):
    return tuple(int(np.clip(c * k, 0, 255)) for c in col)


def draw_darts(img: np.ndarray, cam: Camera, darts: list[Dart], light_dir: np.ndarray | None, shadow_alpha: float):
    """Draw shadows and darts with a painter's algorithm."""
    h, w = img.shape[:2]
    # shadows on the board plane
    if light_dir is not None and shadow_alpha > 0:
        shadow = np.zeros((h, w), np.float32)
        L = light_dir / np.linalg.norm(light_dir)
        for d in darts:
            for kind, geo, _ in d.parts():
                if kind == "cyl":
                    P0, P1, r0, r1 = geo
                    pts3 = np.array([P0, P1])
                else:
                    pts3 = geo
                # project along the light onto z=0
                t = pts3[:, 2] / L[2]
                ground = pts3 - t[:, None] * L
                uv = cam.project(ground)[:, :2]
                if kind == "cyl":
                    rr = max(1.0, (geo[2] + geo[3]) / 2 * cam.f / cam.project(np.array([P0]))[0, 2])
                    cv2.line(shadow, tuple(np.int32(uv[0] * 16)), tuple(np.int32(uv[1] * 16)), 1.0, max(1, int(rr * 2)), cv2.LINE_AA, 4)
                else:
                    cv2.fillConvexPoly(shadow, np.int32(uv * 16), 1.0, cv2.LINE_AA, 4)
        shadow = cv2.GaussianBlur(shadow, (0, 0), 2.0)
        img[:] = np.clip(img.astype(np.float32) * (1 - shadow_alpha * shadow[..., None]), 0, 255).astype(np.uint8)

    items = []
    for d in darts:
        for kind, geo, col in d.parts():
            if kind == "cyl":
                P0, P1, r0, r1 = geo
                pr = cam.project(np.array([P0, P1]))
                depth = pr[:, 2].mean()
                items.append((depth, kind, pr, (r0, r1), col))
            else:
                pr = cam.project(geo)
                items.append((pr[:, 2].mean(), kind, pr, None, col))
    items.sort(key=lambda t: -t[0])
    for depth, kind, pr, radii, col in items:
        if kind == "cyl":
            (u0, v0, z0), (u1, v1, z1) = pr
            w0 = radii[0] * cam.f / z0
            w1 = radii[1] * cam.f / z1
            dx, dy = u1 - u0, v1 - v0
            n = math.hypot(dx, dy)
            if n < 1e-6:
                cv2.circle(img, (int(u0 * 16), int(v0 * 16)), int(max(w0, w1) * 16), col, -1, cv2.LINE_AA, 4)
                continue
            nx, ny = -dy / n, dx / n
            poly = np.array([[u0 + nx * w0, v0 + ny * w0], [u1 + nx * w1, v1 + ny * w1],
                             [u1 - nx * w1, v1 - ny * w1], [u0 - nx * w0, v0 - ny * w0]])
            cv2.fillConvexPoly(img, np.int32(poly * 16), _shade(col, 0.8), cv2.LINE_AA, 4)
            # highlight stripe for a round look
            hl = np.array([[u0 + nx * w0 * 0.5, v0 + ny * w0 * 0.5], [u1 + nx * w1 * 0.5, v1 + ny * w1 * 0.5],
                           [u1 + nx * w1 * 0.1, v1 + ny * w1 * 0.1], [u0 + nx * w0 * 0.1, v0 + ny * w0 * 0.1]])
            cv2.fillConvexPoly(img, np.int32(hl * 16), _shade(col, 1.25) if sum(col) > 60 else (90, 90, 90), cv2.LINE_AA, 4)
            cv2.circle(img, (int(u1 * 16), int(v1 * 16)), int(max(1, w1) * 16), _shade(col, 0.9), -1, cv2.LINE_AA, 4)
        else:
            cv2.fillConvexPoly(img, np.int32(pr[:, :2] * 16), col, cv2.LINE_AA, 4)
            cv2.polylines(img, [np.int32(pr[:, :2] * 16)], True, _shade(col, 0.6), 1, cv2.LINE_AA, 4)


def draw_hand(img: np.ndarray, centre, rng: random.Random, scale=1.0):
    skin = rng.choice([(140, 170, 220), (100, 130, 190), (70, 90, 140), (160, 190, 230)])
    cx, cy = centre
    axes = (int(rng.uniform(90, 140) * scale), int(rng.uniform(150, 260) * scale))
    ang = rng.uniform(0, 180)
    cv2.ellipse(img, (int(cx), int(cy)), axes, ang, 0, 360, skin, -1, cv2.LINE_AA)
    # arm towards the image border
    end = (int(cx + rng.uniform(-1, 1) * img.shape[1]), int(img.shape[0] * rng.choice([-0.2, 1.2])))
    cv2.line(img, (int(cx), int(cy)), end, _shade(skin, 0.9), int(120 * scale), cv2.LINE_AA)


# --------------------------------------------------------------------------- scene

@dataclass
class Scene:
    cam: Camera
    style: BoardStyle
    texture: np.ndarray
    tex_px_per_mm: float
    tex_radius: float
    light_dir: np.ndarray | None
    shadow_alpha: float
    gain: float = 1.0
    noise: float = 3.0
    blur: float = 0.0
    vignette: float = 0.0
    seed: int = 0

    @staticmethod
    def random(rng: random.Random, width=960, height=720, shadows=True, ppm=3.0, radius=700.0) -> "Scene":
        cam = random_camera(rng, width, height)
        style = BoardStyle.random(rng)
        tex = render_board_texture(style, ppm, radius, rng)
        light = None
        alpha = 0.0
        if shadows and rng.random() < 0.7:
            # ring light / lamp in front of the board, slightly off-axis
            light = np.array([rng.gauss(0, 0.35), rng.gauss(0.3, 0.3), 1.0])
            alpha = rng.uniform(0.15, 0.5)
        return Scene(cam, style, tex, ppm, radius, light, alpha, gain=rng.uniform(0.75, 1.2), noise=rng.uniform(1.5, 5),
                     blur=rng.choice([0, 0, 0.6, 1.0]), vignette=rng.uniform(0, 0.35), seed=rng.randrange(1 << 30))

    def render(self, darts: list[Dart], hand=None, frame_seed: int = 0, extra_gain: float = 1.0) -> np.ndarray:
        cam = self.cam
        Hb = cam.board_homography()
        k = self.tex_px_per_mm
        s = self.tex_radius * k
        T2B = np.array([[1 / k, 0, -s / k], [0, -1 / k, s / k], [0, 0, 1]])
        H = Hb @ T2B
        img = cv2.warpPerspective(self.texture, H, (cam.width, cam.height), flags=cv2.INTER_AREA, borderValue=self.style.wall)
        draw_darts(img, cam, darts, self.light_dir, self.shadow_alpha)
        if hand is not None:
            draw_hand(img, hand[0], random.Random(hand[1]))
        f = img.astype(np.float32) * self.gain * extra_gain
        if self.vignette > 0:
            yy, xx = np.mgrid[0:cam.height, 0:cam.width]
            rr = np.hypot((xx - cam.width / 2) / cam.width, (yy - cam.height / 2) / cam.height)
            f *= (1 - self.vignette * rr ** 2 * 2)[..., None]
        if self.blur > 0:
            f = cv2.GaussianBlur(f, (0, 0), self.blur)
        nrng = np.random.default_rng(self.seed + frame_seed)
        f += nrng.normal(0, self.noise, f.shape)
        return np.clip(f, 0, 255).astype(np.uint8)

    def calibration_px(self) -> np.ndarray:
        P = np.concatenate([calibration_points_mm(), np.zeros((4, 1))], axis=1)
        return self.cam.project(P)[:, :2]

    def tip_px(self, d: Dart) -> np.ndarray:
        return self.cam.project(np.array([[d.x, d.y, 0.0]]))[0, :2]


def random_dart_position(rng: random.Random, miss_prob=0.04) -> tuple[float, float]:
    """Somewhere on the board, biased like real throws (lots of 20/treble area)."""
    if rng.random() < miss_prob:
        r = rng.uniform(R_DOUBLE_OUT + 3, R_BOARD - 5)
    else:
        mode = rng.random()
        if mode < 0.45:  # aiming at T20
            cx, cy = 0, 103
            x, y = rng.gauss(cx, 35), rng.gauss(cy, 35)
            return x, y
        r = math.sqrt(rng.random()) * R_DOUBLE_OUT
    a = rng.uniform(0, 2 * math.pi)
    return r * math.cos(a), r * math.sin(a)
