"use client";

import { useMemo } from "react";
import { useColl } from "@/data/hooks";
import type { Game, Season, Tournament } from "@/data/types";
import { seasonTable } from "@/tournament/season";
import type { Result } from "@/tournament/tournament";

/** The table only changes with results, not with every dart: keep the last one. */
let last: { sig: string; ranks: Map<string, number> } | null = null;

function ranksOf(seasons: Season[] | undefined, tournaments: Tournament[] | undefined, games: Game[] | undefined): Map<string, number> {
  const season = (seasons ?? []).filter((s) => !s.closed).sort((a, b) => b.createdAt - a.createdAt)[0];
  const ranks = new Map<string, number>();
  if (!season || !tournaments || !games) return ranks;
  const counted = tournaments.filter((t) => t.seasonId === season.id && !t.playoff && !t.excluded);
  const results = new Map<string, Record<string, Result>>(counted.map((t) => [t.id, {}]));
  let sig = JSON.stringify([season.id, season.points, counted.map((t) => t.id)]);
  for (const g of games) {
    const r = g.tournamentId && g.slotId && g.result ? results.get(g.tournamentId) : undefined;
    if (!r) continue;
    r[g.slotId!] = g.result!;
    sig += `|${g.id}:${g.result!.winner}:${g.result!.legsA}:${g.result!.legsB}`;
  }
  if (last?.sig === sig) return last.ranks;
  const evenings = counted.map((t) => ({ structure: t.structure, results: results.get(t.id)! }));
  seasonTable(evenings, [], season.points).forEach((r, i) => {
    if (r.points > 0 || r.legsFor > 0) ranks.set(r.player, i + 1);
  });
  last = { sig, ranks };
  return ranks;
}

/** Place of every player in the current (open) season table, for "Jonas (3)". */
export function useRanks(): Map<string, number> {
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const games = useColl("games");
  return useMemo(() => ranksOf(seasons, tournaments, games), [seasons, tournaments, games]);
}
