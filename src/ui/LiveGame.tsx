"use client";

import Link from "next/link";
import { useMemo } from "react";
import { playMatch } from "@/game/x01";
import type { Game, Player } from "@/data/types";
import { Badge, LiveTag } from "./bits";

/** Compact live score of a game: "Jonas 141 : 60 Max", legs below. */
export function LiveGame({ game, players, title, href }: { game: Game; players: Map<string, Player>; title: string; href?: string }) {
  const st = useMemo(() => playMatch(game.settings, game.players.length, game.turns, game.starter), [game]);
  const [a, b] = game.players;
  const pa = players.get(a);
  const pb = players.get(b);
  const sets = game.settings.setsToWin > 0;
  const body = (
    <div className="rounded-[20px] bg-card px-4 py-3">
      <div className="mb-2 flex items-center justify-between text-[13px] text-mut">
        <span>{title}</span>
        {game.result ? <span className="font-semibold text-acc">Fertig</span> : <LiveTag />}
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Badge player={pa} size={28} />
          <span className={`truncate text-[17px] ${st.current === 0 ? "font-bold" : "text-mut"}`}>{pa?.name}</span>
        </div>
        <span className="num text-[28px] font-bold">
          <span key={st.remaining[0]} className={`pop inline-block ${st.current === 0 ? "" : "text-mut"}`}>{st.remaining[0]}</span>
          <span className="font-normal text-mut"> : </span>
          <span key={`b${st.remaining[1]}`} className={`pop inline-block ${st.current === 1 ? "" : "text-mut"}`}>{st.remaining[1]}</span>
        </span>
        <div className="flex min-w-0 items-center justify-end gap-2">
          <span className={`truncate text-[17px] ${st.current === 1 ? "font-bold" : "text-mut"}`}>{pb?.name}</span>
          <Badge player={pb} size={28} />
        </div>
      </div>
      <div className="num mt-1 text-center text-[13px] text-mut">
        {sets ? `Sets ${st.sets.join("–")} · Legs ${st.legsInSet.join("–")}` : `Legs ${st.legsTotal.join("–")}`}
        {st.current !== null && ` · ${players.get(game.players[st.current])?.name} wirft`}
      </div>
    </div>
  );
  return href ? (
    <Link href={href} className="block">
      {body}
    </Link>
  ) : (
    body
  );
}
