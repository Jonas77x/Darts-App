import { describe, expect, it } from "vitest";
import type { Game } from "@/data/types";
import { countedHere, openGames } from "../openGames";

const NOW = 1_800_000_000_000;
const game = (id: string, o: Partial<Game> = {}) => ({ id, tournamentId: null, players: ["a", "b"], turns: [{}], result: null, startedAt: NOW - 1000, createdAt: NOW - 2000, scorer: "phone", ...o }) as unknown as Game;
const ids = (games: Game[], who = { device: "phone", meId: null as string | null, online: true }) => openGames(games, who, NOW).map((g) => g.id);

describe("games to play on", () => {
  it("only started free games that nobody won or gave up", () => {
    expect(
      ids([
        game("open"),
        game("newer", { startedAt: NOW - 10 }),
        game("won", { result: { winner: "a", legsA: 1, legsB: 0 } }),
        game("given up", { abandoned: true }),
        game("no dart", { turns: [] }),
        game("tournament", { tournamentId: "t" }),
        game("last week", { startedAt: NOW - 7 * 86_400_000 }),
      ]),
    ).toEqual(["newer", "open"]);
  });

  it("from another phone only my own, and those can't be put away here", () => {
    const other = game("x", { scorer: "tablet" });
    expect(ids([other])).toEqual([]);
    expect(ids([other], { device: "phone", meId: "b", online: true })).toEqual(["x"]);
    expect(ids([other], { device: "phone", meId: null, online: false })).toEqual(["x"]);
    expect(countedHere(other, "phone")).toBe(false);
    expect(countedHere(game("y", { scorer: null }), "phone")).toBe(true);
  });
});
