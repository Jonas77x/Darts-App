/**
 * Other games than X01: Cricket, Around the Clock and Shanghai.
 *
 * Like X01 a match is only its list of turns (single darts). Everything else
 * is folded from it, so undo and corrections work the same way. Each game is
 * a small leg engine that takes one dart at a time; playMode() runs the
 * legs, the order of throwing and the match.
 */
import { makeScore, type Score } from "@/vision/board";
import { nextDarts, suggestCheckout, type CheckoutLevel } from "./checkout";
import type { Dart, Turn } from "./x01";

export type GameMode = "x01" | "cricket" | "atc" | "shanghai" | "bobs27" | "score99" | "nine";

/** Practice games for one player (training). */
export const DRILLS = ["bobs27", "score99", "nine"] as const;

export type ModeOptions = {
  /** Around the Clock: a double moves two fields on, a triple three. */
  atcMulti?: boolean;
  /** Shanghai: number of rounds (fields 1 to n). */
  shanghaiRounds?: number;
  /** Around the Clock on the doubles only (training). */
  atcDoubles?: boolean;
};

export const MODE_LABEL: Record<GameMode, string> = {
  x01: "X01",
  cricket: "Cricket",
  atc: "Around the Clock",
  shanghai: "Shanghai",
  bobs27: "Bob's 27",
  score99: "99 Darts auf die 20",
  nine: "9 Darts Double Out",
};

export const MODE_INFO: Record<Exclude<GameMode, "x01">, string> = {
  cricket: "15 bis 20 und Bull je dreimal treffen, dann gibt es Punkte, solange der Gegner die Zahl noch offen hat. Wer alles zu hat und vorne liegt, gewinnt.",
  atc: "Der Reihe nach 1 bis 20 und zum Schluss Bull treffen. Wer zuerst durch ist, gewinnt.",
  bobs27: "Du startest mit 27 Punkten. Pro Runde 3 Darts auf ein Doppel, von D1 bis Bull. Jeder Treffer gibt den Wert des Doppels, keiner kostet ihn. Unter 0 ist Schluss.",
  score99: "33 Aufnahmen auf die 20. Zählt Punkte und Triple-Treffer und zeigt, wohin deine Darts wandern.",
  nine: "Checke 121 mit höchstens 9 Darts auf ein Doppel. Geschafft: Die nächste Zahl ist um 1 höher. Nicht geschafft: zurück zur Basis. Schaffst du es mit 3 Darts, steigt auch die Basis. 10 Versuche.",
  shanghai: "Jede Runde ein Feld (Runde 1 = die 1). Punkte = Treffer mal Zahl. Single, Double und Triple in einer Aufnahme ist ein Shanghai und gewinnt sofort.",
};

/** What the signs on the cricket board mean. */
export const CRICKET_SIGNS = "Auf der Tafel: / = 1 Treffer, X = 2 Treffer, X im Kreis = 3 Treffer, die Zahl ist zu.";

export const CRICKET_NUMBERS = [20, 19, 18, 17, 16, 15, 25] as const;
export const ATC_TARGETS = [...Array.from({ length: 20 }, (_, i) => i + 1), 25];

export type CricketLeg = { kind: "cricket"; marks: number[][]; score: number[] };
export type AtcLeg = { kind: "atc"; progress: number[] };
export type ShanghaiLeg = { kind: "shanghai"; score: number[]; turnsDone: number[]; rounds: number };
export type ScoreLeg = { kind: "score"; variant: "bobs27" | "score99"; score: number[]; turnsDone: number[]; out: boolean[] };
/** 9 Darts Double Out, for one player: check out a number that goes up with every success. */
export type NineLeg = {
  kind: "nine";
  /** Where a failed attempt goes back to. */
  base: number;
  /** The number of this attempt, and what is left of it. */
  target: number;
  left: number;
  /** Turns thrown in this attempt (0 to 2), attempts finished, and how many of them worked. */
  turnsDone: number;
  attempts: number;
  hits: number;
  /** Highest number checked out (0: none yet). */
  best: number;
};
export type LegState = CricketLeg | AtcLeg | ShanghaiLeg | ScoreLeg | NineLeg;

export const NINE_START = 121;
export const NINE_ATTEMPTS = 10;

export const SCORE99_TURNS = 33;

/** Target of Bob's 27 in round n (from 0): D1 to D20, then Bull. */
export function bobsTarget(round: number): number {
  return round < 20 ? round + 1 : 25;
}

