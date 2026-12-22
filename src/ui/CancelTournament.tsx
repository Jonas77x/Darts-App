"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApp } from "@/data/AppProvider";
import type { Tournament } from "@/data/types";
import { Button } from "./bits";

/** Who may stop (and resume) a tournament: whoever created it, and the admins. */
export function useMayManage(t: Tournament | null | undefined): boolean {
  const { online, isAdmin, meId } = useApp();
  return !!t && (!online || isAdmin || (!!meId && t.createdBy === meId));
}

/** Stops a running tournament after asking. Nothing is deleted, so it can be resumed later. */
export function CancelTournament({ t }: { t: Tournament }) {
  const { store } = useApp();
  const router = useRouter();
  const may = useMayManage(t);
  const [ask, setAsk] = useState(false);
  if (!may || t.status !== "running") return null;
  const cancel = () => {
    void store.put("tournaments", { ...t, status: "cancelled" }).catch(() => {});
    setAsk(false);
    router.push("/");
  };
  return (
    <>
      <button type="button" onClick={() => setAsk(true)} className="min-h-[44px] self-center px-4 text-[15px] font-semibold text-live">
        Turnier abbrechen
      </button>
      {ask && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 sm:items-center" role="dialog" aria-modal="true" aria-label="Turnier abbrechen?" onClick={() => setAsk(false)}>
          <div className="safe-x w-full max-w-[440px] rounded-t-[16px] bg-card px-5 pb-[max(env(safe-area-inset-bottom),20px)] pt-5 sm:rounded-[16px]" onClick={(e) => e.stopPropagation()}>
            <div className="text-[22px] font-extrabold">Turnier abbrechen?</div>
            <p className="pb-4 pt-1.5 text-[15px] text-mut">
              „{t.name}“ verschwindet für alle von der Startseite und zählt nicht für Rangliste und Elo. Unter „Turnier“ könnt ihr es später fortsetzen.
            </p>
            <div className="flex flex-col gap-2">
              <Button onClick={() => setAsk(false)}>Weiterspielen</Button>
              <Button kind="danger" onClick={cancel}>
                Turnier abbrechen
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
