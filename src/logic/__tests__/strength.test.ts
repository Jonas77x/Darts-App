import { describe, expect, it } from "vitest";
import { buildStructure } from "@/tournament/tournament";
import { byStrength, canBalance, type Strength } from "../strength";

const s = (avg: number, matches = 5): Strength => ({ average: avg, matches });

describe("balanced groups", () => {
  it("orders by average and spreads the strong players over the groups", () => {
    const str = new Map([
      ["a", s(80)], ["b", s(70)], ["c", s(60)], ["d", s(50)],
      ["e", s(45)], ["f", s(40)], ["g", s(35)], ["h", s(30)],
    ]);
    const order = byStrength(["h", "c", "a", "f", "b", "e", "g", "d"], str);
    expect(order).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
    const groups = buildStructure({ format: "groups_ko", players: order, groups: 2, advance: 2 }).groups;
    const avg = (ids: string[]) => ids.reduce((x, p) => x + str.get(p)!.average, 0) / ids.length;
    expect(Math.abs(avg(groups.A) - avg(groups.B))).toBeLessThanOrEqual(5);
    expect(groups.A).toContain("a");
    expect(groups.B).toContain("b");
  });

  it("needs enough matches, and new players count as the middle of the field", () => {
    const str = new Map([["a", s(80)], ["b", s(40)], ["c", s(60, 1)]]);
    expect(canBalance(["a", "b", "c", "d"], str)).toBe(true);
    expect(canBalance(["a", "c", "d", "e"], str)).toBe(false);
    expect(byStrength(["b", "c", "a"], str, () => 0.5)).toEqual(["a", "c", "b"]);
  });
});
