/**
 * Accuracy study (pure): compares model estimates and the naive paper value with live Jupiter
 * quotes over many positions. Errors use the same definition as the report:
 *   error = (value − quote) / quote, positive = too optimistic.
 *
 * The dataset stores raw inputs (CoinGecko balance row and pools) plus the quote, never an
 * estimate. `replay` runs a model version over those inputs, so two versions can be compared on
 * exactly the same positions.
 */
import { CONCENTRATED_DEXES, exitPools, mainPool, parseNum, quietDaysFrom, totalPoolReserve, totalPoolVolume } from "./exit";
import { bestOrder, type PartQuote } from "./partial";
import type { PoolInput, TokenExit, TokenInput } from "./types";

/** One sampled position: inputs as CoinGecko returned them, and what Jupiter quoted for it. */
export interface Sample {
  wallet: string;
  mint: string;
  /** Rank by paper value among the wallet's priced non-base tokens (1 = largest). */
  rank: number;
  amountRaw: string;
  priceUsd: string | null;
  valueUsd: string | null;
  totalReserveUsd: string | null;
  /** First page of the token's pools; [] when CoinGecko knows none; null when the call failed. */
  pools: PoolInput[] | null;
  /**
   * What CoinGecko's multi-token call returns for the token: its 24h volume and its top pool.
   * This is all a token outside the wallet's largest positions gets in the app.
   */
  light?: LightInput | null;
  /**
   * Days with trades in the largest pool, recorded when no pool traded in 24h. From the ninth
   * study on, spent pump.fun curves (isSpentCurve) are set aside first, as model v10 does.
   */
  history?: TradeHistory | null;
  /**
   * The same for the largest of all pools, recorded from the ninth study on when no pool at all
   * traded in 24h and that pool is a spent curve: what the models before v10 looked up.
   */
  historyAllPools?: TradeHistory | null;
  /**
   * Market USD prices of the tokens on the other side of the pools, by mint (CoinGecko
   * simple/token_price, requested with the inputs). Samples before the fourth study were given
   * them afterwards from CoinGecko's price history (see the file's `backfill` note); samples
   * before the third study do not have them.
   */
  quotePrices?: Record<string, string | number | null> | null;
  /**
   * The same from CoinGecko's onchain token endpoint (tokens/multi), which is what model v4 used.
   * It lagged the market for SOL in the third study, which is why v5 stopped using it.
   */
  quotePricesOnchain?: Record<string, string | number | null> | null;
  /**
   * CoinGecko's market price of every other token of the pools except SOL, USDC and USDT
   * (simple/token_price, requested with the inputs): a token CoinGecko has no market price for is
   * absent. Null when the call failed. Recorded from the sixth study on; earlier samples can be
   * given it from a later lookup with `withListed`.
   */
  listedOthers?: Record<string, string | number> | null;
  /**
   * Quotes for parts of the balance, requested right after the full-balance quote when that had
   * no route or paid under three quarters of paper value. Samples before the third study do not
   * have it.
   */
  ladder?: LadderStep[] | null;
  /**
   * The token's largest holders (CoinGecko top_holders, up to 40), recorded when no pool traded
   * in 24h. Null when the call failed. Recorded from the eighth study on; earlier samples can be
   * given them from a later lookup with `withHolders`.
   */
  topHolders?: { fetchedAt: string; holders: { address: string; amount: string }[] } | null;
  /** CoinGecko token info, recorded when no pool traded in 24h. */
  info?: { holders: number | null; gtScore: number | null; isHoneypot: string | boolean | null; freezeAuthority: string | null; mintAuthority: string | null } | null;
  inputsFetchedAt: string;
  status: "ok" | "no_route" | "error";
  /** USDC received for the full balance, from Jupiter. */
  quoteUsd: number | null;
  jupiterImpactPct: number | null;
  route: string[];
  quoteFetchedAt: string;
}

/** A quote for part of the balance (lib/engine/partial). */
export type LadderStep = PartQuote;

export interface LightInput {
  priceUsd: string | null;
  totalReserveUsd: string | null;
  volume24hUsd: string | null;
  topPool: PoolInput | null;
}

export interface TradeHistory {
  pool: string;
  /** Daily candles returned (at most 60). */
  candles: number;
  /** [unix seconds of the day, volume in USD] for days with volume, newest first. */
  days: [number, number][];
}

export interface AccuracyDataset {
  version: 2;
  startedAt: string;
  finishedAt: string;
  sampling: {
    description: string;
    rules: Record<string, unknown>;
    walletsScanned: number;
    walletsBelowMinimum: number;
    excluded: { files: string[]; wallets: number; tokens: number } | null;
  };
  sources: { inputs: string; quote: string };
  wallets: string[];
  observations: Sample[];
}

