import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseStore, stamp } from "../supabaseStore";
import type { CachedRow, DocCache } from "../docCache";
import type { Game } from "../types";

type RowT = { coll: string; id: string; parent: string | null; data: Record<string, unknown>; created_by: string | null; updated_at: string };
type Answer = { data: unknown; error: { message: string; code?: string } | null; status: number };

/** A tiny in-memory stand-in for the parts of supabase-js the store uses. */
function fakeClient(opts: { delays?: number[]; page?: number } = {}) {
  const rows = new Map<string, RowT>();
  const handlers: ((p: { eventType: string; new: Partial<RowT>; old: Partial<RowT> }) => void)[] = [];
  const sent: number[] = [];
  const read: string[] = [];
  const delays = [...(opts.delays ?? [])];
  const net = { down: false, refuse: false };
  let clock = 0;
  const time = () => new Date(Date.UTC(2026, 0, 1) + clock++).toISOString();
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const from = () => {
    const conds: ((r: RowT) => boolean)[] = [];
    let cols = "*";
    let range: [number, number] = [0, 999];
    let single = false;
    let write: { row: RowT; once: boolean } | null = null;
    const run = async (): Promise<Answer> => {
      if (write) await wait(delays.shift() ?? 1);
      if (net.down) return { data: null, error: { message: "TypeError: Failed to fetch", code: "" }, status: 0 };
      if (write) {
        if (net.refuse) return { data: null, error: { message: "row-level security", code: "42501" }, status: 403 };
        const key = `${write.row.coll}:${write.row.id}`;
        if (write.once && rows.has(key)) return { data: [], error: null, status: 201 };
        sent.push(write.row.data.updatedAt as number);
        rows.set(key, { ...write.row, created_by: null, updated_at: time() });
        return { data: [{ id: write.row.id }], error: null, status: 201 };
      }
      read.push(cols);
      const found = [...rows.values()].filter((r) => conds.every((c) => c(r))).sort((a, b) => (a.id < b.id ? -1 : 1));
      return { data: single ? (found[0] ?? null) : found.slice(range[0], Math.min(range[1] + 1, range[0] + (opts.page ?? 1000))), error: null, status: 200 };
    };
    const q = {
      select: (c: string) => ((cols = c), q),
      eq: (k: string, v: unknown) => (conds.push((r) => (r as never)[k] === v), q),
      gt: (k: string, v: string) => (conds.push((r) => ((r as never)[k] as string) > v), q),
      in: (k: string, v: string[]) => (conds.push((r) => v.includes((r as never)[k])), q),
      order: () => q,
      range: (a: number, b: number) => ((range = [a, b]), q),
      abortSignal: () => q,
      maybeSingle: () => ((single = true), q),
      upsert: (row: RowT, o?: { ignoreDuplicates?: boolean }) => ((write = { row, once: !!o?.ignoreDuplicates }), q),
      then: (res: (v: Answer) => void, rej: (e: unknown) => void) => run().then(res, rej),
    };
    return q;
  };
  const channel = () => {
    const ch = {
      on: (_e: string, _f: unknown, h: (typeof handlers)[number]) => (handlers.push(h), ch),
      subscribe: () => ch,
    };
    return ch;
  };
  const auth = { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) };
  const client = { from, channel, removeChannel: async () => {}, auth, realtime: { setAuth: async () => {} } } as unknown as SupabaseClient;
  const echo = (row: Partial<RowT>) => handlers.forEach((h) => h({ eventType: "UPDATE", new: row, old: {} }));
  /** Something another phone did. */
  const server = (d: Game, tell = true) => {
    const row: RowT = { coll: "games", id: d.id, parent: d.tournamentId, data: d as never, created_by: null, updated_at: time() };
    rows.set(`games:${d.id}`, row);
    if (tell) echo(row);
  };
  return { client, rows, sent, read, echo, net, server };
}

