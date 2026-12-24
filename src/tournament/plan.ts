/**
 * Freely set up tournaments: a small plan (how many groups, how many matches
 * each, who goes through, decision matches ...) that becomes an ordinary
 * match list. The description field (describe.ts) turns text into such a plan.
 */
import { avoidGroupRematches, dealGroups, koBracket, roundName, roundRobinRounds, type MatchSlot, type Source, type Structure } from "./tournament";

export type Plan = {
  /** Number of groups; 0 = straight knockout. */
  groups: number;
  /** Group matches per player; null = everyone meets everyone. */
  games: number | null;
  /** How often everyone meets everyone (only when games is null). */
  meets: 1 | 2;
  /** Players in the knockout; 0 = the table decides. Straight knockout: not used. */
  ko: number;
  /** Decision matches for the last places in the knockout (8th v 9th ...). */
  playIns: number;
  /** Decision matches with fixed places, in every group (instead of playIns). */
  pairs?: [number, number][];
  /** Match for 3rd place. */
  third: boolean;
};

export const MAX_GROUPS = 8;
/** More than this many rounds of everyone against everyone is a typo, not a tournament. */
const MAX_CYCLES = 4;

/** Matches per player that work out for a group of n (everyone gets the same number). */
export function gamesFit(n: number, games: number): boolean {
  return games >= 1 && games <= MAX_CYCLES * (n - 1) && (n * games) % 2 === 0;
}

/**
 * Group schedule where everyone has the same number of matches. Nobody meets
 * the same opponent twice before having met all others.
 */
export function groupRounds(players: string[], plan: Pick<Plan, "games" | "meets">): [string, string][][] {
  const n = players.length;
  if (n < 2) throw new Error("In jeder Gruppe braucht es mindestens 2 Spieler.");
  const games = plan.games ?? plan.meets * (n - 1);
  if (games < 1) throw new Error("Jeder braucht mindestens 1 Gruppenspiel.");
  if (games > MAX_CYCLES * (n - 1)) throw new Error(`${games} Spiele für jeden sind zu viele für eine Gruppe mit ${n} Spielern.`);
  if (!gamesFit(n, games)) {
    const other = [games - 1, games + 1].filter((g) => gamesFit(n, g));
    throw new Error(`Bei ${n} Spielern in einer Gruppe gehen ${games} ${games === 1 ? "Spiel" : "Spiele"} für jeden nicht auf. Nehmt ${other.join(" oder ")}.`);
  }
  const all = roundRobinRounds(players);
  const out: [string, string][][] = [];
  const cycles = Math.floor(games / (n - 1));
  const turn = (rounds: [string, string][][], c: number) => (c % 2 === 0 ? rounds : rounds.map((r) => r.map(([a, b]) => [b, a] as [string, string])));
  for (let c = 0; c < cycles; c++) out.push(...turn(all, c));
  const rest = games % (n - 1);
  if (rest > 0) out.push(...turn(n % 2 === 0 ? all.slice(0, rest) : ringRounds(players, rest), cycles));
  return out;
}

/** Odd group size, not everyone meets: players in a ring, each plays the neighbours up to rest / 2 seats away. */
function ringRounds(players: string[], rest: number): [string, string][][] {
  const n = players.length;
  let open: [string, string][] = [];
  for (let d = 1; d <= rest / 2; d++) for (let i = 0; i < n; i++) open.push([players[i], players[(i + d) % n]]);
  const rounds: [string, string][][] = [];
  while (open.length > 0) {
    const busy = new Set<string>();
    const round: [string, string][] = [];
    const later: [string, string][] = [];
    for (const pair of open) {
      if (pair.some((p) => busy.has(p))) later.push(pair);
      else {
        round.push(pair);
        pair.forEach((p) => busy.add(p));
      }
    }
    rounds.push(round);
    open = later;
  }
  return rounds;
}

/** Number of decision matches. */
export function playInCount(plan: Plan): number {
  return plan.pairs ? plan.pairs.length * plan.groups : plan.playIns;
}

type Place = { group: string; rank: number };

