"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useApp } from "@/data/AppProvider";
import type { Player } from "@/data/types";
import { Button } from "./bits";
import { TvHeader, TvRow } from "./TvBoard";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** The entrance: a graphite stage with our badge, and the form under the yellow bar (side by side in landscape). */
export function Entrance({ title, sub = "Nur für unsere Runde", board, children }: { title: string; sub?: string; /** Shown on the stage below the badge. */ board?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="login">
      <div className={`login-stage plate grit ${board ? "has-board" : ""}`}>
        <span className="streak w-[190px]" style={{ top: 22, left: -46, height: 20, background: "linear-gradient(90deg,#d63cf0,#7b4dff)" }} />
        <span className="streak w-[120px]" style={{ top: 52, left: -34, height: 12, background: "#2f7bff", animationDelay: ".1s" }} />
        <span className="streak w-[180px]" style={{ bottom: 34, right: -50, height: 20, background: "linear-gradient(90deg,#2f7bff,#d63cf0)", animationDelay: ".15s" }} />
        <span className="streak w-[110px]" style={{ bottom: 18, right: 24, height: 11, background: "#7b4dff", animationDelay: ".25s" }} />
        {/* eslint-disable-next-line @next/next/no-img-element -- static export, one fixed size */}
        <img src={`${base}/badge.webp`} alt="Nüchtern Darts Championship" width={593} height={713} className="login-badge" />
        {board}
      </div>
      <div className="login-side">
        <header className="login-bar flex items-stretch bg-acc text-acc-ink">
          <span aria-hidden="true" className="login-edge shrink-0" />
          <div className="min-w-0 flex-1 py-2 pl-3 pr-4">
            <div className="truncate text-[11px] font-bold uppercase tracking-wide">{sub}</div>
            <h1 className="chalk truncate text-[26px] font-black uppercase leading-tight tracking-[.01em]">{title}</h1>
          </div>
        </header>
        <div className="login-form">{children}</div>
      </div>
    </main>
  );
}

const input = "min-h-[50px] w-full rounded-lg bg-card px-4 text-[17px] font-semibold outline-none ring-link focus:ring-2";

function Field({ label, aside, right, note, children }: { label: string; /** At the end of the label line. */ aside?: React.ReactNode; /** Inside the box, at its end. */ right?: React.ReactNode; note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="relative flex min-w-0 flex-col gap-1">
      <label className="flex flex-col gap-1">
        <span className="text-[14px] font-semibold text-mut">{label}</span>
        <span className="relative block">
          {children}
          {right}
        </span>
      </label>
      {aside && <span className="absolute -top-2.5 right-0">{aside}</span>}
      {note}
    </div>
  );
}

