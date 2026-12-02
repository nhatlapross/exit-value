/**
 * T1: call every endpoint the plan depends on with real wallets and save the raw
 * responses to fixtures/ with a timestamp. Run: npm run data-check
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const CG = "https://pro-api.coingecko.com/api/v3";
const JUP = "https://api.jup.ag/swap/v2";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WALLETS = (process.env.NEXT_PUBLIC_SAMPLE_WALLETS ?? "").split(",").filter(Boolean);
const OUT = path.resolve("fixtures");
mkdirSync(OUT, { recursive: true });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const summary: Record<string, unknown>[] = [];

async function call(name: string, url: string, headers: Record<string, string>, init?: RequestInit) {
  const started = Date.now();
  const res = await fetch(url, { ...init, headers: { ...headers, ...(init?.headers as object) } });
  const text = await res.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = text; }
  const rl: Record<string, string> = {};
  res.headers.forEach((v, k) => { if (/rate|limit|retry|remaining/i.test(k)) rl[k] = v; });
  const safeUrl = url.replace(/(api[_-]?key=)[^&]+/gi, "$1<redacted>");
  const env = { fetchedAt: new Date().toISOString(), url: safeUrl, status: res.status, ms: Date.now() - started, rateLimitHeaders: rl, body };
  writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(env, null, 2));
  summary.push({ name, status: res.status, ms: env.ms, rl });
  console.log(res.status, `${env.ms}ms`, name);
  return env;
}

const cg = (name: string, p: string) => call(name, CG + p, { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! });
const jup = (name: string, qs: string) => {
  const h: Record<string, string> = process.env.JUPITER_API_KEY ? { "x-api-key": process.env.JUPITER_API_KEY } : {};
  return call(name, `${JUP}/order?${qs}`, h);
};

async function main() {
  const pickedTokens: { mint: string; amount: string; wallet: string; symbol: string }[] = [];
  const pools: { addr: string; dex: string }[] = [];
  let noRoute: { mint: string; amount: string } | undefined;

  for (const [i, w] of WALLETS.entries()) {
    const bal: any = await cg(`balances-w${i + 1}`, `/onchain/wallets/${w}/balances?networks=solana&per_page=100`);
    await sleep(300);
    const rows: any[] = bal.body?.data?.attributes?.balances ?? [];
    const priced = rows.filter((r) => r.value_usd && r.token_type === "spl" && r.address !== USDC).slice(0, 3);
    const nop = rows.find((r) => r.token_type === "spl" && !r.price_usd);
    if (nop && !noRoute) noRoute = { mint: nop.address, amount: nop.balance_raw };
    for (const r of priced) pickedTokens.push({ mint: r.address, amount: r.balance_raw, wallet: w, symbol: r.symbol });
    await cg(`pnl-w${i + 1}`, `/onchain/wallets/${w}/pnl?networks=solana&per_page=50`);
    await sleep(300);
    await cg(`trades-w${i + 1}`, `/onchain/networks/solana/wallets/${w}/trades`);
    await sleep(300);
  }

  for (const [i, t] of pickedTokens.slice(0, 4).entries()) {
    const p: any = await cg(`pools-t${i + 1}-${t.symbol}`.replace(/[^\w-]/g, "_"), `/onchain/networks/solana/tokens/${t.mint}/pools?include=dex&page=1`);
    for (const x of p.body?.data ?? []) {
      pools.push({ addr: x.attributes.address, dex: x.relationships?.dex?.data?.id ?? "?" });
    }
    await sleep(300);
  }
  writeFileSync(path.join(OUT, "_pools-seen.json"), JSON.stringify(pools, null, 2));

  // liquidity events: one pool per distinct DEX id, to learn which DEXes are covered
  const seen = new Set<string>();
  for (const p of pools) {
    if (seen.has(p.dex)) continue;
    seen.add(p.dex);
    await cg(`liqevents-${p.dex}`.replace(/[^\w-]/g, "_"), `/onchain/networks/solana/pools/${p.addr}/liquidity_events?kind=remove`);
    await sleep(300);
  }

  // Jupiter: without taker, with taker, and a token expected to have no route
  const amount = (pickedTokens[0]?.amount ?? "1000000");
  const mint = pickedTokens[0]?.mint ?? "So11111111111111111111111111111111111111112";
  await jup("jup-order-no-taker", `inputMint=${mint}&outputMint=${USDC}&amount=${amount}`);
  await sleep(2100);
  await jup("jup-order-taker", `inputMint=${mint}&outputMint=${USDC}&amount=${amount}&taker=${WALLETS[0]}`);
  await sleep(2100);
  await jup("jup-order-no-route", `inputMint=${noRoute?.mint ?? mint}&outputMint=${USDC}&amount=${noRoute?.amount ?? "1000"}`);

  // RPC: freeze / mint authority
  if (pickedTokens[0]) {
    await call("rpc-getAccountInfo", process.env.SOLANA_RPC_URL!, { "content-type": "application/json" }, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo", params: [pickedTokens[0].mint, { encoding: "jsonParsed" }] }),
    });
  }

  // Rate-limit probe for Jupiter without a key: 4 calls back to back
  for (let k = 0; k < 4; k++) await jup(`jup-ratelimit-${k}`, `inputMint=${mint}&outputMint=${USDC}&amount=${amount}`);

  writeFileSync(path.join(OUT, "_summary.json"), JSON.stringify(summary, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
