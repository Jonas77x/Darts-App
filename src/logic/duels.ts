/** Head to head: every finished game between exactly two players. */
import type { Game } from "@/data/types";
import { addStats, emptyStats, matchStats, type PlayerStats } from "@/game/stats";
import { playMatch } from "@/game/x01";
import { isX01 } from "./evening";

export type DuelGame = { id: string; at: number; winner: 0 | 1; score: [number, number]; sets: boolean; tournamentId: string | null };

export type Duel = {
  /** Matches won by a / b. */
  wins: [number, number];
  legs: [number, number];
  stats: [PlayerStats, PlayerStats];
  /** Newest first. */
  games: DuelGame[];
  /** Current winning run: who and how many in a row (null when no games). */
  streak: { who: 0 | 1; n: number } | null;
};

export function headToHead(games: Game[], a: string, b: string): Duel {
  const d: Duel = { wins: [0, 0], legs: [0, 0], stats: [emptyStats(), emptyStats()], games: [], streak: null };
  for (const g of games) {
    if (!g.result || g.players.length !== 2 || !g.players.includes(a) || !g.players.includes(b) || a === b) continue;
    const ia = g.players.indexOf(a);
    const ib = 1 - ia;
    const winner: 0 | 1 = g.result.winner === a ? 0 : 1;
    d.wins[winner]++;
    let sets = false;
    let score: number[] = [g.result.legsA, g.result.legsB];
    let legs = score;
    if (isX01(g)) {
      const m = playMatch(g.settings, 2, g.turns, g.starter);
      const st = matchStats(m);
      d.stats = [addStats(d.stats[0], st[ia]), addStats(d.stats[1], st[ib])];
      sets = g.settings.setsToWin > 0;
      score = sets ? m.sets : m.legsTotal;
      legs = m.legsTotal;
    }
    d.legs = [d.legs[0] + legs[ia], d.legs[1] + legs[ib]];
    d.games.push({ id: g.id, at: g.finishedAt ?? g.createdAt, winner, score: [score[ia], score[ib]], sets, tournamentId: g.tournamentId });
  }
  d.games.sort((x, y) => y.at - x.at);
  if (d.games.length) {
    const who = d.games[0].winner;
    let n = 0;
    while (n < d.games.length && d.games[n].winner === who) n++;
    d.streak = { who, n };
  }
  return d;
}
