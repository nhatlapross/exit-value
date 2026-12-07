/**
 * Exit Value model v10 (pure, no network). Constant-product approximation:
 *   grossOut = min(D·V′ / (D + V′), cap), exitValue = grossOut·(1 − f)
 * D is what the pools that traded in the last 24 hours hold of the token (for concentrated
 * liquidity: the depth measured from the pool's own trades; for pump.fun curves: virtual SOL
 * reserves, with spent curves excluded), V′ is the position valued at the price of the pool that
 * traded the most, and f is the fee measured from trades (or the curve's published fee). Every
 * pool figure is brought up to date with the market price of the pool's other token.
 * See README "How the numbers are calculated". Earlier versions are kept in ./model-v1 to -v9.
 */
import Decimal from "decimal.js";
import { fitFee, usableFit } from "./trades";
import type { ConfidenceLevel, ExitResult, Flag, HolderInput, PoolInput, TokenExit, TokenInput, WalletTotals } from "./types";

export const DEFAULT_FEE = 0.003;

/** How many of a wallet's largest tokens get pool data (level 2); the rest use the wallet-level reserve. */
export const DEEP_TOKENS = 40;

/** SOL (native + wrapped), USDC, USDT. Exit value = paper value. */
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
const NATIVE_SOL = "11111111111111111111111111111111";
/** A market price further than this from the wallet's own price is not trusted for a base asset. */
export const BASE_PRICE_MAX_GAP = 0.1;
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

/** A pool counts toward depth only if it traded in the last 24 hours; reserves nobody trades against are often stale. */
export function isActivePool(p: PoolInput): boolean {
  return p.transactions24h > 0 || (parseNum(p.volume24hUsd)?.gt(0) ?? false);
}

/**
 * Concentrated-liquidity pools keep their liquidity near the current price: a small sale meets
 * more depth than the pool's size suggests, and a large sale runs out of it sooner. Their depth
 * is measured from their trades (./trades) and a sale takes out at most what the pool holds on
 * the other side. The two constants below are the fallback from model v2 for a pool whose trades
 * or balances are not known: CL_NEAR_PRICE × half its reserve as depth, CL_USABLE × half as cap.
 */
export const CL_USABLE = 0.4;
export const CL_NEAR_PRICE = 1.6;
/** A depth fitted from trades is not believed beyond this many times half the pool's reserve (a guard against a noisy fit). */
export const FIT_MAX_CONCENTRATION = 100;

/**
 * When no pool traded in 24h, the token is still valued if its largest pool traded within this
 * many days. The second accuracy study set it to 14. Over the three samples of rounds two and
 * three, 22 of the 26 quiet positions whose largest pool had traded 14 to 30 days before could
 * still be sold, at about the estimate; past 30 days most could not be sold at all.
 */
export const QUIET_DAYS_MAX = 30;

/**
 * A quiet token's estimate rests on balances no trade has tested. The fourth study had three
 * positions in pools of worthless tokens paired with each other that reported billions in
 * reserves; without a limit the model valued them at $4.5 billion in total, and none could be
 * sold. What the pool traded lately does not lift the limit: two more such pools in the same
 * wallet showed millions of dollars of volume within the month and had no route at any size
 * either. Models v6 and v7 therefore believed a quiet token up to this many dollars in all.
 *
 * The sixth study showed what that costs: a position quiet for a day and a half, in a Raydium
 * pool holding $112,000 of SOL, sold for $41,372 and was estimated at $4,985 (v5: $38,340).
 * Across all eight samples the limit bound on five positions: the three above, whose pools held
 * nothing but unpriced tokens, and two real ones whose pools held SOL, which sold for $5,667 and
 * $41,372. So since v8 a quiet token is believed up to this many dollars, or up to what its
 * pools hold of SOL, USDC, USDT and priced tokens when that is more: what they hold of tokens
 * without a market price only counts as far as it brings the total to this amount. When the
 * market prices were not looked up, the whole estimate is limited as before.
 */
export const QUIET_UNTESTED_MAX_USD = 5000;

/**
 * A sale takes the pool's other token out of it, and that is worth what the other token sells
 * for. For SOL, USDC, USDT and any token CoinGecko has a market price for, that is its price.
 * For any other token the only price is the one its own pools imply, and two worthless tokens
 * paired with each other price each other at whatever their creator trades them at. So what a
 * token's pools hold of tokens without a market price counts only up to UNLISTED_SIDE_MAX_RATIO
 * times what they hold of priced tokens, and up to this many dollars when that is less.
 * On 5 Dec 2026 a wallet held two tokens named like USDT whose common pool reported $434 million
 * of reserves and $193 million of volume in 24 hours. Model v6 valued each position at $61.8
 * million; each token's pools against USDC held $0.20. Trading volume cannot tell such a pool
 * from a real one; what the token's pools hold of priced tokens can.
 * In the seven samples opened before this rule (2,168 positions) it changes no estimate.
 * Two stricter rules were tried and dropped, because each moved a few dozen large positions and
 * more of them away from the sale than toward it: a flat limit, and counting an unpriced token
 * only up to what its own pools hold in SOL, USDC and USDT (docs/data-check.md).
 */
