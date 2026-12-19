/**
 * A computer opponent. It aims like a player (T20 for scoring, the checkout
 * route when it can finish, a single to leave a good double otherwise) and
 * misses like a human: every dart lands with a random spread around the
 * aimed field. The spread is chosen so the bot plays the asked average.
 */
import { fieldCentre, makeScore, scoreAt, type Score } from "@/vision/board";
import { suggestCheckout } from "./checkout";
import { addDart, playMatch, type MatchState, type OutMode, type Turn, type X01Settings } from "./x01";

/** Spread (standard deviation in mm) for a 3-dart average. Measured with simulateAverage. */
const SPREAD_TABLE: [number, number][] = [
  [20, 42],
  [30, 28.5],
  [40, 19.7],
  [50, 15.9],
  [60, 13],
  [70, 11],
  [80, 9.1],
  [90, 7.8],
  [100, 6.6],
  [110, 5.5],
  [120, 4.5],
];

export function spreadForAverage(avg: number): number {
  const t = SPREAD_TABLE;
  if (avg <= t[0][0]) return t[0][1];
  if (avg >= t[t.length - 1][0]) return t[t.length - 1][1];
  for (let i = 1; i < t.length; i++) {
    if (avg <= t[i][0]) {
      const [a0, s0] = t[i - 1];
      const [a1, s1] = t[i];
      return s0 + ((avg - a0) / (a1 - a0)) * (s1 - s0);
    }
  }
  return t[t.length - 1][1];
}

/** Standard normal random number (Box-Muller). */
function gauss(rand: () => number): number {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Where a dart aimed at `aim` lands. */
export function throwAt(aim: Score, spread: number, rand: () => number = Math.random): Score {
  const c = fieldCentre(aim);
  return scoreAt({ x: c.x + gauss(rand) * spread, y: c.y + gauss(rand) * spread });
}

const GOOD_LEAVES = [40, 32, 16, 36, 24, 20, 8, 12, 28, 4, 2];

/** What the bot aims at with `dartsLeft` darts left in the turn. */
export function botAim(remaining: number, dartsLeft: number, out: OutMode, opened: boolean): Score {
  if (!opened) return makeScore(20, 2);
  const route = remaining <= 170 ? suggestCheckout(remaining, dartsLeft, out) : null;
  if (route) return route[0];
  if (out !== "single" && remaining <= 60) {
    // No finish this turn: take a single that leaves a favourite double.
    for (const leave of GOOD_LEAVES) {
      const s = remaining - leave;
      if (s >= 1 && s <= 20) return makeScore(s, 1);
    }
    if (remaining > 40) return makeScore(remaining - 40 <= 20 ? remaining - 40 : 20, 1);
  }
  if (remaining < 100 && remaining > 60) {
    // Set up a two-dart finish rather than blasting T20 into an odd number.
    const t = makeScore(20, 3);
    return remaining - 60 >= 2 ? t : makeScore(19, 3);
  }
  return makeScore(20, 3);
}

/** The next dart of the bot whose turn it is in `state`. */
export function botDart(state: MatchState, spread: number, rand: () => number = Math.random): Score {
  const p = state.current ?? 0;
  const aim = botAim(state.remaining[p], 3 - state.currentDarts.length, state.settings.out, state.opened[p]);
  return throwAt(aim, spread, rand);
}

/** The 3-dart average a bot with this spread really plays over whole 501 legs (double out). */
export function simulateAverage(spread: number, legs = 200, rand: () => number = Math.random): number {
  const settings: X01Settings = { start: 501, doubleIn: false, out: "double", legsToWin: legs, setsToWin: 0 };
  let turns: Turn[] = [];
  let state = playMatch(settings, 1, turns);
  let guard = 0;
  while (state.winner === null && guard++ < legs * 400) {
    turns = addDart(state, turns, botDart(state, spread, rand));
    state = playMatch(settings, 1, turns);
  }
  let points = 0;
  let darts = 0;
  for (const leg of state.legs) for (const t of leg.turns) {
    points += t.scored;
    darts += t.dartsThrown;
  }
  return darts ? (points / darts) * 3 : 0;
}
