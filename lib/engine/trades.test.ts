import { describe, expect, it } from "vitest";
import { FIT_MAX_FEE, FIT_MIN_PAIRS, fitFee, fitTrades, usableFit, type PoolTrade, type TradeFit } from "./trades";

const MINT = "Tok1111111111111111111111111111111111111111";
const SOL = "So11111111111111111111111111111111111111112";
const SOL_USD = 50;

/** Deterministic pseudo-random numbers in [0, 1). */
function lcg(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** Swaps against a constant-product pool holding `x` tokens and `y` SOL, fee taken from the input. */
function simulate(x: number, y: number, fee: number, n: number, seed = 7, maxShare = 0.01): PoolTrade[] {
  const rnd = lcg(seed);
  const out: PoolTrade[] = [];
  for (let i = 0; i < n; i++) {
    const buy = rnd() < 0.5;
    const q = y * maxShare * (0.1 + 0.9 * rnd());
    if (buy) {
      const qIn = q * (1 - fee);
      const b = (x * qIn) / (y + qIn);
      x -= b;
      y += qIn;
      out.push({ block: 1000 + i, index: 0, timestamp: 1_800_000_000 + i * 10, fromToken: SOL, toToken: MINT, fromAmount: String(q), toAmount: String(b), volumeUsd: String(q * SOL_USD) });
    } else {
      const b = (x * q) / (y - q);
      const bIn = b * (1 - fee);
      const got = (y * bIn) / (x + bIn);
      x += bIn;
      y -= got;
      out.push({ block: 1000 + i, index: 0, timestamp: 1_800_000_000 + i * 10, fromToken: MINT, toToken: SOL, fromAmount: String(b), toAmount: String(got), volumeUsd: String(got * SOL_USD) });
    }
  }
  return out;
}

describe("fitTrades", () => {
  it("recovers the depth and the fee of a constant-product pool from its trades", () => {
    const fit = fitTrades(simulate(5_000_000, 200, 0.0025, 250), MINT)!;
    // 200 SOL at $50 on the quote side: $10,000 of one-sided depth.
    expect(fit.depthUsd / 10_000).toBeGreaterThan(0.95);
    expect(fit.depthUsd / 10_000).toBeLessThan(1.05);
    expect(fit.fee).toBeCloseTo(0.0025, 3);
    expect(fit.r2).toBeGreaterThan(0.95);
    expect(usableFit(fit)).toBe(true);
  });

  it("tells a deep pool from a shallow one and a 1% fee from a 0.25% fee", () => {
    const deep = fitTrades(simulate(5_000_000, 2000, 0.01, 250, 3), MINT)!;
    const shallow = fitTrades(simulate(5_000_000, 20, 0.0025, 250, 3), MINT)!;
    expect(deep.depthUsd / shallow.depthUsd).toBeGreaterThan(80);
    expect(deep.depthUsd / shallow.depthUsd).toBeLessThan(120);
    expect(deep.fee).toBeCloseTo(0.01, 3);
    expect(shallow.fee).toBeCloseTo(0.0025, 3);
  });

  it("does not depend on the order the trades arrive in", () => {
    const trades = simulate(5_000_000, 200, 0.003, 120);
    const a = fitTrades(trades, MINT)!;
    const b = fitTrades([...trades].reverse(), MINT)!;
    expect(b.depthUsd).toBeCloseTo(a.depthUsd, 6);
    expect(b.fee).toBeCloseTo(a.fee, 9);
  });

  it("drops trades after `upTo` and trades marked anomalous", () => {
    const trades = simulate(5_000_000, 200, 0.003, 200);
    const cut = trades[99].timestamp;
    const fit = fitTrades(trades, MINT, cut)!;
    expect(fit.to).toBe(cut);
    expect(fit.pairs).toBeLessThan(100);
    const spoiled = trades.map((t, i) => (i === 50 ? { ...t, toAmount: String(Number(t.toAmount) * 40), anomalous: true } : t));
    expect(fitTrades(spoiled, MINT)!.depthUsd).toBeCloseTo(fitTrades(trades.filter((_, i) => i !== 50), MINT)!.depthUsd, 6);
  });

  it("returns nothing for a handful of trades, and a thin fit is not usable", () => {
    expect(fitTrades(simulate(5_000_000, 200, 0.003, 5), MINT)).toBeNull();
    expect(fitTrades([], MINT)).toBeNull();
    const thin = fitTrades(simulate(5_000_000, 200, 0.003, 15), MINT)!;
    expect(thin.pairs).toBeLessThan(FIT_MIN_PAIRS);
    expect(usableFit(thin)).toBe(false);
  });

  it("clips the fee it stands for to a sane range", () => {
    const f = (fee: number): TradeFit => ({ depthUsd: 1000, fee, pairs: 100, r2: 0.9, from: 0, to: 1 });
    expect(fitFee(f(-0.0004))).toBe(0);
    expect(fitFee(f(0.0064))).toBe(0.0064);
    expect(fitFee(f(0.4))).toBe(FIT_MAX_FEE);
    expect(usableFit({ ...f(0.003), r2: 0.2 })).toBe(false);
    expect(usableFit({ ...f(0.003), depthUsd: Infinity })).toBe(false);
    expect(usableFit(null)).toBe(false);
  });
});
