import "server-only";
import { fitTrades, type PoolTrade, type TradeFit } from "../engine/trades";
import type { HolderInput, PoolSides } from "../engine/types";
import { tokenImage } from "../token-image";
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
// What the estimate itself needs (balances, pool lists, pool balances) has its own queue, so it
// never waits behind the liquidity-event lookups, which only add risk flags. 40 at a time lets
// the pool lists of a wallet's 40 largest tokens go out together, so the trade lookups that
// depend on them start about half a second earlier.
const limit = limiter(40);
const limitSecondary = limiter(20);
// Trade lists are large (about 300 KB each) and slow; they get their own, wider queue.
const limitTrades = limiter(40);
const TTL_TRADES = 5 * 60_000;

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

async function get<T>(path: string, endpoint: string, queue: typeof limit = limit): Promise<{ status: number; body: T }> {
  let attempt = 0;
  for (;;) {
    let res: Response;
    try {
      res = await queue(() =>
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
  /** Mint addresses of the pool's two sides. */
  base_token: string | null;
  quote_token: string | null;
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
  relationships?: { dex?: { data?: { id: string } }; base_token?: { data?: { id: string } }; quote_token?: { data?: { id: string } } };
}

const mintOf = (id: string | undefined) => (id ? id.replace(/^solana_/, "") : null);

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
      base_token: mintOf(p.relationships?.base_token?.data?.id),
      quote_token: mintOf(p.relationships?.quote_token?.data?.id),
    }));
  });
}

// ---------- per-side pool balances ----------

interface RawSides {
  address: string;
  base_token_balance?: string | null;
  base_token_liquidity_usd?: string | null;
  quote_token_balance?: string | null;
  quote_token_liquidity_usd?: string | null;
  base_token_price_usd?: string | null;
  quote_token_price_usd?: string | null;
  pool_fee_percentage?: string | null;
  locked_liquidity_percentage?: string | null;
}

/** Addresses per multi call. CoinGecko accepted 50 for pools and tokens when checked (docs/data-check.md). */
const MULTI_CHUNK = 50;
const SIDES_BATCH_MS = 15;

type SidesWaiter = { address: string; resolve: (s: PoolSides | null) => void };
let sidesQueue: SidesWaiter[] = [];
let sidesTimer: ReturnType<typeof setTimeout> | null = null;

async function flushSides() {
  sidesTimer = null;
  const queue = sidesQueue;
  sidesQueue = [];
  const unique = [...new Set(queue.map((w) => w.address))];
  const found = new Map<string, PoolSides>();
  const endpoint = "/onchain/networks/solana/pools/multi/{addresses}";
  await Promise.all(
    Array.from({ length: Math.ceil(unique.length / MULTI_CHUNK) }, (_, i) => unique.slice(i * MULTI_CHUNK, (i + 1) * MULTI_CHUNK)).map(async (chunk) => {
      try {
        const r = await get<{ data?: { attributes: RawSides }[] }>(`/onchain/networks/solana/pools/multi/${chunk.join(",")}?include_composition=true`, endpoint);
        if (r.status !== 200 || !r.body?.data) return;
        for (const { attributes: a } of r.body.data) {
          found.set(a.address, {
            baseBalance: a.base_token_balance ?? null,
            baseUsd: a.base_token_liquidity_usd ?? null,
            quoteBalance: a.quote_token_balance ?? null,
            quoteUsd: a.quote_token_liquidity_usd ?? null,
            basePriceUsd: a.base_token_price_usd ?? null,
            quotePriceUsd: a.quote_token_price_usd ?? null,
            feePct: a.pool_fee_percentage ?? null,
            lockedPct: a.locked_liquidity_percentage ?? null,
          });
        }
      } catch {
        // Left unresolved below: the model falls back to reported reserves for these pools.
      }
    }),
  );
  for (const w of queue) w.resolve(found.get(w.address) ?? null);
}

/**
 * GET /onchain/networks/solana/pools/multi/{addresses}?include_composition=true: what each pool
 * holds on both sides. Requests made within a few milliseconds of each other share one call
 * (up to 50 pools each). A pool maps to null when CoinGecko did not return it.
 */
export async function getPoolSides(addresses: string[]): Promise<Map<string, PoolSides | null>> {
  const out = new Map<string, PoolSides | null>();
  await Promise.all(
    [...new Set(addresses)].map(async (address) => {
      const sides = await cached(`sides:${address}`, TTL_POOLS, () =>
        new Promise<PoolSides | null>((resolve) => {
          sidesQueue.push({ address, resolve });
          sidesTimer ??= setTimeout(flushSides, SIDES_BATCH_MS);
        }),
      );
      out.set(address, sides);
    }),
  );
  return out;
}

export interface CgTokenLight {
  price_usd: string | null;
  volume_h24: string | null;
  /** The token's icon on CoinGecko's image hosts, or null (lib/token-image.ts). */
  image_url: string | null;
}

