/**
 * Model v3, frozen. This is the estimate as it was after the second accuracy study and before the
 * third (5 Dec 2026): depth is what the pools that traded in 24h hold of the token (a fixed rule
 * for concentrated-liquidity pools), the position is valued at the busiest pool's price, the fee
 * is assumed at 0.3%, and a quiet token is valued only when its largest pool traded within 14
 * days. It is kept only so the accuracy page can replay it next to the current model on the same
 * positions. The app itself uses evaluateToken in ./exit.
 */
import Decimal from "decimal.js";
import { BASE_ASSET_MINTS, DEFAULT_FEE, depthExit, isActivePool, mainPool, parseNum, totalPoolVolume } from "./exit";
import type { ConfidenceLevel, Flag, PoolInput, TokenExit, TokenInput } from "./types";

export const V3_DEEP_TOKENS = 40;
export const V3_LIGHT_TOKENS = 100;

const V3_CONCENTRATED = new Set(["orca", "raydium-clmm", "meteora", "meteora-dlmm"]);
const V3_CL_USABLE = 0.4;
const V3_CL_NEAR_PRICE = 1.6;
const V3_QUIET_DAYS_MAX = 14;

const d = (x: Decimal.Value) => new Decimal(x);

function flag(code: Flag["code"], label: string, severity: Flag["severity"], detail: string, evidence: Flag["evidence"] = []): Flag {
  return { code, label, severity, detail, evidence };
}

interface PoolTermsV3 {
  /** Depth this pool adds to D. */
  depth: Decimal;
  /** The most a sale can take out of this pool. */
  cap: Decimal;
  /** The token's USD price in this pool; null when the pool's balances are unknown. */
  price: Decimal | null;
  /** What the depth was read from. */
  basis: "balances" | "concentrated" | "reserve";
  /** USD value of what the pool holds of the token, and of the other side (balances only). */
  tokenSideUsd: Decimal | null;
  otherSideUsd: Decimal | null;
}

/**
 * One pool's contribution to selling `mint`.
 *  - Concentrated liquidity: depth and cap are fixed shares of half the reported reserve.
 *  - Any other pool with known balances: depth is what the pool holds of the token, at the pool's
 *    own price (for a constant-product pool that is exactly its depth; for a bonding curve it is
 *    close to the curve's virtual depth). If the pool holds less than half as much on the other
 *    side, a sale can take out at most that other side.
 *  - Balances unknown: half the reported reserve, as in model v2.
 */
function poolTermsV3(p: PoolInput, mint: string): PoolTermsV3 | null {
  const r = parseNum(p.reserveUsd);
  if (!r || r.lte(0)) return null;
  const sd = p.sides;
  const isBase = p.baseToken === mint;
  const isQuote = !isBase && p.quoteToken === mint;
  const oriented = !!sd && (isBase || isQuote);
  const price = oriented ? parseNum(isBase ? sd!.basePriceUsd : sd!.quotePriceUsd) : null;
  const tokenSide = oriented ? parseNum(isBase ? sd!.baseUsd : sd!.quoteUsd) : null;
  const otherSide = oriented ? parseNum(isBase ? sd!.quoteUsd : sd!.baseUsd) : null;
  const usablePrice = price && price.gt(0) ? price : null;
  const half = r.div(2);
  if (V3_CONCENTRATED.has(p.dex)) {
    return { depth: half.mul(V3_CL_NEAR_PRICE), cap: half.mul(V3_CL_USABLE), price: usablePrice, basis: "concentrated", tokenSideUsd: tokenSide, otherSideUsd: otherSide };
  }
  if (!oriented) return { depth: half, cap: half, price: null, basis: "reserve", tokenSideUsd: null, otherSideUsd: null };
  const depth = tokenSide && tokenSide.gt(0) ? tokenSide : d(0);
  const other = otherSide && otherSide.gt(0) ? otherSide : d(0);
  const cap = other.gte(depth.div(2)) ? depth : other;
  return { depth, cap, price: usablePrice, basis: "balances", tokenSideUsd: tokenSide, otherSideUsd: otherSide };
}

