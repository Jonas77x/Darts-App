import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { Coll, DocOf } from "./types";
import type { CachedRow, DocCache } from "./docCache";
import { parentOf, type Filter, type Snapshot, type Store } from "./store";

type Row = { coll: string; id: string; parent: string | null; data: unknown; created_by: string | null; updated_at: string };
type AnyDoc = { id: string; updatedAt?: number; createdBy?: string | null; scorer?: string | null };

const COLS = "id, data, created_by, updated_at";
type Loaded = Pick<Row, "id" | "data" | "created_by" | "updated_at">;

/** The document of a row. Players also get `createdBy` (who added them), so the app knows who may change a guest. */
function docOf<C extends Coll>(coll: C, r: Partial<Pick<Row, "data" | "created_by">>): DocOf<C> {
  const d = r.data as DocOf<C>;
  return coll === "players" ? ({ ...d, createdBy: r.created_by ?? null } as DocOf<C>) : d;
}

/** Server times as plain text that can be compared (REST and Realtime write them a little differently). */
export function stamp(u: string | null | undefined): string {
  return (u ?? "").replace(" ", "T").replace(/(Z|[+-]00(:?00)?)$/, "");
}

/** One live subscription, shared by every screen that watches the same collection. */
type Sub = {
  key: string;
  coll: Coll;
  filter?: Filter;
  docs: Map<string, AnyDoc>;
  /** Server time of each document as we know it ("" = only from this phone so far). */
  stamps: Map<string, string>;
  loaded: boolean;
  settled: boolean;
  snap: Snapshot<Coll> | null;
  listeners: Set<(docs: AnyDoc[]) => void>;
  channel: RealtimeChannel | null;
  timer: ReturnType<typeof setTimeout> | null;
  closeTimer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  fails: number;
  syncing: boolean;
  again: boolean;
  /** Changed while a comparison with the server is running. */
  touched: Set<string>;
};

/** A change that is not on the server yet. Kept on the phone until it is. */
type Pending = {
  coll: Coll;
  doc: AnyDoc;
  v: number;
  /** Only create it, never overwrite. */
  absent?: boolean;
  /** Not certain that nobody changed the document meanwhile: look at the server's copy first. */
  check?: boolean;
  /** Account that made the change. */
  by: string | null;
};

type Options = {
  cache?: DocCache;
  /** Where unsent changes survive closing the app. */
  outbox?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
};

export type SyncStatus = {
  /** The last request did not reach the server. */
  offline: boolean;
  /** Number of changes still to be sent. */
  waiting: number;
};

/** How long a subscription stays open after the last screen left it (page changes reuse it). */
const KEEP_OPEN_MS = 60_000;
/** How long after our last write older copies from the server are ignored. */
const ECHO_MS = 5_000;
/** The server hands out at most this many rows at once. */
const PAGE = 1000;
/** A request without an answer after this time counts as failed. */
const TIMEOUT_MS = 15_000;
const OUTBOX_KEY = "darts.outbox.v1";

function timeout(): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), TIMEOUT_MS);
  return c.signal;
}

/** The server said no (no right to do it, wrong data). Everything else is a matter of trying again. */
class Refused extends Error {}
class NoConnection extends Error {}

type Answer = { error: { message: string; code?: string } | null; status?: number };

function check(r: Answer) {
  if (!r.error) return;
  const { status } = r;
  const refused = status ? status >= 400 && status < 500 && ![401, 408, 429].includes(status) : /^\w{5}$/.test(r.error.code ?? "");
  throw refused ? new Refused(r.error.message) : new NoConnection(r.error.message);
}

const backoff = (fails: number) => Math.min(30_000, 1500 * 2 ** Math.min(fails, 5));

/**
 * Shared data in Supabase: one table `docs`, live updates via Realtime.
 *
 * Reading: every list starts from the copy on this phone and is then compared
 * with the server, so only what changed is loaded.
 *
 * Writing: changes show up on this phone at once, are sent in order per
 * document, and only the newest of several quick writes is sent. Without a
 * connection they stay on the phone (also when the app is closed) and are sent
 * later. Older copies of our own writes that the server echoes back are
 * ignored, so a fast series of taps on the keypad never loses a dart.
 */
