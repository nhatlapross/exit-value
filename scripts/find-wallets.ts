// Helper used once to pick sample wallets: scans recent trades on trending Solana pools
// and ranks the trading wallets by number of priced long-tail holdings.
const B = "https://pro-api.coingecko.com/api/v3";
const H = { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! };
const get = async (p: string) => {
  const r = await fetch(B + p, { headers: H });
  if (!r.ok) throw new Error(`${r.status} ${p}`);
  return r.json();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const pools = (await get("/onchain/networks/solana/trending_pools?duration=24h")).data.slice(0, 6);
  const cand = new Map<string, number>();
  for (const p of pools) {
    const addr = p.attributes.address;
    try {
      const t = (await get(`/onchain/networks/solana/pools/${addr}/trades`)).data;
      for (const x of t) {
        const w = x.attributes.tx_from_address;
        if (w) cand.set(w, (cand.get(w) ?? 0) + 1);
      }
    } catch (e) { console.error(String(e)); }
    await sleep(300);
  }
  console.log("candidates", cand.size);
  const out: any[] = [];
  for (const w of [...cand.keys()].slice(0, 40)) {
    try {
      const d = (await get(`/onchain/wallets/${w}/balances?networks=solana&per_page=100`)).data.attributes;
      const b = d.balances as any[];
      const priced = b.filter((x) => x.value_usd && +x.value_usd > 1);
      const thin = priced.filter((x) => x.total_reserve_in_usd && +x.total_reserve_in_usd < 5e6);
      out.push({ w, total: +d.total_value_usd, holdings: d.total_holdings, priced: priced.length, thin: thin.length });
    } catch (e) { console.error(w, String(e)); }
    await sleep(250);
  }
  out.sort((a, b) => b.thin - a.thin);
  console.table(out.slice(0, 12));
}
main();

export {};
