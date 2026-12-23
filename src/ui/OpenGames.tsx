"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Game } from "@/data/types";
import { MODE_LABEL } from "@/game/modes";
import { deviceId } from "@/lib/device";
import { describeGame } from "@/logic/evening";
import { countedHere, openGames } from "@/logic/openGames";
import { usePlayers } from "@/logic/useEvening";

/** "Weiterspielen": 1v1 games and drills that were left in the middle. */
export function OpenGames({ drills = false, className = "" }: { /** Only games of one player (training page). */ drills?: boolean; className?: string }) {
  const { store, meId, online } = useApp();
  const games = useColl("games");
  const players = usePlayers();
  const open = useMemo(() => openGames(games ?? [], { device: deviceId(), meId, online }).filter((g) => !drills || g.players.length === 1).slice(0, 3), [games, meId, online, drills]);
  if (open.length === 0) return null;
  const title = (g: Game) =>
    g.players.length === 1 ? (g.modeOpts?.atcDoubles ? "Doppel-Runde" : MODE_LABEL[g.mode ?? "x01"]) : g.players.map((p) => players.get(p)?.name ?? "?").join(" v ");
  return (
    <section className={`up overflow-hidden rounded-[10px] bg-card ${className}`}>
      <div className="px-4 pb-2 pt-3 text-[12px] font-bold uppercase tracking-[.08em] text-mut">Nicht zu Ende gespielt</div>
      {open.map((g) => {
        const here = !online || countedHere(g, deviceId());
        return (
          <div key={g.id} className="flex min-h-[60px] items-center gap-2 border-t border-line pl-4 pr-2">
            <Link href={`/spiel/?id=${encodeURIComponent(g.id)}`} className="flex min-w-0 flex-1 items-center gap-3 py-2">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[16px] font-extrabold">{title(g)}</span>
                <span className="block truncate text-[13px] text-mut">
                  {when(g.startedAt ?? g.createdAt)} · {g.players.length === 1 ? "Training" : describeGame(g)}
                </span>
              </span>
              <span className="shrink-0 rounded-md bg-acc px-3 py-2 text-[14px] font-bold text-acc-ink">{here ? "Weiterspielen" : "Ansehen"}</span>
            </Link>
            {here && (
              <button type="button" onClick={() => void store.put("games", { ...g, abandoned: true }).catch(() => {})} aria-label={`${title(g)} beenden`} className="flex h-11 w-9 shrink-0 items-center justify-center text-mut">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M5 5l14 14M19 5L5 19" />
                </svg>
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}

function when(at: number): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `heute ${time}` : `${d.toLocaleDateString("de-DE", { weekday: "short" })} ${time}`;
}
