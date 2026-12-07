import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyLiveQuote, CL_NEAR_PRICE, CL_USABLE, countsTowardDepth, cpmmExit, DEFAULT_FEE, depthExit, evaluateToken, FIT_MAX_CONCENTRATION, heldPools, HELD_BALANCE_TOLERANCE, isActivePool, longQuietPools, medianAbs, poolDepth, poolTerms, QUIET_DAYS_MAX, QUIET_UNTESTED_MAX_USD, UNLISTED_SIDE_MAX_RATIO, UNLISTED_SIDE_MAX_USD, quietDaysFrom, quoteError, tradeLookupPools, walletTotals, exitPools, isSpentCurve, PUMP_CURVE_DEX, PUMP_CURVE_FEE, PUMP_MIGRATION_DEX } from "./exit";
import { evaluateTokenV3 } from "./model-v3";
import { evaluateTokenV6 } from "./model-v6";
import { evaluateTokenV7 } from "./model-v7";
import { evaluateTokenV8 } from "./model-v8";
import { evaluateTokenV9 } from "./model-v9";
import type { TradeFit } from "./trades";
import { evaluateTokenV1 } from "./model-v1";
import { evaluateTokenV2 } from "./model-v2";
import { buildPlan, gradualBounds, trancheShare } from "./plan";
import { computeRisk } from "./risk";
import type { HolderInput, PoolInput, TokenInput } from "./types";

const MINT = "Tok1111111111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";

const tok = (over: Partial<TokenInput> = {}): TokenInput => ({
  address: MINT,
  symbol: "TOK",
  name: "Token",
  balance: "1000",
  priceUsd: "1",
  valueUsd: "1000",
  totalReserveUsd: "2000",
  ...over,
});

const pool = (over: Partial<PoolInput> = {}): PoolInput => ({
  address: "Pool111111111111111111111111111111111111111",
  dex: "raydium",
  name: "TOK / SOL",
  reserveUsd: "2000",
  volume24hUsd: "1000",
  transactions24h: 10,
  createdAt: "2026-01-01T00:00:00Z",
  ...over,
});

describe("required cases from the plan", () => {
  it("V=1000, D=1000", () => {
    const r = cpmmExit(1000, 1000);
    expect(r.grossOut).toBeCloseTo(500, 6);
    expect(r.exitValue).toBeCloseTo(498.5, 6);
    expect(r.priceImpact).toBeCloseTo(0.5, 6);
  });

  it("V=100, D=10000", () => {
    const r = cpmmExit(100, 10000);
    expect(r.grossOut).toBeCloseTo(99.0099, 4);
    expect(r.exitValue).toBeCloseTo(98.7129, 4);
  });

  it("V=1000, D=1000, tranche=100", () => {
    const b = gradualBounds(1000, 1000, 100);
    expect(b.upperBound).toBeCloseTo(906.36, 2);
    expect(b.lowerBound).toBeCloseTo(498.5, 6);
  });
});

describe("cpmmExit", () => {
  it("haircut = 1 - exit/V", () => {
    const r = cpmmExit(1000, 1000);
    expect(r.haircut).toBeCloseTo(1 - 498.5 / 1000, 9);
  });
  it("zero value gives zero", () => {
    expect(cpmmExit(0, 1000).exitValue).toBe(0);
  });
  it("zero depth gives zero exit and full impact", () => {
    const r = cpmmExit(100, 0);
    expect(r.exitValue).toBe(0);
    expect(r.priceImpact).toBe(1);
  });
});

