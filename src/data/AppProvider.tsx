"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { LocalStore } from "./localStore";
import { SupabaseStore } from "./supabaseStore";
import type { Store } from "./store";
import { ONLINE, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";
import type { Player } from "./types";
import { newId } from "./types";
import { canEditPlayer, germanAuthError } from "./accounts";
import { PLAYER_COLORS } from "@/ui/colors";

type AuthState = "loading" | "signed-out" | "needs-invite" | "member";

export type JoinInput = { code: string; name: string; email: string; password: string };

type App = {
  store: Store;
  online: boolean;
  sb: SupabaseClient | null;
  auth: AuthState;
  session: Session | null;
  /** Account id (online) or null. */
  uid: string | null;
  isAdmin: boolean;
  /** The player that belongs to this account / device. */
  meId: string | null;
  setMeId: (id: string | null) => void;
  /** May this account change the player (own player, or a guest it added; admins: every guest)? */
  canEdit: (p: Player) => boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** New account with an invitation: checks the code, signs up, joins and creates (or takes over) the player. */
  join: (input: JoinInput) => Promise<void>;
  signOut: () => Promise<void>;
  redeem: (code: string, name: string) => Promise<void>;
  changePassword: (password: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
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

/** Makes sure this account has its player: the existing one, a guest with the same name (taken over), or a new one. */
async function ensurePlayer(sb: SupabaseClient, uid: string, name: string): Promise<string> {
  const st = new SupabaseStore(sb);
  const players = await st.all("players");
  const mine = players.find((p) => p.userId === uid);
  if (mine) return mine.id;
  const n = name.trim().toLowerCase();
  const guest = players.find((p) => !p.userId && p.name.trim().toLowerCase() === n);
  if (guest) {
    const { error } = await sb.rpc("claim_player", { player_id: guest.id });
    if (!error) return guest.id;
  }
  const p: Player = { id: newId(), name: name.trim(), color: PLAYER_COLORS[players.length % PLAYER_COLORS.length], userId: uid, flag: "DE", updatedAt: Date.now() };
  await st.put("players", p);
  return p.id;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [sb, setSb] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [auth, setAuth] = useState<AuthState>(ONLINE ? "loading" : "member");
  const [isAdmin, setIsAdmin] = useState(false);
  const [meId, setMeIdState] = useState<string | null>(null);
  const [local] = useState(() => (typeof window === "undefined" ? null : new LocalStore()));
  /** While joining, the new account is briefly signed in but not yet a member: don't show the invite screen for that moment. */
  const joining = useRef(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read device setting once after mount
    if (!ONLINE) setMeIdState(localStorage.getItem(ME_KEY));
  }, []);

  const checkMember = useCallback(async (c: SupabaseClient, s: Session | null) => {
    if (!s) {
      setIsAdmin(false);
      setMeIdState(null);
      return setAuth("signed-out");
    }
    const [{ data: member }, { data: admin }] = await Promise.all([c.rpc("is_member"), c.rpc("is_admin")]);
    setIsAdmin(Boolean(admin));
    setAuth(member ? "member" : "needs-invite");
  }, []);

  useEffect(() => {
    let off: (() => void) | undefined;
    void getClient().then(async (c) => {
      if (!c) return;
      setSb(c);
      const { data } = await c.auth.getSession();
      setSession(data.session);
      await checkMember(c, data.session);
      off = c.auth.onAuthStateChange((e, s) => {
        setSession(s);
        // Token refreshes keep the same account: no need to ask the server again.
        if (joining.current) return;
        if (e === "SIGNED_IN" || e === "SIGNED_OUT" || e === "USER_UPDATED") void checkMember(c, s);
      }).data.subscription.unsubscribe;
    });
    return () => off?.();
  }, [checkMember]);

  const uid = session?.user.id ?? null;

  // Online: my player is the one linked to my account (created if it is missing).
  useEffect(() => {
    if (!sb || auth !== "member" || !uid) return;
    let gone = false;
    void (async () => {
      const { data } = await sb.from("members").select("name").eq("user_id", uid).maybeSingle();
      const id = await ensurePlayer(sb, uid, (data as { name?: string } | null)?.name ?? "Ich");
      if (!gone) setMeIdState(id);
    })().catch(() => {});
    return () => {
      gone = true;
    };
  }, [sb, auth, uid]);

  const store = useMemo<Store>(() => (sb ? new SupabaseStore(sb) : (local ?? new LocalStore())), [sb, local]);

  const value = useMemo<App>(
    () => ({
      store,
      online: ONLINE,
      sb,
      auth,
      session,
      uid,
      isAdmin,
      meId,
      setMeId: (id) => {
        if (id) localStorage.setItem(ME_KEY, id);
        else localStorage.removeItem(ME_KEY);
        setMeIdState(id);
      },
      canEdit: (p) => canEditPlayer(p, ONLINE ? uid : null, isAdmin, ONLINE),
      signIn: async (email, password) => {
        const { error } = await sb!.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw new Error(germanAuthError(error.message));
      },
      join: async ({ code, name, email, password }) => {
        const c = code.trim().toUpperCase();
        const { data: ok, error: e1 } = await sb!.rpc("invite_ok", { invite_code: c });
        if (e1) throw new Error(germanAuthError(e1.message));
        if (!ok) throw new Error("Dieser Einladungscode gilt nicht (falsch geschrieben oder schon benutzt).");
        joining.current = true;
        try {
          const { data, error } = await sb!.auth.signUp({ email: email.trim(), password, options: { data: { name: name.trim() } } });
          if (error) throw new Error(germanAuthError(error.message));
          if (!data.session) throw new Error("Konto erstellt, aber noch nicht freigeschaltet. Bitte gib Jonas Bescheid (in Supabase muss „Confirm email“ aus sein).");
          setSession(data.session);
          const { error: e2 } = await sb!.rpc("redeem_invite", { invite_code: c, display_name: name.trim() });
          if (e2) throw new Error(e2.message);
          // The player is created (or a guest with the same name taken over) as soon as the account is a member.
          joining.current = false;
          await checkMember(sb!, data.session);
        } catch (e) {
          // If the account exists but joining failed, show the "redeem invitation" screen.
          joining.current = false;
          const { data: s } = await sb!.auth.getSession();
          if (s.session) await checkMember(sb!, s.session);
          throw e;
        }
      },
      signOut: async () => {
        await sb?.auth.signOut();
      },
      redeem: async (code, name) => {
        const { error } = await sb!.rpc("redeem_invite", { invite_code: code.trim(), display_name: name.trim() });
        if (error) throw new Error(error.message);
        await checkMember(sb!, session);
      },
      changePassword: async (password) => {
        const { error } = await sb!.auth.updateUser({ password });
        if (error) throw new Error(germanAuthError(error.message));
      },
      deleteAccount: async () => {
        const { error } = await sb!.rpc("delete_my_account");
        if (error) throw new Error(error.message);
        await sb!.auth.signOut({ scope: "local" });
      },
    }),
    [store, sb, auth, session, uid, isAdmin, meId, checkMember],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): App {
  const v = useContext(Ctx);
  if (!v) throw new Error("AppProvider fehlt");
  return v;
}
