"use client";

import { useApp } from "@/data/AppProvider";
import { installApp, useInstallState, type HomeWay } from "@/lib/homescreen";
import { Button } from "./bits";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** A key as it looks on the phone, inside a line of text. */
function Key({ children }: { children: React.ReactNode }) {
  return (
    <span aria-hidden="true" className="home-key">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    </span>
  );
}

const Share = () => (
  <Key>
    <path d="M12 15V3M8 6.5 12 3l4 3.5M8 10H5.5v11h13V10H16" />
  </Key>
);
const Dots = ({ upright = false }: { upright?: boolean }) => (
  <Key>
    <path strokeWidth="3.4" d={upright ? "M12 5v0M12 12v0M12 19v0" : "M5 12h0M12 12h0M19 12h0"} />
  </Key>
);
const Plus = () => (
  <Key>
    <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
    <path d="M12 8v8M8 12h8" />
  </Key>
);

const Icon = () => (
  // eslint-disable-next-line @next/next/no-img-element -- static export, one fixed size
  <img src={`${base}/apple-touch-icon.png?v=2`} alt="" width={26} height={26} className="home-icon" />
);

function Steps({ children }: { children: React.ReactNode[] }) {
  return (
    <ol className="home-steps">
      {children.map((c, i) => (
        <li key={i}>
          <span aria-hidden="true" className="home-no">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1">{c}</div>
        </li>
      ))}
    </ol>
  );
}

const Note = ({ children }: { children: React.ReactNode }) => <span className="home-note">{children}</span>;

/** How this browser puts the app on the home screen, step by step. */
export function HomeScreenSteps({ way }: { way: HomeWay }) {
  const { online } = useApp();
  const install = useInstallState();
  if (way === "none") return null;

  if (way === "android" || way === "android-app") {
    if (install === "installed")
      return (
        <p className="home-done">
          <Icon /> Fertig. Öffne die App ab jetzt über dieses Symbol auf deinem Homebildschirm.
        </p>
      );
    if (install === "ready")
      return (
        <Button onClick={() => void installApp()} className="w-full">
          App jetzt installieren
        </Button>
      );
    return (
      <Steps>
        {[
          ...(way === "android-app" ? [<>Diese Seite in Chrome öffnen.</>] : []),
          <>
            Im Browser auf <Dots upright /> tippen.
            <Note>Meist oben rechts neben der Adresse.</Note>
          </>,
          <>
            <b>„Zum Startbildschirm hinzufügen“</b> wählen und bestätigen.
          </>,
          <>
            Ab jetzt über das neue Symbol <Icon /> öffnen.
          </>,
        ]}
      </Steps>
    );
  }

  return (
    <Steps>
      {[
        ...(way === "ios-app" ? [<>Diese Seite in Safari öffnen.</>] : []),
        way === "safari-more" ? (
          <>
            Neben der Adresse auf <Dots /> tippen, dann auf <Share /> <b>„Teilen“</b>.
            <Note>Siehst du direkt das Teilen-Symbol, nimm gleich das.</Note>
          </>
        ) : way === "safari" ? (
          <>
            Unten auf <Share /> <b>„Teilen“</b> tippen.
          </>
        ) : way === "ipad" ? (
          <>
            Oben rechts auf <Share /> <b>„Teilen“</b> tippen.
          </>
        ) : (
          <>
            Im Browser auf <Share /> <b>„Teilen“</b> tippen.
            <Note>Neben der Adresse oder im Menü.</Note>
          </>
        ),
        <>
          Weiter unten <Plus /> <b>„Zum Home-Bildschirm“</b> wählen und <b>„Hinzufügen“</b> tippen.
        </>,
        <>
          Ab jetzt über das neue Symbol <Icon /> öffnen.
          {online && <Note>Dort meldest du dich einmal neu an.</Note>}
        </>,
      ]}
    </Steps>
  );
}