interface PoolDepthV3 {
  /** Depth D used in D·V / (D + V). */
  depth: Decimal;
  /** The most that can be taken out, whatever the size of the sale. */
  cap: Decimal;
  /** Reserves (both sides) of the pools that count. */
  reserve: Decimal;
  /** Reserves (both sides) of pools left out because they did not trade in 24h. */
  ignoredReserve: Decimal;
  counted: number;
  /**
   * The token's price in the counted pool that traded the most in 24h ÷ the paper price. That pool
   * sets the market; a thin or one-sided pool can sit far from it. 1 when that pool's price is not
   * known, and for a quiet token, whose pools' prices are as stale as their last trade.
   */
  priceRatio: Decimal;
  /** True when no pool traded in 24h and the pools count anyway because one traded recently. */
  quiet: boolean;
  /** How many counted pools had their balances read (not concentrated, not reserve-only). */
  fromBalances: number;
}

/** Whether `p` is among the pools that count toward depth. */
function countsTowardDepthV3(p: PoolInput, pools: PoolInput[], quietDays?: number | null): boolean {
  if (!(parseNum(p.reserveUsd)?.gt(0) ?? false)) return false;
  if (pools.some((x) => isActivePool(x) && (parseNum(x.reserveUsd)?.gt(0) ?? false))) return isActivePool(p);
  return quietDays !== null && quietDays !== undefined && quietDays <= V3_QUIET_DAYS_MAX;
}

/**
 * Depth for selling `mint` from its pools. Pools that traded in the last 24 hours count. When
 * none did, all pools count if the largest one traded within V3_QUIET_DAYS_MAX days (`quietDays`),
 * otherwise none does. Null when no pool reports a reserve.
 */
function poolDepthV3(pools: PoolInput[], mint: string, paperPrice: Decimal.Value | null, quietDays?: number | null): PoolDepthV3 | null {
  const valid = pools.filter((p) => parseNum(p.reserveUsd)?.gt(0));
  if (valid.length === 0) return null;
  const quiet = !valid.some(isActivePool);
  const paper = paperPrice !== null ? d(paperPrice) : null;
  let depth = d(0);
  let cap = d(0);
  let reserve = d(0);
  let ignored = d(0);
  let ratio = d(1);
  let topVolume: Decimal | null = null;
  let counted = 0;
  let fromBalances = 0;
  for (const p of valid) {
    const r = parseNum(p.reserveUsd)!;
    const t = countsTowardDepthV3(p, valid, quietDays) ? poolTermsV3(p, mint) : null;
    if (!t) {
      ignored = ignored.add(r);
      continue;
    }
    depth = depth.add(t.depth);
    cap = cap.add(t.cap);
    reserve = reserve.add(r);
    const volume = parseNum(p.volume24hUsd) ?? d(0);
    if (t.depth.gt(0) && (topVolume === null || volume.gt(topVolume))) {
      topVolume = volume;
      ratio = t.price && paper && paper.gt(0) ? t.price.div(paper) : d(1);
    }
    counted++;
    if (t.basis === "balances") fromBalances++;
  }
  const isQuiet = quiet && counted > 0;
  return { depth, cap, reserve, ignoredReserve: ignored, counted, priceRatio: isQuiet ? d(1) : ratio, quiet: isQuiet, fromBalances };
}

const days = (n: number) => (n < 1.5 ? "about a day" : `about ${Math.round(n)} days`);

/**
 * Exit value for one token from CoinGecko data alone (model v3, frozen).
 *  - Pools given (the wallet's largest tokens): depth from the pools, position valued at the
 *    pools' own price.
 *  - `light` given (the next tokens): depth from the wallet-level reserve, fresh price, and $0
 *    when the token had no volume in 24h.
 *  - Neither: depth from the wallet-level reserve.
 */