/**
 * GET /onchain/networks/solana/tokens/multi/{addresses}: fresh price, 24h volume and icon of up to
 * 50 tokens per call. Tokens CoinGecko does not return are simply absent from the map.
 */
export async function getTokensLight(mints: string[]): Promise<Map<string, CgTokenLight>> {
  const out = new Map<string, CgTokenLight>();
  const endpoint = "/onchain/networks/solana/tokens/multi/{addresses}";
  const chunks = Array.from({ length: Math.ceil(mints.length / MULTI_CHUNK) }, (_, i) => mints.slice(i * MULTI_CHUNK, (i + 1) * MULTI_CHUNK));
  await Promise.all(
    chunks.map(async (chunk) => {
      const rows = await cached(`light:${chunk.join(",")}`, TTL_POOLS, async () => {
        const r = await get<{ data?: { attributes: { address: string; price_usd: string | null; volume_usd?: { h24?: string | null }; image_url?: string | null } }[] }>(
          `/onchain/networks/solana/tokens/multi/${chunk.join(",")}`,
          endpoint,
        );
        if (r.status !== 200 || !r.body?.data) throw new UpstreamError(`CoinGecko tokens/multi returned ${r.status}`, r.status, endpoint);
        return r.body.data.map((t) => t.attributes);
      });
      for (const t of rows) out.set(t.address, { price_usd: t.price_usd, volume_h24: t.volume_usd?.h24 ?? null, image_url: tokenImage(t.image_url) });
    }),
  );
  return out;
}

/** The tokens most pools are quoted in. Pool figures are brought up to date with their market price. */
export const QUOTE_ASSETS = [
  "So11111111111111111111111111111111111111112", // SOL (wrapped)
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
];
const TTL_MARKET = 30_000;

/**
 * GET /simple/token_price/solana: CoinGecko's market price (USD) of SOL, USDC and USDT, by mint.
 * One small call, shared by every report for 30 seconds.
 *
 * Not the onchain token endpoints: in the third accuracy study tokens/multi, tokens/{address} and
 * onchain/simple/token_price all returned a SOL price about 3% behind the market for at least
 * half an hour, which made every estimate through a SOL pool 3% too low.
 */
export function getQuoteAssetPrices(): Promise<Map<string, string>> {
  return cached("market:quote-assets", TTL_MARKET, async () => {
    const endpoint = "/simple/token_price/solana";
    const r = await get<Record<string, { usd?: number }>>(`/simple/token_price/solana?contract_addresses=${QUOTE_ASSETS.join(",")}&vs_currencies=usd&precision=full`, endpoint);
    if (r.status !== 200 || !r.body) throw new UpstreamError(`CoinGecko simple/token_price returned ${r.status}`, r.status, endpoint);
    const out = new Map<string, string>();
    for (const mint of QUOTE_ASSETS) {
      const usd = r.body[mint]?.usd;
      if (typeof usd === "number" && usd > 0) out.set(mint, String(usd));
    }
    return out;
  });
}

/** Addresses per simple/token_price call; 40 were accepted when checked (docs/data-check.md). */
const LISTED_CHUNK = 40;
const LISTED_BATCH_MS = 15;
const TTL_LISTED = 10 * 60_000;

type ListedWaiter = { mint: string; resolve: (listed: boolean) => void; reject: (e: unknown) => void };
let listedQueue: ListedWaiter[] = [];
let listedTimer: ReturnType<typeof setTimeout> | null = null;

async function flushListed() {
  listedTimer = null;
  const queue = listedQueue;
  listedQueue = [];
  const unique = [...new Set(queue.map((w) => w.mint))];
  const endpoint = "/simple/token_price/solana";
  const listed = new Set<string>();
  const failed = new Set<string>();
  await Promise.all(
    Array.from({ length: Math.ceil(unique.length / LISTED_CHUNK) }, (_, i) => unique.slice(i * LISTED_CHUNK, (i + 1) * LISTED_CHUNK)).map(async (chunk) => {
      try {
        const r = await get<Record<string, { usd?: number }>>(`/simple/token_price/solana?contract_addresses=${chunk.join(",")}&vs_currencies=usd`, endpoint);
        if (r.status !== 200 || !r.body) throw new UpstreamError(`CoinGecko simple/token_price returned ${r.status}`, r.status, endpoint);
        for (const m of chunk) if (typeof r.body[m]?.usd === "number" && r.body[m].usd! > 0) listed.add(m);
      } catch {
        for (const m of chunk) failed.add(m);
      }
    }),
  );
  // A failed call is not an answer: it is not cached, and the caller goes without the check.
  for (const w of queue) {
    if (failed.has(w.mint)) w.reject(new UpstreamError("CoinGecko simple/token_price unavailable", 502, endpoint));
    else w.resolve(listed.has(w.mint));
  }
}

