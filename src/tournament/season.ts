/**
 * Season table: every evening is one tournament, its placements give
 * 5 / 3 / 2 / 0 points. Ties are broken by leg difference, then legs won.
 * At the end the best four play the play-offs (1 v 4, 2 v 3, final).
 */
import { buildStructure, placements, resolve, seasonPoints, type PointsRule, type Result, type Structure } from "./tournament";

export type EveningResult = { structure: Structure; results: Record<string, Result> };

export type SeasonRow = { player: string; evenings: number; points: number; wins: number; legsFor: number; legsAgainst: number };

/** Does this tournament belong to the season? Friendly evenings and cancelled ones don't. */
export function inSeason(t: { seasonId: string | null; excluded?: boolean; status: string }, seasonId: string): boolean {
  return t.seasonId === seasonId && !t.excluded && t.status !== "cancelled";
}

export function seasonTable(evenings: EveningResult[], players: string[] = [], rule?: PointsRule): SeasonRow[] {
  const rows = new Map<string, SeasonRow>();
  const row = (p: string) => {
    if (!rows.has(p)) rows.set(p, { player: p, evenings: 0, points: 0, wins: 0, legsFor: 0, legsAgainst: 0 });
    return rows.get(p)!;
  };
  players.forEach(row);
  for (const ev of evenings) {
    const place = placements(ev.structure, ev.results);
    for (const p of ev.structure.players) row(p).evenings++;
    if (place) {
      for (const [p, pl] of place) {
        row(p).points += seasonPoints(pl, rule);
        if (pl === 1) row(p).wins++;
      }
    }
    for (const m of resolve(ev.structure, ev.results)) {
      const r = m.result;
      if (!r || r.walkover) continue;
      const pa = m.playerA;
      const pb = m.playerB;
      if (pa) {
        row(pa).legsFor += r.legsA;
        row(pa).legsAgainst += r.legsB;
      }
      if (pb) {
        row(pb).legsFor += r.legsB;
        row(pb).legsAgainst += r.legsA;
      }
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.points - a.points || b.legsFor - b.legsAgainst - (a.legsFor - a.legsAgainst) || b.legsFor - a.legsFor || a.player.localeCompare(b.player),
  );
}

/** Play-off bracket for the best of the table (default four): 1 v 4 and 2 v 3, then the final. */
export function playoffStructure(table: SeasonRow[], size = 4): Structure {
  const top = table.slice(0, size).map((r) => r.player);
  if (top.length < size) throw new Error(`Für die Play-offs braucht es ${size} Spieler`);
  return buildStructure({ format: "ko", players: top });
}