export type ModeTurn = { player: number; index: number; darts: Dart[]; open: boolean; shanghai: boolean; /** 9 Darts Double Out: how the turn ended. */ nine?: NineTurn };
/** `target`: number of the attempt, `before`/`left`: at the start and the end of the turn, `over`: it was the last turn of the attempt. */
export type NineTurn = { target: number; before: number; left: number; bust: boolean; out: boolean; over: boolean };
export type ModeLeg = { starter: number; turns: ModeTurn[]; winner: number | null; state: LegState };

export type ModeMatch = {
  mode: Exclude<GameMode, "x01">;
  players: number;
  legsToWin: number;
  legs: ModeLeg[];
  legsTotal: number[];
  current: number | null;
  currentDarts: Dart[];
  winner: number | null;
  /** State of the current (or last) leg. */
  leg: LegState;
};

function startLeg(mode: Exclude<GameMode, "x01">, players: number, opts: ModeOptions): LegState {
  const zeros = () => new Array(players).fill(0);
  if (mode === "cricket") return { kind: "cricket", marks: Array.from({ length: players }, () => new Array(CRICKET_NUMBERS.length).fill(0)), score: zeros() };
  if (mode === "atc") return { kind: "atc", progress: zeros() };
  if (mode === "nine") return { kind: "nine", base: NINE_START, target: NINE_START, left: NINE_START, turnsDone: 0, attempts: 0, hits: 0, best: 0 };
  if (mode === "bobs27") return { kind: "score", variant: "bobs27", score: new Array(players).fill(27), turnsDone: zeros(), out: new Array(players).fill(false) };
  if (mode === "score99") return { kind: "score", variant: "score99", score: zeros(), turnsDone: zeros(), out: new Array(players).fill(false) };
  return { kind: "shanghai", score: zeros(), turnsDone: zeros(), rounds: opts.shanghaiRounds ?? 7 };
}

/** Field a player has to hit next in Around the Clock (25 = Bull), or null when done. */
export function atcTarget(progress: number): number | null {
  return progress < ATC_TARGETS.length ? ATC_TARGETS[progress] : null;
}

/** What to throw at with the darts left in this turn, if every one hits. Cricket: free choice, so nothing. */
export function aimPlan(m: ModeMatch, opts: ModeOptions, level: CheckoutLevel = "pro"): string[] | null {
  if (m.current === null) return null;
  const s = m.leg;
  const left = Array.from({ length: 3 - m.currentDarts.length }, (_, k) => k);
  const field = (t: number, double: boolean) => (t === 25 ? (double ? "Bull" : "25") : `${double ? "D" : ""}${t}`);
  if (s.kind === "atc") {
    const at = s.progress[m.current];
    return left.map((k) => atcTarget(at + k)).filter((t) => t !== null).map((t) => field(t, !!opts.atcDoubles));
  }
  if (s.kind === "shanghai") return left.map(() => field(shanghaiTarget(s.turnsDone[m.current!]), false));
  if (s.kind === "nine") return s.turnsDone === 2 && !suggestCheckout(s.left, left.length) ? null : (nextDarts(s.left, left.length, "double", m.currentDarts, level)?.map((d) => d.label) ?? null);
  if (s.kind === "score") return left.map(() => (s.variant === "bobs27" ? field(bobsTarget(s.turnsDone[m.current!]), true) : "20"));
  return null;
}

/** Target of a player's next turn in Shanghai. Extra rounds after a tie go on with the next fields. */
export function shanghaiTarget(turnsDone: number): number {
  return (turnsDone % 20) + 1;
}

function cricketDart(s: CricketLeg, p: number, d: Dart): CricketLeg {
  const k = CRICKET_NUMBERS.indexOf(d.segment as (typeof CRICKET_NUMBERS)[number]);
  if (k < 0 || d.multiplier === 0) return s;
  const marks = s.marks.map((m) => [...m]);
  const score = [...s.score];
  const before = marks[p][k];
  const after = before + d.multiplier;
  const extra = Math.max(0, after - Math.max(3, before));
  marks[p][k] = Math.min(3, after);
  const othersOpen = marks.some((m, i) => i !== p && m[k] < 3);
  if (extra > 0 && othersOpen) score[p] += extra * d.segment;
  return { ...s, marks, score };
}

function cricketWinner(s: CricketLeg): number | null {
  for (let p = 0; p < s.marks.length; p++) {
    if (s.marks[p].every((m) => m >= 3) && s.score.every((x, i) => i === p || s.score[p] >= x)) return p;
  }
  return null;
}

function atcDart(s: AtcLeg, p: number, d: Dart, opts: ModeOptions): AtcLeg {
  const target = atcTarget(s.progress[p]);
  if (target === null || d.segment !== target) return s;
  if (opts.atcDoubles && d.multiplier !== 2) return s;
  const step = opts.atcMulti && !opts.atcDoubles && target !== 25 ? d.multiplier : 1;
  const progress = [...s.progress];
  progress[p] = Math.min(ATC_TARGETS.length, progress[p] + step);
  return { ...s, progress };
}

