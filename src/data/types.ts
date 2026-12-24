import type { Result, Structure, Format, PointsRule } from "@/tournament/tournament";
import type { Plan } from "@/tournament/plan";
import type { Turn, X01Settings } from "@/game/x01";
import type { GameMode, ModeOptions } from "@/game/modes";

export type Coll = "players" | "seasons" | "tournaments" | "games";

export type Doc = { id: string; updatedAt: number };

export type Player = Doc & {
  name: string;
  /** Colour of the player's badge. */
  color: string;
  /** Account that belongs to this player (online mode). */
  userId?: string | null;
  /** Account that added this player (online mode, filled in by the store, read only). */
  createdBy?: string | null;
  /** Small square photo as data URL (optional). */
  photo?: string | null;
  /** Flag shown next to the name, a code from FLAGS (default DE). */
  flag?: string | null;
};

export type StageLength = { legsToWin: number; setsToWin: number };

export type Season = Doc & {
  name: string;
  evenings: number;
  createdAt: number;
  closed?: boolean;
  /** Points per evening for winner / finalist / semi-finalists (default 5 / 3 / 2). */
  points?: PointsRule;
  /** How many go to the play-offs: 0 (none), 2 (final only), 4 (default) or 8. */
  playoffs?: number;
};

export type Tournament = Doc & {
  name: string;
  seasonId: string | null;
  /** Play-off tournament at the end of a season (gives no season points). */
  playoff?: boolean;
  createdAt: number;
  createdBy: string | null;
  format: Format;
  /** Own set-up the structure was built from (tournament made from a description). */
  plan?: Plan;
  settings: X01Settings;
  /** Match length per stage ("group", "playin", "third", "ko1" = final, "ko2" = semi-final, ...). Missing = settings. */
  stageLength?: Record<string, StageLength>;
  /** Left out of the season table (friendly evening). */
  excluded?: boolean;
  /** Game played (default X01). Cricket etc. use legsToWin from settings. */
  mode?: GameMode;
  modeOpts?: ModeOptions;
  boards: number;
  structure: Structure;
  status: "running" | "finished" | "cancelled";
};

export type Game = Doc & {
  /** `${tournamentId}~${slotId}` for tournament matches, random for free games. */
  tournamentId: string | null;
  slotId: string | null;
  board: number | null;
  players: string[];
  settings: X01Settings;
  /** Game played (default X01). */
  mode?: GameMode;
  modeOpts?: ModeOptions;
  starter: number;
  turns: Turn[];
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  result: Result | null;
  /** Online: the phone that counts this game (others watch). Set with the first input. */
  scorer?: string | null;
  /** Free game that was given up ("Spiel abbrechen"): not offered to play on any more. */
  abandoned?: boolean;
};

export type DocOf<C extends Coll> = C extends "players" ? Player : C extends "seasons" ? Season : C extends "tournaments" ? Tournament : Game;

export function newId(): string {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

export function gameId(tournamentId: string, slotId: string): string {
  return `${tournamentId}~${slotId}`;
}
