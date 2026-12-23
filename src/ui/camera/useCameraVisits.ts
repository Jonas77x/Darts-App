"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { waitsForPull } from "@/vision/tracker";
import type { Game } from "@/data/types";
import type { Dart, Turn } from "@/game/x01";
import { dartCounts, syncVisits, type SeenVisit, type VisitLink } from "@/game/visits";
import { isBot } from "@/logic/bots";
import { detector, useDetector, type DetectorState, type VisitView } from "@/lib/detector";

/**
 * Which visits belong to which turns. Kept outside the screen: leaving a match
 * and coming back in the middle of a visit must not lose its darts.
 */
const book = { gameId: "", from: 0, links: new Map<number, VisitLink>() };

/** Start (or go on) counting for a game: visits from before are not its business. */
function openBook(gameId: string, s: DetectorState) {
  const cur = s.current;
  if (cur && book.gameId === gameId && book.links.has(cur.id)) {
    book.from = cur.id;
    return;
  }
  const before = s.done.at(-1)?.id ?? 0;
  book.gameId = gameId;
  book.links = new Map();
  book.from = cur && cur.darts.length === 0 ? cur.id : Math.max(before, cur?.id ?? 0) + 1;
}

/** Somebody types over a dart in the game: if the camera had counted it, the station has to know. */
export function reportTyped(gameId: string, turn: number, dart: number, to: Dart) {
  for (const [visitId, link] of book.links) {
    if (link.gameId !== gameId || link.turn !== turn) continue;
    const place = dart - link.typed.length;
    if (place >= 0 && link.wrote[dart]) detector().typedOver(visitId, place, link.wrote[dart].label, to);
  }
}

/** Turns from this one on are taken back: what the camera saw for them is over, also darts that still stick in the board. */
export function forgetTurns(gameId: string, turn: number) {
  if (book.gameId !== gameId) return;
  const { current, done } = detector().snapshot();
  book.links = new Map([...book.links].filter(([, link]) => link.turn < turn));
  book.from = Math.max(book.from, (current?.darts.length ? current.id : (done.at(-1)?.id ?? 0)) + 1);
}

const toSeen = (v: VisitView): SeenVisit => ({
  id: v.id,
  done: v.done,
  darts: v.darts.map((d) => ({ score: d.score, missing: d.source === "missing", unsure: !v.done && waitsForPull(d) })),
});

export type CameraCount = {
  state: DetectorState;
  /** The visit at the board right now, once it has darts and belongs to a turn of the game (it may have to wait, e.g. for the bot). */
  visit: VisitView | null;
  /** That turn's place in the game. */
  turn: number | null;
  /** Darts of that turn that were typed in before the camera took over. */
  typed: Dart[];
  /** Id of the visit at the board, also before its first dart: to add a dart by hand. */
  visitId: number | null;
  /** Darts in the board that do not count: from before the game, or their turn was struck off. */
  leftovers: boolean;
  /** This visit would win the leg, but the point of a dart is hidden: it is decided once the darts are pulled. */
  held: boolean;
};

/**
 * While `on`, the camera counts this game: `onTurns` gets the game's turns
 * whenever what it saw changes them. `hidden` says that the last visit has a dart
 * whose point the station cannot see yet, so its score is not to be announced;
 * once it is seen, `onTurns` is called again, even if the turns stay the same.
 */
export function useCameraVisits(game: Game, on: boolean, onTurns: (turns: Turn[], hidden: boolean) => void): CameraCount {
  const state = useDetector(on);
  const [synced, setSynced] = useState<{ links: Map<number, VisitLink>; held: number | null; from: number }>({ links: new Map(), held: null, from: Infinity });
  // The game as this phone last wrote it: a new visit may arrive before the store hands the change back.
  const turns = useRef(game.turns);
  const wasHidden = useRef(false);
  const write = useEffectEvent(onTurns);

  useEffect(() => {
    turns.current = game.turns;
  }, [game.turns]);

  useEffect(() => {
    if (!on) return;
    openBook(game.id, detector().snapshot());
    void detector().start(true);
    return () => detector().stopSoon();
  }, [on, game.id]);

  const { done, current } = state;
  const sync = useEffectEvent(() => {
    const visits = [...done, ...(current ? [current] : [])].filter((v) => v.id >= book.from).map(toSeen);
    const r = syncVisits({ ...game, turns: turns.current }, visits, book.links, isBot);
    const changed = r.turns !== turns.current;
    book.links = r.links;
    setSynced({ links: r.links, held: r.held, from: book.from });
    const link = current ? r.links.get(current.id) : undefined;
    const hidden = !!current && !!link && current.darts.some((d, i) => waitsForPull(d) && dartCounts(link, toSeen(current), i));
    const seenNow = wasHidden.current && !hidden;
    wasHidden.current = hidden;
    if (!changed && !seenNow) return;
    turns.current = r.turns;
    write(r.turns, hidden);
  });
  useEffect(() => {
    if (on) sync();
  }, [on, done, current, game.turns, game.id]);

  return useMemo(() => {
    const mine = on && current && current.id >= synced.from ? current : null;
    const link = mine ? synced.links.get(mine.id) : undefined;
    const visit = mine && link && mine.darts.length > 0 ? mine : null;
    return { state, visit, turn: visit ? link!.turn : null, typed: visit ? link!.typed : [], visitId: mine?.id ?? null, leftovers: on && !!current && !mine && current.darts.length > 0, held: synced.held !== null };
  }, [on, state, current, synced]);
}
