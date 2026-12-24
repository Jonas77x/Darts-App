"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { LocalStore } from "./localStore";
import { SupabaseStore } from "./supabaseStore";
import type { Store } from "./store";
import { ONLINE, SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";
import type { Player } from "./types";
import { newId } from "./types";
import { IdbCache } from "./docCache";
import { canEditPlayer, freeName, germanAuthError } from "./accounts";
import { PLAYER_COLORS } from "@/ui/colors";

/** "offline": signed in, but it was never possible to ask whether this account is a member. */
type AuthState = "loading" | "signed-out" | "needs-invite" | "member" | "offline";

export type JoinInput = { code: string; name: string; email: string; password: string };

type App = {
  store: Store;
  /** The online store (for the connection notice), or null in local mode. */
  sync: SupabaseStore | null;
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
  /** Is this invitation code still free? null: the server could not be asked. */
  checkInvite: (code: string) => Promise<boolean | null>;
  /** New account with an invitation: checks the code, signs up, joins and creates (or takes over) the player. */
  join: (input: JoinInput) => Promise<void>;
  signOut: () => Promise<void>;
  redeem: (code: string, name: string) => Promise<void>;
  changePassword: (password: string) => Promise<void>;
  deleteAccount: () => Promise<void>;
  /** Ask the server again who we are (after "offline"). */
  retry: () => void;
};

const Ctx = createContext<App | null>(null);

const ME_KEY = "darts.me.v1";

/** What this phone remembers about its account, so the app opens at once and also without a connection. */
type Remembered = { uid: string; admin: boolean; meId: string | null };
const MEMBER_KEY = "darts.member.v1";

function remembered(): Remembered | null {
  try {
    return JSON.parse(localStorage.getItem(MEMBER_KEY) ?? "null") as Remembered | null;
  } catch {
    return null;
  }
}

function remember(m: Remembered | null) {
  try {
    if (m) localStorage.setItem(MEMBER_KEY, JSON.stringify(m));
    else localStorage.removeItem(MEMBER_KEY);
  } catch {
    // Storage full or blocked: only the fast start is lost.
  }
}

const RENAMED_KEY = "darts.renamed.v1";

/** Remembers until it was read that this account got another name than it asked for. */
function renamed(from: string, to: string) {
  try {
    localStorage.setItem(RENAMED_KEY, JSON.stringify({ from, to }));
    window.dispatchEvent(new Event(RENAMED_KEY));
  } catch {
    // Storage full or blocked: only the note is lost.
  }
}

/** For the note about it: the stored text (JSON) or null, how to follow it, and how to put it away. */
export const renamedNote = {
  get: () => localStorage.getItem(RENAMED_KEY),
  watch: (cb: () => void) => {
    window.addEventListener(RENAMED_KEY, cb);
    return () => window.removeEventListener(RENAMED_KEY, cb);
  },
  clear: () => {
    localStorage.removeItem(RENAMED_KEY);
    window.dispatchEvent(new Event(RENAMED_KEY));
  },
};

let client: Promise<SupabaseClient> | null = null;
function getClient(): Promise<SupabaseClient> {
  // detectSessionInUrl: ?code= in our links is an invitation, not a login from another site.
  client ??= import("@supabase/supabase-js").then(({ createClient }) => createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } }));
  return client;
}

