import "server-only";
import { cached, limiter, sleep } from "./cache";

/**
 * CoinGecko Pro API client (onchain endpoints). Retries 429/5xx, caches by TTL,
 * limits concurrency. Field names verified against real responses (docs/data-check.md).
 */
const BASE = "https://pro-api.coingecko.com/api/v3";
const TTL_WALLET = 60_000;
const TTL_POOLS = 60_000;
const TTL_EVENTS = 60_000;
const TTL_PNL = 60_000;
const limit = limiter(10);

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly endpoint: string,
  ) {
    super(message);
  }
}

function key(): string {
  const k = process.env.COINGECKO_API_KEY;
  if (!k) throw new UpstreamError("COINGECKO_API_KEY is not set on the server.", 500, "config");
  return k;
}

async function get<T>(path: string, endpoint: string): Promise<{ status: number; body: T }> {
  let attempt = 0;
  for (;;) {
    let res: Response;
    try {
      res = await limit(() =>
        fetch(BASE + path, {
          headers: { "x-cg-pro-api-key": key(), accept: "application/json" },
          cache: "no-store",
          signal: AbortSignal.timeout(10_000),
        }),
      );
    } catch (e) {
      if (e instanceof UpstreamError) throw e;
      if (attempt < 2) {
        attempt++;
        continue;
      }
      throw new UpstreamError(`CoinGecko request failed: ${(e as Error).message}`, 504, endpoint);
    }
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const ra = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(ra) && ra > 0 ? ra * 1000 : 400 * 2 ** attempt);
      attempt++;
      continue;
    }
    const body = (await res.json().catch(() => null)) as T;
    return { status: res.status, body };
  }
}

// ---------- types (only the fields we use) ----------

export interface CgBalance {
  network: string;
  address: string;
  token_type: string;
  name: string;
  symbol: string;
  decimals: number;
  coingecko_coin_id: string | null;
  balance_raw: string;
  balance: string | null;
  price_usd: string | null;
  value_usd: string | null;
  h24_price_change_percentage: string | null;
  total_reserve_in_usd: string | null;
}

export interface CgWalletBalances {
  wallet_address: string;
  total_value_usd: string;
  total_holdings: number;
  networks: { network: string; value_usd: string; holdings: number; last_updated_at: string }[];
  balances: CgBalance[];
}

export interface CgPool {
  address: string;
  name: string;
  dex: string;
  reserve_in_usd: string | null;
  volume_h24: string | null;
  transactions_h24: number;
  pool_created_at: string | null;
  token_price_usd: string | null;
}

export interface CgLiquidityEvent {
  block_timestamp: string;
  tx_hash: string;
  kind: "add" | "remove";
  volume_in_usd: string;
}

export interface CgPnlToken {
  address: string;
  symbol: string;
  realized_pnl_usd: string;
  unrealized_pnl_usd: string | null;
  average_buy_price_usd: string;
  total_buy_count: number;
  total_buy_token_amount: string;
  total_sell_token_amount: string;
  total_buy_usd: string;
}

export interface CgPnl {
  total_realized_pnl_usd: string;
  total_unrealized_pnl_usd: string;
  total_tokens: number;
  token_stats: CgPnlToken[];
}

// ---------- endpoints ----------

/**
 * GET /onchain/wallets/{address}/balances?networks=solana, one page of up to 100 holdings
 * sorted by value (largest first). Throws on page 1 errors; later pages return null on error.
 */
export function getWalletBalancesPage(address: string, page: number): Promise<CgWalletBalances | null> {
  return cached(`bal:${address}:${page}`, TTL_WALLET, async () => {
    const endpoint = "/onchain/wallets/{address}/balances";
    const r = await get<{ data?: { attributes: CgWalletBalances } }>(
      `/onchain/wallets/${address}/balances?networks=solana&per_page=100&page=${page}`,
      endpoint,
    );
    if (r.status !== 200 || !r.body?.data) {
      if (page === 1) throw new UpstreamError(`CoinGecko balances returned ${r.status}`, r.status, endpoint);
      return null;
    }
    return r.body.data.attributes;
  });
}

