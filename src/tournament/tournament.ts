/**
 * Tournament formats: knockout (K.-o.), groups followed by knockout, and
 * round robin (Jeder gegen Jeden). Freer set-ups (not everyone meets, decision
 * matches before the knockout, best third-placed ...) are built in plan.ts
 * from the same match slots.
 *
 * A tournament is a fixed list of match slots created at the start. Who plays
 * in a slot is resolved from results: a slot can name a player directly, the
 * winner or loser of an earlier match, or a place in a group table. Results are the
 * only thing that changes during the evening, so the whole bracket can always
 * be rebuilt from (structure + results).
 */

export type Format = "ko" | "groups_ko" | "round_robin";

export type Source =
  | { kind: "player"; id: string }
  | { kind: "winner"; match: string }
  | { kind: "loser"; match: string }
  | { kind: "group"; group: string; rank: number }
  /** Best players of the same rank across all groups: rank 3, place 1 = the best third-placed player. */
  | { kind: "wild"; rank: number; place: number }
  | { kind: "bye" };

/** "playin": decision match for a place in the knockout. "third": match for 3rd place. */
export type Stage = "group" | "playin" | "ko" | "third";

export type MatchSlot = {
  id: string;
  stage: Stage;
  /** Group stage: round of the group schedule. KO: 0 = first round. Match for 3rd place: round of the final. */
  round: number;
  /** Order inside the round (bracket position). */
  order: number;
  group?: string;
  a: Source;
  b: Source;
};

export type Structure = {
  format: Format;
  players: string[];
  matches: MatchSlot[];
  /** KO: number of rounds. */
  koRounds: number;
  groups: Record<string, string[]>;
};

export type Result = { winner: string; legsA: number; legsB: number; walkover?: boolean };

export type ResolvedMatch = MatchSlot & {
  playerA: string | null;
  playerB: string | null;
  /** Both players known, not played yet. */
  ready: boolean;
  result: Result | null;
  label: string;
};

export type GroupRow = { player: string; played: number; won: number; lost: number; legsFor: number; legsAgainst: number; points: number };

// ---------- helpers ----------

/** Deterministic random numbers (mulberry32), so a draw can be repeated from its seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], seed: number): T[] {
  const r = rng(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Standard bracket order of seeds for a bracket of `size` (1 v 8, 4 v 5, 2 v 7, 3 v 6 ...). */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

export function roundName(roundsLeft: number): string {
  if (roundsLeft === 1) return "Finale";
  if (roundsLeft === 2) return "Halbfinale";
  if (roundsLeft === 3) return "Viertelfinale";
  if (roundsLeft === 4) return "Achtelfinale";
  return `Runde ${roundsLeft}`;
}

/** Name of a match outside the groups. */
export function stageName(m: { stage: Stage; round: number }, koRounds: number): string {
  if (m.stage === "playin") return "Entscheidungsspiel";
  if (m.stage === "third") return "Spiel um Platz 3";
  return roundName(koRounds - m.round);
}

/** Round robin rounds by the circle method; null = sits out. */
export function roundRobinRounds(players: string[]): [string, string][][] {
  const list: (string | null)[] = [...players];
  if (list.length % 2 === 1) list.push(null);
  const n = list.length;
  const rounds: [string, string][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const round: [string, string][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = list[i];
      const b = list[n - 1 - i];
      if (a !== null && b !== null) round.push(r % 2 === 0 ? [a, b] : [b, a]);
    }
    rounds.push(round);
    // rotate everything but the first
    list.splice(1, 0, list.pop()!);
  }
  return rounds;
}

// ---------- building ----------

export function koBracket(seeds: Source[], prefix = "ko"): { matches: MatchSlot[]; rounds: number } {
  let size = 2;
  while (size < seeds.length) size *= 2;
  const rounds = Math.log2(size);
  const order = seedOrder(size);
  const matches: MatchSlot[] = [];
  let prev: string[] = [];
  for (let i = 0; i < size / 2; i++) {
    const sa = order[2 * i];
    const sb = order[2 * i + 1];
    const id = `${prefix}-0-${i}`;
    matches.push({
      id,
      stage: "ko",
      round: 0,
      order: i,
      a: sa <= seeds.length ? seeds[sa - 1] : { kind: "bye" },
      b: sb <= seeds.length ? seeds[sb - 1] : { kind: "bye" },
    });
    prev.push(id);
  }
  for (let r = 1; r < rounds; r++) {
    const next: string[] = [];
    for (let i = 0; i < prev.length / 2; i++) {
      const id = `${prefix}-${r}-${i}`;
      matches.push({ id, stage: "ko", round: r, order: i, a: { kind: "winner", match: prev[2 * i] }, b: { kind: "winner", match: prev[2 * i + 1] } });
      next.push(id);
    }
    prev = next;
  }
  return { matches, rounds };
}

