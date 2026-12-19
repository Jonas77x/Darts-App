"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl, useDoc } from "@/data/hooks";
import { DEFAULT_SETTINGS } from "@/game/x01";
import { newFreeGame } from "@/logic/evening";
import { usePlayers, useSaveGame } from "@/logic/useEvening";
import { Button } from "@/ui/bits";
import { PlayerPicker } from "@/ui/PlayerPicker";
import Scoring from "@/ui/Scoring";
import { SettingsForm, Field } from "@/ui/SettingsForm";
import { PageHeader, Shell } from "@/ui/Shell";

export default function SpielPage() {
  return (
    <Suspense>
      <Spiel />
    </Suspense>
  );
}

function Spiel() {
  const params = useSearchParams();
  const id = params.get("id");
  if (!id) return <NewGame />;
  return <PlayGame id={id} />;
}

function PlayGame({ id }: { id: string }) {
  const router = useRouter();
  const tid = id.includes("~") ? id.split("~")[0] : null;
  const game = useDoc("games", id, tid);
  const t = useDoc("tournaments", tid);
  const players = usePlayers();
  const save = useSaveGame();
  if (game === undefined) return <Shell bare><div className="p-6 text-mut">Lädt …</div></Shell>;
  if (!game) return <Shell bare><div className="p-6">Spiel nicht gefunden.</div></Shell>;
  const title = game.board ? `Scheibe ${game.board}` : "Freies Spiel";
  const name = (pid: string) => players.get(pid)?.name ?? "?";
  return (
    <Shell bare>
      <Scoring
        game={game}
        players={players}
        title={t ? `${title} · ${t.name}` : title}
        onBack={() => router.push(t ? "/" : "/")}
        onSave={(g) => {
          const score = g.result ? `${g.result.legsA}:${g.result.legsB}` : "";
          const loser = g.result ? g.players.find((p) => p !== g.result!.winner)! : "";
          void save(g, game, g.result ? { title: `Match vorbei · Scheibe ${g.board ?? "–"}`, body: `${name(g.result.winner)} schlägt ${name(loser)} ${score}. Die Scheibe ist frei.` } : undefined);
        }}
        next={game.board && t ? { label: "Nächstes Match an dieser Scheibe", onClick: () => router.push(`/scheibe/?t=${t.id}&b=${game.board}`) } : null}
      />
    </Shell>
  );
}

function NewGame() {
  const { store } = useApp();
  const router = useRouter();
  const all = useColl("players");
  const [sel, setSel] = useState<string[]>([]);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  return (
    <Shell>
      <PageHeader title="Freies Spiel" sub="Ohne Turnier, zählt nicht für die Saison" />
      <div className="safe-x mx-auto flex max-w-[640px] flex-col gap-5 pb-10">
        <Field label="Spieler (Reihenfolge = Wurfreihenfolge)">
          <PlayerPicker players={all ?? []} selected={sel} onChange={setSel} max={6} />
        </Field>
        <SettingsForm value={settings} onChange={setSettings} />
        <Button
          disabled={sel.length < 1}
          onClick={async () => {
            const g = newFreeGame(sel, settings);
            await store.put("games", g);
            router.replace(`/spiel/?id=${g.id}`);
          }}
        >
          Spiel starten
        </Button>
      </div>
    </Shell>
  );
}
