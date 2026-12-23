"use client";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { useColl } from "@/data/hooks";
import { nameTaken } from "@/data/accounts";
import type { Player } from "@/data/types";
import { Badge, Button, Card, Divider, Row, SectionTitle } from "./bits";
import { PLAYER_COLORS } from "./colors";
import { Flag, FLAGS } from "./Flag";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
const field = "min-h-[44px] w-full rounded-lg bg-fill px-4 text-[16px] outline-none ring-link focus:ring-2";

/** Shrinks a picked photo to a small square (data URL), so it syncs quickly. */
async function squarePhoto(file: File, size = 160): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement("canvas");
    c.width = c.height = size;
    c.getContext("2d")!.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, size, size);
    return c.toDataURL("image/jpeg", 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Change name, photo, colour and flag of a player. Saves everything at once with "Fertig". */
export function PlayerEditor({ player, onDone }: { player: Player; onDone: () => void }) {
  const { store, sb, uid } = useApp();
  const players = useColl("players");
  const [p, setP] = useState(player);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const save = async () => {
    const name = p.name.trim();
    if (!name) return setError("Bitte einen Namen eingeben.");
    if (name.toLowerCase() !== player.name.trim().toLowerCase() && nameTaken(name, players ?? [], player.id)) return setError(`„${name}“ gibt es schon. Bitte einen anderen Namen nehmen.`);
    setBusy(true);
    setError(null);
    try {
      await store.put("players", { ...p, name, updatedAt: Date.now() });
      // Keep the member list (admins) in step with the own player's name.
      if (sb && uid && p.userId === uid && name !== player.name) await sb.from("members").update({ name }).eq("user_id", uid);
      onDone();
    } catch (e) {
      setError(`Speichern ging nicht: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="flex flex-col gap-3 p-3" onSubmit={(e) => (e.preventDefault(), void save())}>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => fileRef.current?.click()} aria-label="Foto wählen" className="relative">
          <Badge player={p} size={56} />
          <span className="absolute -bottom-1 -right-1 rounded-full bg-[#111] px-1.5 text-[11px] font-bold text-acc">Foto</span>
        </button>
        <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} maxLength={20} aria-label="Name" className={field} />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void squarePhoto(f).then((photo) => setP((q) => ({ ...q, photo })), () => setError("Das Foto ließ sich nicht laden."));
            e.target.value = "";
          }}
        />
      </div>
      {p.photo && (
        <button type="button" onClick={() => setP({ ...p, photo: null })} className="self-start text-[14px] text-link">
          Foto entfernen
        </button>
      )}
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Farbe">
        {PLAYER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={p.color === c}
            aria-label={`Farbe ${c}`}
            onClick={() => setP({ ...p, color: c })}
            className={`h-9 w-9 rounded-full ${p.color === c ? "ring-2 ring-ink ring-offset-2 ring-offset-card" : ""}`}
            style={{ background: c }}
          />
        ))}
      </div>
      <label className="flex items-center gap-3 text-[15px]">
        <span className="rounded bg-plate px-1.5 py-1">
          <Flag code={p.flag} />
        </span>
        <select value={p.flag ?? "DE"} onChange={(e) => setP({ ...p, flag: e.target.value })} aria-label="Flagge" className="min-h-[44px] flex-1 rounded-lg bg-fill px-3 text-[16px]">
          {Object.entries(FLAGS).map(([code, f]) => (
            <option key={code} value={code}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      {error && <p className="text-[14px] text-live">{error}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button kind="plain" onClick={onDone}>
          Abbrechen
        </Button>
        <Button type="submit" disabled={busy}>
          Fertig
        </Button>
      </div>
    </form>
  );
}

/** E-mail, password, sign out, delete account. */
export function AccountSection() {
  const { session, changePassword, signOut, deleteAccount } = useApp();
  const [open, setOpen] = useState<"pw" | "delete" | null>(null);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (f: () => Promise<void>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await f();
      setMsg({ ok: true, text: ok });
      setOpen(null);
      setPw("");
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SectionTitle>Konto</SectionTitle>
      <Card>
        <Row>
          <span className="flex-1">
            E-Mail
            <span className="block truncate text-[14px] text-mut">{session?.user.email}</span>
          </span>
        </Row>
        <Divider />
        {open === "pw" ? (
          <form className="flex flex-col gap-2 p-3" onSubmit={(e) => (e.preventDefault(), void run(() => changePassword(pw), "Neues Passwort gespeichert."))}>
            <input type="password" autoComplete="new-password" minLength={6} required value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Neues Passwort (mind. 6 Zeichen)" aria-label="Neues Passwort" className={field} autoFocus />
            <div className="grid grid-cols-2 gap-2">
              <Button kind="plain" onClick={() => setOpen(null)}>
                Abbrechen
              </Button>
              <Button type="submit" disabled={busy}>
                Speichern
              </Button>
            </div>
          </form>
        ) : (
          <Row onClick={() => (setOpen("pw"), setMsg(null))}>
            <span className="flex-1">Passwort ändern</span>
            <span className="text-mut">›</span>
          </Row>
        )}
        <Divider />
        {open === "delete" ? (
          <div className="flex flex-col gap-2 p-3">
            <p className="text-[15px]">Dein Konto wird gelöscht und du kommst nicht mehr in die App. Deine alten Spiele bleiben in den Tabellen, dein Spieler wird zum Gast. Das lässt sich nicht rückgängig machen.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button kind="plain" onClick={() => setOpen(null)}>
                Abbrechen
              </Button>
              <Button kind="danger" disabled={busy} onClick={() => void run(deleteAccount, "Konto gelöscht.")}>
                Endgültig löschen
              </Button>
            </div>
          </div>
        ) : (
          <Row onClick={() => (setOpen("delete"), setMsg(null))}>
            <span className="flex-1 text-live">Konto löschen</span>
          </Row>
        )}
      </Card>
      {msg && <p className={`px-1 pt-2 text-[14px] ${msg.ok ? "text-mut" : "text-live"}`}>{msg.text}</p>}
      <Button kind="danger" className="mt-6" onClick={() => void signOut()}>
        Abmelden
      </Button>
    </>
  );
}

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function Invites() {
  const { sb, session } = useApp();
  const [codes, setCodes] = useState<{ code: string; used_at: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!sb) return;
    void sb
      .from("invites")
      .select("code, used_at")
      .order("created_at", { ascending: false })
      .limit(10)
      .then(({ data }) => setCodes(data ?? []));
  }, [sb, reload]);

  const create = async () => {
    if (!sb || !session) return;
    setError(null);
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
    const { error } = await sb.from("invites").insert({ code, created_by: session.user.id });
    if (error) return setError(error.message);
    setReload((n) => n + 1);
    await share(code);
  };

  const remove = async (code: string) => {
    if (!sb) return;
    await sb.from("invites").delete().eq("code", code);
    setReload((n) => n + 1);
  };

  const link = (code: string) => `${location.origin}${base}/?code=${code}`;
  const share = async (code: string) => {
    const text = `Komm in unsere Darts-Runde! Tipp auf den Link und erstell dein Konto. Dein Code: ${code}`;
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
        <p className="text-[15px] text-mut">Nur wer einen Code hat, kann mitmachen. Jeder Code gilt für eine Person. Schick den Link per WhatsApp, dein Freund tippt drauf und erstellt sein Konto.</p>
        <Button onClick={create}>Einladung erstellen und teilen</Button>
        {error && <p className="text-[14px] text-live">{error}</p>}
        {codes.length > 0 && (
          <div className="flex flex-col">
            {codes.map((c) => (
              <div key={c.code} className="flex min-h-[44px] items-center gap-3 border-t border-line">
                <span className="num flex-1 text-[17px] font-bold tracking-widest">{c.code}</span>
                {c.used_at ? (
                  <span className="text-[13px] text-mut">eingelöst</span>
                ) : (
                  <>
                    <button className="min-h-[40px] px-2 text-[15px] text-mut" onClick={() => void remove(c.code)}>
                      Löschen
                    </button>
                    <button className="min-h-[40px] px-2 text-[15px] font-semibold text-link" onClick={() => void share(c.code)}>
                      {copied === c.code ? "Kopiert" : "Teilen"}
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

type Member = { user_id: string; name: string; is_admin: boolean };

/** Admins: everyone in the group, new password for someone who forgot it, more admins. */
export function MembersAdmin() {
  const { sb, uid } = useApp();
  const [members, setMembers] = useState<Member[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!sb) return;
    void sb
      .from("members")
      .select("user_id, name, is_admin")
      .order("created_at")
      .then(({ data }) => setMembers((data as Member[]) ?? []));
  }, [sb, reload]);

  const call = async (fn: string, args: Record<string, unknown>, ok: string) => {
    if (!sb) return;
    setMsg(null);
    const { error } = await sb.rpc(fn, args);
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok });
    if (!error) {
      setOpen(null);
      setPw("");
      setReload((n) => n + 1);
    }
  };

  return (
    <>
      <SectionTitle>Mitglieder (nur für Admins)</SectionTitle>
      <Card>
        {members.map((m, i) => (
          <div key={m.user_id}>
            {i > 0 && <Divider />}
            {open === m.user_id ? (
              <div className="flex flex-col gap-4 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-[17px] font-bold">{m.name}</span>
                  <button type="button" className="min-h-[40px] pl-4 text-[15px] font-semibold text-link" onClick={() => setOpen(null)}>
                    Schließen
                  </button>
                </div>
                <form className="flex flex-col gap-2" onSubmit={(e) => (e.preventDefault(), void call("admin_set_password", { member_id: m.user_id, new_password: pw }, `Neues Passwort für ${m.name} gesetzt. Sag es ${m.name}, ändern geht danach im Profil.`))}>
                  <div className="text-[13px] font-semibold text-mut">Passwort vergessen? Neues Passwort setzen</div>
                  <div className="flex gap-2">
                    <input type="text" autoComplete="off" minLength={6} required value={pw} onChange={(e) => setPw(e.target.value)} placeholder="mind. 6 Zeichen" aria-label="Neues Passwort" className={field} />
                    <Button type="submit" kind="plain" className="shrink-0">
                      Setzen
                    </Button>
                  </div>
                </form>
                {m.user_id !== uid && (
                  <div className="flex flex-col gap-2">
                    <div className="text-[13px] font-semibold text-mut">Admins verwalten Saison, Einladungen und Mitglieder.</div>
                    <Button kind="plain" onClick={() => void call("admin_set_admin", { member_id: m.user_id, make_admin: !m.is_admin }, m.is_admin ? `${m.name} ist kein Admin mehr.` : `${m.name} ist jetzt Admin.`)}>
                      {m.is_admin ? "Admin-Rechte wegnehmen" : "Zum Admin machen"}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <Row onClick={() => (setOpen(m.user_id), setPw(""), setMsg(null))}>
                <span className="flex-1">{m.name}</span>
                {m.is_admin && <span className="text-[13px] text-mut">Admin</span>}
                <span className="text-[14px] text-link">Verwalten</span>
              </Row>
            )}
          </div>
        ))}
      </Card>
      {msg && <p className={`px-1 pt-2 text-[14px] ${msg.ok ? "text-mut" : "text-live"}`}>{msg.text}</p>}
    </>
  );
}
