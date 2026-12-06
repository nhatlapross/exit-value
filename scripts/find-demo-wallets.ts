/**
 * Helper to pick demo wallets with real long-tail exposure: top holders of small trending
 * Solana tokens, scored by the running app's own /api/wallet report. Read-only.
 * Re-run it before recording: holders trade, and a sample wallet can turn into dust.
 *
 * Usage: npm run script scripts/find-demo-wallets.ts [appUrl]
 *
 * Read the token names of a candidate before using it: memecoin names can be offensive,
 * and they end up in screenshots and the video.
 */
const B = "https://pro-api.coingecko.com/api/v3";
const H = { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! };
const APP = process.argv[2] ?? "http://localhost:3000";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = async (p: string) => {
  const r = await fetch(B + p, { headers: H });
  if (!r.ok) throw new Error(`${r.status} ${p}`);
  return r.json();
};

type Tok = { symbol: string; name: string; level: string; paperValue: number; flags: { code: string }[] };

async function main() {
  const pools: any[] = [];
  for (const page of [1, 2]) pools.push(...(await get(`/onchain/networks/solana/trending_pools?duration=24h&include=base_token&page=${page}`)).data);
  const small = pools.filter((p) => +p.attributes.reserve_in_usd > 8_000 && +p.attributes.reserve_in_usd < 400_000).slice(0, 12);
  const seen = new Set<string>();
  const out: Record<string, unknown>[] = [];
  for (const p of small) {
    const token = p.relationships.base_token.data.id.replace("solana_", "");
    let holders: { address: string }[] = [];
    try {
      holders = (await get(`/onchain/networks/solana/tokens/${token}/top_holders`)).data.attributes.holders;
    } catch (e) {
      console.error(String(e));
      continue;
    }
    for (const h of holders.slice(1, 9)) {
      const w = h.address;
      if (seen.has(w)) continue;
      seen.add(w);
      await sleep(2300); // stay under the app's own per-client limit (30 reports a minute)
      const r = await fetch(`${APP}/api/wallet/${w}`);
      if (!r.ok) continue;
      const j = await r.json();
      const t = j.totals;
      if (t.paperValue < 200) continue;
      const held: Tok[] = j.tokens.filter((x: Tok) => x.level !== "base" && x.paperValue > 1);
      const removed = held.filter((x) => x.flags.some((f) => f.code === "liquidity_removed"));
      out.push({
        wallet: w,
        paper: Math.round(t.paperValue),
        exit: Math.round(t.exitValue),
        haircutPct: +(t.haircut * 100).toFixed(1),
        tokens: held.length,
        pnlTokens: j.pnl ? j.pnl.tokensCovered : 0,
        liquidityRemovedUsd: Math.round(removed.reduce((s, x) => s + x.paperValue, 0)),
        largest: [...held]
          .sort((a, b) => b.paperValue - a.paperValue)
          .slice(0, 8)
          .map((x) => `${x.symbol} (${x.name}) $${Math.round(x.paperValue)}`)
          .join("; "),
      });
    }
  }
  out.sort((a, b) => (b.paper as number) - (b.exit as number) - ((a.paper as number) - (a.exit as number)));
  console.log(JSON.stringify(out.slice(0, 30), null, 1));
}
main();
export {};