/** A model version that can be replayed over samples. */
export interface ModelSpec {
  key: string;
  label: string;
  /** How many of a wallet's largest tokens get pool data; the rest use the wallet-level reserve. */
  deepTokens: number;
  /** How many tokens after those get the multi-token row (24h volume, fresh price). */
  lightTokens?: number;
  /** How many of a wallet's largest tokens get their pools' trades looked up (models from v4). */
  tradeTokens?: number;
  /** True for a model that read the other tokens' prices from the onchain token endpoint (v4). */
  onchainPrices?: boolean;
  /** True for a model that sets spent pump.fun curves aside before asking when a token last traded (from v10). */
  spentCurves?: boolean;
  evaluate: (t: TokenInput) => TokenExit;
}

/** A sample with one model's estimate and the model-independent features used for grouping. */
export interface Observation {
  wallet: string;
  mint: string;
  rank: number;
  paperValue: number;
  estimate: number;
  /** pool = pool reserves; estimated = wallet-level total_reserve_in_usd; none = counted as $0. */
  level: "pool" | "estimated" | "none";
  /** Half of all reported pool reserves (wallet-level reserve when no pool is known). */
  refDepthUsd: number | null;
  mainPoolDex: string | null;
  concentrated: boolean;
  /** Trades in 24h across the token's pools; null when pools are unknown. */
  trades24h: number | null;
  volume24hUsd: number | null;
  status: Sample["status"];
  quoteUsd: number | null;
  route: string[];
  /**
   * The most any single order paid: the full-balance quote or a part of the balance, whichever is
   * higher. Null when nothing could be sold, or when no part was quoted and the full quote failed.
   */
  bestSaleUsd: number | null;
  /** Share of the balance that paid `bestSaleUsd` (1 = the full balance). */
  bestSaleFraction: number | null;
  /** True when parts of the balance were quoted for this position. */
  hasLadder: boolean;
}

/** One answer of CoinGecko simple/token_price, as kept in data/study/listed-others-*.json. */
export interface ListedLookup {
  calls: { fetchedAt: string; asked: string[]; status: number; body: Record<string, { usd?: number }> | null }[];
}

/**
 * Samples collected before the sixth study, given the market prices of their pools' other tokens
 * from a lookup made afterwards. Whether CoinGecko lists a token changes slowly, so a lookup a
 * few hours later says what the collector would have recorded for nearly every token.
 */
export function withListed(samples: Sample[], lookup: ListedLookup): Sample[] {
  const prices = new Map<string, string>();
  const asked = new Set<string>();
  for (const c of lookup.calls) {
    if (c.status !== 200 || !c.body) continue;
    for (const m of c.asked) asked.add(m);
    for (const [m, v] of Object.entries(c.body)) if (typeof v?.usd === "number" && v.usd > 0) prices.set(m, String(v.usd));
  }
  return samples.map((s) => {
    if (!s.pools || s.listedOthers !== undefined) return s;
    const others = [...new Set(s.pools.map((p) => (p.baseToken === s.mint ? p.quoteToken : p.quoteToken === s.mint ? p.baseToken : undefined)).filter((m): m is string => !!m))];
    // A token the lookup never asked about is not known to be unlisted: leave the sample as it was.
    if (others.some((m) => !asked.has(m))) return s;
    return { ...s, listedOthers: Object.fromEntries(others.filter((m) => prices.has(m)).map((m) => [m, prices.get(m)!])) };
  });
}

/** Answers of CoinGecko top_holders by mint, as kept in data/study/quiet-holders-*.json. */
export interface HoldersLookup {
  answers: Record<string, { fetchedAt: string; status: number; body: { data?: { attributes?: { holders?: { address: string; amount: string }[] } } } | null }>;
}

/**
 * Samples collected before the eighth study, given the largest holders of their quiet tokens from
 * a lookup made afterwards. The model reads holders only for a token whose largest pool has not
 * traded for more than a month, and such a pool holds on the day of the lookup what it held on
 * the day of the sample.
 */
export function withHolders(samples: Sample[], lookup: HoldersLookup): Sample[] {
  return samples.map((s) => {
    if (!s.pools || s.topHolders !== undefined || !s.history) return s;
    const a = lookup.answers[s.mint];
    const holders = a?.status === 200 ? a.body?.data?.attributes?.holders : undefined;
    if (!Array.isArray(holders)) return s;
    return { ...s, topHolders: { fetchedAt: a.fetchedAt, holders: holders.map((h) => ({ address: h.address, amount: h.amount })) } };
  });
}

