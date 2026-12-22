"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { Coll, DocOf } from "./types";
import type { Filter, Snapshot } from "./store";
import { useApp } from "./AppProvider";

const nothing = () => () => {};
const EMPTY: Snapshot<never> = { docs: [], settled: true };

/**
 * Live list with the information whether the server has confirmed it.
 * Reads what is already known while rendering, so changing pages shows no
 * empty moment and never the list of another tournament.
 */
export function useCollState<C extends Coll>(coll: C, filter?: Filter | null): Snapshot<C> | undefined {
  const { store } = useApp();
  const none = filter === null;
  const parent = filter?.parent;
  const subscribe = useCallback((changed: () => void) => (none ? nothing() : store.watch(coll, changed, parent !== undefined ? { parent } : undefined)), [store, coll, parent, none]);
  const read = () => (none ? (EMPTY as Snapshot<C>) : store.peek(coll, parent !== undefined ? { parent } : undefined));
  return useSyncExternalStore(subscribe, read, () => (none ? (EMPTY as Snapshot<C>) : undefined));
}

/** Live list of a collection (undefined while loading). */
export function useColl<C extends Coll>(coll: C, filter?: Filter | null): DocOf<C>[] | undefined {
  return useCollState(coll, filter)?.docs;
}

/** Live single document (undefined while loading, null if missing). */
export function useDoc<C extends Coll>(coll: C, id: string | null | undefined, parent?: string | null): DocOf<C> | null | undefined {
  const state = useCollState(coll, parent ? { parent } : id ? undefined : null);
  if (!id) return null;
  const doc = state?.docs.find((d) => d.id === id);
  if (doc) return doc;
  // "Missing" is only certain once the server has answered.
  return state?.settled ? null : undefined;
}

export function byId<T extends { id: string }>(list: T[] | undefined): Map<string, T> {
  return new Map((list ?? []).map((x) => [x.id, x]));
}
