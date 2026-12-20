import { describe, expect, it } from "vitest";
import type { Game } from "@/data/types";
import { DEFAULT_SETTINGS } from "@/game/x01";
import { eloRatings, START_ELO } from "../elo";

let n = 0;
function match(a: string, b: string, winner: string, opts: Partial<Game> = {}): Game {
  n++;
  return {
    id: `g${n}`,
    tournamentId: "t1",
    slotId: `s${n}`,
    board: 1,
    players: [a, b],
    settings: DEFAULT_SETTINGS,
    starter: 0,
    turns: [],
    createdAt: n,
    startedAt: n,
    finishedAt: n,
    result: { winner, legsA: winner === a ? 3 : 1, legsB: winner === b ? 3 : 1 },
    updatedAt: n,
    ...opts,
  };
}

describe("elo", () => {
  it("moves points from loser to winner", () => {
    const r = eloRatings([match("a", "b", "a")]);
    expect(r.get("a")!.rating).toBeCloseTo(START_ELO + 20);
    expect(r.get("b")!.rating).toBeCloseTo(START_ELO - 20);
    expect(r.get("a")!.wins).toBe(1);
  });

  it("gives more for beating a stronger player", () => {
    const games = [match("a", "c", "a"), match("a", "c", "a"), match("a", "c", "a")];
    const before = eloRatings(games).get("a")!.rating;
    const upset = eloRatings([...games, match("a", "b", "b", { finishedAt: 100 })]);
    const normal = eloRatings([...games, match("a", "b", "a", { finishedAt: 100 })]);
    expect(upset.get("b")!.last).toBeGreaterThan(normal.get("a")!.rating - before);
  });

  it("ignores free games, bots and walkovers", () => {
    const r = eloRatings([
      match("a", "b", "a", { tournamentId: null }),
      match("a", "bot-60", "a"),
      match("a", "b", "a", { result: { winner: "a", legsA: 0, legsB: 0, walkover: true } }),
    ]);
    expect(r.size).toBe(0);
  });
});
