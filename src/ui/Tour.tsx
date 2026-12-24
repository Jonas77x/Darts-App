"use client";

import { useState, useSyncExternalStore } from "react";
import { useHomeWay } from "@/lib/homescreen";
import { Button } from "./bits";
import { HomeScreenSteps } from "./HomeScreen";

const KEY = "darts.tour.v1";
const EVENT = "darts-tour";

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** Has this phone seen the tour? (Server render: yes, so nothing flashes.) */
export function useTourSeen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(KEY) === "1",
    () => true,
  );
}

export function openTour() {
  localStorage.removeItem(KEY);
  window.dispatchEvent(new Event(EVENT));
}

function closeTour() {
  localStorage.setItem(KEY, "1");
  window.dispatchEvent(new Event(EVENT));
}

type Step = { kicker: string; title: string; text: string; points: string[]; icon: React.ReactNode; /** Shows how to put the app on the home screen. */ home?: true };

const STEPS: Step[] = [
  {
    kicker: "WILLKOMMEN",
    title: "Game on!",
    text: "Eure Dart-App für den Abend: Turniere, Zählen wie im Fernsehen, Saison-Rangliste und Statistiken.",
    points: ["Unten wechselst du zwischen Start, Turnier, Rangliste und Profil (oder wisch einfach zur Seite).", "Alles klappt im Hoch- und im Querformat."],
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      </>
    ),
  },
  {
    kicker: "AM BESTEN ZUERST",
    title: "Auf den Home\u00adbildschirm",
    text: "Erst als Symbol auf deinem Homebildschirm läuft die App richtig: im Vollbild, auch quer, und mit Mitteilungen.",
    points: [],
    home: true,
    icon: (
      <>
        <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
        <path d="M12 8.5v7M8.5 12h7" />
      </>
    ),
  },
  {
    kicker: "SCHRITT 1",
    title: "Turnier erstellen",
    text: "Spieler antippen, Modus wählen (K.-o., Gruppen, Jeder gegen jeden), Spielart und Länge einstellen.",
    points: ["Die App verteilt die Matches auf eure 2 bis 3 Scheiben.", "Das Finale kann länger sein als die Gruppenspiele."],
    icon: <path d="M3 5h5v4H3zM3 15h5v4H3zM8 7h3v10H8M11 12h4M15 10h6v4h-6z" />,
  },
  {
    kicker: "SCHRITT 2",
    title: "Zählen",
    text: "Pro Scheibe ein Handy. Darts antippen: erst Double oder Triple, dann die Zahl.",
    points: ["Falsch getippt? Den Dart oben antippen und korrigieren.", "Der Checkout-Weg steht groß über der Tastatur."],
    icon: (
      <>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2" />
      </>
    ),
  },
  {
    kicker: "SCHRITT 3",
    title: "Saison und Rangliste",
    text: "Jeder Turnierabend gibt Punkte: Sieg 5, Finale 3, Halbfinale 2. Am Ende spielen die Besten die Play-offs.",
    points: ["Unter Duelle siehst du, wer gegen wen vorne liegt.", "Freundschaftsabende kannst du aus der Wertung nehmen."],
    icon: <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" />,
  },
  {
    kicker: "ALLEIN ÜBEN",
    title: "Bot und Training",
    text: "Spiel gegen den Bot mit einstellbarer Stärke, probier Cricket, Around the Clock und Shanghai oder trainiere mit Heatmap, Tipps und Übungen.",
    points: ["Diese Einführung findest du jederzeit im Profil unter Einstellungen (Zahnrad)."],
    icon: (
      <>
        <rect x="4" y="8" width="16" height="11" rx="3" />
        <path d="M12 4v4M9 13h.01M15 13h.01M9.5 16h5" />
      </>
    ),
  },
];

/** Short introduction shown on the first start (and from the profile). */
export function Tour() {
  const seen = useTourSeen();
  const [step, setStep] = useState(0);
  const way = useHomeWay();
  if (seen) return null;
  // Not needed on a computer, or when the app was opened from the home screen.
  const steps = way === "none" ? STEPS.filter((x) => !x.home) : STEPS;
  const s = steps[step];
  const last = step === steps.length - 1;
  const done = () => {
    closeTour();
    setStep(0);
  };
  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label="Einführung">
      <div key={step} className="tour-card up plate grit">
        <span className="streak w-[150px]" style={{ top: 10, right: -30, height: 16, background: "linear-gradient(90deg,#2f7bff,#d63cf0)" }} />
        <span className="streak w-[90px]" style={{ top: 32, right: 40, height: 10, background: "#d63cf0", opacity: 0.8, animationDelay: ".12s" }} />
        <div className="tour-head">
          <div className="tour-icon flex h-14 w-14 items-center justify-center rounded-xl bg-acc text-acc-ink">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {s.icon}
            </svg>
          </div>
          <div className="mt-4 text-[11px] font-extrabold tracking-[.1em] text-cy">{s.kicker}</div>
          <h2 className="tour-title chalk chalkw">{s.title}</h2>
          <p className="mt-2 text-[16px] font-medium leading-snug">{s.text}</p>
        </div>
        <div className="tour-body">
          {s.home && <HomeScreenSteps way={way} />}
          {s.points.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {s.points.map((p) => (
                <li key={p} className="flex gap-2 text-[14px] leading-snug text-plate-mut">
                  <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-cy" />
                  {p}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="tour-foot">
          <div className="tour-dots" aria-hidden="true">
            {steps.map((_, i) => (
              <span key={i} className={`h-1.5 rounded-full transition-all ${i === step ? "w-6 bg-acc" : "w-1.5 bg-plate-line"}`} />
            ))}
          </div>
          <div className="grid grid-cols-[auto_1fr] gap-2">
            {step > 0 ? (
              <Button kind="plain" onClick={() => setStep(step - 1)} className="!bg-white/10 !text-white">
                Zurück
              </Button>
            ) : (
              <Button kind="plain" onClick={done} className="!bg-white/10 !text-white">
                Überspringen
              </Button>
            )}
            <Button onClick={() => (last ? done() : setStep(step + 1))} className="uppercase tracking-wide">
              {last ? "Los geht's" : "Weiter"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
