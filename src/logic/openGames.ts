import type { Game } from "@/data/types";

const DAYS = 3;

/**
 * Free games and drills that were left in the middle (app closed, phone's back
 * gesture) and can be played on: those counted on this phone, and my own ones
 * from another phone. Newest first. Matches of a tournament have their board.
 */
export function openGames(games: Game[], who: { device: string; meId: string | null; online: boolean }, now = Date.now()): Game[] {
  return games
    .filter((g) => !g.tournamentId && !g.result && !g.abandoned && g.turns.length > 0 && now - (g.startedAt ?? g.createdAt) < DAYS * 86_400_000)
    .filter((g) => !who.online || countedHere(g, who.device) || (!!who.meId && g.players.includes(who.meId)))
    .sort((a, b) => (b.startedAt ?? b.createdAt) - (a.startedAt ?? a.createdAt));
}

/** Does this phone count the game (or nobody yet)? Only then it may be put away here. */
export function countedHere(g: Game, device: string): boolean {
  return !g.scorer || g.scorer === device;
}