export class SupabaseStore implements Store {
  readonly mode = "online" as const;
  private subs = new Map<string, Sub>();
  /** Our newest version of each document we wrote, and until when it beats the server's copy. */
  private mine = new Map<string, { v: number; until: number }>();
  private pending = new Map<string, Pending>();
  private chains = new Map<string, Promise<void>>();
  private account: string | null = null;
  private sb: Promise<SupabaseClient>;
  private cache?: DocCache;
  private outbox?: Options["outbox"];
  private derived = new Map<string, { src: Snapshot<Coll>; snap: Snapshot<Coll> }>();
  private dirty = new Map<Coll, Map<string, CachedRow | null>>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private sendFails = 0;
  private status: SyncStatus = { offline: false, waiting: 0 };
  private statusListeners = new Set<() => void>();

  constructor(sb: SupabaseClient | Promise<SupabaseClient>, o: Options = {}) {
    this.sb = Promise.resolve(sb);
    this.cache = o.cache;
    this.outbox = o.outbox;
    this.restore();
  }

  // ---------- account and connection ----------

  /** Tells the store who is signed in: the copy on the phone and unsent changes belong to one account. */
  setAccount(uid: string | null) {
    if (uid === this.account) return;
    this.account = uid;
    if (uid) this.resume();
  }

  /** Signed out: forget what was loaded. */
  async forget() {
    for (const sub of [...this.subs.values()]) {
      sub.docs.clear();
      sub.stamps.clear();
      sub.loaded = sub.settled = false;
      sub.snap = null;
      if (sub.listeners.size === 0) this.close(sub);
    }
    this.derived.clear();
    this.dirty.clear();
    this.account = null;
    await this.cache?.clear().catch(() => {});
  }

  /** Back in the app or back online: send what is waiting and catch up with the others. */
  resume = () => {
    this.sendFails = 0;
    void this.sendAll();
    for (const sub of this.subs.values()) void this.sync(sub);
  };

  /** Write the copy on the phone now (the app is about to be put away). */
  flushCache = () => {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const { account, cache } = this;
    if (!cache || !account) return;
    for (const [coll, rows] of this.dirty) void cache.save(account, coll, rows).catch(() => {});
    this.dirty.clear();
  };

  onStatus = (cb: () => void) => {
    this.statusListeners.add(cb);
    return () => void this.statusListeners.delete(cb);
  };

  getStatus = () => this.status;

  private setStatus(offline: boolean) {
    const waiting = this.pending.size;
    if (offline === this.status.offline && waiting === this.status.waiting) return;
    this.status = { offline, waiting };
    for (const l of this.statusListeners) l();
  }

  /** The client, only if somebody is signed in. Otherwise the server would answer "nothing there" instead of failing. */
  private async client(): Promise<SupabaseClient> {
    const sb = await this.sb;
    const { data } = await sb.auth.getSession();
    if (!data.session) throw new NoConnection("nicht angemeldet");
    return sb;
  }

  // ---------- reading ----------

  private async rows(coll: Coll, filter: Filter | undefined, cols: string, since?: string): Promise<Loaded[]> {
    const sb = await this.client();
    const out: Loaded[] = [];
    for (let from = 0; ; from += PAGE) {
      let q = sb.from("docs").select(cols).eq("coll", coll);
      if (filter) q = q.eq("parent", filter.parent);
      if (since) q = q.gt("updated_at", since);
      const r = await q.order("id").range(from, from + PAGE - 1).abortSignal(timeout());
      check(r);
      const page = r.data as unknown as Loaded[];
      out.push(...page);
      if (page.length < PAGE) return out;
    }
  }

  async all<C extends Coll>(coll: C, filter?: Filter) {
    return (await this.rows(coll, filter, COLS)).map((r) => docOf(coll, r));
  }

