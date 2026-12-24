/**
 * Glue between the stored documents (tournament + its games) and the pure
 * tournament / game engines: who plays where, what's next, who won.
 */
import { bestOfLegs, describeSettings, playMatch, type X01Settings } from "@/game/x01";
import { MODE_LABEL, playMode, type GameMode, type ModeOptions } from "@/game/modes";
import { buildPlan, type Plan } from "@/tournament/plan";
import { buildStructure, placements, resolve, roundName, shuffle, stageName, type Format, type ResolvedMatch, type Result, type Stage } from "@/tournament/tournament";
import { fillBoards, queue, type Assignments } from "@/tournament/scheduler";
import type { Store } from "@/data/store";
import { gameId, newId, type Game, type StageLength, type Tournament } from "@/data/types";

export type EveningView = {
  matches: ResolvedMatch[];
  results: Record<string, Result>;
  /** Matches currently on a board: slotId -> board. */
  onBoard: Assignments;
  /** What each board should play now (running or next): board -> slotId. */
  boardPlan: Map<number, string>;
  waiting: ResolvedMatch[];
  games: Map<string, Game>;
  placements: Map<string, number> | null;
};

export function eveningView(t: Tournament, games: Game[]): EveningView {
  const bySlot = new Map<string, Game>();
  for (const g of games) if (g.tournamentId === t.id && g.slotId) bySlot.set(g.slotId, g);
  const results: Record<string, Result> = {};
  for (const [slot, g] of bySlot) if (g.result) results[slot] = g.result;
  const matches = resolve(t.structure, results);
  for (const m of matches) {
    const g = bySlot.get(m.id);
    if (g && !fits(g, m)) bySlot.delete(m.id);
  }
  const onBoard: Assignments = {};
  for (const [slot, g] of bySlot) if (!g.result && g.board) onBoard[slot] = g.board;
  const plan = fillBoards(matches, onBoard, t.boards);
  const boardPlan = new Map<number, string>();
  for (const [slot, board] of Object.entries(plan)) boardPlan.set(board, slot);
  return {
    matches,
    results,
    onBoard,
    boardPlan,
    waiting: queue(matches, plan),
    games: bySlot,
    placements: placements(t.structure, results),
  };
}

/**
 * An earlier result was corrected after this match had been put on a board:
 * nobody has thrown yet, so the match simply starts again with the right players.
 */
function fits(g: Game, m: ResolvedMatch): boolean {
  return g.turns.length > 0 || (g.players[0] === m.playerA && g.players[1] === m.playerB);
}

/**
 * May this finished match no longer be corrected? True once darts have been
 * thrown in a match whose players depend on it: another winner would then
 * leave the wrong player in the tournament.
 */
export function resultLocked(t: Tournament, games: Game[], game: Game): boolean {
  if (!game.result || !game.slotId) return false;
  const slot = t.structure.matches.find((m) => m.id === game.slotId);
  if (!slot) return false;
  const played = new Set(games.filter((g) => g.tournamentId === t.id && g.turns.length > 0).map((g) => g.slotId));
  return t.structure.matches.some(
    (m) => played.has(m.id) && (slot.stage === "group" ? m.stage !== "group" : [m.a, m.b].some((s) => (s.kind === "winner" || s.kind === "loser") && s.match === slot.id)),
  );
}

/**
 * A match nobody has thrown in yet, whose players are no longer right because
 * an earlier result was corrected. A phone that still shows it must not count it.
 */
export function pairingChanged(t: Tournament, games: Game[], game: Game): boolean {
  if (!game.slotId || game.turns.length > 0) return false;
  const m = eveningView(t, games).matches.find((x) => x.id === game.slotId);
  return !!m && !fits(game, m);
}

/** Stage key of a match: "group", "playin", "third", or "ko1" (final), "ko2" (semi-final), ... */
export function stageKey(m: { stage: Stage; round: number }, koRounds: number): string {
  return m.stage === "ko" ? `ko${koRounds - m.round}` : m.stage;
}

/** Stages of a structure in playing order, with a German name. */
export function stagesOf(structure: { matches: { stage: Stage; round: number }[]; koRounds: number }): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  if (structure.matches.some((m) => m.stage === "group")) out.push({ key: "group", label: "Gruppe" });
  const extra = (stage: Stage) => {
    const m = structure.matches.find((x) => x.stage === stage);
    if (m) out.push({ key: stage, label: stageName(m, structure.koRounds) });
  };
  extra("playin");
  for (let left = structure.koRounds; left >= 1; left--) {
    if (left === 1) extra("third");
    out.push({ key: `ko${left}`, label: roundName(left) });
  }
  return out;
}

/** Settings for one match: the tournament's settings with that stage's length. */
export function settingsFor(t: Tournament, m: { stage: Stage; round: number }): X01Settings {
  const len = t.stageLength?.[stageKey(m, t.structure.koRounds)];
  return len ? { ...t.settings, ...len } : t.settings;
}

