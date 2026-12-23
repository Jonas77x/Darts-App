/**
 * Badges: little achievements per player, all computed from the games and
 * tournaments (nothing extra is stored, so corrections fix badges too).
 */
import { replay, statsOf } from "@/game/replay";
import type { Game, Tournament } from "@/data/types";
import { placements, type Result } from "@/tournament/tournament";
import { playMode } from "./modes";
import { average } from "./stats";

export type Facts = {
  matches: number;
  wins: number;
  t180: number;
  bestFinish: number;
  bullFinish: boolean;
  madhouse: boolean;
  /** Fewest darts in a won 501 leg (0 = none). */
  shortestLeg: number;
  bestMatchAvg: number;
  whitewash: boolean;
  /** Strongest bot beaten (average), 0 = none. */
  botBeaten: number;
  shanghai: boolean;
  cricketWin: boolean;
  bobs27: number | null;
  doublesRound: number | null;
  score99: number | null;
  tournamentWins: number;
  champion: boolean;
};

export type BadgeTier = "bronze" | "silber" | "gold";

export type Badge = {
  id: string;
  title: string;
  text: string;
  tier: BadgeTier;
  /** Short mark on the medal. */
  mark: string;
  /** Can be earned in a single match (shown on the result screen). */
  inMatch?: boolean;
  earned: (f: Facts) => boolean;
  /** How far along, e.g. "3 / 10". */
  progress?: (f: Facts) => string;
};

export const BADGES: Badge[] = [
  { id: "first-win", title: "Erster Sieg", text: "Ein Match gewonnen.", tier: "bronze", mark: "W", earned: (f) => f.wins >= 1 },
  { id: "matches-25", title: "Stammgast", text: "25 Matches gespielt.", tier: "silber", mark: "25", earned: (f) => f.matches >= 25, progress: (f) => `${Math.min(f.matches, 25)} / 25` },
  { id: "matches-100", title: "Inventar", text: "100 Matches gespielt.", tier: "gold", mark: "100", earned: (f) => f.matches >= 100, progress: (f) => `${Math.min(f.matches, 100)} / 100` },
  { id: "180", title: "One Hundred and Eighty", text: "Die erste 180.", tier: "silber", mark: "180", inMatch: true, earned: (f) => f.t180 >= 1 },
  { id: "180-10", title: "Maximum-Sammler", text: "10 Mal 180 geworfen.", tier: "gold", mark: "10×", earned: (f) => f.t180 >= 10, progress: (f) => `${Math.min(f.t180, 10)} / 10` },
  { id: "ton-finish", title: "Ton-Finish", text: "Mit 100 oder mehr ausgecheckt.", tier: "silber", mark: "100+", inMatch: true, earned: (f) => f.bestFinish >= 100 },
  { id: "big-fish", title: "Big Fish", text: "170 ausgecheckt.", tier: "gold", mark: "170", inMatch: true, earned: (f) => f.bestFinish >= 170 },
  { id: "bull-finish", title: "Bullseye", text: "Ein Leg mit dem Bull beendet.", tier: "silber", mark: "BULL", inMatch: true, earned: (f) => f.bullFinish },
  { id: "madhouse", title: "Madhouse", text: "Auf Doppel 1 ausgecheckt. Geschafft ist geschafft.", tier: "bronze", mark: "D1", inMatch: true, earned: (f) => f.madhouse },
  { id: "leg-18", title: "Schnelles Leg", text: "Ein 501-Leg mit 18 Darts oder weniger.", tier: "bronze", mark: "18", inMatch: true, earned: (f) => f.shortestLeg > 0 && f.shortestLeg <= 18 },
  { id: "leg-12", title: "Zwölf-Darter", text: "Ein 501-Leg mit 12 Darts oder weniger.", tier: "gold", mark: "12", inMatch: true, earned: (f) => f.shortestLeg > 0 && f.shortestLeg <= 12 },
  { id: "avg-60", title: "Solide", text: "Ein Match mit Average 60 oder mehr (ab 9 Darts).", tier: "bronze", mark: "60", inMatch: true, earned: (f) => f.bestMatchAvg >= 60 },
  { id: "avg-80", title: "Ligaform", text: "Ein Match mit Average 80 oder mehr (ab 9 Darts).", tier: "silber", mark: "80", inMatch: true, earned: (f) => f.bestMatchAvg >= 80 },
  { id: "avg-100", title: "Ton-Average", text: "Ein Match mit Average 100 oder mehr (ab 9 Darts).", tier: "gold", mark: "100", inMatch: true, earned: (f) => f.bestMatchAvg >= 100 },
  { id: "whitewash", title: "Zu null", text: "Ein Match über mindestens 3 Legs ohne Leg-Verlust gewonnen.", tier: "silber", mark: "3:0", inMatch: true, earned: (f) => f.whitewash },
  { id: "bot-60", title: "Bot-Bändiger", text: "Den Bot mit Stärke 60 oder mehr geschlagen.", tier: "bronze", mark: "BOT", inMatch: true, earned: (f) => f.botBeaten >= 60 },
  { id: "bot-90", title: "Maschinenstürmer", text: "Den Bot mit Stärke 90 oder mehr geschlagen.", tier: "gold", mark: "BOT", inMatch: true, earned: (f) => f.botBeaten >= 90 },
  { id: "shanghai", title: "Shanghai!", text: "Single, Double und Triple in einer Aufnahme.", tier: "silber", mark: "SH", inMatch: true, earned: (f) => f.shanghai },
  { id: "cricket", title: "Cricket-Kenner", text: "Ein Cricket-Match gewonnen.", tier: "bronze", mark: "CR", inMatch: true, earned: (f) => f.cricketWin },
  { id: "bobs-100", title: "Doppel-Maschine", text: "Bob's 27 mit 100 Punkten oder mehr beendet.", tier: "silber", mark: "B27", earned: (f) => (f.bobs27 ?? -1) >= 100, progress: (f) => (f.bobs27 === null ? "Noch nicht gespielt" : `Bestwert ${f.bobs27}`) },
  { id: "score99-1500", title: "Scoring-Maschine", text: "99 Darts auf die 20 mit 1.500 Punkten oder mehr.", tier: "gold", mark: "99", earned: (f) => (f.score99 ?? 0) >= 1500, progress: (f) => (f.score99 === null ? "Noch nicht gespielt" : `Bestwert ${f.score99}`) },
  { id: "tournament", title: "Turniersieger", text: "Einen Turnierabend gewonnen.", tier: "silber", mark: "1.", earned: (f) => f.tournamentWins >= 1 },
  { id: "tournament-3", title: "Seriensieger", text: "Drei Turnierabende gewonnen.", tier: "gold", mark: "3×", earned: (f) => f.tournamentWins >= 3, progress: (f) => `${Math.min(f.tournamentWins, 3)} / 3` },
  { id: "champion", title: "Saisonmeister", text: "Die Play-offs einer Saison gewonnen.", tier: "gold", mark: "★", earned: (f) => f.champion },
];

