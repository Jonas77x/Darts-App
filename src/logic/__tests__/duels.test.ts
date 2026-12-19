import { describe, expect, it } from "vitest";
import type { Game } from "@/data/types";
import { withResult } from "../evening";
import { headToHead } from "../duels";
import type { Turn } from "@/game/x01";

const settings = { start: 101, doubleIn: false, out: "single" as const, legsToWin: 1, setsToWin: 0 };
const t = (total: number): Turn => ({ kind: "total", total, darts: 3 });

function game(id: string, players: string[], turns: Turn[], at: number): Game {
  return withResult({ id, tournamentId: null, slotId: null, board: null, players, settings, starter: 0, turns, createdAt: at, startedAt: at, finishedAt: at, result: null, updatedAt: at });
}

describe("headToHead", () => {
  it("counts wins, legs and the current run from both sides", () => {
    const games = [
      game("1", ["a", "b"], [t(101)], 1), // a wins
      game("2", ["b", "a"], [t(101)], 2), // b wins
      game("3", ["b", "a"], [t(101)], 3), // b wins
      game("4", ["a", "c"], [t(101)], 4), // other duel
      game("5", ["a", "b"], [t(60)], 5), // not finished
    ];
    const d = headToHead(games, "a", "b");
    expect(d.wins).toEqual([1, 2]);
    expect(d.legs).toEqual([1, 2]);
    expect(d.games.map((g) => g.id)).toEqual(["3", "2", "1"]);
    expect(d.streak).toEqual({ who: 1, n: 2 });
    expect(d.stats[0].darts).toBe(3);
  });
});
