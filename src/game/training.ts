/**
 * Training analysis: where a player's darts land, how they score, how they
 * finish, and practical tips from that. Built from all X01 games where the
 * darts were entered one by one.
 */
import { replay, statsOf } from "@/game/replay";
import { SEGMENTS, type Score } from "@/vision/board";
import { addStats, average, checkoutRate, emptyStats, first9, type PlayerStats } from "./stats";
import { oneDartFinish, type MatchState, type X01Settings, type Turn } from "./x01";

export type GameLike = { players: string[]; settings: X01Settings; turns: Turn[]; starter: number; finishedAt: number | null; createdAt: number; mode?: string };

export type DoubleRow = { target: number; attempts: number; hits: number };

export type Analysis = {
  darts: number;
  games: number;
  stats: PlayerStats;
  /** Darts per field, key "segment-multiplier" (0-0 = miss). */
  fields: Map<string, number>;
  /** The bed the player scores on (20 or 19) and how darts aimed there spread. */
  bed: { target: 20 | 19; darts: number; treble: number; single: number; left: number; right: number; other: number; leftField: number; rightField: number };
  doubles: DoubleRow[];
  /** Darts at a double that missed the board. */
  doubleMissesOut: number;
  /** Turns that left an odd number of 40 or less (double out). */
  oddLeaves: number;
  leaves: number;
  /** Average per game, oldest first (last 12). */
  trend: number[];
};

export const fieldKey = (s: Score) => `${s.segment}-${s.multiplier}`;

function neighbours(n: number): [number, number] {
  const i = SEGMENTS.indexOf(n as (typeof SEGMENTS)[number]);
  // Seen from the player: for the 20 at the top, the next field clockwise (1) is on the right.
  return [SEGMENTS[(i + 19) % 20], SEGMENTS[(i + 1) % 20]];
}

export function analyse(games: GameLike[], player: string): Analysis {
  const fields = new Map<string, number>();
  let stats = emptyStats();
  const doubles = new Map<number, DoubleRow>();
  let doubleMissesOut = 0;
  let oddLeaves = 0;
  let leaves = 0;
  let darts = 0;
  let nGames = 0;
  const scoring: Score[] = [];
  const trend: { at: number; avg: number }[] = [];

  for (const g of games) {
    if (g.mode && g.mode !== "x01") continue;
    const idx = g.players.indexOf(player);
    if (idx < 0 || g.turns.length === 0) continue;
    const m: MatchState = replay(g);
    const st = statsOf(g)[idx];
    if (st.darts === 0) continue;
    nGames++;
    stats = addStats(stats, st);
    trend.push({ at: g.finishedAt ?? g.createdAt, avg: average(st) });
    const out = g.settings.out;
    for (const leg of m.legs)
      for (const t of leg.turns) {
        if (t.player !== idx || t.turn.kind !== "darts") continue;
        let rem = t.remainingBefore;
        for (const d of t.turn.darts.slice(0, t.dartsThrown)) {
          darts++;
          fields.set(fieldKey(d), (fields.get(fieldKey(d)) ?? 0) + 1);
          if (rem >= 100) scoring.push(d);
          if (out === "double" && oneDartFinish(rem, "double")) {
            const target = rem === 50 ? 25 : rem / 2;
            const row = doubles.get(target) ?? { target, attempts: 0, hits: 0 };
            row.attempts++;
            if (d.segment === target && d.multiplier === 2) row.hits++;
            else if (d.segment === 0) doubleMissesOut++;
            doubles.set(target, row);
          }
          rem -= d.points;
        }
        if (!t.bust && !t.checkout && out === "double" && t.remainingAfter <= 40 && t.remainingAfter > 1) {
          leaves++;
          if (t.remainingAfter % 2 === 1) oddLeaves++;
        }
      }
  }

  const bedOf = (n: number) => {
    const [l, r] = neighbours(n);
    return scoring.filter((d) => d.segment === n || d.segment === l || d.segment === r).length;
  };
  const target: 20 | 19 = bedOf(19) > bedOf(20) ? 19 : 20;
  const [l, r] = neighbours(target);
  const bed = {
    target,
    darts: scoring.length,
    treble: scoring.filter((d) => d.segment === target && d.multiplier === 3).length,
    single: scoring.filter((d) => d.segment === target && d.multiplier !== 3).length,
    left: scoring.filter((d) => d.segment === l).length,
    right: scoring.filter((d) => d.segment === r).length,
    other: 0,
    leftField: l,
    rightField: r,
  };
  bed.other = bed.darts - bed.treble - bed.single - bed.left - bed.right;

  return {
    darts,
    games: nGames,
    stats,
    fields,
    bed,
    doubles: [...doubles.values()].sort((a, b) => b.attempts - a.attempts),
    doubleMissesOut,
    oddLeaves,
    leaves,
    trend: trend.sort((a, b) => a.at - b.at).slice(-12).map((x) => x.avg),
  };
}

export type Tip = { title: string; text: string; drill?: "bobs27" | "score99" | "doubles" | "nine" };

const pct = (x: number) => `${Math.round(x * 100)} %`;