describe("evaluateToken edge cases", () => {
  it("no price: excluded from paper, exit 0, No price flag", () => {
    const t = evaluateToken(tok({ priceUsd: null, valueUsd: null }));
    expect(t.paperValue).toBe(0);
    expect(t.exitValue).toBe(0);
    expect(t.level).toBe("none");
    expect(t.flags.map((f) => f.code)).toContain("no_market");
  });

  it("no liquidity (null reserve): exit 0 and No liquidity flag", () => {
    const t = evaluateToken(tok({ totalReserveUsd: null }));
    expect(t.paperValue).toBe(1000);
    expect(t.exitValue).toBe(0);
    expect(t.flags.map((f) => f.code)).toContain("no_liquidity");
  });

  it("no liquidity (zero reserve)", () => {
    const t = evaluateToken(tok({ totalReserveUsd: "0" }));
    expect(t.exitValue).toBe(0);
    expect(t.flags.map((f) => f.code)).toContain("no_liquidity");
  });

  it("base assets: exit = paper, no model", () => {
    for (const mint of ["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]) {
      const t = evaluateToken(tok({ address: mint, valueUsd: "5000", totalReserveUsd: "10" }));
      expect(t.level).toBe("base");
      expect(t.exitValue).toBe(5000);
      expect(t.haircut).toBe(0);
    }
  });

  it("base assets: valued at the market price when it is given, paper and exit together", () => {
    const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    // The wallet says $55 for SOL, the market $56.1: 2% more.
    const t = evaluateToken(tok({ address: SOL, balance: "100", priceUsd: "55", valueUsd: "5500", quotePrices: { [SOL]: "56.1", [usdc]: "1" } }));
    expect(t.level).toBe("base");
    expect(t.paperValue).toBeCloseTo(5610, 6);
    expect(t.exitValue).toBeCloseTo(5610, 6);
    expect(t.haircut).toBe(0);
    expect(t.priceUsd).toBeCloseTo(56.1, 9);
    expect(t.walletPriceUsd).toBeCloseTo(55, 9);
    // Native SOL (the balances endpoint's address for it) reads the wrapped SOL price.
    const native = evaluateToken(tok({ address: "11111111111111111111111111111111", balance: "100", priceUsd: "55", valueUsd: "5500", quotePrices: { [SOL]: "56.1" } }));
    expect(native.paperValue).toBeCloseTo(5610, 6);
    // No market price for this asset, or one far from the wallet's price: the wallet's figures stay.
    const none = evaluateToken(tok({ address: usdc, priceUsd: "1", valueUsd: "1000", quotePrices: { [SOL]: "56.1" } }));
    expect(none.paperValue).toBe(1000);
    expect(none.walletPriceUsd).toBeUndefined();
    const far = evaluateToken(tok({ address: SOL, balance: "100", priceUsd: "55", valueUsd: "5500", quotePrices: { [SOL]: "70" } }));
    expect(far.paperValue).toBe(5500);
    expect(far.exitValue).toBe(5500);
  });

  it("level 1: total_reserve_in_usd is the token's own side of its pools, so D = total_reserve_in_usd", () => {
    const t = evaluateToken(tok({ totalReserveUsd: "1000" }));
    expect(t.level).toBe("estimated");
    expect(t.depthUsd).toBe(1000);
    expect(t.exitValue).toBeCloseTo(498.5, 6);
  });

  it("level 2 uses half the summed reserves of pools that traded", () => {
    const t = evaluateToken(tok({ pools: [pool({ reserveUsd: "1000" }), pool({ reserveUsd: "1000", address: "P2" })] }));
    expect(t.level).toBe("pool");
    expect(t.reserveUsd).toBe(2000);
    expect(t.depthUsd).toBe(1000);
    expect(t.exitValue).toBeCloseTo(498.5, 6);
    expect(t.volume24hUsd).toBe(2000);
  });

  it("level 2 falls back to level 1 when pools have no reserves", () => {
    const t = evaluateToken(tok({ pools: [pool({ reserveUsd: null })] }));
    expect(t.level).toBe("estimated");
  });

  it("a pool with no trades in 24h does not count toward depth", () => {
    const quiet = pool({ reserveUsd: "1000000", volume24hUsd: "0", transactions24h: 0, address: "P2" });
    expect(isActivePool(quiet)).toBe(false);
    const t = evaluateToken(tok({ pools: [pool({ reserveUsd: "2000" }), quiet] }));
    expect(t.level).toBe("pool");
    expect(t.depthUsd).toBe(1000);
    expect(t.reserveUsd).toBe(2000);
    expect(t.ignoredReserveUsd).toBe(1_000_000);
    expect(t.exitValue).toBeCloseTo(498.5, 6);
    expect(t.flags.map((f) => f.code)).not.toContain("no_trades");
  });

  it("when no pool traded in 24h the token counts as $0 and is flagged, even with a large reported reserve", () => {
    const t = evaluateToken(tok({ totalReserveUsd: "3000000000", pools: [pool({ reserveUsd: "3000000000", volume24hUsd: "0", transactions24h: 0 })] }));
    expect(t.level).toBe("none");
    expect(t.exitValue).toBe(0);
    expect(t.estimatedExitValue).toBe(0);
    expect(t.haircut).toBe(1);
    expect(t.depthUsd).toBeNull();
    expect(t.flags.map((f) => f.code)).toEqual(["no_trades"]);
    // Model v1 trusted that reserve.
    expect(evaluateTokenV1(tok({ pools: [pool({ reserveUsd: "3000000000", volume24hUsd: "0", transactions24h: 0 })] })).exitValue).toBeGreaterThan(990);
  });

  it("a live quote still replaces the $0 of a token with no trades", () => {
    const t = applyLiveQuote(evaluateToken(tok({ pools: [pool({ volume24hUsd: "0", transactions24h: 0 })] })), 420);
    expect(t.level).toBe("live");
    expect(t.exitValue).toBe(420);
    expect(t.estimatedExitValue).toBe(0);
  });

  it("concentrated-liquidity pools: more depth near the price, and a cap on what one sale takes out", () => {
    const d = poolDepth([pool({ dex: "orca", reserveUsd: "10000" }), pool({ dex: "raydium", reserveUsd: "2000", address: "P2" })], MINT, "1")!;
    expect(d.depth.toNumber()).toBeCloseTo(5000 * CL_NEAR_PRICE + 1000, 9);
    expect(d.cap.toNumber()).toBeCloseTo(5000 * CL_USABLE + 1000, 9);
    // Small sale: deeper than a constant-product pool of the same size.
    const small = evaluateToken(tok({ valueUsd: "100", pools: [pool({ dex: "orca", reserveUsd: "10000" })] }));
    expect(small.exitValue).toBeGreaterThan(cpmmExit(100, 5000).exitValue);
    // Huge sale: cannot take out more than the usable share.
    const huge = evaluateToken(tok({ valueUsd: "1000000", pools: [pool({ dex: "orca", reserveUsd: "10000" })] }));
    expect(huge.exitValue).toBeCloseTo(5000 * CL_USABLE * 0.997, 6);
    expect(huge.depthCapUsd).toBeCloseTo(5000 * CL_USABLE, 9);
  });

  it("depthExit equals cpmmExit when the cap is the depth", () => {
    expect(depthExit(1000, 1000, 1000)).toEqual(cpmmExit(1000, 1000));
    const capped = depthExit(1000, 1000, 200);
    expect(capped.grossOut).toBe(200);
    expect(capped.priceImpact).toBeCloseTo(0.8, 9);
  });

  it("concentrated main pool is Low confidence", () => {
    const t = evaluateToken(tok({ pools: [pool({ dex: "orca", reserveUsd: "5000" }), pool({ dex: "raydium", reserveUsd: "100", address: "P2" })] }));
    expect(t.lowConfidence).toBe(true);
    expect(t.flags.map((f) => f.code)).toContain("low_confidence");
  });

  it("falls back from null balance is caller's job, but accepts a string balance", () => {
    expect(evaluateToken(tok({ balance: "0.000001" })).balance).toBe("0.000001");
  });
});

/** A pool whose balances CoinGecko returned: `tokenUsd` of the token at `price`, `otherUsd` on the other side. */
const sided = (tokenUsd: number, otherUsd: number, price = "1", over: Partial<PoolInput> = {}): PoolInput =>
  pool({
    reserveUsd: String(tokenUsd + otherUsd),
    baseToken: MINT,
    quoteToken: SOL,
    sides: { baseBalance: String(tokenUsd / Number(price)), baseUsd: String(tokenUsd), quoteBalance: "1", quoteUsd: String(otherUsd), basePriceUsd: price, quotePriceUsd: "60", feePct: null, lockedPct: null },
    ...over,
  });

describe("model v3: depth from what the pools hold", () => {
  it("depth is the token's side of the pool, not half the reported reserve", () => {
    // The pool reports $2,600 in reserves, but holds $1,000 of the token: depth is 1,000, not 1,300.
    const t = evaluateToken(tok({ pools: [sided(1000, 1600)] }));
    expect(t.depthUsd).toBe(1000);
    expect(t.depthCapUsd).toBe(1000);
    expect(t.reserveSource).toBe("pool_balances");
    expect(t.exitValue).toBeCloseTo(498.5, 6);
    expect(evaluateTokenV2(tok({ pools: [sided(1000, 1600)] })).depthUsd).toBe(1300);
  });

  it("values the position at the pools' own price, which can differ from the wallet's price", () => {
    // Wallet price $1, pool price $0.90: the 1,000 tokens are worth $900 where they are sold.
    const t = evaluateToken(tok({ pools: [sided(9000, 9000, "0.9")] }));
    expect(t.poolValueUsd).toBeCloseTo(900, 9);
    expect(t.exitValue).toBeCloseTo(((9000 * 900) / 9900) * 0.997, 6);
    // The haircut is still measured against paper value.
    expect(t.haircut).toBeCloseTo(1 - t.exitValue / 1000, 9);
    // A pool price above the wallet's can put the estimate above paper value.
    const up = evaluateToken(tok({ pools: [sided(1_000_000, 1_000_000, "1.05")] }));
    expect(up.exitValue).toBeGreaterThan(1000);
    expect(up.haircut).toBeLessThan(0);
  });

  it("takes the price from the counted pool that traded the most, not from a thin outlier", () => {
    // A one-sided pool sits 7× above the market after $2 of trades; the market is the busy pool.
    const busy = sided(6000, 5500, "0.98", { volume24hUsd: "9800" });
    const outlier = sided(1200, 150, "7", { address: "P2", volume24hUsd: "2", dex: "meteora" });
    const d = poolDepth([outlier, busy], MINT, "1")!;
    expect(d.priceRatio.toNumber()).toBeCloseTo(0.98, 9);
    // With no price on that pool (balances unknown), the wallet's price stands.
    expect(poolDepth([outlier, pool({ volume24hUsd: "9800" })], MINT, "1")!.priceRatio.toNumber()).toBe(1);
  });

  it("a pool holding little on the other side pays out at most that other side", () => {
    // A bonding curve early in its life: $1,800 of tokens at the curve's price, $90 of SOL in it.
    const curve = poolTerms(sided(1800, 90), MINT)!;
    expect(curve.depth.toNumber()).toBe(1800);
    expect(curve.cap.toNumber()).toBe(90);
    const t = evaluateToken(tok({ valueUsd: "5000", balance: "5000", pools: [sided(1800, 90)] }));
    expect(t.exitValue).toBeCloseTo(90 * 0.997, 6);
    // Roughly balanced pools keep cap = depth, even when the other side reads a little lower.
    expect(poolTerms(sided(1000, 800), MINT)!.cap.toNumber()).toBe(1000);
    expect(poolTerms(sided(1000, 499), MINT)!.cap.toNumber()).toBe(499);
  });

  it("reads the right side when the token is the pool's quote token", () => {
    const p = pool({
      reserveUsd: "3000",
      baseToken: SOL,
      quoteToken: MINT,
      sides: { baseBalance: "30", baseUsd: "1800", quoteBalance: "1200", quoteUsd: "1200", basePriceUsd: "60", quotePriceUsd: "1", feePct: null, lockedPct: null },
    });
    const t = poolTerms(p, MINT)!;
    expect(t.depth.toNumber()).toBe(1200);
    expect(t.price!.toNumber()).toBe(1);
    expect(t.otherSideUsd!.toNumber()).toBe(1800);
  });

  it("falls back to half the reported reserve when balances are unknown", () => {
    expect(poolTerms(pool({ reserveUsd: "2000" }), MINT)).toMatchObject({ basis: "reserve" });
    expect(poolTerms(pool({ reserveUsd: "2000", sides: null }), MINT)!.depth.toNumber()).toBe(1000);
    const t = evaluateToken(tok({ pools: [pool({ reserveUsd: "2000" })] }));
    expect(t.reserveSource).toBe("token_pools.reserve_in_usd");
    expect(t.poolValueUsd).toBe(1000);
    // With no balances and trading pools, v3 gives exactly what v2 gave.
    expect(t.exitValue).toBeCloseTo(evaluateTokenV2(tok({ pools: [pool({ reserveUsd: "2000" })] })).exitValue, 9);
  });

  it("a pool that reports balances but holds none of the token adds no depth", () => {
    const empty = sided(0, 0, "1", { reserveUsd: "1500000000" });
    expect(poolTerms(empty, MINT)!.depth.toNumber()).toBe(0);
    const t = evaluateToken(tok({ pools: [empty] }));
    expect(t.exitValue).toBe(0);
    expect(t.flags.map((f) => f.code)).toContain("no_liquidity");
  });

  it("a concentrated pool without a trade fit keeps the fixed depth rule, pays out at most its other side, and still contributes its price", () => {
    const t = poolTerms(sided(700, 9300, "1.02", { dex: "orca" }), MINT)!;
    expect(t.basis).toBe("concentrated");
    expect(t.depth.toNumber()).toBeCloseTo(5000 * CL_NEAR_PRICE, 9);
    expect(t.cap.toNumber()).toBe(9300);
    expect(t.price!.toNumber()).toBe(1.02);
    // Balances unknown: the cap falls back to a fixed share of half the reserve, as in v2 and v3.
    const bare = poolTerms(pool({ dex: "orca", reserveUsd: "10000" }), MINT)!;
    expect(bare.cap.toNumber()).toBeCloseTo(5000 * CL_USABLE, 9);
    expect(bare.depth.toNumber()).toBeCloseTo(5000 * CL_NEAR_PRICE, 9);
  });
});

describe("model v4: depth and fee measured from the pool's trades", () => {
  const fit = (over: Partial<TradeFit> = {}): TradeFit => ({ depthUsd: 40_000, fee: 0.01, pairs: 180, r2: 0.97, from: 1, to: 2, ...over });

  it("a concentrated pool's depth is what its trades show, not a share of its reserve", () => {
    const p = sided(700, 9300, "1", { dex: "orca", tradeFit: fit() });
    const terms = poolTerms(p, MINT)!;
    expect(terms.basis).toBe("trades");
    expect(terms.depth.toNumber()).toBe(40_000);
    expect(terms.cap.toNumber()).toBe(9300);
    const t = evaluateToken(tok({ pools: [p] }));
    expect(t.depthUsd).toBe(40_000);
    expect(t.depthFromTrades).toBe(1);
    expect(t.fee).toBeCloseTo(0.01, 12);
    expect(t.feeMeasured).toBe(true);
    expect(t.exitValue).toBeCloseTo(((40_000 * 1000) / 41_000) * 0.99, 6);
    // The frozen v3 never looks at the fit.
    expect(evaluateTokenV3(tok({ pools: [p] })).exitValue).toBeCloseTo(((8000 * 1000) / 9000) * 0.997, 6);
  });

  it("a sale larger than the pool's other side is capped there, however deep the pool is near its price", () => {
    const t = evaluateToken(tok({ valueUsd: "50000", balance: "50000", pools: [sided(90_000, 2000, "1", { dex: "raydium-clmm", tradeFit: fit({ depthUsd: 500_000, fee: 0.0025 }) })] }));
    expect(t.depthCapUsd).toBe(2000);
    expect(t.exitValue).toBeCloseTo(2000 * 0.9975, 6);
  });

  it("does not believe a fitted depth beyond 100 times half the reserve", () => {
    const terms = poolTerms(sided(5000, 5000, "1", { dex: "meteora", tradeFit: fit({ depthUsd: 7e8 }) }), MINT)!;
    expect(terms.depth.toNumber()).toBe(5000 * FIT_MAX_CONCENTRATION);
  });

  it("ignores a fit with too few trades or one that explains little", () => {
    for (const bad of [fit({ pairs: 12 }), fit({ r2: 0.3 }), null]) {
      const t = evaluateToken(tok({ pools: [sided(700, 9300, "1", { dex: "orca", tradeFit: bad })] }));
      expect(t.depthUsd).toBeCloseTo(5000 * CL_NEAR_PRICE, 9);
      expect(t.feeMeasured).toBe(false);
      expect(t.fee).toBe(0.003);
      expect(t.depthFromTrades).toBe(0);
    }
  });

  it("a constant-product pool keeps the depth from its balances and takes only the fee from its trades", () => {
    const t = evaluateToken(tok({ pools: [sided(1000, 1000, "1", { tradeFit: fit({ depthUsd: 1040, fee: 0.0064 }) })] }));
    expect(t.depthUsd).toBe(1000);
    expect(t.depthFromTrades).toBe(0);
    expect(t.fee).toBeCloseTo(0.0064, 12);
    expect(t.exitValue).toBeCloseTo(500 * (1 - 0.0064), 6);
  });

  it("weights the fee by depth across the pools that have one, and clips a noisy fee", () => {
    const pools = [sided(3000, 3000, "1", { tradeFit: fit({ fee: 0.01 }) }), sided(1000, 1000, "1", { address: "P2", tradeFit: fit({ fee: -0.002 }) }), sided(500, 500, "1", { address: "P3" })];
    const pd = poolDepth(pools, MINT, 1)!;
    expect(pd.fee!.toNumber()).toBeCloseTo((3000 * 0.01 + 1000 * 0) / 4000, 12);
    expect(pd.fromTrades).toBe(0);
  });

  it("looks up the largest traded pool, and the second largest only when it is concentrated", () => {
    const a = sided(5000, 5000, "1", { address: "A" });
    const b = sided(3000, 3000, "1", { address: "B", dex: "orca" });
    const c = sided(2000, 2000, "1", { address: "C", dex: "orca" });
    const dead = sided(9e6, 9e6, "1", { address: "D", volume24hUsd: "0", transactions24h: 0 });
    expect(tradeLookupPools([c, dead, a, b]).map((p) => p.address)).toEqual(["A", "B"]);
    expect(tradeLookupPools([b, a.address === "A" ? { ...a, reserveUsd: "100" } : a]).map((p) => p.address)).toEqual(["B"]);
    expect(tradeLookupPools([sided(5000, 5000, "1", { address: "E" }), a]).map((p) => p.address)).toEqual(["E"]);
    // A quiet token has no recent trades to fit.
    expect(tradeLookupPools([dead])).toEqual([]);
    const quiet = evaluateToken(tok({ pools: [{ ...dead, tradeFit: fit() }], quietDays: 2 }));
    expect(quiet.feeMeasured).toBe(false);
  });
});

describe("model v4 and v5: pool figures brought up to date with the quote token's price", () => {
  // The pools below were computed by CoinGecko with SOL at $60.
  it("scales depth, cap and price by fresh price / the price the pool's figures used", () => {
    const p = sided(1000, 1600, "1.2");
    const t = poolTerms(p, MINT, { [SOL]: "30" })!;
    expect(t.reprice.toNumber()).toBe(0.5);
    expect(t.depth.toNumber()).toBe(500);
    expect(t.otherSideUsd!.toNumber()).toBe(800);
    expect(t.price!.toNumber()).toBeCloseTo(0.6, 12);
    // No fresh price for the other token: nothing changes.
    expect(poolTerms(p, MINT, {})!.depth.toNumber()).toBe(1000);
    expect(poolTerms(p, MINT, { [SOL]: null })!.reprice.toNumber()).toBe(1);
    expect(poolTerms(p, MINT)!.reprice.toNumber()).toBe(1);
  });

  it("a pool that traded recently is hardly moved", () => {
    const t = evaluateToken(tok({ pools: [sided(1000, 1000)], quotePrices: { [SOL]: "60.3" } }));
    expect(t.poolValueUsd).toBeCloseTo(1005, 9);
    expect(t.depthUsd).toBeCloseTo(1005, 9);
  });

  it("a quiet token keeps the wallet's price, corrected for what SOL did since its last trade", () => {
    const quietPool = sided(1000, 1000, "1", { volume24hUsd: "0", transactions24h: 0 });
    // SOL fell from $60 to $45 since the pool last traded: the token is worth 25% less in USD.
    const t = evaluateToken(tok({ pools: [quietPool], quietDays: 5, quotePrices: { [SOL]: "45" } }));
    expect(t.poolValueUsd).toBeCloseTo(750, 9);
    expect(t.depthUsd).toBeCloseTo(750, 9);
    expect(t.exitValue).toBeCloseTo(375 * 0.997, 6);
    // v3 valued the same position at the stale price.
    expect(evaluateTokenV3(tok({ pools: [quietPool], quietDays: 5 })).exitValue).toBeCloseTo(498.5, 6);
    // The quiet pool's own price is still not used (it can sit far from the market).
    const odd = { ...quietPool, sides: { ...quietPool.sides!, basePriceUsd: "6.5" } };
    expect(evaluateToken(tok({ pools: [odd], quietDays: 5, quotePrices: { [SOL]: "45" } })).poolValueUsd).toBeCloseTo(750, 9);
  });
});

describe("model v3: tokens whose pools all went quiet", () => {
  const quietPool = (over: Partial<PoolInput> = {}) => sided(1000, 1000, "1", { volume24hUsd: "0", transactions24h: 0, ...over });

  it("still counts the pools when the largest traded within the last month, and says so", () => {
    const t = evaluateToken(tok({ pools: [quietPool()], quietDays: 3.2 }));
    expect(t.level).toBe("pool");
    expect(t.exitValue).toBeCloseTo(498.5, 6);
    expect(t.lowConfidence).toBe(true);
    expect(t.quietDays).toBe(3.2);
    // A quiet pool's price is as old as its last trade, so the wallet's price is kept.
    expect(evaluateToken(tok({ pools: [quietPool({ sides: { ...quietPool().sides!, basePriceUsd: "6.5" } })], quietDays: 3.2 })).poolValueUsd).toBe(1000);
    const f = t.flags.find((x) => x.code === "no_trades")!;
    expect(f.severity).toBe("warn");
    expect(f.detail).toContain("about 3 days ago");
  });

  it("believes a quiet token's untested balances only up to a fixed amount", () => {
    const big = () => sided(1_000_000, 1_000_000, "1", { volume24hUsd: "0", transactions24h: 0 });
    const input = tok({ balance: "500000", valueUsd: "500000", pools: [big()], quietDays: 3.2 });
    // Models before v6 believed the balances in full.
    const open = evaluateToken(input, DEFAULT_FEE, Infinity);
    expect(open.exitValue).toBeCloseTo(((1_000_000 * 500_000) / 1_500_000) * 0.997, 4);
    expect(open.flags.find((x) => x.code === "no_trades")!.detail).not.toContain("limited");
    const capped = evaluateToken(input);
    expect(capped.exitValue).toBeCloseTo(QUIET_UNTESTED_MAX_USD * 0.997, 6);
    expect(capped.depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
    expect(capped.flags.find((x) => x.code === "no_trades")!.detail).toContain("limited to $5,000 before the fee");
    // A small quiet position is not touched, and neither is a token whose pool traded today.
    expect(evaluateToken(tok({ pools: [quietPool()], quietDays: 3.2 })).exitValue).toBeCloseTo(498.5, 6);
    const live = evaluateToken(tok({ balance: "500000", valueUsd: "500000", pools: [{ ...big(), transactions24h: 5, volume24hUsd: "10" }] }));
    expect(live.exitValue).toBeGreaterThan(300_000);
  });

  it("counts as $0 past the limit, when the pool never traded, and when the date is unknown", () => {
    for (const quietDays of [QUIET_DAYS_MAX + 0.1, Infinity, null, undefined]) {
      const t = evaluateToken(tok({ pools: [quietPool()], quietDays }));
      expect(t.exitValue).toBe(0);
      expect(t.level).toBe("none");
      expect(t.flags.find((x) => x.code === "no_trades")!.severity).toBe("danger");
    }
    expect(evaluateToken(tok({ pools: [quietPool()], quietDays: QUIET_DAYS_MAX })).exitValue).toBeGreaterThan(0);
  });

  it("ignores the last-trade date when some pool did trade in 24h", () => {
    const pools = [sided(1000, 1000), quietPool({ address: "P2", reserveUsd: "900000" })];
    const t = evaluateToken(tok({ pools, quietDays: 1 }));
    expect(t.depthUsd).toBe(1000);
    expect(t.ignoredReserveUsd).toBe(900_000);
    expect(t.flags.map((f) => f.code)).not.toContain("no_trades");
    expect(countsTowardDepth(pools[1], pools, 1)).toBe(false);
    expect(countsTowardDepth(pools[0], pools, 1)).toBe(true);
  });

  it("measures quiet days from the last daily candle with volume", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    const day = (iso: string) => Date.parse(iso) / 1000;
    expect(quietDaysFrom([day("2026-12-01T00:00:00Z"), day("2026-12-03T00:00:00Z")], now)).toBeCloseTo(2.5, 9);
    expect(quietDaysFrom([], now)).toBe(Infinity);
  });
});

describe("model v3: tokens without pool data", () => {
  it("counts as $0 when CoinGecko reports no 24h volume for the token", () => {
    const t = evaluateToken(tok({ light: { priceUsd: "1", volume24hUsd: "0" } }));
    expect(t.exitValue).toBe(0);
    expect(t.flags.map((f) => f.code)).toEqual(["no_trades"]);
  });
  it("uses the wallet-level reserve and the fresher price when the token did trade", () => {
    const t = evaluateToken(tok({ totalReserveUsd: "9000", light: { priceUsd: "0.9", volume24hUsd: "1234.5" } }));
    expect(t.level).toBe("estimated");
    expect(t.poolValueUsd).toBeCloseTo(900, 9);
    expect(t.exitValue).toBeCloseTo(((9000 * 900) / 9900) * 0.997, 6);
    expect(t.volume24hUsd).toBe(1234.5);
  });
  it("is unchanged from before when the multi-token row is missing", () => {
    expect(evaluateToken(tok({ totalReserveUsd: "1000" })).exitValue).toBeCloseTo(498.5, 6);
    expect(evaluateToken(tok({ totalReserveUsd: "1000", light: { priceUsd: null, volume24hUsd: null } })).exitValue).toBeCloseTo(498.5, 6);
  });
});

describe("live quotes and error", () => {
  it("applyLiveQuote replaces exit value and keeps the estimate", () => {
    const t = applyLiveQuote(evaluateToken(tok({ totalReserveUsd: "1000" })), 600);
    expect(t.level).toBe("live");
    expect(t.exitValue).toBe(600);
    expect(t.estimatedExitValue).toBeCloseTo(498.5, 6);
    expect(t.haircut).toBeCloseTo(0.4, 9);
  });
  it("flags a live quote clearly above paper value instead of hiding it", () => {
    const t = applyLiveQuote(evaluateToken(tok()), 1640);
    expect(t.exitValue).toBe(1640);
    expect(t.haircut).toBeCloseTo(-0.64, 9);
    const f = t.flags.find((x) => x.code === "quote_above_paper");
    expect(f?.severity).toBe("info");
    expect(f?.evidence.map((e) => e.value)).toEqual(["$1000.00", "$1640.00"]);
  });
  it("does not flag a quote within 5% above paper value, and never flags twice", () => {
    expect(applyLiveQuote(evaluateToken(tok()), 1040).flags.some((x) => x.code === "quote_above_paper")).toBe(false);
    const twice = applyLiveQuote(applyLiveQuote(evaluateToken(tok()), 1640), 1700);
    expect(twice.flags.filter((x) => x.code === "quote_above_paper")).toHaveLength(1);
  });
  it("does not touch base assets", () => {
    const b = evaluateToken(tok({ address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }));
    expect(applyLiveQuote(b, 1).exitValue).toBe(1000);
  });
  it("quoteError = (estimate - quote) / quote", () => {
    expect(quoteError(90, 100)).toBeCloseTo(-0.1, 9);
    expect(quoteError(110, 100)).toBeCloseTo(0.1, 9);
    expect(quoteError(1, 0)).toBeNull();
  });
  it("median of absolute errors", () => {
    expect(medianAbs([-0.3, 0.1, 0.2])).toBeCloseTo(0.2, 9);
    expect(medianAbs([-0.4, 0.1, 0.2, -0.3])).toBeCloseTo(0.25, 9);
    expect(medianAbs([])).toBeNull();
  });
});

describe("walletTotals", () => {
  it("wallet total equals the sum of tokens", () => {
    const tokens = [
      evaluateToken(tok()),
      evaluateToken(tok({ address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", valueUsd: "250" })),
      evaluateToken(tok({ priceUsd: null, valueUsd: null })),
      applyLiveQuote(evaluateToken(tok({ address: "B" })), 700),
    ];
    const w = walletTotals(tokens);
    expect(w.paperValue).toBeCloseTo(tokens.reduce((s, t) => s + t.paperValue, 0), 9);
    expect(w.exitValue).toBeCloseTo(tokens.reduce((s, t) => s + t.exitValue, 0), 9);
    expect(w.unpricedCount).toBe(1);
    const shares = Object.values(w.shareByLevel).reduce((a, b) => a + b, 0);
    expect(shares).toBeCloseTo(1, 9);
    expect(w.shareByLevel.live).toBeCloseTo(700 / w.exitValue, 9);
  });
  it("empty wallet", () => {
    const w = walletTotals([]);
    expect(w.paperValue).toBe(0);
    expect(w.haircut).toBe(0);
  });
});

describe("buildPlan", () => {
  it("gradual range brackets sell-now", () => {
    const p = buildPlan({ paperValue: 1000, depthUsd: 1000, volume24hUsd: 1000, participation: 0.1 });
    expect(p.sellNow.exitValue).toBeCloseTo(498.5, 6);
    expect(p.gradual!.trancheUsd).toBe(100);
    expect(p.gradual!.daysToExit).toBe(10);
    expect(p.gradual!.tranches).toBe(10);
    expect(p.gradual!.lowerBound).toBeCloseTo(498.5, 6);
    expect(p.gradual!.upperBound).toBeCloseTo(906.36, 2);
    expect(p.gradual!.firstTrancheFraction).toBeCloseTo(0.1, 9);
  });
  it("clamps participation to 5-20%", () => {
    expect(buildPlan({ paperValue: 1000, depthUsd: 1000, volume24hUsd: 1000, participation: 0.9 }).gradual!.participation).toBe(0.2);
    expect(buildPlan({ paperValue: 1000, depthUsd: 1000, volume24hUsd: 1000, participation: 0.01 }).gradual!.participation).toBe(0.05);
  });
  it("tranche bigger than position collapses to sell-now", () => {
    const p = buildPlan({ paperValue: 10, depthUsd: 1000, volume24hUsd: 1_000_000 });
    expect(p.gradual!.tranches).toBe(1);
    expect(p.gradual!.upperBound).toBeCloseTo(p.sellNow.exitValue, 9);
  });
  it("no volume: no gradual plan", () => {
    expect(buildPlan({ paperValue: 10, depthUsd: 1000, volume24hUsd: 0 }).gradual).toBeNull();
  });
  it("one day's tranche is r × 24h volume, never more than the position", () => {
    expect(trancheShare(1000, 1000, 0.1)).toBeCloseTo(0.1, 9);
    expect(trancheShare(50, 1000, 0.1)).toBe(1);
    expect(trancheShare(1000, 1000, 0.9)).toBeCloseTo(0.2, 9); // participation is clamped to 20%
    expect(trancheShare(1000, 0, 0.1)).toBeNull();
    expect(trancheShare(0, 1000, 0.1)).toBeNull();
    // Same tranche as the plan shown in the app.
    expect(trancheShare(1000, 1000, 0.1)).toBeCloseTo(buildPlan({ paperValue: 1000, depthUsd: 1000, volume24hUsd: 1000, participation: 0.1 }).gradual!.firstTrancheFraction, 9);
  });
  it("a depth cap limits each sale, so splitting can beat selling at once", () => {
    const p = buildPlan({ paperValue: 1000, depthUsd: 1000, capUsd: 250, volume24hUsd: 1000, participation: 0.1 });
    expect(p.sellNow.exitValue).toBeCloseTo(250 * 0.997, 6);
    expect(p.sellNow.priceImpact).toBeCloseTo(0.75, 9);
    expect(p.gradual!.lowerBound).toBeCloseTo(250 * 0.997, 6);
    // Tranches of 100 stay under the cap, so the upper bound is the uncapped one.
    expect(p.gradual!.upperBound).toBeCloseTo(906.36, 2);
  });
});

describe("computeRisk", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  it("days to exit, new pool, single pool, freezable", () => {
    const r = computeRisk({
      paperValue: 1000,
      pools: [pool({ volume24hUsd: "500", createdAt: "2026-12-01T12:00:00Z" })],
      poolEvents: [],
      freezeAuthority: "Frz1111111111111111111111111111111111111111",
      now,
    });
    expect(r.daysToExit).toBeCloseTo(20, 9);
    expect(r.mainPoolAgeDays).toBeCloseTo(1, 9);
    const codes = r.flags.map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining(["slow_exit", "new_pool", "single_pool", "freezable"]));
    for (const f of r.flags) expect(f.evidence.length).toBeGreaterThan(0);
  });
  it("counts only removals within 7 days and links the tx", () => {
    const r = computeRisk({
      paperValue: 10,
      pools: [pool({ dex: "pumpswap" })],
      poolEvents: [
        {
          poolAddress: "P",
          dex: "pumpswap",
          coverage: "covered",
          events: [
            { poolAddress: "P", kind: "remove", volumeUsd: "300", blockTimestamp: "2026-11-30T00:00:00Z", txHash: "abc123456789" },
            { poolAddress: "P", kind: "remove", volumeUsd: "999", blockTimestamp: "2026-11-01T00:00:00Z", txHash: "old" },
          ],
        },
        { poolAddress: "Q", dex: "orca", coverage: "not_covered", events: [] },
      ],
      freezeAuthority: null,
      now,
    });
    expect(r.removals7dCount).toBe(1);
    expect(r.removals7dUsd).toBe(300);
    expect(r.coverage).toEqual({ covered: 1, notCovered: 1 });
    const f = r.flags.find((x) => x.code === "liquidity_removed")!;
    expect(f.evidence[0].href).toBe("https://solscan.io/tx/abc123456789");
  });
  it("no volume is flagged as a danger", () => {
    const r = computeRisk({ paperValue: 10, pools: [pool({ volume24hUsd: "0" })], poolEvents: [], freezeAuthority: null, now });
    expect(r.daysToExit).toBeNull();
    expect(r.flags.find((f) => f.code === "slow_exit")!.severity).toBe("danger");
  });
  it("emits mintable flag when mintAuthority is active", () => {
    const mintAuth = "MintAuth111111111111111111111111111111111111";
    const r = computeRisk({
      paperValue: 100,
      pools: [pool({ volume24hUsd: "50000" })],
      poolEvents: [],
      freezeAuthority: null,
      mintAuthority: mintAuth,
      now,
    });
    const f = r.flags.find((x) => x.code === "mintable")!;
    expect(f).toBeDefined();
    expect(f.severity).toBe("warn");
    expect(f.evidence[0].value).toBe(mintAuth);
    expect(f.evidence[0].href).toBe(`https://solscan.io/account/${mintAuth}`);
  });
  it("emits price_collapse flag on severe 24h price drops (>=30% warn, >=50% danger)", () => {
    const base = { paperValue: 100, pools: [pool({ volume24hUsd: "50000" })], poolEvents: [], freezeAuthority: null, now };
    expect(computeRisk({ ...base, h24PriceChange: -29.9 }).flags.some((f) => f.code === "price_collapse")).toBe(false);
    expect(computeRisk({ ...base, h24PriceChange: 45 }).flags.some((f) => f.code === "price_collapse")).toBe(false);
    expect(computeRisk({ ...base, h24PriceChange: null }).flags.some((f) => f.code === "price_collapse")).toBe(false);

    const warn = computeRisk({ ...base, h24PriceChange: -35.2 }).flags.find((f) => f.code === "price_collapse")!;
    expect(warn.severity).toBe("warn");
    expect(warn.label).toBe("Sharp 24h drop");
    expect(warn.evidence[0].value).toBe("-35.2%");

    const danger = computeRisk({ ...base, h24PriceChange: -62.5 }).flags.find((f) => f.code === "price_collapse")!;
    expect(danger.severity).toBe("danger");
    expect(danger.label).toBe("Price crash");
    expect(danger.evidence[0].value).toBe("-62.5%");
  });
});

describe("real fixture (balances-w1, fetched 2026-12-02)", () => {
  const fx = JSON.parse(readFileSync(path.join(__dirname, "../../fixtures/balances-w1.json"), "utf8"));
  const rows = fx.body.data.attributes.balances as Array<Record<string, string | null>>;
  const tokens = rows.map((r) =>
    evaluateToken({
      address: r.address!,
      symbol: r.symbol!,
      name: r.name!,
      balance: r.balance ?? "0",
      priceUsd: r.price_usd,
      valueUsd: r.value_usd,
      totalReserveUsd: r.total_reserve_in_usd,
    }),
  );

  it("paper total equals the sum of priced value_usd", () => {
    const expected = rows.reduce((s, r) => s + (r.price_usd && r.value_usd ? Number(r.value_usd) : 0), 0);
    expect(walletTotals(tokens).paperValue).toBeCloseTo(expected, 6);
  });

  it("exit value never exceeds paper value and unpriced tokens are flagged", () => {
    for (const t of tokens) expect(t.exitValue).toBeLessThanOrEqual(t.paperValue + 1e-9);
    expect(walletTotals(tokens).unpricedCount).toBe(rows.filter((r) => !r.price_usd || !r.value_usd).length);
  });

  it("SMAN estimate matches the hand calculation in docs/data-check.md", () => {
    const sman = tokens.find((t) => t.symbol === "SMAN")!;
    const V = sman.paperValue;
    const D = sman.reserveUsd!;
    expect(sman.exitValue).toBeCloseTo(((D * V) / (D + V)) * 0.997, 6);
    // Jupiter quoted $429.32 for this position on the same day (docs/data-check.md).
    expect(Math.abs(sman.exitValue - 429.32) / 429.32).toBeLessThan(0.01);
  });
});

describe("model v7: pools paired with tokens nobody prices", () => {
  const OTHER = "Other11111111111111111111111111111111111111";
  const LISTED = "Listed1111111111111111111111111111111111111";
  // A pool that holds `tokenUsd` of the token and `otherUsd` of some other token, and trades.
  const paired = (other: string, tokenUsd: number, otherUsd: number, address: string): PoolInput => sided(tokenUsd, otherUsd, "1", { address, quoteToken: other });
  const position = (pools: PoolInput[], listedMints?: string[] | null) => tok({ balance: "10000000", valueUsd: "10000000", pools, listedMints });

  it("counts the unpriced side up to a multiple of the priced side", () => {
    // $10,000 of SOL in one pool, $1,000,000 of a token without a market price in another.
    const pools = [paired(SOL, 10_000, 10_000, "A"), paired(OTHER, 1_000_000, 1_000_000, "B")];
    const open = evaluateToken(position(pools));
    expect(open.depthCapUsd).toBeCloseTo(1_010_000, 6);
    expect(open.flags.some((f) => f.code === "unpriced_pair")).toBe(false);
    const t = evaluateToken(position(pools, []));
    expect(t.depthCapUsd).toBeCloseTo(10_000 * (1 + UNLISTED_SIDE_MAX_RATIO), 6);
    expect(t.exitValue).toBeCloseTo(10_000 * (1 + UNLISTED_SIDE_MAX_RATIO) * 0.997, 6);
    // Depth is not touched: a small sale still sees every pool.
    expect(t.depthUsd).toBe(open.depthUsd);
    const flag = t.flags.find((f) => f.code === "unpriced_pair")!;
    expect(flag.severity).toBe("warn");
    expect(flag.evidence.map((e) => e.value)).toEqual(["$1000000.00", "$30000.00"]);
  });

  it("counts it up to a fixed amount when there is nearly nothing on the priced side", () => {
    const t = evaluateToken(position([paired(SOL, 1_000_000, 0.2, "A"), paired(OTHER, 1_000_000, 1_000_000, "B")], []));
    expect(t.depthCapUsd).toBeCloseTo(0.2 + UNLISTED_SIDE_MAX_USD, 6);
    const alone = evaluateToken(position([paired(OTHER, 1_000_000, 1_000_000, "B")], []));
    expect(alone.depthCapUsd).toBeCloseTo(UNLISTED_SIDE_MAX_USD, 6);
  });

  it("treats a token with a market price like SOL, USDC and USDT", () => {
    const pools = [paired(LISTED, 1_000_000, 1_000_000, "B")];
    expect(evaluateToken(position(pools, [LISTED])).depthCapUsd).toBeCloseTo(1_000_000, 6);
    expect(evaluateToken(position(pools, [LISTED])).flags.some((f) => f.code === "unpriced_pair")).toBe(false);
    expect(evaluateToken(position(pools, [])).depthCapUsd).toBeCloseTo(UNLISTED_SIDE_MAX_USD, 6);
  });

  it("leaves a position alone when the unpriced side is within the limit", () => {
    // Half the liquidity against SOL, half against an unpriced token: nothing is cut.
    const pools = [paired(SOL, 50_000, 50_000, "A"), paired(OTHER, 50_000, 50_000, "B")];
    const t = evaluateToken(position(pools, []));
    expect(t.depthCapUsd).toBeCloseTo(100_000, 6);
    expect(t.exitValue).toBe(evaluateToken(position(pools)).exitValue);
    expect(t.flags.some((f) => f.code === "unpriced_pair")).toBe(false);
    // And a small pool against an unpriced token is believed in full.
    expect(evaluateToken(position([paired(OTHER, 4_000, 4_000, "B")], [])).depthCapUsd).toBeCloseTo(4_000, 6);
  });

  it("does not apply when the market prices were not looked up, nor in model v6", () => {
    const pools = [paired(OTHER, 1_000_000, 1_000_000, "B")];
    for (const listedMints of [undefined, null]) expect(evaluateToken(position(pools, listedMints)).depthCapUsd).toBeCloseTo(1_000_000, 6);
    expect(evaluateTokenV6(position(pools, [])).depthCapUsd).toBeCloseTo(1_000_000, 6);
    expect(poolDepth(pools, MINT, 1, null, null, undefined, new Set<string>())!.unlistedLimited).toBe(true);
    expect(poolDepth(pools, MINT, 1)!.unlistedLimited).toBe(false);
  });

  it("values two tokens named like USDT, paired with each other, at the fixed amount (recorded 5 Dec 2026)", () => {
    type Recorded = { balance: { symbol: string; name: string; price_usd: string; value_usd: string; total_reserve_in_usd: string }; pools: PoolInput[]; quotePrices: Record<string, string>; listedOthers: Record<string, string> };
    const file = JSON.parse(readFileSync(path.join(__dirname, "../../data/study/fake-pair-2026-12-05.json"), "utf8")) as { tokens: Record<string, Recorded> };
    const entries = Object.entries(file.tokens);
    expect(entries).toHaveLength(2);
    for (const [mint, r] of entries) {
      const input: TokenInput = {
        address: mint,
        symbol: r.balance.symbol,
        name: r.balance.name,
        balance: "0",
        priceUsd: r.balance.price_usd,
        valueUsd: r.balance.value_usd,
        totalReserveUsd: r.balance.total_reserve_in_usd,
        pools: r.pools,
        quotePrices: r.quotePrices,
        listedMints: Object.keys(r.listedOthers),
      };
      // Their common pool reports hundreds of millions and traded today; neither token has a market price.
      expect(Object.keys(r.listedOthers)).toHaveLength(0);
      expect(evaluateTokenV6(input).estimatedExitValue).toBeGreaterThan(60_000_000);
      const now = evaluateToken(input);
      expect(now.estimatedExitValue).toBeLessThanOrEqual((UNLISTED_SIDE_MAX_USD + 1) * 0.997);
      expect(now.flags.some((f) => f.code === "unpriced_pair")).toBe(true);
    }
  });
});

describe("model v8: a quiet token is believed up to the fixed amount, or its priced side when that is more", () => {
  const OTHER = "Other11111111111111111111111111111111111111";
  const LISTED = "Listed1111111111111111111111111111111111111";
  // A pool that did not trade in 24 hours, holding `usd` of the token and as much of `other`.
  const still = (other: string, usd: number, address: string): PoolInput => sided(usd, usd, "1", { address, quoteToken: other, volume24hUsd: "0", transactions24h: 0 });
  const position = (pools: PoolInput[], listedMints?: string[] | null) => tok({ balance: "500000", valueUsd: "500000", pools, quietDays: 1.6, listedMints });

  it("counts what the pools hold of SOL and priced tokens in full", () => {
    for (const other of [SOL, LISTED]) {
      const t = evaluateToken(position([still(other, 100_000, "A")], [LISTED]));
      expect(t.depthCapUsd).toBeCloseTo(100_000, 6);
      expect(t.exitValue).toBeCloseTo(((100_000 * 500_000) / 600_000) * 0.997, 4);
      const f = t.flags.find((x) => x.code === "no_trades")!;
      expect(f.detail).not.toContain("limited");
      expect(t.flags.some((x) => x.code === "unpriced_pair")).toBe(false);
      // Models v6 and v7 limited the whole token.
      expect(evaluateTokenV7(position([still(other, 100_000, "A")], [LISTED])).depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
      expect(evaluateTokenV6(position([still(other, 100_000, "A")], [LISTED])).depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
    }
  });

  it("counts what they hold of unpriced tokens only as far as the fixed amount in all", () => {
    // $10,000 of SOL and $1,000,000 of a token nobody prices: a traded token would get 3 x 10,000 of the second.
    const pools = [still(SOL, 10_000, "A"), still(OTHER, 1_000_000, "B")];
    const t = evaluateToken(position(pools, []));
    expect(t.depthCapUsd).toBeCloseTo(10_000, 6);
    const f = t.flags.find((x) => x.code === "unpriced_pair")!;
    expect(f.detail).toContain("None of the pools traded in 24 hours");
    expect(f.detail).toContain("brings the estimate to $5,000 before the fee");
    // $2,000 of SOL: the unpriced side fills the rest of the fixed amount, exactly what v7 gave.
    const small = [still(SOL, 2_000, "A"), still(OTHER, 1_000_000, "B")];
    expect(evaluateToken(position(small, [])).depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
    expect(evaluateToken(position(small, [])).exitValue).toBe(evaluateTokenV7(position(small, [])).exitValue);
    // Nothing but unpriced tokens: the fixed amount, as in v6 and v7.
    const fake = evaluateToken(position([still(OTHER, 2_000_000_000, "B")], []));
    expect(fake.depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
    expect(fake.exitValue).toBeCloseTo(QUIET_UNTESTED_MAX_USD * 0.997, 2);
    expect(evaluateTokenV7(position([still(OTHER, 2_000_000_000, "B")], [])).depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
  });

  it("limits the whole token when the market prices were not looked up", () => {
    for (const listedMints of [undefined, null]) {
      const t = evaluateToken(position([still(SOL, 100_000, "A")], listedMints));
      expect(t.depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
      expect(t.flags.find((x) => x.code === "no_trades")!.detail).toContain("limited to $5,000 before the fee");
    }
  });

  it("leaves a token whose pools traded to the multiple", () => {
    const live = (other: string, usd: number, address: string): PoolInput => sided(usd, usd, "1", { address, quoteToken: other });
    const t = evaluateToken(tok({ balance: "500000", valueUsd: "500000", pools: [live(SOL, 10_000, "A"), live(OTHER, 1_000_000, "B")], listedMints: [] }));
    expect(t.depthCapUsd).toBeCloseTo(10_000 + UNLISTED_SIDE_MAX_RATIO * 10_000, 6);
    expect(t.flags.find((x) => x.code === "unpriced_pair")!.detail).toContain(`up to ${UNLISTED_SIDE_MAX_RATIO} times`);
  });
});

describe("model v9: past a month of quiet, a pool counts when a holder still holds what it reports", () => {
  const OTHER = "Other11111111111111111111111111111111111111";
  // A pool that did not trade in 24 hours, holding `usd` tokens (worth `usd`) and as much SOL.
  const still = (usd: number, address: string, over: Partial<PoolInput> = {}): PoolInput => sided(usd, usd, "1", { address, volume24hUsd: "0", transactions24h: 0, ...over });
  const position = (pools: PoolInput[], holders?: HolderInput[] | null, quietDays: number | null = 45) => tok({ balance: "500000", valueUsd: "500000", pools, quietDays, holders, listedMints: [] });
  const who = (amount: number | string, address = "Authority") => ({ address, amount: String(amount) });

  it("counts as $0 when the holders were not looked up, as in every model before", () => {
    for (const holders of [undefined, null]) {
      const t = evaluateToken(position([still(2000, "A")], holders));
      expect(t.exitValue).toBe(0);
      expect(t.flags.find((f) => f.code === "no_trades")!.detail).toContain("Reserves nobody trades against are often stale");
    }
    // Model v8 does not read the holders.
    expect(evaluateTokenV8(position([still(2000, "A")], [who(2000)])).exitValue).toBe(0);
    expect(evaluateTokenV7(position([still(2000, "A")], [who(2000)])).exitValue).toBe(0);
    expect(evaluateTokenV6(position([still(2000, "A")], [who(2000)])).exitValue).toBe(0);
  });

  it("counts a pool whose balance a holder holds", () => {
    const t = evaluateToken(position([still(2000, "A")], [who(123456, "Whale"), who(2000)]));
    expect(t.level).toBe("pool");
    expect(t.depthCapUsd).toBeCloseTo(2000, 6);
    expect(t.exitValue).toBeCloseTo(((2000 * 500_000) / 502_000) * 0.997, 4);
    expect(t.quietDays).toBe(45);
    expect(t.lowConfidence).toBe(true);
    const f = t.flags.find((x) => x.code === "no_trades")!;
    expect(f.severity).toBe("warn");
    expect(f.detail).toContain("about 45 days ago");
    expect(f.detail).toContain("one of the token's largest holders still holds (1 of 1 pools)");
    expect(f.evidence.map((e) => e.label)).toContain("Pools a holder confirms");
  });

  it("only when it is the same balance", () => {
    const within = 2000 * (1 + HELD_BALANCE_TOLERANCE * 0.5);
    const beyond = 2000 * (1 + HELD_BALANCE_TOLERANCE * 2.5);
    expect(heldPools([still(2000, "A")], MINT, [who(within)]).has("A")).toBe(true);
    expect(heldPools([still(2000, "A")], MINT, [who(beyond)]).has("A")).toBe(false);
    const t = evaluateToken(position([still(2000, "A")], [who(beyond), who(1990)]));
    expect(t.exitValue).toBe(0);
    expect(t.flags.find((f) => f.code === "no_trades")!.detail).toContain("None of them passes");
  });

  it("or the pool's own address holding at least that much", () => {
    expect(heldPools([still(2000, "A")], MINT, [who(2600, "A")]).has("A")).toBe(true);
    expect(heldPools([still(2000, "A")], MINT, [who(1500, "A")]).has("A")).toBe(false);
    // Another account that happens to hold more says nothing about the pool.
    expect(heldPools([still(2000, "A")], MINT, [who(2600)]).has("A")).toBe(false);
  });

  it("gives one balance to one pool: the one with the least on its other side", () => {
    // Two pools report the same token balance; one reports $100,000 of SOL with it, the other nothing.
    const full = still(100_000, "Full", { dex: "pumpswap" });
    const empty = sided(100_000, 0.000001, "1", { address: "Empty", dex: "meteora-damm-v2", volume24hUsd: "0", transactions24h: 0 });
    expect([...heldPools([full, empty], MINT, [who(100_000)])]).toEqual(["Empty"]);
    expect([...heldPools([empty, full], MINT, [who(100_000)])]).toEqual(["Empty"]);
    expect(evaluateToken(position([full, empty], [who(100_000)])).exitValue).toBeLessThan(0.01);
    // Two holders with that balance: both pools hold it.
    expect(heldPools([full, empty], MINT, [who(100_000), who(100_000, "Second")]).size).toBe(2);
  });

  it("lets a DEX's authority hold its pools together", () => {
    const pools = [still(1000, "A"), still(3000, "B"), still(4000, "C", { dex: "pumpswap" })];
    // 4,000 is pool C's balance and the sum of the two Raydium pools: C takes the first holder, the pair the second.
    expect([...heldPools(pools, MINT, [who(4000)])]).toEqual(["C"]);
    expect([...heldPools(pools, MINT, [who(4000), who(4000, "Raydium")])].sort()).toEqual(["A", "B", "C"]);
    expect([...heldPools(pools.slice(0, 2), MINT, [who(4000)])].sort()).toEqual(["A", "B"]);
  });

  it("leaves out concentrated pools and pools against other tokens", () => {
    const holders = [who(2000)];
    for (const over of [{ dex: "meteora" }, { dex: "raydium-clmm" }, { dex: "orca" }, { quoteToken: OTHER }]) {
      const pools = [still(2000, "A", over)];
      expect(heldPools(pools, MINT, holders).has("A")).toBe(true);
      expect(longQuietPools(pools, MINT, holders).size).toBe(0);
      expect(evaluateToken({ ...position(pools, holders), listedMints: [OTHER] }).exitValue).toBe(0);
    }
    expect(longQuietPools([still(2000, "A", { dex: "pumpswap" })], MINT, holders).has("A")).toBe(true);
  });

  it("believes it up to the fixed amount in all", () => {
    const t = evaluateToken(position([still(100_000, "A")], [who(100_000)]));
    expect(t.depthCapUsd).toBe(QUIET_UNTESTED_MAX_USD);
    expect(t.exitValue).toBeCloseTo(QUIET_UNTESTED_MAX_USD * 0.997, 2);
    expect(t.flags.find((x) => x.code === "no_trades")!.detail).toContain("up to $5,000 before the fee");
    // The same pool quiet for less than a month counts for what it holds.
    expect(evaluateToken(position([still(100_000, "A")], [who(100_000)], 20)).depthCapUsd).toBeCloseTo(100_000, 6);
  });

  it("does not ask a token quiet for less than a month for a holder", () => {
    const t = evaluateToken(position([still(2000, "A", { dex: "meteora" })], [], QUIET_DAYS_MAX - 1));
    expect(t.exitValue).toBeGreaterThan(0);
    expect(t.flags.find((x) => x.code === "no_trades")!.detail).not.toContain("holders");
    expect(countsTowardDepth(still(2000, "A"), [still(2000, "A")], QUIET_DAYS_MAX - 1, new Set())).toBe(true);
    expect(countsTowardDepth(still(2000, "A"), [still(2000, "A")], QUIET_DAYS_MAX + 1, new Set())).toBe(false);
    expect(countsTowardDepth(still(2000, "A"), [still(2000, "A")], QUIET_DAYS_MAX + 1, new Set(["A"]))).toBe(true);
  });

  it("nor values a token whose last trade is not known", () => {
    for (const quietDays of [null, Infinity]) {
      expect(evaluateToken(position([still(2000, "A")], [who(2000)], quietDays)).exitValue).toBe(0);
    }
  });

  it("and a pool that traded today needs no holder at all", () => {
    const live = sided(2000, 2000, "1", { address: "A" });
    expect(evaluateToken(tok({ balance: "500000", valueUsd: "500000", pools: [live], holders: [] })).exitValue).toBe(evaluateToken(tok({ balance: "500000", valueUsd: "500000", pools: [live] })).exitValue);
  });
});

describe("model v10: pump.fun bonding curves", () => {
  // A curve that has sold 293.1M of its 793.1M tokens: it holds 500M tokens and 14.4 SOL (30 × 1,073M ÷ 779.9M − 30).
  const SOL_USD = 60;
  const realSol = (30 * 1_073_000_000) / (279_900_000 + 500_000_000) - 30;
  const priceSol = (30 + realSol) / (279_900_000 + 500_000_000);
  const price = priceSol * SOL_USD;
  const curve = (over: Partial<PoolInput> = {}): PoolInput =>
    pool({
      address: "CURVE",
      dex: PUMP_CURVE_DEX,
      reserveUsd: String(500_000_000 * price + realSol * SOL_USD),
      baseToken: MINT,
      quoteToken: SOL,
      sides: { baseBalance: "500000000", baseUsd: String(500_000_000 * price), quoteBalance: String(realSol), quoteUsd: String(realSol * SOL_USD), basePriceUsd: String(price), quotePriceUsd: String(SOL_USD), feePct: null, lockedPct: null },
      ...over,
    });
  const holding = (tokens: number, pools: PoolInput[], over: Partial<TokenInput> = {}) => tok({ balance: String(tokens), priceUsd: String(price), valueUsd: String(tokens * price), pools, ...over });

  it("the curve's depth is its virtual SOL reserve, and one sale takes out at most the SOL it holds", () => {
    const t = poolTerms(curve(), MINT)!;
    expect(t.basis).toBe("curve");
    expect(t.depth.toNumber()).toBeCloseTo((30 + realSol) * SOL_USD, 6);
    expect(t.cap.toNumber()).toBeCloseTo(realSol * SOL_USD, 6);
    expect(t.price!.toNumber()).toBeCloseTo(price, 12);
    expect(t.fee).toBe(PUMP_CURVE_FEE);
  });

  it("pays what the curve's own formula pays", () => {
    // Selling 10M tokens: SOL out = virtual SOL × Δ ÷ (virtual tokens + Δ), minus the curve's 1.25%.
    const sold = 10_000_000;
    const out = ((30 + realSol) * sold) / (279_900_000 + 500_000_000 + sold);
    const t = evaluateToken(holding(sold, [curve()]));
    expect(t.exitValue).toBeCloseTo(out * SOL_USD * (1 - PUMP_CURVE_FEE), 6);
    expect(t.fee).toBe(PUMP_CURVE_FEE);
    expect(t.feeMeasured).toBe(false);
    expect(t.feeFromCurve).toBe(true);
    // Model v9 read the curve like any pool: 500M tokens of depth instead of 779.9M, and a 0.3% fee.
    const v9 = evaluateTokenV9(holding(sold, [curve()]));
    expect(v9.depthUsd).toBeCloseTo(500_000_000 * price, 6);
    expect(v9.fee).toBe(DEFAULT_FEE);
  });

  it("never pays more than the SOL in the curve", () => {
    const t = evaluateToken(holding(5_000_000_000, [curve()]));
    expect(t.exitValue).toBeCloseTo(realSol * SOL_USD * (1 - PUMP_CURVE_FEE), 6);
  });

  it("uses the SOL price of now, and the price the curve's state implies", () => {
    // The pool's figures were computed with SOL at $60; SOL is at $90 now, and the wallet's price is stale.
    const t = evaluateToken(holding(10_000_000, [curve()], { quotePrices: { [SOL]: "90" }, priceUsd: String(price * 0.5), valueUsd: String(10_000_000 * price * 0.5) }));
    const out = ((30 + realSol) * 10_000_000) / (279_900_000 + 500_000_000 + 10_000_000);
    expect(t.exitValue).toBeCloseTo(out * 90 * (1 - PUMP_CURVE_FEE), 6);
  });

  it("ignores a fee fitted from the curve's trades, which shows none", () => {
    const fit: TradeFit = { depthUsd: 1000, fee: 0, pairs: 200, r2: 0.99, from: 0, to: 1 };
    expect(evaluateToken(holding(10_000_000, [curve({ tradeFit: fit })])).fee).toBe(PUMP_CURVE_FEE);
  });

  it("reads a pump.fun pool against another token, or without balances, as before", () => {
    const other = curve({ quoteToken: "Other111111111111111111111111111111111111111" });
    expect(poolTerms(other, MINT)!.basis).toBe("balances");
    expect(poolTerms(curve({ sides: null }), MINT)!.basis).toBe("reserve");
    const empty = curve();
    empty.sides = { ...empty.sides!, baseBalance: "0" };
    expect(poolTerms(empty, MINT)!.basis).toBe("balances");
  });

  it("does not count the token's own curve once it trades on PumpSwap and the curve went quiet", () => {
    const swap = sided(3000, 3000, String(price), { address: "SWAP", dex: PUMP_MIGRATION_DEX });
    const done = curve({ transactions24h: 0, volume24hUsd: "0" });
    expect(isSpentCurve(done, MINT, [swap, done])).toBe(true);
    expect(exitPools([swap, done], MINT).map((p) => p.address)).toEqual(["SWAP"]);
    const t = evaluateToken(holding(10_000_000, [swap, done]));
    expect(t.depthUsd).toBeCloseTo(3000, 6);
    expect(t.ignoredReserveUsd).toBeCloseTo(Number(done.reserveUsd), 6);
    // A curve that still trades has not completed, whatever else exists.
    expect(isSpentCurve(curve(), MINT, [swap, curve()])).toBe(false);
    // Without a PumpSwap pool a quiet curve is just a quiet pool.
    expect(isSpentCurve(done, MINT, [done])).toBe(false);
  });

  it("does not count another coin's curve that is priced in this token", () => {
    const foreign = pool({ address: "FOREIGN", dex: PUMP_CURVE_DEX, reserveUsd: "900", baseToken: "Coin111111111111111111111111111111111111111", quoteToken: MINT, transactions24h: 500, volume24hUsd: "999999" });
    const swap = sided(3000, 3000, String(price), { address: "SWAP", dex: PUMP_MIGRATION_DEX });
    expect(isSpentCurve(foreign, MINT, [swap, foreign])).toBe(true);
    const withIt = evaluateToken(holding(10_000_000, [swap, foreign]));
    const without = evaluateToken(holding(10_000_000, [swap]));
    expect(withIt.exitValue).toBe(without.exitValue);
    // It does not make a quiet token active either.
    const quietSwap = { ...swap, transactions24h: 0, volume24hUsd: "0" };
    expect(evaluateToken(holding(10_000_000, [quietSwap, foreign], { quietDays: 3 })).quietDays).toBe(3);
    expect(evaluateTokenV9(holding(10_000_000, [quietSwap, foreign], { quietDays: 3 })).quietDays).toBeNull();
  });

  it("counts a token whose only pools are spent curves as $0", () => {
    const foreign = pool({ address: "FOREIGN", dex: PUMP_CURVE_DEX, reserveUsd: "900", baseToken: "Coin111111111111111111111111111111111111111", quoteToken: MINT, transactions24h: 500 });
    const t = evaluateToken(holding(10_000_000, [foreign]));
    expect(t.exitValue).toBe(0);
    expect(t.flags.map((x) => x.code)).toContain("no_liquidity");
  });

  it("excludes spent curves from volume24hUsd and quiet-pool holder counts", () => {
    const foreign = pool({ address: "FOREIGN", dex: PUMP_CURVE_DEX, reserveUsd: "900", baseToken: "Coin111111111111111111111111111111111111111", quoteToken: MINT, transactions24h: 500, volume24hUsd: "999999" });
    const swap = sided(3000, 3000, String(price), { address: "SWAP", dex: PUMP_MIGRATION_DEX, volume24hUsd: "1234", transactions24h: 10 });
    const active = evaluateToken(holding(10_000_000, [swap, foreign]));
    expect(active.volume24hUsd).toBe(1234);

    // Long-quiet token with 1 usable PumpSwap pool confirmed by a holder + 1 spent curve:
    // quiet flag should report "1 of 1 pools", not "1 of 2 pools".
    const quietSwap = { ...swap, transactions24h: 0, volume24hUsd: "0" };
    const tokenBalance = String(3000 / price);
    const held = evaluateToken(
      holding(10_000_000, [quietSwap, foreign], {
        quietDays: 45,
        holders: [{ address: "SWAP", amount: tokenBalance }],
      }),
    );
    const quietFlag = held.flags.find((f) => f.code === "no_trades")!;
    expect(quietFlag.detail).toContain("1 of 1 pools");
    expect(quietFlag.evidence.find((e) => e.label === "Pools a holder confirms")?.value).toBe("1 of 1");
  });
});

describe("zero-price and zero-value guard", () => {
  it("returns no_market with finite haircut 0 for zero or negative prices/values", () => {
    for (const patch of [
      { priceUsd: "0", valueUsd: "100" },
      { priceUsd: "1", valueUsd: "0" },
      { priceUsd: "0", valueUsd: "0" },
      { priceUsd: "-1", valueUsd: "100" },
      { priceUsd: "1", valueUsd: "-5" },
      { address: SOL, priceUsd: "0", valueUsd: "0", quotePrices: { [SOL]: "150" } },
    ]) {
      const t = evaluateToken(tok({ totalReserveUsd: "50000", ...patch }));
      expect(t.level).toBe("none");
      expect(t.paperValue).toBe(0);
      expect(t.exitValue).toBe(0);
      expect(Number.isFinite(t.haircut)).toBe(true);
      expect(t.haircut).toBe(0);
      expect(t.flags.map((f) => f.code)).toContain("no_market");
    }
  });
});
