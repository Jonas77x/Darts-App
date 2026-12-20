/**
 * What the caller says, like on TV: the score of each turn, "No score",
 * "Game shot, and the leg", and what the next player requires.
 * Pure text; src/lib/caller.ts speaks it.
 */
export type CallLang = "en" | "de";

export type CallEvent =
  | { kind: "score"; points: number }
  | { kind: "bust" }
  | { kind: "leg"; name: string; leg: number; set: boolean; match: boolean }
  | { kind: "shanghai"; name: string };

const ORDINAL_EN = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth", "thirteenth"];

export type Phrase = { text: string; slow?: boolean };

export function callPhrase(e: CallEvent, lang: CallLang): Phrase {
  if (e.kind === "score") {
    if (e.points === 180) return lang === "en" ? { text: "One hundred ... and eighty!", slow: true } : { text: "Hundertachtzig!", slow: true };
    if (e.points === 0) return { text: lang === "en" ? "No score." : "Kein Treffer." };
    return { text: lang === "en" ? `${e.points}.` : `${e.points}.` };
  }
  if (e.kind === "bust") return { text: lang === "en" ? "No score." : "Überworfen." };
  if (e.kind === "shanghai") return { text: lang === "en" ? `Shanghai! ${e.name}!` : `Shanghai! ${e.name}!`, slow: true };
  if (lang === "de") {
    if (e.match) return { text: `Game Shot und das Match! ${e.name}!`, slow: true };
    return { text: `Game Shot und ${e.set ? "der Satz" : "das Leg"}, ${e.name}.` };
  }
  if (e.match) return { text: `Game shot, and the match! ${e.name}!`, slow: true };
  if (e.set) return { text: `Game shot, and the set, ${e.name}.` };
  const ord = ORDINAL_EN[e.leg] ?? "";
  return { text: `Game shot, and the ${ord ? `${ord} ` : ""}leg, ${e.name}.` };
}

/** "Jonas, you require 32." */
export function requirePhrase(name: string, remaining: number, lang: CallLang): Phrase {
  return { text: lang === "en" ? `${name}, you require ${remaining}.` : `${name}, du brauchst ${remaining}.` };
}
