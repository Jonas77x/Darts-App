import type { RunModel } from "@/vision/tipModel";

const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
/** Raise the number whenever the model file changes: a browser could otherwise run new code with a stored old model. */
const TIP_MODEL_VERSION = 3;
export const TIP_MODEL_URL = `${base}/models/tip.onnx?v=${TIP_MODEL_VERSION}`;

/**
 * Load the tip model with ONNX Runtime (WebAssembly, single thread so it also
 * works without special server headers). Returns null if there is no model.
 */
export async function loadTipModel(): Promise<RunModel | null> {
  try {
    const head = await fetch(TIP_MODEL_URL, { method: "HEAD" });
    if (!head.ok) return null;
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.wasmPaths = `${base}/ort/`;
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(TIP_MODEL_URL, { executionProviders: ["wasm"] });
    return async (input, dims) => {
      const res = await session.run({ input: new ort.Tensor("float32", input, dims) });
      return res.output.data as Float32Array;
    };
  } catch (e) {
    console.warn("Tip-Modell konnte nicht geladen werden", e);
    return null;
  }
}
