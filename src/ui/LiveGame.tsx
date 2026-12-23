"use client";

import Link from "next/link";
import { useMemo } from "react";
import { playMatch } from "@/game/x01";
import { atcTarget, playMode, type GameMode } from "@/game/modes";
import type { Game, Player } from "@/data/types";

/** One row of the results board: "JONAS [2 | 1] MAX", live rows in yellow. */
export function BoardRow({ a, b, score, live, href, sub, dimA, dimB, tall }: { a: string; b: string; score: [number, number] | null; live?: boolean; href?: string; sub?: React.ReactNode; dimA?: boolean; dimB?: boolean; /** Same height as the rows of the table beside it. */ tall?: boolean }) {
  const row = (
    <>
      <div className={`grid ${tall ? "min-h-[42px] wide:min-h-[45px]" : "min-h-[42px]"} grid-cols-[minmax(0,1fr)_64px_minmax(0,1fr)] items-center text-[14px] font-extrabold uppercase ${live ? "bg-acc text-acc-ink" : "border-t border-line"}`}>
        <span className={`truncate pr-2 text-right ${dimA ? "text-mut" : ""}`}>{a}</span>
        {score ? (
          <span className={`num mx-1 flex justify-center rounded-sm py-0.5 text-[19px] ${live ? "bg-[#111] text-acc" : ""}`}>
            <span key={score[0]} className="pop inline-block w-5 text-center">{score[0]}</span>
            <span className="w-2 text-center opacity-50">|</span>
            <span key={`b${score[1]}`} className="pop inline-block w-5 text-center">{score[1]}</span>
          </span>
        ) : (
          <span className="text-center text-[13px] text-mut">v</span>
        )}
        <span className={`flex min-w-0 items-center gap-1 pl-2 ${dimB ? "text-mut" : ""}`}>
          <span className="truncate">{b}</span>
          {live && <span className="pulse text-[10px] text-live">●</span>}
        </span>
      </div>
      {sub && <div className="flex justify-between px-3 pb-1 pt-1 text-[11px] font-semibold text-mut">{sub}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="block">
      {row}
    </Link>
  ) : (
    <div>{row}</div>
  );
}

/** A running game as a yellow board row with the remaining points below. */
export function LiveGame({ game, players, board, href }: { game: Game; players: Map<string, Player>; board: number | null; href?: string }) {
  const x01 = !game.mode || game.mode === "x01";
  const st = useMemo(() => (x01 ? playMatch(game.settings, game.players.length, game.turns, game.starter) : null), [game, x01]);
  const mm = useMemo(() => (x01 ? null : playMode(game.mode as Exclude<GameMode, "x01">, game.modeOpts ?? {}, game.settings.legsToWin, game.players.length, game.turns, game.starter)), [game, x01]);
  const [a, b] = game.players;
  const sets = x01 && game.settings.setsToWin > 0;
  const score = (st ? (sets ? st.sets : st.legsTotal) : mm!.legsTotal) as number[];
  const current = st ? st.current : mm!.current;
  const side = (i: number) => {
    if (st) return `Rest ${st.remaining[i]}`;
    const l = mm!.leg;
    if (l.kind === "atc") return `Ziel ${atcTarget(l.progress[i]) === 25 ? "Bull" : (atcTarget(l.progress[i]) ?? "–")}`;
    if (l.kind === "score" || l.kind === "shanghai" || l.kind === "cricket") return `${l.score[i]} Pkt`;
    if (l.kind === "nine") return `Rest ${l.left} von ${l.target}`;
    return "";
  };
  return (
    <BoardRow
      live={!game.result}
      a={players.get(a)?.name ?? "?"}
      b={players.get(b)?.name ?? "?"}
      score={[score[0] ?? 0, score[1] ?? 0]}
      href={href}
      sub={
        <>
          <span>
            {board ? `Scheibe ${board} · ` : ""}
            {side(0)}
            {current === 0 ? " · wirft" : ""}
          </span>
          <span>
            {current === 1 ? "wirft · " : ""}
            {side(1)}
          </span>
        </>
      }
    />
  );
}
