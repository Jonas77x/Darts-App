/**
 * Runs the tracker over recorded or synthetic throw sequences and reports how
 * many visits would have been scored correctly without any correction.
 *
 *   npx tsx scripts/eval-sequences.ts /tmp/seqs [--verbose] [--model public/models/tip.onnx] [--shadow-filter]
 *
 * A sequence folder contains sequence.json (see training/make_sequences.py)
 * and the still images it lists.
 */
import { evaluateFolder, loadNodeModel } from "../src/vision/eval/evaluate";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: tsx scripts/eval-sequences.ts DIR [--verbose]");
  process.exit(1);
}
const verbose = process.argv.includes("--verbose");
const mi = process.argv.indexOf("--model");
const ignoreShadows = process.argv.includes("--shadow-filter");

async function main() {
  const model = mi > 0 ? await loadNodeModel(process.argv[mi + 1]) : null;
  const report = await evaluateFolder(dir, { verbose, calibrationNoisePx: 1.5, model, ignoreShadows, stabilize: !process.argv.includes("--no-stabilize") });
  if (verbose) {
    for (const r of report.results)
      r.visits.forEach((v, i) =>
        console.log(`${r.name} ${i} ${v.ok ? "OK " : "BAD"} ${v.expected.join(" ")} | ${v.got.join(" ")} | ${v.tipErrorsMm.map((e) => e.toFixed(1)).join(" ")}`),
      );
  }
  console.log(JSON.stringify(report.summary, null, 2));
}
main();
