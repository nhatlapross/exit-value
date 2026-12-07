/**
 * Accuracy study: how close is the estimate built from CoinGecko data to a real executable quote?
 *
 * For a sample of wallets (top holders of small trending Solana tokens) it records the raw CoinGecko
 * inputs of each sampled position (balance row and token pools), then asks Jupiter for a live quote
 * to sell the position in full. The dataset stores inputs, not estimates, so any version of the
 * model can be replayed on exactly the same positions (lib/engine/accuracy.ts).
 * Nothing is filtered by outcome: positions are picked before their quote is known, and failed
 * quotes are kept and counted.
 *
 * Usage (app running, e.g. npm start):
 *   npm run accuracy -- [appUrl] [maxWallets] [outFile] [excludeFile,excludeFile…]
 * Wallets and tokens found in the exclude files are skipped, which is how a validation sample is
 * kept apart from the samples the model was developed on. With no arguments it collects a fresh
 * validation sample into data/accuracy.json, excluding every sample the model was developed on.
 * Pass "none" as the exclude list to sample without exclusions.
 * Since the third study each position also records the depth and fee fitted from the trades of
 * the pools the app would look up (fetched before the quote) and a price for the tokens on the
 * other side of its pools: the market price of SOL, USDC and USDT, which the current model uses,
 * and the onchain token price of every other token, which model v4 used. When the full-balance
 * quote has no route or pays under three quarters of paper value, parts of the balance are
 * quoted too.
 * The raw trades go to data/study/ (not committed: about 25 KB per pool).
 * Takes about 3 s per position without a Jupiter key (15 to 25 minutes). Read-only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { BASE_ASSET_MINTS, DEEP_TOKENS, exitPools, isActivePool, parseNum, tradeLookupPools } from "../lib/engine/exit";
import type { AccuracyDataset, LadderStep, LightInput, Sample, TradeHistory } from "../lib/engine/accuracy";
import { needsParts, PART_BELOW, PART_FRACTIONS, partAmount } from "../lib/engine/partial";
import { fitTrades, type PoolTrade, type TradeFit } from "../lib/engine/trades";
import type { PoolInput, PoolSides } from "../lib/engine/types";
import type { QuoteResponse } from "../lib/report-types";

const CG = "https://pro-api.coingecko.com/api/v3";
const APP = process.argv[2] ?? "http://localhost:3000";
const MAX_WALLETS = Number(process.argv[3] ?? 70);
const OUT = process.argv[4] ?? "data/accuracy.json";
/** The samples the current model was developed on; a validation sample must not overlap them. */
const DEVELOPMENT_FILES = ["data/accuracy-run1.json", "data/accuracy-dev.json", "data/accuracy-val1.json", "data/accuracy-dev2.json", "data/accuracy-val2.json", "data/accuracy-val3.json", "data/accuracy-val4.json", "data/accuracy-val5.json", "data/accuracy-val6.json", "data/accuracy-val7a.json", "data/accuracy-val7.json", "data/accuracy-val8.json"];
const EXCLUDE_FILES = process.argv[5] === "none" ? [] : (process.argv[5] ?? DEVELOPMENT_FILES.filter((f) => existsSync(f)).join(",")).split(",").filter(Boolean);
const TRENDING_PAGES = Number(process.env.TRENDING_PAGES ?? 10);
/**
 * Development samples only: take the wallets from earlier dataset files instead of sampling new
 * ones, so wallets that were never looked at stay available for validation.
 */
const WALLETS_FROM = (process.env.WALLETS_FROM ?? "").split(",").filter(Boolean);

/** Known protocol/pool-authority/incinerator accounts that are not real user wallets. */
const EXCLUDED_ACCOUNTS = new Set([
  "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh", // Raydium LaunchLab pool authority
  "HLnpSz9h2S4hiLQ43rnSD9XkcUThA7B8hQMKmDaiTLcC", // Meteora DAMM v2 pool authority
  "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1", // Raydium AMM v4 authority
  "GpMZbSM2GgvTKHJirzeGfMFoaZ8UR2X7F4v8vHTvxFbL", // Raydium CPMM vault authority
  "FhVo3mqL8PW5pH5U2CN4XE33DokiyZnUwuGpH2hmHLuM", // Meteora DBC pool authority
  "1nc1nerator11111111111111111111111111111111", // Solana incinerator
  "11111111111111111111111111111111", // System Program
]);

