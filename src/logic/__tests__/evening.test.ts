import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/game/x01";
import { buildStructure, seasonPoints } from "@/tournament/tournament";
import { seasonTable } from "@/tournament/season";
import type { Tournament } from "@/data/types";
import { settingsFor, stagesOf } from "../evening";

const players = ["a", "b", "c", "d", "e", "f", "g", "h"];

describe("match length per round", () => {
  it("lists the stages and uses each stage's length", () => {
    const structure = buildStructure({ format: "groups_ko", players, groups: 2, advance: 2 });
    expect(stagesOf(structure).map((s) => s.label)).toEqual(["Gruppe", "Halbfinale", "Finale"]);
    const t = {
      settings: DEFAULT_SETTINGS,
      structure,
      stageLength: { group: { legsToWin: 2, setsToWin: 0 }, ko1: { legsToWin: 3, setsToWin: 2 } },
    } as unknown as Tournament;
    const group = structure.matches.find((m) => m.stage === "group")!;
    const semi = structure.matches.find((m) => m.stage === "ko" && m.round === 0)!;
    const final = structure.matches.find((m) => m.stage === "ko" && m.round === 1)!;
    expect(settingsFor(t, group).legsToWin).toBe(2);
    expect(settingsFor(t, semi)).toEqual(DEFAULT_SETTINGS);
    expect(settingsFor(t, final)).toMatchObject({ legsToWin: 3, setsToWin: 2, start: 501 });
  });
});

describe("season points", () => {
  it("uses the season's own points", () => {
    expect(seasonPoints(1, { win: 10, final: 6, semi: 3 })).toBe(10);
    expect(seasonPoints(4, { win: 10, final: 6, semi: 3 })).toBe(3);
    const s = buildStructure({ format: "ko", players: ["a", "b"] });
    const table = seasonTable([{ structure: s, results: { [s.matches[0].id]: { winner: "a", legsA: 3, legsB: 0 } } }], [], { win: 10, final: 6, semi: 3 });
    expect(table.map((r) => [r.player, r.points])).toEqual([["a", 10], ["b", 6]]);
  });
});
