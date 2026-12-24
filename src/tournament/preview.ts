import { placeLabel } from "./plan";
import { fillBoards } from "./scheduler";
import { resolve, roundName, type MatchSlot, type Result, type Source, type Structure } from "./tournament";

/**
 * What a tournament will look like before the draw: which rounds, how many
 * matches, who gets a bye. Names are not known yet (the draw is random), so
 * the slots say "Spieler", "Sieger Spiel 3", "1. Gruppe A" or "Platz 8".
 */
export type PreviewMatch = { no: number | null; a: string; b: string; bye: boolean };
export type PreviewRound = { name: string; matches: PreviewMatch[] };
export type PreviewGroup = { name: string; players: number; matches: number; rounds: number };
export type Preview = {
  groups: PreviewGroup[];
  /** Decision matches for the last places in the knockout. */
  playIns: PreviewMatch[];
  rounds: PreviewRound[];
  /** Match for 3rd place. */
  third: PreviewMatch | null;
  matches: number;
  byes: number;
};

const isBye = (m: MatchSlot) => m.a.kind === "bye" || m.b.kind === "bye";

export function previewOf(s: Structure): Preview {
  const ko = s.matches.filter((m) => m.stage === "ko").sort((x, y) => x.round - y.round || x.order - y.order);
  const playIns = s.matches.filter((m) => m.stage === "playin");
  const third = s.matches.find((m) => m.stage === "third");
  const byId = new Map(ko.map((m) => [m.id, m]));
  const oneGroup = Object.keys(s.groups).length === 1;
  const no = new Map<string, number>();
  const groupMatches = s.matches.filter((m) => m.stage === "group");
  let n = groupMatches.length;
  for (const m of playIns) no.set(m.id, ++n);
  for (const m of ko) {
    // Played just before the final.
    if (third && m.round === s.koRounds - 1) no.set(third.id, ++n);
    if (!isBye(m)) no.set(m.id, ++n);
  }

  const label = (src: Source): string => {
    if (src.kind === "player") return "Spieler";
    if (src.kind === "bye") return "Freilos";
    if (src.kind === "group" || src.kind === "wild") return placeLabel(src, oneGroup);
    if (src.kind === "loser") return `Verlierer Spiel ${no.get(src.match) ?? "?"}`;
    const m = byId.get(src.match);
    if (m && isBye(m)) return label(m.a.kind === "bye" ? m.b : m.a);
    return `Sieger Spiel ${no.get(src.match) ?? "?"}`;
  };

  const view = (m: MatchSlot): PreviewMatch => ({ no: no.get(m.id) ?? null, a: label(m.a), b: label(m.b), bye: isBye(m) });

  const rounds: PreviewRound[] = Array.from({ length: s.koRounds }, (_, r) => ({
    name: roundName(s.koRounds - r),
    matches: ko.filter((m) => m.round === r).map(view),
  }));

  const groups: PreviewGroup[] = Object.entries(s.groups).map(([name, players]) => {
    const ms = groupMatches.filter((m) => m.group === name);
    return { name, players: players.length, matches: ms.length, rounds: new Set(ms.map((m) => m.round)).size };
  });

  return { groups, playIns: playIns.map(view), rounds, third: third ? view(third) : null, matches: n, byes: ko.filter(isBye).length };
}

/**
 * How often the boards are filled until everything is played, if all matches
 * of a turn end together. More than matches / boards: a semi-final has to
 * wait for the quarter-finals, and nobody plays on two boards.
 */
export function turnsNeeded(s: Structure, boards: number): number {
  const results: Record<string, Result> = {};
  for (let n = 0; ; n++) {
    const matches = resolve(s, results);
    const plan = Object.keys(fillBoards(matches, {}, Math.max(1, boards)));
    if (plan.length === 0) return n;
    for (const id of plan) results[id] = { winner: matches.find((m) => m.id === id)!.playerA!, legsA: 1, legsB: 0 };
  }
}