/** Makes sure this account has its player: the existing one, a guest with the same name (taken over), or a new one. */
async function ensurePlayer(sb: SupabaseClient, st: SupabaseStore, uid: string): Promise<string> {
  // Usually it exists: ask only for that. (Any failure ends here, so a bad connection never creates a second player.)
  const found = await sb.from("docs").select("id").eq("coll", "players").eq("data->>userId", uid).limit(1);
  if (found.error) throw new Error(found.error.message);
  if (found.data.length) return (found.data[0] as { id: string }).id;
  const member = await sb.from("members").select("name").eq("user_id", uid).maybeSingle();
  if (member.error) throw new Error(member.error.message);
  const name = (member.data as { name?: string } | null)?.name ?? "Ich";
  const players = await st.all("players");
  const mine = players.find((p) => p.userId === uid);
  if (mine) return mine.id;
  const n = name.trim().toLowerCase();
  const guest = players.find((p) => !p.userId && p.name.trim().toLowerCase() === n);
  if (guest) {
    const { error } = await sb.rpc("claim_player", { player_id: guest.id });
    if (!error) return guest.id;
  }
  // Somebody else already has this name: "Ben 2" keeps the two apart until it is changed in the profile.
  const free = freeName(name, players);
  if (free !== name.trim()) {
    await sb.from("members").update({ name: free }).eq("user_id", uid);
    renamed(name.trim(), free);
  }
  const p: Player = { id: newId(), name: free, color: PLAYER_COLORS[players.length % PLAYER_COLORS.length], userId: uid, flag: "DE", updatedAt: Date.now() };
  await st.put("players", p);
  return p.id;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [sb, setSb] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [auth, setAuth] = useState<AuthState>(ONLINE ? "loading" : "member");
  const [uid, setUid] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [meId, setMeIdState] = useState<string | null>(null);
  const [sync] = useState(() => (typeof window === "undefined" || !ONLINE ? null : new SupabaseStore(getClient(), { cache: "indexedDB" in window ? new IdbCache() : undefined, outbox: localStorage })));
  const [store] = useState<Store>(() => sync ?? new LocalStore());
  /** While joining, the new account is briefly signed in but not yet a member: don't show the invite screen for that moment. */
  const joining = useRef(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read device setting once after mount
    if (!ONLINE) setMeIdState(localStorage.getItem(ME_KEY));
  }, []);

  /** Lets a member in: first the store has to know the account, then the screens may read from it. */
  const enter = useCallback(
    (m: Remembered) => {
      sync?.setAccount(m.uid);
      setUid(m.uid);
      setIsAdmin(m.admin);
      if (m.meId) setMeIdState(m.meId);
      setAuth("member");
    },
    [sync],
  );

  const checkMember = useCallback(
    async (c: SupabaseClient, s: Session | null) => {
      if (!s) {
        remember(null);
        void sync?.forget();
        setUid(null);
        setIsAdmin(false);
        setMeIdState(null);
        return setAuth("signed-out");
      }
      const known = remembered();
      const same = known?.uid === s.user.id ? known : null;
      const [member, admin] = await Promise.all([c.rpc("is_member"), c.rpc("is_admin")]);
      // No answer is not a "no": members stay in when the connection is bad.
      if (member.error || admin.error) return same ? enter(same) : setAuth("offline");
      if (!member.data) {
        remember(null);
        setUid(s.user.id);
        setIsAdmin(false);
        return setAuth("needs-invite");
      }
      const m: Remembered = { uid: s.user.id, admin: Boolean(admin.data), meId: same?.meId ?? null };
      remember(m);
      enter(m);
    },
    [enter, sync],
  );

  const start = useCallback(async () => {
    const c = await getClient();
    setSb(c);
    const { data, error } = await c.auth.getSession();
    setSession(data.session);
    if (!data.session && error) {
      // The login could not be renewed without a connection. It is still valid.
      if (!remembered()) setAuth("offline");
      return c;
    }
    await checkMember(c, data.session);
    return c;
  }, [checkMember]);

  useEffect(() => {
    if (!ONLINE) return;
    let off: (() => void) | undefined;
    let gone = false;
    const known = remembered();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- known account from this phone, once after mount
    if (known) enter(known);
    void start()
      .then((c) => {
        if (gone) return;
        off = c.auth.onAuthStateChange((e, s) => {
          setSession(s);
          // Token refreshes keep the same account: no need to ask the server again.
          if (joining.current) return;
          if (e === "SIGNED_IN" || e === "SIGNED_OUT" || e === "USER_UPDATED") void checkMember(c, s);
          else if (e === "TOKEN_REFRESHED") sync?.resume();
        }).data.subscription.unsubscribe;
      })
      .catch(() => {
        client = null; // the program part did not load: try again next time
        if (!remembered()) setAuth("offline");
      });
    return () => {
      gone = true;
      off?.();
    };
  }, [start, checkMember, enter, sync]);

  // Coming back to the app or online again: catch up, and send what is waiting.
  useEffect(() => {
    if (!sync) return;
    let hiddenAt = 0;
    const visible = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        sync.flushCache();
      } else if (Date.now() - hiddenAt > 5_000) sync.resume();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", sync.resume);
    window.addEventListener("pagehide", sync.flushCache);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", sync.resume);
      window.removeEventListener("pagehide", sync.flushCache);
    };
  }, [sync]);

  // Online: my player is the one linked to my account (created if it is missing).
  useEffect(() => {
    if (!sb || !sync || !session || auth !== "member" || !uid) return;
    let gone = false;
    void ensurePlayer(sb, sync, uid)
      .then((id) => {
        if (gone) return;
        setMeIdState(id);
        const m = remembered();
        if (m?.uid === uid) remember({ ...m, meId: id });
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per account, not on every token refresh
  }, [sb, sync, !session, auth, uid]);

  const checkInvite = useCallback(
    async (code: string) => {
      if (!sb) return null;
      const { data, error } = await sb.rpc("invite_ok", { invite_code: code });
      return error ? null : Boolean(data);
    },
    [sb],
  );

  const value = useMemo<App>(
    () => ({
      store,
      sync,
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
      checkInvite,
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
        // Without a connection at least this phone is signed out.
        const { error } = (await sb?.auth.signOut()) ?? {};
        if (error) await sb?.auth.signOut({ scope: "local" });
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
      retry: () => {
        setAuth("loading");
        void start().catch(() => setAuth("offline"));
      },
    }),
    [store, sync, start, sb, auth, session, uid, isAdmin, meId, checkMember, checkInvite],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): App {
  const v = useContext(Ctx);
  if (!v) throw new Error("AppProvider fehlt");
  return v;
}