/** Who is in the knockout directly (best first) and who has to play for it (pairs, better place first). */
function qualifiers(groups: Record<string, string[]>, plan: Plan): { direct: Source[]; pairs: [Source, Source][] } {
  const names = Object.keys(groups);
  const total = Object.values(groups).reduce((a, g) => a + g.length, 0);
  const matches = playInCount(plan);
  const direct = plan.ko - matches;
  const fixed = new Set((plan.pairs ?? []).flat());
  const list: Place[] = [];
  const longest = Math.max(...names.map((n) => groups[n].length));
  for (let rank = 1; rank <= longest; rank++) if (!fixed.has(rank)) for (const n of names) if (groups[n].length >= rank) list.push({ group: n, rank });

  if (direct < 0) throw new Error(`Für ${plan.ko} Plätze in der K.-o.-Runde sind ${matches} Entscheidungsspiele zu viele.`);
  if (plan.ko > total) throw new Error(`In die K.-o.-Runde sollen ${plan.ko} Spieler, ihr seid aber nur ${total}.`);
  if (matches > 0 && direct + 2 * matches > total) throw new Error(`Für ${matches === 1 ? "das Entscheidungsspiel" : `${matches} Entscheidungsspiele`} braucht es mindestens ${direct + 2 * matches} Spieler.`);
  if (plan.pairs && names.some((n) => Math.max(...fixed) > groups[n].length)) throw new Error(`Platz ${Math.max(...fixed)} gibt es nicht in jeder Gruppe.`);
  if (direct > list.length) throw new Error("So bleiben nicht genug Spieler für die K.-o.-Runde.");

  // A line through the middle of a rank (two of three thirds go through) needs the best of that rank.
  const cuts = plan.pairs ? [direct] : [direct, direct + 2 * matches];
  const wild = new Set<number>();
  for (const cut of cuts) if (cut > 0 && cut < list.length && list[cut - 1].rank === list[cut].rank) wild.add(list[cut].rank);
  const source = (p: Place): Source =>
    wild.has(p.rank) ? { kind: "wild", rank: p.rank, place: list.filter((x) => x.rank === p.rank).indexOf(p) + 1 } : { kind: "group", group: p.group, rank: p.rank };

  const pairs: [Source, Source][] = [];
  if (plan.pairs) {
    for (const [a, b] of plan.pairs) for (const n of names) pairs.push([{ kind: "group", group: n, rank: Math.min(a, b) }, { kind: "group", group: n, rank: Math.max(a, b) }]);
  } else {
    const c = list.slice(direct, direct + 2 * matches);
    const low = c.slice(matches).reverse();
    // Best against worst, but not the same two who have just met in their group.
    if (names.length > 1)
      for (let i = 0; i < matches; i++) {
        if (c[i].group !== low[i].group) continue;
        const j = low.findIndex((x, k) => k !== i && x.group !== c[i].group && c[k].group !== low[i].group);
        if (j >= 0) [low[i], low[j]] = [low[j], low[i]];
      }
    for (let i = 0; i < matches; i++) pairs.push([source(c[i]), source(low[i])]);
  }

  // Seeds: all winners first, then all runners-up (reversed so A1 meets B2), ...
  const seeds: Source[] = [];
  const through = list.slice(0, direct);
  for (const rank of new Set(through.map((p) => p.rank))) {
    const same = through.filter((p) => p.rank === rank);
    seeds.push(...(rank % 2 === 1 || wild.has(rank) ? same : same.reverse()).map(source));
  }
  return { direct: seeds, pairs };
}

/** The match list for a plan. Throws a German sentence when the plan does not work out. */
export function buildPlan(plan: Plan, order: string[]): Structure {
  const players = [...order];
  if (players.length < 2) throw new Error("Mindestens 2 Spieler");
  if (plan.groups === 0) {
    const { matches, rounds } = koBracket(players.map((id): Source => ({ kind: "player", id })));
    return { format: "ko", players, matches: withThird(matches, rounds, plan.third, players.length), koRounds: rounds, groups: {} };
  }
  if (players.length < plan.groups * 2) throw new Error(`Für ${plan.groups} Gruppen braucht es mindestens ${plan.groups * 2} Spieler.`);
  if (plan.groups > 1 && plan.ko < 2) throw new Error("Bei mehreren Gruppen braucht es danach eine K.-o.-Runde.");
  const table = plan.ko < 2;
  const groups = dealGroups(players, plan.groups);
  const matches: MatchSlot[] = [];
  for (const [n, list] of Object.entries(groups)) {
    groupRounds(list, plan).forEach((round, r) =>
      round.forEach(([a, b], i) => matches.push({ id: table ? `rr-${r}-${i}` : `g${n}-${r}-${i}`, stage: "group", round: r, order: i, group: n, a: { kind: "player", id: a }, b: { kind: "player", id: b } })),
    );
  }
  if (table) return { format: "round_robin", players, matches, koRounds: 0, groups };

  const { direct, pairs } = qualifiers(groups, plan);
  const playIns = pairs.map(([a, b], i): MatchSlot => ({ id: `pi-${i}`, stage: "playin", round: 0, order: i, a, b }));
  // The last seeds are for the winners of the decision matches.
  const ko = koBracket([...direct, ...playIns.map((m): Source => ({ kind: "winner", match: m.id }))]);
  if (plan.groups > 1) avoidGroupRematches(ko.matches.filter((m) => m.round === 0));
  return { format: "groups_ko", players, matches: [...matches, ...playIns, ...withThird(ko.matches, ko.rounds, plan.third, plan.ko)], koRounds: ko.rounds, groups };
}

