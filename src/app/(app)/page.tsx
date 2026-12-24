"use client";

import { statsOf } from "@/game/replay";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Tournament } from "@/data/types";
import { describeGame, isX01, startMatch } from "@/logic/evening";
import { useEvening, usePlayers } from "@/logic/useEvening";
import { Button, Card, Divider, Row, SectionTitle } from "@/ui/bits";
import { CancelTournament } from "@/ui/CancelTournament";
import { BoardRow, LiveGame } from "@/ui/LiveGame";
import { formatName } from "@/ui/labels";
import { PageHeader, Shell } from "@/ui/Shell";
import { HomeIdle, PlayTiles } from "@/ui/Home";
import { OpenGames } from "@/ui/OpenGames";
import { chooseEvening, useChosenEvening } from "@/lib/viewPrefs";

export default function Start() {
  const tournaments = useColl("tournaments");
  const running = useMemo(() => (tournaments ?? []).filter((t) => t.status === "running").sort((a, b) => b.createdAt - a.createdAt), [tournaments]);
  const chosen = useChosenEvening();
  const current = running.find((t) => t.id === chosen) ?? running[0] ?? null;
  const last = useMemo(() => (tournaments ?? []).filter((t) => t.status === "finished").sort((a, b) => b.createdAt - a.createdAt)[0] ?? null, [tournaments]);
  const today = new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });

  return (
    <Shell>
      <PageHeader title={current ? current.name : <IdleTitle />} sub={today} />
      <div className="page safe-x mx-auto flex max-w-[900px] flex-col pb-8">
        {tournaments === undefined ? null : current ? (
          <>
            {running.length > 1 && <EveningSwitch running={running} current={current} />}
            <Running key={current.id} t={current} />
          </>
        ) : <Idle last={last} />}
      </div>
    </Shell>
  );
}

