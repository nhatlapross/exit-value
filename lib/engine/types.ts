/** Shared types for the pure calculation engine. All money values are USD numbers. */

export type ConfidenceLevel =
  | "base" // SOL / USDC / USDT: exit value = paper value, no model
  | "estimated" // level 1: total_reserve_in_usd from the wallet balances endpoint
  | "pool" // level 2: summed reserve_in_usd of the token's pools
  | "live" // level 3: Jupiter /order quote
  | "none"; // no price or no liquidity

export type FlagCode =
  | "no_market"
  | "no_liquidity"
  | "no_route"
  | "freezable"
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

export interface PoolInput {
  address: string;
  dex: string;
  name: string;
  reserveUsd: string | null;
  volume24hUsd: string | null;
  transactions24h: number;
  createdAt: string | null;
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
  /** One-sided depth D = R / 2 used by the model, null when not modelled. */
  depthUsd: number | null;
  /** Summed reserve R used by the model. */
  reserveUsd: number | null;
  reserveSource: "wallet_balances.total_reserve_in_usd" | "token_pools.reserve_in_usd" | null;
  volume24hUsd: number | null;
  mainPoolDex: string | null;
  lowConfidence: boolean;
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
