import { describe, expect, it } from "vitest";
import type { Game } from "@/data/types";
import { makeScore } from "@/vision/board";
import { withResult } from "@/logic/evening";
import { DEFAULT_SETTINGS, type Turn } from "../x01";
import { earnedBadges, factsFor, matchBadges } from "../badges";

const T = (...labels: string[]): Turn => ({
  kind: "darts",
  darts: labels.map((l) => {
    if (l === "0") return makeScore(0, 0);
    if (l === "Bull") return makeScore(25, 2);
    const m = l[0] === "T" ? 3 : l[0] === "D" ? 2 : 1;
    return makeScore(Number(m > 1 ? l.slice(1) : l), m as 1 | 2 | 3);
  }),
});

function game(players: string[], turns: Turn[]): Game {
  return withResult({ id: "g", tournamentId: null, slotId: null, board: null, players, settings: { ...DEFAULT_SETTINGS, legsToWin: 1 }, starter: 0, turns, createdAt: 1, startedAt: 1, finishedAt: null, result: null, updatedAt: 1 });
}

describe("badges", () => {
  // 501: 180, 180, then 141 = T20 T19 D12 → nine darts! Short leg, 180s, ton finish.
  const nine = game(["me", "bot-90"], [T("T20", "T20", "T20"), T("0", "0", "0"), T("T20", "T20", "T20"), T("0", "0", "0"), T("T20", "T19", "D12")]);

  it("collects facts from a match", () => {
    const f = factsFor("me", [nine]);
    expect(f.t180).toBe(2);
    expect(f.bestFinish).toBe(141);
    expect(f.shortestLeg).toBe(9);
    expect(f.botBeaten).toBe(90);
    expect(f.wins).toBe(1);
  });

  it("gives the badges of the match", () => {
    const ids = matchBadges("me", nine).map((b) => b.id);
    expect(ids).toEqual(expect.arrayContaining(["180", "ton-finish", "leg-12", "avg-100", "bot-90"]));
    expect(ids).not.toContain("big-fish");
  });

  it("knows a bull finish", () => {
    const g = game(["me"], [T("T20", "T20", "T20"), T("T20", "T20", "T20"), T("T17", "D20", "Bull")]);
    expect(earnedBadges(factsFor("me", [g])).map((b) => b.id)).toContain("bull-finish");
  });
});
