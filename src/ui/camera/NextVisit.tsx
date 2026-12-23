"use client";

import { detector } from "@/lib/detector";
import type { CameraCount } from "./useCameraVisits";

/** "Weiter": the darts are out, but the station did not notice, or it saw none of them. */
export function NextVisit({ count }: { count: CameraCount }) {
  return (
    <button onClick={() => detector().nextVisit()} disabled={count.state.phase !== "live" || count.visitId === null} className="min-h-[40px] shrink-0 pl-3 text-[16px] font-semibold text-link disabled:opacity-40">
      Weiter
    </button>
  );
}
