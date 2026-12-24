/**
 * Solo 501 (double out) at the camera station: the station's visits are
 * folded into legs. A leg ends with its checkout; the next visit starts a new
 * leg. Corrections of a visit simply change the result of the fold.
 */
import { checkoutLabel, type CheckoutLevel } from "./checkout";
import { DEFAULT_SETTINGS, playMatch, type Dart, type Turn, type X01Settings } from "./x01";

export type PracticeLeg = { darts: number; scored: number; checkout: number };

export type PracticeState = {
  start: number;
  /** Legs already won, oldest first. */
  done: PracticeLeg[];
  remaining: number;
  /** Darts thrown in the current leg (incl. the open visit). */
  darts: number;
  /** Three-dart average of the current leg, null before the first dart. */
  average: number | null;
  /** Darts still to throw in the open visit. */
  dartsLeft: number;
  /** Suggested way out with the darts left, if the rest can be finished. */
  checkout: string | null;
  /** The open visit busted (score is reset to the start of the visit). */
  bust: boolean;
  /** The open visit has just won the leg. */
  won: PracticeLeg | null;
};

const settings = (start: number): X01Settings => ({ ...DEFAULT_SETTINGS, start, out: "double", doubleIn: false, legsToWin: 1, setsToWin: 0 });

function legOf(turns: Turn[], start: number) {
  const m = playMatch(settings(start), 1, turns);
  const leg = m.legs[0];
  const darts = leg.turns.reduce((s, t) => s + t.dartsThrown, 0);
  const scored = leg.turns.reduce((s, t) => s + t.scored, 0);
  const last = leg.turns[leg.turns.length - 1];
  return { m, darts, scored, last };
}

/**
 * @param visits finished visits in order (missing darts count 0)
 * @param open darts of the visit that is still being thrown
 * @param level chart the suggested way out is taken from
 */
export function practice501(visits: Dart[][], open: Dart[], start = 501, level: CheckoutLevel = "pro"): PracticeState {
  const done: PracticeLeg[] = [];
  let turns: Turn[] = [];
  for (const v of visits) {
    turns.push({ kind: "darts", darts: v.slice(0, 3) });
    const { m, darts, scored, last } = legOf(turns, start);
    if (m.winner !== null) {
      done.push({ darts, scored, checkout: last.remainingBefore });
      turns = [];
    }
  }
  const withOpen = open.length ? [...turns, { kind: "darts", darts: open.slice(0, 3) } as Turn] : turns;
  const { m, darts, scored, last } = legOf(withOpen, start);
  const openTurn = open.length ? last : null;
  const won = m.winner !== null && openTurn ? { darts, scored, checkout: openTurn.remainingBefore } : null;
  const bust = !!openTurn?.bust;
  const remaining = won ? 0 : bust ? openTurn!.remainingBefore : m.remaining[0];
  const dartsLeft = won || bust ? 0 : 3 - Math.min(open.length, 3);
  return {
    start,
    done,
    remaining,
    darts,
    average: darts ? (scored / darts) * 3 : null,
    dartsLeft,
    checkout: dartsLeft > 0 && remaining <= 170 ? checkoutLabel(remaining, dartsLeft, "double", level) : null,
    bust,
    won,
  };
}
