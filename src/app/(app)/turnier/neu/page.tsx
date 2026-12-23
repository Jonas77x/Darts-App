"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { StageLength, Tournament } from "@/data/types";
import { DEFAULT_SETTINGS, type X01Settings } from "@/game/x01";
import { createTournament, stagesOf } from "@/logic/evening";
import { byStrength, canBalance, MIN_MATCHES, strengths } from "@/logic/strength";
import { buildStructure } from "@/tournament/tournament";
import { Button, Card, SectionTitle, Segmented } from "@/ui/bits";
import { PlayerPicker } from "@/ui/PlayerPicker";
import { Field, GameForm, type GameSetup } from "@/ui/SettingsForm";
import { eveningName, inSeason as inSeasonOf, seasonSettled } from "@/tournament/season";
import { chooseEvening } from "@/lib/viewPrefs";
import { PageHeader, Shell } from "@/ui/Shell";
import { TournamentInfo } from "@/ui/TournamentPreview";

export default function NeuesTurnier() {
  const { store, meId } = useApp();
  const router = useRouter();
  const players = useColl("players");
  const seasons = useColl("seasons");
  const tournaments = useColl("tournaments");
  const games = useColl("games");
  const strength = useMemo(() => strengths(games ?? []), [games]);
  const season = useMemo(() => (seasons ?? []).filter((s) => !s.closed).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null, [seasons]);
  const eveningNo = useMemo(() => (tournaments ?? []).filter((t) => season && inSeasonOf(t, season.id) && !t.playoff).length + 1, [tournaments, season]);

  const running = useMemo(() => (tournaments ?? []).filter((t) => t.status === "running"), [tournaments]);

  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [format, setFormat] = useState<Tournament["format"]>("ko");
  const [groups, setGroups] = useState(2);
  const [advance, setAdvance] = useState(2);
  const [boards, setBoards] = useState(2);
  const [inSeason, setInSeason] = useState(true);
  const [balanceWish, setBalance] = useState(true);
  const balanceable = format !== "round_robin" && canBalance(selected, strength);
  const balance = balanceable && balanceWish;
  // Worked out once, so the preview shows exactly the draw that is created (equal players are shuffled).
  const seeding = useMemo(() => byStrength(selected, strength), [selected, strength]);
  const [setup, setSetup] = useState<GameSetup>({ mode: "x01", modeOpts: {}, settings: DEFAULT_SETTINGS });
  const settings: X01Settings = setup.settings;
  const [busy, setBusy] = useState(false);

  // The play-offs have begun: the table is settled, further evenings are just for fun.
  const settled = !!season && seasonSettled(season, tournaments ?? []);
  const countsForSeason = inSeason && !!season && !settled;
  const taken = useMemo(() => (tournaments ?? []).filter((t) => season && t.seasonId === season.id).map((t) => t.name), [tournaments, season]);
  const defaultName = countsForSeason ? eveningName(eveningNo, taken) : `Turnier ${new Date().toLocaleDateString("de-DE")}`;

  // Build the structure up front: the button can explain what is wrong, and we know the rounds.
  const preview = useMemo(() => {
    if (selected.length < 2) return { problem: "Wähle mindestens 2 Spieler.", stages: [], structure: null };
    try {
      const structure = buildStructure({ format, players: balance ? seeding : selected, groups, advance });
      return { problem: null, stages: stagesOf(structure), structure };
    } catch (e) {
      return { problem: (e as Error).message, stages: [], structure: null };
    }
  }, [selected, format, groups, advance, balance, seeding]);
  const problem = preview.problem;
  const [perStage, setPerStage] = useState(false);
  const [stageLength, setStageLength] = useState<Record<string, StageLength>>({});
  const lengthOf = (key: string): StageLength => stageLength[key] ?? { legsToWin: settings.legsToWin, setsToWin: settings.setsToWin };

  const create = async () => {
    if (problem) return;
    setBusy(true);
    try {
      const t = await createTournament(store, {
        name: name.trim() || defaultName,
        seasonId: season?.id ?? null,
        excluded: season ? !countsForSeason : undefined,
        format,
        players: balance ? seeding : selected,
        balanced: balance,
        groups,
        advance,
        settings,
        mode: setup.mode,
        modeOpts: setup.modeOpts,
        stageLength: perStage ? Object.fromEntries(preview.stages.map((st) => [st.key, lengthOf(st.key)])) : undefined,
        boards,
        createdBy: meId,
      });
      // A quick double tap must not land on whatever the next page shows under the finger.
      await new Promise((r) => setTimeout(r, 450));
      chooseEvening(t.id);
      router.push("/");
    } catch {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <PageHeader title="Neues Turnier" />
      <div className="page safe-x mx-auto flex w-full max-w-[700px] flex-col pb-10 wide:grid wide:grid-cols-2 wide:items-start wide:gap-x-4">
        <div className="contents wide:flex wide:min-w-0 wide:flex-col">
          {running.length > 0 && (
            <p className="mb-3 rounded-[10px] bg-card px-4 py-3 text-[14px] leading-snug">
              <b>{running.length === 1 ? `„${running[0].name}“ läuft noch.` : `Es laufen noch ${running.length} Turniere.`}</b> Ihr könnt trotzdem starten und oben auf der Startseite wechseln. Achtet nur darauf, dass nicht beide dieselben Scheiben nutzen.
            </p>
          )}
          <Card className="p-3">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder={defaultName} maxLength={40} aria-label="Name" className="min-h-[44px] w-full rounded-lg bg-fill px-4 text-[17px] outline-none ring-link focus:ring-2" />
            {season && (
              <label className="mt-3 flex min-h-[44px] items-center justify-between gap-3 px-1 text-[16px]">
                <span>
                  Zählt für die Rangliste
                  <span className="block text-[13px] text-mut">
                    {settled ? "Die Play-offs haben begonnen, die Tabelle steht fest." : `${season.name} · Abend ${eveningNo} von ${season.evenings}`}
                  </span>
                </span>
                <input type="checkbox" checked={countsForSeason} disabled={settled} onChange={(e) => setInSeason(e.target.checked)} className="h-6 w-6 accent-[var(--a-link)] disabled:opacity-40" />
              </label>
            )}
          </Card>

          <SectionTitle right={<span className="num">{selected.length}</span>}>Spieler</SectionTitle>
          {players && <PlayerPicker players={players} selected={selected} onChange={setSelected} />}
          <p className="px-1 pt-2 text-[13px] text-mut">{balance ? "Gesetzt nach Stärke." : "Die Auslosung ist zufällig."} {format === "round_robin" ? "Bei ungerader Zahl setzt immer einer aus." : "Geht die Zahl nicht auf, bekommen einzelne ein Freilos: Sie kommen ohne Spiel eine Runde weiter."}</p>

          <SectionTitle right={<TournamentInfo structure={preview.structure} boards={boards} balanced={balance} />}>Modus</SectionTitle>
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
            {format !== "round_robin" && (
              <label className="flex min-h-[44px] items-center justify-between gap-3 px-1 text-[16px]">
                <span>
                  {format === "ko" ? "K.-o.-Baum nach Stärke setzen" : "Gruppen nach Stärke ausgleichen"}
                  <span className="block text-[13px] text-mut">
                    {!balanceable
                      ? `Geht, sobald die meisten mindestens ${MIN_MATCHES} Matches gespielt haben. Bis dahin wird ausgelost.`
                      : format === "ko"
                        ? "Die Stärksten (nach Average) treffen erst spät aufeinander, wie bei den Profis."
                        : "Die Stärksten (nach Average) kommen in verschiedene Gruppen, so sind alle Gruppen gleich stark."}
                  </span>
                </span>
                <input type="checkbox" checked={balance} disabled={!balanceable} onChange={(e) => setBalance(e.target.checked)} className="h-6 w-6 accent-[var(--a-link)] disabled:opacity-40" />
              </label>
            )}
            <Field label="Scheiben">
              <Segmented label="Scheiben" value={String(boards)} onChange={(v) => setBoards(Number(v))} options={["1", "2", "3"].map((v) => ({ value: v, label: v }))} />
            </Field>
          </Card>
        </div>
        <div className="contents wide:flex wide:min-w-0 wide:flex-col wide:-mt-4">
          <SectionTitle>Spielart</SectionTitle>
          <Card className="p-3">
            <GameForm value={setup} onChange={setSetup} />
          </Card>

          {preview.stages.length > 1 && (
            <>
              <SectionTitle>Spiellänge pro Runde</SectionTitle>
              <Card className="flex flex-col gap-3 p-3">
                <label className="flex min-h-[44px] items-center justify-between gap-3 px-1 text-[16px]">
                  <span>
                    Jede Runde einzeln einstellen
                    <span className="block text-[13px] text-mut">z. B. Finale länger als die Gruppenspiele</span>
                  </span>
                  <input type="checkbox" checked={perStage} onChange={(e) => setPerStage(e.target.checked)} className="h-6 w-6 accent-[var(--a-link)]" />
                </label>
                {perStage &&
                  preview.stages.map((st) => {
                    const len = lengthOf(st.key);
                    const set = (patch: Partial<StageLength>) => setStageLength({ ...stageLength, [st.key]: { ...len, ...patch } });
                    return (
                      <div key={st.key} className="grid grid-cols-2 items-center gap-2 border-t border-line pt-3 lg:grid-cols-[1fr_auto_auto]">
                        <span className="col-span-2 text-[15px] font-bold lg:col-span-1">{st.label}</span>
                        <select aria-label={`${st.label}: Legs`} value={len.legsToWin} onChange={(e) => set({ legsToWin: Number(e.target.value) })} className="min-h-[40px] rounded-md bg-fill px-2 text-[15px]">
                          {[1, 2, 3, 4, 5, 6].map((n) => (
                            <option key={n} value={n}>
                              {len.setsToWin > 0 ? `Set: Bo${n * 2 - 1} Legs` : `Best of ${n * 2 - 1} Legs`}
                            </option>
                          ))}
                        </select>
                        <select aria-label={`${st.label}: Sets`} value={len.setsToWin} onChange={(e) => set({ setsToWin: Number(e.target.value) })} className="min-h-[40px] rounded-md bg-fill px-2 text-[15px]">
                          <option value={0}>ohne Sets</option>
                          {[2, 3, 4].map((n) => (
                            <option key={n} value={n}>
                              Best of {n * 2 - 1} Sets
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
              </Card>
            </>
          )}

          <div className="mt-5 flex flex-col gap-1">
            <Button onClick={create} disabled={!!problem || busy}>
              {busy ? "Einen Moment …" : "Turnier starten"}
            </Button>
            {problem && <p className="text-center text-[13px] text-mut">{problem}</p>}
          </div>
        </div>
      </div>
    </Shell>
  );
}
