import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { replay, summarize, withHolders, withListed, type AccuracyDataset, type HoldersLookup, type ListedLookup } from "./accuracy";
import { isActivePool, parseNum, QUIET_DAYS_MAX, quietDaysFrom } from "./exit";
import { MODEL_V3, MODEL_V7, MODEL_V8, MODEL_V9 } from "./models";

const read = (file: string) => JSON.parse(readFileSync(`data/${file}`, "utf8")) as AccuracyDataset;
const differs = (a: { estimate: number }, b: { estimate: number }) => Math.abs(a.estimate - b.estimate) > 0.005;

/**
 * Model v8 shares its code with the current model (./model-v8). These figures are what v8 scored
 * on its own validation sample when that sample was opened (5 Dec 2026): if a change to the
 * current model moves them, v8 is no longer v8 and needs its own copy of the code.
 */
describe("model v8 on its validation sample (data/accuracy-val7.json)", () => {
  const ds = read("accuracy-val7.json");

  it("still gives the results it was validated with", () => {
    const obs = replay(ds.observations, MODEL_V8);
    const s = summarize(obs);
    expect(s.positions).toBe(344);
    expect(s.quoted).toBe(317);
    expect(s.model.medianAbs).toBeCloseTo(0.009603310, 8);
    expect(s.model.within10).toBeCloseTo(268 / 317, 10);
    expect(s.best.model.medianAbs).toBeCloseTo(0.010275486, 8);
    expect(s.quotedAtZero).toBe(19);
    expect(s.best.unsellable.n).toBe(15);
    expect(s.best.unsellable.modelUsd).toBeCloseTo(1964.92, 1);
    expect(obs.reduce((t, o) => t + o.estimate, 0)).toBeCloseTo(186952.50, 1);
  });

  it("where v7 gave the same on every position", () => {
    const v7 = replay(ds.observations, MODEL_V7);
    const v8 = replay(ds.observations, MODEL_V8);
    expect(v8.every((o, i) => o.estimate === v7[i].estimate)).toBe(true);
  });

  it("and the current model too, as long as the sample has no holders", () => {
    expect(ds.observations.every((o) => o.topHolders === undefined)).toBe(true);
    const v8 = replay(ds.observations, MODEL_V8);
    const now = replay(ds.observations, MODEL_V9);
    expect(now.every((o, i) => o.estimate === v8[i].estimate)).toBe(true);
  });

  it("and model v3 its own", () => {
    const s = summarize(replay(ds.observations, MODEL_V3));
    expect(s.model.medianAbs).toBeGreaterThan(0.03);
    expect(s.model.medianAbs).toBeLessThan(0.032);
  });
});

/**
 * Model v9 counts a token whose largest pool last traded more than a month ago when a holder
 * still holds what a pool reports. On the samples opened before it, with the holders looked up
 * afterwards (data/study/quiet-holders-2026-12-05.json), it changes those positions only.
 */
describe("model v9 on the samples collected before it", () => {
  const listed = JSON.parse(readFileSync("data/study/listed-others-2026-12-05.json", "utf8")) as ListedLookup;
  const holders = JSON.parse(readFileSync("data/study/quiet-holders-2026-12-05.json", "utf8")) as HoldersLookup;
  const files = ["accuracy-dev2.json", "accuracy-val2.json", "accuracy-val3.json", "accuracy-val4.json", "accuracy-val5.json", "accuracy-val6.json", "accuracy-val7a.json", "accuracy-val7.json"];

  it("values 124 of the 214 long-quiet positions, 104 of which sold, and nothing else moves", () => {
    let positions = 0;
    let elsewhere = 0;
    const long: { v9: number; outcome: number }[] = [];
    for (const file of files) {
      const given = withHolders(withListed(read(file).observations, listed), holders);
      const v8 = replay(given, MODEL_V8);
      const v9 = replay(given, MODEL_V9);
      positions += given.length;
      v9.forEach((o, i) => {
        const s = given[i];
        const valid = (s.pools ?? []).filter((p) => parseNum(p.reserveUsd)?.gt(0));
        const quiet = valid.length > 0 && !valid.some(isActivePool) && s.rank <= MODEL_V9.deepTokens && !!s.history;
        const days = quiet ? quietDaysFrom(s.history!.days.map((x) => x[0]), Date.parse(s.inputsFetchedAt)) : null;
        const isLong = days !== null && days > QUIET_DAYS_MAX && Number.isFinite(days);
        if (differs(o, v8[i]) && !isLong) elsewhere++;
        if (isLong) expect(v8[i].estimate).toBe(0);
        const outcome = o.bestSaleUsd ?? (o.status === "no_route" ? 0 : null);
        if (isLong && outcome !== null) long.push({ v9: o.estimate, outcome });
      });
    }
    expect(positions).toBe(2371);
    expect(elsewhere).toBe(0);
    const sold = long.filter((r) => r.outcome > 0);
    const unsold = long.filter((r) => r.outcome === 0);
    expect(long).toHaveLength(214);
    expect(sold).toHaveLength(134);
    expect(long.filter((r) => r.v9 > 0)).toHaveLength(124);
    const valuedSold = sold.filter((r) => r.v9 > 0);
    expect(valuedSold).toHaveLength(104);
    const errors = valuedSold.map((r) => Math.abs(r.v9 - r.outcome) / r.outcome).sort((a, b) => a - b);
    expect(errors[Math.floor(errors.length / 2)]).toBeLessThan(0.025);
    expect(errors.filter((e) => e <= 0.1).length).toBe(71);
    // What the positions nothing could be sold of are given in all.
    expect(unsold.reduce((t, r) => t + r.v9, 0)).toBeCloseTo(517, 0);
    // What the estimates miss in all: v8 missed every dollar the 134 sold for.
    expect(sold.reduce((t, r) => t + r.outcome, 0)).toBeCloseTo(37252, 0);
    expect(long.reduce((t, r) => t + Math.abs(r.v9 - r.outcome), 0)).toBeCloseTo(24544, 0);
  });
});