export type BuildOptions = {
  format: Format;
  /** Players in seeding order (best first). Shuffle before for a random draw. */
  players: string[];
  /** groups_ko: number of groups (default: groups of about 4). */
  groups?: number;
  /** groups_ko: how many per group go through (default 2). */
  advance?: number;
};

export function buildStructure(o: BuildOptions): Structure {
  const players = [...o.players];
  if (players.length < 2) throw new Error("Mindestens 2 Spieler");
  if (o.format === "ko") {
    const { matches, rounds } = koBracket(players.map((id) => ({ kind: "player", id }) as Source));
    return { format: "ko", players, matches, koRounds: rounds, groups: {} };
  }
  if (o.format === "round_robin") {
    const matches: MatchSlot[] = [];
    roundRobinRounds(players).forEach((round, r) =>
      round.forEach(([a, b], i) => matches.push({ id: `rr-${r}-${i}`, stage: "group", round: r, order: i, group: "A", a: { kind: "player", id: a }, b: { kind: "player", id: b } })),
    );
    return { format: "round_robin", players, matches, koRounds: 0, groups: { A: players } };
  }
  // groups + KO
  const g = Math.max(2, o.groups ?? Math.max(2, Math.round(players.length / 4)));
  const advance = Math.max(1, o.advance ?? 2);
  const groups = dealGroups(players, g);
  const names = Object.keys(groups);
  if (Object.values(groups).some((l) => l.length < advance)) throw new Error("Zu wenige Spieler für diese Gruppen");
  const matches: MatchSlot[] = [];
  for (const n of names) {
    roundRobinRounds(groups[n]).forEach((round, r) =>
      round.forEach(([a, b], i) => matches.push({ id: `g${n}-${r}-${i}`, stage: "group", round: r, order: i, group: n, a: { kind: "player", id: a }, b: { kind: "player", id: b } })),
    );
  }
  // KO seeds: all group winners first, then all runners-up (reversed so A1 meets B2), ...
  const seeds: Source[] = [];
  for (let rank = 1; rank <= advance; rank++) {
    const order = rank % 2 === 1 ? names : [...names].reverse();
    for (const n of order) seeds.push({ kind: "group", group: n, rank });
  }
  const ko = koBracket(seeds);
  avoidGroupRematches(ko.matches.filter((m) => m.round === 0));
  return { format: "groups_ko", players, matches: [...matches, ...ko.matches], koRounds: ko.rounds, groups };
}

/** Deal players into g groups by seeding in snake order: A B C C B A A B C ... */
export function dealGroups(players: string[], g: number): Record<string, string[]> {
  const names = Array.from({ length: g }, (_, i) => String.fromCharCode(65 + i));
  const groups: Record<string, string[]> = Object.fromEntries(names.map((n) => [n, [] as string[]]));
  players.forEach((p, i) => {
    const lap = Math.floor(i / g);
    const pos = i % g;
    groups[names[lap % 2 === 0 ? pos : g - 1 - pos]].push(p);
  });
  return groups;
}

/** Two players from the same group should not meet again in the first KO round: swap the lower seeds where they would. */
export function avoidGroupRematches(first: MatchSlot[]) {
  const groupOf = (src: Source) => (src.kind === "group" ? src.group : null);
  const clash = (m: MatchSlot) => groupOf(m.a) !== null && groupOf(m.a) === groupOf(m.b);
  for (const m of first) {
    if (!clash(m)) continue;
    // Prefer a swap partner whose lower seed has the same rank, so the bracket stays fair.
    const candidates = first
      .filter((o) => o !== m && o.b.kind === "group")
      .sort((x, y) => Number(x.b.kind === "group" && m.b.kind === "group" && x.b.rank !== m.b.rank) - Number(y.b.kind === "group" && m.b.kind === "group" && y.b.rank !== m.b.rank));
    for (const o of candidates) {
      [m.b, o.b] = [o.b, m.b];
      if (!clash(m) && !clash(o)) break;
      [m.b, o.b] = [o.b, m.b];
    }
  }
}

// ---------- resolving ----------

