import "server-only";
import Decimal from "decimal.js";
import { BASE_ASSET_MINTS, DEFAULT_FEE, evaluateToken, parseNum, walletTotals } from "../engine/exit";
import { DEFAULT_PARTICIPATION } from "../engine/plan";
import { computeRisk, LIQUIDITY_EVENT_DEXES, REMOVAL_WINDOW_DAYS, type PoolEvents } from "../engine/risk";
import type { PoolInput } from "../engine/types";
import type { PoolSummary, Source, TokenReport, WalletReport } from "../report-types";
import { getRemoveEvents, getTokenPools, getWalletBalancesPage, getWalletPnl, type CgBalance, type CgPool, type CgPnl } from "./coingecko";
import { getMintAuthorities } from "./solana";

export const DEEP_TOKENS = 20;
export const QUOTE_TOKENS = 10;
const EVENT_POOLS_PER_TOKEN = 3;
/** Total time budget for one report; secondary data that arrives later is skipped (and cached). */
const BUDGET_MS = 4300;
const MIN_WAIT_MS = 300;

const SRC = {
  balances: "CoinGecko GET /onchain/wallets/{address}/balances",
  pools: "CoinGecko GET /onchain/networks/solana/tokens/{token_address}/pools",
  events: "CoinGecko GET /onchain/networks/solana/pools/{pool_address}/liquidity_events",
  pnl: "CoinGecko GET /onchain/wallets/{address}/pnl",
  rpc: "Solana RPC getMultipleAccounts (mint account)",
};

function uiBalance(b: CgBalance): string {
  if (b.balance) return b.balance;
  return new Decimal(b.balance_raw || "0").div(new Decimal(10).pow(b.decimals || 0)).toFixed();
}

