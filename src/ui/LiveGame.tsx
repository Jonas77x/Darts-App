"use client";

import Link from "next/link";
import { useMemo } from "react";
import { playMatch } from "@/game/x01";
import type { Game, Player } from "@/data/types";

/** One row of the results board: "JONAS [2 | 1] MAX", live rows in yellow. */
export function BoardRow({ a, b, score, live, href, sub, dimA, dimB }: { a: string; b: string; score: [number, number] | null; live?: boolean; href?: string; sub?: React.ReactNode; dimA?: boolean; dimB?: boolean }) {
  const row = (
    <>
      <div className={`grid min-h-[42px] grid-cols-[1fr_64px_1fr] items-center text-[14px] font-extrabold uppercase ${live ? "bg-acc text-acc-ink" : "border-t border-line"}`}>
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
  const st = useMemo(() => playMatch(game.settings, game.players.length, game.turns, game.starter), [game]);
  const [a, b] = game.players;
  const sets = game.settings.setsToWin > 0;
  const score = (sets ? st.sets : st.legsTotal) as number[];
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
            {board ? `Scheibe ${board} · ` : ""}Rest {st.remaining[0]}
            {st.current === 0 ? " · wirft" : ""}
          </span>
          <span>
            {st.current === 1 ? "wirft · " : ""}Rest {st.remaining[1]}
          </span>
        </>
      }
    />
  );
}
