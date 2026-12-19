import type { Result, Structure, Format } from "@/tournament/tournament";
import type { Turn, X01Settings } from "@/game/x01";

export type Coll = "players" | "seasons" | "tournaments" | "games";

export type Doc = { id: string; updatedAt: number };

export type Player = Doc & {
  name: string;
  /** Colour of the player's badge. */
  color: string;
  /** Account that belongs to this player (online mode). */
  userId?: string | null;
  /** Small square photo as data URL (optional). */
  photo?: string | null;
  /** Flag shown next to the name, a code from FLAGS (default DE). */
  flag?: string | null;
};

export type Season = Doc & { name: string; evenings: number; createdAt: number; closed?: boolean };

export type Tournament = Doc & {
  name: string;
  seasonId: string | null;
  /** Play-off tournament at the end of a season (gives no season points). */
  playoff?: boolean;
  createdAt: number;
  createdBy: string | null;
  format: Format;
  settings: X01Settings;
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
  starter: number;
  turns: Turn[];
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  result: Result | null;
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