function toPoolInput(p: CgPool): PoolInput {
  return {
    address: p.address,
    dex: p.dex,
    name: p.name,
    reserveUsd: p.reserve_in_usd,
    volume24hUsd: p.volume_h24,
    transactions24h: p.transactions_h24,
    createdAt: p.pool_created_at,
  };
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

  // Page 1 holds the 100 largest holdings, which always include the 20 analysed in depth.
  const page1Priced = bal.balances
    .filter((b) => b.network === "solana" && parseNum(b.price_usd) && parseNum(b.value_usd))
    .sort((a, b) => Number(b.value_usd) - Number(a.value_usd));
  const deepSet = new Set(page1Priced.filter((b) => !BASE_ASSET_MINTS.has(b.address)).slice(0, DEEP_TOKENS).map((b) => b.address));

  // Page 2 (smaller holdings) and the RPC mint lookups run in parallel with the pool analysis.
  const splPriced = (rows: CgBalance[]) => rows.filter((b) => b.token_type === "spl" && parseNum(b.price_usd) && parseNum(b.value_usd)).map((b) => b.address);
  const auth1P = getMintAuthorities(splPriced(bal.balances)).catch(() => new Map<string, never>());
  const restP = (async () => {
    const extra = bal.total_holdings > 100 ? await getWalletBalancesPage(address, 2).catch(() => null) : null;
    const auth2 = extra ? await getMintAuthorities(splPriced(extra.balances)).catch(() => new Map()) : new Map();
    const auth1 = await auth1P;
    return { extra, authorities: new Map([...auth1, ...auth2]) };
  })();

  // Level 2 pools, then liquidity removals (last 7 days), pipelined per token.
  const since = now.getTime() - REMOVAL_WINDOW_DAYS * 86_400_000;
  const poolsAt = new Date().toISOString();
  const eventsAt = poolsAt;
  const poolsByToken = new Map<string, CgPool[]>();
  const eventsByToken = new Map<string, PoolEvents[]>();
  const deepP = Promise.all(
    [...deepSet].map(async (mint) => {
      let pools: CgPool[];
      try {
        pools = await getTokenPools(mint);
      } catch {
        warnings.push(`Pool data unavailable for ${mint}; using the wallet-level reserve estimate.`);
        return;
      }
      poolsByToken.set(mint, pools);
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
      eventsByToken.set(mint, res);
    }),
  );

  // Keep the report under the 5 s target: wait for secondary data until the deadline, then use
  // whatever has arrived. Unfinished calls keep running and fill the cache for the next load.
  let late = false;
  const timeLeft = () => Math.max(MIN_WAIT_MS, started + BUDGET_MS - Date.now());
  const until = <T,>(p: Promise<T>, fallback: T): Promise<T> =>
    Promise.race([p, new Promise<T>((r) => setTimeout(() => ((late = true), r(fallback)), timeLeft()))]);
  const [rest, , pnl] = await Promise.all([
    until(restP, null),
    until(deepP, undefined),
    until(pnlP, null),
  ]);
  const partial = late;
  if (partial) warnings.push("Some checks were still running when this report was built; it refreshes automatically.");
  const rpcAt = new Date().toISOString();
  const auth = rest?.authorities ?? (await until(auth1P, new Map()));
  const all = rest?.extra ? bal.balances.concat(rest.extra.balances) : bal.balances;
  if (splPriced(all).length && auth.size === 0) warnings.push("Solana RPC did not answer; freeze authority was not checked.");
  if (bal.total_holdings > all.length) warnings.push(`Wallet has ${bal.total_holdings} holdings; the ${all.length} largest by value were analysed.`);
  const rows = all.filter((b) => b.network === "solana");
  const priced = rows.filter((b) => parseNum(b.price_usd) && parseNum(b.value_usd));

  const pnlAt = new Date().toISOString();
  const pnlBy = new Map((pnl?.token_stats ?? []).map((t) => [t.address, t]));

  const build = (b: CgBalance): TokenReport => {
    const pools = poolsByToken.get(b.address);
    const exit = evaluateToken({
      address: b.address,
      symbol: b.symbol,
      name: b.name,
      balance: uiBalance(b),
      priceUsd: b.price_usd,
      valueUsd: b.value_usd,
      totalReserveUsd: b.total_reserve_in_usd,
      pools: pools?.map(toPoolInput),
    });
    const a = auth.get(b.address);
    const poolEvents = eventsByToken.get(b.address) ?? [];
    const covByPool = new Map(poolEvents.map((p) => [p.poolAddress, p.coverage]));
    const risk =
      exit.paperValue > 0 && exit.level !== "base"
        ? computeRisk({
            paperValue: exit.paperValue,
            pools: pools?.map(toPoolInput) ?? [],
            poolEvents,
            freezeAuthority: a?.freezeAuthority,
            now,
          })
        : null;
    // Without pool data we cannot judge volume, so drop the volume-based flags for level-1 tokens.
    const riskFlags = (risk?.flags ?? []).filter((f) => pools || f.code === "freezable");
    const p = pnlBy.get(b.address);
    const paperPnl = p ? parseNum(p.unrealized_pnl_usd) : null;
    const tokenSources: Source[] = [{ endpoint: SRC.balances, fetchedAt: balancesAt }];
    if (pools) tokenSources.push({ endpoint: SRC.pools, fetchedAt: poolsAt });
    if (poolEvents.some((e) => e.coverage === "covered")) tokenSources.push({ endpoint: SRC.events, fetchedAt: eventsAt });
    if (a) tokenSources.push({ endpoint: SRC.rpc, fetchedAt: rpcAt });
    if (paperPnl) tokenSources.push({ endpoint: SRC.pnl, fetchedAt: pnlAt });
    const pools2: PoolSummary[] = (pools ?? []).map((x) => ({
      address: x.address,
      name: x.name,
      dex: x.dex,
      reserveUsd: parseNum(x.reserve_in_usd)?.toNumber() ?? null,
      volume24hUsd: parseNum(x.volume_h24)?.toNumber() ?? null,
      createdAt: x.pool_created_at,
      eventsCoverage: covByPool.get(x.address) ?? "not_checked",
    }));
    return {
      ...exit,
      flags: [...exit.flags, ...riskFlags],
      amountRaw: b.balance_raw,
      decimals: b.decimals,
      h24PriceChange: parseNum(b.h24_price_change_percentage)?.toNumber() ?? null,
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
  const unpriced = rows.filter((b) => !(parseNum(b.price_usd) && parseNum(b.value_usd))).map(build);
  tokens.sort((x, y) => y.paperValue - y.exitValue - (x.paperValue - x.exitValue));

  if (poolsByToken.size) sources.push({ endpoint: SRC.pools, fetchedAt: poolsAt });
  if (eventsByToken.size) sources.push({ endpoint: SRC.events, fetchedAt: eventsAt });
  if (auth.size) sources.push({ endpoint: SRC.rpc, fetchedAt: rpcAt });
  if (pnl) sources.push({ endpoint: SRC.pnl, fetchedAt: pnlAt });

  const withPnl = tokens.filter((t) => t.pnl);
  const quoteCandidates = [...tokens]
    .filter((t) => t.level !== "base" && t.paperValue > 0)
    .sort((x, y) => y.paperValue - x.paperValue)
    .slice(0, QUOTE_TOKENS)
    .map((t) => ({ address: t.address, symbol: t.symbol, amountRaw: t.amountRaw, estimate: t.estimatedExitValue }));

  return {
    address,
    fetchedAt: balancesAt,
    totals: walletTotals(tokens),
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
    assumptions: { fee: DEFAULT_FEE, participation: DEFAULT_PARTICIPATION, deepTokens: deepSet.size },
    sources,
    warnings,
    partial,
  };
}