export function evaluateTokenV3(t: TokenInput, fee: number = DEFAULT_FEE): TokenExit {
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
    volume24hUsd: t.pools ? totalPoolVolume(t.pools) : (parseNum(t.light?.volume24hUsd)?.toNumber() ?? null),
    mainPoolDex: null,
    lowConfidence: false,
    fee: null,
    feeMeasured: false,
    depthFromTrades: 0,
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

  let D: Decimal | null = null;
  let cap: Decimal | null = null;
  let R: Decimal | null = null;
  let ratio = d(1);
  let level: ConfidenceLevel = "estimated";
  let source: TokenExit["reserveSource"] = null;
  let main: PoolInput | null = null;
  let quiet = false;
  const quietDays = t.quietDays ?? null;
  const pd = t.pools && t.pools.length > 0 ? poolDepthV3(t.pools, t.address, price, quietDays) : null;
  if (pd) {
    base.ignoredReserveUsd = pd.ignoredReserve.toNumber();
    if (pd.counted === 0) {
      // Every pool has gone quiet and the largest has not traded for weeks (or the date is not
      // known). In the accuracy study most such positions could not be sold at all.
      base.quietDays = quietDays !== null && Number.isFinite(quietDays) ? quietDays : null;
      const since =
        quietDays === null
          ? "When they last traded is not known yet."
          : Number.isFinite(quietDays)
            ? `The largest pool last traded ${days(quietDays)} ago.`
            : "The largest pool shows no trade in the last 60 days.";
      base.flags.push(
        flag(
          "no_trades",
          "No trades in 24h",
          "danger",
          `None of this token's pools traded in the last 24 hours. ${since} Reserves nobody trades against are often stale, so the estimate counts it as $0; a live quote replaces that when Jupiter can route the sale.`,
          [{ label: "Reserves reported by pools with no trades", value: `$${pd.ignoredReserve.toFixed(2)}` }],
        ),
      );
      return { ...base, haircut: 1, priceImpact: 1 };
    }
    D = pd.depth;
    cap = pd.cap;
    R = pd.reserve;
    ratio = pd.priceRatio;
    quiet = pd.quiet;
    level = "pool";
    source = pd.fromBalances > 0 ? "pool_balances" : "token_pools.reserve_in_usd";
    main = mainPool(t.pools!.filter((p) => countsTowardDepthV3(p, t.pools!, quietDays)));
  } else {
    const lightVolume = parseNum(t.light?.volume24hUsd);
    if (t.light && lightVolume && lightVolume.lte(0)) {
      base.flags.push(
        flag(
          "no_trades",
          "No trades in 24h",
          "danger",
          "CoinGecko reports no trading volume for this token in the last 24 hours. Reserves nobody trades against are often stale, so the estimate counts it as $0.",
          [{ label: "24h volume (CoinGecko)", value: "$0" }],
        ),
      );
      return { ...base, haircut: 1, priceImpact: 1 };
    }
    // total_reserve_in_usd is the token's own side of its pools, so it already is a one-sided depth.
    const r1 = parseNum(t.totalReserveUsd);
    if (r1 && r1.gt(0)) {
      D = r1;
      cap = r1;
      R = r1;
      source = "wallet_balances.total_reserve_in_usd";
      const fresh = parseNum(t.light?.priceUsd);
      if (fresh && fresh.gt(0)) ratio = fresh.div(price);
    }
  }

  if (!D || !cap || !R || D.lte(0)) {
    base.flags.push(flag("no_liquidity", "No liquidity", "danger", "No pool reserves were found for this token, so its exit value is $0."));
    return { ...base, haircut: 1, priceImpact: 1 };
  }

  // The position is valued at the most-traded pool's price, which is fresher than the wallet's price_usd.
  const poolValue = V.mul(ratio);
  const res = depthExit(poolValue, D, cap, fee);
  const concentrated = !!main && V3_CONCENTRATED.has(main.dex);
  const lowConfidence = concentrated || quiet;
  const out: TokenExit = {
    ...base,
    exitValue: res.exitValue,
    estimatedExitValue: res.exitValue,
    priceImpact: res.priceImpact,
    haircut: d(1).sub(d(res.exitValue).div(V)).toNumber(),
    level,
    depthUsd: D.toNumber(),
    depthCapUsd: cap.toNumber(),
    reserveUsd: R.toNumber(),
    reserveSource: source,
    poolValueUsd: poolValue.toNumber(),
    quietDays: quiet ? quietDays : null,
    mainPoolDex: main?.dex ?? null,
    lowConfidence,
  };
  if (quiet) {
    out.flags.push(
      flag(
        "no_trades",
        "No trades in 24h",
        "warn",
        `None of this token's pools traded in the last 24 hours; the largest last traded ${days(quietDays ?? 0)} ago. The estimate uses the balances the pools report, which no trade has tested since. In the accuracy study such estimates were usually too high; prefer the live quote.`,
        [{ label: "Days since the largest pool traded", value: (quietDays ?? 0).toFixed(1) }],
      ),
    );
  }
  if (concentrated) {
    out.flags.push(
      flag("low_confidence", "Low confidence", "info", `The main pool is on ${main!.dex}, a concentrated-liquidity DEX. The model adjusts for it, but its error is larger there; prefer the live quote.`, [
        { label: "Main pool", value: main!.name || main!.address },
      ]),
    );
  }
  return out;
}
