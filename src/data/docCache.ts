/**
 * A copy of the online data on this phone (IndexedDB), so the app opens with
 * the last known state at once and also without a connection. The server stays
 * the truth: every list is compared with it as soon as it can be reached.
 */
import type { Coll } from "./types";

export type CachedRow = { id: string; parent: string | null; doc: unknown; u: string };

export interface DocCache {
  /** Rows of a list, or null if this list was never completely loaded. */
  load(account: string, coll: Coll, parent?: string): Promise<CachedRow[] | null>;
  /** Stores changed rows (null = deleted). `complete` marks the list as fully known. */
  save(account: string, coll: Coll, rows: Map<string, CachedRow | null>, complete?: { parent?: string }): Promise<void>;
  clear(): Promise<void>;
}

const NAME = "darts-cache";
const listKey = (account: string, coll: Coll, parent?: string) => `${account}|${coll}|${parent ?? "*"}`;

const wait = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

const finished = (tx: IDBTransaction) =>
  new Promise<void>((ok, no) => {
    tx.oncomplete = () => ok();
    tx.onerror = tx.onabort = () => no(tx.error);
  });

export class IdbCache implements DocCache {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    this.db ??= (() => {
      const req = indexedDB.open(NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("rows"); // key: [account, coll, id]
        req.result.createObjectStore("lists"); // key: account|coll|parent
      };
      return wait(req);
    })();
    return this.db;
  }

  async load(account: string, coll: Coll, parent?: string): Promise<CachedRow[] | null> {
    const db = await this.open();
    const tx = db.transaction(["rows", "lists"]);
    const lists = tx.objectStore("lists");
    const rows = wait(tx.objectStore("rows").getAll(IDBKeyRange.bound([account, coll], [account, coll, []])) as IDBRequest<CachedRow[]>);
    const known = await Promise.all([wait(lists.get(listKey(account, coll))), parent ? wait(lists.get(listKey(account, coll, parent))) : null]);
    const all = await rows;
    if (!known.some(Boolean)) return null;
    return parent ? all.filter((r) => r.parent === parent) : all;
  }

  async save(account: string, coll: Coll, rows: Map<string, CachedRow | null>, complete?: { parent?: string }): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["rows", "lists"], "readwrite");
    const st = tx.objectStore("rows");
    for (const [id, row] of rows) {
      if (row) st.put(row, [account, coll, id]);
      else st.delete([account, coll, id]);
    }
    if (complete) tx.objectStore("lists").put(true, listKey(account, coll, complete.parent));
    await finished(tx);
  }

  async clear(): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(["rows", "lists"], "readwrite");
    tx.objectStore("rows").clear();
    tx.objectStore("lists").clear();
    await finished(tx);
  }
}
