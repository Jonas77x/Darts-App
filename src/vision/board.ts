/**
 * Steel-tip dartboard geometry and scoring.
 *
 * Board coordinates are in millimetres with the origin at the centre of the
 * bull, x pointing right and y pointing up, as seen by a player standing in
 * front of the board. Angles are measured counter-clockwise from +x.
 */

export type Point = { x: number; y: number };

/** Nominal ring radii in millimetres (rule book: 8 mm of ring between the wires). The view of the board is laid on these. */
export const RADII = {
  innerBull: 6.35,
  outerBull: 15.9,
  trebleInner: 99,
  trebleOuter: 107,
  doubleInner: 162,
  doubleOuter: 170,
  /** Outer edge of the number ring / board. A dart here scores 0. */
  board: 225.5,
} as const;

/**
 * Where a field really ends for a dart: the middle of the wire. The 8 mm of a
 * treble or double lie between two wires, so from middle to middle the ring is
 * more than 9 mm wide. Measured on pictures of a real board (24 empty views);
 * darts next to a wire were read as singles with the nominal radii.
 */
export const WIRES = {
  innerBull: 6.9,
  outerBull: 16.3,
  trebleInner: 98.1,
  trebleOuter: 107.2,
  doubleInner: 161.4,
  doubleOuter: 170.8,
} as const;

/** Segment numbers clockwise, starting at the top. */
export const SEGMENTS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5] as const;

export type Multiplier = 0 | 1 | 2 | 3;

export type Score = {
  /** 1-20, 25 for the bull, 0 for a miss. */
  segment: number;
  /** 0 miss, 1 single, 2 double, 3 treble. The inner bull is segment 25 with multiplier 2. */
  multiplier: Multiplier;
  points: number;
  /** Human readable label, e.g. "T20", "D16", "25", "Bull", "0". */
  label: string;
};

export const MISS: Score = { segment: 0, multiplier: 0, points: 0, label: "0" };

export function makeScore(segment: number, multiplier: Multiplier): Score {
  if (segment === 0 || multiplier === 0) return MISS;
  if (segment === 25) {
    return multiplier === 2
      ? { segment: 25, multiplier: 2, points: 50, label: "Bull" }
      : { segment: 25, multiplier: 1, points: 25, label: "25" };
  }
  const prefix = multiplier === 3 ? "T" : multiplier === 2 ? "D" : "";
  return { segment, multiplier, points: segment * multiplier, label: `${prefix}${segment}` };
}

/** Index into SEGMENTS for a direction given in degrees (counter-clockwise from +x). */
export function segmentIndexAtAngle(angleDeg: number): number {
  // Segment i is centred at 90 - 18 i degrees.
  const k = Math.round((90 - angleDeg) / 18);
  return ((k % 20) + 20) % 20;
}

/** Score for a point in board coordinates (mm). */
export function scoreAt(p: Point): Score {
  const r = Math.hypot(p.x, p.y);
  if (r <= WIRES.innerBull) return makeScore(25, 2);
  if (r <= WIRES.outerBull) return makeScore(25, 1);
  if (r > WIRES.doubleOuter) return MISS;
  const angle = (Math.atan2(p.y, p.x) * 180) / Math.PI;
  const segment = SEGMENTS[segmentIndexAtAngle(angle)];
  if (r > WIRES.doubleInner) return makeScore(segment, 2);
  if (r > WIRES.trebleInner && r <= WIRES.trebleOuter) return makeScore(segment, 3);
  return makeScore(segment, 1);
}

/**
 * The four calibration points, on the outer edge of the double ring where a
 * segment wire meets it. Same points and order as the DeepDarts dataset so
 * that its labels can be used for training:
 *   0: top, between 5 and 20
 *   1: bottom, between 17 and 3
 *   2: left, between 8 and 11
 *   3: right, between 13 and 6
 */
export const CALIBRATION_ANGLES_DEG = [99, 279, 189, 9] as const;

