"use client";

import { useState, useSyncExternalStore } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { SyncStatus } from "@/data/supabaseStore";
import { deviceId } from "@/lib/device";
import { MOVED_TO, newAddress } from "@/lib/moved";
import { disablePush } from "@/lib/push";
import { Button } from "./bits";
import { Entrance } from "./Login";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const FINE: SyncStatus = { offline: false, waiting: 0 };
const never = () => () => {};
const DAY = 86_400_000;

/** At the old address: first upload what is still on this phone, then show the way to the new address. */
export function MovedGate({ children }: { children: React.ReactNode }) {
  return MOVED_TO ? <Moved>{children}</Moved> : children;
}

function Moved({ children }: { children: React.ReactNode }) {
  const { auth, sync, sb, uid } = useApp();
  const { offline, waiting } = useSyncExternalStore(sync?.onStatus ?? never, () => sync?.getStatus() ?? FINE, () => FINE);
  /** Back to the old app: to sign in for the upload, or to finish a game. */
  const [stay, setStay] = useState<"upload" | "game" | null>(null);

  if (stay === "game" || (stay === "upload" && waiting > 0)) return children;
  if (auth === "loading") return <div className="late flex min-h-[100dvh] items-center justify-center text-mut">Lädt …</div>;
  if (waiting > 0) return <Upload signedIn={auth === "member"} offline={offline} onStay={() => setStay("upload")} />;
  return (
    <Entrance title="Wir sind umgezogen" sub="Nüchtern Darts">
      <NewAddress
        onOpen={() => {
          // Otherwise computers and Android phones would show every notification twice.
          if (sb && uid) void disablePush(sb).catch(() => {});
        }}
      />
      {auth === "member" && <FinishGame onStay={() => setStay("game")} />}
    </Entrance>
  );
}

function Upload({ signedIn, offline, onStay }: { signedIn: boolean; offline: boolean; onStay: () => void }) {
  return (
    <Entrance title="Noch kurz hochladen" sub="Nüchtern Darts">
      <div className="flex flex-col gap-4 text-[17px]" role="status">
        <p>Die App zieht um. Auf diesem Gerät liegen noch Spielstände, die nicht hochgeladen sind.</p>
        {!signedIn ? (
          <>
            <p>Melde dich hier noch einmal an, dann werden sie hochgeladen.</p>
            <Button onClick={onStay}>Anmelden</Button>
          </>
        ) : (
          <>
            <p className="font-bold">{offline ? "Gerade keine Verbindung. Lass die Seite mit Internet offen, dann geht es von allein weiter." : "Wird hochgeladen … Lass die Seite kurz offen."}</p>
            <Button kind="plain" onClick={onStay}>
              Dauert zu lange? App öffnen
            </Button>
          </>
        )}
      </div>
    </Entrance>
  );
}

function NewAddress({ onOpen }: { onOpen: () => void }) {
  const [copied, setCopied] = useState(false);
  const link = useSyncExternalStore(
    never,
    () => newAddress(MOVED_TO, base, location),
    () => `${MOVED_TO}/`,
  );
  const copy = () =>
    void navigator.clipboard.writeText(link).then(
      () => setCopied(true),
      () => {},
    );
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[17px]">Die App hat eine neue Adresse. Dein Konto, alle Spiele und die Rangliste sind dort schon da.</p>
      <a href={link} target="_blank" rel="noopener" onClick={onOpen} className="flex min-h-[56px] items-center justify-center rounded-lg bg-acc px-4 text-center text-[17px] font-bold text-acc-ink [overflow-wrap:anywhere]">
        {MOVED_TO.replace("https://", "")} öffnen
      </a>
      <ol className="home-steps">
        {[
          <>Neue Adresse in Safari oder Chrome öffnen.</>,
          <>Die neue App auf den Homebildschirm legen. Sie zeigt dir, wie es geht.</>,
          <>Dort mit derselben E-Mail und demselben Passwort anmelden.</>,
          <>Das alte Symbol vom Homebildschirm löschen.</>,
        ].map((c, i) => (
          <li key={i}>
            <span aria-hidden="true" className="home-no">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">{c}</div>
          </li>
        ))}
      </ol>
      <Button kind="plain" onClick={copy}>
        {copied ? "✓ Kopiert" : "Adresse kopieren"}
      </Button>
    </div>
  );
}

/** Nobody has to change phones in the middle of a match. */
function FinishGame({ onStay }: { onStay: () => void }) {
  const games = useColl("games");
  const [now] = useState(() => Date.now());
  const open = games?.some((g) => !g.result && !g.abandoned && g.turns.length > 0 && g.scorer === deviceId() && now - (g.startedAt ?? g.createdAt) < DAY);
  if (!open) return null;
  return (
    <Button kind="plain" onClick={onStay} className="mt-3 w-full">
      Erst das laufende Spiel zu Ende zählen
    </Button>
  );
}
