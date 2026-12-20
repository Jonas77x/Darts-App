"use client";

/**
 * Speaks the caller's phrases with the phone's built-in voices (Web Speech API).
 * Works offline. iPhones have good English voices (e.g. "Daniel", British);
 * the voice can be picked in the profile. Real recorded calls could replace
 * this later without touching the game code.
 */
import { useSyncExternalStore } from "react";
import type { CallLang, Phrase } from "@/game/caller";

export type CallerPrefs = { on: boolean; voice: string | null };

const KEY = "darts.caller.v1";
const EVENT = "darts-caller";
const DEFAULT: CallerPrefs = { on: true, voice: null };

let cached: { raw: string | null; prefs: CallerPrefs } | null = null;

export function loadCaller(): CallerPrefs {
  if (typeof localStorage === "undefined") return DEFAULT;
  const raw = localStorage.getItem(KEY);
  if (cached && cached.raw === raw) return cached.prefs;
  let prefs = DEFAULT;
  try {
    prefs = raw ? { ...DEFAULT, ...JSON.parse(raw) } : DEFAULT;
  } catch {
    prefs = DEFAULT;
  }
  cached = { raw, prefs };
  return prefs;
}

export function saveCaller(p: CallerPrefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
  window.dispatchEvent(new Event(EVENT));
}

export function useCallerPrefs(): CallerPrefs {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener(EVENT, cb);
      return () => window.removeEventListener(EVENT, cb);
    },
    loadCaller,
    () => DEFAULT,
  );
}

export function speechAvailable(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** English and German voices, the deep British ones first. */
export function callerVoices(): SpeechSynthesisVoice[] {
  if (!speechAvailable()) return [];
  const score = (v: SpeechSynthesisVoice) =>
    (v.lang.startsWith("en-GB") ? 0 : v.lang.startsWith("en") ? 10 : 20) + (/daniel|arthur|oliver|fred|gordon|male|george/i.test(v.name) ? 0 : 5) + (v.localService ? 0 : 1);
  return speechSynthesis
    .getVoices()
    .filter((v) => v.lang.startsWith("en") || v.lang.startsWith("de"))
    .sort((a, b) => score(a) - score(b));
}

function pickVoice(prefs: CallerPrefs): SpeechSynthesisVoice | null {
  const voices = callerVoices();
  return voices.find((v) => v.voiceURI === prefs.voice) ?? voices[0] ?? null;
}

export function callerLang(): CallLang {
  const v = pickVoice(loadCaller());
  return v && v.lang.startsWith("de") ? "de" : "en";
}

/** Say one or more phrases in a row. Does nothing when the caller is off. onStart fires when sound begins. */
export function say(phrases: Phrase[], force = false, onStart?: () => void) {
  const prefs = loadCaller();
  if ((!prefs.on && !force) || !speechAvailable() || phrases.length === 0) return;
  const voice = pickVoice(prefs);
  // Safari on the iPhone sometimes drops speech that follows cancel() right away.
  if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
  speechSynthesis.resume();
  for (const p of phrases) {
    const u = new SpeechSynthesisUtterance(p.text);
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    }
    // A bit lower and slower sounds more like a caller on stage.
    u.pitch = p.slow ? 0.75 : 0.85;
    u.rate = p.slow ? 0.78 : 0.95;
    u.volume = 1;
    if (onStart && p === phrases[0]) u.onstart = onStart;
    speechSynthesis.speak(u);
  }
}
