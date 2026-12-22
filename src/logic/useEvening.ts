"use client";

import { useEffect, useMemo } from "react";
import { useApp } from "@/data/AppProvider";
import { byId, useColl, useCollState } from "@/data/hooks";
import type { Game, Player, Tournament } from "@/data/types";
import { eveningView, type EveningView } from "./evening";
import { PlayerMap } from "./bots";
import { deviceId } from "@/lib/device";

export function usePlayers(): Map<string, Player> {
  const players = useColl("players");
  return useMemo(() => new PlayerMap(byId(players)), [players]);
}

/** Tournament + its games, kept live. Marks the tournament finished once all matches are played. */
export function useEvening(t: Tournament | null | undefined): { games: Game[] | undefined; view: EveningView | null; settled: boolean } {
  const { store } = useApp();
  const state = useCollState("games", t ? { parent: t.id } : null);
  const games = state?.docs;
  const settled = !!state?.settled;
  const view = useMemo(() => (t && games ? eveningView(t, games) : null), [t, games]);
  useEffect(() => {
    if (t && settled && view?.placements && t.status === "running") void store.put("tournaments", { ...t, status: "finished" });
  }, [t, view, settled, store]);
  return { games, view, settled };
}

/** Saves a game; tells the host when a tournament match has just ended (push, online only). */
export function useSaveGame() {
  const { store, sb, online } = useApp();
  return async (game: Game, before: Game | null, notify?: { title: string; body: string }) => {
    // Online, the first phone that enters something counts the game; the others watch.
    const g = online && !game.scorer ? { ...game, scorer: deviceId() } : game;
    await store.put("games", g);
    // The last dart of the final was taken back: the evening goes on.
    if (g.tournamentId && before?.result && !g.result) {
      const t = await store.get("tournaments", g.tournamentId).catch(() => null);
      if (t?.status === "finished") await store.put("tournaments", { ...t, status: "running" });
    }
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
