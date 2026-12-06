import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, summarize, withHolders, withListed, type AccuracyDataset, type HoldersLookup, type ListedLookup } from "./accuracy";
import { MODEL_V3, MODEL_V8, MODEL_V9, MODEL_V10 } from "./models";

const read = (file: string) => JSON.parse(readFileSync(`data/${file}`, "utf8")) as AccuracyDataset;
const differs = (a: { estimate: number }, b: { estimate: number }) => Math.abs(a.estimate - b.estimate) > 0.005;

/**
 * Model v9 shares its code with the current model (./model-v9). These figures are what v9 scored
 * on its own validation sample when that sample was opened (5 Dec 2026): if a change to the
 * current model moves them, v9 is no longer v9 and needs its own copy of the code.
 */
describe("model v9 on its validation sample (data/accuracy-val8.json)", () => {
  const ds = read("accuracy-val8.json");

  it("still gives the results it was validated with", () => {
    const obs = replay(ds.observations, MODEL_V9);
    const s = summarize(obs);
    expect(s.positions).toBe(257);
    expect(s.quoted).toBe(248);
    expect(s.model.medianAbs).toBeCloseTo(0.008872203, 8);
    expect(s.model.within10).toBeCloseTo(212 / 248, 10);
    expect(s.best.model.medianAbs).toBeCloseTo(0.00915663, 8);
    expect(s.quotedAtZero).toBe(4);
    expect(s.best.unsellable.n).toBe(5);
    expect(s.best.unsellable.modelUsd).toBeCloseTo(520.99, 1);
    expect(obs.reduce((t, o) => t + o.estimate, 0)).toBeCloseTo(156252.3, 1);
  });

  it("and model v8 and v3 theirs", () => {
    const v8 = summarize(replay(ds.observations, MODEL_V8));
    expect(v8.model.medianAbs).toBeCloseTo(0.010546519, 8);
    expect(v8.quotedAtZero).toBe(22);
    const v3 = summarize(replay(ds.observations, MODEL_V3));
    expect(v3.model.medianAbs).toBeGreaterThan(0.033);
    expect(v3.model.medianAbs).toBeLessThan(0.0335);
  });

  it("where the rule for pump.fun curves, designed without this sample, changes 20 positions", () => {
    const v9 = replay(ds.observations, MODEL_V9);
    const v10 = replay(ds.observations, MODEL_V10);
    expect(v9.filter((o, i) => differs(o, v10[i])).length).toBe(20);
    expect(summarize(v10).model.medianAbs).toBeCloseTo(0.007778747, 8);
  });
});

/**
 * Model v10 reads a pump.fun curve through its virtual reserves and sets spent curves aside. On
 * the seven samples it was designed on it changes about one position in seven, and is closer to
 * what selling paid in most of them.
 */
describe("model v10 on the samples it was designed on", () => {
  const listed = JSON.parse(readFileSync("data/study/listed-others-2026-12-05.json", "utf8")) as ListedLookup;
  const holders = JSON.parse(readFileSync("data/study/quiet-holders-2026-12-05.json", "utf8")) as HoldersLookup;
  const files = ["accuracy-dev2.json", "accuracy-val2.json", "accuracy-val3.json", "accuracy-val4.json", "accuracy-val5.json", "accuracy-val6.json", "accuracy-val7.json"];

  it("is closer than v9 where the two differ, and no worse in any sample", () => {
    let positions = 0;
    const errors9: number[] = [];
    const errors10: number[] = [];
    let unsold9 = 0;
    let unsold10 = 0;
    for (const f of files) {
      const samples = withHolders(withListed(read(f).observations, listed), holders);
      const v9 = replay(samples, MODEL_V9);
      const v10 = replay(samples, MODEL_V10);
      positions += samples.length;
      expect(summarize(v10).model.medianAbs!).toBeLessThan(summarize(v9).model.medianAbs!);
      expect(summarize(v10).model.within10!).toBeGreaterThanOrEqual(summarize(v9).model.within10!);
      v9.forEach((o, i) => {
        if (!differs(o, v10[i])) return;
        const outcome = o.bestSaleUsd ?? (o.status === "no_route" ? 0 : null);
        if (outcome === null) return;
        if (outcome === 0) {
          unsold9 += o.estimate;
          unsold10 += v10[i].estimate;
          return;
        }
        errors9.push(Math.abs(o.estimate - outcome) / outcome);
        errors10.push(Math.abs(v10[i].estimate - outcome) / outcome);
      });
    }
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    expect(positions).toBe(2358);
    expect(errors9.length).toBe(333);
    expect(median(errors9)).toBeCloseTo(0.0142, 3);
    expect(median(errors10)).toBeCloseTo(0.007, 3);
    expect(errors9.filter((e) => e <= 0.1).length).toBe(278);
    expect(errors10.filter((e) => e <= 0.1).length).toBe(290);
    expect(errors10.filter((e, i) => e < errors9[i]).length).toBe(237);
    expect(unsold10).toBeLessThanOrEqual(unsold9);
  });
});
