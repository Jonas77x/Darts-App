/**
 * Runs the tracker over recorded or synthetic throw sequences and reports how
 * many visits would have been scored correctly without any correction.
 *
 *   npx tsx scripts/eval-sequences.ts /tmp/seqs [--verbose]
 *
 * A sequence folder contains sequence.json (see training/make_sequences.py)
 * and the still images it lists.
 */
import { evaluateFolder } from "../src/vision/eval/evaluate";

const dir = process.argv[2];
if (!dir) {
  console.error("Usage: tsx scripts/eval-sequences.ts DIR [--verbose]");
  process.exit(1);
}
const verbose = process.argv.includes("--verbose");
const report = evaluateFolder(dir, { verbose, calibrationNoisePx: 1.5 });
console.log(JSON.stringify(report.summary, null, 2));
