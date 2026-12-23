/**
 * Checkout suggestions ("Checkout: T20 T19 D12"), computed instead of typed in,
 * so every out mode works and nothing can be mistyped.
 */
import { makeScore, type Score } from "@/vision/board";
import type { OutMode } from "./x01";

const SINGLES: Score[] = [...Array.from({ length: 20 }, (_, i) => makeScore(i + 1, 1)), makeScore(25, 1)];
const DOUBLES: Score[] = [...Array.from({ length: 20 }, (_, i) => makeScore(i + 1, 2)), makeScore(25, 2)];
const TREBLES: Score[] = Array.from({ length: 20 }, (_, i) => makeScore(i + 1, 3));
const ALL = [...TREBLES, ...SINGLES, ...DOUBLES];

/** Favourite doubles first (what players aim at). */
const DOUBLE_ORDER = [20, 16, 8, 18, 12, 10, 4, 6, 14, 2, 25, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1];

function finishCost(d: Score): number {
  const seg = d.segment;
  return DOUBLE_ORDER.indexOf(seg) * 0.35 + (d.multiplier === 3 ? 0.5 : 0);
}

function setupCost(d: Score): number {
  if (d.segment === 25) return d.multiplier === 2 ? 2.5 : 1.6;
  if (d.multiplier === 3) return 1 + (20 - d.segment) * 0.06;
  if (d.multiplier === 2) return 1.8;
  return 0.2 + (20 - d.segment) * 0.01;
}

function finishers(out: OutMode): Score[] {
  if (out === "double") return DOUBLES;
  if (out === "master") return [...DOUBLES, ...TREBLES];
  return ALL;
}

const cache = new Map<string, Score[] | null>();

/** Best way to finish `remaining` with at most `dartsLeft` darts, or null if impossible. */
export function suggestCheckout(remaining: number, dartsLeft: number, out: OutMode = "double"): Score[] | null {
  if (remaining <= 0 || dartsLeft <= 0 || remaining > 180) return null;
  const key = `${remaining}:${dartsLeft}:${out}`;
  if (cache.has(key)) return cache.get(key)!;
  const fin = finishers(out);
  let best: Score[] | null = null;
  let bestCost = Infinity;
  const consider = (combo: Score[]) => {
    const cost = combo.length * 10 + combo.slice(0, -1).reduce((s, d) => s + setupCost(d), 0) + finishCost(combo[combo.length - 1]);
    if (cost < bestCost) {
      bestCost = cost;
      best = combo;
    }
  };
  for (const f of fin) if (f.points === remaining) consider([f]);
  if (!best && dartsLeft >= 2) {
    for (const a of ALL) for (const f of fin) if (a.points + f.points === remaining) consider([a, f]);
  }
  if (!best && dartsLeft >= 3) {
    for (const a of ALL) {
      if (a.points >= remaining) continue;
      for (const b of ALL) {
        const rest = remaining - a.points - b.points;
        if (rest <= 0) continue;
        for (const f of fin) if (f.points === rest) consider([a, b, f]);
      }
    }
  }
  if (best) {
    // Highest setup dart first, as charts show it.
    const b = best as Score[];
    const head = b.slice(0, -1).sort((x, y) => y.points - x.points);
    best = [...head, b[b.length - 1]];
  }
  cache.set(key, best);
  return best;
}

/**
 * What to throw at with the darts left in this turn: the way out, or, if it
 * needs more darts than that, the start of the way out with three.
 */
export function nextDarts(remaining: number, dartsLeft: number, out: OutMode = "double"): Score[] | null {
  return suggestCheckout(remaining, dartsLeft, out) ?? suggestCheckout(remaining, 3, out)?.slice(0, dartsLeft) ?? null;
}

export function checkoutLabel(remaining: number, dartsLeft: number, out: OutMode = "double"): string | null {
  const c = suggestCheckout(remaining, dartsLeft, out);
  return c ? c.map((d) => d.label).join(" ") : null;
}