function PasswordField({ fresh, aside, value, onChange }: { /** A new password (sign up) instead of the current one. */ fresh: boolean; aside?: React.ReactNode; value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return (
    <Field
      label={fresh ? "Passwort (mindestens 6 Zeichen)" : "Passwort"}
      aside={aside}
      right={
        <button type="button" aria-label={show ? "Passwort verbergen" : "Passwort zeigen"} aria-pressed={show} onClick={() => setShow(!show)} className={`absolute inset-y-0 right-0 flex w-[50px] items-center justify-center ${show ? "text-ink" : "text-mut"}`}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
            <circle cx="12" cy="12" r="3" />
            {!show && <path d="M4 20 20 4" />}
          </svg>
        </button>
      }
    >
      <input className={`${input} pr-[52px]`} type={show ? "text" : "password"} autoComplete={fresh ? "new-password" : "current-password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" minLength={6} value={value} onChange={(e) => onChange(e.target.value)} required />
    </Field>
  );
}

/** Asks the server while typing whether the code is still free. undefined: not known (yet). */
function useInviteCheck(code: string): boolean | undefined {
  const { checkInvite, sb } = useApp();
  const [answer, setAnswer] = useState<{ code: string; ok: boolean } | null>(null);
  const c = code.trim().toUpperCase();
  useEffect(() => {
    if (!sb || c.length < 5) return;
    let gone = false;
    const wait = setTimeout(() => {
      void checkInvite(c).then((ok) => {
        if (!gone && ok !== null) setAnswer({ code: c, ok });
      });
    }, 350);
    return () => {
      gone = true;
      clearTimeout(wait);
    };
  }, [sb, c, checkInvite]);
  return answer?.code === c ? answer.ok : undefined;
}

/** The invitation from the link: nothing to type or to change. */
function Ticket({ code, ok }: { code: string; ok: boolean | undefined }) {
  return (
    <div className="login-ticket flex min-h-[50px] items-center gap-3 rounded-lg border-l-[6px] border-[#1f7a3a] bg-card px-4">
      <span className="login-ticket-label text-[14px] font-semibold text-mut">Einladung</span>
      <span className="num text-[17px] font-bold uppercase tracking-[.18em]">{code}</span>
      {ok && <Valid />}
    </div>
  );
}

function Valid({ className = "ml-auto" }: { className?: string }) {
  return <span className={`text-[15px] font-bold text-[#1f7a3a] in-data-[theme=dark]:text-[#4cc777] ${className}`}>✓ gültig</span>;
}

/** Codes have six characters; the check for a shorter one only counts when it is right (START). */
const CODE_LENGTH = 6;

function CodeField({ value, onChange, ok, quiet }: { value: string; onChange: (v: string) => void; ok: boolean | undefined; /** The form already shows a message. */ quiet: boolean }) {
  const bad = !quiet && ok === false && value.trim().length >= CODE_LENGTH;
  return (
    <Field
      label="Einladungscode"
      right={ok && <Valid className="pointer-events-none absolute inset-y-0 right-4 flex items-center" />}
      note={
        bad && (
          <p role="status" className="text-[14px] font-semibold text-live">
            Dieser Code ist falsch oder schon eingelöst. Hast du schon ein Konto? Dann melde dich einfach an.
          </p>
        )
      }
    >
      <input className={`${input} num uppercase tracking-[.18em]`} value={value} onChange={(e) => onChange(e.target.value)} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="next" required />
    </Field>
  );
}

function NameField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="Dein Spielername" note={<p className="text-[13px] text-mut">Schon als Gast mitgespielt? Dann genau den Namen von damals nehmen, deine Spiele werden übernommen.</p>}>
      <input className={input} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="nickname" autoCapitalize="words" autoCorrect="off" spellCheck={false} enterKeyHint="next" required maxLength={20} />
    </Field>
  );
}

/** The new player's own line on the scoreboard, while the name is being typed. */
function NameBoard({ name }: { name: string }) {
  const player: Player = { id: "new", name: name.trim() || "Dein Name", color: "", flag: "DE", updatedAt: 0 };
  return (
    <div className="login-board plate" aria-hidden="true">
      <TvHeader label="So stehst du auf der Tafel" cols="0px">
        <span />
      </TvHeader>
      <div className={name.trim() ? "" : "[&_.tv-name]:text-[#9aa0ad]"}>
        <TvRow player={player} active first cols="80px">
          <span className="num pr-3.5 text-right text-[31px] font-bold tracking-tight text-cy">501</span>
        </TvRow>
      </div>
    </div>
  );
}

/** Stable on purpose: scrolls once when the message appears, not on every key typed afterwards. */
const intoView = (el: HTMLElement | null) => el?.scrollIntoView({ block: "center" });

