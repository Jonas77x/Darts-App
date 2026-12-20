import type { Point } from "@/vision/board";

export type StoredCalibration = { points: Point[]; width: number; height: number; savedAt: number };

const CAL_KEY = "darts.calibration.v1";
const STATS_KEY = "darts.stats.v1";
const OPTS_KEY = "darts.options.v2";

export function loadCalibration(): StoredCalibration | null {
  try {
    const raw = localStorage.getItem(CAL_KEY);
    return raw ? (JSON.parse(raw) as StoredCalibration) : null;
  } catch {
    return null;
  }
}

export function saveCalibration(c: Omit<StoredCalibration, "savedAt">) {
  localStorage.setItem(CAL_KEY, JSON.stringify({ ...c, savedAt: Date.now() }));
}

/** How often the camera got a whole visit right without any correction. */
export type Stats = { visits: number; visitsCorrected: number; darts: number; dartsCorrected: number };

export function loadStats(): Stats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (raw) return JSON.parse(raw) as Stats;
  } catch {}
  return { visits: 0, visitsCorrected: 0, darts: 0, dartsCorrected: 0 };
}

export function saveStats(s: Stats) {
  localStorage.setItem(STATS_KEY, JSON.stringify(s));
}

export type Options = { ignoreShadows: boolean; saveTraining: boolean; showDebug: boolean; shareWithClaude: boolean };

export function loadOptions(): Options {
  // Shadow filter on by default: together with the tip model it never made
  // things worse in tests and helps a lot under a lamp.
  const d: Options = { ignoreShadows: true, saveTraining: true, showDebug: false, shareWithClaude: true };
  try {
    const raw = localStorage.getItem(OPTS_KEY);
    if (raw) return { ...d, ...(JSON.parse(raw) as Partial<Options>) };
  } catch {}
  return d;
}

export function saveOptions(o: Options) {
  localStorage.setItem(OPTS_KEY, JSON.stringify(o));
}
