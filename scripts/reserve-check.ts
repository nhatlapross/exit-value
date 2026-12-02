/**
 * Compares wallet-level total_reserve_in_usd with the sum of reserve_in_usd over the token's pools
 * (only tokens with < 20 pools, so the pool list is complete). Saves the result to fixtures/.
 * Usage: npm run script scripts/reserve-check.ts
 */
import { writeFileSync } from "node:fs";

const B = "https://pro-api.coingecko.com/api/v3";
const H = { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! };
const WALLETS = [
  "GPWitdZ5AUmQdqs89C424GmewkWvC4zWDwKLu7mt22xf",
  "HUXT7mw1snjxMrBVPJ9eJxMKgDb36NjDHRCL6FvfhUfM",
  "2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht",
  "BjRpXg6AFH2MKF6GH8iT7aTSC21UNuaJhEtCc96FeHuo",
];
const get = async (p: string) => (await fetch(B + p, { headers: H })).json();

async function main() {
  const rows: Record<string, unknown>[] = [];
  for (const w of WALLETS) {
    const bal = (await get(`/onchain/wallets/${w}/balances?networks=solana&per_page=30`)).data.attributes.balances as any[];
    for (const b of bal.filter((x) => x.token_type === "spl" && x.total_reserve_in_usd && x.value_usd).slice(0, 8)) {
      const pools = ((await get(`/onchain/networks/solana/tokens/${b.address}/pools?include=dex`)).data ?? []) as any[];
      if (pools.length === 0 || pools.length >= 20) continue;
      const sum = pools.reduce((s, p) => s + Number(p.attributes.reserve_in_usd ?? 0), 0);
      rows.push({ symbol: b.symbol, pools: pools.length, walletReserve: +b.total_reserve_in_usd, poolSum: Math.round(sum), ratio: +(Number(b.total_reserve_in_usd) / sum).toFixed(3) });
    }
  }
  console.table(rows);
  writeFileSync("fixtures/_reserve-check.json", JSON.stringify({ fetchedAt: new Date().toISOString(), rows }, null, 2));
}
main();
export {};