/** The sign-in page. With an invitation link (?code=…) it opens at "Konto erstellen". */
export function Login() {
  const { auth, signIn, join, signOut, redeem, session } = useApp();
  const params = useSearchParams();
  const linked = params.get("code");
  const [mode, setMode] = useState<"in" | "up">(linked ? "up" : "in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState(linked ?? "");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);
  const invited = auth === "needs-invite";
  const codeOk = useInviteCheck(invited || mode === "up" ? code : "");
  // From the link the code is only shown. If it turns out to be used, it becomes a field with the reason.
  const codeField = linked && code === linked && codeOk !== false ? <Ticket code={code} ok={codeOk} /> : <CodeField value={code} onChange={setCode} ok={codeOk} quiet={error !== null} />;

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // Right above the button that was tapped, and scrolled into view: below the form nobody saw it.
  const problem = error && (
    <p key={error} ref={intoView} role="alert" className="rounded-lg border-l-[6px] border-live bg-card p-3 text-[15px] font-semibold text-live">
      {error}
    </p>
  );
  const submit = (label: string) => (
    <Button type="submit" disabled={busy} className="uppercase">
      {busy ? "Einen Moment …" : label}
    </Button>
  );

  if (invited)
    return (
      <Entrance title="Einladung einlösen" board={<NameBoard name={name} />}>
        <form className="flex flex-col gap-3" onSubmit={(e) => (e.preventDefault(), void run(() => redeem(code, name)))}>
          <p className="text-[15px]">Du bist angemeldet als {session?.user.email}. Es fehlen nur noch dein Einladungscode und dein Name.</p>
          <div className="login-fields">
            {codeField}
            <NameField value={name} onChange={setName} />
          </div>
          {problem}
          <div className="login-fields pt-1">
            {submit("Beitreten")}
            <Button kind="plain" onClick={() => void signOut()}>
              Abmelden
            </Button>
          </div>
        </form>
      </Entrance>
    );

  const up = mode === "up";
  return (
    <Entrance title={up ? "Konto erstellen" : "Anmelden"} sub={up && linked ? "Du bist eingeladen" : undefined} board={up ? <NameBoard name={name} /> : undefined}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => (up ? join({ code, name, email, password }) : signIn(email, password)));
        }}
      >
        <div className={up ? "login-fields" : "flex flex-col gap-3"}>
          {up && (
            <>
              {codeField}
              <NameField value={name} onChange={setName} />
            </>
          )}
          <Field label="E-Mail">
            <input className={input} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <PasswordField
            key={mode}
            fresh={up}
            value={password}
            onChange={setPassword}
            aside={
              !up && (
                <button type="button" aria-expanded={forgot} onClick={() => setForgot(!forgot)} className="min-h-[40px] pl-4 text-[14px] font-semibold text-link">
                  Passwort vergessen?
                </button>
              )
            }
          />
        </div>
        {!up && forgot && (
          <p ref={intoView} className="rounded-lg border-l-[6px] border-cy bg-card p-3 text-[15px]">
            Frag einen Admin aus der Runde (zum Beispiel Jonas). Er kann dir im Profil unter „Mitglieder“ ein neues Passwort geben. Danach kannst du es im Profil selbst ändern.
          </p>
        )}
        {problem}
        <div className="login-fields pt-1">
          {submit(up ? "Konto erstellen" : "Anmelden")}
          <Button
            kind="plain"
            onClick={() => {
              setMode(up ? "in" : "up");
              setError(null);
            }}
          >
            {up ? "Ich habe schon ein Konto" : "Neu hier? Konto erstellen"}
          </Button>
        </div>
      </form>
    </Entrance>
  );
}

/**
 * An invitation link opened where somebody is signed in already: without a word it would just show the app.
 * Used codes are only taken out of the address (the own one after signing up, an old bookmark).
 */
export function InviteWhileSignedIn() {
  const { signOut } = useApp();
  const code = useSearchParams().get("code") ?? "";
  const ok = useInviteCheck(code);
  const [busy, setBusy] = useState(false);
  // Next follows this change of the address, so the code is gone for the next render.
  const drop = () => window.history.replaceState(null, "", window.location.pathname);
  useEffect(() => {
    if (ok === false) drop();
  }, [ok]);
  if (!code || !ok) return null;
  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto bg-app" role="dialog" aria-modal="true" aria-label="Einladung">
      <Entrance title="Einladung" sub="Schon angemeldet">
        <div className="flex flex-col gap-3">
          <p className="text-[17px]">Auf diesem Gerät ist schon ein Konto angemeldet. Diese Einladung ist für jemanden, der noch kein Konto hat.</p>
          <Ticket code={code} ok={ok} />
          <div className="login-fields pt-1">
            <Button onClick={drop} className="uppercase">
              Weiter zur App
            </Button>
            <Button
              kind="plain"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void signOut().finally(() => setBusy(false));
              }}
            >
              Abmelden und neues Konto
            </Button>
          </div>
        </div>
      </Entrance>
    </div>
  );
}
