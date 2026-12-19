"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useColl } from "@/data/hooks";
import type { Game, Player, Season, Tournament } from "@/data/types";
import { average, fmtAvg, matchStats } from "@/game/stats";
import { playMatch } from "@/game/x01";
import { isBot } from "@/logic/bots";
import { isX01 } from "@/logic/evening";
import { useEvening } from "@/logic/useEvening";
import { seasonTable } from "@/tournament/season";
import type { Result } from "@/tournament/tournament";
import { Button } from "./bits";
import { openTour } from "./Tour";
import { Flag } from "./Flag";
import { BoardRow } from "./LiveGame";

type Players = { get(id: string): Player | undefined };

const ICON = {
  play: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0" />,
  bot: (
    <>
      <rect x="4" y="8" width="16" height="11" rx="3" />
      <path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5" />
    </>
  ),
  duel: <path d="M5 4l7 7M19 4l-7 7M4 15l5 5M15 20l5-5M8 16l8-8M16 16L8 8" />,
  cricket: <path d="M4 20L20 4M4 4l6 6M14 14l6 6M7 4H4v3M17 20h3v-3" />,
  trophy: <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" />,
  bracket: <path d="M3 5h5v4H3zM3 15h5v4H3zM8 7h3v10H8M11 12h4M15 10h6v4h-6z" />,
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
};