  private async fetchOne(coll: Coll, id: string): Promise<Loaded | null> {
    const sb = await this.client();
    const r = await sb.from("docs").select(COLS).eq("coll", coll).eq("id", id).abortSignal(timeout()).maybeSingle();
    check(r);
    return r.data as Loaded | null;
  }

  async get<C extends Coll>(coll: C, id: string) {
    const waiting = this.pending.get(`${coll}:${id}`);
    if (waiting) return waiting.doc as unknown as DocOf<C>;
    try {
      const row = await this.fetchOne(coll, id);
      return row ? docOf(coll, row) : null;
    } catch (e) {
      const known = this.known(coll, id);
      if (known) return known as unknown as DocOf<C>;
      throw e;
    }
  }

  private known(coll: Coll, id: string): AnyDoc | undefined {
    for (const sub of this.subs.values()) if (sub.coll === coll && sub.docs.has(id)) return sub.docs.get(id);
  }

  // ---------- writing ----------

  async put<C extends Coll>(coll: C, doc: DocOf<C>) {
    const key = `${coll}:${doc.id}`;
    const v = Math.max(Date.now(), (this.mine.get(key)?.v ?? 0) + 1);
    const d = { ...doc, updatedAt: v } as AnyDoc;
    const before = this.pending.get(key);
    // Written on top of a copy the server has not confirmed yet: be careful when sending.
    const unsure = [...this.subs.values()].some((s) => s.coll === coll && s.docs.has(d.id) && (!s.settled || s.fails > 0));
    this.queue(key, { coll, doc: d, v, by: this.account, check: before?.check || before?.absent || unsure || undefined });
    this.applyLocal(coll, d);
    return this.send(key);
  }

  /** Creates the document only if it does not exist yet (two phones may try at the same time). */
  async putIfAbsent<C extends Coll>(coll: C, doc: DocOf<C>) {
    const key = `${coll}:${doc.id}`;
    if (this.pending.has(key)) return false;
    const d = { ...doc, updatedAt: Date.now() } as AnyDoc;
    try {
      const created = await this.insert(coll, d);
      this.setStatus(false);
      if (created && !this.pending.has(key)) this.applyLocal(coll, d);
      return created;
    } catch (e) {
      if (e instanceof Refused) throw e;
      if (this.pending.has(key) || this.known(coll, d.id)) return false;
      this.queue(key, { coll, doc: d, v: d.updatedAt!, by: this.account, absent: true });
      this.applyLocal(coll, d);
      this.failed();
      return true;
    }
  }

  private async insert(coll: Coll, d: AnyDoc): Promise<boolean> {
    const sb = await this.client();
    const r = await sb
      .from("docs")
      .upsert({ coll, id: d.id, parent: parentOf(coll, d as never), data: this.payload(coll, d) }, { onConflict: "coll,id", ignoreDuplicates: true })
      .select("id")
      .abortSignal(timeout());
    check(r);
    return (r.data?.length ?? 0) > 0;
  }

  async remove(coll: Coll, id: string) {
    this.mine.delete(`${coll}:${id}`);
    this.pending.delete(`${coll}:${id}`);
    this.persist();
    this.removeLocal(coll, id);
    const sb = await this.client();
    check(await sb.from("docs").delete().eq("coll", coll).eq("id", id));
  }

  private payload(coll: Coll, d: AnyDoc): Record<string, unknown> {
    const data: Record<string, unknown> = { ...d };
    // Kept in its own column by the database, never in the document.
    if (coll === "players") delete data.createdBy;
    return data;
  }

  private queue(key: string, p: Pending) {
    this.pending.set(key, p);
    this.mine.set(key, { v: p.v, until: Infinity });
    this.persist();
  }

