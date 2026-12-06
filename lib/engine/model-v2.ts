/**
 * Model v2, frozen. This is the estimate as it was after the first accuracy study and before the
 * second (5 Dec 2026): depth is half of the reported reserves of the pools that traded in 24h,
 * with a fixed adjustment for concentrated-liquidity pools, and a token whose pools all went quiet
 * counts as $0. It is kept only so the accuracy page can replay it next to the current model on
 * the same positions. The app itself uses evaluateToken in ./exit.
 */
import Decimal from "decimal.js";
import { BASE_ASSET_MINTS, DEFAULT_FEE, mainPool, parseNum, totalPoolVolume } from "./exit";
import type { ConfidenceLevel, PoolInput, TokenExit, TokenInput } from "./types";

export const V2_DEEP_TOKENS = 40;

const V2_CONCENTRATED = new Set(["orca", "raydium-clmm", "meteora", "meteora-dlmm"]);
const V2_CL_USABLE = 0.4;
const V2_CL_NEAR_PRICE = 1.6;

const traded = (p: PoolInput) => p.transactions24h > 0 || (parseNum(p.volume24hUsd)?.gt(0) ?? false);

export function evaluateTokenV2(t: TokenInput, fee: number = DEFAULT_FEE): TokenExit {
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

  let D = new Decimal(0);
  let cap = new Decimal(0);
  let level: ConfidenceLevel = "estimated";
  let main: PoolInput | null = null;
  const withReserve = (t.pools ?? []).filter((p) => parseNum(p.reserveUsd)?.gt(0));
  if (withReserve.length > 0) {
    const active = withReserve.filter(traded);
    if (active.length === 0) return { ...base, haircut: 1, priceImpact: 1 };
    for (const p of active) {
      const side = parseNum(p.reserveUsd)!.div(2);
      const concentrated = V2_CONCENTRATED.has(p.dex);
      D = D.add(concentrated ? side.mul(V2_CL_NEAR_PRICE) : side);
      cap = cap.add(concentrated ? side.mul(V2_CL_USABLE) : side);
    }
    level = "pool";
    main = mainPool(active);
  } else {
    const r1 = parseNum(t.totalReserveUsd);
    if (!r1 || r1.lte(0)) return { ...base, haircut: 1, priceImpact: 1 };
    D = r1;
    cap = r1;
  }

  const grossOut = Decimal.min(D.mul(value).div(D.add(value)), cap);
  const exitValue = grossOut.mul(new Decimal(1).sub(fee));
  return {
    ...base,
    exitValue: exitValue.toNumber(),
    estimatedExitValue: exitValue.toNumber(),
    priceImpact: new Decimal(1).sub(grossOut.div(value)).toNumber(),
    haircut: new Decimal(1).sub(exitValue.div(value)).toNumber(),
    level,
    depthUsd: D.toNumber(),
    depthCapUsd: cap.toNumber(),
    mainPoolDex: main?.dex ?? null,
  };
}