/** Sampling rules, fixed before the run and written into the dataset. */
const RULES = {
  trendingPages: TRENDING_PAGES,
  poolReserveUsd: [5_000, 1_000_000] as [number, number],
  /** Top holders taken per token, from rank 2 on. 4 in the first three rounds; later rounds need more to find wallets no earlier sample used. */
  holdersPerToken: Number(process.env.HOLDERS_PER_TOKEN ?? 4),
  minWalletPaperUsd: 200,
  minPositionPaperUsd: 10,
  /** Largest positions among the wallet's DEEP_TOKENS (40) largest tokens, and among the rest (level-1 estimated). */
  deepTokens: DEEP_TOKENS,
  topDeepPerWallet: 6,
  restPerWallet: 4,
  maxPositionsPerMint: 2,
};

/** Raw trades behind the fits, kept next to the study files for anyone who wants to refit them. */
const TRADES_OUT = `data/study/${basename(OUT, ".json")}-trades.json`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function cg<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(CG + path, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! } });
    if ((r.status === 429 || r.status >= 500) && attempt < 3) {
      await sleep(1500 * (attempt + 1));
      continue;
    }
    if (!r.ok) throw new Error(`CoinGecko ${r.status} ${path.split("?")[0]}`);
    return r.json() as Promise<T>;
  }
}

/** GET from the app, waiting out its per-client rate limit. */
async function app<T>(path: string): Promise<T | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(APP + path);
    if (r.status === 429) {
      await sleep((Number(r.headers.get("retry-after")) || 20) * 1000);
      continue;
    }
    if (!r.ok) return null;
    return r.json() as Promise<T>;
  }
  return null;
}

type Trending = { data: { attributes: { reserve_in_usd: string }; relationships: { base_token: { data: { id: string } } } }[] };
type Holders = { data: { attributes: { holders: { address: string }[] } } };
type Balances = {
  data: {
    attributes: {
      total_value_usd: string;
      balances: {
        network: string;
        address: string;
        decimals: number;
        balance_raw: string;
        balance: string | null;
        price_usd: string | null;
        value_usd: string | null;
        total_reserve_in_usd: string | null;
      }[];
    };
  };
};
type RawPools = {
  data: {
    attributes: {
      address: string;
      reserve_in_usd: string | null;
      volume_usd?: { h24?: string | null };
      transactions?: { h24?: { buys: number; sells: number } };
      pool_created_at: string | null;
    };
    relationships: { dex?: { data?: { id: string } }; base_token?: { data?: { id: string } }; quote_token?: { data?: { id: string } } };
  }[];
};

type RawSides = {
  base_token_balance?: string | null;
  base_token_liquidity_usd?: string | null;
  quote_token_balance?: string | null;
  quote_token_liquidity_usd?: string | null;
  base_token_price_usd?: string | null;
  quote_token_price_usd?: string | null;
  pool_fee_percentage?: string | null;
  locked_liquidity_percentage?: string | null;
};
type RawPool = RawPools["data"][number] & { attributes: RawSides };
type MultiPools = { data: RawPool[] };
type MultiTokens = {
  data: {
    attributes: { address: string; price_usd: string | null; total_reserve_in_usd: string | null; volume_usd?: { h24?: string | null } };
    relationships?: { top_pools?: { data?: { id: string }[] } };
  }[];
  included?: (RawPool & { id: string })[];
};
type Ohlcv = { data: { attributes: { ohlcv_list: number[][] } } };
type Info = { data: { attributes: { holders?: { count?: number | null } | null; gt_score?: number | null; is_honeypot?: string | boolean | null; freeze_authority?: string | null; mint_authority?: string | null } } };

const mintOf = (id: string | undefined) => (id ?? "").replace("solana_", "");

const sidesOf = (a: RawSides): PoolSides => ({
  baseBalance: a.base_token_balance ?? null,
  baseUsd: a.base_token_liquidity_usd ?? null,
  quoteBalance: a.quote_token_balance ?? null,
  quoteUsd: a.quote_token_liquidity_usd ?? null,
  basePriceUsd: a.base_token_price_usd ?? null,
  quotePriceUsd: a.quote_token_price_usd ?? null,
  feePct: a.pool_fee_percentage ?? null,
  lockedPct: a.locked_liquidity_percentage ?? null,
});

