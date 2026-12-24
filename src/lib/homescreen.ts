"use client";

/**
 * Putting the app on the home screen. Every browser hides this somewhere else,
 * and only Chrome on Android lets the page offer it itself.
 *
 * On iPhone it matters most: only from the home screen does the app run full
 * screen and may send notifications. The icon there has its own storage, so
 * people have to sign in once more.
 */
import { useSyncExternalStore } from "react";

export type HomeWay =
  /** Safari from iOS 26: sharing is behind the "…" next to the address. */
  | "safari-more"
  /** Older Safari: share button at the bottom. */
  | "safari"
  /** Safari on iPad: share button at the top. */
  | "ipad"
  /** Another browser on iPhone or iPad. */
  | "ios"
  /** A page opened inside another app, which can't add icons. */
  | "ios-app"
  | "android"
  | "android-app"
  /** Already running from the home screen, or a computer. */
  | "none";

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** Safari on iPad calls itself a Mac; only the touch screen gives it away. */
export function isIos(ua = navigator.userAgent, touchPoints = navigator.maxTouchPoints): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1);
}

/** Which way leads to the home screen in this browser. */
export function homeWayFor(ua: string, touchPoints: number): HomeWay {
  if (/Android/.test(ua)) return /; wv\)|Instagram|FBAN|FBAV/.test(ua) ? "android-app" : "android";
  if (!isIos(ua, touchPoints)) return "none";
  if (!/Safari\//.test(ua) || /GSA\/|Instagram|FBAN|FBAV/.test(ua)) return "ios-app";
  // Only Safari itself says "Version/26.0"; the iOS number in there has been frozen at 18.
  const version = /CriOS|FxiOS|EdgiOS|OPT\//.test(ua) ? null : /Version\/(\d+)/.exec(ua);
  if (!version) return "ios";
  if (!/iPhone|iPod/.test(ua)) return "ipad";
  return Number(version[1]) >= 26 ? "safari-more" : "safari";
}

const never = () => () => {};

/** Server render: none, so nothing flashes. */
export function useHomeWay(): HomeWay {
  return useSyncExternalStore(
    never,
    () => (isStandalone() ? "none" : homeWayFor(navigator.userAgent, navigator.maxTouchPoints)),
    () => "none",
  );
}

type InstallPrompt = Event & { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
export type InstallState = "manual" | "ready" | "installed";

let offer: InstallPrompt | null = null;
let state: InstallState = "manual";
const listeners = new Set<() => void>();
function change(next: InstallState) {
  state = next;
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined" && /Android/.test(navigator.userAgent)) {
  // Chrome offers this once, soon after loading. Keep it for our own button.
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    offer = e as InstallPrompt;
    change("ready");
  });
  window.addEventListener("appinstalled", () => {
    offer = null;
    change("installed");
  });
}

/** "ready": installApp() can open the browser's own dialog. */
export function useInstallState(): InstallState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => "manual",
  );
}

export async function installApp() {
  const o = offer;
  if (!o) return;
  // An offer works only once. Without it the written steps come back.
  offer = null;
  await o.prompt();
  const { outcome } = await o.userChoice;
  if (state === "ready") change(outcome === "accepted" ? "installed" : "manual");
}