  /** Sends the newest version of a document, after the write that is already on its way. */
  private send(key: string): Promise<void> {
    const run = (this.chains.get(key) ?? Promise.resolve()).then(async () => {
      const p = this.pending.get(key);
      if (!p) return; // a newer write has taken this one along
      try {
        const winner = await this.deliver(p);
        const newer = this.pending.get(key);
        if (newer && newer.v !== p.v) newer.check = winner ? true : undefined;
        else this.settle(key, p.v);
        if (winner) this.takeServer(p.coll, p.doc.id, winner);
        this.sendFails = 0;
        this.setStatus(false);
      } catch (e) {
        if (!(e instanceof Refused)) {
          // No connection: it stays in the outbox and is sent later. From now on somebody else may be faster.
          const waiting = this.pending.get(key);
          if (waiting) waiting.check = true;
          this.persist();
          return this.failed();
        }
        // Not allowed: show the server's version again.
        if (this.pending.get(key)?.v === p.v) {
          this.pending.delete(key);
          this.mine.delete(key);
          this.persist();
          void this.fetchOne(p.coll, p.doc.id).then(
            (row) => (row ? this.takeServer(p.coll, p.doc.id, row) : this.removeLocal(p.coll, p.doc.id)),
            () => {},
          );
        }
        throw e;
      }
    });
    const settled = run.catch(() => {});
    this.chains.set(key, settled);
    void settled.then(() => {
      if (this.chains.get(key) === settled) this.chains.delete(key);
    });
    return run;
  }

  /** Brings one change to the server. Returns the server's row instead if that one wins. */
  private async deliver(p: Pending): Promise<Loaded | null> {
    const sb = await this.client();
    const { data } = await sb.auth.getSession();
    if (p.by && data.session?.user.id !== p.by) throw new NoConnection("anderes Konto");
    if (p.absent) {
      if (await this.insert(p.coll, p.doc)) return null;
      return this.fetchOne(p.coll, p.doc.id);
    }
    if (p.check) {
      const row = await this.fetchOne(p.coll, p.doc.id);
      const theirs = row?.data as AnyDoc | undefined;
      const otherPhone = p.coll === "games" && !!theirs?.scorer && theirs.scorer !== p.doc.scorer;
      if (row && ((theirs?.updatedAt ?? 0) > p.v || otherPhone)) return row;
    }
    check(
      await sb
        .from("docs")
        .upsert({ coll: p.coll, id: p.doc.id, parent: parentOf(p.coll, p.doc as never), data: this.payload(p.coll, p.doc) })
        .abortSignal(timeout()),
    );
    return null;
  }

  private settle(key: string, v: number) {
    this.pending.delete(key);
    const m = this.mine.get(key);
    if (m?.v === v) m.until = Date.now() + ECHO_MS;
    this.persist();
  }

  /** The server's version replaces ours, unless we have changed the document again since. */
  private takeServer(coll: Coll, id: string, row: Loaded) {
    if (this.pending.has(`${coll}:${id}`)) return;
    this.mine.delete(`${coll}:${id}`);
    this.applyLocal(coll, docOf(coll, row) as AnyDoc, stamp(row.updated_at));
  }

