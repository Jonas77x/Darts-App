"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { Button } from "./bits";

/** In online mode only members get in: sign in, sign up with an invitation, or redeem an invitation. */
export function Gate({ children }: { children: React.ReactNode }) {
  const { auth } = useApp();
  if (auth === "member") return <>{children}</>;
  // Only shows up if starting takes a moment (see .late).
  if (auth === "loading") return <div className="late flex min-h-[100dvh] items-center justify-center text-mut">Lädt …</div>;
  if (auth === "offline") return <NoConnection />;
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}

function NoConnection() {
  const { retry } = useApp();
  return (
    <main className="safe-x mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col justify-center gap-4">
      <h1 className="text-[28px] font-bold">Keine Verbindung</h1>
      <p className="text-[15px] text-mut">Der Server ist gerade nicht erreichbar. Prüfe dein Internet und versuch es noch einmal.</p>
      <Button onClick={retry}>Nochmal versuchen</Button>
    </main>
  );
}

const input = "min-h-[48px] w-full rounded-lg bg-card px-4 text-[17px] outline-none ring-link focus:ring-2";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] text-mut">
      {label}
      {children}
    </label>
  );
}

function Login() {
  const { auth, signIn, join, signOut, redeem, session } = useApp();
  const params = useSearchParams();
  const [mode, setMode] = useState<"in" | "up">(params.get("code") ? "up" : "in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState(params.get("code") ?? "");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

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

  const codeField = (
    <Field label="Einladungscode">
      <input className={`${input} uppercase tracking-widest`} value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" spellCheck={false} required />
    </Field>
  );
  const nameField = (
    <Field label="Dein Name (so steht er im Turnierbaum)">
      <input className={input} value={name} onChange={(e) => setName(e.target.value)} autoComplete="nickname" required maxLength={20} />
      <span className="text-[12px]">Schon als Gast mitgespielt? Dann genau den Namen von damals nehmen, deine Spiele werden übernommen.</span>
    </Field>
  );

  // Right above the button that was tapped, and scrolled into view: below the form nobody saw it.
  const problem = error && (
    <p key={error} ref={(el) => el?.scrollIntoView({ block: "center" })} role="alert" className="rounded-lg bg-card p-3 text-[15px] font-semibold text-live">
      {error}
    </p>
  );

  const title = auth === "needs-invite" ? "Einladung einlösen" : mode === "in" ? "Anmelden" : "Konto erstellen";

  return (
    <main className="safe-x safe-top mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col justify-center gap-4 pb-10">
      <div>
        <div className="text-[13px] font-semibold uppercase tracking-wide text-mut">Darts – nur für unsere Runde</div>
        <h1 className="text-[34px] font-bold">{title}</h1>
      </div>

      {auth === "needs-invite" ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => (e.preventDefault(), void run(() => redeem(code, name)))}>
          <p className="text-[15px] text-mut">Angemeldet als {session?.user.email}. Gib deinen Einladungscode und deinen Namen ein.</p>
          {codeField}
          {nameField}
          {problem}
          <Button type="submit" disabled={busy}>
            Beitreten
          </Button>
          <button type="button" onClick={() => void signOut()} className="min-h-[44px] text-[15px] text-mut">
            Abmelden
          </button>
        </form>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(() => (mode === "in" ? signIn(email, password) : join({ code, name, email, password })));
          }}
        >
          {mode === "up" && (
            <>
              <p className="text-[15px] text-mut">Du brauchst einen Einladungscode von jemandem aus der Runde. Er gilt nur für dich.</p>
              {codeField}
              {nameField}
            </>
          )}
          <Field label="E-Mail">
            <input className={input} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label={mode === "up" ? "Passwort (mindestens 6 Zeichen)" : "Passwort"}>
            <input className={input} type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          {problem}
          <Button type="submit" disabled={busy}>
            {busy ? "Einen Moment …" : mode === "in" ? "Anmelden" : "Konto erstellen"}
          </Button>
          <button
            type="button"
            onClick={() => {
              setMode(mode === "in" ? "up" : "in");
              setError(null);
            }}
            className="min-h-[44px] text-[15px] text-link"
          >
            {mode === "in" ? "Neu hier? Mit Einladung registrieren" : "Schon ein Konto? Anmelden"}
          </button>
          {mode === "in" && (
            <button type="button" onClick={() => setForgot(!forgot)} className="min-h-[44px] text-[15px] text-mut">
              Passwort vergessen?
            </button>
          )}
          {mode === "in" && forgot && <p className="rounded-lg bg-card p-3 text-[15px]">Frag einen Admin aus der Runde (zum Beispiel Jonas). Er kann dir im Profil unter „Mitglieder“ ein neues Passwort geben. Danach kannst du es im Profil selbst ändern.</p>}
        </form>
      )}
    </main>
  );
}
