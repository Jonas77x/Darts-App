/**
 * Connects the camera with a game: turns the visits the camera station sees
 * into turns of the game, for every game mode.
 *
 * A visit is not final when its darts land. Hidden darts are filled in or
 * measured again while the darts are pulled, and the player may correct a dart
 * later. So a visit is never appended dart by dart: it is linked to one turn,
 * and that turn is written again whenever the visit changes. A dart somebody
 * corrected in the game itself stays as it is until the camera's own dart is
 * corrected.
 */
import { MISS } from "@/vision/board";
import { playMode } from "./modes";
import { playMatch, type Dart, type Turn, type X01Settings } from "./x01";
import type { GameMode, ModeOptions } from "./modes";

export type SeenDart = {
  score: Dart;
  /** Filled in because the station never saw it. */
  missing: boolean;
  /** Its point is hidden behind another dart: the station decides once that one is pulled. */
  unsure: boolean;
};

/** A visit as the station reports it, oldest first. */
export type SeenVisit = { id: number; darts: SeenDart[]; /** All darts pulled. */ done: boolean };

/** Which turn of which game a visit was written to. */
export type VisitLink = {
  gameId: string;
  turn: number;
  /** Darts of that turn that were typed in before the camera took over. */
  typed: Dart[];
  /** The turn as the camera last had it, to notice corrections made in the game. */
  wrote: Dart[];
  /** The visit as it was then. */
  seen: SeenVisit;
  /** It would win the leg, but the point of a dart is still hidden. */
  held: boolean;
};

type Playable = { id: string; settings: X01Settings; mode?: GameMode; modeOpts?: ModeOptions; players: string[]; turns: Turn[]; starter: number };

export type SyncResult = {
  turns: Turn[];
  links: Map<number, VisitLink>;
  /** A visit that would win the leg, but the point of a dart is hidden until the darts are pulled. */
  held: number | null;
};

type Position = { winner: number | null; current: number | null; open: boolean; legs: number };

function position(g: Playable, turns: Turn[]): Position {
  if (!g.mode || g.mode === "x01") {
    const m = playMatch(g.settings, g.players.length, turns, g.starter);
    return { winner: m.winner, current: m.current, open: m.currentDarts.length > 0, legs: m.legsTotal.reduce((a, b) => a + b, 0) };
  }
  const m = playMode(g.mode, g.modeOpts ?? {}, g.settings.legsToWin, g.players.length, turns, g.starter);
  return { winner: m.winner, current: m.current, open: m.currentDarts.length > 0, legs: m.legsTotal.reduce((a, b) => a + b, 0) };
}

/** Does the dart at this place among the darts of the visit count (or decide whether the leg is over)? */
export const dartCounts = (link: VisitLink, v: SeenVisit, i: number) => link.held || (!v.darts[i].missing && link.typed.length + v.darts.slice(0, i).filter((d) => !d.missing).length < link.wrote.length);

const same = (a: Dart[], b: Dart[]) => a.length === b.length && a.every((d, i) => d.label === b[i].label);
const dartsOf = (t: Turn | undefined): Dart[] | null => (t?.kind === "darts" ? t.darts : null);
const sameVisit = (a: SeenVisit, b: SeenVisit) =>
  a.done === b.done && a.darts.length === b.darts.length && a.darts.every((d, i) => d.score.label === b.darts[i].score.label && d.missing === b.darts[i].missing && d.unsure === b.darts[i].unsure);
const copy = (v: SeenVisit): SeenVisit => ({ ...v, darts: v.darts.map((d) => ({ ...d })) });
const put = (turns: Turn[], at: number, darts: Dart[]): Turn[] => [...turns.slice(0, at), ...(darts.length ? [{ kind: "darts" as const, darts }] : []), ...turns.slice(at + 1)];

/** The turn for a visit: what was typed, then what the camera saw; darts it never saw count 0 unless the turn was over before. */
function turnDarts(g: Playable, before: Turn[], typed: Dart[], v: SeenVisit): { darts: Dart[]; held: boolean } {
  const room = 3 - typed.length;
  let seen = v.darts.filter((d) => !d.missing).slice(0, room);
  let darts = [...typed, ...seen.map((d) => d.score)];
  const legs = position(g, before).legs;
  let at = position(g, put(before, before.length, darts));
  // darts thrown after the turn was over (bust, leg won) do not count
  for (let n = typed.length + 1; n < darts.length; n++) {
    const early = position(g, put(before, before.length, darts.slice(0, n)));
    if (early.open) continue;
    at = early;
    darts = darts.slice(0, n);
    seen = seen.slice(0, n - typed.length);
    break;
  }
  const wins = darts.length > 0 && (at.winner !== null || at.legs > legs);
  if (wins && seen.some((d) => d.unsure)) {
    // everything before the first hidden dart counts already
    const sure = seen.findIndex((d) => d.unsure);
    return { darts: [...typed, ...seen.slice(0, sure).map((d) => d.score)], held: true };
  }
  const over = darts.length > 0 && !at.open;
  if (v.done && !over) darts = [...darts, ...Array.from({ length: 3 - darts.length }, () => MISS)];
  return { darts, held: false };
}

/**
 * Bring the game's turns up to date with what the camera saw. `isBot` tells
 * which players throw by themselves: a visit waits until a person is on.
 */
export function syncVisits(g: Playable, visits: SeenVisit[], links: Map<number, VisitLink>, isBot: (playerId: string) => boolean): SyncResult {
  let turns = g.turns;
  const out = new Map(links);
  for (const v of visits) {
    const link = out.get(v.id);
    if (link) {
      if (link.gameId !== g.id || link.turn > turns.length) continue;
      if (sameVisit(v, link.seen)) {
        if (link.held) return { turns, links: out, held: v.id };
        continue;
      }
      const now = dartsOf(turns[link.turn]) ?? [];
      const next = turnDarts(g, turns.slice(0, link.turn), link.typed, v);
      const kept = now.length !== link.wrote.length ? next.darts : next.darts.map((d, k) => (k < now.length && now[k].label !== link.wrote[k].label && d.label === link.wrote[k].label ? now[k] : d));
      if (!same(kept, now)) turns = put(turns, link.turn, kept);
      out.set(v.id, { ...link, wrote: next.darts, seen: copy(v), held: next.held });
      // the next player's darts wait until it is clear whether the leg is over
      if (next.held) return { turns, links: out, held: v.id };
      continue;
    }
    if (!v.done && !v.darts.some((d) => !d.missing)) continue;
    const pos = position(g, turns);
    if (pos.winner !== null || pos.current === null || isBot(g.players[pos.current])) break;
    const at = pos.open ? turns.length - 1 : turns.length;
    const typed = pos.open ? (dartsOf(turns[at]) ?? []) : [];
    const next = turnDarts(g, turns.slice(0, at), typed, v);
    turns = put(turns, at, next.darts);
    out.set(v.id, { gameId: g.id, turn: at, typed, wrote: next.darts, seen: copy(v), held: next.held });
    if (next.held) return { turns, links: out, held: v.id };
  }
  return { turns, links: out, held: null };
}