  private failed() {
    this.setStatus(true);
    if (this.sendTimer || this.pending.size === 0) return;
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      void this.sendAll();
    }, backoff(this.sendFails++));
  }

  private async sendAll() {
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.sendTimer = null;
    // Changes of another account wait until that account is back.
    for (const [key, p] of [...this.pending]) {
      if (this.chains.has(key) || (p.by && p.by !== this.account)) continue;
      await this.send(key).catch(() => {});
      if (this.status.offline) return; // the next try is already planned
    }
  }

  private persist() {
    this.setStatus(this.status.offline);
    if (!this.outbox) return;
    try {
      if (this.pending.size) this.outbox.setItem(OUTBOX_KEY, JSON.stringify([...this.pending.values()]));
      else this.outbox.removeItem(OUTBOX_KEY);
    } catch {
      // Storage full: the change is still in memory and will be sent.
    }
  }

  private restore() {
    try {
      for (const p of JSON.parse(this.outbox?.getItem(OUTBOX_KEY) ?? "[]") as Pending[]) {
        const key = `${p.coll}:${p.doc.id}`;
        this.pending.set(key, { ...p, check: !p.absent });
        this.mine.set(key, { v: p.v, until: Infinity });
      }
      this.status = { offline: false, waiting: this.pending.size };
    } catch {
      // Unreadable: nothing to send.
    }
  }

  // ---------- live lists ----------

  watch<C extends Coll>(coll: C, cb: (docs: DocOf<C>[]) => void, filter?: Filter) {
    const key = `${coll}|${filter?.parent ?? "*"}`;
    let sub = this.subs.get(key);
    if (!sub) {
      sub = {
        key, coll, filter, docs: new Map(), stamps: new Map(), loaded: false, settled: false, snap: null, listeners: new Set(),
        channel: null, timer: null, closeTimer: null, retryTimer: null, fails: 0, syncing: false, again: false, touched: new Set(),
      };
      this.subs.set(key, sub);
      this.open(sub);
    }
    if (sub.closeTimer) {
      clearTimeout(sub.closeTimer);
      sub.closeTimer = null;
    }
    const s = sub;
    const listener = cb as unknown as (docs: AnyDoc[]) => void;
    s.listeners.add(listener);
    if (s.loaded) queueMicrotask(() => s.listeners.has(listener) && s.loaded && listener(this.snapOf(s).docs));
    return () => {
      s.listeners.delete(listener);
      if (s.listeners.size === 0 && !s.closeTimer) s.closeTimer = setTimeout(() => this.close(s), KEEP_OPEN_MS);
    };
  }

  peek<C extends Coll>(coll: C, filter?: Filter): Snapshot<C> | undefined {
    const key = `${coll}|${filter?.parent ?? "*"}`;
    const sub = this.subs.get(key);
    if (sub?.loaded) return this.snapOf(sub) as Snapshot<C>;
    // The games of one tournament are also part of the full list.
    const full = filter && this.subs.get(`${coll}|*`);
    if (!full || !full.loaded) return undefined;
    const src = this.snapOf(full);
    let d = this.derived.get(key);
    if (d?.src !== src) {
      d = { src, snap: { docs: src.docs.filter((x) => parentOf(coll, x as never) === filter.parent), settled: src.settled } };
      this.derived.set(key, d);
    }
    return d.snap as Snapshot<C>;
  }

  private open(sub: Sub) {
    const { coll, filter } = sub;
    const full = filter && this.subs.get(`${coll}|*`);
    if (full?.loaded) {
      for (const [id, d] of full.docs)
        if (this.matches(sub, coll, d)) {
          sub.docs.set(id, d);
          sub.stamps.set(id, full.stamps.get(id) ?? "");
        }
      sub.loaded = true;
      sub.settled = full.settled;
    }
    const cached = sub.loaded || !this.cache || !this.account ? Promise.resolve() : this.fromCache(sub, this.account);
    void cached.then(() => this.sync(sub));
    void this.sb.then(async (sb) => {
      // The live connection needs the account too, otherwise it reports nothing.
      await sb.realtime.setAuth().catch(() => {});
      if (this.subs.get(sub.key) !== sub) return; // closed again already
      sub.channel = sb
        .channel(`docs-${sub.key}-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "docs", filter: filter ? `parent=eq.${filter.parent}` : `coll=eq.${coll}` }, (p) => {
          const row = (p.new && Object.keys(p.new).length ? p.new : p.old) as Partial<Row>;
          if (row.coll && row.coll !== coll) return;
          if (p.eventType === "DELETE") {
            if (row.id && row.coll) this.drop(sub, row.id);
            return;
          }
          if (!row.data || !row.id) return;
          this.accept(sub, row as Loaded);
        })
        .subscribe((status) => {
          // Compare whenever the live connection is (re)established, so nothing is missed.
          if (status === "SUBSCRIBED") void this.sync(sub);
        });
    });
  }

  private async fromCache(sub: Sub, account: string) {
    const rows = await this.cache!.load(account, sub.coll, sub.filter?.parent).catch(() => null);
    if (!rows || sub.loaded || this.account !== account) return;
    for (const r of rows) {
      if (sub.docs.has(r.id)) continue; // already newer
      sub.docs.set(r.id, r.doc as AnyDoc);
      sub.stamps.set(r.id, r.u);
    }
    sub.loaded = true;
    this.overlay(sub);
    this.emit(sub, true);
  }

  /** Unsent changes belong on top of what was loaded. */
  private overlay(sub: Sub) {
    for (const p of this.pending.values()) {
      if (p.by && p.by !== this.account) continue;
      if (p.coll !== sub.coll || !this.matches(sub, p.coll, p.doc)) continue;
      if (p.absent && sub.docs.has(p.doc.id)) continue;
      sub.docs.set(p.doc.id, p.doc);
    }
  }

  /** Brings a list up to date with the server; loads only what is new if we already have a copy. */
  private async sync(sub: Sub) {
    if (sub.syncing) {
      sub.again = true;
      return;
    }
    sub.syncing = true;
    if (sub.retryTimer) clearTimeout(sub.retryTimer);
    sub.retryTimer = null;
    sub.touched.clear();
    const { coll, filter } = sub;
    try {
      const full = !sub.loaded || sub.stamps.size === 0;
      let alive: Set<string>;
      if (full) {
        const rows = await this.rows(coll, filter, COLS);
        for (const r of rows) this.accept(sub, r, true);
        alive = new Set(rows.map((r) => r.id));
      } else {
        const newest = [...sub.stamps.values()].reduce((a, b) => (a > b ? a : b), "");
        const [ids, changed] = await Promise.all([this.rows(coll, filter, "id, updated_at"), this.rows(coll, filter, COLS, newest ? `${newest}Z` : undefined)]);
        for (const r of changed) this.accept(sub, r, true);
        // Anything still different (e.g. changed while another list was watched) is fetched by id.
        const missing = ids.filter((r) => (sub.stamps.get(r.id) ?? "") < stamp(r.updated_at)).map((r) => r.id);
        const sb = missing.length ? await this.client() : null;
        for (let i = 0; i < missing.length; i += 100) {
          const r = await sb!.from("docs").select(COLS).eq("coll", coll).in("id", missing.slice(i, i + 100)).abortSignal(timeout());
          check(r);
          for (const row of r.data as unknown as Loaded[]) this.accept(sub, row, true);
        }
        alive = new Set(ids.map((r) => r.id));
      }
      for (const id of [...sub.docs.keys()]) if (!alive.has(id) && !sub.touched.has(id) && !this.isOurs(coll, id)) this.drop(sub, id, true);
      sub.loaded = sub.settled = true;
      sub.fails = 0;
      this.overlay(sub);
      this.setStatus(false);
      if (full && this.cache && this.account) this.rememberList(sub);
    } catch (e) {
      // Not reachable: go on with what we have and try again.
      if (sub.loaded) sub.settled = true;
      if (!(e instanceof Refused)) this.setStatus(true);
      if (this.subs.get(sub.key) === sub) sub.retryTimer = setTimeout(() => void this.sync(sub), backoff(sub.fails++));
    }
    sub.syncing = false;
    this.emit(sub, true);
    if (sub.again) {
      sub.again = false;
      void this.sync(sub);
    }
  }

  /** Takes over a row from the server, unless we know something newer. */
  private accept(sub: Sub, row: Loaded, quiet = false) {
    const u = stamp(row.updated_at);
    const known = sub.stamps.get(row.id);
    if (known && u && u < known) return;
    if (known && u === known && sub.docs.has(row.id)) return;
    const d = docOf(sub.coll, row) as AnyDoc;
    if (this.isStale(sub.coll, d)) return;
    sub.stamps.set(d.id, u);
    sub.touched.add(d.id);
    this.remember(sub.coll, d, u);
    // The echo of our own write: the screens already show it.
    if (sub.coll !== "players" && d.updatedAt && sub.docs.get(d.id)?.updatedAt === d.updatedAt) return;
    sub.docs.set(d.id, d);
    if (!quiet) this.emit(sub);
  }

  private drop(sub: Sub, id: string, quiet = false) {
    sub.stamps.delete(id);
    if (!sub.docs.delete(id)) return;
    this.remember(sub.coll, { id }, null);
    if (!quiet) this.emit(sub);
  }

  private close(sub: Sub) {
    if (sub.listeners.size > 0) return;
    if (this.subs.get(sub.key) === sub) this.subs.delete(sub.key);
    for (const t of [sub.timer, sub.retryTimer, sub.closeTimer]) if (t) clearTimeout(t);
    const { channel } = sub;
    if (channel) void this.sb.then((sb) => sb.removeChannel(channel));
  }

  /** An older copy of a document we have just written ourselves. */
  private isStale(coll: Coll, d: AnyDoc): boolean {
    const m = this.mine.get(`${coll}:${d.id}`);
    if (!m) return false;
    if (Date.now() >= m.until) {
      this.mine.delete(`${coll}:${d.id}`);
      return false;
    }
    return (d.updatedAt ?? 0) < m.v;
  }

  /** Written by us just now, or not even sent yet. */
  private isOurs(coll: Coll, id: string): boolean {
    return (this.mine.get(`${coll}:${id}`)?.until ?? 0) > Date.now();
  }

  private matches(sub: Sub, coll: Coll, d: AnyDoc): boolean {
    return sub.coll === coll && (!sub.filter || parentOf(coll, d as never) === sub.filter.parent);
  }

  private applyLocal(coll: Coll, d: AnyDoc, u?: string) {
    for (const sub of this.subs.values()) {
      if (sub.coll !== coll) continue;
      if (this.matches(sub, coll, d)) {
        const before = sub.docs.get(d.id);
        sub.docs.set(d.id, coll === "players" && d.createdBy === undefined ? { ...d, createdBy: before?.createdBy } : d);
        if (u) sub.stamps.set(d.id, u);
        sub.touched.add(d.id);
        this.emit(sub, true);
      } else if (sub.docs.delete(d.id)) {
        sub.stamps.delete(d.id);
        this.emit(sub, true);
      }
    }
  }

  private removeLocal(coll: Coll, id: string) {
    for (const sub of this.subs.values()) if (sub.coll === coll) this.drop(sub, id);
  }

  private snapOf(sub: Sub): Snapshot<Coll> {
    return (sub.snap ??= { docs: [...sub.docs.values()] as unknown as DocOf<Coll>[], settled: sub.settled });
  }

  /** Tell the screens. Local writes go out at once; server updates are bundled for a moment. */
  private emit(sub: Sub, now = false) {
    if (!sub.loaded) return;
    const flush = () => {
      sub.timer = null;
      sub.snap = null;
      const { docs } = this.snapOf(sub);
      for (const l of [...sub.listeners]) l(docs as unknown as AnyDoc[]);
    };
    if (now) {
      if (sub.timer) clearTimeout(sub.timer);
      flush();
    } else if (!sub.timer) sub.timer = setTimeout(flush, 30);
  }

  // ---------- copy on the phone ----------

  private remember(coll: Coll, d: AnyDoc, u: string | null) {
    if (!this.cache || !this.account) return;
    let rows = this.dirty.get(coll);
    if (!rows) this.dirty.set(coll, (rows = new Map()));
    rows.set(d.id, u === null ? null : { id: d.id, parent: parentOf(coll, d as never), doc: d, u });
    this.saveTimer ??= setTimeout(this.flushCache, 1500);
  }

  /** The whole list is known now: store it as complete. */
  private rememberList(sub: Sub) {
    const { account, cache } = this;
    const rows = new Map<string, CachedRow | null>();
    for (const [id, u] of sub.stamps) {
      const doc = sub.docs.get(id);
      if (doc && u && !this.pending.has(`${sub.coll}:${id}`)) rows.set(id, { id, parent: parentOf(sub.coll, doc as never), doc, u });
    }
    void cache!.save(account!, sub.coll, rows, { parent: sub.filter?.parent }).catch(() => {});
  }
}
