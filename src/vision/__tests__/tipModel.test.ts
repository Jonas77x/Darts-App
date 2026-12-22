import { describe, expect, it } from "vitest";
import { createImage } from "../image";
import { buildTipInput, decodeTip, predictTip, TIP_CROP, tipWindow } from "../tipModel";

describe("tip model helpers", () => {
  it("builds the 9-channel input with the difference", () => {
    const before = createImage(300, 300);
    const after = createImage(300, 300);
    before.data.fill(255);
    after.data.fill(255);
    // one changed pixel at (110, 90)
    const o = (90 * 300 + 110) * 4;
    after.data[o] = 0;
    const x = buildTipInput(before, after, 100, 80);
    const n = TIP_CROP * TIP_CROP;
    const k = 10 * TIP_CROP + 10;
    expect(x[k]).toBeCloseTo(1, 5); // before red
    expect(x[3 * n + k]).toBeCloseTo(-1, 5); // after red
    expect(x[6 * n + k]).toBeCloseTo(-4, 5); // difference, doubled
    // outside the image: treated as black (-1)
    expect(buildTipInput(before, after, 150, 150)[TIP_CROP * TIP_CROP - 1]).toBe(-1);
  });

  it("decodes the heatmap peak with its sub-pixel offset", () => {
    const out = new Float32Array(3 * 128 * 128).fill(-10);
    const idx = 20 * 128 + 30;
    out[idx] = 3;
    out[128 * 128 + idx] = 0.25;
    out[2 * 128 * 128 + idx] = -0.5;
    const p = decodeTip(out)!;
    expect(p.tip.x).toBeCloseTo((30 + 0.25 + 0.5) * 2, 5);
    expect(p.tip.y).toBeCloseTo((20 - 0.5 + 0.5) * 2, 5);
    expect(p.confidence).toBeGreaterThan(0.9);
  });

  it("returns canonical coordinates", async () => {
    const img = createImage(720, 720);
    const out = new Float32Array(3 * 128 * 128);
    out.fill(-10, 0, 128 * 128);
    out[64 * 128 + 64] = 5; // centre of the crop, no offset
    const p = (await predictTip(async () => out, img, img, { x: 300, y: 400 }))!;
    expect(p.tip.x).toBeCloseTo(300 + 1, 5);
    expect(p.tip.y).toBeCloseTo(400 + 1, 5);
  });

  it("covers the whole changed area, even when the first guess is off", () => {
    // a dart from (200, 300) to (330, 380); the guess sits on its flight
    const pixels = Int32Array.from([300 * 720 + 200, 380 * 720 + 330]);
    const { left, top } = tipWindow({ x: 330, y: 380 }, { pixels, width: 720 });
    expect(left).toBeLessThan(200 - 20);
    expect(top).toBeLessThan(300 - 20);
    expect(left + TIP_CROP).toBeGreaterThan(330 + 20);
    expect(top + TIP_CROP).toBeGreaterThan(380 + 20);
  });

  it("ignores peaks far away from the change", async () => {
    const img = createImage(720, 720);
    const out = new Float32Array(3 * 128 * 128);
    out.fill(-10, 0, 128 * 128);
    out[5 * 128 + 5] = 8; // stronger, but in a corner where nothing changed
    out[64 * 128 + 64] = 4;
    const pixels = Int32Array.from([360 * 720 + 360, 362 * 720 + 362]);
    const p = (await predictTip(async () => out, img, img, { x: 300, y: 300 }, { pixels, width: 720 }))!;
    expect(p.tip.x).toBeCloseTo(361 + 1, 5);
    expect(p.tip.y).toBeCloseTo(361 + 1, 5);
  });
});
