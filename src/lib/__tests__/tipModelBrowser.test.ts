import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { RunModel } from "@/vision/tipModel";
import { logEntries } from "../stationLog";
import { keepTipModel } from "../tipModelBrowser";

const online = new Set<() => void>();
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("window", { addEventListener: (_: string, f: () => void) => online.add(f), removeEventListener: (_: string, f: () => void) => online.delete(f) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Fails as often as told, then gives a model that answers with its number. */
function loader(failures: number) {
  let n = 0;
  return vi.fn(async (at: (step: string) => void): Promise<RunModel> => {
    at("model");
    if (++n <= failures) throw new Error("no network");
    const id = n;
    return async (input) => {
      if (input.length === 0) throw new Error("out of memory");
      return new Float32Array([id]);
    };
  });
}

it("tries again until the model is there, and says why it was not", async () => {
  const told: (RunModel | null)[] = [];
  const load = loader(2);
  void keepTipModel((m) => told.push(m), load);
  await vi.advanceTimersByTimeAsync(1000);
  expect(told).toEqual([null]);
  await vi.advanceTimersByTimeAsync(10000);
  expect(load).toHaveBeenCalledTimes(3);
  expect(told).toEqual([null, null, expect.any(Function)]);
  const notes = logEntries().filter((e) => e.type === "ki").slice(-3).map((e) => e.data);
  expect(notes).toMatchObject([{ ok: false, step: "model", attempt: 1, error: "Error: no network" }, { ok: false, attempt: 2 }, { ok: true, attempt: 3 }]);
  // no more attempts once it works
  await vi.advanceTimersByTimeAsync(200000);
  expect(load).toHaveBeenCalledTimes(3);
});

it("does not wait any longer when the network is back", async () => {
  const load = loader(1);
  void keepTipModel(() => {}, load);
  await vi.advanceTimersByTimeAsync(10);
  expect(load).toHaveBeenCalledTimes(1);
  for (const f of online) f();
  await vi.advanceTimersByTimeAsync(10);
  expect(load).toHaveBeenCalledTimes(2);
  expect(online.size).toBe(0);
});

it("loads the model again when it stops working", async () => {
  let now: RunModel | null = null;
  void keepTipModel((m) => (now = m), loader(0));
  await vi.advanceTimersByTimeAsync(10);
  expect(await now!(new Float32Array(1), [1])).toEqual(new Float32Array([1]));
  await expect(now!(new Float32Array(0), [0])).rejects.toThrow("out of memory");
  expect(now).toBeNull();
  await vi.advanceTimersByTimeAsync(5000);
  expect(await now!(new Float32Array(1), [1])).toEqual(new Float32Array([2]));
});
