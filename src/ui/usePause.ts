"use client";

import { useEffect, useState } from "react";
import type { Dart } from "@/game/x01";

/** How long a finished turn stays on the screen, so its last dart can still be read. */
const PAUSE_MS = 1200;

/**
 * True for a moment after a turn was finished (or its darts were changed),
 * on every phone that shows the game. Only for looking: the turn is saved
 * already, and the next dart may come at any time (`going`: it is there).
 */
export function usePause(gameId: string, last: { index: number; darts: Dart[] } | null, going: boolean): boolean {
  const index = last?.index ?? -1;
  const key = `${gameId}/${index}/${last?.darts.map((d) => d.label).join(" ") ?? ""}`;
  const [seen, setSeen] = useState({ gameId, index, key });
  const fresh = key !== seen.key && gameId === seen.gameId && index >= seen.index;
  // A turn taken back or another game: nothing to wait for.
  if (key !== seen.key && !fresh) setSeen({ gameId, index, key });
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setSeen({ gameId, index, key }), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [fresh, gameId, index, key]);
  return fresh && !going;
}
