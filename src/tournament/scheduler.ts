/**
 * Hands out matches to free boards ("Scheiben"): the next playable match goes
 * to the first free board, as long as neither player is busy on another board.
 */
import type { ResolvedMatch, Stage } from "./tournament";

/** matchId -> board number (1-based) for matches that are on a board and not finished. */
export type Assignments = Record<string, number>;

const STAGE_ORDER: Record<Stage, number> = { group: 0, playin: 1, ko: 2, third: 2 };

/** The match for 3rd place comes just before the final (same round, order below 0). */
function priority(m: ResolvedMatch): number[] {
  return [STAGE_ORDER[m.stage], m.round, m.order];
}

function cmp(a: number[], b: number[]): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

/** Drop assignments of matches that are finished. */
export function activeAssignments(matches: ResolvedMatch[], assigned: Assignments): Assignments {
  const done = new Set(matches.filter((m) => m.result).map((m) => m.id));
  return Object.fromEntries(Object.entries(assigned).filter(([id]) => !done.has(id)));
}

/** Matches waiting for a board, in the order they will be called. */
export function queue(matches: ResolvedMatch[], assigned: Assignments): ResolvedMatch[] {
  return matches.filter((m) => m.ready && assigned[m.id] === undefined).sort((a, b) => cmp(priority(a), priority(b)));
}

/** Fill free boards. Returns the new assignments (old ones kept). */
export function fillBoards(matches: ResolvedMatch[], assigned: Assignments, boards: number): Assignments {
  const out = activeAssignments(matches, assigned);
  const byId = new Map(matches.map((m) => [m.id, m]));
  const busyBoards = new Set(Object.values(out));
  const busyPlayers = new Set<string>();
  for (const id of Object.keys(out)) {
    const m = byId.get(id);
    if (m?.playerA) busyPlayers.add(m.playerA);
    if (m?.playerB) busyPlayers.add(m.playerB);
  }
  for (const m of queue(matches, out)) {
    const free = Array.from({ length: boards }, (_, i) => i + 1).find((b) => !busyBoards.has(b));
    if (free === undefined) break;
    if (busyPlayers.has(m.playerA!) || busyPlayers.has(m.playerB!)) continue;
    out[m.id] = free;
    busyBoards.add(free);
    busyPlayers.add(m.playerA!);
    busyPlayers.add(m.playerB!);
  }
  return out;
}
