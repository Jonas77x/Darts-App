"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { useApp } from "@/data/AppProvider";
import { Button } from "./bits";

/** In online mode only members get in: sign in, sign up, or redeem an invitation. */
export function Gate({ children }: { children: React.ReactNode }) {
  const { auth } = useApp();
  if (auth === "member") return <>{children}</>;
  if (auth === "loading") return <div className="flex min-h-[100dvh] items-center justify-center text-mut">Lädt …</div>;
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}

function Login() {
  const { auth, signIn, signUp, signOut, redeem, session } = useApp();
  const params = useSearchParams();
  const [mode, setMode] = useState<"in" | "up">(params.get("code") ? "up" : "in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState(params.get("code") ?? "");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState<string | null>(null);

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

  const input = "min-h-[48px] w-full rounded-lg bg-card px-4 text-[17px] outline-none ring-link focus:ring-2";

  return (
    <main className="safe-x safe-top mx-auto flex min-h-[100dvh] w-full max-w-[440px] flex-col justify-center gap-4 pb-10">
      <div>
        <div className="text-[13px] font-semibold uppercase tracking-wide text-mut">Darts – nur für unsere Runde</div>
        <h1 className="text-[34px] font-bold">{auth === "needs-invite" ? "Einladung einlösen" : mode === "in" ? "Anmelden" : "Konto erstellen"}</h1>
      </div>

      {auth === "needs-invite" ? (
        <form className="flex flex-col gap-3" onSubmit={(e) => (e.preventDefault(), run(() => redeem(code, name)))}>
          <p className="text-[15px] text-mut">Angemeldet als {session?.user.email}. Gib deinen Einladungscode und deinen Namen ein.</p>
          <label className="flex flex-col gap-1 text-[13px] text-mut">
            Einladungscode
            <input className={`${input} uppercase`} value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" required />
          </label>
          <label className="flex flex-col gap-1 text-[13px] text-mut">
            Dein Name (wie er im Turnierbaum steht)
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} required maxLength={20} />
          </label>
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
            void run(async () => {
              if (mode === "in") await signIn(email, password);
              else {
                await signUp(email, password);
                setInfo("Konto erstellt. Falls eine Bestätigungs-Mail kommt, bitte den Link darin antippen und dann hier anmelden.");
              }
            });
          }}
        >
          <label className="flex flex-col gap-1 text-[13px] text-mut">
            E-Mail
            <input className={input} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label className="flex flex-col gap-1 text-[13px] text-mut">
            Passwort
            <input className={input} type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} required />
          </label>
          <Button type="submit" disabled={busy}>
            {mode === "in" ? "Anmelden" : "Konto erstellen"}
          </Button>
          <button type="button" onClick={() => setMode(mode === "in" ? "up" : "in")} className="min-h-[44px] text-[15px] text-link">
            {mode === "in" ? "Neu hier? Mit Einladung registrieren" : "Schon ein Konto? Anmelden"}
          </button>
          {mode === "up" && <p className="text-[13px] text-mut">Ohne Einladungscode kommst du nach der Registrierung nicht weiter. Den Code bekommst du von jemandem aus der Runde.</p>}
        </form>
      )}
      {info && <p className="rounded-lg bg-card p-3 text-[15px]">{info}</p>}
      {error && <p className="rounded-lg bg-card p-3 text-[15px] text-live">{error}</p>}
    </main>
  );
}
