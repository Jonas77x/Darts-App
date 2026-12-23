/**
 * Keeps what the stations send small. Every dart is worth sending (that is
 * what the detection learns from, about 45 kB each). The big pictures of the
 * whole board only help when something was unclear, so only those go along.
 */

/** A whole-board picture is sent at most this often while all is well. */
const CAMERA_EVERY_MS = 10 * 60_000;
/** After the phone moved again and again, one picture in this time is enough. */
const MOVED_EVERY_MS = 2 * 60_000;
/** One in so many clear visits goes along, to find mistakes nobody noticed. */
const CLEAR_VISIT_EVERY = 10;

type SentDart = { source?: string; corrected?: boolean; uncertain?: boolean };

export class ReportSpace {
  private camera = -Infinity;
  private moved = -Infinity;
  private clear = 0;

  /** Should the picture of this report be sent (the text always is)? */
  wantsPicture(kind: string, data: unknown, now: number): boolean {
    const d = (data ?? {}) as { why?: string; darts?: SentDart[]; oldTip?: unknown };
    if (kind === "camera") {
      if (d.why === "regelmäßig") return this.every("camera", CAMERA_EVERY_MS, now);
      if (d.why === "neu ausgerichtet") return this.every("moved", MOVED_EVERY_MS, now);
      this.camera = now; // the start: always
      return true;
    }
    if (kind === "visit") {
      const darts = d.darts ?? [];
      const unclear = darts.length !== 3 || darts.some((x) => x.corrected || x.uncertain || (x.source !== undefined && x.source !== "auto"));
      return unclear || this.clear++ % CLEAR_VISIT_EVERY === 0;
    }
    // a corrected dart is sent as a dart anyway; one the camera missed is only in the whole picture
    if (kind === "correction") return !d.oldTip;
    return true;
  }

  private every(which: "camera" | "moved", ms: number, now: number): boolean {
    if (now - this[which] < ms) return false;
    this[which] = now;
    return true;
  }
}

/** Which waiting report to give up when too many wait (no internet): darts stay longest. */
export function leastNeeded(kinds: string[]): number {
  const i = kinds.findIndex((k) => k !== "dart");
  return i < 0 ? 0 : i;
}
