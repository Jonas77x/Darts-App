"use client";

import { useEffect, useMemo } from "react";
import { useApp } from "@/data/AppProvider";
import { byId, useColl } from "@/data/hooks";
import type { Game, Player, Tournament } from "@/data/types";
import { eveningView, type EveningView } from "./evening";
import { PlayerMap } from "./bots";
import { deviceId } from "@/lib/device";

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
  return async (game: Game, before: Game | null, notify?: { title: string; body: string }) => {
    // Online, the first phone that enters something counts the game; the others watch.
    const g = online && !game.scorer ? { ...game, scorer: deviceId() } : game;
    await store.put("games", g);
    if (online && sb && g.tournamentId && g.result && !before?.result && notify) {
      void sb.functions.invoke("notify", { body: { tournamentId: g.tournamentId, title: notify.title, body: notify.body, tag: g.id } }).catch(() => {});
    }
  };
}

/**
 * Online: another phone counts this game. Returns how to take over here
 * (e.g. when that phone ran out of battery), or null when this phone counts.
 */
export function useWatching(game: Game | null | undefined): (() => void) | null {
  const { store, online } = useApp();
  if (!online || !game || game.result || !game.scorer || game.scorer === deviceId()) return null;
  return () => void store.put("games", { ...game, scorer: deviceId(), updatedAt: Date.now() });
}
