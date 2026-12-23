"use client";

import { useSyncExternalStore } from "react";
import { setCameraCounts, useCameraCounts } from "@/lib/viewPrefs";
import { loadThemePref, onThemePref, saveThemePref, type ThemePref } from "@/lib/theme";
import { Segmented } from "./bits";

export function ThemeChoice() {
  const theme = useSyncExternalStore<ThemePref>(onThemePref, loadThemePref, () => "auto");
  return (
    <Segmented
      label="Darstellung"
      value={theme}
      onChange={saveThemePref}
      options={[
        { value: "auto", label: "Automatisch" },
        { value: "light", label: "Hell" },
        { value: "dark", label: "Dunkel" },
      ]}
    />
  );
}

/** Who counts on this phone: the camera or the keypad. Stays as it was last set. */
export function CountChoice({ hint = true }: { hint?: boolean }) {
  const camera = useCameraCounts();
  return (
    <div className="flex flex-col gap-1.5">
      <Segmented
        label="Zählen mit"
        value={camera ? "camera" : "keys"}
        onChange={(v) => setCameraCounts(v === "camera")}
        options={[
          { value: "camera", label: "KI-Kamera" },
          { value: "keys", label: "Tastatur" },
        ]}
      />
      {hint && (
        <p className="px-1 text-[12px] leading-snug text-mut">
          {camera ? "Handy in die Halterung vor die Scheibe stellen, die Kamera zählt mit. " : "Du tippst jeden Dart selbst ein. "}
          Gilt für dieses Handy, bis du es änderst.
        </p>
      )}
    </div>
  );
}

export function Toggle({ label, sub, on, onChange }: { label: string; sub?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-[44px] items-center justify-between gap-3 text-[16px]">
      <span>
        {label}
        {sub && <span className="block text-[13px] text-mut">{sub}</span>}
      </span>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--a-link)]" />
    </label>
  );
}
