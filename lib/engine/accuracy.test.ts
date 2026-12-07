import { describe, expect, it } from "vitest";
import { bestSale, errorStats, quantile, replay, summarize, withListed, type Observation, type Sample } from "./accuracy";
import { MODEL_V1, MODEL_V2, MODEL_V3, MODEL_V4, MODEL_V5, MODEL_V6, MODEL_V7 } from "./models";
import type { PoolInput } from "./types";

const obs = (o: Partial<Observation> = {}): Observation => ({
  wallet: "W1",
  mint: "M1",
  rank: 1,
  paperValue: 100,
  estimate: 90,
  level: "pool",
  refDepthUsd: 1000,
  mainPoolDex: "pumpswap",
  concentrated: false,
  trades24h: 50,
  volume24hUsd: 5000,
  status: "ok",
  quoteUsd: 100,
  route: [],
  bestSaleUsd: 100,
  bestSaleFraction: 1,
  hasLadder: false,
  ...o,
});

const pool = (o: Partial<PoolInput> = {}): PoolInput => ({ address: "P1", dex: "pumpswap", name: "", reserveUsd: "2000", volume24hUsd: "500", transactions24h: 12, createdAt: null, ...o });

const sample = (o: Partial<Sample> = {}): Sample => ({
  wallet: "W1",
  mint: "M1",
  rank: 1,
  amountRaw: "1000000",
  priceUsd: "1",
  valueUsd: "1000",
  totalReserveUsd: "1000",
  pools: [pool()],
  inputsFetchedAt: "2026-12-05T00:00:00.000Z",
  status: "ok",
  quoteUsd: 500,
  jupiterImpactPct: -50,
  route: [],
  quoteFetchedAt: "2026-12-05T00:00:01.000Z",
  ...o,
});

describe("quantile", () => {
  it("interpolates between order statistics", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBeCloseTo(2.5, 9);
    expect(quantile([3, 1, 2], 0.5)).toBe(2);
    expect(quantile([0, 10], 0.9)).toBeCloseTo(9, 9);
    expect(quantile([7], 0.75)).toBe(7);
    expect(quantile([], 0.5)).toBeNull();
  });
});

describe("errorStats", () => {
  it("reports median absolute error, bias and the share within each band", () => {
    const s = errorStats([-0.3, -0.04, 0.02, 0.08, 0.5]);
    expect(s.n).toBe(5);
    expect(s.medianAbs).toBeCloseTo(0.08, 9);
    expect(s.medianSigned).toBeCloseTo(0.02, 9);
    expect(s.within5).toBeCloseTo(2 / 5, 9);
    expect(s.within10).toBeCloseTo(3 / 5, 9);
    expect(s.within20).toBeCloseTo(3 / 5, 9);
    expect(s.p90Abs).toBeCloseTo(0.42, 9);
  });
  it("is empty-safe", () => {
    const s = errorStats([]);
    expect(s.n).toBe(0);
    expect(s.medianAbs).toBeNull();
    expect(s.within10).toBe(0);
  });
});

