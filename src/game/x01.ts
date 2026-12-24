/**
 * X01 game engine (301/501/...): legs, sets, double in, double/single/master out.
 *
 * The whole match is stored as a list of turns in the order they were thrown.
 * Everything else (whose turn it is, scores, busts, who won a leg) is derived
 * by folding over that list. That makes undo and corrections trivial: change
 * the list, fold again. A camera station or the keypad only ever appends darts
 * or edits an earlier dart.
 */
import { makeScore, MISS, type Multiplier, type Score } from "@/vision/board";

export type Dart = Score;

export type OutMode = "double" | "single" | "master";

export type X01Settings = {
  /** Start score, usually 301 or 501. */
  start: number;
  doubleIn: boolean;
  out: OutMode;
  /** Legs needed to win (a set, when sets are played). Best of 5 = 3. */
  legsToWin: number;
  /** Sets needed to win the match, 0 = no sets. */
  setsToWin: number;
};

export const DEFAULT_SETTINGS: X01Settings = { start: 501, doubleIn: false, out: "double", legsToWin: 3, setsToWin: 0 };

/** A turn as entered: single darts (camera, keypad) or just the total (quick entry). */
export type Turn =
  | { kind: "darts"; darts: Dart[] }
  | { kind: "total"; total: number; darts: number };

export type TurnResult = {
  player: number;
  /** Index of this turn in the match's turn list. */
  index: number;
  turn: Turn;
  remainingBefore: number;
  remainingAfter: number;
  /** Points that counted (0 on a bust). */
  scored: number;
  dartsThrown: number;
  bust: boolean;
  checkout: boolean;
  /** Turn still open: fewer than 3 darts, no bust, no checkout. */
  open: boolean;
  /** Darts thrown while a finish with one dart was possible (for the checkout rate). */
  checkoutAttempts: number;
  /** Darts that came after the leg was already over (after a correction). Not counted. */
  ignoredDarts: number;
};

export type LegResult = {
  set: number;
  /** Leg number inside the set (or the match when no sets), from 0. */
  leg: number;
  starter: number;
  turns: TurnResult[];
  winner: number | null;
};

export type MatchState = {
  settings: X01Settings;
  players: number;
  legs: LegResult[];
  /** Sets won per player (all zero when no sets). */
  sets: number[];
  /** Legs won per player in the current set (or the match without sets). */
  legsInSet: number[];
  /** Legs won per player over the whole match. */
  legsTotal: number[];
  remaining: number[];
  /** Player to throw next, or null when the match is over. */
  current: number | null;
  /** Darts already thrown in the current (open) turn. */
  currentDarts: Dart[];
  winner: number | null;
  /** Has each player hit the starting double yet in the current leg (always true without double in). */
  opened: boolean[];
};

function finishesWith(d: Dart, out: OutMode): boolean {
  if (out === "single") return d.multiplier > 0;
  if (out === "master") return d.multiplier === 2 || d.multiplier === 3;
  return d.multiplier === 2; // D1–D20 and Bull (25 x2)
}

/** Can the remaining score be finished with one dart? */
export function oneDartFinish(remaining: number, out: OutMode): boolean {
  if (remaining <= 0) return false;
  if (out === "double") return remaining === 50 || (remaining <= 40 && remaining % 2 === 0);
  if (out === "master") return remaining === 50 || (remaining <= 40 && remaining % 2 === 0) || (remaining <= 60 && remaining % 3 === 0);
  return remaining <= 20 || remaining === 25 || remaining === 50 || (remaining <= 40 && remaining % 2 === 0) || (remaining <= 60 && remaining % 3 === 0);
}

function minRemaining(out: OutMode): number {
  // With double/master out you cannot finish from 1.
  return out === "single" ? 0 : 1;
}

export function legStarter(players: number, matchStarter: number, set: number, leg: number, withSets: boolean): number {
  if (!withSets) return (matchStarter + leg) % players;
  return (matchStarter + set + leg) % players;
}