/** Several tournaments at once: which one is shown here (each phone remembers its own). */
function EveningSwitch({ running, current }: { running: Tournament[]; current: Tournament }) {
  return (
    <div className="flex flex-col gap-1.5 pb-3">
      <div className="px-1 text-[12px] font-bold uppercase tracking-[.08em] text-mut wide:px-0">{running.length} Turniere laufen gerade</div>
      <div role="radiogroup" aria-label="Turnier" data-hscroll className="flex gap-2 overflow-x-auto">
        {running.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={t.id === current.id} onClick={() => chooseEvening(t.id)} className={`min-h-[44px] max-w-[220px] shrink-0 truncate rounded-lg px-4 text-[15px] font-bold ${t.id === current.id ? "bg-acc text-acc-ink" : "bg-card"}`}>
            {t.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The app name; "Start" where the menu already shows the name (large landscape screens). */
function IdleTitle() {
  return (
    <>
      <span className="without-brand">Nüchtern Darts</span>
      <span className="with-brand">Start</span>
    </>
  );
}

function Idle({ last }: { last: Tournament | null }) {
  const players = usePlayers();
  return <HomeIdle last={last} players={players} />;
}

/** A part of the results board that becomes its own card in landscape. */
const WIDE_CARD = "wide:overflow-hidden wide:rounded-[10px] wide:bg-card";

function Running({ t }: { t: Tournament }) {
  const { store } = useApp();
  const router = useRouter();
  const players = usePlayers();
  const { view } = useEvening(t);
  const best = useMemo(() => {
    if (!view) return null;
    let top: { finish: number; player: string; label: string } | null = null;
    for (const [slot, g] of view.games) {
      if (!isX01(g)) continue;
      const st = statsOf(g);
      st.forEach((s, i) => {
        if (s.highestFinish > (top?.finish ?? 0)) top = { finish: s.highestFinish, player: g.players[i], label: view.matches.find((m) => m.id === slot)?.label ?? "" };
      });
    }
    return top as { finish: number; player: string; label: string } | null;
  }, [view]);
  if (!view) return null;
  const boards = Array.from({ length: t.boards }, (_, i) => i + 1);
  const name = (id: string | null) => (id ? (players.get(id)?.name ?? "?") : "offen");
  const live = boards.map((b) => ({ b, slot: view.boardPlan.get(b) })).map(({ b, slot }) => ({ b, slot, game: slot ? view.games.get(slot) : undefined, match: slot ? view.matches.find((m) => m.id === slot) : undefined }));
  const running = live.filter((x) => x.game && !x.game.result);
  const free = live.filter((x) => !(x.game && !x.game.result));
  const done = view.matches.filter((m) => m.result && !m.result.walkover).sort((a, b) => (view.games.get(b.id)?.finishedAt ?? 0) - (view.games.get(a.id)?.finishedAt ?? 0));

  const left = done.length > 0 ? "wide:col-start-1" : "wide:col-span-2";

  return (
    <div className="flex flex-col gap-3 wide:gap-4">
      <div className="px-1 text-[13px] font-semibold text-mut wide:px-0">
        {formatName(t)} · {t.structure.players.length} Spieler · {describeGame(t)}
      </div>

      {free.some((x) => x.match) && (
        <div className="grid gap-2 sm:grid-cols-2 wide:gap-4">
          {free.map(({ b, match: m }) =>
            m ? (
              <div key={b} className="up flex items-center gap-3 rounded-[10px] bg-card p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-bold uppercase tracking-wide text-mut">Scheibe {b} ist frei · {m.label}</div>
                  <div className="truncate text-[18px] font-extrabold uppercase">
                    {name(m.playerA)} <span className="text-mut">v</span> {name(m.playerB)}
                  </div>
                </div>
                <Button
                  className="!min-h-[44px] !px-4 !text-[15px] uppercase"
                  onClick={async () => {
                    const g = await startMatch(store, t, m, b);
                    router.push(`/spiel/?id=${encodeURIComponent(g.id)}`);
                  }}
                >
                  Start
                </Button>
              </div>
            ) : null,
          )}
        </div>
      )}

      {/* One results board on the phone. In landscape: running and coming matches left, finished ones right. */}
      <div className="flex flex-col gap-3 wide:grid wide:grid-cols-2 wide:grid-rows-[auto_auto_auto_auto_auto_1fr] wide:items-start wide:gap-x-4 wide:gap-y-4">
        <div className="overflow-hidden rounded-[10px] bg-card pb-2 wide:contents">
          {running.length > 0 && (
            <div className={`${WIDE_CARD} ${left}`}>
              <BoardTitle>Läuft gerade</BoardTitle>
              <div className="flex flex-col gap-1.5">
                {running.map(({ b, game }) => (
                  <LiveGame key={b} game={game!} players={players} board={b} href={`/spiel/?id=${encodeURIComponent(game!.id)}`} />
                ))}
              </div>
            </div>
          )}
          {done.length > 0 && (
            <div className={`${WIDE_CARD} wide:col-start-2 wide:row-span-6 wide:row-start-1`}>
              <BoardTitle>Fertig</BoardTitle>
              {done.slice(0, 8).map((m) => (
                <BoardRow key={m.id} a={name(m.playerA)} b={name(m.playerB)} score={[m.result!.legsA, m.result!.legsB]} dimA={m.result!.winner !== m.playerA} dimB={m.result!.winner !== m.playerB} href={`/spiel/?id=${encodeURIComponent(view.games.get(m.id)?.id ?? "")}`} />
              ))}
            </div>
          )}
          {view.waiting.length > 0 && (
            <div className={`${WIDE_CARD} ${left}`}>
              <BoardTitle>Als Nächstes</BoardTitle>
              {view.waiting.slice(0, 6).map((m) => (
                <BoardRow key={m.id} a={name(m.playerA)} b={name(m.playerB)} score={null} />
              ))}
            </div>
          )}
          {running.length === 0 && done.length === 0 && view.waiting.length === 0 && <div className={`p-4 text-center text-mut ${WIDE_CARD} ${left}`}>{view.placements ? "Turnier beendet" : "Gleich geht's los."}</div>}
        </div>

        {best && best.finish > 0 && (
          <div className={`plate grit up flex ${left}`}>
            <span className="w-2 shrink-0 bg-cy" />
            <span className="streak w-[110px]" style={{ top: -2, right: -46, height: 12, background: "linear-gradient(90deg,#d63cf0,#7b4dff)" }} />
            <div className="relative px-3.5 py-2.5">
              <div className="chalk chalkw text-[17px] font-extrabold">Höchstes Finish heute: {best.finish}</div>
              <div className="text-[12px] font-medium text-cy">
                {name(best.player)} · {best.label}
              </div>
            </div>
          </div>
        )}

        <div className={`flex flex-col gap-3 wide:pb-4 ${left}`}>
          <OpenGames />
          <div className="wide:-mt-4">
            <SectionTitle>Zwischendurch</SectionTitle>
          </div>
          <div className="-mt-3 grid grid-cols-2 gap-2.5">
            <PlayTiles small />
          </div>
        </div>

        <div className={`flex flex-col gap-3 wide:gap-0 ${left}`}>
          <div className="wide:hidden">
            <SectionTitle>Dieses Handy</SectionTitle>
          </div>
          <Card>
            <Row href={`/turnier/?id=${t.id}`}>
              <span className="flex-1">Turnierbaum ansehen</span>
              <span className="text-mut">›</span>
            </Row>
            {boards.map((b) => (
              <div key={b}>
                <Divider />
                <Row href={`/scheibe/?t=${t.id}&b=${b}`}>
                  <span className="flex-1">Als Station für Scheibe {b} nutzen</span>
                  <span className="text-mut">›</span>
                </Row>
              </div>
            ))}
          </Card>
          <div className="flex flex-col gap-1.5 px-1 text-[13px] leading-snug text-mut wide:pt-2">
            <p>
              <b className="text-ink">Start</b> (oben beim Match): Dieses Handy zählt nur dieses eine Match.
            </p>
            <p>
              <b className="text-ink">Station:</b> Das Handy bleibt an der Scheibe und zählt dort alle Matches nacheinander. Ist eins vorbei, tippt ihr auf „Nächstes Match“.
            </p>
            <p>
              <Link href="/station/" className="font-bold text-link">
                Kamera-Station
              </Link>
              : Nur zum Üben ohne Gegner, nicht fürs Turnier. Mit der KI-Kamera zählen könnt ihr in jedem Match über „Menü“.
            </p>
          </div>
          <CancelTournament t={t} />
        </div>
      </div>
    </div>
  );
}

function BoardTitle({ children }: { children: React.ReactNode }) {
  return <div className="pb-1.5 pt-2.5 text-center text-[11px] font-bold uppercase tracking-[.08em] text-mut">{children}</div>;
}
