"use client";

import { useState } from "react";
import { Button } from "./bits";

/** Shown instead of the keypad while another phone counts this game. */
export function WatchPanel({ onTakeOver }: { onTakeOver: () => void }) {
  const [ask, setAsk] = useState(false);
  return (
    <div className="mt-auto flex flex-col gap-2 rounded-[10px] bg-card p-4">
      <div className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wide text-hi">
        <span className="blink inline-block h-2 w-2 rounded-full bg-hi" />
        Du schaust zu
      </div>
      <p className="text-[15px] text-mut">
        {ask ? "Ab jetzt zählt dieses Handy, das andere schaut dann nur noch zu. Nur nötig, wenn das andere Handy ausfällt." : "Gezählt wird auf einem anderen Handy. Du siehst jeden Dart live."}
      </p>
      {ask ? (
        <div className="grid grid-cols-2 gap-2">
          <Button kind="plain" onClick={() => setAsk(false)}>
            Abbrechen
          </Button>
          <Button onClick={onTakeOver}>Ja, hier zählen</Button>
        </div>
      ) : (
        <Button kind="plain" onClick={() => setAsk(true)}>
          Hier weiterzählen
        </Button>
      )}
    </div>
  );
}
