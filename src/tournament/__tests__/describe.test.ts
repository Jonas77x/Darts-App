import { describe, expect, it } from "vitest";
import { lengthsFor, understand, type Understood } from "../describe";
import { buildPlan } from "../plan";

const read = (text: string, count = 8) => understand(text, count);
const short = (u: Understood) => {
  const { groups, games, meets, ko, playIns, third, pairs } = u.plan;
  return { groups, games: games ?? (meets === 2 ? "twice" : "all"), ko, playIns, ...(third ? { third } : {}), ...(pairs ? { pairs } : {}) };
};

describe("reading a tournament description", () => {
  it("Jonas' example, typos and missing commas included", () => {
    const text = (n: number) =>
      `wir sind ${n} Spieler unsere Gruppenphase besteht aus einer Gruppe jeder hat 4 spiele also nicht jeder gegen jeden, es gibt dasnn eine ko phase ab viertelfinale und beiden letzten plätze der gruppe haben ncohmal ein entscheidungsmatch wer in die KO Runde einzieht`;
    for (const n of [9, 10]) {
      const u = read(text(n));
      expect(u.players).toBe(n);
      expect(short(u)).toEqual({ groups: 1, games: 4, ko: 8, playIns: 1 });
      expect(u.assumed).toEqual([]);
    }
  });

  const cases: [string, ReturnType<typeof short>, number?][] = [
    ["Eine Gruppe, jeder 4 Spiele, dann K.O. ab Viertelfinale, Platz 9 gegen 8 spielen ein Entscheidungsspiel", { groups: 1, games: 4, ko: 8, playIns: 1 }, 9],
    ["Vorrunde: alle in einer Gruppe, jeder 4 Spiele. Platz 1 bis 7 sind im Viertelfinale, 8. gegen 9. um den letzten Platz", { groups: 1, games: 4, ko: 8, playIns: 1 }, 9],
    ["Eine Gruppe, 5 Spiele pro Spieler, Platz 1 bis 6 direkt weiter, 7 gegen 10 und 8 gegen 9 im Play-in, dann Viertelfinale", { groups: 1, games: 5, ko: 8, playIns: 2 }, 10],
    ["Eine Gruppe, 4 Spiele. Platz 7 bis 10 spielen Entscheidungsspiele, dann Viertelfinale", { groups: 1, games: 4, ko: 8, playIns: 2 }, 10],
    ["zwei Gruppen, jeder gegen jeden, die besten zwei jeder Gruppe kommen ins Halbfinale. Spiel um Platz 3", { groups: 2, games: "all", ko: 4, playIns: 0, third: true }],
    ["Jeder gegen jeden, danach spielen die ersten beiden das Finale", { groups: 1, games: "all", ko: 2, playIns: 0 }],
    ["3 Gruppen, die ersten zwei jeder Gruppe und die zwei besten Gruppendritten kommen ins Viertelfinale", { groups: 3, games: "all", ko: 8, playIns: 0 }, 12],
    ["3 Gruppen, Gruppensieger und der beste Gruppenzweite ins Halbfinale", { groups: 3, games: "all", ko: 4, playIns: 0 }, 9],
    ["2 Gruppen, die ersten 3 kommen weiter, die Vierten spielen gegeneinander ein Entscheidungsspiel", { groups: 2, games: "all", ko: 7, playIns: 1 }, 10],
    ["Jeder gegen jeden. Die ersten beiden sind direkt im Halbfinale, 3. bis 6. spielen Viertelfinale", { groups: 1, games: "all", ko: 6, playIns: 0 }],
    ["Alle in einer Gruppe, Hin- und Rückspiel, keine K.O.-Runde", { groups: 1, games: "twice", ko: 0, playIns: 0 }],
    ["jeder gegen jeden zweimal, Tabellenerster gewinnt", { groups: 1, games: "twice", ko: 0, playIns: 0 }, 5],
    ["jeder gegen jeden, erster gewinnt", { groups: 1, games: "all", ko: 0, playIns: 0 }],
    ["Alle spielen 3 Spiele gegen zufällige Gegner und dann kommt der K. O.-Baum mit den besten vier, kein Spiel um Platz 3", { groups: 1, games: 3, ko: 4, playIns: 0 }],
    ["Jeder muss vier mal spielen. Danach die besten 4 ins Halbfinale", { groups: 1, games: 4, ko: 4, playIns: 0 }],
    ["Eine Gruppe, jeder 3 Spiele. Die letzten beiden fliegen raus. Rest K.O.", { groups: 1, games: 3, ko: 6, playIns: 0 }],
    ["Zwei Gruppen, jeder gegen jeden. Gruppenerster ist direkt im Halbfinale, Zweiter und Dritter spielen das Viertelfinale", { groups: 2, games: "all", ko: 6, playIns: 0 }],
    ["Jeder gegen jeden, der Erste ist im Finale, der Zweite und Dritte spielen Halbfinale", { groups: 1, games: "all", ko: 3, playIns: 0 }, 5],
    ["Jeder hat 4 Spiele in der Gruppe, die letzten 2 der Gruppe spielen noch gegeneinander, wer ins Viertelfinale kommt", { groups: 1, games: 4, ko: 8, playIns: 1 }, 9],
    ["Alle spielen gegen alle und die Top 4 kommen in die Playoffs", { groups: 1, games: "all", ko: 4, playIns: 0 }],
    ["Es gibt keine Gruppenphase, direkt K.O.", { groups: 0, games: "all", ko: 0, playIns: 0 }],
    ["Erst spielt jeder 3 mal, die zwei schlechtesten sind raus, die restlichen 6 spielen k.o.", { groups: 1, games: 3, ko: 6, playIns: 0 }],
    ["K.-o. mit kleinem Finale", { groups: 0, games: "all", ko: 0, playIns: 0, third: true }],
    ["Gruppenfase mit einer gruppe, jeder 3 spiele, dann halbfinnale", { groups: 1, games: 3, ko: 4, playIns: 0 }],
  ];
  it.each(cases)("%s", (text, want, count = 8) => {
    const u = read(text, count);
    expect(short(u)).toEqual(want);
    expect(() => buildPlan(u.plan, Array.from({ length: count }, (_, i) => `p${i}`))).not.toThrow();
  });

  it("finds the number of players, but not a group's size", () => {
    expect(read("wir sind zu neunt, liga").players).toBe(9);
    expect(read("zwei Vierergruppen, Gruppensieger spielen das Finale").players).toBe(8);
    expect(read("2 gruppen mit je 5 spielern").players).toBe(10);
    expect(read("6 Spieler jeder gegen jeden").players).toBe(6);
    expect(read("eine Gruppe, jeder 4 Spiele").players).toBeNull();
  });

  it("says what it chose itself and what the app cannot do", () => {
    expect(read("Gruppenphase, dann K.O.").assumed).toEqual(["groups", "ko", "games"]);
    expect(read("Doppel-K.O. mit 8 Spielern").cannot).toHaveLength(1);
    expect(read("Schweizer System in Teams").cannot).toHaveLength(2);
    expect(read("ein schöner Abend").empty).toBe(true);
    expect(read("").empty).toBe(true);
  });
});

