/**
 * Reads a tournament description in everyday German ("Wir sind 9 Spieler,
 * eine Gruppe, jeder hat 4 Spiele, dann K.-o. ab Viertelfinale ...") and turns
 * it into a plan. Runs on the phone, without a server: the text is cleaned up
 * (numbers in words, typos, abbreviations), then every part of a set-up is
 * looked for on its own, so order and punctuation don't matter.
 */
import type { StageLength } from "@/data/types";
import type { GameMode } from "@/game/modes";
import type { X01Settings } from "@/game/x01";
import { gamesFit, MAX_GROUPS, type Plan } from "./plan";

export type Understood = {
  plan: Plan;
  /** Number of players named in the text. */
  players: number | null;
  /** What the text left open and we chose ourselves. */
  assumed: Assumed[];
  /** Asked for, but the app can't do it (German sentences). */
  cannot: string[];
  /** Nothing about a set-up found in the text. */
  empty: boolean;
  settings: Partial<X01Settings>;
  mode: GameMode | null;
  boards: number | null;
  /** Match lengths by stage; "ko" stands for the whole knockout. Keys as in stageKey(). */
  lengths: Record<string, Partial<StageLength>>;
};

export type Assumed = "groups" | "games" | "ko";

// ---------- cleaning up ----------

const NUMBERS: Record<string, string> = {
  ein: "1", eine: "1", einen: "1", einem: "1", einer: "1", eins: "1", zwei: "2", zwo: "2", drei: "3", vier: "4", fünf: "5", fuenf: "5", sechs: "6", sieben: "7", acht: "8", neun: "9",
  zehn: "10", elf: "11", zwölf: "12", zwoelf: "12", dreizehn: "13", vierzehn: "14", fünfzehn: "15", sechzehn: "16",
  einmal: "1 mal", zweimal: "2 mal", dreimal: "3 mal", viermal: "4 mal", fünfmal: "5 mal",
  zweit: "2", dritt: "3", viert: "4", fünft: "5", sechst: "6", siebt: "7", acht_: "8", neunt: "9", zehnt: "10",
  zweier: "2er", dreier: "3er", vierer: "4er", fünfer: "5er", sechser: "6er", siebener: "7er", achter_: "8er",
};
const ORDINALS: [RegExp, number][] = [
  [/^zweit(e|er|en|es|em)$/, 2], [/^dritt(e|er|en|es|em)$/, 3], [/^viert(e|er|en|es|em)$/, 4], [/^fünft(e|er|en|es|em)$/, 5], [/^sechst(e|er|en|es|em)$/, 6], [/^sieb(en)?t(e|er|en|es|em)$/, 7],
  [/^acht(e|er|en|es|em)$/, 8], [/^neunt(e|er|en|es|em)$/, 9], [/^zehnt(e|er|en|es|em)$/, 10], [/^elft(e|er|en|es|em)$/, 11], [/^zwölft(e|er|en|es|em)$/, 12],
];

/** Words the rules below look for. Longer words that are one or two letters off are read as these. */
const WORDS = [
  "gruppe", "gruppen", "gruppenphase", "gruppenspiel", "gruppenspiele", "gruppensieger", "gruppenerste", "gruppenersten", "gruppenzweite", "gruppenzweiten", "gruppendritte", "gruppendritten", "vorrunde",
  "spieler", "spielern", "spiele", "spielen", "spielt", "matches", "match", "gegner", "jeder", "jeden", "gegen", "platz", "plätze", "plätzen", "besten", "beste", "ersten", "letzten", "beiden",
  "achtelfinale", "viertelfinale", "viertelfinals", "halbfinale", "halbfinals", "finale", "endspiel", "turnierbaum", "entscheidungsspiel", "entscheidungsspiele", "entscheidungsmatch", "entscheidungsmatches", "entscheidungsduell",
  "relegation", "relegationsspiel", "scheibe", "scheiben", "cricket", "shanghai", "double", "single", "master", "doppel", "tabelle", "verlierer", "verliererrunde", "trostrunde", "gewinnt", "gewinner",
  "spiel", "spieltag", "spieltage", "gruppenplatz", "kommen", "kommt", "weiter", "direkt", "insgesamt", "hinspiel", "rückspiel", "hinrunde", "rückrunde",
];
const WORD_SET = new Set(WORDS);

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  // Letters swapped, missing, doubled or wrong count as one mistake each.
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** Only longer words are corrected: short ones are too easily a different word. */
function fixTypo(word: string): string {
  if (word.length < 7 || WORD_SET.has(word)) return word;
  const max = word.length >= 10 ? 2 : 1;
  let best: string | null = null;
  let bestD = max + 1;
  for (const w of WORDS) {
    if (w.length < 6) continue;
    const d = distance(word, w, max);
    if (d < bestD) [best, bestD] = [w, d];
  }
  return best ?? word;
}

