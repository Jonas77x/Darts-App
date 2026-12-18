"""
Tip model: a small convolutional network that finds the exact entry point of a
new dart in a 128x128 window of the top-down board view.

Input  (1, 9, 128, 128): before RGB, after RGB, after-before, scaled to [-1, 1]
Output (1, 3, 64, 64):   tip heatmap logit, x offset, y offset (stride 2)

Train:  python tip_model.py train --data /tmp/tipdata/train.npz --val /tmp/tipdata/val.npz --out runs/tip
Export: python tip_model.py export --weights runs/tip/best.pt --out ../public/models/tip.onnx
"""
from __future__ import annotations

import argparse
import math
import os
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

CROP = 128
STRIDE = 2
OUT = CROP // STRIDE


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
    """uint8 NHWC -> float NCHW with 9 channels."""
    b = before.permute(0, 3, 1, 2).float() / 127.5 - 1
    a = after.permute(0, 3, 1, 2).float() / 127.5 - 1
    return torch.cat([b, a, a - b], 1)


def targets(tips: torch.Tensor, sigma=1.2):
    """Gaussian heatmap target and offsets at stride 2."""
    n = tips.shape[0]
    g = tips / STRIDE - 0.5  # cell coordinates (cell centre at integer + 0.5 in input px)
    ys = torch.arange(OUT).view(1, OUT, 1).float()
    xs = torch.arange(OUT).view(1, 1, OUT).float()
    d2 = (xs - g[:, 0].view(n, 1, 1)) ** 2 + (ys - g[:, 1].view(n, 1, 1)) ** 2
    heat = torch.exp(-d2 / (2 * sigma ** 2))
    ci = torch.clamp(torch.round(g[:, 0]).long(), 0, OUT - 1)
    cj = torch.clamp(torch.round(g[:, 1]).long(), 0, OUT - 1)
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
    n = out.shape[0]
    heat = torch.sigmoid(out[:, 0])
    flat = heat.view(n, -1)
    conf, idx = flat.max(1)
    cj = (idx // OUT).float()
    ci = (idx % OUT).float()
    ox = out[:, 1].reshape(n, -1).gather(1, idx[:, None])[:, 0]
    oy = out[:, 2].reshape(n, -1).gather(1, idx[:, None])[:, 0]
    x = (ci + ox + 0.5) * STRIDE
    y = (cj + oy + 0.5) * STRIDE
    return torch.stack([x, y], 1), conf


def augment(before, after, tips, rng: np.random.Generator):
    """Flips/rotations by 90 degrees keep the geometry valid; plus colour jitter."""
    k = int(rng.integers(0, 4))
    flip = bool(rng.integers(0, 2))
    b, a, t = before, after, tips.clone()
    if flip:
        b = torch.flip(b, [2])
        a = torch.flip(a, [2])
        t[:, 0] = CROP - t[:, 0]
    for _ in range(k):  # rotate 90 deg counter-clockwise: (x, y) -> (y, CROP - x)
        b = torch.rot90(b, 1, [1, 2])
        a = torch.rot90(a, 1, [1, 2])
        t = torch.stack([t[:, 1], CROP - t[:, 0]], 1)
    # brightness/contrast jitter applied identically to before and after (same camera)
    n = b.shape[0]
    gain = torch.from_numpy(rng.uniform(0.75, 1.25, (n, 1, 1, 1))).float()
    bias = torch.from_numpy(rng.uniform(-20, 20, (n, 1, 1, 1))).float()
    b = (b.float() * gain + bias).clamp(0, 255)
    # small exposure change between the two frames
    gain2 = torch.from_numpy(rng.uniform(0.96, 1.04, (n, 1, 1, 1))).float()
    a = (a.float() * gain * gain2 + bias).clamp(0, 255)
    return b, a, t


def evaluate(model, data, batch=256):
    model.eval()
    errs = []
    confs = []
    with torch.no_grad():
        for i in range(0, len(data["tips"]), batch):
            b = torch.from_numpy(data["before"][i:i + batch])
            a = torch.from_numpy(data["after"][i:i + batch])
            t = torch.from_numpy(data["tips"][i:i + batch])
            out = model(make_input(b, a))
            pred, conf = decode(out)
            errs.append(torch.linalg.norm(pred - t, dim=1))
            confs.append(conf)
    e = torch.cat(errs).numpy() / (720 / 464)  # px -> mm
    return {
        "median_mm": float(np.median(e)),
        "p90_mm": float(np.percentile(e, 90)),
        "within_2mm": float((e < 2).mean()),
        "within_5mm": float((e < 5).mean()),
    }


def load_real(zips: list[str], crops_per_dart=4, seed=0):
    """Tip windows exported by the station (Menü → Trainingsdaten herunterladen)."""
    import io
    import json
    import zipfile
    from PIL import Image

    rng = np.random.default_rng(seed)
    B, A, T = [], [], []
    for zp in zips:
        with zipfile.ZipFile(zp) as z:
            labels = json.loads(z.read("labels.json"))
            for s in labels["samples"]:
                for t in s.get("tips", []):
                    if t["tip"] is None:
                        continue
                    b = np.array(Image.open(io.BytesIO(z.read(t["before"]))).convert("RGB"))
                    a = np.array(Image.open(io.BytesIO(z.read(t["after"]))).convert("RGB"))
                    tx, ty = t["tip"]
                    big = b.shape[0]
                    for _ in range(crops_per_dart):
                        lo_x = int(max(0, math.ceil(tx - (CROP - 6))))
                        hi_x = int(min(big - CROP, math.floor(tx - 6)))
                        lo_y = int(max(0, math.ceil(ty - (CROP - 6))))
                        hi_y = int(min(big - CROP, math.floor(ty - 6)))
                        if hi_x < lo_x or hi_y < lo_y:
                            break
                        ox = int(rng.integers(lo_x, hi_x + 1))
                        oy = int(rng.integers(lo_y, hi_y + 1))
                        B.append(b[oy:oy + CROP, ox:ox + CROP])
                        A.append(a[oy:oy + CROP, ox:ox + CROP])
                        T.append([tx - ox, ty - oy])
    if not B:
        return None
    return np.stack(B), np.stack(A), np.array(T, np.float32)


def train(args):
    torch.set_num_threads(os.cpu_count() or 4)
    data = dict(np.load(args.data))
    val = dict(np.load(args.val))
    if args.real:
        real = load_real(args.real.split(","))
        if real is not None:
            rb, ra, rt = real
            rep = max(1, args.real_weight)
            print(f"real tip windows: {len(rt)} (x{rep})", flush=True)
            data = {
                "before": np.concatenate([data["before"]] + [rb] * rep),
                "after": np.concatenate([data["after"]] + [ra] * rep),
                "tips": np.concatenate([data["tips"]] + [rt] * rep),
            }
    before_all = torch.from_numpy(data["before"])
    after_all = torch.from_numpy(data["after"])
    tips_all = torch.from_numpy(data["tips"])
    n = len(tips_all)
    model = TipNet(args.width)
    if args.resume:
        model.load_state_dict(torch.load(args.resume, map_location="cpu"))
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    steps = args.epochs * (n // args.batch)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, total_steps=steps, pct_start=0.1)
    rng = np.random.default_rng(0)
    os.makedirs(args.out, exist_ok=True)
    best = math.inf
    step = 0
    t0 = time.time()
    for epoch in range(args.epochs):
        model.train()
        perm = torch.from_numpy(rng.permutation(n))
        tot = 0.0
        for i in range(0, n - args.batch + 1, args.batch):
            idx = perm[i:i + args.batch]
            b, a, t = augment(before_all[idx], after_all[idx], tips_all[idx], rng)
            x = torch.cat([b.permute(0, 3, 1, 2) / 127.5 - 1, a.permute(0, 3, 1, 2) / 127.5 - 1], 1)
            x = torch.cat([x, x[:, 3:6] - x[:, 0:3]], 1)
            heat, ci, cj, off = targets(t)
            out = model(x)
            lh = focal_loss(out[:, 0], heat, ci, cj)
            bi = torch.arange(len(idx))
            po = torch.stack([out[bi, 1, cj, ci], out[bi, 2, cj, ci]], 1)
            lo = F.l1_loss(po, off)
            loss = lh + 1.0 * lo
            opt.zero_grad()
            loss.backward()
            opt.step()
            sched.step()
            step += 1
            tot += loss.item()
            if step % 50 == 0:
                print(f"epoch {epoch} step {step}/{steps} loss {tot / ((i // args.batch) + 1):.4f} {time.time() - t0:.0f}s", flush=True)
        m = evaluate(model, val)
        print(f"== epoch {epoch} val {m}", flush=True)
        torch.save(model.state_dict(), os.path.join(args.out, "last.pt"))
        if m["median_mm"] + m["p90_mm"] < best:
            best = m["median_mm"] + m["p90_mm"]
            torch.save(model.state_dict(), os.path.join(args.out, "best.pt"))


def export(args):
    model = TipNet(args.width)
    model.load_state_dict(torch.load(args.weights, map_location="cpu"))
    model.eval()
    x = torch.zeros(1, 9, CROP, CROP)
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    torch.onnx.export(model, x, args.out, input_names=["input"], output_names=["output"], opset_version=17, dynamo=False)
    print("exported", args.out, os.path.getsize(args.out), "bytes")


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    t = sub.add_parser("train")
    t.add_argument("--data", required=True)
    t.add_argument("--val", required=True)
    t.add_argument("--out", default="runs/tip")
    t.add_argument("--epochs", type=int, default=12)
    t.add_argument("--batch", type=int, default=32)
    t.add_argument("--lr", type=float, default=2e-3)
    t.add_argument("--width", type=int, default=24)
    t.add_argument("--resume")
    t.add_argument("--real", help="comma separated zip files exported by the station")
    t.add_argument("--real-weight", type=int, default=5, help="how often real windows are repeated per epoch")
    e = sub.add_parser("export")
    e.add_argument("--weights", required=True)
    e.add_argument("--out", required=True)
    e.add_argument("--width", type=int, default=24)
    a = ap.parse_args()
    train(a) if a.cmd == "train" else export(a)


if __name__ == "__main__":
    main()
