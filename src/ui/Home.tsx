"use client";

import { statsOf } from "@/game/replay";
import Link from "next/link";
import { useMemo } from "react";
import { useColl } from "@/data/hooks";
import type { Game, Player, Season, Tournament } from "@/data/types";
import { average, fmtAvg } from "@/game/stats";
import { isBot } from "@/logic/bots";
import { isX01 } from "@/logic/evening";
import { useEvening } from "@/logic/useEvening";
import { inSeason, seasonTable } from "@/tournament/season";
import type { Result } from "@/tournament/tournament";
import { Flag } from "./Flag";
import { BoardRow } from "./LiveGame";
import { OpenGames } from "./OpenGames";

type Players = { get(id: string): Player | undefined };

const ICON = {
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
};

/** Start page when no tournament is running: numbers, quick actions, season leaders, records, last matches. */
export function HomeIdle({ last, players }: { last: Tournament | null; players: Players }) {
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const games = useColl("games");
  const season = useMemo(() => (seasons ?? []).filter((s) => !s.closed).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null, [seasons]);
  const table = useMemo(() => (season && tournaments && games ? leaders(season, tournaments, games) : null), [season, tournaments, games]);
  const rec = useMemo(() => records(games ?? []), [games]);
  const recent = useMemo(() => (games ?? []).filter((g) => g.result && g.players.length === 2).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0)).slice(0, 5), [games]);
  const name = (id: string) => players.get(id)?.name ?? "?";
  const hasTable = !!season && !!table && table.rows.length > 0;

  return (
    <div className="flex flex-col gap-3 wide:grid wide:grid-cols-2 wide:gap-4">
      {/* Big actions: a match against a friend or the bot, and training */}
      <div className="grid grid-cols-[1.35fr_1fr] gap-2.5 wide:contents">
        {/* Bigger in landscape while there is nothing below them yet. */}
        <PlayTiles tall={hasTable || recent.length > 0 ? "wide:min-h-[clamp(112px,19dvh,190px)]" : "wide:min-h-[clamp(130px,38dvh,360px)]"} />
      </div>

      <OpenGames className="wide:col-span-2" />

      {/* Season leaders as a results board */}
      {season && table && table.rows.length > 0 && (
        <section className={`up overflow-hidden rounded-[10px] bg-card wide:order-2 ${recent.length > 0 ? "" : "wide:col-span-2"}`} style={{ animationDelay: ".08s" }}>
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
        <section className="up wide:order-1 wide:col-span-2" style={{ animationDelay: ".14s" }}>
          <div className="px-1 pb-1.5 pt-1 text-[12px] font-bold uppercase tracking-[.08em] text-mut">Rekorde</div>
          <div className="grid grid-cols-2 gap-2.5 md:grid-cols-4 wide:gap-4">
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
          <p className="px-1 pt-1.5 text-[12px] leading-snug text-mut">Aus allen fertigen X01-Spielen, auch 1v1 und gegen den Bot. Der Average zählt ab 9 Darts, das kürzeste Leg nur bei 501.</p>
        </section>
      )}

      {/* Last matches */}
      {recent.length > 0 && (
        <section className={`up overflow-hidden rounded-[10px] bg-card pb-1 wide:order-2 wide:pb-0 ${hasTable ? "" : "wide:col-span-2"}`} style={{ animationDelay: ".2s" }}>
          <Heading>Letzte Matches</Heading>
          {recent.map((g) => {
            const [a, b] = g.players;
            return <BoardRow key={g.id} tall a={name(a)} b={name(b)} score={[g.result!.legsA, g.result!.legsB]} dimA={g.result!.winner !== a} dimB={g.result!.winner !== b} href={`/spiel/?id=${encodeURIComponent(g.id)}`} />;
          })}
        </section>
      )}

      {last && <LastTournament t={last} players={players} />}
    </div>
  );
}

/** The two big buttons: a match against a friend or the bot, and training. Small while a tournament is on. */
export function PlayTiles({ small = false, tall = "" }: { small?: boolean; tall?: string }) {
  return (
    <>
      <Link href="/spiel/?neu=1" className={`plate grit up relative flex ${small ? "min-h-[76px] justify-center" : "min-h-[132px] justify-between"} flex-col overflow-hidden ${tall} ${small ? "p-3" : "p-4"} transition active:scale-[0.98]`}>
        {!small && <span className="relative text-[11px] font-extrabold tracking-[.1em] text-cy">FREUND ODER BOT</span>}
        <span className="relative">
          <span className={`chalk chalkw block font-extrabold leading-none ${small ? "text-[32px]" : "text-[48px] wide:text-[clamp(44px,9dvh,76px)]"}`}>1v1</span>
          <span className="mt-1 block text-[13px] font-semibold text-plate-mut">{small ? "Ungewertet" : "Ungewertet, zählt nicht für die Rangliste"}</span>
        </span>
      </Link>
      <Link href="/training/" className={`up flex ${small ? "min-h-[76px] justify-center" : "min-h-[132px] justify-between"} flex-col ${tall} ${small ? "p-3" : "p-4"} rounded-[10px] bg-acc text-acc-ink transition active:scale-[0.98]`}>
        {!small && <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {ICON.chart}
        </svg>}
        <span>
          <span className={`block font-black uppercase leading-none ${small ? "text-[20px]" : "text-[24px] wide:text-[clamp(26px,5dvh,42px)]"}`}>Training</span>
          <span className="mt-1 block text-[13px] font-semibold">{small ? "Tipps, Übungen" : "Heatmap, Tipps, Übungen"}</span>
        </span>
      </Link>
    </>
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
    <Link href={`/turnier/?id=${t.id}`} className="up flex items-center gap-3 rounded-[10px] bg-card px-4 py-3 wide:order-3 wide:col-span-2" style={{ animationDelay: ".26s" }}>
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
    .filter((t) => inSeason(t, season.id) && !t.playoff)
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
    const st = statsOf(g);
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
