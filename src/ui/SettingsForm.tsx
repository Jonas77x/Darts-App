"use client";

import { bestOfToWin, type X01Settings } from "@/game/x01";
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