function shanghaiDart(s: ShanghaiLeg, p: number, d: Dart): ShanghaiLeg {
  const target = shanghaiTarget(s.turnsDone[p]);
  if (d.segment !== target) return s;
  const score = [...s.score];
  score[p] += d.points;
  return { ...s, score };
}

function isShanghai(darts: Dart[], target: number): boolean {
  const on = darts.filter((d) => d.segment === target).map((d) => d.multiplier);
  return on.includes(1) && on.includes(2) && on.includes(3);
}

/** One turn of 9 Darts Double Out: like X01 with double out, then the next attempt if this one is over. */
function nineTurn(s: NineLeg, darts: Dart[]): { state: NineLeg; used: Dart[]; complete: boolean; turn: NineTurn } {
  const used: Dart[] = [];
  let left = s.left;
  let bust = false;
  let out = false;
  for (const d of darts) {
    used.push(d);
    left -= d.points;
    out = left === 0 && d.multiplier === 2;
    bust = !out && left < 2;
    if (out || bust) break;
  }
  if (bust) left = s.left;
  const complete = out || bust || used.length === 3;
  const over = out || (complete && s.turnsDone === 2);
  const turn: NineTurn = { target: s.target, before: s.left, left, bust, out, over };
  if (!over) return { state: { ...s, left, turnsDone: s.turnsDone + (complete ? 1 : 0) }, used, complete, turn };
  // with three darts nobody can take it away again
  const base = out && s.turnsDone === 0 ? s.target + 1 : s.base;
  const target = out ? s.target + 1 : base;
  return {
    state: { ...s, base, target, left: target, turnsDone: 0, attempts: s.attempts + 1, hits: s.hits + (out ? 1 : 0), best: out ? Math.max(s.best, s.target) : s.best },
    used,
    complete,
    turn,
  };
}

/** Fold a match of Cricket, Around the Clock or Shanghai from its turns. */
export function playMode(mode: Exclude<GameMode, "x01">, opts: ModeOptions, legsToWin: number, players: number, turns: Turn[], starter = 0): ModeMatch {
  const legsTotal = new Array(players).fill(0);
  const legs: ModeLeg[] = [];
  let winner: number | null = null;
  let leg: ModeLeg = { starter: starter % players, turns: [], winner: null, state: startLeg(mode, players, opts) };
  legs.push(leg);

  for (let i = 0; i < turns.length && winner === null; i++) {
    const t = turns[i];
    const darts = t.kind === "darts" ? t.darts.slice(0, 3) : [];
    const player = (leg.starter + leg.turns.length) % players;
    let s = leg.state;
    let legWinner: number | null = null;
    let used: Dart[] = [];
    let nine: NineTurn | undefined;
    let done = false;
    if (s.kind === "nine") {
      const r = nineTurn(s, darts);
      s = r.state;
      used = r.used;
      nine = r.turn;
      done = r.complete;
      if (r.state.attempts >= NINE_ATTEMPTS) legWinner = player;
    } else for (const d of darts) {
      used.push(d);
      if (s.kind === "cricket") {
        s = cricketDart(s, player, d);
        legWinner = cricketWinner(s);
      } else if (s.kind === "atc") {
        s = atcDart(s, player, d, opts);
        if (s.progress[player] >= ATC_TARGETS.length) legWinner = player;
      } else if (s.kind === "shanghai") {
        s = shanghaiDart(s, player, d);
      } else if (s.kind === "score" && s.variant === "score99") {
        const score: number[] = [...s.score];
        score[player] += d.points;
        s = { ...s, score };
      }
      if (legWinner !== null) break;
    }
    let shanghai = false;
    const complete = done || used.length === 3 || legWinner !== null || t.kind === "total";
    if (s.kind === "shanghai" && complete && legWinner === null) {
      const target = shanghaiTarget(s.turnsDone[player]);
      shanghai = isShanghai(used, target);
      const turnsDone = [...s.turnsDone];
      turnsDone[player]++;
      const sh: ShanghaiLeg = { ...s, turnsDone };
      s = sh;
      if (shanghai) legWinner = player;
      else if (turnsDone.every((n) => n >= sh.rounds && n === turnsDone[0])) {
        // Everybody has thrown all rounds: best score wins, a tie plays on.
        const best = Math.max(...sh.score);
        const top = sh.score.map((x, k) => (x === best ? k : -1)).filter((k) => k >= 0);
        if (top.length === 1) legWinner = top[0];
      }
    }
    if (s.kind === "score" && complete && legWinner === null) {
      const sc: ScoreLeg = { ...s, score: [...s.score], turnsDone: [...s.turnsDone], out: [...s.out] };
      if (sc.variant === "bobs27") {
        const t = bobsTarget(sc.turnsDone[player]);
        const value = t === 25 ? 50 : t * 2;
        const hits = used.filter((d) => d.segment === t && d.multiplier === 2).length;
        sc.score[player] += hits ? hits * value : -value;
        if (sc.score[player] < 0) sc.out[player] = true;
      }
      sc.turnsDone[player]++;
      const rounds = sc.variant === "bobs27" ? 21 : SCORE99_TURNS;
      if (sc.turnsDone[player] >= rounds) sc.out[player] = true;
      s = sc;
      if (sc.out.every(Boolean)) {
        const best = Math.max(...sc.score);
        legWinner = sc.score.indexOf(best);
      }
    }
    leg.state = s;
    leg.turns.push({ player, index: i, darts: used, open: i === turns.length - 1 && !complete, shanghai, ...(nine ? { nine } : {}) });
    if (legWinner !== null) {
      leg.winner = legWinner;
      legsTotal[legWinner]++;
      if (legsTotal[legWinner] >= legsToWin) winner = legWinner;
      else {
        leg = { starter: (starter + legs.length) % players, turns: [], winner: null, state: startLeg(mode, players, opts) };
        legs.push(leg);
      }
    }
  }

  let current: number | null = null;
  let currentDarts: Dart[] = [];
  if (winner === null) {
    const last = leg.turns[leg.turns.length - 1];
    if (last && last.open) {
      current = last.player;
      currentDarts = last.darts;
    } else current = (leg.starter + leg.turns.length) % players;
  }
  return { mode, players, legsToWin, legs, legsTotal, current, currentDarts, winner, leg: leg.state };
}