/** The best single order among the full-balance quote and the quoted parts of it. */
export function bestSale(s: Pick<Sample, "status" | "quoteUsd" | "ladder">): { usd: number; fraction: number } | null {
  return bestOrder(s.status === "ok" ? s.quoteUsd : null, s.ladder);
}

/** What a model is given for a sample: the same inputs the app would have had for that position. */
export function inputOf(s: Sample, model: ModelSpec): TokenInput {
  const deep = s.rank <= model.deepTokens;
  const history = model.spentCurves ? s.history : (s.historyAllPools ?? s.history);
  return {
      address: s.mint,
      symbol: "",
      name: "",
      balance: "0",
      priceUsd: s.priceUsd,
      valueUsd: s.valueUsd,
      totalReserveUsd: s.totalReserveUsd,
      // Trade fits are looked up for a wallet's largest tokens only; models before v4 ignore them.
      pools: s.pools !== null && deep ? (s.rank <= (model.tradeTokens ?? 0) ? s.pools : s.pools.map((p) => (p.tradeFit ? { ...p, tradeFit: null } : p))) : undefined,
      quotePrices: deep ? (model.onchainPrices ? (s.quotePricesOnchain ?? s.quotePrices) : s.quotePrices) : undefined,
      // Which of the pools' other tokens have a market price; models before v7 ignore it.
      listedMints: deep && s.listedOthers ? Object.keys(s.listedOthers) : undefined,
      // The largest holders of a token whose pools all went quiet; models before v9 ignore them.
      holders: deep && s.topHolders ? s.topHolders.holders : undefined,
      // Looked up only for tokens whose pools all went quiet; models before v3 ignore it.
      quietDays: deep && history ? quietDaysFrom(history.days.map((x) => x[0]), Date.parse(s.inputsFetchedAt)) : undefined,
      light: !deep && s.light && s.rank <= model.deepTokens + (model.lightTokens ?? 0) ? { priceUsd: s.light.priceUsd, volume24hUsd: s.light.volume24hUsd } : undefined,
  };
}

export function replay(samples: Sample[], model: ModelSpec): Observation[] {
  return samples.map((s) => {
    const usable = s.pools !== null ? exitPools(s.pools, s.mint) : null;
    const known = usable !== null && usable.length > 0;
    const exit = model.evaluate(inputOf(s, model));
    const poolReserve = known ? totalPoolReserve(usable!) : null;
    const reserve = poolReserve ?? parseNum(s.totalReserveUsd);
    const main = known ? mainPool(usable!) : null;
    const best = bestSale(s);
    return {
      wallet: s.wallet,
      mint: s.mint,
      rank: s.rank,
      paperValue: exit.paperValue,
      estimate: exit.estimatedExitValue,
      level: exit.level === "pool" || exit.level === "estimated" ? exit.level : "none",
      refDepthUsd: reserve && reserve.gt(0) ? reserve.div(2).toNumber() : null,
      mainPoolDex: main?.dex ?? null,
      concentrated: !!main && CONCENTRATED_DEXES.has(main.dex),
      trades24h: known ? usable!.reduce((n, p) => n + (p.transactions24h || 0), 0) : null,
      volume24hUsd: known ? totalPoolVolume(usable!) : null,
      status: s.status,
      quoteUsd: s.quoteUsd,
      route: s.route,
      bestSaleUsd: best?.usd ?? null,
      bestSaleFraction: best?.fraction ?? null,
      hasLadder: !!s.ladder && s.ladder.length > 0,
    };
  });
}

export interface ErrorStats {
  n: number;
  /** Median of |error|. */
  medianAbs: number | null;
  p75Abs: number | null;
  p90Abs: number | null;
  /** Median of the signed error: positive means too optimistic on balance. */
  medianSigned: number | null;
  /** Share of positions with |error| at or under 5%, 10%, 20%. */
  within5: number;
  within10: number;
  within20: number;
}

export interface Group {
  key: string;
  label: string;
  n: number;
  model: ErrorStats;
  paper: ErrorStats;
}

export interface HistogramBin {
  label: string;
  /** Inclusive lower and exclusive upper bound of the signed error; null = open ended. */
  from: number | null;
  to: number | null;
  model: number;
  paper: number;
}

/** Positions Jupiter could not route at all: their real exit value was $0. */
export interface Unsellable {
  n: number;
  paperUsd: number;
  /** What the model said these were worth, and how many it valued above $0. */
  modelUsd: number;
  modelAboveZero: number;
}

/**
 * The same positions scored against the best single order: the full-balance quote, or a part of
 * the balance when that paid more. Only samples from the third study on have parts quoted; for
 * earlier ones this equals the full-balance comparison.
 */