describe("summarize", () => {
  const data = [
    obs({ wallet: "W1", mint: "A", paperValue: 100, estimate: 90, quoteUsd: 100 }), // model −10%, paper 0%
    obs({ wallet: "W1", mint: "B", paperValue: 1000, estimate: 520, quoteUsd: 500, refDepthUsd: 1000, trades24h: 0, volume24hUsd: 0 }), // model +4%, paper +100%
    obs({ wallet: "W2", mint: "C", paperValue: 50, estimate: 49, quoteUsd: 40, level: "estimated", concentrated: true, mainPoolDex: "orca", refDepthUsd: 100_000, trades24h: null, volume24hUsd: null }), // model +22.5%, paper +25%
    obs({ wallet: "W2", mint: "D", status: "no_route", quoteUsd: null, paperValue: 300, estimate: 250 }),
    obs({ wallet: "W3", mint: "E", status: "error", quoteUsd: null }),
  ];
  const s = summarize(data);

  it("counts every sampled position, including the ones that could not be quoted", () => {
    expect(s.positions).toBe(5);
    expect(s.quoted).toBe(3);
    expect(s.noRoute).toBe(1);
    expect(s.failed).toBe(1);
    expect(s.wallets).toBe(3);
    expect(s.tokens).toBe(5);
  });
  it("uses error = (value − quote) / quote for the model and for paper value", () => {
    expect(s.model.medianAbs).toBeCloseTo(0.1, 9);
    expect(s.paper.medianAbs).toBeCloseTo(0.25, 9);
    expect(s.model.medianSigned).toBeCloseTo(0.04, 9);
  });
  it("adds up what the model said about positions that could not be sold at all", () => {
    expect(s.unsellable).toEqual({ n: 1, paperUsd: 300, modelUsd: 250, modelAboveZero: 1 });
    expect(s.quotedAtZero).toBe(0);
    expect(s.valued.n).toBe(3);
  });
  it("groups by position size relative to depth (V / D)", () => {
    const by = Object.fromEntries(s.bySize.map((g) => [g.key, g]));
    expect(by.lt1.n).toBe(1); // C: 50 / 100,000
    expect(by["5to20"].n).toBe(1); // A: 100 / 1,000
    expect(by["20to100"].n).toBe(0);
    expect(by.gt100.n).toBe(1); // B: 1,000 / 1,000, exactly the pool depth
    expect(by.gt100.paper.medianAbs).toBeCloseTo(1, 9);
    expect(by.gt100.model.medianAbs).toBeCloseTo(0.04, 9);
  });
  it("groups by estimate level and pool type", () => {
    expect(s.byLevel.map((g) => g.n)).toEqual([2, 1, 0]);
    expect(s.byPoolType.map((g) => g.n)).toEqual([2, 1]);
  });
  it("groups by whether the pools traded in the last 24h", () => {
    expect(s.byActivity.map((g) => [g.key, g.n])).toEqual([
      ["traded", 1],
      ["dead", 1],
      ["unknown", 1],
    ]);
  });
  it("histogram bins hold every quoted position exactly once per series", () => {
    expect(s.histogram.reduce((n, b) => n + b.model, 0)).toBe(3);
    expect(s.histogram.reduce((n, b) => n + b.paper, 0)).toBe(3);
    const centre = s.histogram.find((b) => b.label === "within ±5%")!;
    expect(centre.model).toBe(1); // B
    expect(centre.paper).toBe(1); // A
    expect(s.histogram.find((b) => b.label === "over +50%")!.paper).toBe(1); // B
    // A sits exactly on −10%: lower bounds are inclusive, so it belongs to "−10 to −5%".
    expect(s.histogram.find((b) => b.label === "−20 to −10%")!.model).toBe(0);
    expect(s.histogram.find((b) => b.label === "−10 to −5%")!.model).toBe(1);
  });
});

