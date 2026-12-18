import type { Mat3 } from "./homography";

/** RGBA image, same layout as the browser's ImageData. */
export type RGBAImage = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };

export function createImage(width: number, height: number): RGBAImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

/**
 * Perspective warp: for every pixel (u, v) of the output, sample the source at
 * H * (u + 0.5, v + 0.5) with bilinear interpolation. Pixels outside the
 * source become transparent black (alpha 0).
 */
export function warpPerspective(src: RGBAImage, H: Mat3, width: number, height: number, out?: RGBAImage): RGBAImage {
  const dst = out && out.width === width && out.height === height ? out : createImage(width, height);
  const s = src.data;
  const d = dst.data;
  const sw = src.width;
  const sh = src.height;
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  let o = 0;
  for (let v = 0; v < height; v++) {
    const vy = v + 0.5;
    for (let u = 0; u < width; u++, o += 4) {
      const ux = u + 0.5;
      const w = h6 * ux + h7 * vy + h8;
      const x = (h0 * ux + h1 * vy + h2) / w - 0.5;
      const y = (h3 * ux + h4 * vy + h5) / w - 0.5;
      if (!(x >= 0 && y >= 0 && x < sw - 1 && y < sh - 1)) {
        d[o] = d[o + 1] = d[o + 2] = d[o + 3] = 0;
        continue;
      }
      const x0 = x | 0;
      const y0 = y | 0;
      const fx = x - x0;
      const fy = y - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i01 = i00 + 4;
      const i10 = i00 + sw * 4;
      const i11 = i10 + 4;
      const w00 = (1 - fx) * (1 - fy);
      const w01 = fx * (1 - fy);
      const w10 = (1 - fx) * fy;
      const w11 = fx * fy;
      d[o] = s[i00] * w00 + s[i01] * w01 + s[i10] * w10 + s[i11] * w11;
      d[o + 1] = s[i00 + 1] * w00 + s[i01 + 1] * w01 + s[i10 + 1] * w10 + s[i11 + 1] * w11;
      d[o + 2] = s[i00 + 2] * w00 + s[i01 + 2] * w01 + s[i10 + 2] * w10 + s[i11 + 2] * w11;
      d[o + 3] = 255;
    }
  }
  return dst;
}

/** Box-downsample by an integer factor. */
export function downsample(src: RGBAImage, factor: number): RGBAImage {
  const w = Math.floor(src.width / factor);
  const h = Math.floor(src.height / factor);
  const out = createImage(w, h);
  const n = factor * factor;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < factor; dy++)
        for (let dx = 0; dx < factor; dx++) {
          const i = ((y * factor + dy) * src.width + x * factor + dx) * 4;
          r += src.data[i];
          g += src.data[i + 1];
          b += src.data[i + 2];
          a += src.data[i + 3];
        }
      const o = (y * w + x) * 4;
      out.data[o] = r / n;
      out.data[o + 1] = g / n;
      out.data[o + 2] = b / n;
      out.data[o + 3] = a / n;
    }
  return out;
}

export function cloneImage(img: RGBAImage): RGBAImage {
  return { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
}

/** Separable box blur of a single-channel float image, in place. */
export function boxBlur(f: Float32Array, w: number, h: number, radius: number): void {
  if (radius <= 0) return;
  const tmp = new Float32Array(f.length);
  const win = 2 * radius + 1;
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const row = y * w;
    for (let x = -radius; x <= radius; x++) acc += f[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / win;
      const add = Math.min(w - 1, x + radius + 1);
      const rem = Math.max(0, x - radius);
      acc += f[row + add] - f[row + rem];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -radius; y <= radius; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      f[y * w + x] = acc / win;
      const add = Math.min(h - 1, y + radius + 1);
      const rem = Math.max(0, y - radius);
      acc += tmp[add * w + x] - tmp[rem * w + x];
    }
  }
}