export interface BestOrderSummary {
  /** Positions whose parts were quoted: the full balance had no route or paid under 75% of paper value. */
  partsQuoted: number;
  /** Of those with a full-balance quote, how many had a part that paid as much or more. */
  partBeatFull: number;
  /** Positions with no route at full size, and how many of them sold in part. */
  noRouteAtFullSize: number;
  soldInPart: number;
  /** Positions something could be sold of, and errors against the best order. */
  sellable: number;
  model: ErrorStats;
  paper: ErrorStats;
  /** Only the positions whose parts were quoted: against the best order, and against the full-balance quote. */
  partsModel: ErrorStats;
  partsModelVsFull: ErrorStats;
  partsPaper: ErrorStats;
  /** Positions nothing could be sold of at any quoted size, and what the model said they were worth. */
  unsellable: Unsellable;
}

export interface AccuracySummary {
  positions: number;
  quoted: number;
  noRoute: number;
  failed: number;
  wallets: number;
  tokens: number;
  model: ErrorStats;
  paper: ErrorStats;
  /** Model errors over the quoted positions it gave a value above $0. */
  valued: ErrorStats;
  unsellable: Unsellable;
  /** Quoted positions the model counted as $0 (it refused to value them). */
  quotedAtZero: number;
  /** What Jupiter quoted for those positions in total: the price of that caution. */
  quotedAtZeroUsd: number;
  best: BestOrderSummary;
  bySize: Group[];
  byLevel: Group[];
  byPoolType: Group[];
  byActivity: Group[];
  histogram: HistogramBin[];
}

