import { applyH, computeHomography } from "./homography";
import { calibrationBoardPoints, polar, RADII, type Point } from "./board";

/** Share of the picture (each way, around the middle) the whole board may fill after zooming. */
export const ZOOM_FILL = 0.85;

/**
 * How much closer the camera may zoom so the whole board (number ring
 * included) still fits in the picture with a margin. 1 means it fits
 * as it is, above 1 means zoom in by that factor, below 1 means the
 * board is cut off and the camera should zoom out. The camera zooms
 * around the middle of the picture, so a board off to one side allows
 * less zoom.
 */
export function zoomToFit(points: Point[], width: number, height: number, fill = ZOOM_FILL): number {
  const H = computeHomography(calibrationBoardPoints(), points);
  const cx = width / 2;
  const cy = height / 2;
  let f = Infinity;
  for (let a = 0; a < 360; a += 10) {
    const p = applyH(H, polar(RADII.board, a));
    const dx = Math.abs(p.x - cx);
    const dy = Math.abs(p.y - cy);
    if (dx > 1e-6) f = Math.min(f, (fill * cx) / dx);
    if (dy > 1e-6) f = Math.min(f, (fill * cy) / dy);
  }
  return Number.isFinite(f) ? f : 1;
}

/** The zoom to set next, or null when the current one is close enough (no hunting back and forth). */
export function nextZoom(current: number, factor: number, min: number, max: number): number | null {
  const target = Math.min(max, Math.max(min, current * factor));
  if (Math.abs(target - current) < 0.05) return null;
  // zoom in only when it gains clearly, zoom out as soon as the board is cut off
  if (factor > 1 && factor < 1.12) return null;
  if (factor <= 1 && factor > 0.98) return null;
  return target;
}
