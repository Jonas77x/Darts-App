"use client";

import { bestOfToWin, type X01Settings } from "@/game/x01";
import { MODE_INFO, MODE_LABEL, type GameMode, type ModeOptions } from "@/game/modes";
import { Segmented } from "./bits";

/** Game settings: start score, legs/sets, in/out. */
export function SettingsForm({ value, onChange }: { value: X01Settings; onChange: (s: X01Settings) => void }) {
  const legsBestOf = value.legsToWin * 2 - 1;
  const setsBestOf = value.setsToWin > 0 ? value.setsToWin * 2 - 1 : 0;
  return (
    <div className="flex flex-col gap-3">
      <Field label="Startpunkte">
        <Segmented label="Startpunkte" value={String(value.start)} options={["301", "501", "701"].map((v) => ({ value: v, label: v }))} onChange={(v) => onChange({ ...value, start: Number(v) })} />
      </Field>
      <Field label={value.setsToWin > 0 ? "Legs pro Set (Best of)" : "Legs (Best of)"}>
        <Segmented label="Legs" value={String(legsBestOf)} options={["1", "3", "5", "7", "9"].map((v) => ({ value: v, label: v }))} onChange={(v) => onChange({ ...value, legsToWin: bestOfToWin(Number(v)) })} />
      </Field>
      <Field label="Sets (Best of)">
        <Segmented label="Sets" value={String(setsBestOf)} options={[{ value: "0", label: "Keine" }, ...["3", "5", "7"].map((v) => ({ value: v, label: v }))]} onChange={(v) => onChange({ ...value, setsToWin: v === "0" ? 0 : bestOfToWin(Number(v)) })} />
      </Field>
      <Field label="Check-out">
        <Segmented label="Check-out" value={value.out} options={[{ value: "double", label: "Double Out" }, { value: "single", label: "Single Out" }, { value: "master", label: "Master Out" }]} onChange={(v) => onChange({ ...value, out: v })} />
      </Field>
      <Field label="Check-in">
        <Segmented label="Check-in" value={value.doubleIn ? "double" : "straight"} options={[{ value: "straight", label: "Normal" }, { value: "double", label: "Double In" }]} onChange={(v) => onChange({ ...value, doubleIn: v === "double" })} />
      </Field>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="px-1 text-[13px] font-semibold text-mut">{label}</span>
      {children}
    </div>
  );
}

export type GameSetup = { mode: GameMode; modeOpts: ModeOptions; settings: X01Settings };

/** Choose the game (X01, Cricket, Around the Clock, Shanghai) and its settings. */
export function GameForm({ value, onChange }: { value: GameSetup; onChange: (v: GameSetup) => void }) {
  const { mode, modeOpts, settings } = value;
  const legsBestOf = settings.legsToWin * 2 - 1;
  return (
    <div className="flex flex-col gap-3">
      <Segmented
        label="Spielart"
        value={mode}
        options={[
          { value: "x01", label: "X01" },
          { value: "cricket", label: "Cricket" },
          { value: "atc", label: "Clock" },
          { value: "shanghai", label: "Shanghai" },
        ]}
        onChange={(m) => onChange({ ...value, mode: m, settings: m === "x01" ? settings : { ...settings, setsToWin: 0 } })}
      />
      {mode === "x01" ? (
        <SettingsForm value={settings} onChange={(s) => onChange({ ...value, settings: s })} />
      ) : (
        <>
          <p className="px-1 text-[14px] leading-snug text-mut">
            <b className="text-ink">{MODE_LABEL[mode]}:</b> {MODE_INFO[mode]}
          </p>
          <Field label="Legs (Best of)">
            <Segmented label="Legs" value={String(legsBestOf)} options={["1", "3", "5", "7"].map((v) => ({ value: v, label: v }))} onChange={(v) => onChange({ ...value, settings: { ...settings, legsToWin: bestOfToWin(Number(v)), setsToWin: 0 } })} />
          </Field>
          {mode === "atc" && (
            <Field label="Double und Triple">
              <Segmented label="Double und Triple" value={modeOpts.atcMulti ? "multi" : "one"} options={[{ value: "one", label: "Zählen 1 Feld" }, { value: "multi", label: "Springen 2 / 3" }]} onChange={(v) => onChange({ ...value, modeOpts: { ...modeOpts, atcMulti: v === "multi" } })} />
            </Field>
          )}
          {mode === "shanghai" && (
            <Field label="Runden">
              <Segmented label="Runden" value={String(modeOpts.shanghaiRounds ?? 7)} options={["7", "10", "20"].map((v) => ({ value: v, label: `1 bis ${v}` }))} onChange={(v) => onChange({ ...value, modeOpts: { ...modeOpts, shanghaiRounds: Number(v) } })} />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