describe("game and match length in the text", () => {
  it("settings and boards", () => {
    const u = read("Wir spielen 301 single out auf 2 Scheiben, K.O.");
    expect(u.settings).toEqual({ start: 301, out: "single" });
    expect(u.boards).toBe(2);
    expect(u.players).toBeNull();
    expect(read("Cricket, jeder gegen jeden").mode).toBe("cricket");
  });

  it("each length goes to its stage", () => {
    expect(read("Gruppenspiele best of 3, Finale best of 7").lengths).toEqual({ group: { legsToWin: 2 }, ko1: { legsToWin: 4 } });
    expect(read("2 Gruppen, best of 3 in der Gruppe, best of 5 in der K.O.-Runde, Finale first to 4").lengths).toEqual({ group: { legsToWin: 2 }, ko: { legsToWin: 3 }, ko1: { legsToWin: 4 } });
    expect(read("K.-o., best of 5, ab dem Halbfinale best of 7").lengths).toEqual({ all: { legsToWin: 3 }, ko2: { legsToWin: 4 }, ko1: { legsToWin: 4 } });
    expect(read("K.O. mit allen, Finale best of 5 Sets").lengths).toEqual({ ko1: { setsToWin: 3 } });
  });

  it("fills in every stage of the tournament", () => {
    const u = read("Gruppe best of 3, K.O. best of 5, Finale best of 7");
    const base = { legsToWin: 3, setsToWin: 0 };
    expect(lengthsFor(u, ["group", "playin", "ko2", "ko1"], base)).toEqual({ group: { legsToWin: 2, setsToWin: 0 }, playin: base, ko2: { legsToWin: 3, setsToWin: 0 }, ko1: { legsToWin: 4, setsToWin: 0 } });
    expect(lengthsFor(read("K.O. best of 5"), ["ko1"], base)).not.toBeNull();
    expect(lengthsFor(read("jeder gegen jeden"), ["group"], base)).toBeNull();
  });
});
