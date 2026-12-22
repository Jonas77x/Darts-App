"""
Tip model: a small convolutional network that finds the exact entry point of a
new dart in a window of the top-down board view.

Input  (1, 9, N, N):     before RGB, after RGB, difference. The colours go
                         through a square root first: that spreads the dark
                         tones, where a steel point on a black field differs
                         by only a few levels.
Output (1, 3, N/2, N/2): tip heatmap logit, x offset, y offset (stride 2)

The network has no fixed window size (any multiple of 8 works): it is trained
on 192 px windows, the station uses 256 px.

Train:  python tip_model.py train --data synth.npz --real PAIRS_DIR --out runs/tip
Export: python tip_model.py export --weights runs/tip/last.pt --out ../public/models/tip.onnx

PAIRS_DIR: meta.json ([{"k", "tip": [x, y]}]) with K-b.png / K-a.png, whole
top-down views before and after a real dart (see scripts/eval-pairs.ts).
"""
from __future__ import annotations

import argparse
import json
import os
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

CROP = 192
STRIDE = 2
PPM = 720 / 464  # px per mm in the top-down view


def block(cin, cout, stride=1, dilation=1):
    return nn.Sequential(
        nn.Conv2d(cin, cout, 3, stride, padding=dilation, dilation=dilation, bias=False),
        nn.BatchNorm2d(cout),
        nn.ReLU(inplace=True),
    )


class TipNet(nn.Module):
    def __init__(self, w=24):
        super().__init__()
        self.e1 = nn.Sequential(block(9, w), block(w, w))                     # 128
        self.e2 = nn.Sequential(block(w, 2 * w, 2), block(2 * w, 2 * w))      # 64
        self.e3 = nn.Sequential(block(2 * w, 4 * w, 2), block(4 * w, 4 * w))  # 32
        self.e4 = nn.Sequential(block(4 * w, 6 * w, 2), block(6 * w, 6 * w, dilation=2), block(6 * w, 6 * w, dilation=4))  # 16
        self.d3 = nn.Sequential(block(6 * w + 4 * w, 4 * w), block(4 * w, 4 * w))  # 32
        self.d2 = nn.Sequential(block(4 * w + 2 * w, 2 * w), block(2 * w, 2 * w))  # 64
        self.head = nn.Conv2d(2 * w, 3, 1)
        nn.init.constant_(self.head.bias, 0.0)
        with torch.no_grad():
            self.head.bias[0] = -4.0  # start with "no tip anywhere"

    def forward(self, x):
        e1 = self.e1(x)
        e2 = self.e2(e1)
        e3 = self.e3(e2)
        e4 = self.e4(e3)
        d3 = self.d3(torch.cat([F.interpolate(e4, scale_factor=2, mode="bilinear", align_corners=False), e3], 1))
        d2 = self.d2(torch.cat([F.interpolate(d3, scale_factor=2, mode="bilinear", align_corners=False), e2], 1))
        return self.head(d2)


def make_input(before: torch.Tensor, after: torch.Tensor) -> torch.Tensor:
    """NHWC colours 0..255 -> NCHW with 9 channels. Must match buildTipInput in src/vision/tipModel.ts."""
    b = 2 * torch.sqrt(before.permute(0, 3, 1, 2).float() / 255) - 1
    a = 2 * torch.sqrt(after.permute(0, 3, 1, 2).float() / 255) - 1
    return torch.cat([b, a, 2 * (a - b)], 1)


def targets(tips: torch.Tensor, size: int, sigma=1.2):
    """Gaussian heatmap target and offsets at stride 2."""
    n = tips.shape[0]
    g = tips / STRIDE - 0.5  # cell coordinates (cell centre at integer + 0.5 in input px)
    ys = torch.arange(size).view(1, size, 1).float()
    xs = torch.arange(size).view(1, 1, size).float()
    d2 = (xs - g[:, 0].view(n, 1, 1)) ** 2 + (ys - g[:, 1].view(n, 1, 1)) ** 2
    heat = torch.exp(-d2 / (2 * sigma ** 2))
    ci = torch.clamp(torch.round(g[:, 0]).long(), 0, size - 1)
    cj = torch.clamp(torch.round(g[:, 1]).long(), 0, size - 1)
    off = torch.stack([g[:, 0] - ci.float(), g[:, 1] - cj.float()], 1)
    return heat, ci, cj, off


def focal_loss(logits, heat, ci, cj, alpha=2, beta=4):
    """CenterNet focal loss; the positive is the cell that contains the tip."""
    p = torch.sigmoid(logits).clamp(1e-4, 1 - 1e-4)
    pos = torch.zeros_like(heat)
    pos[torch.arange(len(ci)), cj, ci] = 1
    neg = 1 - pos
    pos_loss = -torch.log(p) * (1 - p) ** alpha * pos
    neg_loss = -torch.log(1 - p) * p ** alpha * (1 - heat) ** beta * neg
    npos = pos.sum().clamp(min=1)
    return (pos_loss.sum() + neg_loss.sum()) / npos


