"use client";

import { useState } from "react";
import { useApp } from "@/data/AppProvider";
import { newId, type Player } from "@/data/types";
import { PLAYER_COLORS } from "./colors";
import { Badge } from "./bits";

/** Tap players to select them (in order). New guests can be added on the spot. */
export function PlayerPicker({ players, selected, onChange, max }: { players: Player[]; selected: string[]; onChange: (ids: string[]) => void; max?: number }) {
  const { store } = useApp();
  const [name, setName] = useState("");
  const toggle = (id: string) => {
    if (selected.includes(id)) onChange(selected.filter((x) => x !== id));
    else if (!max || selected.length < max) onChange([...selected, id]);
  };
  const add = async () => {
    const n = name.trim();
    if (!n) return;
    const p: Player = { id: newId(), name: n, color: PLAYER_COLORS[players.length % PLAYER_COLORS.length], updatedAt: Date.now() };
    await store.put("players", p);
    setName("");
    if (!max || selected.length < max) onChange([...selected, p.id]);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {[...players].sort((a, b) => a.name.localeCompare(b.name)).map((p) => {
          const on = selected.includes(p.id);
          return (
            <button key={p.id} onClick={() => toggle(p.id)} aria-pressed={on} className={`flex min-h-[44px] items-center gap-2 rounded-full py-1 pl-1 pr-4 text-[16px] font-semibold transition ${on ? "bg-acc text-acc-ink" : "bg-card"}`}>
              <Badge player={p} size={34} />
              {p.name}
              {on && <span className="num text-[13px] opacity-80">{selected.indexOf(p.id) + 1}</span>}
            </button>
          );
        })}
      </div>
      <form className="flex gap-2" onSubmit={(e) => (e.preventDefault(), void add())}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Neuer Spieler" maxLength={20} className="min-h-[44px] min-w-0 flex-1 rounded-lg bg-card px-4 text-[16px] outline-none ring-link focus:ring-2" />
        <button type="submit" className="min-h-[44px] rounded-lg bg-fill px-4 text-[15px] font-semibold">
          Hinzufügen
        </button>
      </form>
    </div>
  );
}
