"use client";

/**
 * A short tick when a key is tapped.
 * - Android: navigator.vibrate.
 * - iPhone: Safari has no vibrate(). Since iOS 17.4 a checkbox with the `switch`
 *   attribute gives a haptic tick when the user toggles it. We put an invisible
 *   label (wired to a hidden switch) over the key, so the user's own tap toggles
 *   it. Technique as in the MIT library ios-haptics (tijn.dev). Physical feedback
 *   depends on the iOS version and the phone's settings (System Haptics).
 */
import { useSyncExternalStore } from "react";

const KEY = "darts.haptics.v1";
const EVENT = "darts-haptics";

export function hapticsOn(): boolean {
  if (typeof localStorage === "undefined") return true;
  return localStorage.getItem(KEY) !== "0";
}

export function setHaptics(on: boolean) {
  localStorage.setItem(KEY, on ? "1" : "0");
  window.dispatchEvent(new Event(EVENT));
}

export function useHaptics(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    hapticsOn,
    () => true,
  );
}

function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

let switchSupport: boolean | null = null;
function supportsSwitch(): boolean {
  if (switchSupport === null) {
    const probe = document.createElement("input");
    probe.type = "checkbox";
    probe.setAttribute("switch", "");
    switchSupport = "switch" in probe && (probe as HTMLInputElement & { switch?: boolean }).switch === true;
  }
  return switchSupport;
}

/** Ref callback for a key: gives a haptic tick on every tap while vibration is on. */
export function haptic(el: HTMLElement | null): (() => void) | void {
  if (!el || typeof window === "undefined") return;
  if (isIOS()) {
    if (!supportsSwitch()) return;
    const label = document.createElement("label");
    label.setAttribute("aria-hidden", "true");
    label.dataset.haptic = "";
    Object.assign(label.style, { position: "absolute", inset: "0", touchAction: "manipulation", borderRadius: "inherit" });
    label.style.setProperty("-webkit-tap-highlight-color", "transparent");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.setAttribute("switch", "");
    input.tabIndex = -1;
    Object.assign(input.style, { position: "absolute", width: "1px", height: "1px", margin: "0", visibility: "hidden" });
    input.addEventListener("click", (e) => e.stopPropagation());
    // Vibration switched off: the label still forwards the tap, but the switch is gone.
    const sync = () => (hapticsOn() ? input.setAttribute("switch", "") : input.removeAttribute("switch"));
    sync();
    window.addEventListener(EVENT, sync);
    label.append(input);
    const wasStatic = getComputedStyle(el).position === "static";
    if (wasStatic) el.style.position = "relative";
    el.append(label);
    return () => {
      window.removeEventListener(EVENT, sync);
      label.remove();
      if (wasStatic) el.style.position = "";
    };
  }
  if (!("vibrate" in navigator)) return;
  const buzz = () => hapticsOn() && navigator.vibrate(8);
  el.addEventListener("pointerdown", buzz);
  return () => el.removeEventListener("pointerdown", buzz);
}
