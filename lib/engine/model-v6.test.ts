import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, summarize, withListed, type AccuracyDataset, type ListedLookup } from "./accuracy";
import { MODEL_V3, MODEL_V5, MODEL_V6, MODEL_V7 } from "./models";

const read = (file: string) => JSON.parse(readFileSync(`data/${file}`, "utf8")) as AccuracyDataset;

/**
 * Model v6 shares its code with the current model (./model-v6). These figures are what v6 scored
 * on its own validation sample when that sample was opened (5 Dec 2026): if a change to the
 * current model moves them, v6 is no longer v6 and needs its own copy of the code.
 */
describe("model v6 on its validation sample (data/accuracy-val5.json)", () => {
  const ds = read("accuracy-val5.json");

  it("still gives the results it was validated with", () => {
    const obs = replay(ds.observations, MODEL_V6);
    const s = summarize(obs);
    expect(s.positions).toBe(362);
    expect(s.quoted).toBe(336);
    expect(s.model.medianAbs).toBeCloseTo(0.009045639, 8);
    expect(s.model.within10).toBeCloseTo(279 / 336, 10);
    expect(s.best.model.medianAbs).toBeCloseTo(0.009156598, 8);
    expect(s.quotedAtZero).toBe(22);
    expect(s.best.unsellable.n).toBe(18);
    expect(s.best.unsellable.modelUsd).toBeCloseTo(497.23, 1);
    expect(obs.reduce((t, o) => t + o.estimate, 0)).toBeCloseTo(616721.14, 1);
  });

  it("where its limit on quiet tokens never bound, so v5 gave the same", () => {
    const v5 = replay(ds.observations, MODEL_V5);
    const v6 = replay(ds.observations, MODEL_V6);
    expect(v6.every((o, i) => o.estimate === v5[i].estimate)).toBe(true);
  });

  it("and model v3 its own", () => {
    const s = summarize(replay(ds.observations, MODEL_V3));
    expect(s.model.medianAbs).toBeCloseTo(0.022591133, 8);
    expect(s.best.model.medianAbs).toBeCloseTo(0.023519318, 8);
  });
});

/**
 * Model v7 adds one rule to v6: what a token's pools hold of tokens without a market price counts
 * up to a multiple of what they hold of priced tokens. The samples collected before it did not
 * record which other tokens have a market price, so that was looked up later the same day
 * (data/study/listed-others-2026-12-05.json). The rule was chosen so that it changes none of
 * those positions: two stricter rules moved a few dozen, more of them away from the sale.
 */
describe("model v7 on the samples collected before it", () => {
  const lookup = JSON.parse(readFileSync("data/study/listed-others-2026-12-05.json", "utf8")) as ListedLookup;
  const files = ["accuracy-dev.json", "accuracy-val1.json", "accuracy-dev2.json", "accuracy-val2.json", "accuracy-val3.json", "accuracy-val4.json", "accuracy-val5.json"];

  it("gives what v6 gave on all 2,168 positions, with the later lookup of market prices", () => {
    let positions = 0;
    let looked = 0;
    for (const file of files) {
      const given = withListed(read(file).observations, lookup);
      const v6 = replay(given, MODEL_V6);
      const v7 = replay(given, MODEL_V7);
      positions += given.length;
      looked += given.filter((s) => s.listedOthers !== undefined && s.listedOthers !== null).length;
      for (let i = 0; i < given.length; i++) expect(v7[i].estimate).toBeCloseTo(v6[i].estimate, 6);
    }
    expect(positions).toBe(2168);
    // Every position with pools got an answer for every one of its other tokens.
    expect(looked).toBeGreaterThan(2000);
  });

  it("is v6 where no lookup was recorded", () => {
    const ds = read("accuracy-val5.json");
    const v6 = replay(ds.observations, MODEL_V6);
    const v7 = replay(ds.observations, MODEL_V7);
    expect(v7.every((o, i) => o.estimate === v6[i].estimate)).toBe(true);
  });
});
