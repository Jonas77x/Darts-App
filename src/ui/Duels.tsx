"use client";

import { useMemo, useState } from "react";
import { useColl } from "@/data/hooks";
import type { Game, Player } from "@/data/types";
import { average, checkoutRate, fmtAvg, fmtPct, first9, type PlayerStats } from "@/game/stats";
import { headToHead } from "@/logic/duels";
import { isBot } from "@/logic/bots";
import { Card } from "./bits";
import { Flag } from "./Flag";

type Players = { get(id: string): Player | undefined };

/** Head to head of two players (or a player and a bot): wins, legs, stats side by side, last games. */
export function Duels({ games, players }: { games: Game[]; players: Players }) {
  const list = useColl("players");
  const bots = useMemo(() => [...new Set(games.flatMap((g) => g.players).filter(isBot))].sort((x, y) => Number(x.slice(4)) - Number(y.slice(4))), [games]);
  const people = useMemo(() => [...(list ?? [])].sort((x, y) => x.name.localeCompare(y.name, "de")), [list]);
  const options = [...people.map((p) => ({ id: p.id, name: p.name })), ...bots.map((id) => ({ id, name: players.get(id)?.name ?? id }))];
  const [a, setA] = useState<string | null>(null);
  const [b, setB] = useState<string | null>(null);
  // Start with the pair of the newest finished duel.
  const lastPair = useMemo(() => [...games].filter((g) => g.result && g.players.length === 2).sort((x, y) => (y.finishedAt ?? 0) - (x.finishedAt ?? 0))[0]?.players ?? null, [games]);
  const pa = a ?? lastPair?.[0] ?? options[0]?.id ?? null;
  const pb = b ?? (a === null ? lastPair?.[1] : undefined) ?? options.find((o) => o.id !== pa)?.id ?? null;
  const duel = useMemo(() => (pa && pb ? headToHead(games, pa, pb) : null), [games, pa, pb]);

  if (options.length < 2) return <Card className="p-5 text-mut">Für Duelle braucht es mindestens zwei Spieler. Lege sie im Profil an.</Card>;

  const name = (id: string | null) => (id ? (players.get(id)?.name ?? "?") : "?");
  const select = (value: string | null, set: (v: string) => void, label: string) => (
    <select value={value ?? ""} onChange={(e) => set(e.target.value)} aria-label={label} className="min-h-[44px] w-full min-w-0 rounded-lg bg-card px-3 text-[16px] font-semibold">
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );

  const total = duel ? duel.wins[0] + duel.wins[1] : 0;
  const rows: [string, (s: PlayerStats) => number, (x: number) => string][] = [
    ["Average", average, fmtAvg],
    ["First 9", first9, fmtAvg],
    ["180er", (s) => s.t180, String],
    ["140+", (s) => s.t140 + s.t180, String],
    ["Höchstes Finish", (s) => s.highestFinish, (x) => (x ? String(x) : "–")],
    ["Checkout-Quote", checkoutRate, fmtPct],
    ["Bestes Leg", (s) => (s.bestLeg ? 1000 - s.bestLeg : 0), (x) => (x ? `${1000 - x} Darts` : "–")],
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 wide:grid-cols-2 wide:gap-4">
        {select(pa, setA, "Spieler links")}
        <span className="chalk text-[18px] font-extrabold text-mut wide:hidden">v</span>
        {select(pb, setB, "Spieler rechts")}
      </div>

      {pa === pb ? (
        <Card className="p-5 text-mut">Wähle zwei verschiedene Spieler.</Card>
      ) : duel && total === 0 ? (
        <Card className="p-5 text-mut">
          {name(pa)} und {name(pb)} haben noch kein Match gegeneinander beendet.
        </Card>
      ) : (
        duel && (
          <div className="flex flex-col gap-3 wide:grid wide:grid-cols-2 wide:grid-rows-[auto_auto_1fr] wide:gap-x-4">
            <div className="plate grit relative overflow-hidden px-3 pb-4 pt-3 text-center wide:py-6">
              <span className="streak w-[130px]" style={{ top: 4, left: -16, height: 14, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
              <span className="streak w-[110px]" style={{ bottom: 8, right: -20, height: 12, background: "linear-gradient(90deg,#7b4dff,#d63cf0)", animationDelay: ".15s" }} />
              <div className="relative text-[11px] font-extrabold tracking-[.1em] text-cy">HEAD TO HEAD</div>
              <div className="relative mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                <Side player={players.get(pa!)} align="right" />
                <div className="num chalk chalkw text-[48px] font-extrabold leading-none">
                  {duel.wins[0]}
                  <span className="text-cy"> : </span>
                  {duel.wins[1]}
                </div>
                <Side player={players.get(pb!)} align="left" />
              </div>
              <div className="relative mt-2 text-[13px] font-semibold text-plate-mut">
                {total} {total === 1 ? "Match" : "Matches"} · Legs {duel.legs[0]} : {duel.legs[1]}
                {duel.streak && duel.streak.n > 1 && (
                  <>
                    {" "}
                    · {name(duel.streak.who === 0 ? pa : pb)} {duel.streak.n} Siege in Folge
                  </>
                )}
              </div>
              <div className="relative mt-3 flex h-2 overflow-hidden rounded-full bg-plate-line">
                <span className="bg-cy" style={{ width: `${(duel.wins[0] / total) * 100}%` }} />
                <span className="flex-1 bg-hi" />
              </div>
            </div>

            <Card className="overflow-hidden wide:col-start-2 wide:row-span-3 wide:row-start-1 wide:flex wide:flex-col wide:self-start">
              {rows.map(([label, f, fmt]) => {
                const x = f(duel.stats[0]);
                const y = f(duel.stats[1]);
                return (
                  <div key={label} className="num grid grid-cols-[1fr_auto_1fr] items-center border-t border-line px-4 py-2.5 first:border-t-0 wide:py-3.5">
                    <span className={`text-left text-[17px] ${x > y ? "font-extrabold" : "font-medium text-mut"}`}>{fmt(x)}</span>
                    <span className="text-[13px] font-semibold text-mut">{label}</span>
                    <span className={`text-right text-[17px] ${y > x ? "font-extrabold" : "font-medium text-mut"}`}>{fmt(y)}</span>
                  </div>
                );
              })}
            </Card>

            <div className="px-1 pt-1 text-[12px] font-bold uppercase tracking-[.08em] text-mut">Letzte Matches</div>
            <Card className="overflow-hidden wide:self-start">
              {duel.games.slice(0, 10).map((g) => (
                <div key={g.id} className="flex items-center gap-3 border-t border-line px-4 py-2.5 first:border-t-0">
                  <span className="w-[88px] shrink-0 text-[14px] text-mut">{new Date(g.at).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" })}</span>
                  <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{name(g.winner === 0 ? pa : pb)} gewinnt</span>
                  <span className="num shrink-0 text-[16px] font-bold">
                    {g.score[0]} : {g.score[1]}
                    {g.sets ? <span className="text-[12px] font-semibold text-mut"> Sets</span> : null}
                  </span>
                  <span className="w-[62px] shrink-0 text-right text-[12px] text-mut">{g.tournamentId ? "Turnier" : "Frei"}</span>
                </div>
              ))}
            </Card>
          </div>
        )
      )}
    </div>
  );
}

function Side({ player, align }: { player?: Player; align: "left" | "right" }) {
  return (
    <div className={`flex min-w-0 items-center gap-2 ${align === "right" ? "flex-row-reverse text-right" : ""}`}>
      <Flag code={player?.flag} />
      <span className="truncate text-[18px] font-bold">{player?.name ?? "?"}</span>
    </div>
  );
}