export const CALIBRATION_LABELS = [
  "oben: zwischen 5 und 20",
  "unten: zwischen 17 und 3",
  "links: zwischen 8 und 11",
  "rechts: zwischen 13 und 6",
] as const;

export function calibrationBoardPoints(): Point[] {
  return CALIBRATION_ANGLES_DEG.map((a) => polar(RADII.doubleOuter, a));
}

export function polar(r: number, angleDeg: number): Point {
  const t = (angleDeg * Math.PI) / 180;
  return { x: r * Math.cos(t), y: r * Math.sin(t) };
}

/** A representative point inside a field, used when a score is entered by hand. */
export function fieldCentre(score: Score): Point {
  if (score.segment === 0) return { x: 0, y: -(RADII.doubleOuter + 25) };
  if (score.segment === 25) return score.multiplier === 2 ? { x: 0, y: 0 } : { x: 0, y: (RADII.innerBull + RADII.outerBull) / 2 };
  const idx = SEGMENTS.indexOf(score.segment as (typeof SEGMENTS)[number]);
  const angle = 90 - 18 * idx;
  const r =
    score.multiplier === 2
      ? (RADII.doubleInner + RADII.doubleOuter) / 2
      : score.multiplier === 3
        ? (RADII.trebleInner + RADII.trebleOuter) / 2
        : (RADII.trebleOuter + RADII.doubleInner) / 2;
  return polar(r, angle);
}

/** Parse labels like "T20", "D16", "S5", "5", "25", "Bull", "DB", "0". */
export function parseScore(label: string): Score | null {
  const s = label.trim().toUpperCase();
  if (s === "0" || s === "MISS" || s === "M") return MISS;
  if (s === "BULL" || s === "DB" || s === "50" || s === "D25") return makeScore(25, 2);
  if (s === "25" || s === "B" || s === "SB") return makeScore(25, 1);
  const m = /^([SDT]?)(\d{1,2})$/.exec(s);
  if (!m) return null;
  const n = Number(m[2]);
  if (n < 1 || n > 20) return null;
  const mult: Multiplier = m[1] === "T" ? 3 : m[1] === "D" ? 2 : 1;
  return makeScore(n, mult);
}

/** Distance in mm from a point to the nearest wire (ring or segment line). Small = ambiguous. */
export function distanceToWire(p: Point): number {
  const r = Math.hypot(p.x, p.y);
  const rings = [WIRES.innerBull, WIRES.outerBull, WIRES.trebleInner, WIRES.trebleOuter, WIRES.doubleInner, WIRES.doubleOuter];
  let d = Math.min(...rings.map((x) => Math.abs(r - x)));
  if (r > WIRES.outerBull && r < WIRES.doubleOuter + 2) {
    const angle = (Math.atan2(p.y, p.x) * 180) / Math.PI;
    // Segment wires sit at 9 + 18 k degrees.
    const rel = (((angle - 9) % 18) + 18) % 18;
    const dAngle = Math.min(rel, 18 - rel);
    d = Math.min(d, r * Math.sin((dAngle * Math.PI) / 180));
  }
  return d;
}

/** A field close to a tip, with the point of that field nearest to it. */
export type NearField = { score: Score; tip: Point; distance: number };

/**
 * The fields within `reachMm` of a tip, nearest first: the field it lies in
 * and its neighbours. For asking the player when the tip is not certain.
 */
export function fieldsNear(p: Point, reachMm: number, max = 4): NearField[] {
  const found = new Map<string, NearField>([[scoreAt(p).label, { score: scoreAt(p), tip: p, distance: 0 }]]);
  for (let r = 0.25; r <= reachMm; r += 0.25)
    for (let a = 0; a < 360; a += 5) {
      const d = polar(r, a);
      const tip = { x: p.x + d.x, y: p.y + d.y };
      const score = scoreAt(tip);
      if (!found.has(score.label)) found.set(score.label, { score, tip, distance: r });
    }
  return [...found.values()].slice(0, max);
}
