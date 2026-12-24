// Copies the ONNX Runtime WebAssembly files into public/ort/ so the static
// site can load them from its own address (no CDN).
import fs from "node:fs";
import path from "node:path";

const src = path.resolve("node_modules/onnxruntime-web/dist");
const dst = path.resolve("public/ort");
fs.mkdirSync(dst, { recursive: true });
for (const f of ["ort.wasm.min.mjs", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  fs.copyFileSync(path.join(src, f), path.join(dst, f));
}
console.log("ONNX Runtime nach public/ort kopiert");