/** Fold a match from its turns. `starter` is the player who throws first in the match. */
export function playMatch(settings: X01Settings, players: number, turns: Turn[], starter = 0): MatchState {
  const withSets = settings.setsToWin > 0;
  const sets = new Array(players).fill(0);
  const legsTotal = new Array(players).fill(0);
  let legsInSet = new Array(players).fill(0);
  const legs: LegResult[] = [];
  let winner: number | null = null;

  let setNo = 0;
  let legNo = 0;
  let leg: LegResult = { set: 0, leg: 0, starter: legStarter(players, starter, 0, 0, withSets), turns: [], winner: null };
  let remaining = new Array(players).fill(settings.start);
  let opened = new Array(players).fill(!settings.doubleIn);
  legs.push(leg);

  const finishLeg = (w: number) => {
    leg.winner = w;
    legsInSet[w]++;
    legsTotal[w]++;
    if (legsInSet[w] >= settings.legsToWin) {
      if (withSets) {
        sets[w]++;
        if (sets[w] >= settings.setsToWin) winner = w;
        else {
          setNo++;
          legNo = 0;
          legsInSet = new Array(players).fill(0);
        }
      } else {
        winner = w;
      }
    } else {
      legNo++;
    }
    if (winner === null) {
      leg = { set: setNo, leg: legNo, starter: legStarter(players, starter, setNo, legNo, withSets), turns: [], winner: null };
      legs.push(leg);
      remaining = new Array(players).fill(settings.start);
      opened = new Array(players).fill(!settings.doubleIn);
    }
  };

  for (let i = 0; i < turns.length; i++) {
    if (winner !== null) break;
    const player = (leg.starter + leg.turns.length) % players;
    const turn = turns[i];
    const before = remaining[player];
    const r = scoreTurn(settings, turn, before, opened[player]);
    opened[player] = r.opened;
    const isLast = i === turns.length - 1;
    const result: TurnResult = {
      player,
      index: i,
      turn,
      remainingBefore: before,
      remainingAfter: r.bust ? before : before - r.scored,
      scored: r.bust ? 0 : r.scored,
      dartsThrown: r.dartsThrown,
      bust: r.bust,
      checkout: r.checkout,
      open: isLast && !r.bust && !r.checkout && turn.kind === "darts" && turn.darts.length < 3,
      checkoutAttempts: r.attempts,
      ignoredDarts: r.ignored,
    };
    leg.turns.push(result);
    remaining[player] = result.remainingAfter;
    if (r.checkout) finishLeg(player);
  }

  let current: number | null = null;
  let currentDarts: Dart[] = [];
  if (winner === null) {
    const last = leg.turns[leg.turns.length - 1];
    if (last && last.open && last.turn.kind === "darts") {
      current = last.player;
      currentDarts = last.turn.darts;
    } else {
      current = (leg.starter + leg.turns.length) % players;
    }
  }

  return { settings, players, legs, sets, legsInSet, legsTotal, remaining, current, currentDarts, winner, opened };
}

/** The match as this finished turn left it, before the next one: what stays on the screen for a moment. */
export function turnEnd(m: MatchState, t: TurnResult): MatchState {
  const leg = m.legs.find((l) => l.turns.includes(t));
  if (!leg) return m;
  return {
    ...m,
    // the next leg may have begun already
    remaining: m.remaining.map((_, p) => leg.turns.findLast((x) => x.player === p && x.index <= t.index)?.remainingAfter ?? m.settings.start),
    opened: leg.winner === null ? m.opened : m.opened.map(() => true),
    current: t.player,
    currentDarts: t.turn.kind === "darts" ? t.turn.darts.slice(0, t.dartsThrown) : [],
    winner: null,
  };
}

