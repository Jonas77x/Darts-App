/**
 * Where the app keeps its data. Two implementations with the same interface:
 * - local: this device only (localStorage), works without any account
 * - online: Supabase, shared live between all phones of the group
 */
import type { Coll, DocOf } from "./types";

export type Filter = { parent: string };

export interface Store {
  readonly mode: "local" | "online";
  all<C extends Coll>(coll: C, filter?: Filter): Promise<DocOf<C>[]>;
  get<C extends Coll>(coll: C, id: string): Promise<DocOf<C> | null>;
  put<C extends Coll>(coll: C, doc: DocOf<C>): Promise<void>;
  /** Creates the document only if it does not exist yet. */
  putIfAbsent<C extends Coll>(coll: C, doc: DocOf<C>): Promise<void>;
  remove(coll: Coll, id: string): Promise<void>;
  /** Calls back right away and after every change. Returns an unsubscribe function. */
  watch<C extends Coll>(coll: C, cb: (docs: DocOf<C>[]) => void, filter?: Filter): () => void;
}

/** The parent key used to filter: games belong to a tournament. */
export function parentOf(coll: Coll, doc: { tournamentId?: string | null; seasonId?: string | null }): string | null {
  if (coll === "games") return doc.tournamentId ?? null;
  if (coll === "tournaments") return doc.seasonId ?? null;
  return null;
}