/** Quantile by linear interpolation between order statistics; null for an empty list. */
export function quantile(xs: number[], q: number): number | null {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (a.length === 0) return null;
  const pos = (a.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

export function errorStats(errors: number[]): ErrorStats {
  const e = errors.filter((x) => Number.isFinite(x));
  const abs = e.map(Math.abs);
  const share = (limit: number) => (e.length ? abs.filter((x) => x <= limit).length / e.length : 0);
  return {
    n: e.length,
    medianAbs: quantile(abs, 0.5),
    p75Abs: quantile(abs, 0.75),
    p90Abs: quantile(abs, 0.9),
    medianSigned: quantile(e, 0.5),
    within5: share(0.05),
    within10: share(0.1),
    within20: share(0.2),
  };
}

const relError = (value: number, quote: number) => (value - quote) / quote;

/** Position size relative to one-sided pool depth, V / D: how hard the sale leans on the pool. */
export const SIZE_BUCKETS: { key: string; label: string; from: number; to: number }[] = [
  { key: "lt1", label: "Under 1% of depth", from: 0, to: 0.01 },
  { key: "1to5", label: "1% to 5%", from: 0.01, to: 0.05 },
  { key: "5to20", label: "5% to 20%", from: 0.05, to: 0.2 },
  { key: "20to100", label: "20% to 100%", from: 0.2, to: 1 },
  { key: "gt100", label: "Larger than the pool depth", from: 1, to: Infinity },
];

export const HISTOGRAM_EDGES: { label: string; from: number | null; to: number | null }[] = [
  { label: "under −50%", from: null, to: -0.5 },
  { label: "−50 to −20%", from: -0.5, to: -0.2 },
  { label: "−20 to −10%", from: -0.2, to: -0.1 },
  { label: "−10 to −5%", from: -0.1, to: -0.05 },
  { label: "within ±5%", from: -0.05, to: 0.05 },
  { label: "+5 to +10%", from: 0.05, to: 0.1 },
  { label: "+10 to +20%", from: 0.1, to: 0.2 },
  { label: "+20 to +50%", from: 0.2, to: 0.5 },
  { label: "over +50%", from: 0.5, to: null },
];

const inBin = (x: number, from: number | null, to: number | null) => (from === null || x >= from) && (to === null || x < to);

type Quoted = Observation & { quoteUsd: number };

function group(key: string, label: string, rows: Quoted[]): Group {
  return {
    key,
    label,
    n: rows.length,
    model: errorStats(rows.map((o) => relError(o.estimate, o.quoteUsd))),
    paper: errorStats(rows.map((o) => relError(o.paperValue, o.quoteUsd))),
  };
}

export function summarize(observations: Observation[]): AccuracySummary {
  const quoted = observations.filter((o): o is Quoted => o.status === "ok" && o.quoteUsd !== null && o.quoteUsd > 0);
  const noRoute = observations.filter((o) => o.status === "no_route");
  const modelErrors = quoted.map((o) => relError(o.estimate, o.quoteUsd));
  const paperErrors = quoted.map((o) => relError(o.paperValue, o.quoteUsd));
  const sized = quoted.filter((o) => o.refDepthUsd !== null && o.refDepthUsd > 0);
  // Against the best single order: every position something could be sold of.
  type Sold = Observation & { bestSaleUsd: number };
  const sold = observations.filter((o): o is Sold => o.bestSaleUsd !== null && o.bestSaleUsd > 0);
  const withParts = sold.filter((o) => o.hasLadder);
  const unsold = observations.filter((o) => o.status === "no_route" && !(o.bestSaleUsd !== null && o.bestSaleUsd > 0));
  const best: BestOrderSummary = {
    partsQuoted: observations.filter((o) => o.hasLadder).length,
    partBeatFull: withParts.filter((o) => o.status === "ok" && o.bestSaleFraction !== null && o.bestSaleFraction < 1).length,
    noRouteAtFullSize: noRoute.length,
    soldInPart: noRoute.filter((o) => o.bestSaleUsd !== null && o.bestSaleUsd > 0).length,
    sellable: sold.length,
    model: errorStats(sold.map((o) => relError(o.estimate, o.bestSaleUsd))),
    paper: errorStats(sold.map((o) => relError(o.paperValue, o.bestSaleUsd))),
    partsModel: errorStats(withParts.map((o) => relError(o.estimate, o.bestSaleUsd))),
    partsModelVsFull: errorStats(withParts.filter((o): o is Sold & Quoted => o.status === "ok" && o.quoteUsd !== null && o.quoteUsd > 0).map((o) => relError(o.estimate, o.quoteUsd))),
    partsPaper: errorStats(withParts.map((o) => relError(o.paperValue, o.bestSaleUsd))),
    unsellable: {
      n: unsold.length,
      paperUsd: unsold.reduce((s, o) => s + o.paperValue, 0),
      modelUsd: unsold.reduce((s, o) => s + o.estimate, 0),
      modelAboveZero: unsold.filter((o) => o.estimate > 0).length,
    },
  };
  return {
    positions: observations.length,
    quoted: quoted.length,
    noRoute: noRoute.length,
    failed: observations.length - quoted.length - noRoute.length,
    wallets: new Set(observations.map((o) => o.wallet)).size,
    tokens: new Set(observations.map((o) => o.mint)).size,
    model: errorStats(modelErrors),
    paper: errorStats(paperErrors),
    valued: errorStats(quoted.filter((o) => o.estimate > 0).map((o) => relError(o.estimate, o.quoteUsd))),
    unsellable: {
      n: noRoute.length,
      paperUsd: noRoute.reduce((s, o) => s + o.paperValue, 0),
      modelUsd: noRoute.reduce((s, o) => s + o.estimate, 0),
      modelAboveZero: noRoute.filter((o) => o.estimate > 0).length,
    },
    quotedAtZero: quoted.filter((o) => o.estimate <= 0).length,
    quotedAtZeroUsd: quoted.filter((o) => o.estimate <= 0).reduce((t, o) => t + o.quoteUsd, 0),
    best,
    bySize: SIZE_BUCKETS.map((b) =>
      group(
        b.key,
        b.label,
        sized.filter((o) => {
          const r = o.paperValue / (o.refDepthUsd as number);
          return r >= b.from && r < b.to;
        }),
      ),
    ),
    byLevel: [
      group("pool", "Pool-level estimate (reserves of pools that traded)", quoted.filter((o) => o.level === "pool")),
      group("estimated", "Wallet-level estimate (total_reserve_in_usd)", quoted.filter((o) => o.level === "estimated")),
      group("none", "Counted as $0 (no pool traded in 24h)", quoted.filter((o) => o.level === "none")),
    ],
    byPoolType: [
      group("cpmm", "Main pool is constant-product", quoted.filter((o) => o.mainPoolDex !== null && !o.concentrated)),
      group("clmm", "Main pool is concentrated liquidity", quoted.filter((o) => o.concentrated)),
    ],
    byActivity: [
      group("traded", "At least one pool traded in the last 24h", quoted.filter((o) => o.trades24h !== null && o.trades24h > 0)),
      group("dead", "No pool traded in 24h", quoted.filter((o) => o.trades24h !== null && o.trades24h <= 0)),
      group("unknown", "No pool data", quoted.filter((o) => o.trades24h === null)),
    ],
    histogram: HISTOGRAM_EDGES.map((b) => ({
      ...b,
      model: modelErrors.filter((x) => inBin(x, b.from, b.to)).length,
      paper: paperErrors.filter((x) => inBin(x, b.from, b.to)).length,
    })),
  };
}
