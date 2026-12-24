import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/game/x01";
import { buildStructure, seasonPoints } from "@/tournament/tournament";
import { buildPlan } from "@/tournament/plan";
import { eveningName, inSeason, seasonSettled, seasonTable } from "@/tournament/season";
import { LocalStore } from "@/data/localStore";
import { gameId, type Game, type Tournament } from "@/data/types";
import { createTournament, eveningView, pairingChanged, resultLocked, settingsFor, stagesOf, startMatch } from "../evening";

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

describe("results that later matches depend on", () => {
  const game = (t: Tournament, slotId: string, o: Partial<Game> = {}) => ({ id: gameId(t.id, slotId), tournamentId: t.id, slotId, turns: [{}], result: null, ...o }) as unknown as Game;
  const won = { result: { winner: "a", legsA: 1, legsB: 0 } };

  it("locks a semi-final once somebody has thrown in the final", () => {
    const t = { id: "t", structure: buildStructure({ format: "ko", players: ["a", "b", "c", "d"] }) } as unknown as Tournament;
    const semi = game(t, "ko-0-0", won);
    expect(resultLocked(t, [semi], semi)).toBe(false);
    expect(resultLocked(t, [semi, game(t, "ko-1-0", { turns: [] })], semi)).toBe(false);
    expect(resultLocked(t, [semi, game(t, "ko-1-0")], semi)).toBe(true);
    // An open match can always be played to its end, and so can the final.
    expect(resultLocked(t, [game(t, "ko-0-0"), game(t, "ko-1-0")], game(t, "ko-0-0"))).toBe(false);
    expect(resultLocked(t, [semi, game(t, "ko-1-0", won)], game(t, "ko-1-0", won))).toBe(false);
  });

  it("only looks at matches the result leads to", () => {
    const t = { id: "t", structure: buildStructure({ format: "ko", players }) } as unknown as Tournament;
    const quarter = game(t, "ko-0-0", won);
    expect(resultLocked(t, [quarter, game(t, "ko-1-1")], quarter)).toBe(false);
    expect(resultLocked(t, [quarter, game(t, "ko-1-0")], quarter)).toBe(true);
  });

  it("locks the groups once the knockout stage is being played", () => {
    const t = { id: "t", structure: buildStructure({ format: "groups_ko", players, groups: 2, advance: 2 }) } as unknown as Tournament;
    const g = game(t, "gA-0-0", won);
    expect(resultLocked(t, [g, game(t, "gB-0-0")], g)).toBe(false);
    expect(resultLocked(t, [g, game(t, "ko-0-0")], g)).toBe(true);
  });

  it("knows decision matches and the match for 3rd place", () => {
    const plan = { groups: 1, games: 2, meets: 1 as const, ko: 4, playIns: 1, third: true };
    const t = { id: "t", structure: buildPlan(plan, players) } as unknown as Tournament;
    expect(stagesOf(t.structure).map((s) => [s.key, s.label])).toEqual([["group", "Gruppe"], ["playin", "Entscheidungsspiel"], ["ko2", "Halbfinale"], ["third", "Spiel um Platz 3"], ["ko1", "Finale"]]);
    const g = game(t, "gA-0-0", won);
    expect(resultLocked(t, [g, game(t, "pi-0")], g)).toBe(true);
    const decision = game(t, "pi-0", won);
    expect(resultLocked(t, [decision, game(t, "ko-0-0")], decision)).toBe(true);
    expect(resultLocked(t, [decision, game(t, "ko-0-1")], decision)).toBe(false);
    const semi = game(t, "ko-0-0", won);
    expect(resultLocked(t, [semi, game(t, "third")], semi)).toBe(true);
  });

  it("keeps the plan with the tournament", async () => {
    const m = new Map<string, string>();
    const store = new LocalStore({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage);
    const plan = { groups: 1, games: 2, meets: 1 as const, ko: 0, playIns: 0, third: false };
    const t = await createTournament(store, { name: "x", seasonId: null, format: "ko", plan, players, settings: DEFAULT_SETTINGS, boards: 2, createdBy: null });
    expect(t).toMatchObject({ format: "round_robin", plan });
    expect(t.structure.matches).toHaveLength(8);
  });
});

describe("correcting an earlier result", () => {
  it("starts the next match again with the right players if nobody has thrown yet", async () => {
    const m = new Map<string, string>();
    const store = new LocalStore({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as unknown as Storage);
    const t = await createTournament(store, { name: "x", seasonId: null, format: "ko", players: players.slice(0, 4), seeded: true, settings: DEFAULT_SETTINGS, boards: 1, createdBy: null });
    const win = async (slot: string, winner: string) => {
      const g = (await store.get("games", gameId(t.id, slot)))!;
      await store.put("games", { ...g, turns: [{ kind: "total", total: 60, darts: 3 }], result: { winner, legsA: 3, legsB: 0 } });
    };
    const view = async () => eveningView(t, await store.all("games"));
    const start = async (slot: string) => startMatch(store, t, (await view()).matches.find((x) => x.id === slot)!, 1);

    await start("ko-0-0");
    await win("ko-0-0", "a");
    await start("ko-0-1");
    await win("ko-0-1", "b");
    expect((await start("ko-1-0")).players).toEqual(["a", "b"]);

    const open = (await store.get("games", gameId(t.id, "ko-1-0")))!;
    expect(pairingChanged(t, await store.all("games"), open)).toBe(false);
    await win("ko-0-0", "d"); // it was the other way round
    // A phone that still shows the final with the old names must not count it.
    expect(pairingChanged(t, await store.all("games"), open)).toBe(true);
    expect((await view()).games.has("ko-1-0")).toBe(false);
    expect((await start("ko-1-0")).players).toEqual(["d", "b"]);
  });
});

describe("cancelled tournaments", () => {
  it("don't count for the season, but do again when resumed", () => {
    const t = { seasonId: "s", status: "running" };
    expect(inSeason(t, "s")).toBe(true);
    expect(inSeason({ ...t, status: "cancelled" }, "s")).toBe(false);
    expect(inSeason({ ...t, excluded: true }, "s")).toBe(false);
    expect(inSeason(t, "other")).toBe(false);
  });
});

describe("a settled season", () => {
  const playoff = { id: "p", seasonId: "s", playoff: true, status: "running" };
  it("is one that was closed or has its play-offs", () => {
    expect(seasonSettled({ id: "s" }, [{ ...playoff, playoff: false }])).toBe(false);
    expect(seasonSettled({ id: "s", closed: true }, [])).toBe(true);
    expect(seasonSettled({ id: "s" }, [playoff])).toBe(true);
    expect(seasonSettled({ id: "s" }, [playoff], "p")).toBe(false); // the play-offs themselves
    expect(seasonSettled({ id: "s" }, [{ ...playoff, status: "cancelled" }])).toBe(false);
    expect(seasonSettled({ id: "other" }, [playoff])).toBe(false);
  });
  it("evening names stay different", () => {
    expect(eveningName(2, ["Abend 1"])).toBe("Abend 2");
    expect(eveningName(1, ["Abend 1", "Abend 1 (2)"])).toBe("Abend 1 (3)");
  });
});