/**
 * GET /simple/token_price/solana for any tokens: which of them CoinGecko has a market price for.
 * A token it does not list is simply absent from the answer. Requests made within a few
 * milliseconds of each other share calls of up to 40 tokens; each answer is kept for ten minutes
 * (whether a token is listed changes slowly). Throws when a call fails.
 */
export async function getListedMints(mints: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  await Promise.all(
    [...new Set(mints)].map(async (mint) => {
      const listed = await cached(`listed:${mint}`, TTL_LISTED, () =>
        new Promise<boolean>((resolve, reject) => {
          listedQueue.push({ mint, resolve, reject });
          listedTimer ??= setTimeout(flushListed, LISTED_BATCH_MS);
        }),
      );
      if (listed) out.add(mint);
    }),
  );
  return out;
}

interface RawTrade {
  id: string;
  attributes: {
    block_number: number;
    block_timestamp: string;
    from_token_address: string;
    to_token_address: string;
    from_token_amount: string;
    to_token_amount: string;
    volume_in_usd: string | null;
    is_anomalous?: boolean;
  };
}

/**
 * GET /onchain/networks/solana/pools/{pool}/trades: the pool's most recent trades (CoinGecko
 * returns up to 300 from the last 24 hours). Not cached: the answer is large, its fit is small.
 */
export async function getPoolTrades(pool: string): Promise<PoolTrade[]> {
  const endpoint = "/onchain/networks/solana/pools/{pool_address}/trades";
  const r = await get<{ data?: RawTrade[] }>(`/onchain/networks/solana/pools/${pool}/trades`, endpoint, limitTrades);
  if (r.status === 404) return [];
  if (r.status !== 200 || !r.body?.data) throw new UpstreamError(`CoinGecko trades returned ${r.status}`, r.status, endpoint);
  return r.body.data.map(({ id, attributes: a }) => {
    // id: solana_{block}_{tx hash}_{index}_{unix time}; the index orders swaps inside a block.
    const parts = id.split("_");
    return {
      block: a.block_number,
      index: Number(parts[parts.length - 2]) || 0,
      timestamp: Date.parse(a.block_timestamp) / 1000,
      fromToken: a.from_token_address,
      toToken: a.to_token_address,
      fromAmount: a.from_token_amount,
      toAmount: a.to_token_amount,
      volumeUsd: a.volume_in_usd,
      anomalous: !!a.is_anomalous,
    };
  });
}

/** Depth and fee of a pool for `mint`, fitted from its recent trades (lib/engine/trades). Null when the trades give no fit. */
export function getPoolTradeFit(pool: string, mint: string): Promise<TradeFit | null> {
  return cached(`fit:${pool}:${mint}`, TTL_TRADES, async () => fitTrades(await getPoolTrades(pool), mint));
}

const TTL_HISTORY = 10 * 60_000;

/**
 * GET /onchain/networks/solana/pools/{pool}/ohlcv/day (last 60 daily candles): the start times
 * (unix seconds, UTC) of the days on which the pool had volume. Empty when it had none.
 */
export function getPoolTradedDays(pool: string): Promise<number[]> {
  return cached(`days:${pool}`, TTL_HISTORY, async () => {
    const endpoint = "/onchain/networks/solana/pools/{pool_address}/ohlcv/day";
    const r = await get<{ data?: { attributes?: { ohlcv_list?: number[][] } } }>(`/onchain/networks/solana/pools/${pool}/ohlcv/day?limit=60&currency=usd`, endpoint);
    if (r.status === 404) return [];
    if (r.status !== 200 || !r.body?.data?.attributes?.ohlcv_list) throw new UpstreamError(`CoinGecko ohlcv returned ${r.status}`, r.status, endpoint);
    return r.body.data.attributes.ohlcv_list.filter((c) => c[5] > 0).map((c) => c[0]);
  });
}

const TTL_HOLDERS = 10 * 60_000;
/** The most holders CoinGecko returns for a Solana token (50 is refused). */
export const TOP_HOLDERS = 40;

/**
 * GET /onchain/networks/solana/tokens/{address}/top_holders?holders=40: the owner address and
 * token amount of the token's largest holders. The model uses them to check that a pool which
 * has not traded for more than a month still holds what it reports. Empty when CoinGecko does
 * not know the token.
 */
export function getTopHolders(mint: string): Promise<HolderInput[]> {
  return cached(`holders:${mint}`, TTL_HOLDERS, async () => {
    const endpoint = "/onchain/networks/solana/tokens/{address}/top_holders";
    const r = await get<{ data?: { attributes?: { holders?: { address: string; amount: string }[] } } }>(`/onchain/networks/solana/tokens/${mint}/top_holders?holders=${TOP_HOLDERS}`, endpoint);
    if (r.status === 404) return [];
    const holders = r.body?.data?.attributes?.holders;
    if (r.status !== 200 || !Array.isArray(holders)) throw new UpstreamError(`CoinGecko top_holders returned ${r.status}`, r.status, endpoint);
    return holders.map((h) => ({ address: h.address, amount: h.amount }));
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
        limitSecondary,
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
