import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseStore } from "../supabaseStore";
import type { Game } from "../types";

type RowT = { coll: string; id: string; parent: string | null; data: Record<string, unknown>; created_by: string | null };

/** A tiny in-memory stand-in for the parts of supabase-js the store uses. */
function fakeClient(opts: { delays?: number[] } = {}) {
  const rows = new Map<string, RowT>();
  const handlers: ((p: { eventType: string; new: Partial<RowT>; old: Partial<RowT> }) => void)[] = [];
  const sent: number[] = [];
  const delays = [...(opts.delays ?? [])];
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const from = () => {
    const conds: [string, unknown][] = [];
    const q = {
      select: () => q,
      eq: (k: string, v: unknown) => (conds.push([k, v]), q),
      maybeSingle: async () => ({ data: [...rows.values()].find((r) => conds.every(([k, v]) => (r as never)[k] === v)) ?? null, error: null }),
      then: (res: (v: { data: RowT[]; error: null }) => void) => res({ data: [...rows.values()].filter((r) => conds.every(([k, v]) => (r as never)[k] === v)), error: null }),
      upsert: async (row: RowT, o?: { ignoreDuplicates?: boolean }) => {
        await wait(delays.shift() ?? 1);
        const key = `${row.coll}:${row.id}`;
        if (o?.ignoreDuplicates && rows.has(key)) return { error: null };
        sent.push(row.data.updatedAt as number);
        rows.set(key, { ...row, created_by: null });
        return { error: null };
      },
      delete: () => q,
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
  const client = { from, channel, removeChannel: async () => {} } as unknown as SupabaseClient;
  const echo = (row: Partial<RowT>) => handlers.forEach((h) => h({ eventType: "UPDATE", new: row, old: {} }));
  return { client, rows, sent, echo };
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
    f.echo({ coll: "games", id: "g1", parent: null, data: { ...game(1), updatedAt: first } });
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
});
