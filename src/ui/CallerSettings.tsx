"use client";

import { useState, useSyncExternalStore } from "react";
import { callPhrase, requirePhrase } from "@/game/caller";
import { callerVoices, loadCaller, saveCaller, say, speechAvailable, useCallerPrefs } from "@/lib/caller";
import { Card } from "./bits";

function useVoiceCount(): number {
  return useSyncExternalStore(
    (cb) => {
      if (!speechAvailable()) return () => {};
      speechSynthesis.addEventListener("voiceschanged", cb);
      return () => speechSynthesis.removeEventListener("voiceschanged", cb);
    },
    () => (speechAvailable() ? speechSynthesis.getVoices().length : 0),
    () => 0,
  );
}

/** Profile section: caller on/off, which voice, try it. */
export function CallerSettings() {
  const prefs = useCallerPrefs();
  const available = useSyncExternalStore(
    () => () => {},
    speechAvailable,
    () => true,
  );
  const count = useVoiceCount();
  const voices = count > 0 ? callerVoices() : [];
  const current = voices.find((v) => v.voiceURI === prefs.voice) ?? voices[0];
  const [testState, setTestState] = useState<"idle" | "waiting" | "playing" | "silent">("idle");
  const test = () => {
    const de = current?.lang.startsWith("de");
    const lang = de ? "de" : "en";
    setTestState("waiting");
    let started = false;
    say([callPhrase({ kind: "score", points: 180 }, lang), requirePhrase("Jonas", 121, lang)], true, () => {
      started = true;
      setTestState("playing");
    });
    setTimeout(() => !started && setTestState("silent"), 2500);
  };
  if (!available) return <Card className="p-4 text-[15px] text-mut">Dieser Browser kann keine Ansagen sprechen.</Card>;
  return (
    <Card className="flex flex-col gap-3 p-4">
      <label className="flex min-h-[44px] items-center justify-between gap-3 text-[16px]">
        <span>
          Ansagen wie im Fernsehen
          <span className="block text-[13px] text-mut">Punkte, „No score“, „Game shot“ und was der Nächste braucht</span>
        </span>
        <input type="checkbox" checked={prefs.on} onChange={(e) => saveCaller({ ...loadCaller(), on: e.target.checked })} className="h-6 w-6 accent-[var(--a-link)]" />
      </label>
      {voices.length > 0 && (
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-mut">
          Stimme
          <select value={current?.voiceURI ?? ""} onChange={(e) => saveCaller({ ...loadCaller(), voice: e.target.value })} className="min-h-[44px] rounded-lg bg-fill px-3 text-[16px] font-normal text-ink">
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} ({v.lang})
              </option>
            ))}
          </select>
        </label>
      )}
      <button onClick={test} className="min-h-[44px] rounded-lg bg-[#111] text-[16px] font-bold text-acc">
        {testState === "playing" ? "Läuft …" : "Probe hören: „One hundred and eighty!“"}
      </button>
      {testState === "silent" && <p className="rounded-lg bg-fill p-3 text-[14px] font-semibold leading-snug">Die Stimme ist nicht gestartet. Probier es noch einmal und prüf die Lautstärke.</p>}
      <p className="rounded-lg bg-fill p-3 text-[14px] leading-snug">
        <b>Kein Ton?</b> Auf dem iPhone bleibt die Ansage stumm, solange die <b>Stummschaltung</b> an ist (Schalter oder Aktionstaste an der Seite, im Kontrollzentrum die Glocke). Stummschaltung aus, Lautstärke hoch, dann noch einmal „Probe hören“.
      </p>
      <p className="text-[12px] leading-snug text-mut">Tipp fürs iPhone: Unter Einstellungen → Bedienungshilfen → Gesprochene Inhalte → Stimmen → Englisch lassen sich bessere Stimmen laden (z. B. „Daniel“ oder eine „Premium“-Stimme). Danach hier auswählen.</p>
    </Card>
  );
}
