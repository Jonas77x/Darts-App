import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { Coll, DocOf } from "./types";
import { parentOf, type Filter, type Store } from "./store";

type Row = { coll: string; id: string; parent: string | null; data: unknown; created_by: string | null; updated_at: string };

/** The document of a row. Players also get `createdBy` (who added them), so the app knows who may change a guest. */
function docOf<C extends Coll>(coll: C, r: Partial<Pick<Row, "data" | "created_by">>): DocOf<C> {
  const d = r.data as DocOf<C>;
  return coll === "players" ? ({ ...d, createdBy: r.created_by ?? null } as DocOf<C>) : d;
}

/** Shared data in Supabase: one table `docs`, live updates via Realtime. */
export class SupabaseStore implements Store {
  readonly mode = "online" as const;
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
    const d: Record<string, unknown> = { ...doc, updatedAt: Date.now() };
    // Kept in its own column by the database, never in the document.
    if (coll === "players") delete d.createdBy;
    const { error } = await this.sb.from("docs").upsert({ coll, id: d.id, parent: parentOf(coll, d as never), data: d });
    if (error) throw error;
  }

  async remove(coll: Coll, id: string) {
    const { error } = await this.sb.from("docs").delete().eq("coll", coll).eq("id", id);
    if (error) throw error;
  }

  watch<C extends Coll>(coll: C, cb: (docs: DocOf<C>[]) => void, filter?: Filter) {
    const docs = new Map<string, DocOf<C>>();
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const emit = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        if (!closed) cb([...docs.values()]);
      }, 30);
    };
    const load = () =>
      this.all(coll, filter)
        .then((list) => {
          docs.clear();
          for (const d of list) docs.set(d.id, d);
          emit();
        })
        .catch(() => {});
    const name = `docs-${coll}-${filter?.parent ?? "all"}-${Math.random().toString(36).slice(2)}`;
    const channel: RealtimeChannel = this.sb
      .channel(name)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "docs", filter: filter ? `parent=eq.${filter.parent}` : `coll=eq.${coll}` },
        (p) => {
          const row = (p.new && Object.keys(p.new).length ? p.new : p.old) as Partial<Row>;
          if (row.coll && row.coll !== coll) return;
          if (p.eventType === "DELETE") {
            if (row.id) docs.delete(row.id);
          } else if (row.data) {
            const d = docOf(coll, row);
            docs.set(d.id, d);
          }
          emit();
        },
      )
      .subscribe((status) => {
        // (Re)load whenever the live connection is (re)established, so nothing is missed.
        if (status === "SUBSCRIBED") void load();
      });
    void load();
    return () => {
      closed = true;
      void this.sb.removeChannel(channel);
    };
  }
}
