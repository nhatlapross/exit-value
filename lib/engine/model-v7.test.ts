import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, summarize, withListed, type AccuracyDataset, type ListedLookup } from "./accuracy";
import { MODEL_V3, MODEL_V5, MODEL_V6, MODEL_V7, MODEL_V8 } from "./models";

const read = (file: string) => JSON.parse(readFileSync(`data/${file}`, "utf8")) as AccuracyDataset;
const differs = (a: { estimate: number }, b: { estimate: number }) => Math.abs(a.estimate - b.estimate) > 0.005;

/**
 * Model v7 shares its code with the current model (./model-v7). These figures are what v7 scored
 * on its own validation sample when that sample was opened (5 Dec 2026): if a change to the
 * current model moves them, v7 is no longer v7 and needs its own copy of the code.
 */
describe("model v7 on its validation sample (data/accuracy-val6.json)", () => {
  const ds = read("accuracy-val6.json");

  it("still gives the results it was validated with", () => {
    const obs = replay(ds.observations, MODEL_V7);
    const s = summarize(obs);
    expect(s.positions).toBe(302);
    expect(s.quoted).toBe(286);
    expect(s.model.medianAbs).toBeCloseTo(0.009800968, 8);
    expect(s.model.within10).toBeCloseTo(243 / 286, 10);
    expect(s.best.model.medianAbs).toBeCloseTo(0.010265148, 8);
    expect(s.quotedAtZero).toBe(21);
    expect(s.best.unsellable.n).toBe(7);
    expect(s.best.unsellable.modelUsd).toBeCloseTo(36476.78, 1);
    expect(obs.reduce((t, o) => t + o.estimate, 0)).toBeCloseTo(1004672.76, 1);
  });

  it("where its new rule changed nothing, so v6 gave the same", () => {
    const v6 = replay(ds.observations, MODEL_V6);
    const v7 = replay(ds.observations, MODEL_V7);
    expect(ds.observations.every((o) => !!o.listedOthers)).toBe(true);
    expect(v7.every((o, i) => o.estimate === v6[i].estimate)).toBe(true);
  });

  it("and where the limit on quiet tokens cut a position that sold for eight times as much", () => {
    const v5 = replay(ds.observations, MODEL_V5);
    const v7 = replay(ds.observations, MODEL_V7);
    const cut = v7.filter((o, i) => differs(o, v5[i]));
    expect(cut).toHaveLength(1);
    expect(cut[0].mint).toBe("12KLamRC792UeJCWVTTAwYML4GwXXR9FBgt6Us1oHBW2");
    expect(cut[0].estimate).toBeCloseTo(4985, 0);
    expect(cut[0].quoteUsd).toBeGreaterThan(41_000);
    expect(v5.find((o) => o.mint === cut[0].mint)!.estimate).toBeCloseTo(38340, 0);
  });

  it("and model v3 its own", () => {
    const s = summarize(replay(ds.observations, MODEL_V3));
    expect(s.model.medianAbs).toBeGreaterThan(0.028);
    expect(s.model.medianAbs).toBeLessThan(0.03);
  });
});

/**
 * Model v8 limits a quiet token only on what its pools hold of tokens without a market price.
 * On the eight samples opened before it (the earlier ones with market prices looked up
 * afterwards) that changes the two positions the old limit had cut although their pools held
 * SOL, and leaves the three positions it was made for where they were.
 */
describe("model v8 on the samples collected before it", () => {
  const lookup = JSON.parse(readFileSync("data/study/listed-others-2026-12-05.json", "utf8")) as ListedLookup;
  const files = ["accuracy-dev.json", "accuracy-val1.json", "accuracy-dev2.json", "accuracy-val2.json", "accuracy-val3.json", "accuracy-val4.json", "accuracy-val5.json", "accuracy-val6.json"];

  it("differs from v7 on two of 2,470 positions, both of which sold", () => {
    let positions = 0;
    const changed: { mint: string; v7: number; v8: number; sold: number | null }[] = [];
    let unsoldV7 = 0;
    let unsoldV8 = 0;
    for (const file of files) {
      const given = withListed(read(file).observations, lookup);
      const v7 = replay(given, MODEL_V7);
      const v8 = replay(given, MODEL_V8);
      positions += given.length;
      v8.forEach((o, i) => {
        if (differs(o, v7[i])) changed.push({ mint: o.mint, v7: v7[i].estimate, v8: o.estimate, sold: o.bestSaleUsd });
      });
      unsoldV7 += summarize(v7).best.unsellable.modelUsd;
      unsoldV8 += summarize(v8).best.unsellable.modelUsd;
    }
    expect(positions).toBe(2470);
    expect(changed.map((c) => c.mint.slice(0, 6)).sort()).toEqual(["12KLam", "8riMEL"]);
    for (const c of changed) {
      expect(c.v7).toBeCloseTo(4985, 0);
      expect(c.v8).toBeGreaterThan(7000);
      expect(c.sold).toBeGreaterThan(5000);
    }
    // Nothing more goes to positions nothing could be sold of.
    expect(unsoldV8).toBeCloseTo(unsoldV7, 6);
  });
});
