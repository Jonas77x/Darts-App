"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useApp } from "@/data/AppProvider";
import type { SupabaseStore, SyncStatus } from "@/data/supabaseStore";

const FINE: SyncStatus = { offline: false, waiting: 0 };

/** Small note at the top when the server can't be reached: nothing entered is lost. */
export function SyncNotice() {
  const { sync } = useApp();
  return sync ? <Notice sync={sync} /> : null;
}

function Notice({ sync }: { sync: SupabaseStore }) {
  const { offline, waiting } = useSyncExternalStore(sync.onStatus, sync.getStatus, () => FINE);
  return offline ? <Pill waiting={waiting} /> : null;
}

function Pill({ waiting }: { waiting: number }) {
  // A short hiccup is not worth a message.
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShow(true), 4000);
    return () => clearTimeout(timer);
  }, []);
  if (!show) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+4px)] z-40 flex justify-center px-20" role="status">
      <span className="rounded-full bg-[#1c1f26] px-3 py-1.5 text-center text-[12px] font-semibold leading-tight text-white shadow-lg">{waiting ? "Offline: wird später gesendet" : "Keine Verbindung"}</span>
    </div>
  );
}