export const UNLISTED_SIDE_MAX_USD = 5000;
export const UNLISTED_SIDE_MAX_RATIO = 3;
/** Tokens whose price is known without asking: what `quotePrices` brings up to date. */
const PRICED_ASSETS = new Set(["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);

/**
 * Days since a pool last traded, from the start times (unix seconds, UTC) of its daily candles
 * that had volume. Infinity when none had.
 */
export function quietDaysFrom(tradedDayStarts: number[], nowMs: number): number {
  if (tradedDayStarts.length === 0) return Infinity;
  return Math.max(0, (nowMs / 1000 - Math.max(...tradedDayStarts)) / 86_400);
}

/**
 * Up to model v8 a token whose largest pool had not traded for more than QUIET_DAYS_MAX days
 * counted as $0, because most such reserves are stale. In the eight samples opened before model
 * v9 that was 214 positions; 134 of them could still be sold, for $37,252 in all.
 *
 * A pool nobody has traded with holds exactly what it held, so the token's largest holders
 * (CoinGecko top_holders) say whether a pool's report is still true: some account must hold the
 * token balance the pool reports. A holder counts for a pool when it holds the same balance,
 * within this tolerance; or when it is the pool's own address and holds at least that much (a
 * pump.fun curve holds the tokens it has not put up for sale yet as well). One holder confirms
 * one pool, the one with the least on its other side when several report the same balance, or
 * one DEX's pools together when it holds their sum (a DEX's authority holds all its pools).
 *
 * The tie rule is not a detail. In the third study one wallet held three tokens, each with a
 * PumpSwap pool reporting $95,000 to $216,000 of SOL and the same token balance, to the token,
 * as a Meteora pool of the same token that held no SOL at all. The holders showed one account
 * with that balance, Meteora's. Nothing of the three positions could be sold at any size.
 *
 * Since v9 such a token counts its constant-product pools against SOL, USDC or USDT that a
 * holder confirms, up to QUIET_UNTESTED_MAX_USD in all. Concentrated-liquidity pools stay out:
 * where their liquidity sits cannot be read from balances, and a long-quiet pool has no trades
 * to measure it from. On the 214 positions this values 124, of which 104 sold: the median error
 * of those 104 is 2.3%, and the 20 that could not be sold get $517 in all (docs/data-check.md).
 * The validation sample collected afterwards had 23 such positions, 22 of which sold for $10,730:
 * v9 valued 21, the 20 of them that sold at a median of 1.2% from the estimate, and gave $19 to
 * the one that could not be sold.
 */
export const HELD_BALANCE_TOLERANCE = 1e-4;

const tokenBalanceOf = (p: PoolInput, mint: string): number => {
  const raw = p.baseToken === mint ? p.sides?.baseBalance : p.quoteToken === mint ? p.sides?.quoteBalance : null;
  const n = raw === null || raw === undefined ? NaN : Number(raw);
  return Number.isFinite(n) ? n : 0;
};
const otherSideUsdOf = (p: PoolInput, mint: string): number => Number(p.baseToken === mint ? p.sides?.quoteUsd : p.sides?.baseUsd) || 0;
const otherMintOf = (p: PoolInput, mint: string): string | undefined => (p.baseToken === mint ? p.quoteToken : p.quoteToken === mint ? p.baseToken : undefined);

/** The pools of `mint` whose reported token balance one of `holders` holds (see HELD_BALANCE_TOLERANCE). */
export function heldPools(pools: PoolInput[], mint: string, holders: HolderInput[]): Set<string> {
  const hs = holders.map((h) => ({ address: h.address, amount: Number(h.amount) })).filter((h) => h.amount > 0);
  const live = pools.map((p) => ({ p, balance: tokenBalanceOf(p, mint) })).filter((x) => x.balance > 0);
  const same = (amount: number, balance: number) => Math.abs(amount - balance) <= HELD_BALANCE_TOLERANCE * balance;
  const held = new Set<string>();
  const used = new Set<number>();
  // The pool's own address among the holders, with at least the balance it reports.
  for (const { p, balance } of live) {
    const i = hs.findIndex((h) => h.address === p.address);
    if (i >= 0 && hs[i].amount >= balance * (1 - HELD_BALANCE_TOLERANCE)) {
      held.add(p.address);
      used.add(i);
    }
  }
  // A holder with the same balance. Pools that report the same one cannot all hold it: the pool with the least on its other side takes it.
  for (const { p, balance } of [...live].sort((a, b) => otherSideUsdOf(a.p, mint) - otherSideUsdOf(b.p, mint))) {
    if (held.has(p.address)) continue;
    const i = hs.findIndex((h, k) => !used.has(k) && same(h.amount, balance));
    if (i < 0) continue;
    held.add(p.address);
    used.add(i);
  }
  // A holder with the balances of one DEX's pools together.
  const byDex = new Map<string, { p: PoolInput; balance: number }[]>();
  for (const x of live) byDex.set(x.p.dex, [...(byDex.get(x.p.dex) ?? []), x]);
  for (const group of byDex.values()) {
    if (group.length < 2 || group.every((x) => held.has(x.p.address))) continue;
    const total = group.reduce((t, x) => t + x.balance, 0);
    const i = hs.findIndex((h, k) => !used.has(k) && same(h.amount, total));
    if (i < 0) continue;
    for (const x of group) held.add(x.p.address);
    used.add(i);
  }
  return held;
}

/**
 * The pools that count for a token whose largest pool last traded more than QUIET_DAYS_MAX days
 * ago: constant-product pools against SOL, USDC or USDT whose balance a holder confirms.
 */
export function longQuietPools(pools: PoolInput[], mint: string, holders: HolderInput[]): Set<string> {
  const held = heldPools(pools, mint, holders);
  return new Set(pools.filter((p) => held.has(p.address) && !CONCENTRATED_DEXES.has(p.dex) && BASE_ASSET_MINTS.has(otherMintOf(p, mint) ?? "")).map((p) => p.address));
}

/** How many of a wallet's largest tokens get their pools' recent trades looked up (depth and fee from trades). */
export const TRADE_TOKENS = 40;

/**
 * After the deep tokens, this many more get CoinGecko's multi-token call (24h volume, fresh
 * price). 160 covers every token a report analyses (200): without the volume, a token that no
 * longer trades keeps whatever reserve the wallet endpoint reports for it.
 */
export const LIGHT_TOKENS = 160;

/** Fresh USD prices of pool quote tokens, by mint (TokenInput.quotePrices). */
export type QuotePrices = Record<string, string | number | null>;

/**
 * pump.fun's bonding curve is a constant product over virtual reserves: it starts with 30 SOL
 * and 1,073,000,000 tokens that are not there, of which 793,100,000 tokens are for sale. So the
 * curve trades as if it held 30 SOL and 279,900,000 tokens more than it reports. The recorded
 * curves confirm it: (30 + SOL) / (279.9M + tokens) is the reported price to within 0.3% in the
 * median (docs/data-check.md). Its fee is added on top of the trade, so a fit over trade prices
 * measures none: the published 1.25% is used.
 */
export const PUMP_CURVE_DEX = "pump-fun";
export const PUMP_VIRTUAL_SOL = 30;
export const PUMP_VIRTUAL_TOKENS = 279_900_000;
export const PUMP_CURVE_FEE = 0.0125;
/** Where a pump.fun coin trades once its curve has completed. */
export const PUMP_MIGRATION_DEX = "pumpswap";

const hasReserve = (p: PoolInput) => parseNum(p.reserveUsd)?.gt(0) ?? false;

/**
 * pump.fun pools that hold nothing a holder of `mint` can sell into:
 *  - another coin's curve that is priced in this token: selling into it buys that coin;
 *  - the token's own curve (the one against SOL) once the token has a PumpSwap pool and the curve
 *    had no trade in 24 hours: it has completed, and what it still reports is its state before.
 */
export function isSpentCurve(p: PoolInput, mint: string, pools: PoolInput[]): boolean {
  if (p.dex !== PUMP_CURVE_DEX) return false;
  if (!!p.baseToken && p.baseToken !== mint && p.quoteToken === mint) return true;
  const other = p.baseToken === mint ? p.quoteToken : undefined;
  return other === WRAPPED_SOL && !isActivePool(p) && pools.some((x) => x.dex === PUMP_MIGRATION_DEX && hasReserve(x));
}

/** The pools that can be exit liquidity for `mint`: all of them but the spent pump.fun curves. */
export function exitPools(pools: PoolInput[], mint: string): PoolInput[] {
  return pools.filter((p) => !isSpentCurve(p, mint, pools));
}

export interface PoolTerms {
  /** Depth this pool adds to D. */
  depth: Decimal;
  /** The most a sale can take out of this pool. */
  cap: Decimal;
  /** The token's USD price in this pool, brought up to date; null when the pool's balances are unknown. */
  price: Decimal | null;
  /** What the depth was read from. */
  basis: "balances" | "trades" | "concentrated" | "reserve" | "curve";
  /** USD value of what the pool holds of the token, and of the other side (balances only), up to date. */
  tokenSideUsd: Decimal | null;
  otherSideUsd: Decimal | null;
  /**
   * Fresh price of the pool's other token ÷ the price the pool's own figures were computed with.
   * 1 when either is unknown. Far from 1 only for pools that have not traded for a while.
   */
  reprice: Decimal;
  /** The fee fitted from this pool's trades, when the fit is usable; a pump.fun curve's published fee. */
  fee: number | null;
}

/**
 * One pool's contribution to selling `mint`.
 *  - Concentrated liquidity: depth from the pool's own trades when a usable fit exists, else a
 *    fixed share of half the reported reserve. A sale takes out at most what the pool holds on
 *    the other side (that is the liquidity below the current price).
 *  - Any other pool with known balances: depth is what the pool holds of the token, at the pool's
 *    own price (for a constant-product pool that is exactly its depth; for a bonding curve it is
 *    close to the curve's virtual depth). If the pool holds less than half as much on the other
 *    side, a sale can take out at most that other side.
 *  - A pump.fun curve against SOL with known balances (`curves`, model v10 on): depth is its
 *    virtual SOL reserve, the price follows from the virtual reserves, a sale takes out at most
 *    the SOL it really holds, and the fee is the curve's own.
 *  - Balances unknown: half the reported reserve, as in model v2.
 * A pool's USD figures are as old as its last trade, so all of them are multiplied by `reprice`.
 */
export function poolTerms(p: PoolInput, mint: string, fresh?: QuotePrices | null, curves = true): PoolTerms | null {
  const r = parseNum(p.reserveUsd);
  if (!r || r.lte(0)) return null;
  const sd = p.sides;
  const isBase = p.baseToken === mint;
  const isQuote = !isBase && p.quoteToken === mint;
  const oriented = !!sd && (isBase || isQuote);
  const otherMint = isBase ? p.quoteToken : p.baseToken;
  const otherPrice = oriented ? parseNum(isBase ? sd!.quotePriceUsd : sd!.basePriceUsd) : null;
  const freshOther = fresh && otherMint ? parseNum(fresh[otherMint]) : null;
  const g = otherPrice && otherPrice.gt(0) && freshOther && freshOther.gt(0) ? freshOther.div(otherPrice) : d(1);
  const rawPrice = oriented ? parseNum(isBase ? sd!.basePriceUsd : sd!.quotePriceUsd) : null;
  const rawToken = oriented ? parseNum(isBase ? sd!.baseUsd : sd!.quoteUsd) : null;
  const rawOther = oriented ? parseNum(isBase ? sd!.quoteUsd : sd!.baseUsd) : null;
  const price = rawPrice && rawPrice.gt(0) ? rawPrice.mul(g) : null;
  const tokenSide = rawToken ? rawToken.mul(g) : null;
  const otherSide = rawOther ? rawOther.mul(g) : null;
  const half = r.div(2).mul(g);
  const fit = usableFit(p.tradeFit) ? p.tradeFit : null;
  const fee = fit ? fitFee(fit) : null;
  if (CONCENTRATED_DEXES.has(p.dex)) {
    return {
      depth: fit ? Decimal.min(fit.depthUsd, half.mul(FIT_MAX_CONCENTRATION)) : half.mul(CL_NEAR_PRICE),
      cap: otherSide ? Decimal.max(otherSide, 0) : half.mul(CL_USABLE),
      price,
      basis: fit ? "trades" : "concentrated",
      tokenSideUsd: tokenSide,
      otherSideUsd: otherSide,
      reprice: g,
      fee,
    };
  }
  if (!oriented) return { depth: half, cap: half, price: null, basis: "reserve", tokenSideUsd: null, otherSideUsd: null, reprice: g, fee };
  if (curves && p.dex === PUMP_CURVE_DEX && otherMint === WRAPPED_SOL && otherPrice && otherPrice.gt(0)) {
    const tokens = parseNum(isBase ? sd!.baseBalance : sd!.quoteBalance);
    const sol = parseNum(isBase ? sd!.quoteBalance : sd!.baseBalance);
    if (tokens && tokens.gt(0) && sol && sol.gte(0)) {
      const solPrice = otherPrice.mul(g);
      const virtualDepth = sol.add(PUMP_VIRTUAL_SOL).mul(solPrice);
      return {
        depth: virtualDepth,
        cap: sol.mul(solPrice),
        price: virtualDepth.div(tokens.add(PUMP_VIRTUAL_TOKENS)),
        basis: "curve",
        tokenSideUsd: tokenSide,
        otherSideUsd: otherSide,
        reprice: g,
        fee: PUMP_CURVE_FEE,
      };
    }
  }
  const depth = tokenSide && tokenSide.gt(0) ? tokenSide : d(0);
  const other = otherSide && otherSide.gt(0) ? otherSide : d(0);
  const cap = other.gte(depth.div(2)) ? depth : other;
  return { depth, cap, price, basis: "balances", tokenSideUsd: tokenSide, otherSideUsd: otherSide, reprice: g, fee };
}

export interface PoolDepth {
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
   * What the paper value is multiplied by before it is sold. Pools traded in 24h: the token's
   * price in the counted pool that traded the most ÷ the paper price (that pool sets the market;
   * a thin or one-sided pool can sit far from it). Quiet token: the paper price is kept, brought
   * up to date with the price of the largest pool's other token.
   */
  priceRatio: Decimal;
  /** True when no pool traded in 24h and the pools count anyway because one traded recently. */
  quiet: boolean;
  /** How many counted pools had their balances read (not concentrated, not reserve-only). */
  fromBalances: number;
  /** How many counted pools had their depth measured from trades. */
  fromTrades: number;
  /** Depth-weighted fee of the counted pools that have one (a usable trade fit, or a curve's own fee); null when none has. */
  fee: Decimal | null;
  /** True when at least one of those fees was measured from trades. */
  feeFromTrades: boolean;
  /** How many counted pools are pump.fun curves read through their virtual reserves. */
  fromCurves: number;
  /** True when a quiet token's `cap` is the limit on untested balances, not what the pools would allow. */
  quietLimited: boolean;
  /**
   * What the counted pools hold on their other side in tokens without a market price, as the
   * pools report it. Zero when the market prices of the other tokens were not looked up.
   */
  unlistedCap: Decimal;
  /** How much of `unlistedCap` is in `cap`. */
  unlistedCounted: Decimal;
  /** True when `unlistedCounted` is less than `unlistedCap`. */
  unlistedLimited: boolean;
  /** True when the largest pool last traded more than QUIET_DAYS_MAX days ago and only pools a holder confirms count. */
  heldOnly: boolean;
}

/**
 * Whether `p` is among the pools that count toward depth. `held` is longQuietPools() for a token
 * whose holders were looked up: past QUIET_DAYS_MAX days only those pools count.
 */
export function countsTowardDepth(p: PoolInput, pools: PoolInput[], quietDays?: number | null, held?: ReadonlySet<string> | null): boolean {
  if (!(parseNum(p.reserveUsd)?.gt(0) ?? false)) return false;
  if (pools.some((x) => isActivePool(x) && (parseNum(x.reserveUsd)?.gt(0) ?? false))) return isActivePool(p);
  if (quietDays === null || quietDays === undefined) return false;
  if (quietDays <= QUIET_DAYS_MAX) return true;
  return Number.isFinite(quietDays) && !!held && held.has(p.address);
}

/**
 * The pools whose trades are worth looking up for a token: the largest pool that traded in 24h
 * (its trades give the fee), and the second largest when it is concentrated liquidity (its depth
 * cannot be read from balances). None for a token whose pools all went quiet.
 */
export function tradeLookupPools(pools: PoolInput[]): PoolInput[] {
  const active = pools
    .filter((p) => (parseNum(p.reserveUsd)?.gt(0) ?? false) && isActivePool(p))
    .sort((a, b) => parseNum(b.reserveUsd)!.cmp(parseNum(a.reserveUsd)!));
  const out = active.slice(0, 1);
  if (active[1] && CONCENTRATED_DEXES.has(active[1].dex)) out.push(active[1]);
  return out;
}

/**
 * Depth for selling `mint` from its pools. Pools that traded in the last 24 hours count. When
 * none did, all pools count if the largest one traded within QUIET_DAYS_MAX days (`quietDays`),
 * otherwise none does. A quiet token pays at most `quietMax` (QUIET_UNTESTED_MAX_USD; Infinity
 * for the models before v6), or what its pools hold of priced tokens when that is more; always
 * at most `quietMax` when `listed` is unknown, or when `quietLimitsAll` is set (models v6 and
 * v7). Past QUIET_DAYS_MAX days only the pools in `held` count, and at most `quietMax` in all.
 * Spent pump.fun curves (isSpentCurve) are left out first, unless `curves` is off.
 * Null when no pool that is left reports a reserve.
 */
export function poolDepth(
  pools: PoolInput[],
  mint: string,
  paperPrice: Decimal.Value | null,
  quietDays?: number | null,
  fresh?: QuotePrices | null,
  quietMax: number = QUIET_UNTESTED_MAX_USD,
  /**
   * The pools' other tokens that have a CoinGecko market price (SOL, USDC and USDT need not be
   * listed). Null or undefined when that was not looked up: the limit on other tokens without a
   * market price is then not applied.
   */
  listed?: ReadonlySet<string> | null,
  /** Models v6 and v7: a quiet token pays at most `quietMax` in all, whatever its pools hold. */
  quietLimitsAll = false,
  /** longQuietPools() when the token's holders were looked up; null or undefined otherwise. */
  held?: ReadonlySet<string> | null,
  /** False for the models before v10: a pump.fun curve is read like any other pool. */
  curves = true,
): PoolDepth | null {
  const usable = curves ? exitPools(pools, mint) : pools;
  const valid = usable.filter(hasReserve);
  if (valid.length === 0) return null;
  const quiet = !valid.some(isActivePool);
  const paper = paperPrice !== null ? d(paperPrice) : null;
  let depth = d(0);
  let cap = d(0);
  let unlistedCap = d(0);
  let reserve = d(0);
  // Spent curves are left out before anything else: they count neither as pools nor as trades.
  let ignored = usable.length < pools.length ? pools.filter((p) => !usable.includes(p) && hasReserve(p)).reduce((sum, p) => sum.add(parseNum(p.reserveUsd)!), d(0)) : d(0);
  let ratio = d(1);
  let topVolume: Decimal | null = null;
  let largest: Decimal | null = null;
  let largestReprice = d(1);
  let largestCurvePrice: Decimal | null = null;
  let fromCurves = 0;
  let feeFromTrades = false;
  let counted = 0;
  let fromBalances = 0;
  let fromTrades = 0;
  let feeWeight = d(0);
  let feeSum = d(0);
  for (const p of valid) {
    const r = parseNum(p.reserveUsd)!;
    // A quiet token has no recent trades to fit; a fit left on its pools is ignored.
    const t = countsTowardDepth(p, valid, quietDays, held) ? poolTerms(quiet ? { ...p, tradeFit: null } : p, mint, fresh, curves) : null;
    if (!t) {
      ignored = ignored.add(r);
      continue;
    }
    depth = depth.add(t.depth);
    const other = p.baseToken === mint ? p.quoteToken : p.quoteToken === mint ? p.baseToken : undefined;
    if (!listed || (!!other && (PRICED_ASSETS.has(other) || listed.has(other)))) cap = cap.add(t.cap);
    else unlistedCap = unlistedCap.add(t.cap);
    reserve = reserve.add(r);
    const volume = parseNum(p.volume24hUsd) ?? d(0);
    if (t.depth.gt(0) && (topVolume === null || volume.gt(topVolume))) {
      topVolume = volume;
      ratio = t.price && paper && paper.gt(0) ? t.price.div(paper) : d(1);
    }
    if (largest === null || r.gt(largest)) {
      largest = r;
      largestReprice = t.reprice;
      largestCurvePrice = t.basis === "curve" ? t.price : null;
    }
    if (t.fee !== null) {
      feeWeight = feeWeight.add(t.depth);
      feeSum = feeSum.add(t.depth.mul(t.fee));
      if (t.basis !== "curve") feeFromTrades = true;
    }
    counted++;
    if (t.basis === "curve") fromCurves++;
    if (t.basis === "balances" || t.basis === "curve") fromBalances++;
    if (t.basis === "trades") fromTrades++;
  }
  const isQuiet = quiet && counted > 0;
  const limitQuiet = isQuiet && Number.isFinite(quietMax);
  // Without the market prices nothing tells a pool of SOL from a pool of fiction: limit the whole token.
  // Nor does a holder's balance say what a pool that has not traded for a month would pay beyond that amount.
  const heldOnly = isQuiet && quietDays !== null && quietDays !== undefined && quietDays > QUIET_DAYS_MAX;
  const limitAll = limitQuiet && (quietLimitsAll || !listed || heldOnly);
  // Here `cap` is the priced side. The unpriced side counts up to a multiple of it, or the fixed
  // amount; for a quiet token, whose balances no trade has tested, only as far as `quietMax` in all.
  const allowance = limitQuiet && !limitAll ? Decimal.max(d(quietMax).sub(cap), 0) : Decimal.max(cap.mul(UNLISTED_SIDE_MAX_RATIO), UNLISTED_SIDE_MAX_USD);
  const unlistedCounted = Decimal.min(unlistedCap, allowance);
  cap = cap.add(unlistedCounted);
  const quietLimited = limitAll && cap.gt(quietMax);
  if (quietLimited) cap = d(quietMax);
  return {
    depth,
    cap,
    reserve,
    ignoredReserve: ignored,
    counted,
    // A quiet token keeps the wallet's price, brought up to date. A curve's state says its price exactly.
    priceRatio: isQuiet ? (largestCurvePrice && paper && paper.gt(0) ? largestCurvePrice.div(paper) : largestReprice) : ratio,
    quiet: isQuiet,
    fromBalances,
    fromTrades,
    fee: feeWeight.gt(0) ? feeSum.div(feeWeight) : null,
    feeFromTrades,
    fromCurves,
    quietLimited,
    unlistedCap,
    unlistedCounted,
    unlistedLimited: unlistedCounted.lt(unlistedCap),
    heldOnly,
  };
}

/** Selling V USD into depth D, never receiving more than `cap` before fees. With cap = D this is cpmmExit. */
export function depthExit(V: Decimal.Value, D: Decimal.Value, cap: Decimal.Value, fee: Decimal.Value = DEFAULT_FEE): ExitResult {
  const v = d(V);
  const depth = d(D);
  if (v.lte(0)) return { grossOut: 0, exitValue: 0, priceImpact: 0, haircut: 0 };
  if (depth.lte(0)) return { grossOut: 0, exitValue: 0, priceImpact: 1, haircut: 1 };
  const grossOut = Decimal.min(depth.mul(v).div(depth.add(v)), d(cap));
  const exitValue = grossOut.mul(d(1).sub(fee));
  return {
    grossOut: grossOut.toNumber(),
    exitValue: exitValue.toNumber(),
    priceImpact: d(1).sub(grossOut.div(v)).toNumber(),
    haircut: d(1).sub(exitValue.div(v)).toNumber(),
  };
}

const days = (n: number) => (n < 1.5 ? "about a day" : `about ${Math.round(n)} days`);

/**
 * Exit value for one token from CoinGecko data alone.
 *  - Pools given (the wallet's largest tokens): depth from the pools, position valued at the
 *    pools' own price.
 *  - `light` given (the next tokens): depth from the wallet-level reserve, fresh price, and $0
 *    when the token had no volume in 24h.
 *  - Neither: depth from the wallet-level reserve.
 */
export function evaluateToken(t: TokenInput, fee: number = DEFAULT_FEE, quietMax: number = QUIET_UNTESTED_MAX_USD, quietLimitsAll = false, curves = true): TokenExit {
  const price = parseNum(t.priceUsd);
  const value = parseNum(t.valueUsd);
  const pools = t.pools && curves ? exitPools(t.pools, t.address) : t.pools;
  const base: TokenExit = {
    address: t.address,
    symbol: t.symbol,
    name: t.name,
    balance: t.balance,
    priceUsd: price && price.gt(0) ? price.toNumber() : null,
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
    volume24hUsd: pools ? totalPoolVolume(pools) : (parseNum(t.light?.volume24hUsd)?.toNumber() ?? null),
    mainPoolDex: null,
    lowConfidence: false,
    fee: null,
    feeMeasured: false,
    depthFromTrades: 0,
    flags: [],
  };

  // No price: not counted in paper total, exit value 0.
  if (!price || !price.gt(0) || !value || !value.gt(0)) {
    base.flags.push(flag("no_market", "No price", "warn", "CoinGecko returned no USD price for this token, so it is excluded from the paper total."));
    return base;
  }

  const V = value;
  base.paperValue = V.toNumber();

  if (BASE_ASSET_MINTS.has(t.address)) {
    // The wallet endpoint's price of SOL stayed 2 to 3% behind CoinGecko's own market price for
    // hours during the studies (docs/data-check.md), so a base asset is valued at the market
    // price when the caller has it. Nothing here is modelled: paper and exit value move together.
    const market = parseNum(t.quotePrices?.[t.address === NATIVE_SOL ? WRAPPED_SOL : t.address]);
    const ratio = market && market.gt(0) ? market.div(price) : null;
    if (market && ratio && ratio.sub(1).abs().lte(BASE_PRICE_MAX_GAP)) {
      const v = V.mul(ratio).toNumber();
      return { ...base, priceUsd: market.toNumber(), walletPriceUsd: price.toNumber(), paperValue: v, exitValue: v, estimatedExitValue: v, level: "base" };
    }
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
  let usedFee: Decimal.Value = fee;
  let feeMeasured = false;
  let feeFromCurve = false;
  let fromTrades = 0;
  const held = pools && t.holders ? longQuietPools(pools, t.address, t.holders) : null;
  const pd = pools && pools.length > 0 ? poolDepth(t.pools!, t.address, price, quietDays, t.quotePrices, quietMax, t.listedMints ? new Set(t.listedMints) : null, quietLimitsAll, held, curves) : null;
  if (!pd && t.pools && pools && pools.length < t.pools.length && t.pools.some(hasReserve)) {
    // Every pool with a reserve is a spent pump.fun curve: there is nothing to sell into.
    base.ignoredReserveUsd = t.pools.filter(hasReserve).reduce((sum, p) => sum + parseNum(p.reserveUsd)!.toNumber(), 0);
    base.flags.push(
      flag("no_liquidity", "No liquidity", "danger", "The only pools found for this token are pump.fun curves it cannot be sold into: other coins' curves priced in this token, or its own curve after it completed. Its exit value is counted as $0.", [
        { label: "Reserves those curves report", value: `$${base.ignoredReserveUsd.toFixed(2)}` },
      ]),
    );
    return { ...base, haircut: 1, priceImpact: 1 };
  }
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
          held && quietDays !== null && Number.isFinite(quietDays)
            ? `None of this token's pools traded in the last 24 hours. ${since} After that long a pool counts only when it is a constant-product pool against SOL, USDC or USDT and one of the token's largest holders still holds the token balance it reports. None of them passes, so the estimate counts the token as $0; a live quote replaces that when Jupiter can route the sale.`
            : `None of this token's pools traded in the last 24 hours. ${since} Reserves nobody trades against are often stale, so the estimate counts it as $0; a live quote replaces that when Jupiter can route the sale.`,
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
    fromTrades = pd.fromTrades;
    if (pd.fee) {
      usedFee = pd.fee;
      feeMeasured = pd.feeFromTrades;
      feeFromCurve = !pd.feeFromTrades;
    }
    level = "pool";
    source = pd.fromBalances > 0 ? "pool_balances" : "token_pools.reserve_in_usd";
    main = mainPool(pools!.filter((p) => countsTowardDepth(p, pools!, quietDays, held)));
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
  const res = depthExit(poolValue, D, cap, usedFee);
  const concentrated = !!main && CONCENTRATED_DEXES.has(main.dex);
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
    fee: d(usedFee).toNumber(),
    feeMeasured,
    feeFromCurve,
    depthFromTrades: fromTrades,
  };
  if (quiet) {
    out.flags.push(
      flag(
        "no_trades",
        "No trades in 24h",
        "warn",
        pd?.heldOnly
          ? `None of this token's pools traded in the last 24 hours; the largest last traded ${days(quietDays ?? 0)} ago. After that long most reported reserves are stale, so the estimate counts only the constant-product pools against SOL, USDC or USDT whose token balance one of the token's largest holders still holds (${pd.counted} of ${pools!.length} pools), at today's price of the pools' other token and up to $${quietMax.toLocaleString("en-US")} before the fee. Prefer the live quote.`
          : `None of this token's pools traded in the last 24 hours; the largest last traded ${days(quietDays ?? 0)} ago. The estimate uses the balances the pools report, which no trade has tested since, at today's price of the pools' other token.${
              pd?.quietLimited ? ` Those balances would pay more than untested balances are believed for: the estimate is limited to $${quietMax.toLocaleString("en-US")} before the fee.` : ""
            } Prefer the live quote.`,
        [{ label: "Days since the largest pool traded", value: (quietDays ?? 0).toFixed(1) }, ...(pd?.heldOnly ? [{ label: "Pools a holder confirms", value: `${pd.counted} of ${pools!.length}` }] : [])],
      ),
    );
  }
  if (pd?.unlistedLimited) {
    out.flags.push(
      flag(
        "unpriced_pair",
        "Unpriced pair",
        "warn",
        `Some of this token's pools pair it with tokens CoinGecko has no market price for. A sale there is paid in those tokens, and they are worth what they can be sold for: two worthless tokens paired with each other can report any reserve. ${
          quiet && !pd.quietLimited
            ? `None of the pools traded in 24 hours, so that side of the pools counts only as far as it brings the estimate to $${quietMax.toLocaleString("en-US")} before the fee.`
            : `The estimate counts that side of the pools up to ${UNLISTED_SIDE_MAX_RATIO} times what the pools hold of priced tokens (SOL, USDC, USDT and tokens with a market price), or $${UNLISTED_SIDE_MAX_USD.toLocaleString("en-US")} when that is less.`
        } Prefer the live quote.`,
        [
          { label: "Other side of pools paired with unpriced tokens, as reported", value: `$${pd.unlistedCap.toFixed(2)}` },
          { label: "Counted", value: `$${pd.unlistedCounted.toFixed(2)}` },
        ],
      ),
    );
  }
  if (concentrated) {
    out.flags.push(
      flag("low_confidence", "Low confidence", "info", fromTrades > 0
          ? `The main pool is on ${main!.dex}, a concentrated-liquidity DEX. Its depth is measured from its recent trades, which describes sales of about the size of those trades; a much larger sale can meet less. Prefer the live quote.`
          : `The main pool is on ${main!.dex}, a concentrated-liquidity DEX, and its recent trades were not enough to measure its depth, so a fixed rule is used. Prefer the live quote.`, [
        { label: "Main pool", value: main!.name || main!.address },
      ]),
    );
  }
  return out;
}

/** A live quote more than this far above paper value gets the "Quote above paper" flag. */
export const QUOTE_ABOVE_PAPER_THRESHOLD = 0.05;

/** Replace a token's exit value with a Jupiter live quote (level 3). */
export function applyLiveQuote(t: TokenExit, quoteUsd: number): TokenExit {
  if (t.level === "base" || t.paperValue <= 0) return t;
  const q = Math.max(0, quoteUsd);
  const flags = t.flags.filter((f) => f.code !== "quote_above_paper");
  // A quote above paper value means the executable price is higher than CoinGecko's price_usd.
  // The quote is kept as it is (it is what a sale would pay); the gap is shown, not hidden.
  if (q > t.paperValue * (1 + QUOTE_ABOVE_PAPER_THRESHOLD)) {
    flags.push(
      flag(
        "quote_above_paper",
        "Quote above paper",
        "info",
        "Jupiter quotes more for the full balance than CoinGecko's paper value. The paper price is likely lagging or comes from a different pool; the exit value uses the live quote.",
        [
          { label: "Paper value (CoinGecko value_usd)", value: `$${t.paperValue.toFixed(2)}` },
          { label: "Live quote (Jupiter /order)", value: `$${q.toFixed(2)}` },
        ],
      ),
    );
  }
  return {
    ...t,
    exitValue: q,
    level: "live",
    haircut: t.paperValue > 0 ? 1 - q / t.paperValue : 0,
    flags,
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
