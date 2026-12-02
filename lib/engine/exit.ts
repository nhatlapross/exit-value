/**
 * Exit Value model (pure, no network). Constant-product approximation:
 *   D = R / 2, grossOut = D·V / (D + V), exitValue = grossOut·(1 − f)
 * See README "How the numbers are calculated".
 */
import Decimal from "decimal.js";
import type { ConfidenceLevel, ExitResult, Flag, PoolInput, TokenExit, TokenInput, WalletTotals } from "./types";

export const DEFAULT_FEE = 0.003;

/** SOL (native + wrapped), USDC, USDT. Exit value = paper value. */
export const BASE_ASSET_MINTS = new Set([
  "So11111111111111111111111111111111111111112",
  "11111111111111111111111111111111", // native SOL as returned by the CoinGecko balances endpoint
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

/** CoinGecko DEX ids whose pools are concentrated liquidity (not constant product). */
export const CONCENTRATED_DEXES = new Set(["orca", "raydium-clmm", "meteora", "meteora-dlmm"]);

const d = (x: Decimal.Value) => new Decimal(x);

/** Parse an API decimal string; null / empty / non-numeric become null. */
export function parseNum(x: string | number | null | undefined): Decimal | null {
  if (x === null || x === undefined || x === "") return null;
  try {
    const v = new Decimal(x);
    return v.isFinite() ? v : null;
  } catch {
    return null;
  }
}

/** Selling V USD of a token into a constant-product pool with one-sided depth D. */
export function cpmmExit(V: Decimal.Value, D: Decimal.Value, fee: Decimal.Value = DEFAULT_FEE): ExitResult {
  const v = d(V);
  const depth = d(D);
  if (v.lte(0)) return { grossOut: 0, exitValue: 0, priceImpact: 0, haircut: 0 };
  if (depth.lte(0)) return { grossOut: 0, exitValue: 0, priceImpact: 1, haircut: 1 };
  const grossOut = depth.mul(v).div(depth.add(v));
  const exitValue = grossOut.mul(d(1).sub(fee));
  const priceImpact = v.div(depth.add(v));
  const haircut = d(1).sub(exitValue.div(v));
  return {
    grossOut: grossOut.toNumber(),
    exitValue: exitValue.toNumber(),
    priceImpact: priceImpact.toNumber(),
    haircut: haircut.toNumber(),
  };
}

/** Sum of pool reserves (both sides), ignoring nulls. Null when no pool has a reserve. */
export function totalPoolReserve(pools: PoolInput[]): Decimal | null {
  let sum = d(0);
  let any = false;
  for (const p of pools) {
    const r = parseNum(p.reserveUsd);
    if (r && r.gt(0)) {
      sum = sum.add(r);
      any = true;
    }
  }
  return any ? sum : null;
}

export function totalPoolVolume(pools: PoolInput[]): number {
  let sum = d(0);
  for (const p of pools) sum = sum.add(parseNum(p.volume24hUsd) ?? 0);
  return sum.toNumber();
}

export function mainPool(pools: PoolInput[]): PoolInput | null {
  let best: PoolInput | null = null;
  let bestR = d(-1);
  for (const p of pools) {
    const r = parseNum(p.reserveUsd) ?? d(0);
    if (r.gt(bestR)) {
      best = p;
      bestR = r;
    }
  }
  return best;
}

function flag(code: Flag["code"], label: string, severity: Flag["severity"], detail: string, evidence: Flag["evidence"] = []): Flag {
  return { code, label, severity, detail, evidence };
}

/** Exit value for one token at level 1 or 2 (level 2 when pools are given and have reserves). */
export function evaluateToken(t: TokenInput, fee: number = DEFAULT_FEE): TokenExit {
  const price = parseNum(t.priceUsd);
  const value = parseNum(t.valueUsd);
  const base: TokenExit = {
    address: t.address,
    symbol: t.symbol,
    name: t.name,
    balance: t.balance,
    priceUsd: price ? price.toNumber() : null,
    paperValue: 0,
    exitValue: 0,
    estimatedExitValue: 0,
    priceImpact: 0,
    haircut: 0,
    level: "none",
    depthUsd: null,
    reserveUsd: null,
    reserveSource: null,
    volume24hUsd: t.pools ? totalPoolVolume(t.pools) : null,
    mainPoolDex: null,
    lowConfidence: false,
    flags: [],
  };

  // No price: not counted in paper total, exit value 0.
  if (!price || !value) {
    base.flags.push(flag("no_market", "No price", "warn", "CoinGecko returned no USD price for this token, so it is excluded from the paper total."));
    return base;
  }

  const V = value;
  base.paperValue = V.toNumber();

  if (BASE_ASSET_MINTS.has(t.address)) {
    return { ...base, exitValue: base.paperValue, estimatedExitValue: base.paperValue, level: "base" };
  }

  // Level 2 when pool data is available, otherwise level 1.
  let R: Decimal | null = null;
  let level: ConfidenceLevel = "estimated";
  let source: TokenExit["reserveSource"] = null;
  if (t.pools && t.pools.length > 0) {
    R = totalPoolReserve(t.pools);
    if (R) {
      level = "pool";
      source = "token_pools.reserve_in_usd";
    }
  }
  if (!R) {
    const r1 = parseNum(t.totalReserveUsd);
    if (r1 && r1.gt(0)) {
      R = r1;
      level = "estimated";
      source = "wallet_balances.total_reserve_in_usd";
    }
  }

  if (!R) {
    base.flags.push(flag("no_liquidity", "No liquidity", "danger", "No pool reserves were found for this token, so its exit value is $0."));
    return { ...base, haircut: 1, priceImpact: 1 };
  }

  const D = R.div(2);
  const res = cpmmExit(V, D, fee);
  const main = t.pools ? mainPool(t.pools) : null;
  const lowConfidence = !!main && CONCENTRATED_DEXES.has(main.dex);
  const out: TokenExit = {
    ...base,
    exitValue: res.exitValue,
    estimatedExitValue: res.exitValue,
    priceImpact: res.priceImpact,
    haircut: res.haircut,
    level,
    depthUsd: D.toNumber(),
    reserveUsd: R.toNumber(),
    reserveSource: source,
    mainPoolDex: main?.dex ?? null,
    lowConfidence,
  };
  if (lowConfidence) {
    out.flags.push(
      flag("low_confidence", "Low confidence", "info", `The main pool is on ${main!.dex}, a concentrated-liquidity DEX. The constant-product model can be far off; prefer the live quote.`, [
        { label: "Main pool", value: main!.name || main!.address },
      ]),
    );
  }
  return out;
}

/** Replace a token's exit value with a Jupiter live quote (level 3). */
export function applyLiveQuote(t: TokenExit, quoteUsd: number): TokenExit {
  if (t.level === "base" || t.paperValue <= 0) return t;
  const q = Math.max(0, quoteUsd);
  return {
    ...t,
    exitValue: q,
    level: "live",
    haircut: t.paperValue > 0 ? 1 - q / t.paperValue : 0,
  };
}

/** Error of the estimate vs the live quote: (estimate − quote) / quote. Null when quote is 0. */
export function quoteError(estimate: number, quote: number): number | null {
  if (!(quote > 0)) return null;
  return d(estimate).sub(quote).div(quote).toNumber();
}

/** Median of absolute values; null for an empty list. */
export function medianAbs(xs: number[]): number | null {
  const a = xs.filter((x) => Number.isFinite(x)).map(Math.abs).sort((p, q) => p - q);
  if (a.length === 0) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

/** Wallet totals: sums of the per-token values, so the wallet always equals the sum of its tokens. */
export function walletTotals(tokens: TokenExit[]): WalletTotals {
  let paper = d(0);
  let exit = d(0);
  const byLevel: Record<ConfidenceLevel, Decimal> = { base: d(0), estimated: d(0), pool: d(0), live: d(0), none: d(0) };
  let unpriced = 0;
  for (const t of tokens) {
    paper = paper.add(t.paperValue);
    exit = exit.add(t.exitValue);
    byLevel[t.level] = byLevel[t.level].add(t.exitValue);
    if (t.flags.some((f) => f.code === "no_market")) unpriced++;
  }
  const share = {} as Record<ConfidenceLevel, number>;
  for (const k of Object.keys(byLevel) as ConfidenceLevel[]) share[k] = exit.gt(0) ? byLevel[k].div(exit).toNumber() : 0;
  return {
    paperValue: paper.toNumber(),
    exitValue: exit.toNumber(),
    haircut: paper.gt(0) ? d(1).sub(exit.div(paper)).toNumber() : 0,
    shareByLevel: share,
    unpricedCount: unpriced,
  };
}
