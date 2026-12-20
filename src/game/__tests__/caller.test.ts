import { describe, expect, it } from "vitest";
import { callPhrase, requirePhrase } from "../caller";

describe("caller", () => {
  it("calls like on TV", () => {
    expect(callPhrase({ kind: "score", points: 180 }, "en").text).toContain("eighty");
    expect(callPhrase({ kind: "score", points: 0 }, "en").text).toBe("No score.");
    expect(callPhrase({ kind: "bust" }, "en").text).toBe("No score.");
    expect(callPhrase({ kind: "leg", name: "Jonas", leg: 2, set: false, match: false }, "en").text).toBe("Game shot, and the third leg, Jonas.");
    expect(callPhrase({ kind: "leg", name: "Jonas", leg: 0, set: false, match: true }, "en").text).toBe("Game shot, and the match! Jonas!");
    expect(requirePhrase("Lena", 32, "en").text).toBe("Lena, you require 32.");
    expect(requirePhrase("Lena", 32, "de").text).toBe("Lena, du brauchst 32.");
  });
});
