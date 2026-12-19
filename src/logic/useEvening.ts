"use client";

import { useEffect, useMemo } from "react";
import { useApp } from "@/data/AppProvider";
import { byId, useColl } from "@/data/hooks";
import type { Game, Player, Tournament } from "@/data/types";
import { eveningView, type EveningView } from "./evening";
import { PlayerMap } from "./bots";

export function usePlayers(): Map<string, Player> {
  const players = useColl("players");
  return useMemo(() => new PlayerMap(byId(players)), [players]);
}

/** Tournament + its games, kept live. Marks the tournament finished once all matches are played. */
export function useEvening(t: Tournament | null | undefined): { games: Game[] | undefined; view: EveningView | null } {
  const { store } = useApp();
  const games = useColl("games", t ? { parent: t.id } : null);
  const view = useMemo(() => (t && games ? eveningView(t, games) : null), [t, games]);
  useEffect(() => {
    if (t && view?.placements && t.status === "running") void store.put("tournaments", { ...t, status: "finished" });
  }, [t, view, store]);
  return { games, view };
}

/** Saves a game; tells the host when a tournament match has just ended (push, online only). */
export function useSaveGame() {
  const { store, sb, online } = useApp();
  return async (g: Game, before: Game | null, notify?: { title: string; body: string }) => {
    await store.put("games", g);
    if (online && sb && g.tournamentId && g.result && !before?.result && notify) {
      void sb.functions.invoke("notify", { body: { tournamentId: g.tournamentId, title: notify.title, body: notify.body, tag: g.id } }).catch(() => {});
    }
  };
}
