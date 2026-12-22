"use client";

import { useMemo } from "react";
import type { Game, Player, Tournament } from "@/data/types";
import { eloRatings } from "@/logic/elo";
import { Badge, Card } from "./bits";

/** All-time Elo rating from tournament matches. */
export function EloTable({ games, tournaments, players }: { games: Game[]; tournaments: Tournament[]; players: Map<string, Player> }) {
  const rows = useMemo(() => {
    // Matches of a cancelled tournament don't count.
    const off = new Set(tournaments.filter((t) => t.status === "cancelled").map((t) => t.id));
    return [...eloRatings(games.filter((g) => !g.tournamentId || !off.has(g.tournamentId)))].sort((a, b) => b[1].rating - a[1].rating);
  }, [games, tournaments]);
  if (rows.length === 0) return <Card className="p-5 text-mut">Noch keine Turnier-Matches. Die Elo-Wertung startet mit dem ersten Turnier.</Card>;
  return (
    <div className="contents wide:grid wide:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] wide:items-start wide:gap-4">
      <Card className="overflow-hidden">
        <table className="num w-full text-[15px]">
          <thead>
            <tr className="text-[12px] text-mut">
              <th className="py-2 pl-4 text-left font-semibold">#</th>
              <th className="py-2 text-left font-semibold">Spieler</th>
              <th className="py-2 text-right font-semibold">Matches</th>
              <th className="py-2 text-right font-semibold">Siege</th>
              <th className="py-2 pr-4 text-right font-semibold">Elo</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, e], i) => (
              <tr key={id} className="border-t border-line">
                <td className={`py-2.5 pl-4 font-bold ${i < 3 ? "text-link" : "text-mut"}`}>{i + 1}</td>
                <td className="py-2.5">
                  <span className="flex items-center gap-2 font-semibold">
                    <Badge player={players.get(id)} size={24} />
                    {players.get(id)?.name ?? "?"}
                  </span>
                </td>
                <td className="py-2.5 text-right text-mut">{e.matches}</td>
                <td className="py-2.5 text-right text-mut">{e.wins}</td>
                <td className="py-2.5 pr-4 text-right">
                  <span className="font-bold">{Math.round(e.rating)}</span>
                  <span className={`block text-[11px] font-semibold ${e.last >= 0 ? "text-[#1a9e5a]" : "text-live"}`}>
                    {e.last >= 0 ? "▲" : "▼"} {Math.abs(Math.round(e.last))}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="px-1 text-[13px] text-mut wide:rounded-[10px] wide:bg-card wide:p-4 wide:text-[14px] wide:leading-relaxed">
        Alle Turnier-Matches über alle Saisons. Jeder startet bei 1000. Ein Sieg gegen einen Stärkeren bringt mehr Punkte als gegen einen Schwächeren. 1v1-Spiele zählen nicht.
      </p>
    </div>
  );
}
