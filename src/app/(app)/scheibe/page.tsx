"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useDoc } from "@/data/hooks";
import { startMatch } from "@/logic/evening";
import { useEvening, usePlayers, useSaveGame, useWatching } from "@/logic/useEvening";
import { Button } from "@/ui/bits";
import GameScreen from "@/ui/GameScreen";
import { Shell } from "@/ui/Shell";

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
  const board = Number(params.get("b") ?? "1");
  const { store } = useApp();
  const t = useDoc("tournaments", tid);
  const players = usePlayers();
  const { view } = useEvening(t);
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
    if (!t || !match || planned || held) return;
    void startMatch(store, t, match, board);
  }, [t, match, planned, held, store, board]);

  if (t === undefined || !view) return <Shell bare><div className="p-6 text-mut">Lädt …</div></Shell>;
  if (!t) return <Shell bare><div className="p-6">Turnier nicht gefunden.</div></Shell>;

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
            <div className="text-[22px] font-semibold">{view.placements ? "Turnier beendet" : "Warte auf das nächste Match …"}</div>
          )}
          <Button kind="plain" onClick={() => router.push("/")}>
            Zur Übersicht
          </Button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell bare>
      <GameScreen
        key={game.id}
        game={game}
        players={players}
        watch={watch}
        title={`Scheibe ${board} · ${match?.label ?? ""}`}
        onBack={() => router.push("/")}
        onSave={(g) => {
          if (g.result) setHeld(g.id);
          const loser = g.result ? g.players.find((p) => p !== g.result!.winner)! : "";
          void save(g, game, g.result ? { title: `Match vorbei · Scheibe ${board}`, body: `${name(g.result.winner)} schlägt ${name(loser)} ${g.result.legsA}:${g.result.legsB}. Die Scheibe ist frei.` } : undefined);
        }}
        next={{ label: "Nächstes Match", onClick: () => setHeld(null) }}
      />
    </Shell>
  );
}
