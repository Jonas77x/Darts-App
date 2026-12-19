import { describe, expect, it } from "vitest";
import { botAim, simulateAverage, spreadForAverage } from "../bot";

function seeded(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

describe("bot", () => {
  it("aims at T20 to score and at the checkout route to finish", () => {
    expect(botAim(501, 3, "double", true).label).toBe("T20");
    expect(botAim(40, 3, "double", true).label).toBe("D20");
    expect(botAim(170, 3, "double", true).label).toBe("T20");
    expect(botAim(32, 1, "double", true).label).toBe("D16");
  });

  it("opens with a double when double in is played", () => {
    expect(botAim(501, 3, "double", false).multiplier).toBe(2);
  });

  it("leaves a double when it cannot finish", () => {
    const aim = botAim(41, 1, "double", true);
    expect(aim.label).toBe("1");
  });

  it("plays roughly the asked average", () => {
    for (const target of [45, 80]) {
      const avg = simulateAverage(spreadForAverage(target), 40, seeded(target));
      expect(Math.abs(avg - target)).toBeLessThan(target * 0.15);
    }
  });
});
