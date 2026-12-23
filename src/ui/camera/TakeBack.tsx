"use client";

import { useState } from "react";
import type { Dart } from "@/game/x01";
import { Button } from "../bits";

/** The last turn of a person. `darts`: null if only its sum is known (old games). */
export type LastTurn = { index: number; name: string; darts: Dart[] | null };

/**
 * "Zurück" while the camera counts: the last turn of a person can be put right
 * dart by dart, or be struck off so that it is thrown again.
 */
export function TakeBack({ last, onFix, onDrop }: { last: LastTurn | null; onFix: (turn: number, dart: number) => void; onDrop: (turn: number) => void }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} disabled={!last} className="cam-key">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M9 7l-5 5 5 5M4.5 12H15a5 5 0 0 1 0 10h-2" transform="translate(0 -3)" />
        </svg>
        Zurück
      </button>
      {open && last && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-modal="true" aria-label="Letzte Aufnahme" onClick={close}>
          <div className="safe-x w-full max-w-[440px] rounded-t-[16px] bg-card px-5 pb-[max(env(safe-area-inset-bottom),20px)] pt-5 text-left sm:rounded-[16px]" onClick={(e) => e.stopPropagation()}>
            <div className="text-[22px] font-extrabold">Letzte Aufnahme von {last.name}</div>
            {last.darts && (
              <>
                <p className="pt-1.5 text-[15px] text-mut">Welcher Dart ist falsch? Tippe ihn an und gib den richtigen Wert ein.</p>
                <div className="num grid grid-cols-3 gap-2 pt-3">
                  {last.darts.map((d, k) => (
                    <button
                      key={k}
                      onClick={() => {
                        close();
                        onFix(last.index, k);
                      }}
                      aria-label={`Dart ${k + 1}: ${d.label}, korrigieren`}
                      className="min-h-[60px] rounded-lg bg-fill text-[26px] font-extrabold"
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="flex flex-col gap-2 pt-4">
              <Button onClick={close}>Weiterspielen</Button>
              <Button
                kind="danger"
                onClick={() => {
                  close();
                  onDrop(last.index);
                }}
              >
                Streichen und neu werfen
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
