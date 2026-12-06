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
  /** True when the pool counts toward depth (it traded in the last 24h, or the token is quiet but traded recently). */
  counted: boolean;
  /** Depth this pool adds, and what it was read from; null when the pool does not count. */
  depthUsd: number | null;
  /** True for a pump.fun curve this token cannot be sold into (another coin's curve, or its own after it completed). */
  spentCurve?: boolean;
  depthBasis: "balances" | "trades" | "concentrated" | "reserve" | "curve" | null;
  /** USD value of what the pool holds of this token and of the other side, when CoinGecko returned its balances. */
  tokenSideUsd: number | null;
  otherSideUsd: number | null;
  /** The most one sale can take out of this pool, as the model counts it. */
  capUsd: number | null;
  /** Trade pairs behind this pool's fit, when its trades were used (depth or fee). */
  tradePairs: number | null;
  /** Fee measured from this pool's trades (fraction); null when not measured. */
  fee: number | null;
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
  /** The token's icon on CoinGecko's image hosts (lib/token-image.ts); shown only, never used in a figure. */
  image?: string | null;
  amountRaw: string;
  decimals: number;
  h24PriceChange: number | null;
  /** True when the token was analysed at pool level (the largest tokens by value). */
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
  /** Tokens to quote on Jupiter: the 10 largest non-base ones, plus up to 5 the model counts as $0 for lack of trades. */
  quoteCandidates: { address: string; symbol: string; amountRaw: string; estimate: number; paperValue: number }[];
  assumptions: { fee: number; participation: number; deepTokens: number; tradeTokens: number };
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