export function groupTable(structure: Structure, results: Record<string, Result>, group: string): GroupRow[] {
  const rows = new Map<string, GroupRow>();
  for (const p of structure.groups[group] ?? []) rows.set(p, { player: p, played: 0, won: 0, lost: 0, legsFor: 0, legsAgainst: 0, points: 0 });
  for (const m of structure.matches) {
    if (m.stage !== "group" || m.group !== group) continue;
    const r = results[m.id];
    if (!r || m.a.kind !== "player" || m.b.kind !== "player") continue;
    const a = rows.get(m.a.id)!;
    const b = rows.get(m.b.id)!;
    a.played++;
    b.played++;
    a.legsFor += r.legsA;
    a.legsAgainst += r.legsB;
    b.legsFor += r.legsB;
    b.legsAgainst += r.legsA;
    const [w, l] = r.winner === a.player ? [a, b] : [b, a];
    w.won++;
    w.points += 2;
    l.lost++;
  }
  const duel = duelWins(structure, results, group, [...rows.values()]);
  return [...rows.values()].sort(
    (x, y) =>
      compareRows(x, y) ||
      duel.get(y.player)! - duel.get(x.player)! ||
      structure.players.indexOf(x.player) - structure.players.indexOf(y.player),
  );
}

/** Points, then leg difference, then legs won. 0 = level on all of them. */
function compareRows(x: GroupRow, y: GroupRow): number {
  return y.points - x.points || y.legsFor - y.legsAgainst - (x.legsFor - x.legsAgainst) || y.legsFor - x.legsFor;
}

/** Wins of each player in the matches against those who are level with them (three can beat each other in a circle). */
function duelWins(structure: Structure, results: Record<string, Result>, group: string, rows: GroupRow[]): Map<string, number> {
  const byId = new Map(rows.map((r) => [r.player, r]));
  const wins = new Map(rows.map((r) => [r.player, 0]));
  for (const m of structure.matches) {
    const r = results[m.id];
    if (m.stage !== "group" || m.group !== group || !r || m.a.kind !== "player" || m.b.kind !== "player") continue;
    if (compareRows(byId.get(m.a.id)!, byId.get(m.b.id)!) === 0) wins.set(r.winner, wins.get(r.winner)! + 1);
  }
  return wins;
}

/**
 * Players of a finished group whose order only the draw decided, because they
 * are level on points, legs and the matches against each other.
 */
export function drawnOrder(structure: Structure, results: Record<string, Result>, group: string): string[][] {
  if (!groupStageDone(structure, results, group)) return [];
  const rows = groupTable(structure, results, group);
  const duel = duelWins(structure, results, group, rows);
  const level: GroupRow[][] = [];
  for (const r of rows) {
    const last = level.at(-1);
    if (last && compareRows(last[0], r) === 0 && duel.get(last[0].player) === duel.get(r.player)) last.push(r);
    else level.push([r]);
  }
  return level.filter((l) => l.length > 1).map((l) => l.map((r) => r.player));
}

/** All players who finished their group on this rank, best first. Groups can differ in size, so it counts per match played. */
function acrossGroups(structure: Structure, results: Record<string, Result>, rank: number): string[] {
  const per = (n: number, row: GroupRow) => (row.played ? n / row.played : 0);
  return Object.keys(structure.groups)
    .map((g) => groupTable(structure, results, g)[rank - 1])
    .filter((row): row is GroupRow => !!row)
    .sort(
      (x, y) =>
        per(y.points, y) - per(x.points, x) ||
        per(y.legsFor - y.legsAgainst, y) - per(x.legsFor - x.legsAgainst, x) ||
        per(y.legsFor, y) - per(x.legsFor, x) ||
        structure.players.indexOf(x.player) - structure.players.indexOf(y.player),
    )
    .map((row) => row.player);
}

function groupStageDone(structure: Structure, results: Record<string, Result>, group: string): boolean {
  return structure.matches.every((m) => m.stage !== "group" || m.group !== group || results[m.id]);
}

