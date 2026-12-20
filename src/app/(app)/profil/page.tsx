"use client";

import { useEffect, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import type { Player } from "@/data/types";
import { disablePush, enablePush, isStandalone, pushState, type PushState } from "@/lib/push";
import { usePlayers } from "@/logic/useEvening";
import { Badge, Button, Card, Divider, Row, SectionTitle, Segmented } from "@/ui/bits";
import { openTour } from "@/ui/Tour";
import { CallerSettings } from "@/ui/CallerSettings";
import { PLAYER_COLORS } from "@/ui/colors";
import { Flag, FLAGS } from "@/ui/Flag";
import { loadThemePref, PageHeader, saveThemePref, Shell, type ThemePref } from "@/ui/Shell";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export default function Profil() {
  const { online, meId, setMeId, session, signOut } = useApp();
  const list = useColl("players");
  const players = usePlayers();
  const me = meId ? players.get(meId) : undefined;
  const [theme, setTheme] = useState<ThemePref>("auto");
  const [standalone, setStandalone] = useState(true);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read device settings once after mount
    setTheme(loadThemePref());
    setStandalone(isStandalone());
  }, []);

  return (
    <Shell>
      <PageHeader title="Profil" sub={online ? session?.user.email : "Nur auf diesem Gerät"} />
      <div className="safe-x mx-auto flex w-full max-w-[700px] flex-col pb-10">
        <Card className="flex items-center gap-4 p-4">
          <Badge player={me} size={56} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[22px] font-bold">{me?.name ?? "Wer bist du?"}</div>
            <div className="text-[14px] text-mut">{online ? "Dein Spieler" : "Spieler auf diesem Handy"}</div>
          </div>
        </Card>
        {!online && list && list.length > 0 && (
          <div className="pt-2">
            <select value={meId ?? ""} onChange={(e) => setMeId(e.target.value || null)} aria-label="Ich bin" className="min-h-[44px] w-full rounded-lg bg-card px-3 text-[16px]">
              <option value="">Ich bin …</option>
              {[...list].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <SectionTitle>Darstellung</SectionTitle>
        <Segmented
          label="Darstellung"
          value={theme}
          onChange={(v) => {
            setTheme(v);
            saveThemePref(v);
          }}
          options={[
            { value: "auto", label: "Automatisch" },
            { value: "light", label: "Hell" },
            { value: "dark", label: "Dunkel" },
          ]}
        />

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

        {online && <Notifications />}
        {online && <Invites />}

        <SectionTitle>Caller-Ansage</SectionTitle>
        <CallerSettings />

        <SectionTitle>Spieler</SectionTitle>
        <PlayerList players={list ?? []} />

        <SectionTitle>Mehr</SectionTitle>
        <Card>
          <Row href="/station/">
            <span className="flex-1">Kamera-Station</span>
            <span className="text-mut">›</span>
          </Row>
          <Divider />
          <Row href="/spiel/?neu=1">
            <span className="flex-1">Freies Spiel</span>
            <span className="text-mut">›</span>
          </Row>
          <Divider />
          <Row onClick={openTour}>
            <span className="flex-1">Einführung ansehen</span>
            <span className="text-mut">›</span>
          </Row>
        </Card>

        {online && (
          <Button kind="danger" className="mt-6" onClick={() => void signOut()}>
            Abmelden
          </Button>
        )}
        {!online && <p className="px-1 pt-4 text-center text-[13px] text-mut">Die Daten liegen nur auf diesem Handy, bis die Online-Konten eingerichtet sind.</p>}
      </div>
    </Shell>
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
    "needs-homescreen": "Auf dem iPhone gehen Mitteilungen nur, wenn die App auf dem Home-Bildschirm liegt (siehe oben).",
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

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function Invites() {
  const { sb, session } = useApp();
  const [codes, setCodes] = useState<{ code: string; used_by: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!sb) return;
    void sb
      .from("invites")
      .select("code, used_by")
      .order("created_at", { ascending: false })
      .limit(10)
      .then(({ data }) => setCodes(data ?? []));
  }, [sb, reload]);

  const create = async () => {
    if (!sb || !session) return;
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
    const { error } = await sb.from("invites").insert({ code, created_by: session.user.id });
    if (error) return setError(error.message);
    setReload((n) => n + 1);
    await share(code);
  };

  const link = (code: string) => `${location.origin}${base}/?code=${code}`;
  const share = async (code: string) => {
    const text = `Komm in unsere Darts-Runde! Dein Code: ${code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Darts", text, url: link(code) });
        return;
      } catch {
        /* closed: fall back to copy */
      }
    }
    await navigator.clipboard?.writeText(`${text}\n${link(code)}`);
    setCopied(code);
  };

  return (
    <>
      <SectionTitle>Freunde einladen</SectionTitle>
      <Card className="flex flex-col gap-3 p-4">
        <p className="text-[15px] text-mut">Nur wer einen Code hat, kann mitmachen. Jeder Code gilt für eine Person.</p>
        <Button onClick={create}>Neuen Code erstellen</Button>
        {error && <p className="text-[14px] text-live">{error}</p>}
        {codes.length > 0 && (
          <div className="flex flex-col">
            {codes.map((c) => (
              <div key={c.code} className="flex min-h-[44px] items-center gap-3 border-t border-line">
                <span className="num flex-1 text-[17px] font-bold tracking-widest">{c.code}</span>
                {c.used_by ? (
                  <span className="text-[13px] text-mut">eingelöst</span>
                ) : (
                  <button className="min-h-[40px] px-2 text-[15px] font-semibold text-link" onClick={() => void share(c.code)}>
                    {copied === c.code ? "Kopiert" : "Teilen"}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function PlayerList({ players }: { players: Player[] }) {
  const { store } = useApp();
  const [edit, setEdit] = useState<string | null>(null);
  const [name, setName] = useState("");
  const sorted = [...players].sort((a, b) => a.name.localeCompare(b.name));
  if (sorted.length === 0) return <Card className="p-4 text-mut">Noch keine Spieler. Sie entstehen beim Anlegen eines Turniers oder Spiels.</Card>;
  return (
    <Card>
      {sorted.map((p, i) => (
        <div key={p.id}>
          {i > 0 && <Divider />}
          {edit === p.id ? (
            <form
              className="flex flex-col gap-3 p-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void store.put("players", { ...p, name: name.trim(), updatedAt: Date.now() });
                setEdit(null);
              }}
            >
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={20} aria-label="Name" className="min-h-[44px] rounded-lg bg-fill px-4 text-[16px] outline-none ring-link focus:ring-2" autoFocus />
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Farbe">
                {PLAYER_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={p.color === c}
                    aria-label={`Farbe ${c}`}
                    onClick={() => void store.put("players", { ...p, color: c, updatedAt: Date.now() })}
                    className={`h-9 w-9 rounded-full ${p.color === c ? "ring-2 ring-ink ring-offset-2 ring-offset-card" : ""}`}
                    style={{ background: c }}
                  />
                ))}
              </div>
              <label className="flex items-center gap-3 text-[15px]">
                <span className="rounded bg-plate px-1.5 py-1">
                  <Flag code={p.flag} />
                </span>
                <select value={p.flag ?? "DE"} onChange={(e) => void store.put("players", { ...p, flag: e.target.value, updatedAt: Date.now() })} aria-label="Flagge" className="min-h-[44px] flex-1 rounded-lg bg-fill px-3 text-[16px]">
                  {Object.entries(FLAGS).map(([code, f]) => (
                    <option key={code} value={code}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit">Fertig</Button>
            </form>
          ) : (
            <Row
              onClick={() => {
                setEdit(p.id);
                setName(p.name);
              }}
            >
              <Badge player={p} />
              <span className="flex-1">{p.name}</span>
              <span className="rounded bg-plate px-1 py-0.5">
                <Flag code={p.flag} showCode={false} />
              </span>
              {!p.userId && <span className="text-[13px] text-mut">Gast</span>}
              <span className="text-[14px] text-link">Ändern</span>
            </Row>
          )}
        </div>
      ))}
    </Card>
  );
}
