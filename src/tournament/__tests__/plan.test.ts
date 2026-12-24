import { describe, expect, it } from "vitest";
import { previewOf, turnsNeeded } from "../preview";
import { buildPlan, describePlan, gamesFit, groupRounds, type Plan } from "../plan";
import { fillBoards } from "../scheduler";
import { groupTable, placements, resolve, type Result, type Structure } from "../tournament";

const P = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const plan = (p: Partial<Plan>): Plan => ({ groups: 1, games: null, meets: 1, ko: 0, playIns: 0, third: false, ...p });

/** Play everything through the boards, the lower number wins. */
function playAll(s: Structure, boards = 2) {
  const results: Record<string, Result> = {};
  const order: string[] = [];
  for (;;) {
    const matches = resolve(s, results);
    const next = Object.keys(fillBoards(matches, {}, boards));
    if (next.length === 0) return { results, order };
    for (const id of next) {
      const m = matches.find((x) => x.id === id)!;
      const w = Number(m.playerA!.slice(1)) < Number(m.playerB!.slice(1)) ? m.playerA! : m.playerB!;
      results[id] = { winner: w, legsA: w === m.playerA ? 3 : 1, legsB: w === m.playerB ? 3 : 1 };
      order.push(id);
    }
  }
}

describe("group schedule where not everyone meets", () => {
  it("everyone has the same number of matches, nobody meets twice too early", () => {
    for (let n = 2; n <= 12; n++)
      for (let games = 1; games <= 2 * (n - 1); games++) {
        if (!gamesFit(n, games)) continue;
        const rounds = groupRounds(P(n), { games, meets: 1 });
        const played = new Map<string, number>();
        const met = new Map<string, number>();
        for (const round of rounds) {
          expect(new Set(round.flat()).size).toBe(round.length * 2);
          for (const [a, b] of round) {
            expect(a).not.toBe(b);
            for (const p of [a, b]) played.set(p, (played.get(p) ?? 0) + 1);
            const k = [a, b].sort().join();
            met.set(k, (met.get(k) ?? 0) + 1);
          }
        }
        expect([...played.values()]).toEqual(Array(n).fill(games));
        expect(Math.max(...met.values())).toBe(Math.ceil(games / (n - 1)));
      }
  });

  it("says which numbers work when it does not add up", () => {
    expect(() => groupRounds(P(9), { games: 3, meets: 1 })).toThrow("Bei 9 Spielern in einer Gruppe gehen 3 Spiele für jeden nicht auf. Nehmt 2 oder 4.");
  });
});

describe("one group, decision match, knockout", () => {
  it("9 players, 4 matches each, 8th against 9th for the last place in the quarter-finals", () => {
    const s = buildPlan(plan({ games: 4, ko: 8, playIns: 1 }), P(9));
    expect(s.matches.filter((m) => m.stage === "group")).toHaveLength(18);
    expect(s.koRounds).toBe(3);
    const { results, order } = playAll(s);
    const table = groupTable(s, results, "A").map((r) => r.player);
    const done = resolve(s, results);
    const decision = done.find((m) => m.stage === "playin")!;
    expect([decision.playerA, decision.playerB]).toEqual([table[7], table[8]]);
    expect(decision.label).toBe("Entscheidungsspiel");
    // The winner meets the group winner.
    const first = done.find((m) => m.stage === "ko" && m.round === 0 && m.playerA === table[0])!;
    expect(first.playerB).toBe(decision.result!.winner);
    expect(order.indexOf("pi-0")).toBe(18);
    const place = placements(s, results)!;
    expect(place.size).toBe(9);
    const loser = decision.result!.winner === table[7] ? table[8] : table[7];
    expect(place.get(loser)).toBe(9);
    expect(describePlan(plan({ games: 4, ko: 8, playIns: 1 }), s)).toEqual([
      "Eine Gruppe mit allen 9 Spielern.",
      "Jeder hat 4 Gruppenspiele, die Gegner werden ausgelost.",
      "Platz 1 bis 7 sind direkt in der K.-o.-Runde (ab Viertelfinale).",
      "Entscheidungsspiel Platz 8 gegen 9: Der Sieger kommt in die K.-o.-Runde.",
    ]);
  });

  it("nobody knows the decision match before the group is over", () => {
    const s = buildPlan(plan({ games: 4, ko: 8, playIns: 1 }), P(9));
    const decision = resolve(s, {}).find((m) => m.stage === "playin")!;
    expect([decision.playerA, decision.playerB, decision.ready]).toEqual([null, null, false]);
  });

  it("two decision matches: 7th v 10th and 8th v 9th", () => {
    const s = buildPlan(plan({ games: 4, ko: 8, playIns: 2 }), P(10));
    expect(previewOf(s).playIns.map((m) => [m.a, m.b])).toEqual([["Platz 7", "Platz 10"], ["Platz 8", "Platz 9"]]);
    expect(placements(s, playAll(s).results)!.size).toBe(10);
  });
});

