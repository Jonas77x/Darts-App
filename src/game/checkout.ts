/**
 * Checkout suggestions ("Checkout: T20 T19 D12"). Double out follows the chart
 * of dartcoach.de (Jonas' choice): leave a double that can be halved often
 * (D16, D8, D20 ...) and aim so that the single still leaves a finish.
 * The other out modes, and what the chart does not cover, are computed.
 */
import { makeScore, type Score } from "@/vision/board";
import type { OutMode } from "./x01";

/**
 * Two charts to choose from. "pro" takes the best double and relies on hitting
 * the field. "amateur" takes the ways dartcoach.de names for players who miss
 * more often: a dart in the field next to it should neither bust nor leave a
 * dead end. Calculated with the spread of amateurs (20 to 50 mm), the two charts
 * are close: most of these ways save a little, none costs noticeably more.
 */
export type CheckoutLevel = "amateur" | "pro";

/** With three darts in hand. Even numbers up to 40 are just their double. */
const THREE_DARTS = `
  170 T20 T20 Bull, 167 T20 T19 Bull, 164 T20 T18 Bull, 161 T20 T17 Bull, 160 T20 T20 D20,
  158 T20 T20 D19, 157 T20 T19 D20, 156 T20 T20 D18, 155 T20 T19 D19, 154 T20 T18 D20,
  153 T20 T19 D18, 152 T20 T20 D16, 151 T20 T17 D20, 150 T20 T18 D18, 149 T20 T19 D16,
  148 T20 T16 D20, 147 T20 T17 D18, 146 T19 T19 D16, 145 T19 T20 D14, 144 T20 T20 D12,
  143 T20 T17 D16, 142 T18 T20 D14, 141 T20 T19 D12, 140 T20 T20 D10, 139 T19 T14 D20,
  138 T20 T18 D12, 137 T20 T15 D16, 136 T20 T20 D8, 135 Bull T15 D20, 134 T20 T14 D16,
  133 T20 T11 D20, 132 Bull T14 D20, 131 T20 T13 D16, 130 T20 T20 D5, 129 T19 T16 D12,
  128 T18 T14 D16, 127 T20 T17 D8, 126 T19 T19 D6, 125 Bull T17 D12, 124 T20 T16 D8,
  123 T19 T16 D9, 122 T18 T18 D7, 121 T20 T11 D14, 120 T20 20 D20, 119 T19 T12 D13,
  118 T20 18 D20, 117 T20 17 D20, 116 T20 16 D20, 115 T20 15 D20, 114 T20 14 D20,
  113 T19 16 D20, 112 T20 12 D20, 111 T20 11 D20, 110 T20 10 D20, 109 T20 9 D20,
  108 T20 16 D16, 107 T19 18 D16, 106 T20 14 D16, 105 T20 13 D16, 104 T18 18 D16,
  103 T19 14 D16, 102 T20 10 D16, 101 T20 9 D16, 100 T20 D20, 99 T19 10 D16,
  98 T20 D19, 97 T19 D20, 96 T20 D18, 95 T19 D19, 94 T18 D20, 93 T19 D18, 92 T20 D16,
  91 T17 D20, 90 T20 D15, 89 T19 D16, 88 T20 D14, 87 T17 D18, 86 T18 D16, 85 T15 D20,
  84 T20 D12, 83 T17 D16, 82 Bull D16, 81 T19 D12, 80 T20 D10, 79 T19 D11, 78 T18 D12,
  77 T19 D10, 76 T20 D8, 75 T17 D12, 74 T14 D16, 73 T19 D8, 72 T16 D12, 71 T13 D16,
  70 T18 D8, 69 T15 D12, 68 T20 D4, 67 T17 D8, 66 T10 D18, 65 T11 D16, 64 T16 D8,
  63 T13 D12, 62 T10 D16, 61 T15 D8, 60 20 D20, 59 19 D20, 58 18 D20, 57 17 D20,
  56 16 D20, 55 15 D20, 54 14 D20, 53 13 D20, 52 12 D20, 51 19 D16, 50 18 D16, 49 9 D20,
  48 16 D16, 47 15 D16, 46 14 D16, 45 13 D16, 44 12 D16, 43 11 D16, 42 10 D16, 41 9 D16,
  39 7 D16, 37 5 D16, 35 3 D16, 33 1 D16, 31 15 D8, 29 13 D8, 27 11 D8, 25 9 D8, 23 7 D8,
  21 5 D8, 19 3 D8, 17 1 D8, 15 7 D4, 13 5 D4, 11 3 D4, 9 1 D4, 7 3 D2, 5 1 D2, 3 1 D1`;

