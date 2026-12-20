import { describe, expect, it } from "vitest";
import { callPhrase, requirePhrase, voiceQuality, voiceRank } from "../caller";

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

describe("voice ranking", () => {
  const v = (name: string, voiceURI: string, lang = "en-GB") => ({ name, voiceURI, lang, localService: true });
  it("prefers Siri, then premium voices, joke voices last", () => {
    const voices = [
      v("Fred", "com.apple.speech.synthesis.voice.Fred", "en-US"),
      v("Daniel", "com.apple.voice.compact.en-GB.Daniel"),
      v("Reed (Englisch (UK))", "com.apple.eloquence.en-GB.Reed"),
      v("Daniel (Premium)", "com.apple.voice.premium.en-GB.Daniel"),
      v("Siri Stimme 4", "com.apple.ttsbundle.siri_male_en-GB_compact"),
      v("Anna", "com.apple.voice.compact.de-DE.Anna", "de-DE"),
    ];
    const order = [...voices].sort((a, b) => voiceRank(a) - voiceRank(b)).map((x) => x.name);
    expect(order[0]).toBe("Siri Stimme 4");
    expect(order[1]).toBe("Daniel (Premium)");
    expect(order.at(-1)).toBe("Fred");
    expect(voiceQuality(voices[2])).toBe("robot");
  });
});
