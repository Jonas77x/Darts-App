import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluateFolder } from "../eval/evaluate";

// Synthetic throw sequence rendered by training/make_sequences.py (seed 42):
// three visits, darts pulled at the end of each visit.
describe("tracker on a synthetic sequence", () => {
  it("scores the visits and finds the tips", async () => {
    const report = await evaluateFolder(path.join(import.meta.dirname, "fixtures"), { calibrationNoisePx: 1 });
    const s = report.summary;
    expect(s.visits).toBe(3);
    expect(s.visitsCorrectWithoutCorrection).toBeGreaterThanOrEqual(2);
    expect(s.dartAccuracyPercent).toBeGreaterThanOrEqual(85);
    expect(s.tipErrorMedianMm!).toBeLessThan(2);
  });
});
