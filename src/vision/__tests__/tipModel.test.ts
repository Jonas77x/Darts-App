import { describe, expect, it } from "vitest";
import { createImage } from "../image";
import { buildTipInput, decodeTip, predictTip, TIP_CROP } from "../tipModel";

describe("tip model helpers", () => {
  it("builds the 9-channel input with the difference", () => {
    const before = createImage(200, 200);
    const after = createImage(200, 200);
    before.data.fill(255);
    after.data.fill(255);
    // one changed pixel at (110, 90)
    const o = (90 * 200 + 110) * 4;
    after.data[o] = 0;
    const x = buildTipInput(before, after, 100, 80);
    const n = TIP_CROP * TIP_CROP;
    const k = 10 * TIP_CROP + 10;
    expect(x[k]).toBeCloseTo(1, 5); // before red
    expect(x[3 * n + k]).toBeCloseTo(-1, 5); // after red
    expect(x[6 * n + k]).toBeCloseTo(-2, 5); // difference
    // outside the image: treated as black (-1)
    expect(buildTipInput(before, after, 150, 150)[TIP_CROP * TIP_CROP - 1]).toBe(-1);
  });

  it("decodes the heatmap peak with its sub-pixel offset", () => {
    const out = new Float32Array(3 * 64 * 64).fill(-10);
    const idx = 20 * 64 + 30;
    out[idx] = 3;
    out[64 * 64 + idx] = 0.25;
    out[2 * 64 * 64 + idx] = -0.5;
    const p = decodeTip(out);
    expect(p.tip.x).toBeCloseTo((30 + 0.25 + 0.5) * 2, 5);
    expect(p.tip.y).toBeCloseTo((20 - 0.5 + 0.5) * 2, 5);
    expect(p.confidence).toBeGreaterThan(0.9);
  });

  it("returns canonical coordinates", async () => {
    const img = createImage(720, 720);
    const out = new Float32Array(3 * 64 * 64);
    out.fill(-10, 0, 64 * 64);
    out[32 * 64 + 32] = 5; // centre of the crop, no offset
    const p = await predictTip(async () => out, img, img, { x: 300, y: 400 });
    expect(p.tip.x).toBeCloseTo(300 + 1, 5);
    expect(p.tip.y).toBeCloseTo(400 + 1, 5);
  });
});