describe("several groups", () => {
  it("best third-placed players fill up the bracket, compared per match", () => {
    const s = buildPlan(plan({ groups: 3, ko: 8 }), P(11));
    const { results } = playAll(s);
    const thirds = ["A", "B", "C"].map((g) => groupTable(s, results, g)[2]);
    const inKo = new Set(resolve(s, results).filter((m) => m.stage === "ko").flatMap((m) => [m.playerA, m.playerB]));
    const rate = (r: (typeof thirds)[number]) => r.points / r.played;
    const out = thirds.filter((r) => !inKo.has(r.player));
    expect(out).toHaveLength(1);
    for (const r of thirds) expect(rate(out[0])).toBeLessThanOrEqual(rate(r));
    expect(describePlan(plan({ groups: 3, ko: 8 }), s)).toContain("Dazu kommen die 2 besten Gruppendritten.");
  });

  it("fixed places in every group play for the way through", () => {
    const s = buildPlan(plan({ groups: 2, ko: 4, playIns: 0, pairs: [[2, 3]] }), P(8));
    expect(previewOf(s).playIns.map((m) => [m.a, m.b])).toEqual([["2. Gruppe A", "3. Gruppe A"], ["2. Gruppe B", "3. Gruppe B"]]);
    expect(placements(s, playAll(s).results)!.size).toBe(8);
  });
});

describe("match for 3rd place", () => {
  it("losers of the semi-finals meet just before the final and get places 3 and 4", () => {
    const s = buildPlan(plan({ groups: 0, third: true }), P(8));
    const { results, order } = playAll(s, 1);
    expect(order.slice(-2)).toEqual(["third", "ko-2-0"]);
    const place = placements(s, results)!;
    expect([...place].filter(([, p]) => p <= 4).sort((a, b) => a[1] - b[1])).toEqual([["p1", 1], ["p2", 2], ["p3", 3], ["p4", 4]]);
    expect(previewOf(s).third).toMatchObject({ no: 7, a: "Verlierer Spiel 5", b: "Verlierer Spiel 6" });
  });
  it("is left out below four players, so the tournament can finish", () => {
    const s = buildPlan(plan({ groups: 0, third: true }), P(3));
    expect(placements(s, playAll(s).results)!.size).toBe(3);
  });
});

it("every plan that can be built can be played to the end, with everyone placed", () => {
  let built = 0;
  for (let n = 2; n <= 12; n++)
    for (const groups of [0, 1, 2, 3, 4])
      for (const games of [null, 1, 2, 3, 4])
        for (let ko = 0; ko <= n; ko++)
          for (const playIns of [0, 1, 2])
            for (const third of [false, true]) {
              const p = plan({ groups, games, ko, playIns, third });
              let s: Structure;
              try {
                s = buildPlan(p, P(n));
              } catch (e) {
                expect((e as Error).message).toMatch(/\.$/);
                continue;
              }
              built++;
              const { results } = playAll(s, 3);
              const place = placements(s, results);
              const id = JSON.stringify({ n, ...p });
              expect(place?.size, id).toBe(n);
              expect([...place!.values()].filter((x) => x === 1), id).toHaveLength(1);
              const seen = resolve(s, results).filter((m) => m.stage === "ko" && m.round === 0).flatMap((m) => [m.playerA, m.playerB]).filter(Boolean);
              expect(new Set(seen).size, id).toBe(seen.length);
              if (groups > 0 && ko >= 2) expect(seen, id).toHaveLength(ko);
              expect(turnsNeeded(s, 2)).toBeGreaterThan(0);
              expect(describePlan(p, s).join()).not.toMatch(/undefined|NaN/);
            }
  expect(built).toBeGreaterThan(1000);
}, 60_000);