def decode(out: torch.Tensor):
    """Returns tip (x, y) in crop px and confidence, per batch item."""
    n, size = out.shape[0], out.shape[3]
    heat = torch.sigmoid(out[:, 0])
    flat = heat.view(n, -1)
    conf, idx = flat.max(1)
    cj = (idx // size).float()
    ci = (idx % size).float()
    ox = out[:, 1].reshape(n, -1).gather(1, idx[:, None])[:, 0]
    oy = out[:, 2].reshape(n, -1).gather(1, idx[:, None])[:, 0]
    x = (ci + ox + 0.5) * STRIDE
    y = (cj + oy + 0.5) * STRIDE
    return torch.stack([x, y], 1), conf


def augment(b, a, tips, rng: np.random.Generator):
    """Flips and quarter turns keep the geometry valid; plus light changes. NHWC uint8 -> float."""
    n, size = b.shape[0], b.shape[1]
    t = tips.clone()
    if rng.integers(0, 2):
        b, a = torch.flip(b, [2]), torch.flip(a, [2])
        t[:, 0] = size - t[:, 0]
    for _ in range(int(rng.integers(0, 4))):  # rotate 90 deg counter-clockwise: (x, y) -> (y, size - x)
        b, a = torch.rot90(b, 1, [1, 2]), torch.rot90(a, 1, [1, 2])
        t = torch.stack([t[:, 1], size - t[:, 0]], 1)
    u = lambda lo, hi, c=1: torch.from_numpy(rng.uniform(lo, hi, (n, 1, 1, c))).float()
    gain, gamma, bias = u(0.75, 1.3) * u(0.94, 1.06, 3), u(0.85, 1.2), u(-4, 10)
    tone = lambda x: (255 * (x.float() / 255).pow(gamma) * gain + bias)
    return tone(b).clamp(0, 255), (tone(a) * u(0.97, 1.03)).clamp(0, 255), t


def window(b, a, tips, size: int, rng: np.random.Generator):
    """A smaller window out of the drawn ones; the tip stays inside."""
    big = b.shape[1]
    if size >= big:
        return b, a, tips
    B, A, T = [], [], []
    for i, (x, y) in enumerate(tips.tolist()):
        o = [int(rng.integers(max(0, min(big - size, int(v) + 6 - size)), max(0, min(big - size, int(v) - 6)) + 1)) for v in (x, y)]
        B.append(b[i, o[1]:o[1] + size, o[0]:o[0] + size])
        A.append(a[i, o[1]:o[1] + size, o[0]:o[0] + size])
        T.append([x - o[0], y - o[1]])
    return torch.stack(B), torch.stack(A), torch.tensor(T)


class RealPairs:
    """Real darts: random windows out of whole before/after pictures, turned, scaled and mirrored."""

    def __init__(self, folder: str, keep=None):
        import cv2

        with open(os.path.join(folder, "meta.json")) as fh:
            meta = [m for m in json.load(fh) if keep is None or keep(m["k"])]
        self.items = []
        for m in meta:
            b, a = (cv2.imread(os.path.join(folder, f"{m['k']}-{s}.png"))[..., ::-1].copy() for s in "ba")
            self.items.append((m["k"], b, a, np.array(m["tip"], np.float64)))

    def batch(self, n: int, rng: np.random.Generator, size=CROP):
        import cv2

        B, A, T = [], [], []
        for _ in range(n):
            _, b, a, tip = self.items[int(rng.integers(len(self.items)))]
            s, ang = rng.uniform(0.85, 1.18), rng.uniform(0, 2 * np.pi)
            # a little shear, as if the camera stood elsewhere
            M = np.array([[np.cos(ang), -np.sin(ang)], [np.sin(ang), np.cos(ang)]]) @ np.array([[s, rng.uniform(-0.12, 0.12)], [0, s * rng.uniform(0.92, 1.08)]])
            m = 6
            to = rng.uniform(m, size - m, 2) if rng.random() < 0.5 else np.clip(size / 2 + rng.normal(0, 18, 2), m, size - m)
            W = np.concatenate([M, (to - 0.5 - M @ (tip - 0.5))[:, None]], 1)
            j = rng.normal(0, 0.3, 2)  # the two pictures never line up exactly
            Wb = W.copy()
            Wb[:, 2] += j
            warp = lambda im, w: cv2.warpAffine(im, w, (size, size), flags=cv2.INTER_LINEAR)
            B.append(warp(b, Wb))
            A.append(warp(a, W))
            T.append(to)
        return torch.from_numpy(np.stack(B)), torch.from_numpy(np.stack(A)), torch.from_numpy(np.array(T, np.float32))

    def evaluate(self, model, size=256, spread=0.0, seed=0):
        """Error in mm for every dart, with the window centred `spread` mm off the tip."""
        rng = np.random.default_rng(seed)
        model.eval()
        out = {}
        for k, b, a, tip in self.items:
            c = tip + rng.normal(0, max(spread, 1e-6), 2) * PPM
            x0, y0 = int(round(c[0] - size / 2)), int(round(c[1] - size / 2))
            pad = lambda im: np.pad(im, ((size, size), (size, size), (0, 0)))[y0 + size:y0 + 2 * size, x0 + size:x0 + 2 * size]
            with torch.no_grad():
                p, conf = decode(model(make_input(torch.from_numpy(pad(b).copy())[None], torch.from_numpy(pad(a).copy())[None])))
            out[k] = (float(np.hypot(*(p[0].numpy() + [x0, y0] - tip)) / PPM), float(conf[0]), (p[0].numpy() + [x0, y0]).tolist())
        return out


def train(args):
    torch.set_num_threads(args.threads or os.cpu_count() or 4)
    data = dict(np.load(args.data))
    before_all, after_all, tips_all = (torch.from_numpy(data[k]) for k in ("before", "after", "tips"))
    n = len(tips_all)
    # hold out every F-th visit (the part of the name before the dot) for an honest test
    real = held = None
    if args.real:
        fold = lambda k: int(k.split(".")[0]) % args.folds
        real = RealPairs(args.real, (lambda k: fold(k) != args.fold) if args.folds > 1 else None)
        held = RealPairs(args.real, lambda k: fold(k) == args.fold) if args.folds > 1 else None
    model = TipNet(args.width)
    if args.resume:
        model.load_state_dict(torch.load(args.resume, map_location="cpu"))
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=args.steps, pct_start=0.1)
    rng = np.random.default_rng(args.seed)
    os.makedirs(args.out, exist_ok=True)
    nr = args.real_batch if real else 0
    tot, t0 = 0.0, time.time()
    for step in range(1, args.steps + 1):
        model.train()
        idx = torch.from_numpy(rng.integers(0, n, args.batch - nr))
        b, a, t = window(before_all[idx], after_all[idx], tips_all[idx], args.size, rng)
        if nr:
            rb, ra, rt = real.batch(nr, rng, b.shape[1])
            b, a, t = torch.cat([b, rb]), torch.cat([a, ra]), torch.cat([t, rt])
        b, a, t = augment(b, a, t, rng)
        out = model(make_input(b, a))
        heat, ci, cj, off = targets(t, out.shape[3])
        bi = torch.arange(len(t))
        loss = focal_loss(out[:, 0], heat, ci, cj) + F.l1_loss(torch.stack([out[bi, 1, cj, ci], out[bi, 2, cj, ci]], 1), off)
        opt.zero_grad()
        loss.backward()
        opt.step()
        sched.step()
        tot += loss.item()
        if step % 100 == 0 or step == args.steps:
            line = f"step {step}/{args.steps} loss {tot / (100 if step % 100 == 0 else step % 100):.3f} {time.time() - t0:.0f}s"
            tot = 0.0
            if held:
                e = np.array([v[0] for v in held.evaluate(model, spread=8).values()])
                line += f" | held out: median {np.median(e):.2f} mm, within 3 mm {np.mean(e < 3):.2f}"
            print(line, flush=True)
            torch.save(model.state_dict(), os.path.join(args.out, "last.pt"))
    if held:
        for k, (e, c, _) in held.evaluate(model, spread=8).items():
            print(f"  {k:5s} {e:6.2f} mm  sure {c:.2f}")


