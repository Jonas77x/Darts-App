"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useDoc } from "@/data/hooks";
import { resultLocked, startMatch } from "@/logic/evening";
import { useEvening, usePlayers, useSaveGame, useWatching } from "@/logic/useEvening";
import { chooseEvening } from "@/lib/viewPrefs";
import { Button } from "@/ui/bits";
import GameScreen from "@/ui/GameScreen";
import { Shell } from "@/ui/Shell";
import { CountChoice } from "@/ui/ViewSettings";

export default function ScheibePage() {
  return (
    <Suspense>
      <Scheibe />
    </Suspense>
  );
}

/**
 * Station mode: this phone belongs to one board. It always shows the match that
 * the board should play now and starts the next one by itself.
 */
function Scheibe() {
  const params = useSearchParams();
  const router = useRouter();
  const tid = params.get("t");
  const home = () => {
    if (tid) chooseEvening(tid);
    router.push("/");
  };
  const board = Number(params.get("b") ?? "1");
  const { store } = useApp();
  const t = useDoc("tournaments", tid);
  const players = usePlayers();
  const { games, view, settled } = useEvening(t);
  const save = useSaveGame();
  const slot = view?.boardPlan.get(board);
  const match = slot ? view?.matches.find((m) => m.id === slot) : undefined;
  // After a match ends, its result stays on screen until someone taps "Nächstes Match".
  const [held, setHeld] = useState<string | null>(null);
  const heldGame = held ? view?.games.get(held) : undefined;
  const planned = slot ? view?.games.get(slot) : undefined;
  const game = heldGame ?? (planned && !planned.result ? planned : undefined);
  const watch = useWatching(game);

  // Start the planned match automatically, unless a result is still on screen.
  useEffect(() => {
    // Only when the server has confirmed the plan, so an old copy never starts a wrong match.
    if (!t || t.status === "cancelled" || !settled || !match || planned || held) return;
    void startMatch(store, t, match, board).catch(() => {});
  }, [t, settled, match, planned, held, store, board]);

  if (t === undefined || (t && !view)) return <Shell bare><div className="late p-6 text-mut">Lädt …</div></Shell>;
  if (!t || !view)
    return (
      <Shell bare>
        <div className="safe-x safe-top flex flex-col items-start gap-4">
          <p>Dieses Turnier gibt es nicht mehr.</p>
          <Button href="/">Zur Übersicht</Button>
        </div>
      </Shell>
    );

  if (t.status === "cancelled")
    return (
      <Shell bare>
        <div className="safe-x safe-top flex min-h-[100dvh] flex-col items-center justify-center gap-4 text-center">
          <div className="text-[15px] text-mut">{t.name} · Scheibe {board}</div>
          <div className="text-[22px] font-semibold">Turnier abgebrochen</div>
          <p className="max-w-[360px] text-[15px] text-mut">Hier wird nicht mehr gezählt. Der Spielstand bleibt gespeichert, falls ihr das Turnier fortsetzt.</p>
          <div className="flex w-full max-w-[320px] flex-col gap-2">
            <Button href={`/turnier/?id=${t.id}`}>Zum Turnier</Button>
            <Button kind="plain" href="/">
              Zur Übersicht
            </Button>
          </div>
        </div>
      </Shell>
    );

  const name = (pid: string | null) => (pid ? (players.get(pid)?.name ?? "?") : "offen");

  if (!game) {
    return (
      <Shell bare>
        <div className="safe-x safe-top flex min-h-[100dvh] flex-col items-center justify-center gap-4 text-center">
          <div className="text-[15px] text-mut">{t.name} · Scheibe {board}</div>
          {match ? (
            <>
              <div className="text-[28px] font-bold">
                {name(match.playerA)} – {name(match.playerB)}
              </div>
              <div className="text-mut">{match.label}</div>
              <Button
                onClick={() => void startMatch(store, t, match, board)}
              >
                Match starten
              </Button>
            </>
          ) : (
            <>
              <div className="text-[22px] font-semibold">{view.placements ? "Turnier beendet" : "Warte auf das nächste Match …"}</div>
              {view.placements && <Button href={`/turnier/?id=${t.id}`}>Ergebnis ansehen</Button>}
            </>
          )}
          {!view.placements && (
            <div className="w-full max-w-[360px]">
              <CountChoice />
            </div>
          )}
          <Button kind="plain" onClick={home}>
            Zur Übersicht
          </Button>
        </div>
      </Shell>
    );
  }

  const locked = resultLocked(t, games ?? [], game);
  return (
    <Shell bare>
      <GameScreen
        key={game.id}
        game={game}
        players={players}
        watch={watch}
        locked={locked}
        title={[`Scheibe ${board}`, view.matches.find((m) => m.id === game.slotId)?.label].filter(Boolean).join(" · ")}
        onBack={home}
        onSave={(g) => {
          if (locked) return;
          if (g.result) setHeld(g.slotId);
          const loser = g.result ? g.players.find((p) => p !== g.result!.winner)! : "";
          void save(g, game, g.result ? { title: `Match vorbei · Scheibe ${board}`, body: `${name(g.result.winner)} schlägt ${name(loser)} ${g.result.legsA}:${g.result.legsB}. Die Scheibe ist frei.` } : undefined);
        }}
        next={{ label: "Nächstes Match", onClick: () => setHeld(null) }}
      />
    </Shell>
  );
}
