import "server-only";
import Decimal from "decimal.js";
import { after } from "next/server";
import { BASE_ASSET_MINTS, countsTowardDepth, DEEP_TOKENS, exitPools, DEFAULT_FEE, evaluateToken, LIGHT_TOKENS, longQuietPools, parseNum, poolTerms, TRADE_TOKENS, walletTotals } from "../engine/exit";
import { DEFAULT_PARTICIPATION } from "../engine/plan";
import { computeRisk, LIQUIDITY_EVENT_DEXES, REMOVAL_WINDOW_DAYS, type PoolEvents } from "../engine/risk";
import type { PoolSummary, Source, TokenReport, WalletReport } from "../report-types";
import { getQuoteAssetPrices, getRemoveEvents, getTokenPools, getTokensLight, getWalletBalancesPage, getWalletPnl, type CgBalance, type CgPnl, type CgPool, type CgTokenLight } from "./coingecko";
import { completePoolData, type TokenPoolData } from "./pooldata";
import { quoteTokens } from "../engine/partial";
import { getMintAuthorities } from "./solana";
import { iconMint } from "../token-image";

/** Liquidity removals are looked up for the largest tokens only; they cost up to 3 calls per token. */
const EVENT_TOKENS = 20;
const EVENT_POOLS_PER_TOKEN = 3;
/** Total time budget for one report; secondary data that arrives later is skipped (and cached). */
const BUDGET_MS = 4300;
const MIN_WAIT_MS = 300;
/** Trades (depth and fee measured from them) are waited for until this long before the budget ends. */
const TRADES_MARGIN_MS = 800;

const SRC = {
  balances: "CoinGecko GET /onchain/wallets/{address}/balances",
  pools: "CoinGecko GET /onchain/networks/solana/tokens/{token_address}/pools",
  sides: "CoinGecko GET /onchain/networks/solana/pools/multi/{addresses}?include_composition=true",
  history: "CoinGecko GET /onchain/networks/solana/pools/{pool_address}/ohlcv/day",
  holders: "CoinGecko GET /onchain/networks/solana/tokens/{address}/top_holders",
  light: "CoinGecko GET /onchain/networks/solana/tokens/multi/{addresses}",
  market: "CoinGecko GET /simple/token_price/solana (SOL, USDC, USDT, and which other pool tokens have a market price)",
  trades: "CoinGecko GET /onchain/networks/solana/pools/{pool_address}/trades",
  events: "CoinGecko GET /onchain/networks/solana/pools/{pool_address}/liquidity_events",
  pnl: "CoinGecko GET /onchain/wallets/{address}/pnl",
  rpc: "Solana RPC getMultipleAccounts (mint account)",
};

const isPricedBalance = (b: CgBalance): boolean => (parseNum(b.price_usd)?.gt(0) ?? false) && (parseNum(b.value_usd)?.gt(0) ?? false);
const NON_POOL_RISK_FLAGS = new Set(["freezable", "mintable", "price_collapse"]);

function uiBalance(b: CgBalance): string {
  if (b.balance) return b.balance;
  return new Decimal(b.balance_raw || "0").div(new Decimal(10).pow(b.decimals || 0)).toFixed();
}

