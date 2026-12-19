"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Tournament } from "@/data/types";
import { describeSettings, playMatch } from "@/game/x01";
import { matchStats } from "@/game/stats";
import { startMatch } from "@/logic/evening";
import { useEvening, usePlayers } from "@/logic/useEvening";
import { Badge, Button, Card, Divider, Row, SectionTitle } from "@/ui/bits";
import { BoardRow, LiveGame } from "@/ui/LiveGame";
import { FORMAT } from "@/ui/labels";
import { PageHeader, Shell } from "@/ui/Shell";

export default function Heute() {
  const tournaments = useColl("tournaments");
  const current = useMemo(() => (tournaments ?? []).filter((t) => t.status === "running").sort((a, b) => b.createdAt - a.createdAt)[0] ?? null, [tournaments]);
  const last = useMemo(() => (tournaments ?? []).filter((t) => t.status === "finished").sort((a, b) => b.createdAt - a.createdAt)[0] ?? null, [tournaments]);
  const today = new Date().toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });

  return (
    <Shell>
      <PageHeader title={current ? current.name : "Heute"} sub={today} />
      <div className="safe-x mx-auto flex max-w-[900px] flex-col pb-8">
        {tournaments === undefined ? null : current ? <Running t={current} /> : <Idle last={last} />}
      </div>
    </Shell>
  );
}

function Idle({ last }: { last: Tournament | null }) {
  const players = usePlayers();
  const { view } = useEvening(last);
  const winner = view?.placements ? [...view.placements].find(([, p]) => p === 1)?.[0] : null;
  return (
    <div className="flex flex-col gap-3">
      <Card className="flex flex-col gap-3 p-5">
        <p className="text-[17px]">Kein Turnier läuft gerade.</p>
        <Button href="/turnier/neu/">Turnier erstellen</Button>
        <Button kind="plain" href="/spiel/?neu=1">
          Freies Spiel
        </Button>
      </Card>
      {last && (
        <>
          <SectionTitle>Letztes Turnier</SectionTitle>
          <Card>
            <Row href={`/turnier/?id=${last.id}`}>
              {winner && <Badge player={players.get(winner)} />}
              <div className="flex-1">
                <div className="font-semibold">{last.name}</div>
                <div className="text-[13px] text-mut">{winner ? `Sieger: ${players.get(winner)?.name}` : FORMAT[last.format]}</div>
              </div>
              <span className="text-mut">›</span>
            </Row>
          </Card>
        </>
      )}
    </div>
  );
}

function Running({ t }: { t: Tournament }) {
  const { store } = useApp();
  const router = useRouter();
  const players = usePlayers();
  const { view } = useEvening(t);
  const best = useMemo(() => {
    if (!view) return null;
    let top: { finish: number; player: string; label: string } | null = null;
    for (const [slot, g] of view.games) {
      const st = matchStats(playMatch(g.settings, g.players.length, g.turns, g.starter));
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

  return (
    <div className="flex flex-col gap-3">
      <div className="px-1 text-[13px] font-semibold text-mut">
        {FORMAT[t.format]} · {t.structure.players.length} Spieler · {describeSettings(t.settings)}
      </div>

      {free.some((x) => x.match) && (
        <div className="grid gap-2 sm:grid-cols-2">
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

      <div className="overflow-hidden rounded-[10px] bg-card pb-2">
        {running.length > 0 && (
          <>
            <BoardTitle>Läuft gerade</BoardTitle>
            <div className="flex flex-col gap-1.5">
              {running.map(({ b, game }) => (
                <LiveGame key={b} game={game!} players={players} board={b} href={`/spiel/?id=${encodeURIComponent(game!.id)}`} />
              ))}
            </div>
          </>
        )}
        {done.length > 0 && (
          <>
            <BoardTitle>Fertig</BoardTitle>
            {done.slice(0, 8).map((m) => (
              <BoardRow key={m.id} a={name(m.playerA)} b={name(m.playerB)} score={[m.result!.legsA, m.result!.legsB]} dimA={m.result!.winner !== m.playerA} dimB={m.result!.winner !== m.playerB} href={`/spiel/?id=${encodeURIComponent(view.games.get(m.id)?.id ?? "")}`} />
            ))}
          </>
        )}
        {view.waiting.length > 0 && (
          <>
            <BoardTitle>Als Nächstes</BoardTitle>
            {view.waiting.slice(0, 6).map((m) => (
              <BoardRow key={m.id} a={name(m.playerA)} b={name(m.playerB)} score={null} />
            ))}
          </>
        )}
        {running.length === 0 && done.length === 0 && view.waiting.length === 0 && <div className="p-4 text-center text-mut">{view.placements ? "Turnier beendet" : "Gleich geht's los."}</div>}
      </div>

      {best && best.finish > 0 && (
        <div className="plate grit up flex">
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

      <SectionTitle>Dieses Handy</SectionTitle>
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
      <p className="px-1 text-[13px] text-mut">
        Eine Station zählt alle Matches ihrer Scheibe nacheinander: Ist ein Match vorbei, startet dort automatisch das nächste. <Link href="/station/" className="font-semibold text-link">Kamera-Station</Link>
      </p>
    </div>
  );
}

function BoardTitle({ children }: { children: React.ReactNode }) {
  return <div className="pb-1.5 pt-2.5 text-center text-[11px] font-bold uppercase tracking-[.08em] text-mut">{children}</div>;
}
