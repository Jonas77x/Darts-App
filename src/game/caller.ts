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

/** What the phone tells us about a voice (a subset of SpeechSynthesisVoice). */
export type VoiceInfo = { name: string; voiceURI: string; lang: string; localService?: boolean };

export type VoiceQuality = "siri" | "premium" | "enhanced" | "standard" | "robot" | "fun";

/** Apple's joke voices (Bubbles, Zarvox …) and old robot voices: never a good caller. */
const FUN = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|deranged|hysterical|pipe organ|ralph|kathy|junior|fred)\b/i;
const ROBOT = /eloquence|\b(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

export function voiceQuality(v: VoiceInfo): VoiceQuality {
  const id = `${v.name} ${v.voiceURI}`;
  if (/siri/i.test(id)) return "siri";
  if (/premium/i.test(id)) return "premium";
  if (/enhanced|erweitert|verbessert/i.test(id)) return "enhanced";
  if (/speech\.synthesis\.voice/i.test(v.voiceURI) || FUN.test(v.name)) return "fun";
  if (ROBOT.test(id)) return "robot";
  return "standard";
}

export const QUALITY_LABEL: Record<VoiceQuality, string> = {
  siri: "Siri",
  premium: "Premium",
  enhanced: "Erweitert",
  standard: "",
  robot: "Roboter",
  fun: "Spaß",
};

/** Lower is better: Siri, then Premium/Enhanced, British English first, joke voices last. */
export function voiceRank(v: VoiceInfo): number {
  const q = { siri: 0, premium: 100, enhanced: 200, standard: 300, robot: 600, fun: 900 }[voiceQuality(v)];
  const lang = v.lang.startsWith("en-GB") ? 0 : v.lang.startsWith("en") ? 10 : 40;
  const deep = /daniel|arthur|oliver|gordon|george|male|aaron|evan|tom\b/i.test(v.name) ? 0 : 5;
  return q + lang + deep + (v.localService === false ? 1 : 0);
}