/**
 * With two darts, where that differs. Between 61 and 70 the single has to leave
 * the Bull (50), the only way to still finish in this visit.
 */
const TWO_DARTS = `
  110 T20 Bull, 107 T19 Bull, 104 T18 Bull, 101 T17 Bull, 90 T18 D18, 82 T14 D20,
  80 T16 D16, 79 T13 D20, 77 T15 D16, 73 T11 D20, 70 T20 D5, 69 T19 D6, 68 T18 D7,
  66 T16 D9, 65 T15 D10, 64 T14 D11, 62 T12 D13, 61 T11 D14`;

/** Where amateurs do better with another way, with three and (if it takes no more) with two darts. */
const AMATEUR = `
  135 T20 T17 D12, 132 T20 T16 D12, 107 T19 10 D20, 106 T20 10 D18, 104 T19 7 D20, 103 T19 10 D18,
  82 T14 D20, 50 10 D20, 47 7 D20, 46 10 D18, 43 3 D20, 33 17 D8, 31 19 D6, 27 19 D4,
  21 13 D4, 19 11 D4, 17 9 D4`;

/** Too much for the darts left in this visit: score well and leave a good double, rather than open with the Bull. */
const SETUP = "135 T20 T17 D12, 132 T20 T16 D12, 125 T20 25 D20, 119 T20 19 D20";

function chart(text: string): Map<number, Score[]> {
  return new Map(
    text.split(",").map((row) => {
      const [rest, ...way] = row.trim().split(/\s+/);
      return [Number(rest), way.map(field)];
    }),
  );
}

function field(label: string): Score {
  if (label === "Bull") return makeScore(25, 2);
  const m = label.startsWith("T") ? 3 : label.startsWith("D") ? 2 : 1;
  return makeScore(Number(m === 1 ? label : label.slice(1)), m);
}

const THREE: Record<CheckoutLevel, Map<number, Score[]>> = {
  pro: chart(THREE_DARTS),
  amateur: new Map([...chart(THREE_DARTS), ...chart(AMATEUR)]),
};
const two = (three: Map<number, Score[]>) => new Map([...[...three].filter(([, way]) => way.length <= 2), ...chart(TWO_DARTS)]);
const TWO: Record<CheckoutLevel, Map<number, Score[]>> = { pro: two(THREE.pro), amateur: two(THREE.amateur) };
const CHART_SETUP = chart(SETUP);

/** The chart's way out, if it has one for these darts. */
function charted(remaining: number, dartsLeft: number, level: CheckoutLevel): Score[] | null {
  return (dartsLeft >= 3 ? THREE[level] : dartsLeft === 2 ? TWO[level] : null)?.get(remaining) ?? null;
}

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
export function suggestCheckout(remaining: number, dartsLeft: number, out: OutMode = "double", level: CheckoutLevel = "pro"): Score[] | null {
  const way = out === "single" ? null : charted(remaining, dartsLeft, level);
  if (way && out === "double") return way;
  const short = computeCheckout(remaining, dartsLeft, out);
  // Master out may also end on a treble, which can save a dart.
  return way && (!short || way.length <= short.length) ? way : short;
}

function computeCheckout(remaining: number, dartsLeft: number, out: OutMode): Score[] | null {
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
 * What to throw at with the darts left in this visit: the way out, or, if it
 * needs more darts than that, a start that leaves a good double. `thrown` are
 * the darts of this visit so far: while they follow the way suggested at its
 * start, that way stays, instead of jumping to another one after a hit.
 */
export function nextDarts(remaining: number, dartsLeft: number, out: OutMode = "double", thrown: Score[] = [], level: CheckoutLevel = "pro"): Score[] | null {
  if (thrown.length > 0 && thrown.length + dartsLeft === 3) {
    const plan = suggestCheckout(remaining + thrown.reduce((s, d) => s + d.points, 0), 3, out, level);
    if (plan && plan.length > thrown.length && thrown.every((d, i) => d.label === plan[i].label)) return plan.slice(thrown.length);
  }
  const way = suggestCheckout(remaining, dartsLeft, out, level);
  if (way) return way;
  const start = (out === "double" && dartsLeft < 3 ? CHART_SETUP.get(remaining) : null) ?? suggestCheckout(remaining, 3, out, level);
  return start?.slice(0, dartsLeft) ?? null;
}

export function checkoutLabel(remaining: number, dartsLeft: number, out: OutMode = "double", level: CheckoutLevel = "pro"): string | null {
  const c = suggestCheckout(remaining, dartsLeft, out, level);
  return c ? c.map((d) => d.label).join(" ") : null;
}
