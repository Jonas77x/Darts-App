/**
 * Elo rating over all tournament matches (free 1v1 games and bots don't count).
 * Everyone starts at 1000. A win against a stronger player gives more points
 * than a win against a weaker one; the first matches move the rating faster.
 */
import type { Game } from "@/data/types";
import { isBot } from "./bots";

export const START_ELO = 1000;

export type Elo = { rating: number; matches: number; wins: number; /** Change from the last match. */ last: number };

function k(matches: number): number {
  return matches < 10 ? 40 : 24;
}

/** Does this game change the Elo rating? */
export function rated(g: Game): boolean {
  return !!g.tournamentId && !!g.result && !g.result.walkover && g.players.length === 2 && !g.players.some(isBot);
}

export function eloRatings(games: Game[]): Map<string, Elo> {
  const out = new Map<string, Elo>();
  const get = (p: string) => out.get(p) ?? { rating: START_ELO, matches: 0, wins: 0, last: 0 };
  const list = games.filter(rated).sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0) || a.id.localeCompare(b.id));
  for (const g of list) {
    const [a, b] = g.players;
    const ea = get(a);
    const eb = get(b);
    const expA = 1 / (1 + 10 ** ((eb.rating - ea.rating) / 400));
    const sa = g.result!.winner === a ? 1 : 0;
    const da = k(ea.matches) * (sa - expA);
    const db = k(eb.matches) * (1 - sa - (1 - expA));
    out.set(a, { rating: ea.rating + da, matches: ea.matches + 1, wins: ea.wins + sa, last: da });
    out.set(b, { rating: eb.rating + db, matches: eb.matches + 1, wins: eb.wins + (1 - sa), last: db });
  }
  return out;
}