function emptyFacts(): Facts {
  return { matches: 0, wins: 0, t180: 0, bestFinish: 0, bullFinish: false, madhouse: false, shortestLeg: 0, bestMatchAvg: 0, whitewash: false, botBeaten: 0, shanghai: false, cricketWin: false, bobs27: null, doublesRound: null, score99: null, tournamentWins: 0, champion: false };
}

/** Everything badges look at, for one player. */
export function factsFor(player: string, games: Game[], tournaments: Tournament[] = []): Facts {
  const f = emptyFacts();
  for (const g of games) {
    const idx = g.players.indexOf(player);
    if (idx < 0 || g.turns.length === 0) continue;
    const won = g.result?.winner === player;
    if (g.players.length > 1 && g.result) {
      f.matches++;
      if (won) f.wins++;
      if (won) {
        const bots = g.players.filter((p) => p.startsWith("bot-")).map((p) => Number(p.slice(4)) || 0);
        if (bots.length) f.botBeaten = Math.max(f.botBeaten, ...bots);
      }
    }
    if (!g.mode || g.mode === "x01") {
      const m = replay(g);
      const st = statsOf(g)[idx];
      f.t180 += st.t180;
      f.bestFinish = Math.max(f.bestFinish, st.highestFinish);
      if (g.settings.start === 501 && st.bestLeg && (f.shortestLeg === 0 || st.bestLeg < f.shortestLeg)) f.shortestLeg = st.bestLeg;
      if (st.darts >= 9) f.bestMatchAvg = Math.max(f.bestMatchAvg, average(st));
      for (const leg of m.legs)
        for (const t of leg.turns) {
          if (t.player !== idx || !t.checkout || t.turn.kind !== "darts") continue;
          const last = t.turn.darts[t.dartsThrown - 1];
          if (last?.segment === 25 && last.multiplier === 2) f.bullFinish = true;
          if (last?.segment === 1 && last.multiplier === 2) f.madhouse = true;
        }
      if (won && g.players.length === 2 && m.legs.length >= 3 && m.legsTotal.every((n, i) => i === idx || n === 0)) f.whitewash = true;
      continue;
    }
    const mm = playMode(g.mode, g.modeOpts ?? {}, g.settings.legsToWin, g.players.length, g.turns, g.starter);
    if (mm.legs.some((l) => l.turns.some((t) => t.player === idx && t.shanghai))) f.shanghai = true;
    if (g.mode === "cricket" && won && g.players.length > 1) f.cricketWin = true;
    if (!g.result || g.players.length !== 1) continue;
    const s = mm.leg;
    if (s.kind === "score" && s.variant === "bobs27") f.bobs27 = Math.max(f.bobs27 ?? -Infinity, s.score[0]);
    if (s.kind === "score" && s.variant === "score99") f.score99 = Math.max(f.score99 ?? 0, s.score[0]);
    if (s.kind === "atc" && g.modeOpts?.atcDoubles) {
      const darts = mm.legs.flatMap((l) => l.turns).reduce((x, t) => x + t.darts.length, 0);
      f.doublesRound = f.doublesRound === null ? darts : Math.min(f.doublesRound, darts);
    }
  }
  for (const t of tournaments) {
    if (t.status === "cancelled") continue;
    const results: Record<string, Result> = {};
    for (const g of games) if (g.tournamentId === t.id && g.slotId && g.result) results[g.slotId] = g.result;
    const pl = placements(t.structure, results);
    if (pl?.get(player) === 1) {
      if (t.playoff) f.champion = true;
      else f.tournamentWins++;
    }
  }
  return f;
}

export function earnedBadges(f: Facts): Badge[] {
  return BADGES.filter((b) => b.earned(f));
}

/** Badges a player earned in this one match. */
export function matchBadges(player: string, game: Game): Badge[] {
  const f = factsFor(player, [game]);
  return BADGES.filter((b) => b.inMatch && b.earned(f));
}