function scoreTurn(s: X01Settings, turn: Turn, before: number, openedIn: boolean) {
  const floor = minRemaining(s.out);
  if (turn.kind === "total") {
    const total = Math.max(0, Math.min(180, Math.round(turn.total)));
    const dartsThrown = Math.max(1, Math.min(3, turn.darts));
    const opened = openedIn || total > 0;
    const after = before - total;
    const bust = after < 0 || (after === 1 && floor === 1);
    return { scored: total, bust, checkout: !bust && after === 0, dartsThrown, attempts: !bust && after === 0 ? 1 : 0, ignored: 0, opened };
  }
  let opened = openedIn;
  let rem = before;
  let scored = 0;
  let attempts = 0;
  let n = 0;
  for (const d of turn.darts.slice(0, 3)) {
    n++;
    if (oneDartFinish(rem, s.out) && opened) attempts++;
    if (!opened) {
      if (d.multiplier === 2) opened = true;
      else continue;
    }
    const next = rem - d.points;
    if (next < 0 || (next === 1 && floor === 1) || (next === 0 && !finishesWith(d, s.out))) {
      return { scored: 0, bust: true, checkout: false, dartsThrown: n, attempts, ignored: turn.darts.length - n, opened: openedIn };
    }
    rem = next;
    scored += d.points;
    if (rem === 0) return { scored, bust: false, checkout: true, dartsThrown: n, attempts, ignored: turn.darts.length - n, opened };
  }
  return { scored, bust: false, checkout: false, dartsThrown: n, attempts, ignored: 0, opened };
}

/** Add one dart: continues the open turn or starts a new one. */
export function addDart(state: MatchState, turns: Turn[], dart: Dart): Turn[] {
  if (state.winner !== null) return turns;
  const last = turns[turns.length - 1];
  if (state.currentDarts.length > 0 && last && last.kind === "darts") {
    return [...turns.slice(0, -1), { kind: "darts", darts: [...last.darts, dart] }];
  }
  return [...turns, { kind: "darts", darts: [dart] }];
}

/** A whole turn by its total (older games were partly entered this way). */
export function addTotal(state: MatchState, turns: Turn[], total: number, darts = 3): Turn[] {
  if (state.winner !== null) return turns;
  // Darts already entered for this turn are replaced by the total.
  const base = state.currentDarts.length > 0 ? turns.slice(0, -1) : turns;
  return [...base, { kind: "total", total, darts }];
}

/** Remove the last dart (or the last total). */
export function undo(turns: Turn[]): Turn[] {
  const last = turns[turns.length - 1];
  if (!last) return turns;
  if (last.kind === "darts" && last.darts.length > 1) return [...turns.slice(0, -1), { kind: "darts", darts: last.darts.slice(0, -1) }];
  return turns.slice(0, -1);
}

/** A dart of an earlier turn (null for a turn typed in as a sum). */
export function dartAt(turns: Turn[], turnIndex: number, dartIndex: number): Dart | null {
  const t = turns[turnIndex];
  return t?.kind === "darts" ? (t.darts[dartIndex] ?? null) : null;
}

/** Replace one dart of an earlier turn (correction). */
export function correctDart(turns: Turn[], turnIndex: number, dartIndex: number, dart: Dart): Turn[] {
  const t = turns[turnIndex];
  if (!t || t.kind !== "darts") return turns;
  const darts = [...t.darts];
  darts[dartIndex] = dart;
  const out = [...turns];
  out[turnIndex] = { kind: "darts", darts };
  return out;
}

export function dart(segment: number, multiplier: Multiplier): Dart {
  return makeScore(segment, multiplier);
}

export { MISS };

/** Legs needed to win for a "best of N" leg count. */
export function bestOfToWin(bestOf: number): number {
  return Math.floor(bestOf / 2) + 1;
}

export function bestOfLegs(legsToWin: number): string {
  return legsToWin === 1 ? "1 Leg" : `Best of ${legsToWin * 2 - 1} Legs`;
}

export function describeSettings(s: X01Settings): string {
  const out = s.out === "double" ? "Double Out" : s.out === "master" ? "Master Out" : "Single Out";
  const legs = bestOfLegs(s.legsToWin);
  const sets = s.setsToWin > 0 ? `Best of ${s.setsToWin * 2 - 1} Sets, ` : "";
  return `${s.start} · ${sets}${legs} · ${s.doubleIn ? "Double In · " : ""}${out}`;
}