export function resolve(structure: Structure, results: Record<string, Result>): ResolvedMatch[] {
  const byId = new Map<string, ResolvedMatch>();
  const out: ResolvedMatch[] = [];
  const tables = new Map<string, GroupRow[]>();
  const wild = new Map<number, string[]>();
  const oneGroup = Object.keys(structure.groups).length === 1;
  const who = (s: Source): string | null | "bye" => {
    if (s.kind === "player") return s.id;
    if (s.kind === "bye") return "bye";
    if (s.kind === "winner") {
      const m = byId.get(s.match);
      return m?.result ? m.result.winner : null;
    }
    if (s.kind === "loser") {
      const m = byId.get(s.match);
      if (!m?.result) return null;
      return m.result.winner === m.playerA ? m.playerB : m.playerA;
    }
    if (s.kind === "wild") {
      if (!Object.keys(structure.groups).every((g) => groupStageDone(structure, results, g))) return null;
      if (!wild.has(s.rank)) wild.set(s.rank, acrossGroups(structure, results, s.rank));
      return wild.get(s.rank)![s.place - 1] ?? null;
    }
    if (!groupStageDone(structure, results, s.group)) return null;
    if (!tables.has(s.group)) tables.set(s.group, groupTable(structure, results, s.group));
    return tables.get(s.group)![s.rank - 1]?.player ?? null;
  };
  for (const m of structure.matches) {
    const a = who(m.a);
    const b = who(m.b);
    let result = results[m.id] ?? null;
    // A bye: the other player goes through without playing.
    if (!result && (a === "bye" || b === "bye")) {
      const other = a === "bye" ? b : a;
      if (other && other !== "bye") result = { winner: other, legsA: 0, legsB: 0, walkover: true };
    }
    const playerA = a === "bye" ? null : a;
    const playerB = b === "bye" ? null : b;
    const label = m.stage === "group" ? (structure.format === "round_robin" ? `Runde ${m.round + 1}` : oneGroup ? "Gruppenspiel" : `Gruppe ${m.group}`) : stageName(m, structure.koRounds);
    const r: ResolvedMatch = { ...m, playerA, playerB, ready: !result && playerA !== null && playerB !== null, result, label };
    byId.set(m.id, r);
    out.push(r);
  }
  return out;
}

export function isFinished(structure: Structure, results: Record<string, Result>): boolean {
  return placements(structure, results) !== null;
}

/**
 * Final placement per player: 1 = winner, 2 = finalist, 3 = lost in a semi-final (shared),
 * 5 = lost in a quarter-final, ... Round robin: table position.
 * Null while the tournament is not finished.
 */
export function placements(structure: Structure, results: Record<string, Result>): Map<string, number> | null {
  const resolved = resolve(structure, results);
  if (resolved.some((m) => m.result === null && (m.playerA !== null || m.playerB !== null))) return null;
  const place = new Map<string, number>();
  if (structure.format === "round_robin") {
    groupTable(structure, results, "A").forEach((row, i) => place.set(row.player, i + 1));
    return place;
  }
  const ko = resolved.filter((m) => m.stage === "ko");
  const final = ko.find((m) => m.round === structure.koRounds - 1)!;
  place.set(final.result!.winner, 1);
  for (const m of ko) {
    if (!m.result || m.result.walkover) continue;
    const loser = m.result.winner === m.playerA ? m.playerB : m.playerA;
    if (!loser) continue;
    const roundsLeft = structure.koRounds - m.round; // 1 = final
    place.set(loser, roundsLeft === 1 ? 2 : 2 ** (roundsLeft - 1) + 1);
  }
  for (const m of resolved) {
    if (m.stage !== "third" || !m.result) continue;
    for (const p of [m.playerA, m.playerB]) if (p) place.set(p, p === m.result.winner ? 3 : 4);
  }
  let next = 2 ** structure.koRounds + 1;
  // One match short of the knockout: right behind everyone who made it.
  const missed = resolved.filter((m) => m.stage === "playin" && m.result).map((m) => (m.result!.winner === m.playerA ? m.playerB : m.playerA)).filter((p): p is string => !!p);
  for (const p of missed) place.set(p, next);
  next += missed.length;
  // Players out in the group stage: after everyone in the KO, by group position.
  if (structure.format === "groups_ko") {
    const tables = Object.keys(structure.groups).map((g) => groupTable(structure, results, g));
    const maxLen = Math.max(...tables.map((t) => t.length));
    for (let rank = 0; rank < maxLen; rank++) {
      const atRank = tables.map((t) => t[rank]?.player).filter((p): p is string => !!p && !place.has(p));
      for (const p of atRank) place.set(p, next);
      next += atRank.length;
    }
  }
  return place;
}

/** Points for winner, finalist and semi-finalists (place 3 and 4); everyone else 0. */
export type PointsRule = { win: number; final: number; semi: number };
export const DEFAULT_POINTS: PointsRule = { win: 5, final: 3, semi: 2 };

/** Season points for a placement: 5 / 3 / 2 / 0 unless the season says otherwise. */
export function seasonPoints(place: number, rule: PointsRule = DEFAULT_POINTS): number {
  if (place === 1) return rule.win;
  if (place === 2) return rule.final;
  if (place === 3 || place === 4) return rule.semi;
  return 0;
}
