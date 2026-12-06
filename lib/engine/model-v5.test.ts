import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, summarize, type AccuracyDataset } from "./accuracy";
import { MODEL_V3, MODEL_V5, MODEL_V6 } from "./models";

/**
 * Model v5 shares its code with the current model (./model-v5). These figures are what v5 scored
 * on its own validation sample when that sample was opened (5 Dec 2026): if a change to the
 * current model moves them, v5 is no longer v5 and needs its own copy of the code.
 */
describe("model v5 on its validation sample (data/accuracy-val4.json)", () => {
  const ds = JSON.parse(readFileSync("data/accuracy-val4.json", "utf8")) as AccuracyDataset;

  it("still gives the results it was validated with", () => {
    const obs = replay(ds.observations, MODEL_V5);
    const s = summarize(obs);
    expect(s.positions).toBe(337);
    expect(s.quoted).toBe(297);
    expect(s.model.medianAbs).toBeCloseTo(0.011335787, 8);
    expect(s.model.within10).toBeCloseTo(232 / 297, 10);
    expect(s.best.model.medianAbs).toBeCloseTo(0.012300521, 8);
    expect(s.quotedAtZero).toBe(28);
    // Including the $4.5 billion it gave to positions nothing could be sold of.
    expect(s.best.unsellable.modelUsd).toBeCloseTo(4504005731.71, 1);
    expect(obs.reduce((t, o) => t + o.estimate, 0)).toBeCloseTo(4511018713.15, 1);
  });

  it("and model v3 its own", () => {
    const s = summarize(replay(ds.observations, MODEL_V3));
    expect(s.model.medianAbs).toBeCloseTo(0.025981491, 8);
    expect(s.best.model.medianAbs).toBeCloseTo(0.02997523, 8);
  });

  it("model v6 differs from v5 there only on the three positions its limit was made for", () => {
    const v5 = replay(ds.observations, MODEL_V5);
    const v6 = replay(ds.observations, MODEL_V6);
    const changed = v6.filter((o, i) => Math.abs(o.estimate - v5[i].estimate) > 0.005);
    expect(changed).toHaveLength(3);
    for (const o of changed) {
      expect(o.status).toBe("no_route");
      expect(o.bestSaleUsd).toBeNull();
      expect(o.estimate).toBeCloseTo(5000 * 0.997, 6);
    }
  });
});
