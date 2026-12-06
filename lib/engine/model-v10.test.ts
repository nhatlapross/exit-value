import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, summarize, type AccuracyDataset, type Observation } from "./accuracy";
import { MODEL_V3, MODEL_V9, MODEL_V10 } from "./models";

/**
 * Model v10 is the current model. These figures are what it scored on its validation sample, the
 * ninth, when that sample was opened (6 Dec 2026), and what the rule written down before the
 * collection asked for. A change to the model that moves them is a new version and needs a new
 * validation sample; when that sample replaces data/accuracy.json, this one becomes
 * data/accuracy-val9.json (a copy is kept in data/study/validation9-2026-12-06.json).
 */
describe("model v10 on its validation sample (data/accuracy.json, ninth round)", () => {
  const ds = JSON.parse(readFileSync("data/study/validation9-2026-12-06.json", "utf8")) as AccuracyDataset;
  const v10 = replay(ds.observations, MODEL_V10);
  const v9 = replay(ds.observations, MODEL_V9);
  const outcome = (o: Observation) => o.bestSaleUsd ?? (o.status === "no_route" ? 0 : null);

  it("gives the results it was validated with", () => {
    const s = summarize(v10);
    expect(s.positions).toBe(207);
    expect(s.quoted).toBe(190);
    expect(s.model.medianAbs).toBeCloseTo(0.010583584, 8);
    expect(s.model.within10).toBeCloseTo(157 / 190, 10);
    expect(s.best.model.medianAbs).toBeCloseTo(0.011907565, 8);
    expect(s.quotedAtZero).toBe(5);
    expect(s.best.unsellable.n).toBe(11);
    expect(s.best.unsellable.modelUsd).toBeCloseTo(292.65, 1);
    expect(v10.reduce((t, o) => t + o.estimate, 0)).toBeCloseTo(236362.7, 1);
  });

  it("and models v9 and v3 theirs", () => {
    const s9 = summarize(v9);
    expect(s9.model.medianAbs).toBeCloseTo(0.01200479, 8);
    expect(s9.model.within10).toBeCloseTo(157 / 190, 10);
    expect(s9.best.model.medianAbs).toBeCloseTo(0.01231226, 8);
    const s3 = summarize(replay(ds.observations, MODEL_V3));
    expect(s3.model.medianAbs).toBeCloseTo(0.026791285, 8);
  });

  it("meets the rule set before the sample was collected", () => {
    const changed = v10.map((o, i) => ({ now: o, was: v9[i], out: outcome(o) })).filter((r) => Math.abs(r.now.estimate - r.was.estimate) > 0.005 && r.out !== null);
    expect(changed.length).toBe(26);
    const sold = changed.filter((r) => r.out! > 0);
    const unsold = changed.filter((r) => r.out === 0);
    expect(sold.length).toBe(26);
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const errWas = sold.map((r) => Math.abs(r.was.estimate - r.out!) / r.out!);
    const errNow = sold.map((r) => Math.abs(r.now.estimate - r.out!) / r.out!);
    // (1) a lower median error where the two differ, (2) closer for more than half, (3) no more to what could not be sold.
    expect(median(errNow)).toBeLessThan(median(errWas));
    expect(median(errWas)).toBeCloseTo(0.0107, 3);
    expect(median(errNow)).toBeCloseTo(0.0056, 3);
    expect(errNow.filter((e, i) => e < errWas[i]).length).toBe(18);
    expect(unsold.reduce((t, r) => t + r.now.estimate, 0)).toBeLessThanOrEqual(unsold.reduce((t, r) => t + r.was.estimate, 0) * 1.1);
    // (4) no worse on the whole sample.
    const s10 = summarize(v10);
    const s9 = summarize(v9);
    expect(s10.model.medianAbs!).toBeLessThanOrEqual(s9.model.medianAbs!);
    expect(s10.best.model.medianAbs!).toBeLessThanOrEqual(s9.best.model.medianAbs!);
    expect(s10.model.within10).toBeGreaterThanOrEqual(s9.model.within10);
  });
});