function withThird(ko: MatchSlot[], rounds: number, third: boolean, size: number): MatchSlot[] {
  // Below four players one semi-final is a bye and has no loser.
  if (!third || size < 4) return ko;
  const semis = ko.filter((m) => m.round === rounds - 2);
  return [...ko, { id: "third", stage: "third", round: rounds - 1, order: -1, a: { kind: "loser", match: semis[0].id }, b: { kind: "loser", match: semis[1].id } }];
}

// ---------- in words ----------

const RANK = ["", "Erste", "Zweite", "Dritte", "Vierte", "Fünfte", "Sechste", "Siebte", "Achte"];

/** "Platz 8" (one group), "3. Gruppe A", "Bester Dritter", "2.-bester Dritter". */
export function placeLabel(s: Source, oneGroup: boolean): string {
  if (s.kind === "group") return oneGroup ? `Platz ${s.rank}` : `${s.rank}. Gruppe ${s.group}`;
  if (s.kind === "wild") return `${s.place === 1 ? "Bester" : `${s.place}.-bester`} ${RANK[s.rank] ? `${RANK[s.rank]}r` : `${s.rank}.`}`;
  return "";
}

/** The set-up in short German sentences. */
export function describePlan(plan: Plan, s: Structure): string[] {
  const out: string[] = [];
  const n = s.players.length;
  const one = plan.groups === 1;
  const sizes = Object.values(s.groups).map((g) => g.length);
  if (plan.groups > 0) {
    const small = Math.min(...sizes);
    const big = Math.max(...sizes);
    out.push(one ? `Eine Gruppe mit allen ${n} Spielern.` : `${plan.groups} Gruppen mit ${small === big ? `je ${small}` : `${small} bis ${big}`} Spielern.`);
    if (plan.games === null || (small === big && plan.games === small - 1)) out.push(plan.games === null && plan.meets === 2 ? "Jeder spielt zweimal gegen jeden." : `Jeder spielt gegen jeden${one ? "" : " in seiner Gruppe"}.`);
    else out.push(`Jeder hat ${plan.games} ${plan.games === 1 ? "Gruppenspiel" : "Gruppenspiele"}, die Gegner werden ausgelost.`);
  }
  if (s.koRounds === 0) {
    out.push("Die Tabelle entscheidet, wer gewinnt.");
    return out;
  }
  const first = roundName(s.koRounds);
  const inKo = plan.groups === 0 ? n : plan.ko;
  if (plan.groups === 0) out.push(`K.-o. mit ${n} Spielern, los geht es mit ${first === "Finale" ? "dem Finale" : first.startsWith("Runde") ? "der ersten Runde" : `dem ${first}`}.`);
  else {
    out.push(...throughSentences(plan, s, first));
    for (const m of s.matches) {
      if (m.stage !== "playin") continue;
      const a = placeLabel(m.a, one);
      const b = placeLabel(m.b, one);
      out.push(`Entscheidungsspiel ${a} gegen ${one ? b.replace("Platz ", "") : b}: Der Sieger kommt in die K.-o.-Runde.`);
    }
  }
  const byes = 2 ** s.koRounds - inKo;
  if (byes > 0) out.push(`${byes === 1 ? "Der Bestplatzierte hat" : `Die ${byes} Bestplatzierten haben`} zuerst ein Freilos.`);
  if (s.matches.some((m) => m.stage === "third")) out.push("Mit Spiel um Platz 3.");
  return out;
}

function throughSentences(plan: Plan, s: Structure, first: string): string[] {
  const ko = s.matches.filter((m) => m.stage === "ko").flatMap((m) => [m.a, m.b]);
  const full = Math.max(0, ...ko.map((x) => (x.kind === "group" ? x.rank : 0)));
  const wild = new Map<number, number>();
  for (const x of ko) if (x.kind === "wild") wild.set(x.rank, (wild.get(x.rank) ?? 0) + 1);
  const where = `in der K.-o.-Runde (ab ${first})`;
  const out: string[] = [];
  if (full > 0) {
    if (plan.groups === 1) out.push(full === 1 ? `Platz 1 ist direkt ${where}.` : `Platz 1 ${full === 2 ? "und" : "bis"} ${full} sind direkt ${where}.`);
    else out.push(full === 1 ? `Alle Gruppensieger sind direkt ${where}.` : `Die ersten ${full} jeder Gruppe sind direkt ${where}.`);
  } else out.push(`Die K.-o.-Runde beginnt mit dem ${first}.`);
  for (const [rank, count] of wild) out.push(count === 1 ? `Dazu kommt der beste Gruppen${RANK[rank]?.toLowerCase() ?? `-${rank}.`}.` : `Dazu kommen die ${count} besten Gruppen${RANK[rank] ? `${RANK[rank].toLowerCase()}n` : `-${rank}.`}.`);
  return out;
}
