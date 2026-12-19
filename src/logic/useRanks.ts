"use client";

import { useMemo } from "react";
import { useColl } from "@/data/hooks";
import { seasonTable } from "@/tournament/season";
import type { Result } from "@/tournament/tournament";

/** Place of every player in the current (open) season table, for "Jonas (3)". */
export function useRanks(): Map<string, number> {
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const games = useColl("games");
  return useMemo(() => {
    const season = (seasons ?? []).filter((s) => !s.closed).sort((a, b) => b.createdAt - a.createdAt)[0];
    const ranks = new Map<string, number>();
    if (!season || !tournaments || !games) return ranks;
    const evenings = tournaments
      .filter((t) => t.seasonId === season.id && !t.playoff && !t.excluded)
      .map((t) => {
        const results: Record<string, Result> = {};
        for (const g of games) if (g.tournamentId === t.id && g.slotId && g.result) results[g.slotId] = g.result;
        return { structure: t.structure, results };
      });
    seasonTable(evenings, [], season.points).forEach((r, i) => {
      if (r.points > 0 || r.legsFor > 0) ranks.set(r.player, i + 1);
    });
    return ranks;
  }, [seasons, tournaments, games]);
}
