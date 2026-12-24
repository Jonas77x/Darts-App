import { decodeTip, TIP_CROP, type RunModel } from "@/vision/tipModel";
import { log } from "./stationLog";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
/** Raise the number whenever the model file changes: a browser could otherwise run new code with a stored old model. */
const TIP_MODEL_VERSION = 3;
export const TIP_MODEL_URL = `${base}/models/tip.onnx?v=${TIP_MODEL_VERSION}`;

/**
 * ONNX Runtime (WebAssembly) from its own fixed address, copied there by
 * scripts/copy-ort.mjs. It is not part of the bundled code on purpose: those
 * file names change with every update of the app, and a phone that still has
 * yesterday's page open would not find them any more.
 */
const ortFile = (name: string) => `${base}/ort/${name}?v=${process.env.NEXT_PUBLIC_ORT_VERSION ?? ""}`;
const WASM_URL = ortFile("ort-wasm-simd-threaded.wasm");

/** The two large files (19 MB) stay on the phone, so the next start needs no network for them. */
const STORE = "darts-ki";
const DOWNLOAD_LIMIT_MS = 180_000;
const START_LIMIT_MS = 60_000;
/** Waiting time before every new attempt; the last one repeats. */
const RETRY_MS = [2000, 4000, 8000, 15000, 30000, 60000];

/** Failed attempts since the page was opened. */
let failures = 0;
/** The stored files were thrown away once because the model did not start; not again, they are large. */
let cleared = false;

type Ort = typeof import("onnxruntime-web/wasm");

const openStore = async () => (typeof caches === "undefined" ? null : caches.open(STORE).catch(() => null));

/** A large file, from the phone's own store if it is there. */
async function download(url: string): Promise<ArrayBuffer> {
  const store = await openStore();
  const stored = await store?.match(url).catch(() => undefined);
  if (stored) return stored.arrayBuffer();
  const res = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_LIMIT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.arrayBuffer();
  await store?.put(url, new Response(data)).catch(() => {});
  return data;
}

/** Forget stored files except those named. */
async function clearStore(keep: string[] = []) {
  const store = await openStore();
  if (!store) return;
  const wanted = keep.map((u) => new URL(u, location.href).href);
  for (const r of await store.keys().catch(() => [])) if (!wanted.includes(r.url)) await store.delete(r).catch(() => false);
}

const within = <T>(ms: number, what: Promise<T>): Promise<T> =>
  Promise.race([what, new Promise<never>((_, no) => setTimeout(() => no(new Error(`keine Antwort nach ${ms / 1000} s`)), ms))]);

/** Load everything once and try the model out. `at` is told which step is running. */
async function loadOnce(at: (step: string) => void): Promise<RunModel> {
  at("model");
  const model = await download(TIP_MODEL_URL);
  at("wasm");
  const wasm = await download(WASM_URL);
  at("runtime");
  // A runtime that failed to start stays broken, and a browser may remember a
  // failed import: every new attempt takes a fresh copy.
  const fresh = failures ? `&try=${failures}` : "";
  const script = (name: string) => new URL(ortFile(name) + fresh, location.href).href;
  const glue = script("ort-wasm-simd-threaded.mjs");
  const ort: Ort = await within(START_LIMIT_MS, import(/* webpackIgnore: true */ /* turbopackIgnore: true */ script("ort.wasm.min.mjs")));
  // the runtime loads this one itself later; if the network fails, it should fail here
  await within(START_LIMIT_MS, import(/* webpackIgnore: true */ /* turbopackIgnore: true */ glue));
  ort.env.wasm.wasmPaths = { mjs: glue };
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.numThreads = 1;
  at("start");
  const session = await within(START_LIMIT_MS, ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ["wasm"] }));
  const run: RunModel = async (input, dims) => {
    const res = await session.run({ input: new ort.Tensor("float32", input, dims) });
    return res.output.data as Float32Array;
  };
  at("try");
  const answer = decodeTip(await within(START_LIMIT_MS, run(new Float32Array(9 * TIP_CROP * TIP_CROP), [1, 9, TIP_CROP, TIP_CROP])));
  if (!answer || !Number.isFinite(answer.confidence)) throw new Error("unbrauchbare Antwort");
  return run;
}

/** Wait, but not longer than until the network is back. */
const pause = (ms: number) =>
  new Promise<void>((go) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      go();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener("online", done);
  });

/**
 * Load the tip model with ONNX Runtime (WebAssembly, single thread so it also
 * works without special server headers) and keep it running: a failed attempt
 * is repeated until it works, and a model that stops working is loaded again.
 * `tell` gets the model as soon as it is ready, and null while there is none.
 */
export async function keepTipModel(tell: (run: RunModel | null) => void, load = loadOnce): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const from = performance.now();
    let step = "";
    try {
      const run = await load((s) => (step = s));
      log("ki", { ok: true, model: TIP_MODEL_VERSION, attempt, ms: Math.round(performance.now() - from) });
      void clearStore([TIP_MODEL_URL, WASM_URL]);
      let broken = false;
      tell(async (input, dims) => {
        try {
          return await run(input, dims);
        } catch (e) {
          if (!broken) {
            broken = true;
            failures++;
            log("ki", { ok: false, step: "run", attempt, error: String(e) });
            tell(null);
            void pause(RETRY_MS[0]).then(() => keepTipModel(tell, load));
          }
          throw e;
        }
      });
      return;
    } catch (e) {
      console.warn("Tip-Modell konnte nicht geladen werden", step, e);
      log("ki", { ok: false, step, attempt, ms: Math.round(performance.now() - from), error: String(e) });
      failures++;
      // the stored files may be what is wrong
      if (!cleared && (step === "start" || step === "try")) {
        cleared = true;
        await clearStore();
      }
      tell(null);
      await pause(RETRY_MS[Math.min(attempt, RETRY_MS.length) - 1]);
    }
  }
}
