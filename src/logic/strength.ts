/**
 * How strong is each player? Used to deal out balanced groups once the group
 * has played enough: the 3-dart average over finished X01 matches.
 */
import { statsOf } from "@/game/replay";
import type { Game } from "@/data/types";
import { isBot } from "./bots";
import { isX01 } from "./evening";

export type Strength = { average: number; matches: number };

/** Matches a player needs before their average counts for the draw. */
export const MIN_MATCHES = 3;

export function strengths(games: Game[]): Map<string, Strength> {
  const sum = new Map<string, { points: number; darts: number; matches: number }>();
  for (const g of games) {
    if (!g.result || !isX01(g) || g.players.length < 2) continue;
    statsOf(g).forEach((s, i) => {
      const p = g.players[i];
      if (isBot(p) || s.darts === 0) return;
      const t = sum.get(p) ?? { points: 0, darts: 0, matches: 0 };
      t.points += s.points;
      t.darts += s.darts;
      t.matches += 1;
      sum.set(p, t);
    });
  }
  const out = new Map<string, Strength>();
  for (const [p, t] of sum) out.set(p, { average: (t.points / t.darts) * 3, matches: t.matches });
  return out;
}

/** Enough data to deal balanced groups: at least half the players have played a few matches. */
export function canBalance(players: string[], s: Map<string, Strength>): boolean {
  const known = players.filter((p) => (s.get(p)?.matches ?? 0) >= MIN_MATCHES).length;
  return players.length >= 4 && known * 2 >= players.length;
}

/**
 * Players from strongest to weakest. Players without enough matches count as
 * average of the field. Equal players are shuffled so the draw still varies.
 */
export function byStrength(players: string[], s: Map<string, Strength>, rand: () => number = Math.random): string[] {
  const known = players.map((p) => s.get(p)).filter((x): x is Strength => !!x && x.matches >= MIN_MATCHES);
  const mid = known.length ? known.reduce((a, x) => a + x.average, 0) / known.length : 0;
  const rated = players.map((p) => {
    const x = s.get(p);
    return { p, r: x && x.matches >= MIN_MATCHES ? x.average : mid, tie: rand() };
  });
  return rated.sort((a, b) => b.r - a.r || a.tie - b.tie).map((x) => x.p);
}
