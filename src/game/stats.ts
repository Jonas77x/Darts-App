/** Player statistics from folded matches: average, first 9, 180s, checkout rate, highest finish. */
import type { MatchState, TurnResult } from "./x01";

export type PlayerStats = {
  darts: number;
  points: number;
  /** Darts and points of the first three turns of each leg. */
  first9Darts: number;
  first9Points: number;
  t180: number;
  t140: number;
  t100: number;
  checkoutAttempts: number;
  checkouts: number;
  highestFinish: number;
  /** Fewest darts in a won leg (0 = none won). */
  bestLeg: number;
  legsWon: number;
  legsPlayed: number;
  busts: number;
};

export function emptyStats(): PlayerStats {
  return { darts: 0, points: 0, first9Darts: 0, first9Points: 0, t180: 0, t140: 0, t100: 0, checkoutAttempts: 0, checkouts: 0, highestFinish: 0, bestLeg: 0, legsWon: 0, legsPlayed: 0, busts: 0 };
}

export function addStats(a: PlayerStats, b: PlayerStats): PlayerStats {
  return {
    darts: a.darts + b.darts,
    points: a.points + b.points,
    first9Darts: a.first9Darts + b.first9Darts,
    first9Points: a.first9Points + b.first9Points,
    t180: a.t180 + b.t180,
    t140: a.t140 + b.t140,
    t100: a.t100 + b.t100,
    checkoutAttempts: a.checkoutAttempts + b.checkoutAttempts,
    checkouts: a.checkouts + b.checkouts,
    highestFinish: Math.max(a.highestFinish, b.highestFinish),
    bestLeg: a.bestLeg === 0 ? b.bestLeg : b.bestLeg === 0 ? a.bestLeg : Math.min(a.bestLeg, b.bestLeg),
    legsWon: a.legsWon + b.legsWon,
    legsPlayed: a.legsPlayed + b.legsPlayed,
    busts: a.busts + b.busts,
  };
}

function countTurn(s: PlayerStats, t: TurnResult, nthTurnOfPlayer: number) {
  if (t.open) return; // only finished turns count
  s.darts += t.dartsThrown;
  s.points += t.scored;
  if (nthTurnOfPlayer < 3) {
    s.first9Darts += t.dartsThrown;
    s.first9Points += t.scored;
  }
  if (t.scored === 180) s.t180++;
  else if (t.scored >= 140) s.t140++;
  else if (t.scored >= 100) s.t100++;
  s.checkoutAttempts += t.checkoutAttempts;
  if (t.bust) s.busts++;
  if (t.checkout) {
    s.checkouts++;
    s.highestFinish = Math.max(s.highestFinish, t.remainingBefore);
  }
}

/** Statistics per player (by index in the match) for one folded match. */
export function matchStats(m: MatchState): PlayerStats[] {
  const out = Array.from({ length: m.players }, emptyStats);
  for (const leg of m.legs) {
    if (leg.turns.length === 0) continue;
    const perPlayer = new Array(m.players).fill(0);
    const dartsInLeg = new Array(m.players).fill(0);
    for (const t of leg.turns) {
      countTurn(out[t.player], t, perPlayer[t.player]);
      perPlayer[t.player]++;
      if (!t.open) dartsInLeg[t.player] += t.dartsThrown;
    }
    if (leg.winner !== null) {
      for (let p = 0; p < m.players; p++) out[p].legsPlayed++;
      const w = out[leg.winner];
      w.legsWon++;
      const d = dartsInLeg[leg.winner];
      w.bestLeg = w.bestLeg === 0 ? d : Math.min(w.bestLeg, d);
    }
  }
  return out;
}

export function average(s: PlayerStats): number {
  return s.darts > 0 ? (s.points / s.darts) * 3 : 0;
}

export function first9(s: PlayerStats): number {
  return s.first9Darts > 0 ? (s.first9Points / s.first9Darts) * 3 : 0;
}

export function checkoutRate(s: PlayerStats): number {
  return s.checkoutAttempts > 0 ? s.checkouts / s.checkoutAttempts : 0;
}

export function fmtAvg(x: number): string {
  return x.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

export function fmtPct(x: number): string {
  return `${Math.round(x * 100)} %`;
}
