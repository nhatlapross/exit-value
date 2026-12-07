/** Shared types for the pure calculation engine. All money values are USD numbers. */
import type { TradeFit } from "./trades";

export type ConfidenceLevel =
  | "base" // SOL / USDC / USDT: exit value = paper value at the market price, no model
  | "estimated" // level 1: total_reserve_in_usd from the wallet balances endpoint
  | "pool" // level 2: summed reserve_in_usd of the token's pools
  | "live" // level 3: Jupiter /order quote
  | "none"; // no price or no liquidity

export type FlagCode =
  | "no_market"
  | "no_liquidity"
  | "no_trades"
  | "no_route"
  | "unpriced_pair"
  | "part_sale"
  | "quote_above_paper"
  | "freezable"
  | "mintable"
  | "price_collapse"
  | "low_confidence"
  | "slow_exit"
  | "new_pool"
  | "liquidity_removed"
  | "single_pool";

export type Severity = "info" | "warn" | "danger";

export interface Evidence {
  label: string;
  value: string;
  /** Optional link, e.g. a Solscan transaction. */
  href?: string;
  /** ISO timestamp the evidence refers to. */
  at?: string;
}

export interface Flag {
  code: FlagCode;
  label: string;
  severity: Severity;
  detail: string;
  evidence: Evidence[];
}

/**
 * What a pool actually holds on each side (CoinGecko pools/multi with include_composition).
 * Strings exactly as CoinGecko returns them; base and quote are the pool's own order.
 */
export interface PoolSides {
  baseBalance: string | null;
  baseUsd: string | null;
  quoteBalance: string | null;
  quoteUsd: string | null;
  basePriceUsd: string | null;
  quotePriceUsd: string | null;
  /** Swap fee in percent, when CoinGecko reports one. */
  feePct: string | null;
  lockedPct: string | null;
}

export interface PoolInput {
  address: string;
  dex: string;
  name: string;
  reserveUsd: string | null;
  volume24hUsd: string | null;
  transactions24h: number;
  createdAt: string | null;
  /** Mint addresses of the pool's two sides, when known. */
  baseToken?: string;
  quoteToken?: string;
  /** Per-side balances, when fetched. */
  sides?: PoolSides | null;
  /** Depth and fee fitted from the pool's recent trades, when they were looked up (null: no usable fit). */
  tradeFit?: TradeFit | null;
}

/** One of a token's largest holders (CoinGecko top_holders): the owner's address and its token amount (UI units). */
export interface HolderInput {
  address: string;
  amount: string | number;
}

export interface TokenInput {
  address: string;
  symbol: string;
  name: string;
  /** Token amount (UI units), as a decimal string. */
  balance: string;
  priceUsd: string | null;
  valueUsd: string | null;
  totalReserveUsd: string | null;
  /** Pools for level-2 estimates; undefined when not fetched. */
  pools?: PoolInput[];
  /**
   * Days since the token's largest pool last traded. Looked up only when no pool traded in 24h;
   * Infinity when it shows no trade at all; null or undefined when not known.
   */
  quietDays?: number | null;
  /**
   * Fresh USD prices of the tokens on the other side of the pools (SOL, USDC, ...), by mint. A
   * pool's own USD figures are as old as its last trade; these bring them up to date.
   */
  quotePrices?: Record<string, string | number | null> | null;
  /**
   * The pools' other tokens that CoinGecko has a market price for (simple/token_price), by mint.
   * SOL, USDC and USDT need not be in it. Null or undefined when not looked up: the model then
   * does not limit what pools paired with unpriced tokens count for.
   */
  listedMints?: string[] | null;
  /**
   * The token's largest holders (CoinGecko top_holders). Looked up only when the largest pool
   * last traded more than QUIET_DAYS_MAX days ago; null or undefined when not looked up, and the
   * token then counts as $0 as it did before model v9.
   */
  holders?: HolderInput[] | null;
  /** From CoinGecko's multi-token call, for tokens without pool data: fresh price and 24h volume. */
  light?: { priceUsd: string | null; volume24hUsd: string | null } | null;
}

export interface ExitResult {
  grossOut: number;
  exitValue: number;
  priceImpact: number;
  haircut: number;
}

export interface TokenExit {
  address: string;
  symbol: string;
  name: string;
  balance: string;
  priceUsd: number | null;
  paperValue: number;
  /** Exit value used in the totals (highest available confidence). */
  exitValue: number;
  /** Model estimate (level 1 or 2), kept even when a live quote replaces it. */
  estimatedExitValue: number;
  priceImpact: number;
  haircut: number;
  level: ConfidenceLevel;
  /** One-sided depth D used by the model, null when not modelled. */
  depthUsd: number | null;
  /** The most the model lets a sale take out before fees (below D for concentrated-liquidity pools). */
  depthCapUsd: number | null;
  /** Reserves the model counted: both sides of the pools that traded, or total_reserve_in_usd. */
  reserveUsd: number | null;
  /** Reserves of pools left out because they did not trade in 24h. */
  ignoredReserveUsd: number;
  /** pool_balances = per-side balances of the pools; token_pools = their reported reserves only. */
  reserveSource: "wallet_balances.total_reserve_in_usd" | "token_pools.reserve_in_usd" | "pool_balances" | null;
  /** The position valued at the pools' own price (the V′ the model sells); null when not modelled. */
  poolValueUsd: number | null;
  /** Set when no pool traded in 24h: days since the largest pool traded (null when unknown). */
  quietDays: number | null;
  volume24hUsd: number | null;
  mainPoolDex: string | null;
  lowConfidence: boolean;
  /** Swap fee the model applied (fraction); null when not modelled. */
  fee: number | null;
  /** True when that fee was measured from the pools' trades, false when it is the assumed default. */
  feeMeasured: boolean;
  /** True when that fee is a pump.fun curve's published fee (the token's counted pools are curves). */
  feeFromCurve?: boolean;
  /** How many counted pools had their depth measured from trades. */
  depthFromTrades: number;
  /** Base assets only: the wallet endpoint's own price, when the market price replaced it. */
  walletPriceUsd?: number | null;
  flags: Flag[];
}

export interface WalletTotals {
  paperValue: number;
  exitValue: number;
  haircut: number;
  /** Share of total exit value coming from each confidence level (0..1). */
  shareByLevel: Record<ConfidenceLevel, number>;
  unpricedCount: number;
}