const poolOf = (p: RawPool, withSides: boolean): PoolInput => ({
  address: p.attributes.address,
  dex: p.relationships.dex?.data?.id ?? "unknown",
  name: "",
  reserveUsd: p.attributes.reserve_in_usd,
  volume24hUsd: p.attributes.volume_usd?.h24 ?? null,
  transactions24h: (p.attributes.transactions?.h24?.buys ?? 0) + (p.attributes.transactions?.h24?.sells ?? 0),
  createdAt: p.attributes.pool_created_at,
  baseToken: mintOf(p.relationships.base_token?.data?.id),
  quoteToken: mintOf(p.relationships.quote_token?.data?.id),
  ...(withSides ? { sides: sidesOf(p.attributes) } : {}),
});

async function sampleWallets(skip: Set<string>): Promise<string[]> {
  const tokens: string[] = [];
  for (let page = 1; page <= RULES.trendingPages; page++) {
    let p: Trending;
    try {
      p = await cg<Trending>(`/onchain/networks/solana/trending_pools?duration=24h&page=${page}`);
    } catch (e) {
      console.error(String(e));
      break;
    }
    for (const x of p.data) {
      const reserve = Number(x.attributes.reserve_in_usd);
      const mint = mintOf(x.relationships.base_token.data.id);
      if (reserve >= RULES.poolReserveUsd[0] && reserve <= RULES.poolReserveUsd[1] && !tokens.includes(mint)) tokens.push(mint);
    }
  }
  const wallets: string[] = [];
  for (const mint of tokens) {
    try {
      // The endpoint returns ten holders unless asked for more (at most 40 on Solana). Until the seventh round the
      // parameter was not sent, so rounds that asked for more than nine holders per token still stopped at rank 10.
      const h = await cg<Holders>(`/onchain/networks/solana/tokens/${mint}/top_holders?holders=${Math.min(40, 1 + RULES.holdersPerToken)}`);
      // Rank 1 is usually the pool or bonding curve itself, so start from rank 2.
      for (const x of h.data.attributes.holders.slice(1, 1 + RULES.holdersPerToken))
        if (!wallets.includes(x.address) && !skip.has(x.address) && !EXCLUDED_ACCOUNTS.has(x.address)) wallets.push(x.address);
    } catch (e) {
      console.error(String(e));
    }
    await sleep(250);
  }
  console.error(`trending tokens: ${tokens.length}, candidate wallets: ${wallets.length}`);
  return wallets;
}

/** The token's pools (first page), each with what it holds on both sides. */
async function tokenPools(mint: string): Promise<PoolInput[] | null> {
  let pools: PoolInput[];
  try {
    const r = await cg<RawPools>(`/onchain/networks/solana/tokens/${mint}/pools?include=dex&page=1`);
    pools = r.data.map((p) => poolOf(p as RawPool, false));
  } catch (e) {
    // 404 = CoinGecko knows no pool for the token.
    return /CoinGecko 404/.test(String(e)) ? [] : null;
  }
  if (pools.length === 0) return pools;
  try {
    const m = await cg<MultiPools>(`/onchain/networks/solana/pools/multi/${pools.map((p) => p.address).join(",")}?include_composition=true`);
    const sides = new Map(m.data.map((p) => [p.attributes.address, sidesOf(p.attributes)]));
    return pools.map((p) => ({ ...p, sides: sides.get(p.address) ?? null }));
  } catch (e) {
    console.error(String(e));
    return pools.map((p) => ({ ...p, sides: null }));
  }
}

/** One multi-token call for all of a wallet's sampled tokens: 24h volume and top pool of each. */
async function lightRows(mints: string[]): Promise<Map<string, LightInput>> {
  const out = new Map<string, LightInput>();
  if (mints.length === 0) return out;
  try {
    const r = await cg<MultiTokens>(`/onchain/networks/solana/tokens/multi/${mints.join(",")}?include=top_pools&include_composition=true`);
    const pools = new Map((r.included ?? []).map((p) => [p.id, p]));
    for (const t of r.data) {
      const top = pools.get(t.relationships?.top_pools?.data?.[0]?.id ?? "");
      out.set(t.attributes.address, {
        priceUsd: t.attributes.price_usd,
        totalReserveUsd: t.attributes.total_reserve_in_usd,
        volume24hUsd: t.attributes.volume_usd?.h24 ?? null,
        topPool: top ? poolOf(top, true) : null,
      });
    }
  } catch (e) {
    console.error(String(e));
  }
  return out;
}

