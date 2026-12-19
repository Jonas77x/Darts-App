/**
 * Other games than X01: Cricket, Around the Clock and Shanghai.
 *
 * Like X01 a match is only its list of turns (single darts). Everything else
 * is folded from it, so undo and corrections work the same way. Each game is
 * a small leg engine that takes one dart at a time; playMode() runs the
 * legs, the order of throwing and the match.
 */
import { makeScore, type Score } from "@/vision/board";
import type { Dart, Turn } from "./x01";

export type GameMode = "x01" | "cricket" | "atc" | "shanghai";

export type ModeOptions = {
  /** Around the Clock: a double moves two fields on, a triple three. */
  atcMulti?: boolean;
  /** Shanghai: number of rounds (fields 1 to n). */
  shanghaiRounds?: number;
};

export const MODE_LABEL: Record<GameMode, string> = {
  x01: "X01",
  cricket: "Cricket",
  atc: "Around the Clock",
  shanghai: "Shanghai",
};

export const MODE_INFO: Record<Exclude<GameMode, "x01">, string> = {
  cricket: "15 bis 20 und Bull je dreimal treffen, dann gibt es Punkte, solange der Gegner die Zahl noch offen hat. Wer alles zu hat und vorne liegt, gewinnt.",
  atc: "Der Reihe nach 1 bis 20 und zum Schluss Bull treffen. Wer zuerst durch ist, gewinnt.",
  shanghai: "Jede Runde ein Feld (Runde 1 = die 1). Punkte = Treffer mal Zahl. Single, Double und Triple in einer Aufnahme ist ein Shanghai und gewinnt sofort.",
};

export const CRICKET_NUMBERS = [20, 19, 18, 17, 16, 15, 25] as const;
export const ATC_TARGETS = [...Array.from({ length: 20 }, (_, i) => i + 1), 25];

export type CricketLeg = { kind: "cricket"; marks: number[][]; score: number[] };
export type AtcLeg = { kind: "atc"; progress: number[] };
export type ShanghaiLeg = { kind: "shanghai"; score: number[]; turnsDone: number[]; rounds: number };
export type LegState = CricketLeg | AtcLeg | ShanghaiLeg;

export type ModeTurn = { player: number; index: number; darts: Dart[]; open: boolean; shanghai: boolean };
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
  return { kind: "shanghai", score: zeros(), turnsDone: zeros(), rounds: opts.shanghaiRounds ?? 7 };
}

/** Field a player has to hit next in Around the Clock (25 = Bull), or null when done. */
export function atcTarget(progress: number): number | null {
  return progress < ATC_TARGETS.length ? ATC_TARGETS[progress] : null;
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
  const step = opts.atcMulti && target !== 25 ? d.multiplier : 1;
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
    const used: Dart[] = [];
    for (const d of darts) {
      used.push(d);
      if (s.kind === "cricket") {
        s = cricketDart(s, player, d);
        legWinner = cricketWinner(s);
      } else if (s.kind === "atc") {
        s = atcDart(s, player, d, opts);
        if (s.progress[player] >= ATC_TARGETS.length) legWinner = player;
      } else {
        s = shanghaiDart(s, player, d);
      }
      if (legWinner !== null) break;
    }
    let shanghai = false;
    const complete = used.length === 3 || legWinner !== null || t.kind === "total";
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
    leg.state = s;
    leg.turns.push({ player, index: i, darts: used, open: i === turns.length - 1 && !complete, shanghai });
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

/** Where a bot aims in these games. */
export function modeAim(m: ModeMatch, opts: ModeOptions): Score {
  const p = m.current ?? 0;
  const s = m.leg;
  if (s.kind === "atc") {
    const target = atcTarget(s.progress[p]) ?? 25;
    if (target === 25) return makeScore(25, 1);
    return makeScore(target, opts.atcMulti ? 3 : 1);
  }
  if (s.kind === "shanghai") return makeScore(shanghaiTarget(s.turnsDone[p]), 3);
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
