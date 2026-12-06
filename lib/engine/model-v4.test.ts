import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, summarize, type AccuracyDataset } from "./accuracy";
import { MODEL_V3, MODEL_V4 } from "./models";

/**
 * Model v4 shares its code with the current model (./model-v4). These figures are what v4 scored
 * on its own validation sample when that sample was opened (5 Dec 2026): if a change to the
 * current model moves them, v4 is no longer v4 and needs its own copy of the code.
 */
describe("model v4 on its validation sample (data/accuracy-val3.json)", () => {
  const ds = JSON.parse(readFileSync("data/accuracy-val3.json", "utf8")) as AccuracyDataset;

  it("still gives the results it was validated with", () => {
    const obs = replay(ds.observations, MODEL_V4);
    const s = summarize(obs);
    expect(s.positions).toBe(293);
    expect(s.quoted).toBe(275);
    expect(s.model.medianAbs).toBeCloseTo(0.025165408, 8);
    expect(s.model.within10).toBeCloseTo(233 / 275, 10);
    expect(s.quotedAtZero).toBe(20);
    expect(obs.reduce((t, o) => t + o.estimate, 0)).toBeCloseTo(29238805.155, 2);
  });

  it("and model v3 its own", () => {
    const s = summarize(replay(ds.observations, MODEL_V3));
    expect(s.model.medianAbs).toBeCloseTo(0.025000184, 8);
    expect(s.model.within10).toBeCloseTo(201 / 275, 10);
  });
});