export function normalise(text: string): string {
  let t = ` ${text.toLowerCase().normalize("NFC")} `;
  t = t.replace(/[„“”"'’()]/g, " ").replace(/[–—]/g, "-").replace(/[!?;:\n]+/g, " . ");
  // K.-o., k.o., KO-Phase, K O ... -> ko
  t = t.replace(/(^|[^a-zäöüß])k\s?\.?\s?-?\s?o(\.|(?![a-zäöüß]))/g, "$1ko ").replace(/knock-?\s?out/g, "ko").replace(/\bko(phase|runde|spiele?|baum|system)/g, "ko $1");
  t = t.replace(/(\d)\s?x\b/g, "$1 mal").replace(/(\d)\s?(st|er)-?(?=grupp)/g, "$1er ").replace(/(\d)[- ]?er\b/g, "$1er");
  t = t.replace(/\b1\s?\/\s?8\b|\bachtel(?!finale)/g, "achtelfinale ").replace(/\b1\s?\/\s?4\b|\bviertel(?!final)/g, "viertelfinale ").replace(/\b1\s?\/\s?2\b/g, "halbfinale ");
  t = t.replace(/finale\s+finale/g, "finale").replace(/play\s?-?\s?ins?\b/g, "playin").replace(/play\s?-?\s?offs?\b/g, "ko").replace(/best\s?-?of\s?-?/g, "best of ").replace(/first\s?-?to\s?-?/g, "first to ").replace(/\bbo\s?(\d)/g, "best of $1").replace(/\bft\s?(\d)/g, "first to $1");
  t = t.replace(/(?<!\p{L})(zweier|dreier|vierer|fünfer|sechser|achter)(?=-?\s?grupp)/gu, (w) => ({ zweier: "2er ", dreier: "3er ", vierer: "4er ", fünfer: "5er ", sechser: "6er ", achter: "8er " })[w]!);
  t = t.replace(/[-/]/g, " ").replace(/([.,])(?=\D)/g, " $1 ");
  const words = t.split(/\s+/).filter(Boolean).map((raw) => {
    if (NUMBERS[raw]) return NUMBERS[raw];
    const word = fixTypo(raw);
    // Gruppendritte -> g3. (kept apart from "3 Gruppen")
    const inGroup = /^gruppen(?=(?:zweit|dritt|viert|fünft))/.test(word);
    const plain = inGroup ? word.slice(7) : word;
    for (const [re, n] of ORDINALS) if (re.test(plain)) return `${inGroup ? "g" : ""}${n}.`;
    return word;
  });
  t = ` ${words.join(" ")} `;
  // "3 ." from "3. Platz" is an ordinal, not the end of a sentence.
  t = t.replace(/(\d+) \. (?=(platz|gegen|und|bis|der|jeder|gruppe)\b)/g, "$1. ");
  // "Keine Gruppenphase" must not count as one.
  t = t.replace(/\b(?:keine?n?|ohne) (?:gruppen?\S*|vorrunde)/g, " ").replace(/\bschlechtesten\b/g, "letzten");
  // die beiden besten, die besten beiden, die ersten zwei -> die besten 2
  t = t.replace(/\b(?:beiden|2) (besten|ersten|letzten)\b/g, "$1 2").replace(/\b(besten|ersten|letzten) beiden\b/g, "$1 2").replace(/\b(\d+) (besten|ersten|letzten)\b/g, "$2 $1").replace(/\btop (\d+)/g, "besten $1").replace(/\bersten (\d+)/g, "besten $1");
  return t;
}

// ---------- reading ----------

const NUM = "(\\d+)";
const GAMES = "(?:gruppenspiele?|spiele?|matches|match|partien?|begegnungen|duelle)\\b";
const DECIDE = /entscheidungs\w*|playin\w*|relegation\w*|ausscheidungs\w*|qualifikationsspiele?|quali spiele?|stechen|um den (?:letzten|\d+\.) (?:platz|startplatz|ko platz)|um den einzug|gegen(?:einander| \d+\.?)(?: [a-zäöüß,]+){0,3} wer /;

function firstNumber(t: string, patterns: string[]): number | null {
  for (const p of patterns) {
    const m = new RegExp(p).exec(t);
    const n = m?.slice(1).find((x) => x !== undefined && /^\d+$/.test(x));
    if (n) return Number(n);
  }
  return null;
}

/** Largest bracket (2, 4, 8, 16) for about two thirds of the players. */
function usualKo(n: number): number {
  let ko = 2;
  while (ko * 2 < n && ko < 16) ko *= 2;
  return ko;
}

/** `count`: players chosen in the app, used when the text names no number. */
export function understand(text: string, count: number): Understood {
  let t = normalise(text);
  const cannot = cannotDo(t);
  const length = readLengths(t);
  t = length.rest;
  const game = readGame(t);
  t = game.rest;

  const headcount = firstNumber(t, [
    `\\b(?:wir sind|sind wir|zu|mit|insgesamt) ${NUM} (?:spieler\\w*|leuten?|personen|teilnehmer\\w*|mann|freunden?)`,
    `(?<!besten |je |jeweils |à |a )\\b${NUM} (?:spieler\\w*|leuten?|personen|teilnehmer\\w*|mann|freunden?)(?! (?:pro|je|in jeder|jeder gruppe|kommen|ziehen|sind weiter|im|in der ko|in die)\\b)`,
    `\\b(?:wir sind|sind wir)(?: zu)? ${NUM}\\b(?! ${GAMES})`,
    `\\bzu ${NUM}\\b(?! (?:gruppen|spiele|entscheidungs))`,
  ]);
  const assumed: Assumed[] = [];

  // --- match for 3rd place (its "platz 3" must not be read as anything else) ---
  const thirdRe = /(?:klein\S* finale|\bbronze\w*|(?:spiel|match|finale|partie|duell|spielen|gespielt)\s(?:wird )?um (?:den |die )?(?:platz 3|3\.? platz)|platz 3 (?:wird |soll )?(?:auch )?(?:ausgespielt|ausspielen))/;
  const thirdAt = thirdRe.exec(t);
  const third = !!thirdAt && !/(kein|keine|keinen|ohne|nicht)\s(?:\S+\s)?$/.test(t.slice(0, thirdAt.index));
  if (thirdAt) t = t.replace(thirdRe, " ");

  // --- group sizes, and with them the number of players ---
  const perGroup = firstNumber(t, [`\\b${NUM}er gruppen?`, `\\b${NUM} (?:spieler\\w*|leuten?|personen) (?:pro|je|in jeder|in 1|jeder) gruppe`, `gruppen? (?:mit|zu|von|a|à)(?: je| jeweils)? ${NUM}\\b(?! gruppen)`]);
  const namedGroups = firstNumber(t, [`\\b${NUM} (?:(?:gleich|gleichgroße|große|großen|kleine|kleinen|einzige|einzigen|gemeinsame|gemeinsamen|verschiedene|verschiedenen|\\d+er) ){0,2}gruppen?\\b(?! (?:kommen|sind weiter))`]);
  const players = headcount !== null && headcount >= 2 ? headcount : perGroup && namedGroups ? perGroup * namedGroups : null;
  const n = players ?? (count >= 2 ? count : 8);

  // --- decision matches ---
  const decide = DECIDE.exec(t);
  let playIns = 0;
  let pairs: [number, number][] = [];
  if (decide && !/(kein|keine|ohne)\s$/.test(t.slice(0, decide.index))) {
    const pairRe = /(?:platz |plätze |plätzen |der |den |die )?(\d+)\.? (?:gegen|vs|v|und|bis) (?:platz |der |den |die )?(\d+)\b\.?(?! (?:spiele|matches|gruppen)\b)/g;
    for (const m of t.matchAll(pairRe)) {
      // "Platz 1 bis 6 sind direkt weiter" is no match.
      if (/ bis /.test(m[0]) && isThrough(t, m)) continue;
      const a = Number(m[1]);
      const b = Number(m[2]);
      // "7 bis 10": best against worst
      if (/ bis /.test(m[0]) && Math.abs(b - a) % 2 === 1) for (let i = 0; i < (Math.abs(b - a) + 1) / 2; i++) pairs.push([Math.min(a, b) + i, Math.max(a, b) - i]);
      else if (a !== b) pairs.push([Math.min(a, b), Math.max(a, b)]);
    }
    if (pairs.length > 0) t = t.replace(pairRe, (w, ...a) => (/ bis /.test(w) && Number(a[0]) === 1 ? w : " "));
    playIns = firstNumber(t, [`\\b${NUM} (?:\\p{L}+ )?(?:${DECIDE.source})`.replace("\\p{L}", "[a-zäöüß]")]) ?? (/spiele|matches|duelle/.test(decide[0]) ? 2 : 1);
  }

  // --- groups ---
  const mentionsGroup = /grupp|\bg\d\.|vorrunde/.test(t);
  const table = /\btabelle|\bliga\b/.test(t);
  // "nicht jeder gegen jeden" says the opposite.
  const everyoneAt = /(?:jeder|alle) (?:spielt |spielen |mal |1 mal |2 mal )*gegen (?:jeden|alle)\b/.exec(t);
  const everyone = !!everyoneAt && !/nicht\s$/.test(t.slice(0, everyoneAt.index));

  // --- matches per player ---
  const games = firstNumber(t, [
    `\\bjeder (?:spieler )?(?:[a-zäöüß]+ ){0,4}?${NUM} (?:[a-zäöüß]+ )?(?:${GAMES}|gegner\\w*|mal(?! gegen jeden))`,
    `\\bjeder (?:spieler )?(?:spielt )?(?:nur )?gegen ${NUM}\\b`,
    `\\b${NUM} (?:[a-zäöüß]+ )?${GAMES} (?:pro|je|für jeden|für alle|jeder)`,
    `\\b(?:pro|je) (?:spieler|person|kopf|nase|mann) (?:[a-zäöüß]+ )?${NUM} ${GAMES}`,
    `\\b${NUM} gruppenspiele`,
    `\\balle (?:[a-zäöüß]+ ){0,2}?${NUM} ${GAMES}`,
    `\\b${NUM} (?:spieltage|runden)\\b`,
    `\\b${NUM} (?:verschiedene |zufällige )?gegner`,
    `\\bgrupp\\S* (?:[,.] )?(?:(?:mit|und|je|à) )*${NUM} ${GAMES}`,
  ]);
  const meets = /(?:2 mal (?:gegen )?(?:jeden|jeder|alle)|(?:jeden|alle|jeder) 2 mal|hin (?:und )?rück|hinspiel|rückspiel|hinrunde|rückrunde|hin und rück)/.test(t) ? 2 : 1;
  const twice = meets === 2 && (games === null || games === 2);

  // --- knockout ---
  const rounds: [RegExp, number][] = [[/achtelfinal/, 16], [/viertelfinal/, 8], [/halbfinal/, 4]];
  const named = rounds.find(([re]) => re.test(t))?.[1] ?? (/\bfinale?\b|endspiel/.test(t) ? 2 : null);
  const mentionsKo = /\bko\b|turnierbaum/.test(t) && !/\b(?:kein|keine|ohne) ko\b/.test(t);

  // "Platz 1 bis 6 (sind direkt weiter)"
  const upTo = firstNumber(t, [`\\b1\\.? bis (?:platz )?${NUM}\\b`]);
  // "Die letzten beiden fliegen raus"
  const outAt = /\bletzten? (?:(\d+) )?(?:(?:pro|je|jeder|aus jeder|von jeder) gruppe )?(?:[a-zäöüß]+ ){0,2}?(?:raus|aus|ausgeschieden)\b/.exec(t);
  const out = outAt ? Number(outAt[1] ?? 1) : null;

  // "Die 2 besten Gruppendritten", "der beste Zweite"
  const wildRe = /besten? (?:(\d+) )?(?:von den )?g?(\d)\./;
  const wildAt = wildRe.exec(t);
  const extra = wildAt ? Number(wildAt[1] ?? 1) : 0;
  const forAdvance = wildAt ? t.replace(wildRe, " ") : t;
  // "Die besten 2 jeder Gruppe", "2 kommen weiter", "Gruppensieger"
  const wildRank = wildAt ? Number(wildAt[2]) : 0;
  const total = firstNumber(forAdvance, [`\\bbesten ${NUM} (?:[a-zäöüß]+ )?(?:insgesamt|von allen)`, `\\binsgesamt (?:kommen |die )?(?:besten )?${NUM} (?:[a-zäöüß]+ )?weiter`, `\\bko (?:[a-zäöüß]+ ){0,2}?mit (?:den )?(?:besten )?${NUM}\\b`]);
  let advance = firstNumber(forAdvance, [
    `\\bbesten ${NUM} (?:[a-zäöüß]+ )?(?:pro|je|jeder|aus jeder|von jeder|in jeder|der|aus) (?:beiden |der )?gruppen?`,
    `\\b(?:pro|je|aus jeder|von jeder|jeder) gruppe (?:[a-zäöüß]+ ){0,3}?(?:besten )?${NUM}\\b(?! (?:spiele|matches|spieler))`,
    `\\bbesten ${NUM}\\b`,
    `\\b${NUM} (?:[a-zäöüß]+ )?(?:kommen|ziehen|gehen|schaffen|qualifizieren)\\b`,
    `\\bes (?:kommen|ziehen|gehen) ${NUM}\\b`,
  ]);
  if (upTo !== null) advance = upTo;
  if (advance === null && /\bg2\.|erste[rn]? und (?:der |die )?2\.|1\. und 2\./.test(forAdvance)) advance = 2;
  if (advance === null && /gruppensieger|gruppenerste|(?:nur )?(?:der|die) (?:erste|beste) (?:jeder|pro|aus jeder|der) gruppe|gruppengewinner/.test(t)) advance = 1;

  // --- putting it together ---
  const wantsGroups = mentionsGroup || everyone || games !== null || twice || table || (pairs.length > 0 && !mentionsKo);
  const empty = !wantsGroups && !mentionsKo && named === null && playIns === 0 && !third;
  if (!wantsGroups) return done({ groups: 0, games: null, meets: 1, ko: 0, playIns: 0, third });

  let groups = namedGroups ?? (perGroup ? Math.max(1, Math.round(n / perGroup)) : null);
  if (groups === null) {
    // Several groups only when the text sounds like it ("Gruppensieger", "pro Gruppe", "Gruppen").
    const several = /gruppen(?:sieger|erste|gewinner)|\bg\d\.|\bgruppen\b|(?:pro|je|jeder) gruppe/.test(t);
    groups = several && n >= 6 ? Math.max(2, Math.round(n / 4)) : 1;
    if (mentionsGroup) assumed.push("groups");
  }
  groups = Math.min(MAX_GROUPS, Math.max(1, groups));

  let ko = 0;
  const wantsKo = mentionsKo || named !== null || advance !== null || total !== null || out !== null || playIns > 0 || groups > 1;
  if (wantsKo) {
    const straight = namedDirect(t);
    if (total !== null) ko = total;
    // The best two skip the quarter-finals: six players in a bracket of eight.
    else if (straight !== null && /viertelfinal/.test(t)) ko = 8 - straight;
    else if (/viertelfinal/.test(t) && groups < 4 && /(?:gruppensieger|gruppenerste\S*|gruppengewinner|erste\S* (?:jeder|pro|aus jeder) gruppe)(?: [a-zäöüß]+){0,3} (?:direkt|gleich|sofort)(?: [a-zäöüß]+){0,2}? halbfinal/.test(t)) ko = 8 - groups;
    // The best one waits in the final.
    else if (/(?:erste\S*|1\.|sieger|platz 1)(?: [a-zäöüß]+){0,5} (?:direkt|gleich|sofort|ist|steht|wartet)(?: [a-zäöüß]+){0,2}? finale/.test(t) && /halbfinal/.test(t)) ko = 3;
    else if (extra > 0) ko = groups * (wildRank - 1) + extra;
    // "Die ersten 7 direkt, 8 gegen 9 um den letzten Platz": the decision match comes on top.
    else if (advance !== null) ko = groups > 1 ? groups * advance : advance;
    // "Viertelfinale" with seven players: everyone is in, one has a bye. "Finale" next to "K.-o." is just its last round.
    else if (named !== null && !(named === 2 && mentionsKo)) ko = Math.min(named, n);
    if (ko > 0 && advance !== null && total === null && playIns > 0) {
      const inMatches = pairs.length > 0 ? pairs.length * groups : playIns;
      if (named !== null && named > ko) ko = named;
      else if (/direkt|sicher|fest/.test(t) || [...t.matchAll(/\bg?(\d+)\. /g)].some((m) => Number(m[1]) > advance!) || (pairs.length > 0 && Math.min(...pairs.flat()) > ko / groups)) ko += inMatches;
    }
    if (ko === 0 && pairs.length > 0) ko = (Math.min(...pairs.flat()) - 1 + pairs.length) * groups;
    if (ko === 0 && playIns > 0 && /letzten (?:2 )?(?:platz|plätze|plätzen|2)/.test(t) && n > 2) ko = n - playIns;
    if (ko === 0 && out !== null) ko = Math.max(0, n - out * (/(?:pro|je|jeder) gruppe/.test(outAt![0]) ? groups : 1));
    if (ko === 0) {
      ko = usualKo(n);
      assumed.push("ko");
    }
    ko = Math.max(2, ko);
  }
  if (ko === 0) playIns = 0;

  let perPlayer: number | null = twice || everyone ? null : games;
  if (perPlayer === null && !twice && !everyone) assumed.push("games");
  const size = Math.ceil(n / groups);
  // "4 Spiele" in a group of five is everyone against everyone.
  if (perPlayer !== null && groups * size === n && perPlayer === size - 1 && gamesFit(size, perPlayer)) perPlayer = null;

  // Fixed places only when they say more than the usual "last ones in against first ones out".
  const direct = ko - (pairs.length || 0) * groups;
  if (pairs.length > 0) {
    playIns = pairs.length * groups;
    const usual = groups === 1 && pairs.every(([a, b]) => a + b === 2 * direct + 2 * pairs.length + 1) && Math.min(...pairs.flat()) === direct + 1;
    if (usual) pairs = [];
  }
  return done({ groups, games: perPlayer, meets: twice ? 2 : 1, ko, playIns, ...(pairs.length > 0 ? { pairs } : {}), third });

  function done(plan: Plan): Understood {
    return { plan, players, assumed, cannot, empty, settings: game.settings, mode: game.mode, boards: game.boards, lengths: length.lengths };
  }
}

/** A range of places that go through, not a decision match between them. */
function isThrough(t: string, m: RegExpMatchArray): boolean {
  return m[1] === "1" || /^\.? (?:[a-zäöüß]+ ){0,2}(?:direkt|sicher|weiter)/.test(t.slice(m.index! + m[0].length));
}

/** "Die ersten beiden sind direkt im Halbfinale": how many skip a round. */
function namedDirect(t: string): number | null {
  const m = /(?:besten (\d+)|erste[rn]? und (?:der |die )?2\.|1\. und 2\.)(?: [a-zäöüß]+){0,4}? (?:direkt|gleich|sofort)(?: [a-zäöüß]+){0,2}? halbfinal/.exec(t);
  return m ? Number(m[1] ?? 2) : null;
}

function cannotDo(t: string): string[] {
  const out: string[] = [];
  if (/doppel ?ko|double elimination|doppeltes ko|verliererrunde|verliererbaum|loser ?bracket|losers|2 (?:mal )?(?:verliert|verloren)|2\.? (?:leben|chance)|zweite chance|erst nach 2 niederlagen/.test(t)) out.push("Doppel-K.-o. (Verliererrunde) kann die App noch nicht. Es bleibt beim einfachen K.-o.");
  if (/trostrunde|trostturnier|b turnier/.test(t)) out.push("Eine Trostrunde für Ausgeschiedene kann die App noch nicht.");
  if (/schweizer|swiss/.test(t)) out.push("Das Schweizer System kann die App noch nicht. Die Gegner stehen von Anfang an fest.");
  if (/\bteams?\b|mannschaft|\b2 gegen 2\b|\bpaare\b|\b2er teams?\b/.test(t)) out.push("Teams kann die App noch nicht, es spielt immer einer gegen einen.");
  if (/handicap|vorsprung/.test(t)) out.push("Einen Vorsprung (Handicap) kann die App noch nicht.");
  if (/minuten|zeitlimit|\bstunden?\b/.test(t)) out.push("Eine Zeitvorgabe kann die App noch nicht.");
  return out;
}

// ---------- game and match length ----------

function readGame(t: string): { settings: Partial<X01Settings>; mode: GameMode | null; boards: number | null; rest: string } {
  const settings: Partial<X01Settings> = {};
  let mode: GameMode | null = null;
  const start = /\b(301|501|701)\b/.exec(t);
  if (start) {
    settings.start = Number(start[1]);
    mode = "x01";
  }
  if (/cricket/.test(t)) mode = "cricket";
  else if (/around the clock|\bclock\b/.test(t)) mode = "atc";
  else if (/shanghai/.test(t)) mode = "shanghai";
  if (/(?:double|doppel) (?:out|aus)|doppelaus/.test(t)) settings.out = "double";
  else if (/master out/.test(t)) settings.out = "master";
  else if (/(?:single|straight|einfach) (?:out|aus)/.test(t)) settings.out = "single";
  if (/(?:double|doppel) in\b/.test(t)) settings.doubleIn = true;
  const boards = firstNumber(t, [`\\b${NUM} (?:dart ?)?(?:scheiben?|boards?|dartscheiben?)`]);
  const rest = t.replace(/\b(301|501|701)\b/g, " ").replace(/\b\d+ (?:dart ?)?(?:scheiben?|boards?|dartscheiben?)/g, " ").replace(/\s+/g, " ");
  return { settings, mode, boards: boards === null ? null : Math.min(3, Math.max(1, boards)), rest };
}

const STAGE_WORDS: [RegExp, string][] = [
  [/klein\S* finale|(?:platz 3|3\.? platz)\b/g, "third"],
  [/entscheidungs\S*|playin\S*|relegation\S*/g, "playin"],
  [/achtelfinal\S*/g, "ko4"],
  [/viertelfinal\S*/g, "ko3"],
  [/halbfinal\S*/g, "ko2"],
  [/(?<=\s)(?:finale?|endspiel)(?=\s)/g, "ko1"],
  [/(?<=\s)ko(?=\s)/g, "ko"],
  [/gruppen?(?:phase|spiele?n?)?(?=\s)|vorrunde/g, "group"],
];

/** Stages named in a piece of text, in order. "ab dem Halbfinale" means all rounds from there. */
function stagesIn(part: string): string[] {
  const found: { at: number; key: string }[] = [];
  let left = part;
  for (const [re, key] of STAGE_WORDS)
    left = left.replace(re, (w, ...args) => {
      const at = args.find((x) => typeof x === "number") as number;
      found.push({ at, key });
      const from = /ko(\d)/.exec(key);
      if (from && /\bab (?:dem |den |der )?$/.test(left.slice(0, at))) for (let k = Number(from[1]) - 1; k >= 1; k--) found.push({ at: at + 0.1, key: `ko${k}` });
      if (/\bbis (?:zum |zu den |einschließlich )?$/.test(left.slice(0, at))) for (const k of ["group", "playin", ...[4, 3, 2].filter((x) => !from || x > Number(from[1])).map((x) => `ko${x}`)]) found.push({ at: at - 0.1, key: k });
      return " ".repeat(w.length);
    });
  return found.sort((a, b) => a.at - b.at).map((f) => f.key);
}

/**
 * "Gruppenspiele best of 3, Finale best of 7": each length belongs to the
 * stage named right after it ("best of 3 in der Gruppe"), else to the ones
 * named before it in the same part of the sentence, else to all matches.
 */
function readLengths(t: string): { lengths: Record<string, Partial<StageLength>>; rest: string } {
  const re = /(?:(best of|first to) (\d+)(?: (gewinn)?(legs?|sets?|sätze|satz))?|(?:auf |über )?(\d+) (gewinn|gewonnene |gewonnenen )(legs?|sets?|sätzen?|satz|leg)|auf (\d+) (legs?|sets?|sätze))/g;
  const lengths: Record<string, Partial<StageLength>> = {};
  let from = 0;
  let rest = "";
  for (const m of t.matchAll(re)) {
    const num = Number(m[2] ?? m[5] ?? m[8]);
    const unit = m[4] ?? m[7] ?? m[9] ?? "legs";
    const win = m[1] === "best of" ? Math.floor(num / 2) + 1 : num;
    const sets = /^s/.test(unit);
    const len: Partial<StageLength> = sets ? { setsToWin: Math.min(4, Math.max(2, win)) } : { legsToWin: Math.min(6, Math.max(1, win)) };
    const before = t.slice(from, m.index);
    let end = m.index + m[0].length;
    const after = /^ (?:(?:in|im|ab|bei|beim|während|für) (?:[a-zäöüß]+ ){0,2}?(?:gruppen?\S*|vorrunde|ko|achtelfinal\S*|viertelfinal\S*|halbfinal\S*|finale?|endspiel)(?=\s)(?: und (?:im |in der )?(?:finale?|halbfinal\S*|ko)(?=\s))?)/.exec(t.slice(end));
    let keys: string[] = [];
    if (after) {
      keys = stagesIn(`${after[0]} `);
      end += after[0].length;
    } else {
      const clause = before.split(/ [.,] | dann | danach | aber /).pop()!;
      keys = stagesIn(` ${clause} `);
      // "Eine Gruppe, danach Halbfinale und Finale best of 5" -> both; a group named earlier in the same breath stays out.
      const lastGroup = / bis (?:zum |zu den |einschließlich )?\S*final/.test(clause) ? -1 : keys.lastIndexOf("group");
      if (lastGroup >= 0 && lastGroup < keys.length - 1) keys = keys.slice(lastGroup + 1);
    }
    for (const k of keys.length ? keys : ["all"]) lengths[k] = { ...lengths[k], ...len };
    // The stages named only for their length still say which rounds there are.
    rest += `${before} ${after ? after[0].replace(/ (?:im|ab|für|beim) (?:dem )?/, " ") : ""} `;
    from = end;
  }
  rest += t.slice(from);
  return { lengths, rest: ` ${rest.replace(/\s+/g, " ").trim()} ` };
}

/** Match length for every stage of the finished structure, or null if the text named none for single stages. */
export function lengthsFor(u: Understood, stages: string[], base: StageLength): Record<string, StageLength> | null {
  const named = Object.keys(u.lengths).filter((k) => k !== "all");
  if (named.length === 0) return null;
  const first: StageLength = { ...base, ...u.lengths.all };
  return Object.fromEntries(stages.map((key) => [key, { ...first, ...(key !== "group" && key !== "playin" ? u.lengths.ko : {}), ...u.lengths[key] }]));
}