def export(args):
    model = TipNet(args.width)
    model.load_state_dict(torch.load(args.weights, map_location="cpu"))
    model.eval()
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    axes = {"input": {2: "h", 3: "w"}, "output": {2: "h2", 3: "w2"}}
    torch.onnx.export(model, torch.zeros(1, 9, 256, 256), args.out, input_names=["input"], output_names=["output"], opset_version=17, dynamo=False, dynamic_axes=axes)
    print("exported", args.out, os.path.getsize(args.out), "bytes")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("train")
    t.add_argument("--data", required=True, help="drawn windows from canon_scene.py")
    t.add_argument("--real", help="folder with real before/after pictures")
    t.add_argument("--out", default="runs/tip")
    t.add_argument("--steps", type=int, default=2000)
    t.add_argument("--batch", type=int, default=24)
    t.add_argument("--real-batch", type=int, default=8, help="how many of each batch are real darts")
    t.add_argument("--folds", type=int, default=1, help="with 2 or more: keep visits number FOLD mod FOLDS out and test on them")
    t.add_argument("--fold", type=int, default=0)
    t.add_argument("--size", type=int, default=160, help="window size while training (px)")
    t.add_argument("--lr", type=float, default=1.5e-3)
    t.add_argument("--width", type=int, default=24)
    t.add_argument("--threads", type=int, default=0)
    t.add_argument("--seed", type=int, default=0)
    t.add_argument("--resume")
    e = sub.add_parser("export")
    e.add_argument("--weights", required=True)
    e.add_argument("--out", required=True)
    e.add_argument("--width", type=int, default=24)
    a = ap.parse_args()
    train(a) if a.cmd == "train" else export(a)


if __name__ == "__main__":
    main()