export type NewTournament = {
  name: string;
  seasonId: string | null;
  playoff?: boolean;
  excluded?: boolean;
  format: Format;
  players: string[];
  /** Keep the given order as seeding (play-offs) instead of a random draw. */
  seeded?: boolean;
  /** Groups dealt by strength: players come strongest first and are spread over the groups (snake order). */
  balanced?: boolean;
  groups?: number;
  advance?: number;
  /** Own set-up instead of one of the three formats (then `format`, `groups` and `advance` are not used). */
  plan?: Plan;
  settings: X01Settings;
  mode?: GameMode;
  modeOpts?: ModeOptions;
  stageLength?: Record<string, StageLength>;
  boards: number;
  createdBy: string | null;
};

export async function createTournament(store: Store, o: NewTournament): Promise<Tournament> {
  const seed = Math.floor(Math.random() * 2 ** 31);
  // Seeded (play-offs) or balanced groups keep the given order (strongest first); otherwise a random draw.
  const order = o.seeded || o.balanced ? o.players : shuffle(o.players, seed);
  const structure = o.plan ? buildPlan(o.plan, order) : buildStructure({ format: o.format, players: order, groups: o.groups, advance: o.advance });
  const t: Tournament = {
    id: newId(),
    name: o.name,
    seasonId: o.seasonId,
    playoff: o.playoff,
    ...(o.excluded ? { excluded: true } : {}),
    createdAt: Date.now(),
    createdBy: o.createdBy,
    format: structure.format,
    ...(o.plan ? { plan: o.plan } : {}),
    settings: o.settings,
    ...(o.mode && o.mode !== "x01" ? { mode: o.mode, modeOpts: o.modeOpts ?? {} } : {}),
    ...(o.stageLength && Object.keys(o.stageLength).length ? { stageLength: o.stageLength } : {}),
    boards: o.boards,
    structure,
    status: "running",
    updatedAt: Date.now(),
  };
  // Shown at once; sending goes on in the background.
  void store.put("tournaments", t).catch(() => {});
  return t;
}

/** Put a match on a board (creates its game). Safe to call twice, also from two phones: the id is fixed. */
export async function startMatch(store: Store, t: Tournament, m: ResolvedMatch, board: number): Promise<Game> {
  const id = gameId(t.id, m.id);
  const g: Game = {
    id,
    tournamentId: t.id,
    slotId: m.id,
    board,
    players: [m.playerA!, m.playerB!],
    settings: settingsFor(t, m),
    ...(t.mode && t.mode !== "x01" ? { mode: t.mode, modeOpts: t.modeOpts ?? {} } : {}),
    starter: 0,
    turns: [],
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    result: null,
    updatedAt: Date.now(),
  };
  // Two phones may start the same match at once: only the first one creates it.
  if (await store.putIfAbsent("games", g)) return g;
  const existing = await store.get("games", id);
  if (existing && fits(existing, m)) return existing;
  await store.put("games", g);
  return g;
}

export function newFreeGame(players: string[], settings: X01Settings, mode: GameMode = "x01", modeOpts: ModeOptions = {}): Game {
  return {
    ...(mode !== "x01" ? { mode, modeOpts } : {}),
    id: newId(),
    tournamentId: null,
    slotId: null,
    board: null,
    players,
    settings,
    starter: 0,
    turns: [],
    createdAt: Date.now(),
    startedAt: null,
    finishedAt: null,
    result: null,
    updatedAt: Date.now(),
  };
}

/** What is played, in one line ("501 · Best of 5 Legs · Double Out" or "Cricket · Best of 3 Legs"). */
export function describeGame(g: { mode?: GameMode; settings: X01Settings }): string {
  return isX01(g) ? describeSettings(g.settings) : `${MODE_LABEL[g.mode!]} · ${bestOfLegs(g.settings.legsToWin)}`;
}

/** Is this an X01 game (the only kind with averages, checkouts and so on)? */
export function isX01(g: { mode?: GameMode }): boolean {
  return !g.mode || g.mode === "x01";
}

/** Recompute a game's result from its turns (after every dart / correction). */
export function withResult(g: Game): Game {
  if (!isX01(g)) {
    const mm = playMode(g.mode as Exclude<GameMode, "x01">, g.modeOpts ?? {}, g.settings.legsToWin, g.players.length, g.turns, g.starter);
    if (mm.winner === null) return { ...g, result: null, finishedAt: null, startedAt: g.startedAt ?? (g.turns.length ? Date.now() : null) };
    return { ...g, result: { winner: g.players[mm.winner], legsA: mm.legsTotal[0], legsB: mm.legsTotal[1] ?? 0 }, finishedAt: g.finishedAt ?? Date.now() };
  }
  const m = playMatch(g.settings, g.players.length, g.turns, g.starter);
  if (m.winner === null) return { ...g, result: null, finishedAt: null, startedAt: g.startedAt ?? (g.turns.length ? Date.now() : null) };
  const withSets = g.settings.setsToWin > 0;
  const score = withSets ? m.sets : m.legsTotal;
  return {
    ...g,
    result: { winner: g.players[m.winner], legsA: score[0], legsB: score[1] ?? 0 },
    finishedAt: g.finishedAt ?? Date.now(),
  };
}