describe("replay", () => {
  it("runs a model over the recorded inputs, so two versions see exactly the same position", () => {
    const quiet = pool({ address: "P2", reserveUsd: "1000000", volume24hUsd: "0", transactions24h: 0 });
    const [v1] = replay([sample({ pools: [pool(), quiet] })], MODEL_V1);
    const [v2] = replay([sample({ pools: [pool(), quiet] })], MODEL_V2);
    // v1 counts the quiet pool's reserve, v2 does not.
    expect(v1.estimate).toBeGreaterThan(990);
    expect(v2.estimate).toBeCloseTo(498.5, 6);
    // Grouping features do not depend on the model.
    expect(v1.refDepthUsd).toBe(v2.refDepthUsd);
    expect(v1.trades24h).toBe(12);
    expect(v2.paperValue).toBe(1000);
  });
  it("gives pool data only to the wallet's largest tokens, as the app does", () => {
    const s = sample({ rank: 30, totalReserveUsd: "1000" });
    expect(replay([s], MODEL_V1)[0].level).toBe("estimated"); // v1: 20 largest
    expect(replay([s], MODEL_V2)[0].level).toBe("pool"); // v2: 40 largest
    expect(replay([sample({ rank: 41 })], MODEL_V2)[0].level).toBe("estimated");
  });
  it("marks a token whose pools all went quiet as counted at $0", () => {
    const [o] = replay([sample({ pools: [pool({ volume24hUsd: "0", transactions24h: 0 })], status: "no_route", quoteUsd: null })], MODEL_V2);
    expect(o.level).toBe("none");
    expect(o.estimate).toBe(0);
    expect(o.trades24h).toBe(0);
    expect(summarize([o]).unsellable).toEqual({ n: 1, paperUsd: 1000, modelUsd: 0, modelAboveZero: 0 });
  });
  it("gives model v3 the per-side balances, and older models ignore them", () => {
    const sides = { baseBalance: "800", baseUsd: "800", quoteBalance: "20", quoteUsd: "1200", basePriceUsd: "1", quotePriceUsd: "60", feePct: null, lockedPct: null };
    const s = sample({ pools: [pool({ baseToken: "M1", quoteToken: "SOL", sides })] });
    expect(replay([s], MODEL_V3)[0].estimate).toBeCloseTo(((800 * 1000) / 1800) * 0.997, 6);
    expect(replay([s], MODEL_V2)[0].estimate).toBeCloseTo(498.5, 6);
  });
  it("turns the recorded trade history into days since the last trade, for quiet tokens", () => {
    const quiet = pool({ volume24hUsd: "0", transactions24h: 0 });
    const day = (iso: string) => Date.parse(iso) / 1000;
    const recent = sample({ pools: [quiet], history: { pool: "P1", candles: 60, days: [[day("2026-12-02T00:00:00Z"), 40]] } });
    const old = sample({ pools: [quiet], history: { pool: "P1", candles: 60, days: [[day("2026-11-01T00:00:00Z"), 40]] } });
    const never = sample({ pools: [quiet], history: { pool: "P1", candles: 0, days: [] } });
    expect(replay([recent], MODEL_V3)[0].estimate).toBeCloseTo(498.5, 6);
    expect(replay([old], MODEL_V3)[0].estimate).toBe(0);
    expect(replay([never], MODEL_V3)[0].estimate).toBe(0);
    // Without a recorded history (older datasets) v3 abstains exactly as v2 did.
    expect(replay([sample({ pools: [quiet] })], MODEL_V3)[0].estimate).toBe(0);
    expect(replay([recent], MODEL_V2)[0].estimate).toBe(0);
  });
  it("gives tokens after the 40 largest the multi-token row, as the app does", () => {
    const light = { priceUsd: "1", totalReserveUsd: "1000", volume24hUsd: "0", topPool: null };
    expect(replay([sample({ rank: 41, light })], MODEL_V3)[0].estimate).toBe(0);
    expect(replay([sample({ rank: 41, light: { ...light, volume24hUsd: "50" } })], MODEL_V3)[0].estimate).toBeCloseTo(498.5, 6);
    // Inside the 40 largest the pools decide, not the multi-token row.
    expect(replay([sample({ rank: 40, light })], MODEL_V3)[0].level).toBe("pool");
    // v2 never saw that row.
    expect(replay([sample({ rank: 41, light })], MODEL_V2)[0].estimate).toBeCloseTo(498.5, 6);
  });
  it("gives model v4 the fresh quote-token prices and the trade fits, and older models ignore them", () => {
    const sides = { baseBalance: "1000", baseUsd: "1000", quoteBalance: "20", quoteUsd: "1000", basePriceUsd: "1", quotePriceUsd: "60", feePct: null, lockedPct: null };
    const tradeFit = { depthUsd: 1000, fee: 0.01, pairs: 150, r2: 0.99, from: 1, to: 2 };
    const s = sample({ pools: [pool({ baseToken: "M1", quoteToken: "SOL", sides, tradeFit })], quotePrices: { SOL: "30" } });
    // SOL halved since the pool's figures were computed: position and depth are worth half; fee 1% from the trades.
    expect(replay([s], MODEL_V4)[0].estimate).toBeCloseTo(250 * 0.99, 6);
    expect(replay([s], MODEL_V3)[0].estimate).toBeCloseTo(498.5, 6);
    // Without the recorded extras (older datasets) v4 gives what v3 gave here.
    expect(replay([sample({ pools: [pool({ baseToken: "M1", quoteToken: "SOL", sides })] })], MODEL_V4)[0].estimate).toBeCloseTo(498.5, 6);
  });
  it("gives model v5 the market prices and model v4 the onchain prices it used", () => {
    const sides = { baseBalance: "1000", baseUsd: "1000", quoteBalance: "20", quoteUsd: "1000", basePriceUsd: "1", quotePriceUsd: "60", feePct: null, lockedPct: null };
    // The market says SOL is where the pool has it; the onchain token price lags at half.
    const s = sample({ pools: [pool({ baseToken: "M1", quoteToken: "SOL", sides })], quotePrices: { SOL: "60" }, quotePricesOnchain: { SOL: "30" } });
    expect(replay([s], MODEL_V5)[0].estimate).toBeCloseTo(498.5, 6);
    expect(replay([s], MODEL_V4)[0].estimate).toBeCloseTo(250 * 0.997, 6);
    // A sample given market prices afterwards has no onchain record: v4 reads the market prices then.
    expect(replay([sample({ pools: s.pools, quotePrices: { SOL: "30" } })], MODEL_V4)[0].estimate).toBeCloseTo(250 * 0.997, 6);
  });
  it("counts a quiet token for 30 days in model v5 and for 14 in models v3 and v4", () => {
    const quiet = pool({ volume24hUsd: "0", transactions24h: 0 });
    const day = (iso: string) => Date.parse(iso) / 1000;
    const at = (iso: string) => sample({ pools: [quiet], history: { pool: "P1", candles: 60, days: [[day(iso), 40]] } });
    const tenDays = at("2026-11-25T00:00:00Z");
    const threeWeeks = at("2026-11-14T00:00:00Z");
    const sixWeeks = at("2026-10-24T00:00:00Z");
    for (const m of [MODEL_V3, MODEL_V4, MODEL_V5]) expect(replay([tenDays], m)[0].estimate).toBeCloseTo(498.5, 6);
    expect(replay([threeWeeks], MODEL_V5)[0].estimate).toBeCloseTo(498.5, 6);
    expect(replay([threeWeeks], MODEL_V4)[0].estimate).toBe(0);
    expect(replay([threeWeeks], MODEL_V3)[0].estimate).toBe(0);
    for (const m of [MODEL_V3, MODEL_V4, MODEL_V5]) expect(replay([sixWeeks], m)[0].estimate).toBe(0);
  });
  it("limits a quiet token to a fixed amount in model v6, and not in v5", () => {
    // A pool reporting $2 billion that traded 3 cents this month, and a $1 billion position in it.
    const huge = pool({ reserveUsd: "2000000000", volume24hUsd: "0", transactions24h: 0 });
    const day = (iso: string) => Date.parse(iso) / 1000;
    const fake = sample({ valueUsd: "1000000000", pools: [huge], history: { pool: "P1", candles: 60, days: [[day("2026-11-20T00:00:00Z"), 0.03]] } });
    expect(replay([fake], MODEL_V5)[0].estimate).toBeCloseTo(500_000_000 * 0.997, 0);
    expect(replay([fake], MODEL_V6)[0].estimate).toBeCloseTo(5000 * 0.997, 6);
    // Volume does not lift the limit: wash-traded pools show plenty of it.
    const washed = sample({ valueUsd: "1000000000", pools: [huge], history: { pool: "P1", candles: 60, days: [[day("2026-11-20T00:00:00Z"), 8_000_000]] } });
    expect(replay([washed], MODEL_V6)[0].estimate).toBeCloseTo(5000 * 0.997, 6);
    // An ordinary quiet position is far below the limit: v6 gives what v5 gave.
    const small = sample({ pools: [pool({ volume24hUsd: "0", transactions24h: 0 })], history: { pool: "P1", candles: 60, days: [[day("2026-11-20T00:00:00Z"), 0.03]] } });
    expect(replay([small], MODEL_V6)[0].estimate).toBeCloseTo(498.5, 6);
    expect(replay([small], MODEL_V5)[0].estimate).toBeCloseTo(498.5, 6);
  });
  it("limits pools paired with unpriced tokens in model v7, and not in v6", () => {
    const SOL = "So11111111111111111111111111111111111111112";
    const sides = (tokenUsd: number, otherUsd: number) => ({ baseBalance: String(tokenUsd), baseUsd: String(tokenUsd), quoteBalance: "1", quoteUsd: String(otherUsd), basePriceUsd: "1", quotePriceUsd: "1", feePct: null, lockedPct: null });
    // $0.20 of SOL in one pool, $400 million of an unpriced token in another that trades.
    const pools = [
      pool({ address: "A", reserveUsd: "1000000", baseToken: "M1", quoteToken: SOL, sides: sides(1_000_000, 0.2) }),
      pool({ address: "B", reserveUsd: "800000000", baseToken: "M1", quoteToken: "FAKE", sides: sides(400_000_000, 400_000_000) }),
    ];
    const fake = sample({ valueUsd: "1000000000", pools, listedOthers: {} });
    expect(replay([fake], MODEL_V6)[0].estimate).toBeGreaterThan(200_000_000);
    expect(replay([fake], MODEL_V7)[0].estimate).toBeCloseTo((5000 + 0.2) * 0.997, 4);
    // The same pool against a token CoinGecko has a market price for counts in full.
    const real = sample({ valueUsd: "1000000000", pools, listedOthers: { FAKE: "1" } });
    expect(replay([real], MODEL_V7)[0].estimate).toBe(replay([real], MODEL_V6)[0].estimate);
    // A sample that did not record the lookup is valued as before, and so is a token outside the largest positions.
    expect(replay([sample({ valueUsd: "1000000000", pools })], MODEL_V7)[0].estimate).toBe(replay([fake], MODEL_V6)[0].estimate);
    expect(replay([sample({ valueUsd: "1000000000", pools, listedOthers: null })], MODEL_V7)[0].estimate).toBe(replay([fake], MODEL_V6)[0].estimate);
  });

  it("gives an earlier sample the market prices from a later lookup, only when every other token was asked about", () => {
    const pools = [pool({ address: "A", baseToken: "M1", quoteToken: "X" }), pool({ address: "B", baseToken: "Y", quoteToken: "M1" })];
    const call = (asked: string[], body: Record<string, { usd?: number }> | null, status = 200) => ({ fetchedAt: "2026-12-05T14:00:00.000Z", asked, status, body });
    const [given] = withListed([sample({ pools })], { calls: [call(["X", "Y"], { X: { usd: 2 } })] });
    expect(given.listedOthers).toEqual({ X: "2" });
    // Y was never asked about, or its call failed: not known to be unpriced, so the sample is left as it was.
    expect(withListed([sample({ pools })], { calls: [call(["X"], { X: { usd: 2 } })] })[0].listedOthers).toBeUndefined();
    expect(withListed([sample({ pools })], { calls: [call(["X"], { X: { usd: 2 } }), call(["Y"], null, 500)] })[0].listedOthers).toBeUndefined();
    // What the collector recorded is never overwritten.
    expect(withListed([sample({ pools, listedOthers: {} })], { calls: [call(["X", "Y"], { X: { usd: 2 } })] })[0].listedOthers).toEqual({});
  });

  it("reports the best single order when parts of the balance were quoted", () => {
    expect(bestSale({ status: "ok", quoteUsd: 353, ladder: [{ fraction: 0.5, status: "ok", quoteUsd: 900 }, { fraction: 0.1, status: "ok", quoteUsd: 44_209 }, { fraction: 0.03, status: "no_route", quoteUsd: null }] })).toEqual({ usd: 44_209, fraction: 0.1 });
    expect(bestSale({ status: "no_route", quoteUsd: null, ladder: [{ fraction: 0.5, status: "ok", quoteUsd: 60 }] })).toEqual({ usd: 60, fraction: 0.5 });
    expect(bestSale({ status: "ok", quoteUsd: 100, ladder: [{ fraction: 0.5, status: "ok", quoteUsd: 55 }] })).toEqual({ usd: 100, fraction: 1 });
    expect(bestSale({ status: "no_route", quoteUsd: null })).toBeNull();
    const [o] = replay([sample({ status: "no_route", quoteUsd: null, ladder: [{ fraction: 0.25, status: "ok", quoteUsd: 81 }] })], MODEL_V4);
    expect([o.bestSaleUsd, o.bestSaleFraction, o.hasLadder]).toEqual([81, 0.25, true]);
  });
  it("scores positions against the best single order as well as the full-balance quote", () => {
    const s = summarize([
      // Sold in full; no parts quoted.
      obs({ estimate: 110, quoteUsd: 100, bestSaleUsd: 100, bestSaleFraction: 1 }),
      // The full balance paid 10, a tenth of it 80: the estimate of 100 is 900% off one and 25% off the other.
      obs({ mint: "M2", estimate: 100, quoteUsd: 10, bestSaleUsd: 80, bestSaleFraction: 0.1, hasLadder: true }),
      // No route at full size, a quarter sold.
      obs({ mint: "M3", estimate: 60, status: "no_route", quoteUsd: null, bestSaleUsd: 50, bestSaleFraction: 0.25, hasLadder: true }),
      // No route at any size.
      obs({ mint: "M4", estimate: 7, paperValue: 300, status: "no_route", quoteUsd: null, bestSaleUsd: null, bestSaleFraction: null, hasLadder: true }),
    ]);
    expect(s.quoted).toBe(2);
    expect(s.best.sellable).toBe(3);
    expect(s.best.partsQuoted).toBe(3);
    expect(s.best.partBeatFull).toBe(1);
    expect([s.best.noRouteAtFullSize, s.best.soldInPart]).toEqual([2, 1]);
    expect(s.best.model.medianAbs).toBeCloseTo(0.2, 6);
    expect(s.best.partsModel.n).toBe(2);
    expect(s.best.partsModelVsFull.medianAbs).toBeCloseTo(9, 6);
    expect(s.best.unsellable).toEqual({ n: 1, paperUsd: 300, modelUsd: 7, modelAboveZero: 1 });
    // The full-balance view still calls both no-route positions unsellable.
    expect(s.unsellable.n).toBe(2);
  });

  it("excludes spent pump.fun curves from replay metadata (mainPoolDex, refDepthUsd, trades24h, volume24hUsd)", () => {
    const SOL = "So11111111111111111111111111111111111111112";
    const spentOwnCurve = pool({
      address: "CURVE",
      dex: "pump-fun",
      reserveUsd: "500000",
      volume24hUsd: "0",
      transactions24h: 0,
      baseToken: "M1",
      quoteToken: SOL,
    });
    const foreignCurve = pool({
      address: "FOREIGN",
      dex: "pump-fun",
      reserveUsd: "200000",
      volume24hUsd: "99999",
      transactions24h: 400,
      baseToken: "OTHER",
      quoteToken: "M1",
    });
    const migrated = pool({
      address: "SWAP",
      dex: "pumpswap",
      reserveUsd: "20000",
      volume24hUsd: "4500",
      transactions24h: 25,
      baseToken: "M1",
      quoteToken: SOL,
    });
    const [o] = replay([sample({ mint: "M1", pools: [spentOwnCurve, foreignCurve, migrated] })], MODEL_V4);
    expect(o.mainPoolDex).toBe("pumpswap");
    expect(o.concentrated).toBe(false);
    expect(o.refDepthUsd).toBe(10000);
    expect(o.trades24h).toBe(25);
    expect(o.volume24hUsd).toBe(4500);
  });
});
