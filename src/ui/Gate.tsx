"use client";

import { Suspense } from "react";
import { useApp } from "@/data/AppProvider";
import { Button } from "./bits";
import { Entrance, InviteWhileSignedIn, Login } from "./Login";

/** In online mode only members get in: sign in, sign up with an invitation, or redeem an invitation. */
export function Gate({ children }: { children: React.ReactNode }) {
  const { auth, online } = useApp();
  if (auth === "member")
    return (
      <>
        {children}
        {online && (
          <Suspense>
            <InviteWhileSignedIn />
          </Suspense>
        )}
      </>
    );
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
    <Entrance title="Keine Verbindung" sub="Nüchtern Darts">
      <div className="flex flex-col gap-4">
        <p className="text-[17px]">Der Server ist gerade nicht erreichbar. Prüfe dein Internet und versuch es noch einmal.</p>
        <Button onClick={retry}>Nochmal versuchen</Button>
      </div>
    </Entrance>
  );
}
