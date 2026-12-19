"use client";

import { useEffect, useState } from "react";
import type { Coll, DocOf } from "./types";
import type { Filter } from "./store";
import { useApp } from "./AppProvider";

/** Live list of a collection (undefined while loading). */
export function useColl<C extends Coll>(coll: C, filter?: Filter | null): DocOf<C>[] | undefined {
  const { store } = useApp();
  const [docs, setDocs] = useState<DocOf<C>[] | undefined>(undefined);
  const parent = filter === null ? "__none__" : filter?.parent;
  useEffect(() => {
    if (parent === "__none__") return;
    return store.watch(coll, setDocs, parent !== undefined ? { parent } : undefined);
  }, [store, coll, parent]);
  return parent === "__none__" ? [] : docs;
}

/** Live single document (undefined while loading, null if missing). */
export function useDoc<C extends Coll>(coll: C, id: string | null | undefined, parent?: string | null): DocOf<C> | null | undefined {
  const docs = useColl(coll, parent ? { parent } : id ? undefined : null);
  if (!id) return null;
  if (!docs) return undefined;
  return docs.find((d) => d.id === id) ?? null;
}

export function byId<T extends { id: string }>(list: T[] | undefined): Map<string, T> {
  return new Map((list ?? []).map((x) => [x.id, x]));
}
