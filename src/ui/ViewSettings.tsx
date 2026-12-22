"use client";

import { useSyncExternalStore } from "react";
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
