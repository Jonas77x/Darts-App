"use client";

import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { renamedNote } from "@/data/AppProvider";
import { Button } from "./bits";

/** Once after signing up: the wished name was taken, so the player is called "Ben 2" for now. */
export function RenamedNote() {
  const router = useRouter();
  const raw = useSyncExternalStore(renamedNote.watch, renamedNote.get, () => null);
  if (!raw) return null;
  const { from, to } = JSON.parse(raw) as { from: string; to: string };
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-modal="true" aria-label="Dein Name">
      <div className="safe-x w-full max-w-[440px] rounded-t-[16px] bg-card px-5 pb-[max(env(safe-area-inset-bottom),20px)] pt-5 sm:rounded-[16px]">
        <div className="text-[22px] font-extrabold">Du heißt jetzt „{to}“</div>
        <p className="pb-4 pt-1.5 text-[15px] text-mut">„{from}“ gibt es in eurer Runde schon. Damit man euch auseinanderhält, haben wir deinen Namen ergänzt. Im Profil kannst du ihn ändern.</p>
        <div className="flex flex-col gap-2">
          <Button onClick={renamedNote.clear}>Passt so</Button>
          <Button
            kind="plain"
            onClick={() => {
              renamedNote.clear();
              router.push("/profil/");
            }}
          >
            Namen ändern
          </Button>
        </div>
      </div>
    </div>
  );
}