export async function buildReport(address: string): Promise<WalletReport> {
  const now = new Date();
  const started = Date.now();
  const warnings: string[] = [];
  const sources: Source[] = [];

  // Start PnL in parallel with balances; it is optional.
  const pnlP: Promise<CgPnl | null> = getWalletPnl(address).catch(() => null);

  const page1 = await getWalletBalancesPage(address, 1);
  const bal = page1!;
  const balancesAt = new Date().toISOString();
  sources.push({ endpoint: SRC.balances, fetchedAt: balancesAt });

  // Page 1 holds the 100 largest holdings, which always include the 40 analysed in depth.
  const page1Priced = bal.balances
    .filter((b) => b.network === "solana" && isPricedBalance(b))
    .sort((a, b) => Number(b.value_usd) - Number(a.value_usd));
  const deepList = page1Priced.filter((b) => !BASE_ASSET_MINTS.has(b.address)).slice(0, DEEP_TOKENS).map((b) => b.address);
  const deepSet = new Set(deepList);
  // The next tokens get one multi-token call per 50: a fresh price and whether they traded at all.
  const lightList = page1Priced.filter((b) => !BASE_ASSET_MINTS.has(b.address)).slice(DEEP_TOKENS, DEEP_TOKENS + LIGHT_TOKENS).map((b) => b.address);
  const lightAt = new Date().toISOString();
  const light1P: Promise<Map<string, CgTokenLight>> = lightList.length ? getTokensLight(lightList).catch(() => new Map()) : Promise.resolve(new Map());
  const eventSet = new Set(deepList.slice(0, EVENT_TOKENS));
  // Icons for the tokens that call leaves out (those analysed in depth, and SOL, USDC and USDT):
  // one more call of at most 43 tokens. An icon is only shown; no figure depends on it.
  const iconList = [...new Set([...page1Priced.filter((b) => BASE_ASSET_MINTS.has(b.address)).map((b) => iconMint(b.address)), ...deepList])];
  const iconsP: Promise<Map<string, CgTokenLight>> = iconList.length ? getTokensLight(iconList).catch(() => new Map()) : Promise.resolve(new Map());

  // SOL, USDC and USDT held in the wallet are valued at CoinGecko's market price: the balances
  // endpoint's own price for SOL can lag it by a few percent for hours (docs/data-check.md).
  const marketAt = new Date().toISOString();
  const holdsBase = page1Priced.some((b) => BASE_ASSET_MINTS.has(b.address));
  const marketP: Promise<Record<string, string>> = holdsBase ? getQuoteAssetPrices().then((m) => Object.fromEntries(m), () => ({})) : Promise.resolve({});

  // Page 2 (smaller holdings) and the RPC mint lookups run in parallel with the pool analysis.
  const splPriced = (rows: CgBalance[]) => rows.filter((b) => b.token_type === "spl" && isPricedBalance(b)).map((b) => b.address);
  const auth1P = getMintAuthorities(splPriced(bal.balances)).catch(() => new Map<string, never>());
  const restP = (async () => {
    const extra = bal.total_holdings > 100 ? await getWalletBalancesPage(address, 2).catch(() => null) : null;
    const auth2 = extra ? await getMintAuthorities(splPriced(extra.balances)).catch(() => new Map()) : new Map();
    const auth1 = await auth1P;
    return { extra, authorities: new Map([...auth1, ...auth2]) };
  })();

  // The holdings on page 2 get the same multi-token call once that page is in: without it a token
  // that stopped trading would keep the reserve the balances endpoint reports for it.
  const light2P: Promise<Map<string, CgTokenLight>> = restP.then((r) => {
    const more = (r.extra?.balances ?? [])
      .filter((b) => b.network === "solana" && isPricedBalance(b) && !BASE_ASSET_MINTS.has(b.address) && !deepSet.has(b.address))
      .sort((a, b) => Number(b.value_usd) - Number(a.value_usd))
      .slice(0, Math.max(0, LIGHT_TOKENS - lightList.length))
      .map((b) => b.address);
    return more.length ? getTokensLight(more).catch(() => new Map<string, CgTokenLight>()) : new Map<string, CgTokenLight>();
  });

  // Level 2 pools, then liquidity removals (last 7 days), pipelined per token.
  const since = now.getTime() - REMOVAL_WINDOW_DAYS * 86_400_000;
  const poolsAt = new Date().toISOString();
  const eventsAt = poolsAt;
  const poolsByToken = new Map<string, TokenPoolData>();
  const eventsByToken = new Map<string, PoolEvents[]>();
  // The largest tokens also get their main pools' recent trades: depth and fee measured, not assumed.
  const tradeSet = new Set(deepList.slice(0, TRADE_TOKENS));
  const pendingTrades: Promise<unknown>[] = [];
  const deepP = (async () => {
    // All pool lists first, so the per-side balances of every pool go out in one batch of calls.
    // Liquidity events start as each list arrives and run on their own queue.
    const lists = await Promise.all(
      [...deepSet].map(async (mint) => {
        try {
          const pools = await getTokenPools(mint);
          return { mint, pools, eventsP: eventSet.has(mint) ? loadEvents(pools).catch(() => null) : null };
        } catch {
          warnings.push(`Pool data unavailable for ${mint}; using the wallet-level reserve estimate.`);
          return null;
        }
      }),
    );
    await Promise.all(
      lists.map(async (x) => {
        if (!x) return;
        const data = await completePoolData(x.pools, x.mint, now.getTime(), { trades: tradeSet.has(x.mint), tradesBy: started + BUDGET_MS - TRADES_MARGIN_MS });
        poolsByToken.set(x.mint, data);
        if (data.pending) pendingTrades.push(data.pending);
        const res = await x.eventsP;
        if (res) eventsByToken.set(x.mint, res);
      }),
    );
  })();
  async function loadEvents(pools: CgPool[]): Promise<PoolEvents[]> {
    const ranked = [...pools].sort((a, b) => Number(b.reserve_in_usd ?? 0) - Number(a.reserve_in_usd ?? 0));
    const covered = ranked.filter((p) => LIQUIDITY_EVENT_DEXES.has(p.dex)).slice(0, EVENT_POOLS_PER_TOKEN);
    const res: PoolEvents[] = await Promise.all(
      covered.map(async (p): Promise<PoolEvents> => {
        try {
          const ev = await getRemoveEvents(p.address, since);
          if (ev === null) return { poolAddress: p.address, dex: p.dex, coverage: "not_covered", events: [] };
          return {
            poolAddress: p.address,
            dex: p.dex,
            coverage: "covered",
            events: ev.map((e) => ({ poolAddress: p.address, kind: e.kind, volumeUsd: e.volume_in_usd, blockTimestamp: e.block_timestamp, txHash: e.tx_hash })),
          };
        } catch {
          return { poolAddress: p.address, dex: p.dex, coverage: "error", events: [] };
        }
      }),
    );
    for (const p of ranked) if (!LIQUIDITY_EVENT_DEXES.has(p.dex)) res.push({ poolAddress: p.address, dex: p.dex, coverage: "not_covered", events: [] });
    return res;
  }

  // Keep the report under the 5 s target: wait for secondary data until the deadline, then use
  // whatever has arrived. Unfinished calls keep running and fill the cache for the next load.
  let late = false;
  const timeLeft = () => Math.max(MIN_WAIT_MS, started + BUDGET_MS - Date.now());
  const until = <T,>(p: Promise<T>, fallback: T): Promise<T> =>
    Promise.race([p, new Promise<T>((r) => setTimeout(() => ((late = true), r(fallback)), timeLeft()))]);
  // Icons that miss the deadline are left out without marking the report partial.
  const iconsBy = Promise.race([iconsP, new Promise<Map<string, CgTokenLight>>((r) => setTimeout(() => r(new Map()), timeLeft()))]);
  const [rest, , pnl, light1, light2, market, icons] = await Promise.all([
    until(restP, null),
    until(deepP, undefined),
    until(pnlP, null),
    until(light1P, new Map<string, CgTokenLight>()),
    until(light2P, new Map<string, CgTokenLight>()),
    until(marketP, {} as Record<string, string>),
    iconsBy,
  ]);
  const light = new Map([...light1, ...light2]);
  const images = new Map<string, string>();
  for (const [mint, t] of [...icons, ...light]) if (t.image_url) images.set(mint, t.image_url);
  if (pendingTrades.length) late = true;
  const partial = late;
  if (partial) {
    // On serverless hosts the function is frozen once the response is sent. `after` keeps it alive
    // until the unfinished calls settle, so they really do fill the cache for the client's refresh.
    try {
      after(() => Promise.allSettled([restP, deepP, pnlP, light1P, light2P, marketP, iconsP, ...pendingTrades]));
    } catch {
      // Not inside a request (scripts, tests): the promises simply keep running.
    }
  }
  if (partial) warnings.push("Some checks were still running when this report was built; it refreshes automatically.");
  const rpcAt = new Date().toISOString();
  const auth = rest?.authorities ?? (await until(auth1P, new Map()));
  const all = rest?.extra ? bal.balances.concat(rest.extra.balances) : bal.balances;
  if (splPriced(all).length && auth.size === 0) warnings.push("Solana RPC did not answer; freeze authority was not checked.");
  if (bal.total_holdings > all.length) warnings.push(`Wallet has ${bal.total_holdings} holdings; the ${all.length} largest by value were analysed.`);
  const rows = all.filter((b) => b.network === "solana");
  const priced = rows.filter(isPricedBalance);

  const pnlAt = new Date().toISOString();
  const pnlBy = new Map((pnl?.token_stats ?? []).map((t) => [t.address, t]));

  const build = (b: CgBalance): TokenReport => {
    const data = poolsByToken.get(b.address);
    const pools = data?.pools;
    const inputs = data?.inputs;
    const lt = light.get(b.address);
    const exit = evaluateToken({
      address: b.address,
      symbol: b.symbol,
      name: b.name,
      balance: uiBalance(b),
      priceUsd: b.price_usd,
      valueUsd: b.value_usd,
      totalReserveUsd: b.total_reserve_in_usd,
      pools: inputs,
      quietDays: data?.quietDays,
      holders: data?.holders,
      quotePrices: BASE_ASSET_MINTS.has(b.address) ? market : data?.quotePrices,
      listedMints: data?.listedMints,
      light: lt ? { priceUsd: lt.price_usd, volume24hUsd: lt.volume_h24 } : undefined,
    });
    const a = auth.get(b.address);
    const poolEvents = eventsByToken.get(b.address) ?? [];
    const covByPool = new Map(poolEvents.map((p) => [p.poolAddress, p.coverage]));
    const usable = inputs ? exitPools(inputs, b.address) : [];
    const usableAddrs = new Set(usable.map((p) => p.address));
    const h24PriceChange = parseNum(b.h24_price_change_percentage)?.toNumber() ?? null;
    const risk =
      exit.paperValue > 0 && exit.level !== "base"
        ? computeRisk({
            paperValue: exit.paperValue,
            pools: usable,
            poolEvents: poolEvents.filter((e) => usableAddrs.has(e.poolAddress)),
            freezeAuthority: a?.freezeAuthority,
            mintAuthority: a?.mintAuthority,
            h24PriceChange,
            now,
          })
        : null;
    // Without pool data we cannot judge volume, so drop the volume-based flags for level-1 tokens.
    // "No trades in 24h" from the model already covers "No volume".
    const quiet = exit.flags.some((f) => f.code === "no_trades");
    const riskFlags = (risk?.flags ?? []).filter((f) => (pools || NON_POOL_RISK_FLAGS.has(f.code)) && !(quiet && f.code === "slow_exit"));
    const p = pnlBy.get(b.address);
    const paperPnl = p ? parseNum(p.unrealized_pnl_usd) : null;
    const tokenSources: Source[] = [{ endpoint: SRC.balances, fetchedAt: balancesAt }];
    if (pools) tokenSources.push({ endpoint: SRC.pools, fetchedAt: poolsAt });
    if (data?.hasSides) tokenSources.push({ endpoint: SRC.sides, fetchedAt: poolsAt });
    if (typeof data?.quietDays === "number") tokenSources.push({ endpoint: SRC.history, fetchedAt: poolsAt });
    if (data?.holders) tokenSources.push({ endpoint: SRC.holders, fetchedAt: poolsAt });
    if (lt) tokenSources.push({ endpoint: SRC.light, fetchedAt: lightAt });
    if (data && Object.keys(data.quotePrices).length) tokenSources.push({ endpoint: SRC.market, fetchedAt: poolsAt });
    if (typeof exit.walletPriceUsd === "number") tokenSources.push({ endpoint: SRC.market, fetchedAt: marketAt });
    if (data?.tradeFits) tokenSources.push({ endpoint: SRC.trades, fetchedAt: poolsAt });
    if (poolEvents.some((e) => e.coverage === "covered")) tokenSources.push({ endpoint: SRC.events, fetchedAt: eventsAt });
    if (a) tokenSources.push({ endpoint: SRC.rpc, fetchedAt: rpcAt });
    if (paperPnl) tokenSources.push({ endpoint: SRC.pnl, fetchedAt: pnlAt });
    const held = inputs && data?.holders ? longQuietPools(usable, b.address, data.holders) : null;
    const pools2: PoolSummary[] = (inputs ?? []).map((x) => {
      const spent = !usable.includes(x);
      const counted = !spent && countsTowardDepth(x, usable, data?.quietDays, held);
      const terms = counted ? poolTerms(exit.quietDays !== null ? { ...x, tradeFit: null } : x, b.address, data?.quotePrices) : null;
      return {
        address: x.address,
        name: x.name,
        dex: x.dex,
        reserveUsd: parseNum(x.reserveUsd)?.toNumber() ?? null,
        volume24hUsd: parseNum(x.volume24hUsd)?.toNumber() ?? null,
        createdAt: x.createdAt,
        counted,
        spentCurve: spent,
        depthUsd: terms ? terms.depth.toNumber() : null,
        depthBasis: terms ? terms.basis : null,
        tokenSideUsd: terms?.tokenSideUsd?.toNumber() ?? null,
        otherSideUsd: terms?.otherSideUsd?.toNumber() ?? null,
        capUsd: terms ? terms.cap.toNumber() : null,
        tradePairs: terms?.basis === "trades" || terms?.fee != null ? (x.tradeFit?.pairs ?? null) : null,
        fee: terms?.fee ?? null,
        eventsCoverage: covByPool.get(x.address) ?? "not_checked",
      };
    });
    return {
      ...exit,
      image: images.get(iconMint(b.address)) ?? null,
      flags: [...exit.flags, ...riskFlags],
      amountRaw: b.balance_raw,
      decimals: b.decimals,
      h24PriceChange,
      deep: !!pools,
      pools: pools2,
      risk: pools ? risk : null,
      pnl:
        paperPnl && exit.paperValue > 0
          ? {
              paperPnl: paperPnl.toNumber(),
              exitPnl: paperPnl.add(exit.exitValue).sub(exit.paperValue).toNumber(),
              averageBuyPriceUsd: parseNum(p!.average_buy_price_usd)?.gt(0) ? Number(p!.average_buy_price_usd) : null,
            }
          : null,
      freezeAuthority: a?.freezeAuthority ?? null,
      mintAuthority: a?.mintAuthority ?? null,
      sources: tokenSources,
    };
  };

  const tokens = priced.map(build);
  const unpriced = rows.filter((b) => !isPricedBalance(b)).map(build);
  tokens.sort((x, y) => y.paperValue - y.exitValue - (x.paperValue - x.exitValue));

  if (poolsByToken.size) sources.push({ endpoint: SRC.pools, fetchedAt: poolsAt });
  if ([...poolsByToken.values()].some((x) => x.hasSides)) sources.push({ endpoint: SRC.sides, fetchedAt: poolsAt });
  if ([...poolsByToken.values()].some((x) => typeof x.quietDays === "number")) sources.push({ endpoint: SRC.history, fetchedAt: poolsAt });
  if ([...poolsByToken.values()].some((x) => x.holders)) sources.push({ endpoint: SRC.holders, fetchedAt: poolsAt });
  if (light.size) sources.push({ endpoint: SRC.light, fetchedAt: lightAt });
  if ([...poolsByToken.values()].some((x) => Object.keys(x.quotePrices).length)) sources.push({ endpoint: SRC.market, fetchedAt: poolsAt });
  else if (tokens.some((t) => typeof t.walletPriceUsd === "number")) sources.push({ endpoint: SRC.market, fetchedAt: marketAt });
  if ([...poolsByToken.values()].some((x) => x.tradeFits)) sources.push({ endpoint: SRC.trades, fetchedAt: poolsAt });
  if (eventsByToken.size) sources.push({ endpoint: SRC.events, fetchedAt: eventsAt });
  if (auth.size) sources.push({ endpoint: SRC.rpc, fetchedAt: rpcAt });
  if (pnl) sources.push({ endpoint: SRC.pnl, fetchedAt: pnlAt });

  const withPnl = tokens.filter((t) => t.pnl);
  const totals = walletTotals(tokens);
  const quoteCandidates = quoteTokens(tokens, totals.exitValue).map((t) => ({ address: t.address, symbol: t.symbol, amountRaw: t.amountRaw, estimate: t.estimatedExitValue, paperValue: t.paperValue }));

  return {
    address,
    fetchedAt: balancesAt,
    totals,
    tokens,
    unpriced,
    totalHoldings: bal.total_holdings,
    pnl: withPnl.length
      ? {
          paperPnl: withPnl.reduce((s, t) => s + t.pnl!.paperPnl, 0),
          exitPnl: withPnl.reduce((s, t) => s + t.pnl!.exitPnl, 0),
          tokensCovered: withPnl.length,
          realizedPnl: parseNum(pnl?.total_realized_pnl_usd)?.toNumber() ?? null,
        }
      : null,
    quoteCandidates,
    assumptions: { fee: DEFAULT_FEE, participation: DEFAULT_PARTICIPATION, deepTokens: deepSet.size, tradeTokens: tradeSet.size },
    sources,
    warnings,
    partial,
  };
}
