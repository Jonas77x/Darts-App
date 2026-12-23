"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { disablePush, enablePush, isStandalone, pushState, type PushState } from "@/lib/push";
import { Button, Card, Divider, Row, SectionTitle } from "@/ui/bits";
import { CallerSettings } from "@/ui/CallerSettings";
import { setHaptics, useHaptics } from "@/lib/haptics";
import { PageHeader, Shell } from "@/ui/Shell";
import { openTour } from "@/ui/Tour";
import { CountChoice, ThemeChoice, Toggle } from "@/ui/ViewSettings";
import { setCheckoutHints, useCheckoutHints } from "@/lib/viewPrefs";

export default function Einstellungen() {
  const { online } = useApp();
  const [standalone, setStandalone] = useState(true);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read device settings once after mount
    setStandalone(isStandalone());
  }, []);

  return (
    <Shell>
      <PageHeader
        title="Einstellungen"
        sub={
          <Link href="/profil/" className="inline-flex min-h-[28px] items-center">
            ‹ Profil
          </Link>
        }
      />
      <div className="page safe-x mx-auto flex w-full max-w-[700px] flex-col pb-10 wide:grid wide:grid-cols-2 wide:items-start wide:gap-x-4">
        <div className="contents wide:flex wide:min-w-0 wide:flex-col wide:-mt-4">
          <SectionTitle>Darstellung</SectionTitle>
          <ThemeChoice />

          <SectionTitle>Beim Zählen</SectionTitle>
          <Counting />

          <div className="order-1 flex flex-col wide:order-none">
            {online && <Notifications />}

            {!standalone && (
              <>
                <SectionTitle>Vollbild auf dem iPhone</SectionTitle>
                <Card className="p-4 text-[15px] leading-relaxed">
                  <ol className="list-decimal pl-5">
                    <li>Unten in Safari auf „Teilen“ tippen (Quadrat mit Pfeil).</li>
                    <li>„Zum Home-Bildschirm“ wählen und „Hinzufügen“ tippen.</li>
                    <li>Die App ab jetzt über das neue Symbol öffnen: Sie läuft dann im Vollbild, auch quer.</li>
                  </ol>
                </Card>
              </>
            )}

            <SectionTitle>Hilfe und mehr</SectionTitle>
            <Card>
              <Row onClick={openTour}>
                <span className="flex-1">Einführung ansehen</span>
                <span className="text-mut">›</span>
              </Row>
              <Divider />
              <Row href="/spiel/?neu=1">
                <span className="flex-1">Freies Spiel</span>
                <span className="text-mut">›</span>
              </Row>
              <Divider />
              <Row href="/station/">
                <span className="flex-1">
                  Kamera-Station
                  <span className="block text-[13px] text-mut">Handy an der Scheibe zählt automatisch (in Arbeit)</span>
                </span>
                <span className="text-mut">›</span>
              </Row>
            </Card>
          </div>
        </div>
        <div className="contents wide:flex wide:min-w-0 wide:flex-col wide:-mt-4">
          <SectionTitle>Caller-Ansage</SectionTitle>
          <CallerSettings />
        </div>
      </div>
    </Shell>
  );
}

function Counting() {
  const on = useHaptics();
  const checkout = useCheckoutHints();
  return (
    <Card className="flex flex-col gap-1 p-4">
      <div className="pb-2">
        <CountChoice />
      </div>
      <Toggle label="Checkout-Weg anzeigen" sub="Vorschlag steht direkt in den drei Dart-Feldern" on={checkout} onChange={setCheckoutHints} />
      <Toggle label="Vibration beim Tippen" sub="Kurzes Ticken bei jeder Zahl auf der Tastatur" on={on} onChange={setHaptics} />
      <p className="pt-1 text-[12px] leading-snug text-mut">Auf dem iPhone braucht es iOS 17.4 oder neuer und eingeschaltete „Systemhaptik“ (Einstellungen → Töne &amp; Haptik).</p>
    </Card>
  );
}

function Notifications() {
  const { sb, session } = useApp();
  const [state, setState] = useState<PushState | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void pushState().then(setState);
  }, []);
  const toggle = async () => {
    if (!sb || !session) return;
    setError(null);
    try {
      if (state === "on") await disablePush(sb);
      else await enablePush(sb, session.user.id);
      setState(await pushState());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const text: Record<PushState, string> = {
    on: "An: Du bekommst eine Nachricht, wenn in deinem Turnier ein Match vorbei ist.",
    off: "Aus. Schalte sie ein, wenn du Turniere leitest.",
    denied: "Blockiert. Erlaube Mitteilungen für diese App in den iPhone-Einstellungen.",
    "needs-homescreen": "Auf dem iPhone gehen Mitteilungen nur, wenn die App auf dem Home-Bildschirm liegt (siehe unten).",
    unsupported: "Dieser Browser kann keine Mitteilungen.",
  };
  return (
    <>
      <SectionTitle>Mitteilungen</SectionTitle>
      <Card className="flex flex-col gap-3 p-4">
        <p className="text-[15px]">{state ? text[state] : "…"}</p>
        {(state === "on" || state === "off") && (
          <Button kind={state === "on" ? "plain" : "primary"} onClick={toggle}>
            {state === "on" ? "Ausschalten" : "Einschalten"}
          </Button>
        )}
        {error && <p className="text-[14px] text-live">{error}</p>}
      </Card>
    </>
  );
}
