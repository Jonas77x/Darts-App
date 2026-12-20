/**
 * Replaying a whole match is the most expensive thing the overview screens do,
 * and it runs again whenever anyone throws a dart anywhere (the game list
 * changes). A finished match never changes, so its replay and stats are kept.
 */
import { matchStats, type PlayerStats } from "./stats";
import { playMatch, type MatchState, type Turn, type X01Settings } from "./x01";

type Replayable = { id?: string; settings: X01Settings; players: string[]; turns: Turn[]; starter: number; result?: unknown; finishedAt?: number | null };

const cache = new Map<string, { state: MatchState; stats: PlayerStats[] | null }>();
const MAX = 2000;

function entry(g: Replayable) {
  const done = !!g.result && !!g.id;
  const key = `${g.id}|${g.turns.length}|${g.finishedAt ?? 0}`;
  if (done) {
    const hit = cache.get(key);
    if (hit) return hit;
  }
  const e = { state: playMatch(g.settings, g.players.length, g.turns, g.starter), stats: null as PlayerStats[] | null };
  if (done) {
    if (cache.size >= MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, e);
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
