import { describe, expect, it } from "vitest";
import { nextZoom, zoomToFit, ZOOM_FILL } from "../zoom";
import { calibrationBoardPoints, RADII } from "../board";

/** Board straight in front of the camera, centred at (cx, cy), pxPerMm pixels per mm (y down in the picture). */
function frontal(cx: number, cy: number, pxPerMm: number) {
  return calibrationBoardPoints().map((p) => ({ x: cx + p.x * pxPerMm, y: cy - p.y * pxPerMm }));
}

describe("zoom to fit", () => {
  it("zooms a small centred board until it fills the picture", () => {
    const f = zoomToFit(frontal(540, 960, 1), 1080, 1920);
    // board edge at 225.5 px, may grow to 0.85 * 540
    expect(f).toBeCloseTo((ZOOM_FILL * 540) / RADII.board, 2);
  });

  it("allows less zoom for a board off to the side", () => {
    const centred = zoomToFit(frontal(540, 960, 1), 1080, 1920);
    const aside = zoomToFit(frontal(700, 960, 1), 1080, 1920);
    expect(aside).toBeLessThan(centred);
  });

  it("asks to zoom out when the board is cut off", () => {
    expect(zoomToFit(frontal(540, 960, 2.6), 1080, 1920)).toBeLessThan(1);
  });

  it("does not hunt for tiny changes", () => {
    expect(nextZoom(1, 1.05, 1, 5)).toBeNull();
    expect(nextZoom(1, 1.8, 1, 5)).toBeCloseTo(1.8);
    expect(nextZoom(4, 2, 1, 5)).toBe(5);
    expect(nextZoom(5, 2, 1, 5)).toBeNull();
    expect(nextZoom(2, 0.9, 1, 5)).toBeCloseTo(1.8);
    expect(nextZoom(1, 0.9, 1, 5)).toBeNull();
  });
});