/** A copy on the phone, kept in memory. */
function fakeCache() {
  const rows = new Map<string, CachedRow>();
  const lists = new Set<string>();
  const cache: DocCache = {
    load: async (acc, coll, parent) => {
      if (!lists.has(`${acc}|${coll}|*`) && !lists.has(`${acc}|${coll}|${parent}`)) return null;
      return [...rows].filter(([k, r]) => k.startsWith(`${acc}|${coll}|`) && (!parent || r.parent === parent)).map(([, r]) => r);
    },
    save: async (acc, coll, changes, complete) => {
      for (const [id, r] of changes) if (r) rows.set(`${acc}|${coll}|${id}`, r); else rows.delete(`${acc}|${coll}|${id}`);
      if (complete) lists.add(`${acc}|${coll}|${complete.parent ?? "*"}`);
    },
    clear: async () => (rows.clear(), lists.clear()),
  };
  return { cache, rows };
}

function fakeOutbox() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

const game = (turns: number): Game => ({ id: "g1", tournamentId: null, players: ["a"], settings: { start: 501, legsToWin: 1, setsToWin: 0, out: "double", in: "straight" }, starter: 0, turns: Array.from({ length: turns }, () => ({ player: 0, darts: [] })), createdAt: 0, startedAt: null, finishedAt: null, result: null, updatedAt: 0 }) as unknown as Game;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe("SupabaseStore", () => {
  it("shows a write at once and ignores older echoes of it", async () => {
    const f = fakeClient();
    const store = new SupabaseStore(f.client);
    let seen: Game[] = [];
    store.watch("games", (d) => (seen = d));
    await tick();
    void store.put("games", game(1));
    expect(seen[0].turns).toHaveLength(1); // no round trip needed
    const first = seen[0].updatedAt;
    void store.put("games", game(2));
    expect(seen[0].turns).toHaveLength(2);
    // The server echoes the first write late: it must not undo the second.
    f.echo({ coll: "games", id: "g1", parent: null, data: { ...game(1), updatedAt: first }, updated_at: "2026-01-01T00:00:00.001Z" } as never);
    await tick(50);
    expect(seen[0].turns).toHaveLength(2);
  });

  it("sends writes of one document in order and skips ones that are already outdated", async () => {
    const f = fakeClient({ delays: [30, 1, 1] });
    const store = new SupabaseStore(f.client);
    const a = store.put("games", game(1));
    await tick(); // first write is on its way
    const b = store.put("games", game(2));
    const c = store.put("games", game(3));
    await Promise.all([a, b, c]);
    // First write was already on its way; the second was overtaken by the third and skipped.
    expect(f.sent).toHaveLength(2);
    expect(f.sent[0]).toBeLessThan(f.sent[1]);
    expect((f.rows.get("games:g1")!.data.turns as unknown[]).length).toBe(3);
  });

  it("creates a document only once", async () => {
    const f = fakeClient();
    const store = new SupabaseStore(f.client);
    await store.putIfAbsent("games", game(0));
    await store.putIfAbsent("games", game(5));
    expect((f.rows.get("games:g1")!.data.turns as unknown[]).length).toBe(0);
  });

  it("tells whether it created the document", async () => {
    const f = fakeClient();
    const store = new SupabaseStore(f.client);
    expect(await store.putIfAbsent("games", game(0))).toBe(true);
    expect(await store.putIfAbsent("games", game(0))).toBe(false);
  });

  it("loads more than one page", async () => {
    const f = fakeClient();
    for (let i = 0; i < 2300; i++) f.server({ ...game(0), id: `g${i}` }, false);
    const store = new SupabaseStore(f.client);
    expect(await store.all("games")).toHaveLength(2300);
  });

  it("keeps darts entered without a connection and sends them later", async () => {
    const f = fakeClient();
    const store = new SupabaseStore(f.client);
    store.setAccount("u1");
    store.watch("games", () => {});
    await tick();
    await store.put("games", game(1));
    f.net.down = true;
    await store.put("games", game(2)); // does not fail
    await store.put("games", game(3));
    expect(store.peek("games")!.docs[0].turns).toHaveLength(3);
    expect(store.getStatus()).toEqual({ offline: true, waiting: 1 });
    f.net.down = false;
    store.resume();
    await tick(40);
    expect((f.rows.get("games:g1")!.data.turns as unknown[]).length).toBe(3);
    expect(store.getStatus()).toEqual({ offline: false, waiting: 0 });
  });

  it("sends unsent darts after the app was closed", async () => {
    const f = fakeClient();
    const outbox = fakeOutbox();
    const first = new SupabaseStore(f.client, { outbox });
    first.setAccount("u1");
    f.net.down = true;
    await first.put("games", game(4));
    f.net.down = false;
    const second = new SupabaseStore(f.client, { outbox });
    second.watch("games", () => {});
    second.setAccount("u1");
    await tick(40);
    expect((f.rows.get("games:g1")!.data.turns as unknown[]).length).toBe(4);
    expect(second.peek("games")!.docs[0].turns).toHaveLength(4);
    expect(outbox.getItem("darts.outbox.v1")).toBeNull();
  });

  it("does not overwrite another phone that has taken over meanwhile", async () => {
    const f = fakeClient();
    const store = new SupabaseStore(f.client);
    store.setAccount("u1");
    store.watch("games", () => {});
    await tick();
    f.net.down = true;
    await store.put("games", { ...game(2), scorer: "me" });
    f.server({ ...game(7), scorer: "other", updatedAt: Date.now() - 1000 }, false);
    f.net.down = false;
    store.resume();
    await tick(40);
    expect((f.rows.get("games:g1")!.data.turns as unknown[]).length).toBe(7);
    expect(store.peek("games")!.docs[0].turns).toHaveLength(7);
  });

  it("goes back to the server's version when a change is refused", async () => {
    const f = fakeClient();
    f.server(game(1), false);
    const store = new SupabaseStore(f.client);
    store.watch("games", () => {});
    await tick();
    f.net.refuse = true;
    await expect(store.put("games", game(5))).rejects.toThrow();
    await tick();
    expect(store.peek("games")!.docs[0].turns).toHaveLength(1);
    expect(store.getStatus().waiting).toBe(0);
  });

  it("starts from the copy on the phone and loads only what changed", async () => {
    const f = fakeClient();
    const { cache } = fakeCache();
    for (let i = 0; i < 60; i++) f.server({ ...game(0), id: `g${i}` }, false);
    const first = new SupabaseStore(f.client, { cache });
    first.setAccount("u1");
    first.watch("games", () => {});
    await tick(30);

    f.server({ ...game(2), id: "g5" }, false); // changed
    f.server({ ...game(0), id: "new" }, false); // new
    f.rows.delete("games:g7"); // deleted
    f.net.down = true;
    const second = new SupabaseStore(f.client, { cache });
    second.setAccount("u1");
    second.watch("games", () => {});
    expect(second.peek("games")).toBeUndefined();
    await tick(10);
    expect(second.peek("games")!.docs).toHaveLength(60); // offline: the copy

    f.net.down = false;
    f.read.length = 0;
    second.resume();
    await tick(30);
    const docs = second.peek("games")!.docs;
    expect(docs).toHaveLength(60);
    expect(docs.find((d) => d.id === "g5")!.turns).toHaveLength(2);
    expect(docs.some((d) => d.id === "new")).toBe(true);
    expect(docs.some((d) => d.id === "g7")).toBe(false);
    expect(f.read).toEqual(["id, updated_at", "id, data, created_by, updated_at"]);
  });

  it("shows the games of a tournament at once when all games are known", async () => {
    const f = fakeClient();
    f.server({ ...game(0), id: "t1~a", tournamentId: "t1" }, false);
    f.server({ ...game(0), id: "t2~a", tournamentId: "t2" }, false);
    const store = new SupabaseStore(f.client);
    store.watch("games", () => {});
    await tick();
    const snap = store.peek("games", { parent: "t1" });
    expect(snap!.docs.map((d) => d.id)).toEqual(["t1~a"]);
    expect(store.peek("games", { parent: "t1" })).toBe(snap); // same object: no needless drawing
  });

  it("compares server times written in different ways", () => {
    expect(stamp("2026-12-22 10:34:00.12+00")).toBe(stamp("2026-12-22T10:34:00.12+00:00"));
    expect(stamp("2026-12-22T10:34:00.1234+00:00") < stamp("2026-12-22T10:34:00.12345+00:00")).toBe(true);
  });
});
