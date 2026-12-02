/** T1 follow-up: a non-empty remove-liquidity fixture, plus a quick summary of the sample wallets. */
import { readFileSync, writeFileSync } from "node:fs";

const B = "https://pro-api.coingecko.com/api/v3";
const H = { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! };

async function main() {
  // Pool used as the example in the CoinGecko docs (PumpSwap)
  const url = `${B}/onchain/networks/solana/pools/G9YxfMcZQiW7EmsU1Asxuomcm5iQrBDKpbozuTM2iwne/liquidity_events?kind=remove&per_page=5`;
  const r = await fetch(url, { headers: H });
  const body = await r.json();
  writeFileSync("fixtures/liqevents-remove-nonempty.json", JSON.stringify({ fetchedAt: new Date().toISOString(), url, status: r.status, body }, null, 2));
  console.log("liq events", r.status, body.data?.length, JSON.stringify(body.data?.[0]?.attributes));

  for (const i of [1, 2, 3]) {
    const b = JSON.parse(readFileSync(`fixtures/balances-w${i}.json`, "utf8")).body.data.attributes.balances;
    console.log("w" + i);
    for (const x of b.slice(0, 8))
      console.log(" ", String(x.symbol).padEnd(10), x.token_type, (+x.value_usd || 0).toFixed(2).padStart(10), "reserve", x.total_reserve_in_usd);
  }
}
main();

export {};