/** Start page when no tournament is running: actions, season leaders, records, last matches. */
export function HomeIdle({ last, players }: { last: Tournament | null; players: Players }) {
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const games = useColl("games");
  const season = useMemo(() => (seasons ?? []).filter((s) => !s.closed).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null, [seasons]);
  const table = useMemo(() => (season && tournaments && games ? leaders(season, tournaments, games) : null), [season, tournaments, games]);
  const rec = useMemo(() => records(games ?? []), [games]);
  const recent = useMemo(() => (games ?? []).filter((g) => g.result && g.players.length === 2).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0)).slice(0, 5), [games]);
  const name = (id: string) => players.get(id)?.name ?? "?";
  // New group: nothing played yet. Show how to start instead of empty boards.
  const fresh = games !== undefined && !games.some((g) => g.result) && !(tournaments ?? []).length;

  if (fresh) return <Welcome />;

  return (
    <div className="flex flex-col gap-3">
      {/* Hero */}
      <div className="plate grit up relative overflow-hidden px-4 pb-4 pt-4">
        <span className="streak w-[150px]" style={{ top: 8, right: -30, height: 16, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
        <span className="streak w-[90px]" style={{ top: 30, right: 40, height: 10, background: "#d63cf0", opacity: 0.8, animationDelay: ".12s" }} />
        <span className="streak w-[120px]" style={{ bottom: 6, left: -40, height: 10, background: "linear-gradient(90deg,#7b4dff,#2f7bff)", animationDelay: ".2s" }} />
        <div className="relative text-[11px] font-extrabold tracking-[.1em] text-cy">{season ? `${season.name.toUpperCase()} · ABEND ${Math.min((table?.played ?? 0) + 1, season.evenings)} VON ${season.evenings}` : "DARTS-ABEND"}</div>
        <div className="chalk chalkw relative mt-1 text-[34px] font-extrabold uppercase leading-[1.05] tracking-[.02em]">
          Game on!
        </div>
        <p className="relative mt-1 text-[14px] font-medium text-plate-mut">Kein Turnier läuft gerade. Bereit für das nächste?</p>
        <Button href="/turnier/neu/" className="relative mt-3 w-full uppercase tracking-wide">
          Turnier erstellen
        </Button>
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-2 gap-2.5">
        <Tile href="/spiel/?neu=1" icon={ICON.play} title="Freies Spiel" sub="Ohne Wertung" />
        <Tile href="/spiel/?neu=1&bot=1" icon={ICON.bot} title="Gegen den Bot" sub="Stärke 20 bis 120" />
        <Tile href="/rangliste/?tab=duelle" icon={ICON.duel} title="Duelle" sub="Wer führt gegen wen?" />
        <Tile href="/spiel/?neu=1&mode=cricket" icon={ICON.cricket} title="Cricket & Co." sub="Andere Spielarten" />
      </div>

      {/* Season leaders as a results board */}
      {season && table && table.rows.length > 0 && (
        <section className="up overflow-hidden rounded-[10px] bg-card" style={{ animationDelay: ".08s" }}>
          <Heading href="/rangliste/" more="Tabelle">
            Tabellenspitze
          </Heading>
          {table.rows.slice(0, 5).map((r, i) => (
            <div key={r.player} className={`grid min-h-[44px] grid-cols-[34px_28px_1fr_auto] items-center gap-2 border-t border-line pr-4 ${i === 0 ? "bg-acc text-acc-ink" : ""}`}>
              <span className="num text-center text-[18px] font-black">{i + 1}</span>
              <Flag code={players.get(r.player)?.flag} showCode={false} />
              <span className="truncate text-[15px] font-extrabold uppercase">{name(r.player)}</span>
              <span className="num text-[18px] font-black">
                {r.points}
                <span className={`ml-1 text-[11px] font-bold ${i === 0 ? "" : "text-mut"}`}>PKT</span>
              </span>
            </div>
          ))}
        </section>
      )}

      {/* All-time records */}
      {(
        <section className="up" style={{ animationDelay: ".14s" }}>
          <div className="px-1 pb-1.5 pt-1 text-[12px] font-bold uppercase tracking-[.08em] text-mut">Rekorde</div>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
            {rec.map((r) => (
              <div key={r.label} className="plate grit flex">
                <span className="w-1.5 shrink-0 bg-cy" />
                <div className="relative min-w-0 px-3 py-2.5">
                  <div className="text-[10px] font-extrabold tracking-[.08em] text-cy">{r.label.toUpperCase()}</div>
                  <div className="num chalk chalkw truncate text-[30px] font-extrabold leading-tight">{r.value}</div>
                  <div className="truncate text-[13px] font-semibold text-plate-mut">{r.player ? name(r.player) : "Noch frei"}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Last matches */}
      {recent.length > 0 && (
        <section className="up overflow-hidden rounded-[10px] bg-card pb-1" style={{ animationDelay: ".2s" }}>
          <Heading>Letzte Matches</Heading>
          {recent.map((g) => {
            const [a, b] = g.players;
            return <BoardRow key={g.id} a={name(a)} b={name(b)} score={[g.result!.legsA, g.result!.legsB]} dimA={g.result!.winner !== a} dimB={g.result!.winner !== b} href={`/spiel/?id=${encodeURIComponent(g.id)}`} />;
          })}
        </section>
      )}

      {last && <LastTournament t={last} players={players} />}
    </div>
  );
}

/** First start of a new group: how to start and what the app can do. */
function Welcome() {
  const steps: [string, string, string][] = [
    ["Spieler anlegen", "Im Profil, mit Flagge und Farbe. Gäste gehen auch direkt beim Turnier.", "/profil/"],
    ["Turnier erstellen", "Spieler antippen, Modus, Spielart und Scheiben wählen.", "/turnier/neu/"],
    ["Werfen und zählen", "Pro Scheibe ein Handy: Das nächste Match startet dort von selbst.", "/turnier/"],
  ];
  const features: [React.ReactNode, string, string, string][] = [
    [ICON.bracket, "Turniere", "K.-o., Gruppen, Jeder gegen jeden", "/turnier/neu/"],
    [ICON.trophy, "Saison", "Punkte 5 / 3 / 2 und Play-offs", "/rangliste/"],
    [ICON.duel, "Duelle", "Wer führt gegen wen?", "/rangliste/?tab=duelle"],
    [ICON.bot, "Bot", "Gegner mit einstellbarer Stärke", "/spiel/?neu=1&bot=1"],
    [ICON.cricket, "Spielarten", "501, Cricket, Clock, Shanghai", "/spiel/?neu=1&mode=cricket"],
    [ICON.chart, "Statistik", "Average, 180er, Checkout-Quote", "/rangliste/"],
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="plate grit up relative overflow-hidden px-4 pb-4 pt-4">
        <span className="streak w-[150px]" style={{ top: 8, right: -30, height: 16, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
        <span className="streak w-[90px]" style={{ top: 30, right: 40, height: 10, background: "#d63cf0", opacity: 0.8, animationDelay: ".12s" }} />
        <div className="relative text-[11px] font-extrabold tracking-[.1em] text-cy">WILLKOMMEN</div>
        <div className="chalk chalkw relative mt-1 text-[34px] font-extrabold uppercase leading-[1.05] tracking-[.02em]">Game on!</div>
        <p className="relative mt-1 text-[14px] font-medium text-plate-mut">Hier startet euer Darts-Abend. In drei Schritten seid ihr dabei.</p>
        <Button href="/turnier/neu/" className="relative mt-3 w-full uppercase tracking-wide">
          Turnier erstellen
        </Button>
        <button onClick={openTour} className="relative mt-1 min-h-[44px] w-full text-[15px] font-semibold text-cy">
          Kurze Tour ansehen
        </button>
      </div>

      <section className="up rounded-[10px] bg-card p-4" style={{ animationDelay: ".06s" }}>
        <div className="text-[12px] font-bold uppercase tracking-[.08em] text-mut">So geht&apos;s los</div>
        <ol className="mt-2.5 flex flex-col gap-3">
          {steps.map(([t, sub, href], i) => (
            <li key={t}>
              <Link href={href} className="flex items-center gap-3">
                <span className="num flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-acc text-[18px] font-black text-acc-ink">{i + 1}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[16px] font-bold">{t}</span>
                  <span className="block text-[13px] leading-snug text-mut">{sub}</span>
                </span>
                <span className="text-mut">›</span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <section className="up" style={{ animationDelay: ".12s" }}>
        <div className="px-1 pb-1.5 pt-1 text-[12px] font-bold uppercase tracking-[.08em] text-mut">Das gibt&apos;s</div>
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
          {features.map(([icon, title, sub, href]) => (
            <Tile key={title} href={href} icon={icon} title={title} sub={sub} />
          ))}
        </div>
      </section>
    </div>
  );
}

function Tile({ href, icon, title, sub }: { href: string; icon: React.ReactNode; title: string; sub: string }) {
  return (
    <Link href={href} className="up flex min-h-[92px] flex-col justify-between rounded-[10px] bg-card p-3 transition active:scale-[0.98]">
      <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-hi">
        {icon}
      </svg>
      <span>
        <span className="block text-[16px] font-extrabold leading-tight">{title}</span>
        <span className="block text-[12px] font-medium text-mut">{sub}</span>
      </span>
    </Link>
  );
}

function Heading({ children, href, more }: { children: React.ReactNode; href?: string; more?: string }) {
  return (
    <div className="flex items-center justify-between px-4 pb-2 pt-3">
      <span className="text-[12px] font-bold uppercase tracking-[.08em] text-mut">{children}</span>
      {href && (
        <Link href={href} className="text-[14px] font-semibold text-link">
          {more} ›
        </Link>
      )}
    </div>
  );
}

function LastTournament({ t, players }: { t: Tournament; players: Players }) {
  const { view } = useEvening(t);
  const winner = view?.placements ? [...view.placements].find(([, p]) => p === 1)?.[0] : null;
  return (
    <Link href={`/turnier/?id=${t.id}`} className="up flex items-center gap-3 rounded-[10px] bg-card px-4 py-3" style={{ animationDelay: ".26s" }}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-plate text-acc">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-bold uppercase tracking-[.08em] text-mut">Letztes Turnier</span>
        <span className="block truncate text-[16px] font-bold">{t.name}</span>
        {winner && <span className="block text-[13px] text-mut">Sieger: {players.get(winner)?.name}</span>}
      </span>
      <span className="text-mut">›</span>
    </Link>
  );
}

function leaders(season: Season, tournaments: Tournament[], games: Game[]) {
  const evenings = tournaments
    .filter((t) => t.seasonId === season.id && !t.playoff && !t.excluded)
    .map((t) => {
      const results: Record<string, Result> = {};
      for (const g of games) if (g.tournamentId === t.id && g.slotId && g.result) results[g.slotId] = g.result;
      return { t, structure: t.structure, results };
    });
  const rows = seasonTable(evenings, [], season.points).filter((r) => r.points > 0 || r.legsFor > 0);
  const played = evenings.filter((e) => e.t.status === "finished").length;
  return { rows, played };
}

type Record_ = { label: string; value: string; player: string };

/** Best values over all finished games (bots left out). */
export function records(games: Game[]): Record_[] {
  let avg: [number, string] = [0, ""];
  let finish: [number, string] = [0, ""];
  let leg: [number, string] = [0, ""];
  const t180 = new Map<string, number>();
  for (const g of games) {
    if (!g.result || g.turns.length === 0 || !isX01(g)) continue;
    const st = matchStats(playMatch(g.settings, g.players.length, g.turns, g.starter));
    st.forEach((s, i) => {
      const p = g.players[i];
      if (isBot(p)) return;
      const a = average(s);
      if (s.darts >= 9 && a > avg[0]) avg = [a, p];
      if (s.highestFinish > finish[0]) finish = [s.highestFinish, p];
      if (s.bestLeg && g.settings.start === 501 && (leg[0] === 0 || s.bestLeg < leg[0])) leg = [s.bestLeg, p];
      if (s.t180) t180.set(p, (t180.get(p) ?? 0) + s.t180);
    });
  }
  const most180 = [...t180].sort((x, y) => y[1] - x[1])[0];
  return [
    { label: "Bester Average", value: avg[0] > 0 ? fmtAvg(avg[0]) : "–", player: avg[1] },
    { label: "Höchstes Finish", value: finish[0] > 0 ? String(finish[0]) : "–", player: finish[1] },
    { label: "Meiste 180er", value: most180 ? String(most180[1]) : "–", player: most180?.[0] ?? "" },
    { label: "Kürzestes Leg", value: leg[0] > 0 ? `${leg[0]} Darts` : "–", player: leg[1] },
  ];
}
