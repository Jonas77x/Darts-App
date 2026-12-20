import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { Coll, DocOf } from "./types";
import { parentOf, type Filter, type Store } from "./store";

type Row = { coll: string; id: string; parent: string | null; data: unknown; created_by: string | null; updated_at: string };
type AnyDoc = { id: string; updatedAt?: number; createdBy?: string | null };

/** The document of a row. Players also get `createdBy` (who added them), so the app knows who may change a guest. */
function docOf<C extends Coll>(coll: C, r: Partial<Pick<Row, "data" | "created_by">>): DocOf<C> {
  const d = r.data as DocOf<C>;
  return coll === "players" ? ({ ...d, createdBy: r.created_by ?? null } as DocOf<C>) : d;
}

/** One live subscription, shared by every screen that watches the same collection. */
type Sub = {
  key: string;
  coll: Coll;
  filter?: Filter;
  docs: Map<string, AnyDoc>;
  loaded: boolean;
  list: AnyDoc[] | null;
  listeners: Set<(docs: AnyDoc[]) => void>;
  channel: RealtimeChannel | null;
  timer: ReturnType<typeof setTimeout> | null;
  closeTimer: ReturnType<typeof setTimeout> | null;
};

/** How long a subscription stays open after the last screen left it (page changes reuse it). */
const KEEP_OPEN_MS = 15_000;
/** How long after our last write older copies from the server are ignored. */
const ECHO_MS = 5_000;

/**
 * Shared data in Supabase: one table `docs`, live updates via Realtime.
 *
 * Writes show up on this phone at once (no waiting for the server), are sent in
 * order per document, and only the newest of several quick writes is sent. Older
 * copies of our own writes that the server echoes back later are ignored, so a
 * fast series of taps on the keypad never loses a dart.
 */
export class SupabaseStore implements Store {
  readonly mode = "online" as const;
  private subs = new Map<string, Sub>();
  /** Our newest version of each document we wrote, and until when it beats the server's copy. */
  private mine = new Map<string, { v: number; until: number }>();
  private chains = new Map<string, Promise<void>>();

  constructor(private sb: SupabaseClient) {}

  async all<C extends Coll>(coll: C, filter?: Filter) {
    let q = this.sb.from("docs").select("data, created_by").eq("coll", coll);
    if (filter) q = q.eq("parent", filter.parent);
    const { data, error } = await q;
    if (error) throw error;
    return (data as Pick<Row, "data" | "created_by">[]).map((r) => docOf(coll, r));
  }

  async get<C extends Coll>(coll: C, id: string) {
    const { data, error } = await this.sb.from("docs").select("data, created_by").eq("coll", coll).eq("id", id).maybeSingle();
    if (error) throw error;
    return data ? docOf(coll, data as Pick<Row, "data" | "created_by">) : null;
  }

  async put<C extends Coll>(coll: C, doc: DocOf<C>) {
    const key = `${coll}:${doc.id}`;
    const v = Math.max(Date.now(), (this.mine.get(key)?.v ?? 0) + 1);
    const d = { ...doc, updatedAt: v } as AnyDoc;
    this.mine.set(key, { v, until: Infinity });
    this.applyLocal(coll, d);

    const run = (this.chains.get(key) ?? Promise.resolve()).then(async () => {
      // A newer write of the same document is waiting: send only that one.
      if (this.mine.get(key)?.v !== v) return;
      const data: Record<string, unknown> = { ...d };
      // Kept in its own column by the database, never in the document.
      if (coll === "players") delete data.createdBy;
      const { error } = await this.sb.from("docs").upsert({ coll, id: d.id, parent: parentOf(coll, d as never), data });
      if (error) throw error;
    });
    const settled = run.then(
      () => {
        const m = this.mine.get(key);
        if (m?.v === v) m.until = Date.now() + ECHO_MS;
      },
      () => {
        // Refused (e.g. no right to change it): show the server's version again.
        if (this.mine.get(key)?.v === v) this.mine.delete(key);
        void this.get(coll, d.id).then((server) => (server ? this.applyLocal(coll, server as AnyDoc) : this.removeLocal(coll, d.id)), () => {});
      },
    );
    this.chains.set(key, settled);
    void settled.then(() => {
      if (this.chains.get(key) === settled) this.chains.delete(key);
    });
    return run;
  }

  /** Creates the document only if it does not exist yet (two phones may try at the same time). */
  async putIfAbsent<C extends Coll>(coll: C, doc: DocOf<C>) {
    const d: Record<string, unknown> = { ...doc, updatedAt: Date.now() };
    if (coll === "players") delete d.createdBy;
    const { error } = await this.sb.from("docs").upsert({ coll, id: doc.id, parent: parentOf(coll, d as never), data: d }, { onConflict: "coll,id", ignoreDuplicates: true });
    if (error) throw error;
  }

