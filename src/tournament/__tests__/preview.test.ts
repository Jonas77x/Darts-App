import { describe, expect, it } from "vitest";
import { previewOf, turnsNeeded } from "../preview";
import { buildStructure } from "../tournament";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

describe("tournament preview", () => {
  it("KO with 6 players: two byes, 5 real matches", () => {
    const p = previewOf(buildStructure({ format: "ko", players: ids(6) }));
    expect(p.rounds.map((r) => r.name)).toEqual(["Viertelfinale", "Halbfinale", "Finale"]);
    expect(p.byes).toBe(2);
    expect(p.matches).toBe(5);
    expect(p.rounds[0].matches.filter((m) => m.bye).every((m) => m.b === "Freilos" || m.a === "Freilos")).toBe(true);
    // A bye winner shows up as a plain player in the semi-final.
    expect(p.rounds[1].matches.some((m) => m.a === "Spieler" || m.b === "Spieler")).toBe(true);
    expect(p.rounds[2].matches[0]).toMatchObject({ no: 5, a: "Sieger Spiel 3", b: "Sieger Spiel 4" });
  });

  it("groups + KO: group sizes and seeds", () => {
    const p = previewOf(buildStructure({ format: "groups_ko", players: ids(8), groups: 2, advance: 2 }));
    expect(p.groups).toEqual([
      { name: "A", players: 4, matches: 6, rounds: 3 },
      { name: "B", players: 4, matches: 6, rounds: 3 },
    ]);
    expect(p.rounds[0].matches.every((m) => m.a.startsWith("1.") && m.b.startsWith("2."))).toBe(true);
    expect(p.matches).toBe(12 + 3);
  });

  it("round robin: everyone plays everyone", () => {
    const p = previewOf(buildStructure({ format: "round_robin", players: ids(5) }));
    expect(p.rounds).toEqual([]);
    expect(p.matches).toBe(10);
    expect(p.groups[0]).toMatchObject({ players: 5, matches: 10, rounds: 5 });
  });
});

describe("turns on the boards", () => {
  it("later rounds wait for the earlier ones", () => {
    expect(turnsNeeded(buildStructure({ format: "ko", players: ids(4) }), 3)).toBe(2);
    expect(turnsNeeded(buildStructure({ format: "ko", players: ids(8) }), 2)).toBe(4);
    expect(turnsNeeded(buildStructure({ format: "ko", players: ids(8) }), 1)).toBe(7);
    expect(turnsNeeded(buildStructure({ format: "ko", players: ids(2) }), 2)).toBe(1);
  });
  it("nobody plays on two boards", () => {
    expect(turnsNeeded(buildStructure({ format: "round_robin", players: ids(3) }), 2)).toBe(3);
  });
});
