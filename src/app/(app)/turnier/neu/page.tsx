"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Tournament } from "@/data/types";
import { DEFAULT_SETTINGS, type X01Settings } from "@/game/x01";
import { createTournament } from "@/logic/evening";
import { buildStructure } from "@/tournament/tournament";
import { Button, Card, SectionTitle, Segmented } from "@/ui/bits";
import { PlayerPicker } from "@/ui/PlayerPicker";
import { Field, SettingsForm } from "@/ui/SettingsForm";
import { PageHeader, Shell } from "@/ui/Shell";

export default function NeuesTurnier() {
  const { store, meId } = useApp();
  const router = useRouter();
  const players = useColl("players");
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const season = useMemo(() => (seasons ?? []).filter((s) => !s.closed).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null, [seasons]);
  const eveningNo = useMemo(() => (tournaments ?? []).filter((t) => season && t.seasonId === season.id && !t.playoff).length + 1, [tournaments, season]);

  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [format, setFormat] = useState<Tournament["format"]>("ko");
  const [groups, setGroups] = useState(2);
  const [advance, setAdvance] = useState(2);
  const [boards, setBoards] = useState(2);
  const [inSeason, setInSeason] = useState(true);
  const [settings, setSettings] = useState<X01Settings>(DEFAULT_SETTINGS);
  const [busy, setBusy] = useState(false);

  const countsForSeason = inSeason && !!season;
  const defaultName = countsForSeason ? `Abend ${eveningNo}` : `Turnier ${new Date().toLocaleDateString("de-DE")}`;

  // Check the structure up front so the button can explain what is wrong.
  const problem = useMemo(() => {
    if (selected.length < 2) return "Wähle mindestens 2 Spieler.";
    try {
      buildStructure({ format, players: selected, groups, advance });
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }, [selected, format, groups, advance]);

  const create = async () => {
    if (problem) return;
    setBusy(true);
    try {
      await createTournament(store, {
        name: name.trim() || defaultName,
        seasonId: countsForSeason ? season!.id : null,
        format,
        players: selected,
        groups,
        advance,
        settings,
        boards,
        createdBy: meId,
      });
      router.push("/");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <PageHeader title="Neues Turnier" />
      <div className="safe-x mx-auto flex w-full max-w-[700px] flex-col pb-10">
        <Card className="p-3">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={defaultName} maxLength={40} aria-label="Name" className="min-h-[44px] w-full rounded-lg bg-fill px-4 text-[17px] outline-none ring-link focus:ring-2" />
          {season && (
            <label className="mt-3 flex min-h-[44px] items-center justify-between gap-3 px-1 text-[16px]">
              <span>
                Zählt für die Rangliste
                <span className="block text-[13px] text-mut">
                  {season.name} · Abend {eveningNo} von {season.evenings}
                </span>
              </span>
              <input type="checkbox" checked={inSeason} onChange={(e) => setInSeason(e.target.checked)} className="h-6 w-6 accent-[var(--a-link)]" />
            </label>
          )}
        </Card>

        <SectionTitle right={<span className="num">{selected.length}</span>}>Spieler</SectionTitle>
        {players && <PlayerPicker players={players} selected={selected} onChange={setSelected} />}
        <p className="px-1 pt-2 text-[13px] text-mut">Die Auslosung ist zufällig. Bei ungerader Zahl bekommen einzelne ein Freilos.</p>

        <SectionTitle>Modus</SectionTitle>
        <Card className="flex flex-col gap-3 p-3">
          <Segmented
            label="Modus"
            value={format}
            onChange={setFormat}
            options={[
              { value: "ko", label: "K.-o." },
              { value: "groups_ko", label: "Gruppen + K.-o." },
              { value: "round_robin", label: "Jeder gg. Jeden" },
            ]}
          />
          {format === "groups_ko" && (
            <>
              <Field label="Gruppen">
                <Segmented label="Gruppen" value={String(groups)} onChange={(v) => setGroups(Number(v))} options={["2", "3", "4"].map((v) => ({ value: v, label: v }))} />
              </Field>
              <Field label="Weiter pro Gruppe">
                <Segmented label="Weiter pro Gruppe" value={String(advance)} onChange={(v) => setAdvance(Number(v))} options={["1", "2", "3"].map((v) => ({ value: v, label: v }))} />
              </Field>
            </>
          )}
          <Field label="Scheiben">
            <Segmented label="Scheiben" value={String(boards)} onChange={(v) => setBoards(Number(v))} options={["1", "2", "3"].map((v) => ({ value: v, label: v }))} />
          </Field>
        </Card>

        <SectionTitle>Spielart</SectionTitle>
        <Card className="p-3">
          <SettingsForm value={settings} onChange={setSettings} />
        </Card>

        <div className="mt-5 flex flex-col gap-1">
          <Button onClick={create} disabled={!!problem || busy}>
            Turnier starten
          </Button>
          {problem && <p className="text-center text-[13px] text-mut">{problem}</p>}
        </div>
      </div>
    </Shell>
  );
}
