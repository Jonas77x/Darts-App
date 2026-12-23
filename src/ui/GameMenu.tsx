"use client";

import { useState } from "react";
import { loadCaller, saveCaller, useCallerPrefs } from "@/lib/caller";
import { setHaptics, useHaptics } from "@/lib/haptics";
import { detector } from "@/lib/detector";
import { setCheckoutHints, useCheckoutHints } from "@/lib/viewPrefs";
import { Button } from "./bits";
import { LeaveGame } from "./LeaveGame";
import { CountChoice, ThemeChoice, Toggle } from "./ViewSettings";

/**
 * Menu at the top left of the scoring screen: what the screen shows, and the
 * way out. A running game is only left after asking.
 */
export function GameMenu({ running, resumable, x01, rules, camera = null, onHistory, onLeave }: { /** Darts were thrown and this phone counts. */ running: boolean; /** Tournament match: it can be continued later. */ resumable: boolean; x01: boolean; /** The game in a few words (Cricket etc.). */ rules?: string; /** Is the camera counting? null: this phone does not count. */ camera?: boolean | null; onHistory?: () => void; onLeave: () => void }) {
  const [open, setOpen] = useState<"menu" | "leave" | null>(null);
  const caller = useCallerPrefs();
  const haptics = useHaptics();
  const checkout = useCheckoutHints();
  const close = () => setOpen(null);
  return (
    <>
      <button type="button" onClick={() => setOpen("menu")} className={camera ? "cam-key" : "flex min-h-[40px] shrink-0 items-center gap-2 pr-3 text-[16px] font-semibold text-link"}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        Menü
      </button>
      {open === "menu" && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-modal="true" aria-label="Menü" onClick={close}>
          <div className="safe-x max-h-[100dvh] w-full max-w-[440px] overflow-y-auto rounded-t-[16px] bg-card px-5 pb-[max(env(safe-area-inset-bottom),20px)] pt-5 text-left sm:rounded-[16px]" onClick={(e) => e.stopPropagation()}>
            {camera !== null && (
              <>
                <div className="pb-3 text-[22px] font-extrabold">Zählen mit</div>
                <CountChoice hint={false} />
                {camera && (
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Button
                      kind="plain"
                      className="!px-2 !text-[15px]"
                      onClick={() => {
                        close();
                        detector().openAutoSetup(true);
                      }}
                    >
                      Kamera einrichten
                    </Button>
                    <Button
                      kind="plain"
                      className="!px-2 !text-[15px]"
                      onClick={() => {
                        close();
                        void detector().restartCamera("von Hand");
                      }}
                    >
                      Kamera neu starten
                    </Button>
                  </div>
                )}
              </>
            )}
            <div className={`pb-3 text-[22px] font-extrabold ${camera !== null ? "pt-5" : ""}`}>Ansicht</div>
            <ThemeChoice />
            <div className="flex flex-col gap-1 py-3">
              {x01 && <Toggle label="Checkout-Weg anzeigen" on={checkout} onChange={setCheckoutHints} />}
              <Toggle label="Caller-Ansage" on={caller.on} onChange={(on) => saveCaller({ ...loadCaller(), on })} />
              <Toggle label="Vibration beim Tippen" on={haptics} onChange={setHaptics} />
            </div>
            <div className="flex flex-col gap-1 border-t border-line py-3 text-[13px] leading-snug text-mut">
              {rules && <p>{rules}</p>}
              <p>Double und Triple vor der Zahl antippen. 25 ist der grüne Ring in der Mitte, Bull der rote Punkt (50).</p>
              <p>Die Zahl in Klammern hinter dem Namen ist der Platz in der Rangliste.</p>
            </div>
            <div className="flex flex-col gap-2">
              {onHistory && (
                <Button
                  kind="plain"
                  onClick={() => {
                    close();
                    onHistory();
                  }}
                >
                  Verlauf und Korrektur
                </Button>
              )}
              <Button onClick={close}>{running ? "Weiterspielen" : "Fertig"}</Button>
              <Button kind="danger" onClick={() => (running ? setOpen("leave") : onLeave())}>
                {!running ? "Zur Übersicht" : resumable ? "Match verlassen" : "Spiel abbrechen"}
              </Button>
            </div>
          </div>
        </div>
      )}
      {open === "leave" && <LeaveGame resumable={resumable} onStay={close} onLeave={onLeave} />}
    </>
  );
}
