"use client";

import { Button } from "./bits";

/** Asks before leaving a running game, so a stray tap doesn't end it. */
export function LeaveGame({ resumable, onStay, onLeave }: { /** Tournament match: it can be continued later. */ resumable: boolean; onStay: () => void; onLeave: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-modal="true" aria-label={resumable ? "Match verlassen?" : "Spiel abbrechen?"} onClick={onStay}>
      <div className="safe-x w-full max-w-[440px] rounded-t-[16px] bg-card px-5 pb-[max(env(safe-area-inset-bottom),20px)] pt-5 sm:rounded-[16px]" onClick={(e) => e.stopPropagation()}>
        <div className="text-[22px] font-extrabold">{resumable ? "Match verlassen?" : "Spiel abbrechen?"}</div>
        <p className="pb-4 pt-1.5 text-[15px] text-mut">
          {resumable ? "Der Spielstand bleibt gespeichert. Ihr könnt das Match später an der Scheibe weiterspielen." : "Das Spiel ist dann vorbei und kann nicht fortgesetzt werden."}
        </p>
        <div className="flex flex-col gap-2">
          <Button onClick={onStay}>Weiterspielen</Button>
          <Button kind="danger" onClick={onLeave}>
            {resumable ? "Match verlassen" : "Spiel abbrechen"}
          </Button>
        </div>
      </div>
    </div>
  );
}
