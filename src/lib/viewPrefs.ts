"use client";

/** What the scoring screen shows, set per phone. */
import { useSyncExternalStore } from "react";
import type { CheckoutLevel } from "@/game/checkout";

const KEY = "darts.checkout.v1";
const CAMERA_KEY = "darts.camera.v1";
const EVENT = "darts-view";

export type CheckoutPref = "off" | CheckoutLevel;

/** Stored since the first version as "1" (on) and "0" (off); "on" became the amateur chart. */
function checkoutPref(): CheckoutPref {
  const v = localStorage.getItem(KEY);
  return v === "0" ? "off" : v === "pro" ? "pro" : "amateur";
}

export function setCheckoutPref(pref: CheckoutPref) {
  localStorage.setItem(KEY, pref === "off" ? "0" : pref === "pro" ? "pro" : "1");
  window.dispatchEvent(new Event(EVENT));
}

/** Which way to finish (T20 T19 D12) to show while counting, if any. */
export function useCheckoutPref(): CheckoutPref {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    checkoutPref,
    () => "amateur",
  );
}

export function setCameraCounts(on: boolean) {
  localStorage.setItem(CAMERA_KEY, on ? "1" : "0");
  window.dispatchEvent(new Event(EVENT));
}

/** Does this phone count with the camera (true) or with the keypad? */
export function useCameraCounts(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    () => localStorage.getItem(CAMERA_KEY) === "1",
    () => false,
  );
}

const EVENING_KEY = "darts.evening.v1";

/** Several tournaments can run at once: which one the start page of this phone shows. */
export function chooseEvening(tournamentId: string) {
  localStorage.setItem(EVENING_KEY, tournamentId);
  window.dispatchEvent(new Event(EVENT));
}

/** The tournament chosen last on this phone (it may be over by now), or null. */
export function useChosenEvening(): string | null {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    () => localStorage.getItem(EVENING_KEY),
    () => null,
  );
}
