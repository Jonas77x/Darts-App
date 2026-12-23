/**
 * Training data collected at the board: camera images with the final
 * (possibly corrected) dart positions. Stored in the browser (IndexedDB) and
 * exported as a zip for training the model.
 *
 * Label format (per image), compatible with the DeepDarts layout:
 *   calibration: 4 points [x, y] in image pixels (order: top 5/20, bottom 17/3, left 8/11, right 13/6)
 *   darts: [{ x, y, label, corrected, source }] tip positions in image pixels
 */
import { zipSync, strToU8 } from "fflate";

export type TrainingSample = {
  id: string;
  createdAt: number;
  /** Station/session that recorded it. */
  session: string;
  visitId: number;
  width: number;
  height: number;
  image: Blob; // JPEG, cropped around the board
  calibration: [number, number][];
  darts: { x: number; y: number; label: string; corrected: boolean; source: string }[];
  /** True if the user corrected anything in this visit. */
  corrected: boolean;
  /**
   * Before/after windows of the top-down view around each dart (for the tip
   * model). tip: final position inside the window, in px.
   */
  tips?: { before: Blob; after: Blob; tip: [number, number] | null; label: string; corrected: boolean; source: string }[];
};

const DB = "darts-training";
const STORE = "samples";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const r = fn(t.objectStore(STORE));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}

/** So many visits stay on the phone, the oldest go first: every dart is sent online anyway. */
const KEEP = 100;

export async function saveSample(s: TrainingSample): Promise<IDBValidKey> {
  const key = await tx("readwrite", (st) => st.put(s));
  const keys = await tx("readonly", (st) => st.getAllKeys());
  if (keys.length > KEEP) await tx("readwrite", (st) => st.delete(IDBKeyRange.upperBound(keys[keys.length - KEEP - 1])));
  return key;
}

export function countSamples(): Promise<number> {
  return tx("readonly", (st) => st.count());
}

export function allSamples(): Promise<TrainingSample[]> {
  return tx("readonly", (st) => st.getAll() as IDBRequest<TrainingSample[]>);
}

export function clearSamples(): Promise<undefined> {
  return tx("readwrite", (st) => st.clear() as IDBRequest<undefined>);
}

/** Zip with images/ and labels.json. */
export async function exportZip(): Promise<Blob> {
  const samples = await allSamples();
  const files: Record<string, Uint8Array> = {};
  const labels = [];
  for (const s of samples) {
    const name = `images/${s.id}.jpg`;
    files[name] = new Uint8Array(await s.image.arrayBuffer());
    const tipEntries = [];
    for (const [k, t] of (s.tips ?? []).entries()) {
      const b = `tips/${s.id}-${k}-before.png`;
      const a = `tips/${s.id}-${k}-after.png`;
      files[b] = new Uint8Array(await t.before.arrayBuffer());
      files[a] = new Uint8Array(await t.after.arrayBuffer());
      tipEntries.push({ before: b, after: a, tip: t.tip, label: t.label, corrected: t.corrected, source: t.source });
    }
    labels.push({
      tips: tipEntries,
      file: name,
      width: s.width,
      height: s.height,
      session: s.session,
      visitId: s.visitId,
      createdAt: new Date(s.createdAt).toISOString(),
      calibration: s.calibration,
      darts: s.darts,
      corrected: s.corrected,
    });
  }
  files["labels.json"] = strToU8(JSON.stringify({ version: 1, samples: labels }, null, 1));
  const zipped = zipSync(files, { level: 0 });
  return new Blob([zipped.buffer as ArrayBuffer], { type: "application/zip" });
}