/** Practical tips from the numbers. The most useful come first; at most five. */
export function tips(a: Analysis): Tip[] {
  const out: Tip[] = [];
  const avg = average(a.stats);
  const f9 = first9(a.stats);
  const co = checkoutRate(a.stats);
  const b = a.bed;

  if (a.darts < 30) {
    return [{ title: "Erst mal werfen", text: "Für eine Auswertung brauche ich ein paar Spiele mit einzeln eingetippten Darts. Spiel 2 bis 3 Matches oder eine Übung, dann siehst du hier deine Stärken und Schwächen." }];
  }

  if (b.darts >= 30) {
    const side = b.left > b.right * 1.6 && b.left / b.darts > 0.12 ? "left" : b.right > b.left * 1.6 && b.right / b.darts > 0.12 ? "right" : null;
    if (side) {
      const field = side === "left" ? b.leftField : b.rightField;
      out.push({
        title: `Deine Darts ziehen zur ${field}`,
        text: `${pct((side === "left" ? b.left : b.right) / b.darts)} deiner Scoring-Darts landen in der ${field}. Meist kommt das aus dem Handgelenk oder einem Ellbogen, der beim Wurf wandert. Profi-Tipp: Ellbogen ruhig halten, nur den Unterarm nach vorne bewegen und die Hand nach dem Wurf noch kurz Richtung Ziel zeigen lassen.`,
        drill: "score99",
      });
    }
    if (b.target === 20 && b.left + b.right > b.treble + b.single && avg < 70) {
      out.push({
        title: "Probier mal die 19",
        text: "Neben der 20 liegen 1 und 5, neben der 19 liegen 7 und 3. Wenn deine Darts oft danebengehen, verlierst du an der 19 weniger Punkte. Viele Profis wechseln auf die 19, wenn die 20 blockiert ist oder nicht läuft.",
      });
    }
    if (b.treble / b.darts < 0.05 && avg >= 35) {
      out.push({ title: "Gruppiere auf die Triple", text: `Nur ${pct(b.treble / b.darts)} Triple-${b.target}. Profi-Tipp: Nicht auf das ganze Feld zielen, sondern auf einen Punkt in der Triple, und den Stand nie ändern. Ein fester Wurfablauf ist wichtiger als Kraft.`, drill: "score99" });
    }
  }

  if (a.stats.checkoutAttempts >= 10 && co < 0.25) {
    const weak = a.doubles.filter((d) => d.attempts >= 4).sort((x, y) => x.hits / x.attempts - y.hits / y.attempts)[0];
    out.push({
      title: "Doppel trainieren",
      text: `Deine Checkout-Quote liegt bei ${pct(co)}.${weak ? ` Am schwersten fällt dir ${weak.target === 25 ? "das Bull" : `D${weak.target}`} (${weak.hits} von ${weak.attempts}).` : ""} Profi-Tipp: Bleib auf einer Seite, die sich teilt: D16 → D8 → D4. Wer D16 verfehlt und die 8 trifft, hat gleich wieder ein Doppel.`,
      drill: "bobs27",
    });
  }
  if (a.doubleMissesOut >= 5 && a.doubleMissesOut / Math.max(1, a.stats.checkoutAttempts) > 0.3) {
    out.push({ title: "Zu oft außerhalb beim Doppel", text: "Viele deiner Darts auf das Doppel landen neben der Scheibe. Profi-Tipp: Ziel auf die Innenkante des Doppels. Lieber eine Single treffen und weiter finishen als ganz daneben.", drill: "doubles" });
  }
  if (a.leaves >= 8 && a.oddLeaves / a.leaves > 0.35) {
    out.push({ title: "Lass gerade Reste stehen", text: `Bei ${pct(a.oddLeaves / a.leaves)} deiner Aufnahmen bleibt ein ungerader Rest unter 41. Dann brauchst du erst einen Dart zum Stellen. Profi-Tipp: Rechne im letzten Scoring-Dart mit und lass 32, 40, 36 oder 16 stehen.` });
  }
  const legs = Math.max(1, a.stats.legsPlayed);
  if (a.stats.busts / legs > 0.6) {
    out.push({ title: "Weniger überwerfen", text: "Du überwirfst dich oft. Schau vor dem Wurf auf den Checkout-Vorschlag in den Dart-Feldern und spiel lieber einen sicheren Setup-Dart als einen riskanten Finish-Versuch." });
  }
  if (a.stats.first9Darts >= 30 && f9 - avg > 12) {
    out.push({ title: "Stark gestartet, dann nachgelassen", text: `Dein First-9-Average (${f9.toFixed(1)}) ist viel höher als dein Gesamt-Average (${avg.toFixed(1)}). Das Scoring passt, der Weg zum Doppel kostet Punkte. Profi-Tipp: Übe Restwerte zwischen 60 und 100 gezielt, damit du in zwei Aufnahmen fertig wirst.`, drill: "nine" });
  }
  if (out.length < 2) {
    if (avg < 40) out.push({ title: "Erst Konstanz, dann Punkte", text: "Profi-Tipp: Gleicher Stand, gleicher Griff, gleicher Ablauf bei jedem Dart. Stell den vorderen Fuß immer an dieselbe Stelle und zähl beim Ausholen innerlich mit." });
    else if (avg < 60) out.push({ title: "Mehr Darts in die 20", text: "Dein Grundniveau passt. Jetzt zählt die Gruppierung: 99 Darts auf die 20 zeigen dir schnell, ob du gleichmäßig wirfst.", drill: "score99" });
    else out.push({ title: "Die Doppel entscheiden", text: "Auf deinem Niveau gewinnt, wer die Doppel trifft. Bob's 27 ist die Übung, mit der viele Spieler ihre Doppel trainieren.", drill: "bobs27" });
  }
  return out.slice(0, 5);
}

export { average, first9, checkoutRate };