interface RawPool {
  attributes: {
    address: string;
    name: string;
    reserve_in_usd: string | null;
    volume_usd?: { h24?: string | null };
    transactions?: { h24?: { buys: number; sells: number } };
    pool_created_at: string | null;
    token_price_usd: string | null;
  };
  relationships?: { dex?: { data?: { id: string } } };
}

/** GET /onchain/networks/solana/tokens/{token}/pools?include=dex (first page, up to 20 pools). */
export function getTokenPools(token: string): Promise<CgPool[]> {
  return cached(`pools:${token}`, TTL_POOLS, async () => {
    const endpoint = "/onchain/networks/solana/tokens/{token_address}/pools";
    const r = await get<{ data?: RawPool[] }>(`/onchain/networks/solana/tokens/${token}/pools?include=dex&page=1`, endpoint);
    if (r.status === 404) return [];
    if (r.status !== 200 || !r.body?.data) throw new UpstreamError(`CoinGecko pools returned ${r.status}`, r.status, endpoint);
    return r.body.data.map((p) => ({
      address: p.attributes.address,
      name: p.attributes.name,
      dex: p.relationships?.dex?.data?.id ?? "unknown",
      reserve_in_usd: p.attributes.reserve_in_usd,
      volume_h24: p.attributes.volume_usd?.h24 ?? null,
      transactions_h24: (p.attributes.transactions?.h24?.buys ?? 0) + (p.attributes.transactions?.h24?.sells ?? 0),
      pool_created_at: p.attributes.pool_created_at,
      token_price_usd: p.attributes.token_price_usd,
    }));
  });
}

/**
 * GET /onchain/networks/solana/pools/{pool}/liquidity_events?kind=remove.
 * Returns null when the DEX is not covered (HTTP 400). Pages back until `sinceMs`.
 */
export function getRemoveEvents(pool: string, sinceMs: number): Promise<CgLiquidityEvent[] | null> {
  return cached(`liq:${pool}`, TTL_EVENTS, async () => {
    const endpoint = "/onchain/networks/solana/pools/{pool_address}/liquidity_events";
    const out: CgLiquidityEvent[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 3; page++) {
      const qs: string = `kind=remove&per_page=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const r = await get<{ data?: { attributes: CgLiquidityEvent }[]; meta?: { next_cursor: string | null } }>(
        `/onchain/networks/solana/pools/${pool}/liquidity_events?${qs}`,
        endpoint,
      );
      if (r.status === 400 && page === 0) return null;
      if (r.status !== 200 || !r.body?.data) throw new UpstreamError(`CoinGecko liquidity events returned ${r.status}`, r.status, endpoint);
      const rows = r.body.data.map((x) => x.attributes);
      out.push(...rows);
      cursor = r.body.meta?.next_cursor ?? null;
      const oldest = rows.at(-1);
      if (!cursor || !oldest || Date.parse(oldest.block_timestamp) < sinceMs) break;
    }
    return out;
  });
}

export interface CgTokenInfo {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  price_usd: string | null;
  total_reserve_in_usd: string | null;
  volume_usd?: { h24?: string | null };
}

/** GET /onchain/networks/solana/tokens/{address}. Null when CoinGecko does not know the token. */
export function getTokenInfo(mint: string): Promise<CgTokenInfo | null> {
  return cached(`token:${mint}`, TTL_POOLS, async () => {
    const endpoint = "/onchain/networks/solana/tokens/{address}";
    const r = await get<{ data?: { attributes: CgTokenInfo } }>(`/onchain/networks/solana/tokens/${mint}`, endpoint);
    if (r.status === 404) return null;
    if (r.status !== 200 || !r.body?.data) throw new UpstreamError(`CoinGecko token returned ${r.status}`, r.status, endpoint);
    return r.body.data.attributes;
  });
}

/** GET /onchain/wallets/{address}/pnl?networks=solana sorted by unrealized PnL (held tokens first). */
export function getWalletPnl(address: string): Promise<CgPnl | null> {
  return cached(`pnl:${address}`, TTL_PNL, async () => {
    const endpoint = "/onchain/wallets/{address}/pnl";
    const r = await get<{ data?: { attributes: CgPnl } }>(
      `/onchain/wallets/${address}/pnl?networks=solana&sort=unrealized_pnl_usd_desc&per_page=300`,
      endpoint,
    );
    if (r.status !== 200 || !r.body?.data) return null;
    return r.body.data.attributes;
  });
}
