import type { Coll, DocOf } from "./types";
import { parentOf, type Filter, type Snapshot, type Store } from "./store";

const KEY = (c: Coll) => `darts.data.v1.${c}`;

type Listener = { coll: Coll; filter?: Filter; cb: (docs: never[]) => void };

/** Keeps everything in localStorage. Other tabs on the same device see changes too. */
export class LocalStore implements Store {
  readonly mode = "local" as const;
  private listeners = new Set<Listener>();
  private ch: BroadcastChannel | null | undefined;
  /** Lists as last read, so the screens get the same object until something changes. */
  private known = new Map<string, Snapshot<Coll>>();

  /** Storage and channel are opened on first use, so the class can be created while pre-rendering. */
  constructor(private custom?: Storage) {}

  private get storage(): Storage {
    return this.custom ?? localStorage;
  }

  private get channel(): BroadcastChannel | null {
    if (this.ch === undefined) {
      this.ch = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("darts-data") : null;
      this.ch?.addEventListener("message", (e: MessageEvent<Coll>) => this.notify(e.data, false));
    }
    return this.ch;
  }

  private read<C extends Coll>(coll: C): Record<string, DocOf<C>> {
    try {
      return JSON.parse(this.storage.getItem(KEY(coll)) ?? "{}") as Record<string, DocOf<C>>;
    } catch {
      return {};
    }
  }

  private write<C extends Coll>(coll: C, data: Record<string, DocOf<C>>) {
    this.storage.setItem(KEY(coll), JSON.stringify(data));
  }

  private filtered<C extends Coll>(coll: C, filter?: Filter): DocOf<C>[] {
    const docs = Object.values(this.read(coll));
    return filter ? docs.filter((d) => parentOf(coll, d as never) === filter.parent) : docs;
  }

  private notify(coll: Coll, broadcast = true) {
    for (const key of this.known.keys()) if (key.startsWith(`${coll}|`)) this.known.delete(key);
    for (const l of this.listeners) if (l.coll === coll) l.cb(this.filtered(coll, l.filter) as never[]);
    if (broadcast) this.channel?.postMessage(coll);
  }

  async all<C extends Coll>(coll: C, filter?: Filter) {
    return this.filtered(coll, filter);
  }

  async get<C extends Coll>(coll: C, id: string) {
    return this.read(coll)[id] ?? null;
  }

  async put<C extends Coll>(coll: C, doc: DocOf<C>) {
    const data = this.read(coll);
    data[doc.id] = { ...doc, updatedAt: Date.now() };
    this.write(coll, data);
    this.notify(coll);
  }

  async putIfAbsent<C extends Coll>(coll: C, doc: DocOf<C>) {
    if (this.read(coll)[doc.id]) return false;
    await this.put(coll, doc);
    return true;
  }

  async remove(coll: Coll, id: string) {
    const data = this.read(coll);
    delete data[id];
    this.write(coll, data);
    this.notify(coll);
  }

  watch<C extends Coll>(coll: C, cb: (docs: DocOf<C>[]) => void, filter?: Filter) {
    const l: Listener = { coll, filter, cb: cb as never };
    this.listeners.add(l);
    void this.channel; // start listening to other tabs
    queueMicrotask(() => cb(this.filtered(coll, filter)));
    return () => void this.listeners.delete(l);
  }

  peek<C extends Coll>(coll: C, filter?: Filter): Snapshot<C> {
    const key = `${coll}|${filter?.parent ?? "*"}`;
    let snap = this.known.get(key) as Snapshot<C> | undefined;
    if (!snap) {
      snap = { docs: this.filtered(coll, filter), settled: true };
      this.known.set(key, snap as Snapshot<Coll>);
    }
    return snap;
  }
}