/** Daily candles of a pool, kept as the days that had volume. */
async function tradeHistory(pool: string): Promise<TradeHistory | null> {
  try {
    const r = await cg<Ohlcv>(`/onchain/networks/solana/pools/${pool}/ohlcv/day?limit=60&currency=usd`);
    const list = r.data.attributes.ohlcv_list;
    return { pool, candles: list.length, days: list.filter((c) => c[5] > 0).map((c) => [c[0], Math.round(c[5] * 100) / 100] as [number, number]) };
  } catch (e) {
    return /CoinGecko 404/.test(String(e)) ? { pool, candles: 0, days: [] } : null;
  }
}

type RawTrades = {
  data: {
    id: string;
    attributes: {
      block_number: number;
      block_timestamp: string;
      kind: string;
      from_token_address: string;
      to_token_address: string;
      from_token_amount: string;
      to_token_amount: string;
      volume_in_usd: string | null;
      is_anomalous?: boolean;
    };
  }[];
};

/** [block, unix seconds, index in block, from token, to token, from amount, to amount, volume in USD, anomalous] */
type TradeRow = [number, number, number, string, string, string, string, string | null, 0 | 1];
const rawTrades: Record<string, { mint: string; fetchedAt: string; trades: TradeRow[] }> = {};

/** The pool's recent trades (CoinGecko, last 24h, at most 300), fitted for depth and fee exactly as the app does. */
async function tradeFit(pool: string, mint: string): Promise<TradeFit | null> {
  let r: RawTrades;
  try {
    r = await cg<RawTrades>(`/onchain/networks/solana/pools/${pool}/trades`);
  } catch {
    return null;
  }
  const trades: PoolTrade[] = r.data.map(({ id, attributes: a }) => {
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
  rawTrades[pool] = {
    mint,
    fetchedAt: new Date().toISOString(),
    trades: trades.map((t) => [t.block, t.timestamp, t.index, t.fromToken, t.toToken, String(t.fromAmount), String(t.toAmount), t.volumeUsd === null ? null : String(t.volumeUsd), t.anomalous ? 1 : 0]),
  };
  return fitTrades(trades, mint);
}

const priceCache = new Map<string, { at: number; price: string | null }>();

const QUOTE_ASSETS = ["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"];
let market: { at: number; prices: Record<string, string> } | null = null;

/** CoinGecko's market price of SOL, USDC and USDT (simple/token_price), reused for 30 seconds as the app does. */
async function marketPrices(mints: string[]): Promise<Record<string, string>> {
  if (!market || Date.now() - market.at > 30_000) {
    try {
      const r = await cg<Record<string, { usd?: number }>>(`/simple/token_price/solana?contract_addresses=${QUOTE_ASSETS.join(",")}&vs_currencies=usd&precision=full`);
      const prices: Record<string, string> = {};
      for (const m of QUOTE_ASSETS) if (typeof r[m]?.usd === "number" && r[m].usd! > 0) prices[m] = String(r[m].usd);
      market = { at: Date.now(), prices };
    } catch (e) {
      console.error(String(e));
    }
  }
  const out: Record<string, string> = {};
  if (market && Date.now() - market.at < 90_000) for (const m of mints) if (market.prices[m]) out[m] = market.prices[m];
  return out;
}

/**
 * Which of these tokens CoinGecko has a market price for (simple/token_price, 40 per call): what
 * model v7 reads to tell a pool against a real token from one against a token nobody prices.
 * Null when a call failed. Whether a token is listed changes slowly, so answers are reused.
 */
const listedCache = new Map<string, string | null>();
async function listedPrices(mints: string[]): Promise<Record<string, string> | null> {
  const need = mints.filter((m) => !listedCache.has(m));
  for (let i = 0; i < need.length; i += 40) {
    const chunk = need.slice(i, i + 40);
    try {
      const r = await cg<Record<string, { usd?: number }>>(`/simple/token_price/solana?contract_addresses=${chunk.join(",")}&vs_currencies=usd&precision=full`);
      for (const m of chunk) listedCache.set(m, typeof r[m]?.usd === "number" && r[m].usd! > 0 ? String(r[m].usd) : null);
    } catch (e) {
      console.error(String(e));
      return null;
    }
  }
  const out: Record<string, string> = {};
  for (const m of mints) {
    const price = listedCache.get(m);
    if (price) out[m] = price;
  }
  return out;
}

/** Onchain USD price of each mint (multi-token call), reused for a minute: what model v4 read. */
async function onchainPrices(mints: string[]): Promise<Record<string, string>> {
  const need = mints.filter((m) => !(priceCache.has(m) && Date.now() - priceCache.get(m)!.at < 60_000));
  for (let i = 0; i < need.length; i += 50) {
    const chunk = need.slice(i, i + 50);
    try {
      const r = await cg<MultiTokens>(`/onchain/networks/solana/tokens/multi/${chunk.join(",")}`);
      const got = new Map(r.data.map((t) => [t.attributes.address, t.attributes.price_usd]));
      for (const m of chunk) priceCache.set(m, { at: Date.now(), price: got.get(m) ?? null });
    } catch (e) {
      console.error(String(e));
    }
  }
  const out: Record<string, string> = {};
  for (const m of mints) {
    const hit = priceCache.get(m);
    if (hit?.price && Date.now() - hit.at < 120_000) out[m] = hit.price;
  }
  return out;
}

/** The token's largest holders (up to 40): what the app reads for a token whose largest pool has not traded for more than a month. */
async function topHolders(mint: string): Promise<Sample["topHolders"]> {
  try {
    const h = await cg<{ data: { attributes: { holders: { address: string; amount: string }[] } } }>(`/onchain/networks/solana/tokens/${mint}/top_holders?holders=40`);
    return { fetchedAt: new Date().toISOString(), holders: h.data.attributes.holders.map((x) => ({ address: x.address, amount: x.amount })) };
  } catch {
    return null;
  }
}

async function tokenInfo(mint: string): Promise<Sample["info"]> {
  try {
    const a = (await cg<Info>(`/onchain/networks/solana/tokens/${mint}/info`)).data.attributes;
    return { holders: a.holders?.count ?? null, gtScore: a.gt_score ?? null, isHoneypot: a.is_honeypot ?? null, freezeAuthority: a.freeze_authority ?? null, mintAuthority: a.mint_authority ?? null };
  } catch {
    return null;
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  // Wallets of the earlier samples (what the dataset reports as excluded), plus program accounts never sampled
  const seenWallets = new Set<string>();
  const skipMints = new Set<string>();
  for (const f of EXCLUDE_FILES) {
    if (!existsSync(f)) throw new Error(`exclude file not found: ${f}`);
    const d = JSON.parse(readFileSync(f, "utf8")) as { wallets?: string[]; observations?: { mint: string }[] };
    for (const w of d.wallets ?? []) seenWallets.add(w);
    for (const o of d.observations ?? []) skipMints.add(o.mint);
  }
  const skipWallets = new Set<string>([...EXCLUDED_ACCOUNTS, ...seenWallets]);

  const reused = [...new Set(WALLETS_FROM.flatMap((f) => (JSON.parse(readFileSync(f, "utf8")) as { wallets: string[] }).wallets))].filter((w) => !EXCLUDED_ACCOUNTS.has(w));
  const candidates = WALLETS_FROM.length ? reused : await sampleWallets(skipWallets);
  const observations: Sample[] = [];
  const perMint = new Map<string, number>();
  const walletsUsed: string[] = [];
  let scanned = 0;
  let skippedSmall = 0;

  /** Writes everything gathered so far, so an interrupted run still leaves a usable file. */
  const save = () => {
    const head: Omit<AccuracyDataset, "observations"> = {
      version: 2,
      startedAt,
      finishedAt: new Date().toISOString(),
      sampling: {
        description:
          (WALLETS_FROM.length ? `Development sample: the wallets of ${WALLETS_FROM.join(" and ")}, measured again. Those wallets were sampled as follows. ` : "") +
          `Wallets are top holders (ranks 2 to ${RULES.holdersPerToken + 1}) of the base tokens of CoinGecko's 24h trending Solana pools with $5k to $1M in reserves (excluding known program/LP/pool-authority/incinerator accounts). In each wallet, the largest priced positions worth at least $10 with some reported liquidity are taken: up to ${RULES.topDeepPerWallet} among the wallet's ${DEEP_TOKENS} largest tokens and up to ${RULES.restPerWallet} among the rest, at most ${RULES.maxPositionsPerMint} positions per token across the run. Positions are chosen before their quote is requested.`,
        rules: RULES,
        walletsScanned: scanned,
        walletsBelowMinimum: skippedSmall,
        excluded: EXCLUDE_FILES.length ? { files: EXCLUDE_FILES, wallets: seenWallets.size, tokens: skipMints.size } : null,
      },
      sources: {
        inputs:
          "CoinGecko GET /onchain/wallets/{address}/balances, GET /onchain/networks/solana/tokens/{token_address}/pools, GET /onchain/networks/solana/pools/multi/{addresses}?include_composition=true, GET /onchain/networks/solana/tokens/multi/{addresses}?include=top_pools&include_composition=true, GET /simple/token_price/solana for the market price of SOL, USDC and USDT where a pool has them on its other side and for which of the pools' other tokens have a market price at all (and GET /onchain/networks/solana/tokens/multi/{addresses} for the onchain price of every other token, which only model v4 reads), GET /onchain/networks/solana/pools/{pool}/trades for the largest traded pool (and the second largest when it is concentrated liquidity), fitted before the quote is requested; for tokens whose pools did not trade in 24h also GET /onchain/networks/solana/pools/{pool}/ohlcv/day and GET /onchain/networks/solana/tokens/{address}/info",
        quote: `Jupiter GET /swap/v2/order (full balance into USDC, no taker), through this app's /api/quote; when that has no route or pays under ${PART_BELOW * 100}% of paper value, also ${PART_FRACTIONS.map((f) => f * 100 + "%").join(", ")} of the balance`,
      },
      wallets: walletsUsed,
    };
    mkdirSync(dirname(OUT), { recursive: true });
    // One observation per line keeps the file readable and diffable.
    const body = JSON.stringify(head, null, 1).replace(/\n}$/, "") + ',\n "observations": [\n' + observations.map((o) => "  " + JSON.stringify(o)).join(",\n") + "\n ]\n}\n";
    writeFileSync(OUT, body);
    mkdirSync(dirname(TRADES_OUT), { recursive: true });
    writeFileSync(TRADES_OUT, JSON.stringify({ columns: ["block", "unixSeconds", "indexInBlock", "fromToken", "toToken", "fromAmount", "toAmount", "volumeUsd", "anomalous"], pools: rawTrades }));
  };

  for (const wallet of candidates) {
    if (walletsUsed.length >= MAX_WALLETS) break;
    scanned++;
    let bal: Balances;
    try {
      bal = await cg<Balances>(`/onchain/wallets/${wallet}/balances?networks=solana&per_page=100&page=1`);
    } catch {
      continue;
    }
    const inputsFetchedAt = new Date().toISOString();
    if (Number(bal.data.attributes.total_value_usd) < RULES.minWalletPaperUsd) {
      skippedSmall++;
      continue;
    }

    // Same ranking as the app: priced, non-base Solana tokens by value. Rank 1 is the largest.
    const ranked = bal.data.attributes.balances
      .filter((b) => b.network === "solana" && (parseNum(b.price_usd)?.gt(0) ?? false) && (parseNum(b.value_usd)?.gt(0) ?? false) && !BASE_ASSET_MINTS.has(b.address))
      .sort((a, b) => Number(b.value_usd) - Number(a.value_usd))
      .map((b, i) => ({ b, rank: i + 1 }));
    // Pick positions before any quote is known.
    const eligible = ranked.filter(
      ({ b }) => Number(b.value_usd) >= RULES.minPositionPaperUsd && (parseNum(b.total_reserve_in_usd)?.gt(0) ?? false) && !skipMints.has(b.address),
    );
    const picked = [
      ...eligible.filter((x) => x.rank <= DEEP_TOKENS).slice(0, RULES.topDeepPerWallet),
      ...eligible.filter((x) => x.rank > DEEP_TOKENS).slice(0, RULES.restPerWallet),
    ].filter(({ b }) => (perMint.get(b.address) ?? 0) < RULES.maxPositionsPerMint);
    if (picked.length === 0) continue;
    walletsUsed.push(wallet);

    const light = await lightRows(picked.map(({ b }) => b.address));
    for (const { b, rank } of picked) {
      if ((perMint.get(b.address) ?? 0) >= RULES.maxPositionsPerMint) continue;
      perMint.set(b.address, (perMint.get(b.address) ?? 0) + 1);
      const pools = await tokenPools(b.address);
      // What model v4 reads on top of the pools: the trades of the pools the app looks up, and a fresh price of the other tokens.
      let quotePrices: Record<string, string> | null = null;
      let quotePricesOnchain: Record<string, string> | null = null;
      let listedOthers: Record<string, string> | null = null;
      // Model v10 sets spent pump.fun curves aside, as the app does: they are not the pools to fit or to date.
      const usable = pools ? exitPools(pools, b.address) : null;
      if (pools?.length) {
        for (const p of tradeLookupPools(usable!)) p.tradeFit = await tradeFit(p.address, b.address);
        const others = [...new Set(pools.filter((p) => parseNum(p.reserveUsd)?.gt(0)).map((p) => (p.baseToken === b.address ? p.quoteToken : p.baseToken)).filter((m): m is string => !!m && m !== b.address))];
        quotePrices = others.length ? await marketPrices(others) : {};
        quotePricesOnchain = others.length ? await onchainPrices(others) : {};
        // Model v7: which of the other tokens besides SOL, USDC and USDT have a market price at all.
        const unknown = others.filter((m) => !QUOTE_ASSETS.includes(m));
        listedOthers = unknown.length ? await listedPrices(unknown) : {};
      }
      // When nothing traded in 24h, also record when the largest pool last traded.
      const bySize = (list: typeof usable) => [...(list ?? [])].sort((x, y) => Number(y.reserveUsd ?? 0) - Number(x.reserveUsd ?? 0));
      const quiet = usable !== null && usable.length > 0 && !usable.some(isActivePool);
      const largest = quiet ? bySize(usable)[0] : null;
      const history = largest ? await tradeHistory(largest.address) : undefined;
      // What the models before v10 looked up: the largest of all pools, when none at all traded.
      const largestAll = pools !== null && pools.length > 0 && !pools.some(isActivePool) ? bySize(pools)[0] : null;
      const historyAllPools = largestAll && largestAll.address !== largest?.address ? await tradeHistory(largestAll.address) : undefined;
      const info = quiet ? await tokenInfo(b.address) : undefined;
      // Model v9: the largest holders, to check that a pool quiet for more than a month still holds what it reports.
      const holders = quiet ? await topHolders(b.address) : undefined;
      const q = await app<QuoteResponse>(`/api/quote?mint=${b.address}&amount=${b.balance_raw}`);
      // A full balance far larger than the pools often gets no route or a degenerate one: see what parts of it sell for.
      let ladder: LadderStep[] | null = null;
      if (q && needsParts(Number(b.value_usd), q.status, q.quoteUsd)) {
        ladder = [];
        for (const fraction of PART_FRACTIONS) {
          const part = partAmount(b.balance_raw, fraction);
          if (part === "0") continue;
          const pq = await app<QuoteResponse>(`/api/quote?mint=${b.address}&amount=${part}`);
          ladder.push({ fraction, status: pq ? pq.status : "error", quoteUsd: pq?.quoteUsd ?? null });
        }
      }
      observations.push({
        wallet,
        mint: b.address,
        rank,
        amountRaw: b.balance_raw,
        priceUsd: b.price_usd,
        valueUsd: b.value_usd,
        totalReserveUsd: b.total_reserve_in_usd,
        pools,
        light: light.get(b.address) ?? null,
        ...(quiet ? { history, info, topHolders: holders } : {}),
        ...(historyAllPools !== undefined ? { historyAllPools } : {}),
        quotePrices,
        quotePricesOnchain,
        listedOthers,
        ladder,
        inputsFetchedAt,
        status: q ? q.status : "error",
        quoteUsd: q?.quoteUsd ?? null,
        jupiterImpactPct: q?.priceImpactPct ?? null,
        route: q?.route ?? [],
        quoteFetchedAt: q?.source.fetchedAt ?? new Date().toISOString(),
      });
    }
    save();
    console.error(`wallets ${walletsUsed.length}/${MAX_WALLETS}  observations ${observations.length}`);
  }

  save();
  console.error(`done: saved ${observations.length} observations from ${walletsUsed.length} wallets to ${OUT}`);
}
main();
