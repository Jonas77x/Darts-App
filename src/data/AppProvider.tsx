"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { LocalStore } from "./localStore";
import { SupabaseStore } from "./supabaseStore";
import type { Store } from "./store";
import { ONLINE, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";
import type { Player } from "./types";
import { newId } from "./types";
import { PLAYER_COLORS } from "@/ui/colors";

type AuthState = "loading" | "signed-out" | "needs-invite" | "member";

type App = {
  store: Store;
  online: boolean;
  sb: SupabaseClient | null;
  auth: AuthState;
  session: Session | null;
  /** The player that belongs to this account / device. */
  meId: string | null;
  setMeId: (id: string | null) => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  redeem: (code: string, name: string) => Promise<void>;
};

const Ctx = createContext<App | null>(null);

const ME_KEY = "darts.me.v1";

let client: SupabaseClient | null = null;
async function getClient(): Promise<SupabaseClient | null> {
  if (!ONLINE) return null;
  if (!client) {
    const { createClient } = await import("@supabase/supabase-js");
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  }
  return client;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [sb, setSb] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [auth, setAuth] = useState<AuthState>(ONLINE ? "loading" : "member");
  const [meId, setMeIdState] = useState<string | null>(null);
  const [local] = useState(() => (typeof window === "undefined" ? null : new LocalStore()));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read device setting once after mount
    setMeIdState(localStorage.getItem(ME_KEY));
  }, []);

  const checkMember = useCallback(async (c: SupabaseClient, s: Session | null) => {
    if (!s) return setAuth("signed-out");
    const { data } = await c.rpc("is_member");
    setAuth(data ? "member" : "needs-invite");
  }, []);

  useEffect(() => {
    let off: (() => void) | undefined;
    void getClient().then(async (c) => {
      if (!c) return;
      setSb(c);
      const { data } = await c.auth.getSession();
      setSession(data.session);
      await checkMember(c, data.session);
      off = c.auth.onAuthStateChange((_e, s) => {
        setSession(s);
        void checkMember(c, s);
      }).data.subscription.unsubscribe;
    });
    return () => off?.();
  }, [checkMember]);

  // Online: my player is the one linked to my account.
  useEffect(() => {
    if (!sb || auth !== "member" || !session) return;
    const store = new SupabaseStore(sb);
    void store.all("players").then((players) => {
      const mine = players.find((p) => p.userId === session.user.id);
      if (mine) setMeIdState(mine.id);
    });
  }, [sb, auth, session]);

  const store = useMemo<Store>(() => (sb ? new SupabaseStore(sb) : (local ?? new LocalStore())), [sb, local]);

  const value = useMemo<App>(
    () => ({
      store,
      online: ONLINE,
      sb,
      auth,
      session,
      meId,
      setMeId: (id) => {
        if (id) localStorage.setItem(ME_KEY, id);
        else localStorage.removeItem(ME_KEY);
        setMeIdState(id);
      },
      signIn: async (email, password) => {
        const { error } = await sb!.auth.signInWithPassword({ email, password });
        if (error) throw new Error(error.message === "Invalid login credentials" ? "E-Mail oder Passwort falsch" : error.message);
      },
      signUp: async (email, password) => {
        const { error } = await sb!.auth.signUp({ email, password });
        if (error) throw new Error(error.message);
      },
      signOut: async () => {
        await sb?.auth.signOut();
      },
      redeem: async (code, name) => {
        const { error } = await sb!.rpc("redeem_invite", { invite_code: code.trim(), display_name: name.trim() });
        if (error) throw new Error(error.message);
        const uid = session!.user.id;
        const st = new SupabaseStore(sb!);
        const players = await st.all("players");
        let me = players.find((p) => p.userId === uid);
        if (!me) {
          me = { id: newId(), name: name.trim(), color: PLAYER_COLORS[players.length % PLAYER_COLORS.length], userId: uid, updatedAt: Date.now() } satisfies Player;
          await st.put("players", me);
        }
        setMeIdState(me.id);
        setAuth("member");
      },
    }),
    [store, sb, auth, session, meId],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): App {
  const v = useContext(Ctx);
  if (!v) throw new Error("AppProvider fehlt");
  return v;
}
