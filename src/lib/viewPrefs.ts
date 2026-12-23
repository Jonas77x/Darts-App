"use client";

/** What the scoring screen shows, set per phone. */
import { useSyncExternalStore } from "react";

const KEY = "darts.checkout.v1";
const CAMERA_KEY = "darts.camera.v1";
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
