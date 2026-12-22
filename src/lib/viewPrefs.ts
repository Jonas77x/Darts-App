"use client";

/** What the scoring screen shows, set per phone. */
import { useSyncExternalStore } from "react";

const KEY = "darts.checkout.v1";
const EVENT = "darts-view";

function checkoutOn(): boolean {
  return localStorage.getItem(KEY) !== "0";
}

export function setCheckoutHints(on: boolean) {
  localStorage.setItem(KEY, on ? "1" : "0");
  window.dispatchEvent(new Event(EVENT));
}

/** Show the way to finish (T20 T19 D12) while counting? */
export function useCheckoutHints(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    checkoutOn,
    () => true,
  );
}
