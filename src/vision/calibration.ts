import { calibrationBoardPoints, RADII, type Point } from "./board";
import { applyH, computeHomography, invert3, mul3, type Mat3 } from "./homography";

/**
 * A calibrated view of the board: which image pixel belongs to which point on
 * the board, plus a rough idea of where the camera is. All image coordinates
 * are in pixels of the full-resolution camera frame.
 */
export type Calibration = {
  imageWidth: number;
  imageHeight: number;
  /** The four calibration points in image pixels (order: see CALIBRATION_ANGLES_DEG). */
  points: Point[];
  /** board mm -> image px */
  boardToImage: Mat3;
  /** image px -> board mm */
  imageToBoard: Mat3;
  /** Estimated focal length in pixels. */
  focal: number;
  /**
   * Orthogonal projection of the camera centre onto the board plane (mm).
   * Parts of a dart that stick out of the board appear displaced away from
   * this point, so the tip is the end of a dart nearest to it.
   */
  cameraFoot: Point;
  /** Distance of the camera from the board plane (mm). */
  cameraDistance: number;
};

export function calibrate(points: Point[], imageWidth: number, imageHeight: number): Calibration {
  if (points.length !== 4) throw new Error("Es werden genau 4 Kalibrierpunkte gebraucht");
  const boardToImage = computeHomography(calibrationBoardPoints(), points);
  const imageToBoard = invert3(boardToImage);
  const cam = estimateCamera(boardToImage, imageWidth, imageHeight);
  return { imageWidth, imageHeight, points, boardToImage, imageToBoard, ...cam };
}

/**
 * Recover focal length and camera position from a plane homography, assuming
 * square pixels and the principal point in the image centre (true enough for
 * phone cameras). Falls back to a typical phone field of view.
 */
export function estimateCamera(H: Mat3, w: number, h: number): { focal: number; cameraFoot: Point; cameraDistance: number } {
  const cx = w / 2;
  const cy = h / 2;
  // Move the principal point to the origin.
  const Hc = mul3([1, 0, -cx, 0, 1, -cy, 0, 0, 1], H);
  const a1 = Hc[0], b1 = Hc[3], c1 = Hc[6];
  const a2 = Hc[1], b2 = Hc[4], c2 = Hc[7];
  const candidates: number[] = [];
  const f2a = -(a1 * a2 + b1 * b2) / (c1 * c2);
  if (Number.isFinite(f2a) && f2a > 0 && Math.abs(c1 * c2) > 1e-14) candidates.push(f2a);
  const f2b = -(a1 * a1 + b1 * b1 - a2 * a2 - b2 * b2) / (c1 * c1 - c2 * c2);
  if (Number.isFinite(f2b) && f2b > 0 && Math.abs(c1 * c1 - c2 * c2) > 1e-14) candidates.push(f2b);
  const fallback = 0.75 * Math.max(w, h);
  let focal = fallback;
  // Only trust the estimate when the board is seen at a clear angle and the value is plausible.
  const plausible = candidates.map(Math.sqrt).filter((f) => f > 0.35 * Math.max(w, h) && f < 3 * Math.max(w, h));
  if (plausible.length) focal = plausible.reduce((s, f) => s + f, 0) / plausible.length;

  // M = K^-1 H = lambda [r1 r2 t]
  const M = mul3([1 / focal, 0, 0, 0, 1 / focal, 0, 0, 0, 1], Hc);
  const m1 = [M[0], M[3], M[6]];
  const m2 = [M[1], M[4], M[7]];
  const m3 = [M[2], M[5], M[8]];
  let lambda = (Math.hypot(...m1) + Math.hypot(...m2)) / 2;
  if (m3[2] < 0) lambda = -lambda; // the board must be in front of the camera
  const r1 = m1.map((v) => v / lambda);
  const r2 = m2.map((v) => v / lambda);
  const t = m3.map((v) => v / lambda);
  const r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
  // Camera centre in board coordinates: C = -R^T t
  const C = [
    -(r1[0] * t[0] + r1[1] * t[1] + r1[2] * t[2]),
    -(r2[0] * t[0] + r2[1] * t[1] + r2[2] * t[2]),
    -(r3[0] * t[0] + r3[1] * t[1] + r3[2] * t[2]),
  ];
  return { focal, cameraFoot: { x: C[0], y: C[1] }, cameraDistance: Math.abs(C[2]) };
}

export function imageToBoardPoint(cal: Calibration, p: Point): Point {
  return applyH(cal.imageToBoard, p);
}

export function boardToImagePoint(cal: Calibration, p: Point): Point {
  return applyH(cal.boardToImage, p);
}

/**
 * The canonical "top-down" image: a square of `size` pixels showing the board
 * from straight in front, covering a radius of `radiusMm` around the bull.
 */
export type CanonicalView = { size: number; radiusMm: number };

export const DEFAULT_VIEW: CanonicalView = { size: 720, radiusMm: 232 };

export function pxPerMm(view: CanonicalView): number {
  return view.size / (2 * view.radiusMm);
}

export function canonicalToBoard(view: CanonicalView, u: number, v: number): Point {
  const k = pxPerMm(view);
  return { x: (u - view.size / 2) / k, y: -(v - view.size / 2) / k };
}

export function boardToCanonical(view: CanonicalView, p: Point): Point {
  const k = pxPerMm(view);
  return { x: p.x * k + view.size / 2, y: -p.y * k + view.size / 2 };
}

/** Homography canonical px -> image px. */
export function canonicalToImageH(cal: Calibration, view: CanonicalView): Mat3 {
  const k = pxPerMm(view);
  const s = view.size / 2;
  // canonical -> board: x = (u - s)/k, y = -(v - s)/k
  const C2B: Mat3 = [1 / k, 0, -s / k, 0, -1 / k, s / k, 0, 0, 1];
  return mul3(cal.boardToImage, C2B);
}

/** Sanity checks for a calibration. Returns a German error message or null. */
export function validateCalibration(cal: Calibration): string | null {
  const c = boardToImagePoint(cal, { x: 0, y: 0 });
  if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return "Die Punkte ergeben keine gültige Scheibe.";
  if (c.x < 0 || c.y < 0 || c.x > cal.imageWidth || c.y > cal.imageHeight) return "Die Scheibenmitte liegt außerhalb des Bildes.";
  // The board edge must be visible and the board reasonably large.
  const edge = [0, 90, 180, 270].map((a) => {
    const t = (a * Math.PI) / 180;
    return boardToImagePoint(cal, { x: RADII.doubleOuter * Math.cos(t), y: RADII.doubleOuter * Math.sin(t) });
  });
  const diam = Math.max(Math.hypot(edge[0].x - edge[2].x, edge[0].y - edge[2].y), Math.hypot(edge[1].x - edge[3].x, edge[1].y - edge[3].y));
  if (diam < 0.25 * Math.min(cal.imageWidth, cal.imageHeight)) return "Die Scheibe ist im Bild zu klein. Handy näher ran oder zoomen.";
  // Order check: top -> right -> bottom must run clockwise on screen, as on the real board.
  const [t, b, , r] = cal.points;
  const cross = (r.x - t.x) * (b.y - t.y) - (r.y - t.y) * (b.x - t.x);
  if (cross <= 0) return "Die Punkte sind vertauscht. Bitte in der angezeigten Reihenfolge antippen.";
  return null;
}
