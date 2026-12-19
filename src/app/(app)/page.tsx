"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Tournament } from "@/data/types";
import { describeSettings } from "@/game/x01";
import { startMatch } from "@/logic/evening";
import { useEvening, usePlayers } from "@/logic/useEvening";
import { Badge, Button, Card, Divider, Row, SectionTitle } from "@/ui/bits";
import { LiveGame } from "@/ui/LiveGame";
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
  if (!view) return null;
  const boards = Array.from({ length: t.boards }, (_, i) => i + 1);
  const name = (id: string | null) => (id ? (players.get(id)?.name ?? "?") : "offen");
  const label = (slot: string) => view.matches.find((m) => m.id === slot)?.label ?? "";

  return (
    <div className="flex flex-col">
      <div className="px-1 pb-2 text-[15px] text-mut">
        {FORMAT[t.format]} · {t.structure.players.length} Spieler · {describeSettings(t.settings)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {boards.map((b) => {
          const slot = view.boardPlan.get(b);
          const game = slot ? view.games.get(slot) : undefined;
          if (game && !game.result)
            return <LiveGame key={b} game={game} players={players} title={`Scheibe ${b} · ${label(slot!)}`} href={`/spiel/?id=${encodeURIComponent(game.id)}`} />;
          const m = slot ? view.matches.find((x) => x.id === slot) : undefined;
          return (
            <Card key={b} className="flex flex-col gap-2 px-4 py-3">
              <div className="text-[13px] text-mut">Scheibe {b} · frei</div>
              {m ? (
                <>
                  <div className="text-[19px] font-semibold">
                    {name(m.playerA)} – {name(m.playerB)}
                  </div>
                  <div className="text-[13px] text-mut">{m.label}</div>
                  <Button
                    onClick={async () => {
                      const g = await startMatch(store, t, m, b);
                      router.push(`/spiel/?id=${encodeURIComponent(g.id)}`);
                    }}
                  >
                    Match starten
                  </Button>
                </>
              ) : (
                <div className="text-[15px] text-mut">{view.placements ? "Turnier beendet" : "Wartet auf laufende Spiele"}</div>
              )}
            </Card>
          );
        })}
      </div>

      {view.waiting.length > 0 && (
        <>
          <SectionTitle>Als Nächstes</SectionTitle>
          <Card>
            {view.waiting.slice(0, 6).map((m, i) => (
              <div key={m.id}>
                {i > 0 && <Divider />}
                <Row>
                  <span className="flex-1">
                    {name(m.playerA)} – {name(m.playerB)}
                  </span>
                  <span className="text-[13px] text-mut">{m.label}</span>
                </Row>
              </div>
            ))}
          </Card>
        </>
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
      <p className="px-1 pt-2 text-[13px] text-mut">
        Eine Station zählt alle Matches ihrer Scheibe nacheinander: Ist ein Match vorbei, startet dort automatisch das nächste. <Link href="/station/" className="text-acc">Kamera-Station</Link>
      </p>
    </div>
  );
}