  async remove(coll: Coll, id: string) {
    this.mine.delete(`${coll}:${id}`);
    this.removeLocal(coll, id);
    const { error } = await this.sb.from("docs").delete().eq("coll", coll).eq("id", id);
    if (error) throw error;
  }

  watch<C extends Coll>(coll: C, cb: (docs: DocOf<C>[]) => void, filter?: Filter) {
    const key = `${coll}|${filter?.parent ?? "*"}`;
    let sub = this.subs.get(key);
    if (!sub) {
      sub = { key, coll, filter, docs: new Map(), loaded: false, list: null, listeners: new Set(), channel: null, timer: null, closeTimer: null };
      this.subs.set(key, sub);
      this.open(sub);
    }
    if (sub.closeTimer) {
      clearTimeout(sub.closeTimer);
      sub.closeTimer = null;
    }
    const listener = cb as unknown as (docs: AnyDoc[]) => void;
    sub.listeners.add(listener);
    if (sub.loaded) {
      const s = sub;
      queueMicrotask(() => s.listeners.has(listener) && listener(this.listOf(s)));
    }
    return () => {
      const s = sub!;
      s.listeners.delete(listener);
      if (s.listeners.size === 0 && !s.closeTimer) s.closeTimer = setTimeout(() => this.close(s), KEEP_OPEN_MS);
    };
  }

  // ---------- internals ----------

  private open(sub: Sub) {
    const { coll, filter } = sub;
    const load = () =>
      this.all(coll, filter)
        .then((list) => {
          const now = Date.now();
          const next = new Map<string, AnyDoc>();
          for (const d of list as AnyDoc[]) next.set(d.id, d);
          // Our own writes that the server has not confirmed yet win.
          for (const [id, local] of sub.docs) {
            const m = this.mine.get(`${coll}:${id}`);
            if (m && now < m.until && (local.updatedAt ?? 0) > (next.get(id)?.updatedAt ?? 0)) next.set(id, local);
          }
          sub.docs = next;
          sub.loaded = true;
          this.emit(sub, true);
        })
        .catch(() => {});
    const name = `docs-${sub.key}-${Math.random().toString(36).slice(2)}`;
    sub.channel = this.sb
      .channel(name)
      .on("postgres_changes", { event: "*", schema: "public", table: "docs", filter: filter ? `parent=eq.${filter.parent}` : `coll=eq.${coll}` }, (p) => {
        const row = (p.new && Object.keys(p.new).length ? p.new : p.old) as Partial<Row>;
        if (row.coll && row.coll !== coll) return;
        if (p.eventType === "DELETE") {
          if (row.id && sub.docs.delete(row.id)) this.emit(sub);
          return;
        }
        if (!row.data) return;
        const d = docOf(coll, row) as AnyDoc;
        if (this.isStale(coll, d)) return;
        sub.docs.set(d.id, d);
        this.emit(sub);
      })
      .subscribe((status) => {
        // (Re)load whenever the live connection is (re)established, so nothing is missed.
        if (status === "SUBSCRIBED") void load();
      });
    void load();
  }

  private close(sub: Sub) {
    if (sub.listeners.size > 0) return;
    this.subs.delete(sub.key);
    if (sub.timer) clearTimeout(sub.timer);
    if (sub.channel) void this.sb.removeChannel(sub.channel);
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

  private matches(sub: Sub, coll: Coll, d: AnyDoc): boolean {
    return sub.coll === coll && (!sub.filter || parentOf(coll, d as never) === sub.filter.parent);
  }

  private applyLocal(coll: Coll, d: AnyDoc) {
    for (const sub of this.subs.values()) {
      if (sub.coll !== coll) continue;
      if (this.matches(sub, coll, d)) {
        const before = sub.docs.get(d.id);
        sub.docs.set(d.id, coll === "players" && d.createdBy === undefined ? { ...d, createdBy: before?.createdBy } : d);
        this.emit(sub, true);
      } else if (sub.docs.delete(d.id)) this.emit(sub, true);
    }
  }

  private removeLocal(coll: Coll, id: string) {
    for (const sub of this.subs.values()) if (sub.coll === coll && sub.docs.delete(id)) this.emit(sub, true);
  }

  private listOf(sub: Sub): AnyDoc[] {
    if (!sub.list) sub.list = [...sub.docs.values()];
    return sub.list;
  }

  /** Tell the screens. Local writes go out at once; server updates are bundled for a moment. */
  private emit(sub: Sub, now = false) {
    sub.list = null;
    if (!sub.loaded) return;
    const flush = () => {
      sub.timer = null;
      const list = this.listOf(sub);
      for (const l of sub.listeners) l(list);
    };
    if (now) {
      if (sub.timer) clearTimeout(sub.timer);
      flush();
    } else if (!sub.timer) sub.timer = setTimeout(flush, 30);
  }
}
