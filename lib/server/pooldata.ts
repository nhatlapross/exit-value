import "server-only";
import { exitPools, isActivePool, parseNum, QUIET_DAYS_MAX, quietDaysFrom, tradeLookupPools, UNLISTED_SIDE_MAX_USD } from "../engine/exit";
import { usableFit, type TradeFit } from "../engine/trades";
import type { HolderInput, PoolInput } from "../engine/types";
import { getListedMints, getPoolSides, getPoolTradedDays, getPoolTradeFit, getQuoteAssetPrices, getTokenPools, getTopHolders, QUOTE_ASSETS, type CgPool } from "./coingecko";

/** Everything the model's pool level needs for one token. */
export interface TokenPoolData {
  pools: CgPool[];
  /** The pools as model inputs, with per-side balances where CoinGecko returned them. */
  inputs: PoolInput[];
  /**
   * Days since the largest pool traded. Looked up only when no pool traded in 24h: undefined
   * when it was not needed, null when the lookup failed.
   */
  quietDays: number | null | undefined;
  /**
   * The token's largest holders. Looked up only when the largest pool last traded more than
   * QUIET_DAYS_MAX days ago: undefined when not needed, null when the lookup failed (the token
   * then counts as $0).
   */
  holders: HolderInput[] | null | undefined;
  /** False when the per-side balances could not be read (the model then uses reported reserves). */
  hasSides: boolean;
  /** Market USD prices of the tokens the pools are quoted in, by mint: SOL, USDC and USDT where a pool has them on its other side. */
  quotePrices: Record<string, string>;
  /**
   * The pools' other tokens (besides SOL, USDC and USDT) that CoinGecko has a market price for.
   * Null when that lookup failed: the model then does not limit what unpriced pairs count for.
   */
  listedMints: string[] | null;
  /** How many pools got a usable depth-and-fee fit from their trades. */
  tradeFits: number;
  /** True when trades were asked for and had not arrived by the deadline; `pending` then settles when they do. */
  tradesLate: boolean;
  pending: Promise<unknown> | null;
}

export interface PoolDataOptions {
  /** Look up recent trades of the pools the model can use them for. */
  trades?: boolean;
  /** Epoch ms after which the trades are no longer waited for (they keep loading into the cache). */
  tradesBy?: number;
}

export function toPoolInput(p: CgPool): PoolInput {
  return {
    address: p.address,
    dex: p.dex,
    name: p.name,
    reserveUsd: p.reserve_in_usd,
    volume24hUsd: p.volume_h24,
    transactions24h: p.transactions_h24,
    createdAt: p.pool_created_at,
    baseToken: p.base_token ?? undefined,
    quoteToken: p.quote_token ?? undefined,
  };
}

/**
 * A token's pools (first page), what each holds on both sides, and, when none of them traded in
 * 24h, when the largest last traded. Throws only when the pool list itself is unavailable.
 */
export async function loadPoolData(mint: string, nowMs: number = Date.now(), opts: PoolDataOptions = {}): Promise<TokenPoolData> {
  return completePoolData(await getTokenPools(mint), mint, nowMs, opts);
}

const LATE = Symbol("late");

/**
 * Adds to a pool list: per-side balances, current prices of the quote tokens, the last-trade
 * lookup for a quiet token (and its largest holders when that was over a month ago) and, when asked, the depth and fee fitted from the largest pools'
 * trades. Calls made in the same tick (a report completing all its tokens at once) share the
 * same few pool-balance and price requests.
 */
