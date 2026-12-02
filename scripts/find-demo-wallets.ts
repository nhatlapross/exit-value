/**
 * Helper used once to pick demo wallets with large long-tail positions: top holders of
 * small trending Solana tokens, scored by the running app's own /api/wallet report.
 * Usage: npm run script scripts/find-demo-wallets.ts
 */
const B = "https://pro-api.coingecko.com/api/v3";
const H = { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! };
const APP = "http://localhost:3000";
const get = async (p: string) => {
  const r = await fetch(B + p, { headers: H });
  if (!r.ok) throw new Error(`${r.status} ${p}`);
  return r.json();
};

async function main() {
  const pools = (await get("/onchain/networks/solana/trending_pools?duration=24h&include=base_token")).data as any[];
  const small = pools.filter((p) => +p.attributes.reserve_in_usd > 10_000 && +p.attributes.reserve_in_usd < 400_000).slice(0, 6);
  const seen = new Set<string>();
  const out: any[] = [];
  for (const p of small) {
    const token = p.relationships.base_token.data.id.replace("solana_", "");
    let holders: any[] = [];
    try {
      holders = (await get(`/onchain/networks/solana/tokens/${token}/top_holders`)).data.attributes.holders;
    } catch (e) {
      console.error(String(e));
      continue;
    }
    for (const h of holders.slice(1, 8)) {
      const w = h.address;
      if (seen.has(w)) continue;
      seen.add(w);
      const r = await fetch(`${APP}/api/wallet/${w}`);
      if (!r.ok) continue;
      const j = await r.json();
      const t = j.totals;
      out.push({ w, pool: p.attributes.name, paper: Math.round(t.paperValue), exit: Math.round(t.exitValue), haircut: +(t.haircut * 100).toFixed(1), tokens: j.tokens.length });
    }
  }
  out.sort((a, b) => b.paper - b.exit - (a.paper - a.exit));
  console.table(out.slice(0, 15));
}
main();
export {};
