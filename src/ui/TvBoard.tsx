"use client";

import type { Player } from "@/data/types";
import { Flag } from "./Flag";

/**
 * Scoreboard pieces in the style of a TV darts graphic: a dark header with a
 * colour streak, white name panels (name, rank, flag) and dark score cells.
 */
export function TvHeader({ label, cols, children }: { label: string; /** Grid columns of the score cells. */ cols: string; children: React.ReactNode }) {
  return (
    <div className="relative flex items-end overflow-hidden">
      <span aria-hidden="true" className="absolute inset-y-0 -left-6 w-[70%] -skew-x-[20deg] opacity-95" style={{ background: "linear-gradient(90deg,#d63cf0 0%,#7b4dff 35%,#2f7bff 65%,rgba(47,123,255,0) 100%)" }} />
      <span className="tv-head relative min-w-0 flex-1 truncate px-3.5 pb-1.5 pt-2 text-[15px] font-bold text-white">{label}</span>
      <div className="tv-cols relative grid shrink-0 pb-1.5 text-[12px] font-semibold text-plate-mut" style={{ gridTemplateColumns: cols }}>
        {children}
      </div>
    </div>
  );
}

export function TvRow({ player, rank, active, first, cols, children, sub, below }: { player?: Player; rank?: number; active: boolean; first: boolean; cols: string; children: React.ReactNode; /** Second line under the name, only where the board is large (landscape). */ sub?: React.ReactNode; below?: React.ReactNode }) {
  return (
    <div className="tv-line relative flex">
      <div className={`relative flex min-w-0 flex-1 flex-col bg-white text-[#1c1f26] ${first ? "" : "border-t border-[#d9dce2]"}`}>
        <div className="tv-row flex h-[54px] items-center gap-2 pl-4 pr-2.5">
          {active && <span aria-label="am Wurf" className="tv-marker blink absolute left-0 top-[27px] h-0 w-0 -translate-y-1/2 border-y-[7px] border-l-[9px] border-y-transparent border-l-[#d63cf0]" />}
          <span className="min-w-0 flex-1">
            <span className="tv-name block truncate text-[22px] font-extrabold tracking-[-.01em]">
              {player?.name ?? "?"}
              {rank && <span className="tv-rank ml-1 text-[15px] font-semibold text-[#6b7180]">({rank})</span>}
            </span>
            {sub && <span className="tv-sub mt-1 truncate text-[clamp(13px,2.3dvh,20px)] font-semibold text-[#6b7180]">{sub}</span>}
          </span>
          <Flag code={player?.flag} onLight big />
        </div>
        {below}
      </div>
      <div className={`grid shrink-0 items-center ${first ? "" : "border-t border-plate-line"}`} style={{ gridTemplateColumns: cols }}>
        {children}
      </div>
      {active && <span className="absolute inset-y-0 right-0 w-1 bg-cy" />}
    </div>
  );
}