export async function completePoolData(pools: CgPool[], mint: string, nowMs: number = Date.now(), opts: PoolDataOptions = {}): Promise<TokenPoolData> {
  const base = pools.map(toPoolInput);
  const withReserve = base.filter((p) => parseNum(p.reserveUsd)?.gt(0));
  // Spent pump.fun curves are no exit liquidity: they do not make a token active, nor are they the pool to date or to fit.
  const usable = exitPools(base, mint).filter((p) => parseNum(p.reserveUsd)?.gt(0));
  const quiet = usable.length > 0 && !usable.some(isActivePool);
  const largest = quiet ? [...usable].sort((a, b) => Number(b.reserveUsd ?? 0) - Number(a.reserveUsd ?? 0))[0] : null;
  const otherMints = [...new Set(withReserve.map((p) => (p.baseToken === mint ? p.quoteToken : p.baseToken)).filter((m): m is string => !!m && m !== mint))];
  const lookups = opts.trades ? tradeLookupPools(usable) : [];
  const fitsP: Promise<(readonly [string, TradeFit | null])[]> = Promise.all(
    lookups.map((p) =>
      getPoolTradeFit(p.address, mint)
        .then((fit) => [p.address, fit] as const)
        .catch(() => [p.address, null] as const),
    ),
  );
  // Which of the other tokens have a market price. Not asked when the pools paired with anything
  // but SOL, USDC and USDT are too small for the model's limit on unpriced pairs to matter.
  const assets = new Set(QUOTE_ASSETS);
  const otherOf = (p: PoolInput) => (p.baseToken === mint ? p.quoteToken : p.baseToken);
  const unpricedReserve = withReserve.filter((p) => !assets.has(otherOf(p) ?? "")).reduce((sum, p) => sum + Number(p.reserveUsd ?? 0), 0);
  const maybeListed = otherMints.filter((m) => !assets.has(m));
  const listedP: Promise<string[] | null> =
    maybeListed.length && unpricedReserve > UNLISTED_SIDE_MAX_USD / 2
      ? getListedMints(maybeListed).then(
          (set) => [...set],
          () => null,
        )
      : Promise.resolve([]);
  const wait = opts.tradesBy !== undefined ? Math.max(0, opts.tradesBy - Date.now()) : null;
  const fitsOrLate = wait === null ? fitsP : Promise.race([fitsP, new Promise<typeof LATE>((r) => setTimeout(() => r(LATE), wait))]);
  const quietDaysP: Promise<number | null | undefined> = largest
    ? getPoolTradedDays(largest.address)
        .then((days) => quietDaysFrom(days, nowMs))
        .catch(() => null)
    : Promise.resolve(undefined);
  // Past QUIET_DAYS_MAX days the model counts only the pools whose balance a holder still holds.
  const holdersP: Promise<HolderInput[] | null | undefined> = quietDaysP.then((days) =>
    typeof days === "number" && Number.isFinite(days) && days > QUIET_DAYS_MAX ? getTopHolders(mint).catch(() => null) : undefined,
  );
  const [sides, quietDays, holders, prices, fits, listedMints] = await Promise.all([
    getPoolSides(withReserve.map((p) => p.address)).catch(() => null),
    quietDaysP,
    holdersP,
    otherMints.length ? getQuoteAssetPrices().catch(() => null) : Promise.resolve(null),
    fitsOrLate,
    listedP,
  ]);
  const tradesLate = fits === LATE;
  const fitBy = new Map(tradesLate ? [] : (fits as (readonly [string, TradeFit | null])[]));
  const inputs = base.map((p) => ({ ...p, sides: sides?.get(p.address) ?? null, ...(fitBy.has(p.address) ? { tradeFit: fitBy.get(p.address) ?? null } : {}) }));
  const quotePrices: Record<string, string> = {};
  for (const m of otherMints) {
    const price = prices?.get(m);
    if (price) quotePrices[m] = price;
  }
  return {
    pools,
    inputs,
    quietDays,
    holders,
    hasSides: !!sides && withReserve.some((p) => sides.get(p.address)),
    quotePrices,
    listedMints,
    tradeFits: [...fitBy.values()].filter((f) => usableFit(f)).length,
    tradesLate,
    pending: tradesLate ? fitsP : null,
  };
}