/** The match as its last finished turn left it, before the next one: what stays on the screen for a moment. */
export function modeTurnEnd(m: ModeMatch, t: ModeTurn): ModeMatch {
  const leg = m.legs.find((l) => l.turns.includes(t));
  if (!leg) return m;
  let s = leg.state;
  // Still the round (or the attempt) it was thrown in.
  if (s.kind === "shanghai" || s.kind === "score") s = { ...s, turnsDone: s.turnsDone.map((n, p) => (p === t.player ? n - 1 : n)) };
  if (s.kind === "nine" && t.nine) {
    const before = leg.turns.slice(0, leg.turns.indexOf(t));
    const turnsDone = before.length - 1 - before.findLastIndex((x) => x.nine?.over);
    s = { ...s, target: t.nine.target, left: t.nine.left, turnsDone, attempts: s.attempts - (t.nine.over ? 1 : 0) };
  }
  return { ...m, leg: s, current: t.player, currentDarts: t.darts, winner: null };
}

/** Where a bot aims in these games. */
export function modeAim(m: ModeMatch, opts: ModeOptions): Score {
  const p = m.current ?? 0;
  const s = m.leg;
  if (s.kind === "atc") {
    const target = atcTarget(s.progress[p]) ?? 25;
    if (target === 25) return makeScore(25, opts.atcDoubles ? 2 : 1);
    return makeScore(target, opts.atcDoubles ? 2 : opts.atcMulti ? 3 : 1);
  }
  if (s.kind === "shanghai") return makeScore(shanghaiTarget(s.turnsDone[p]), 3);
  if (s.kind === "score") return s.variant === "bobs27" ? makeScore(bobsTarget(s.turnsDone[p]), 2) : makeScore(20, 3);
  if (s.kind === "nine") return nextDarts(s.left, 3 - m.currentDarts.length, "double", m.currentDarts)?.[0] ?? makeScore(20, 3);
  const mine = s.marks[p];
  const others = s.marks.filter((_, i) => i !== p);
  const behind = s.score.some((x, i) => i !== p && x > s.score[p]);
  // Behind on points: score on a number that is closed for me and still open for someone else.
  if (behind) {
    const k = CRICKET_NUMBERS.findIndex((_, j) => mine[j] >= 3 && others.some((o) => o[j] < 3));
    if (k >= 0) return aimAt(CRICKET_NUMBERS[k]);
  }
  const k = CRICKET_NUMBERS.findIndex((_, j) => mine[j] < 3);
  return aimAt(k >= 0 ? CRICKET_NUMBERS[k] : 20);
}

function aimAt(n: number): Score {
  return n === 25 ? makeScore(25, 2) : makeScore(n, 3);
}
