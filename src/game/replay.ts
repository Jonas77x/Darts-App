/**
 * Replaying a whole match is the most expensive thing the overview screens do,
 * and it runs again whenever anyone throws a dart anywhere (the game list
 * changes). A finished match never changes, so its replay and stats are kept.
 */
import { matchStats, type PlayerStats } from "./stats";
import { playMatch, type MatchState, type Turn, type X01Settings } from "./x01";

type Replayable = { id?: string; settings: X01Settings; players: string[]; turns: Turn[]; starter: number; result?: unknown; finishedAt?: number | null };

const cache = new Map<string, { turns: Turn[]; starter: number; state: MatchState; stats: PlayerStats[] | null }>();
const MAX = 2000;

const same = (a: Turn[], b: Turn[]) => a === b || (a.length === b.length && JSON.stringify(a) === JSON.stringify(b));

function entry(g: Replayable) {
  const done = !!g.result && !!g.id;
  if (done) {
    const hit = cache.get(g.id!);
    // Corrected afterwards: play it again.
    if (hit && hit.starter === g.starter && same(hit.turns, g.turns)) {
      hit.turns = g.turns;
      return hit;
    }
  }
  const e = { turns: g.turns, starter: g.starter, state: playMatch(g.settings, g.players.length, g.turns, g.starter), stats: null as PlayerStats[] | null };
  if (done) {
    if (cache.size >= MAX) cache.delete(cache.keys().next().value!);
    cache.set(g.id!, e);
  }
  return e;
}

/** The replayed match (kept for finished matches). */
export function replay(g: Replayable): MatchState {
  return entry(g).state;
}

/** Stats per player (kept for finished matches). */
export function statsOf(g: Replayable): PlayerStats[] {
  const e = entry(g);
  return (e.stats ??= matchStats(e.state));
}
