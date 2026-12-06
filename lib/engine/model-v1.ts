/**
 * Model v1, frozen. This is the estimate exactly as it was before the first accuracy study
 * (5 Dec 2026): every pool's reserve counts, whether or not the pool still trades. It is kept only
 * so the accuracy page can replay it next to the current model on the same positions.
 * The app itself uses evaluateToken in ./exit.
 */
import Decimal from "decimal.js";
import { BASE_ASSET_MINTS, cpmmExit, DEFAULT_FEE, mainPool, parseNum, totalPoolReserve, totalPoolVolume, CONCENTRATED_DEXES } from "./exit";
import type { ConfidenceLevel, TokenExit, TokenInput } from "./types";

export const V1_DEEP_TOKENS = 20;

export function evaluateTokenV1(t: TokenInput, fee: number = DEFAULT_FEE): TokenExit {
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
    depthCapUsd: null,
    reserveUsd: null,
    ignoredReserveUsd: 0,
    reserveSource: null,
    poolValueUsd: null,
    quietDays: null,
    volume24hUsd: t.pools ? totalPoolVolume(t.pools) : null,
    mainPoolDex: null,
    lowConfidence: false,
    fee: null,
    feeMeasured: false,
    depthFromTrades: 0,
    flags: [],
  };
  if (!price || !value) return base;
  base.paperValue = value.toNumber();
  if (BASE_ASSET_MINTS.has(t.address)) return { ...base, exitValue: base.paperValue, estimatedExitValue: base.paperValue, level: "base" };

  let R: Decimal | null = null;
  let level: ConfidenceLevel = "estimated";
  if (t.pools && t.pools.length > 0) {
    R = totalPoolReserve(t.pools);
    if (R) level = "pool";
  }
  if (!R) {
    const r1 = parseNum(t.totalReserveUsd);
    if (r1 && r1.gt(0)) R = r1;
  }
  if (!R) return { ...base, haircut: 1, priceImpact: 1 };

  const D = R.div(2);
  const res = cpmmExit(value, D, fee);
  const main = t.pools ? mainPool(t.pools) : null;
  return {
    ...base,
    exitValue: res.exitValue,
    estimatedExitValue: res.exitValue,
    priceImpact: res.priceImpact,
    haircut: res.haircut,
    level,
    depthUsd: D.toNumber(),
    depthCapUsd: D.toNumber(),
    reserveUsd: R.toNumber(),
    reserveSource: level === "pool" ? "token_pools.reserve_in_usd" : "wallet_balances.total_reserve_in_usd",
    mainPoolDex: main?.dex ?? null,
    lowConfidence: !!main && CONCENTRATED_DEXES.has(main.dex),
  };
}
