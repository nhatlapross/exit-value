/** JSON shape returned by GET /api/wallet/{address}. Safe to import on the client. */
import type { RiskSummary } from "./engine/risk";
import type { TokenExit, WalletTotals } from "./engine/types";

export interface Source {
  /** Provider and endpoint path, e.g. "CoinGecko GET /onchain/wallets/{address}/balances". */
  endpoint: string;
  fetchedAt: string;
}

export interface PoolSummary {
  address: string;
  name: string;
  dex: string;
  reserveUsd: number | null;
  volume24hUsd: number | null;
  createdAt: string | null;
  eventsCoverage: "covered" | "not_covered" | "error" | "not_checked";
}

export interface TokenPnl {
  /** CoinGecko unrealized_pnl_usd: PnL at market price. */
  paperPnl: number;
  /** paperPnl minus the haircut (exit value − paper value). */
  exitPnl: number;
  averageBuyPriceUsd: number | null;
}

export interface TokenReport extends TokenExit {
  amountRaw: string;
  decimals: number;
  h24PriceChange: number | null;
  /** True when the token was analysed at pool level (top 20 by value). */
  deep: boolean;
  pools: PoolSummary[];
  risk: RiskSummary | null;
  pnl: TokenPnl | null;
  freezeAuthority: string | null;
  mintAuthority: string | null;
  sources: Source[];
}

export interface WalletReport {
  address: string;
  fetchedAt: string;
  totals: WalletTotals;
  /** Priced tokens, sorted by haircut in USD (paper − exit), largest first. */
  tokens: TokenReport[];
  /** Tokens with no price; listed separately and excluded from totals. */
  unpriced: TokenReport[];
  totalHoldings: number;
  pnl: { paperPnl: number; exitPnl: number; tokensCovered: number; realizedPnl: number | null } | null;
  /** Up to 10 largest non-base tokens to compare against Jupiter. */
  quoteCandidates: { address: string; symbol: string; amountRaw: string; estimate: number }[];
  assumptions: { fee: number; participation: number; deepTokens: number };
  sources: Source[];
  warnings: string[];
  /** True when the time budget ran out before every secondary call returned. */
  partial: boolean;
}

export interface QuoteResponse {
  mint: string;
  amountRaw: string;
  status: "ok" | "no_route" | "error";
  /** USDC received, from Jupiter outAmount / 10^6. */
  quoteUsd: number | null;
  minOutUsd: number | null;
  priceImpactPct: number | null;
  feeBps: number | null;
  route: string[];
  estimate: number | null;
  /** (estimate − quote) / quote. */
  error: number | null;
  message?: string;
  source: Source;
}
