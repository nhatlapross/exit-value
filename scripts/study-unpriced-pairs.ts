/**
 * Counts what two rules that were tried for model v7, and dropped, would have changed on the
 * seven earlier samples that recorded pools. Both limit what a token's pools hold in tokens
 * without a CoinGecko market price:
 *   flat     counts it up to $5,000 in all;
 *   backing  counts an unpriced token up to what its own pools (traded in 24h) hold in SOL, USDC
 *            and USDT, for the three largest such tokens of a position; the rest up to $5,000.
 * A changed estimate moved "toward" the sale when it ends closer to what selling paid (the best
 * single order; $0 when nothing sold), "away" otherwise.
 * Inputs: data/study/listed-others-2026-12-05.json (market prices of the pools' other tokens) and
 * data/study/other-pools-2026-12-05.json (pools of the unpriced tokens the backing rule needed),
 * both fetched from CoinGecko on 5 Dec 2026, after the samples.
 * Usage: npm run script scripts/study-unpriced-pairs.ts
 */
import { readFileSync } from "node:fs";
import { replay, withListed, type AccuracyDataset, type ListedLookup } from "../lib/engine/accuracy";
import { countsTowardDepth, isActivePool, parseNum, poolTerms, quietDaysFrom, type QuotePrices } from "../lib/engine/exit";
import { evaluateTokenV6 } from "../lib/engine/model-v6";
import { MODEL_V6, MODEL_V7 } from "../lib/engine/models";
import type { PoolInput } from "../lib/engine/types";

const SAMPLES = ["accuracy-dev", "accuracy-val1", "accuracy-dev2", "accuracy-val2", "accuracy-val3", "accuracy-val4", "accuracy-val5"];
const ASSETS = new Set(["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
const LIMIT = 5000;

const lookup = JSON.parse(readFileSync("data/study/listed-others-2026-12-05.json", "utf8")) as ListedLookup;
const otherPools = (JSON.parse(readFileSync("data/study/other-pools-2026-12-05.json", "utf8")) as { tokens: Record<string, { pools: PoolInput[] | null }> }).tokens;
const otherOf = (p: PoolInput, mint: string) => (p.baseToken === mint ? p.quoteToken : p.quoteToken === mint ? p.baseToken : undefined);

/** What the active pools of an unpriced token hold in SOL, USDC and USDT; null when its pools were not fetched. */
function backingOf(mint: string, fresh: QuotePrices | null | undefined): number | null {
  const pools = otherPools[mint]?.pools;
  if (!pools) return null;
  let sum = 0;
  for (const p of pools) {
    if (!parseNum(p.reserveUsd)?.gt(0) || !isActivePool(p)) continue;
    const other = otherOf(p, mint);
    if (!other || !ASSETS.has(other)) continue;
    const side = poolTerms(p, mint, fresh)?.otherSideUsd;
    if (side && side.gt(0)) sum += side.toNumber();
  }
  return sum;
}

const blank = () => ({ changed: 0, toward: 0, away: 0, noOutcome: 0 });
const tally = { flat: blank(), backing: blank(), kept: blank() };
let positions = 0;
let checked = 0;
for (const f of SAMPLES) {
  const ds = JSON.parse(readFileSync(`data/${f}.json`, "utf8")) as AccuracyDataset;
  const given = withListed(ds.observations, lookup);
  const v6 = replay(given, MODEL_V6);
  const v7 = replay(given, MODEL_V7);
  given.forEach((s, i) => {
    positions++;
    const o = v6[i];
    // What selling paid: the best single order, $0 when no size had a route, unknown when the quote failed.
    const target = o.bestSaleUsd ?? (o.status === "no_route" ? 0 : null);
    const score = (key: keyof typeof tally, est: number) => {
      if (Math.abs(est - o.estimate) <= 0.005) return;
      tally[key].changed++;
      if (target === null) tally[key].noOutcome++;
      else if (Math.abs(est - target) < Math.abs(o.estimate - target)) tally[key].toward++;
      else tally[key].away++;
    };
    score("kept", v7[i].estimate);
    if (!s.pools?.length || s.rank > MODEL_V6.deepTokens || !s.listedOthers) return;
    checked++;
    if (!(o.estimate > 0)) return;
    const quietDays = s.history ? quietDaysFrom(s.history.days.map((x) => x[0]), Date.parse(s.inputsFetchedAt)) : undefined;
    const valid = s.pools.filter((p) => parseNum(p.reserveUsd)?.gt(0));
    if (!valid.some(isActivePool)) return; // a quiet token is limited to $5,000 by model v6 already
    let priced = 0;
    const unpriced = new Map<string, number>();
    for (const p of valid) {
      const t = countsTowardDepth(p, valid, quietDays) ? poolTerms(p, s.mint, s.quotePrices) : null;
      if (!t) continue;
      const other = otherOf(p, s.mint);
      if (other && (ASSETS.has(other) || s.listedOthers[other] !== undefined)) priced += t.cap.toNumber();
      else unpriced.set(other ?? "", (unpriced.get(other ?? "") ?? 0) + t.cap.toNumber());
    }
    if ([...unpriced.values()].reduce((a, b) => a + b, 0) <= LIMIT) return;
    const fee = evaluateTokenV6({ address: s.mint, symbol: "", name: "", balance: "0", priceUsd: s.priceUsd, valueUsd: s.valueUsd, totalReserveUsd: s.totalReserveUsd, pools: s.pools, quotePrices: s.quotePrices, quietDays }).fee ?? 0.003;
    const gross = o.estimate / (1 - fee);
    score("flat", Math.min(gross, priced + LIMIT) * (1 - fee));
    if (gross > priced + LIMIT) {
      const top = [...unpriced]
        .filter(([m, c]) => m && c > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([m]) => m);
      let backed = 0;
      let loose = 0;
      for (const [m, c] of unpriced) {
        const b = top.includes(m) ? backingOf(m, s.quotePrices) : null;
        if (b !== null) backed += Math.min(c, b);
        else loose += c;
      }
      score("backing", Math.min(gross, priced + backed + Math.min(loose, LIMIT)) * (1 - fee));
    }
  });
}
console.log(`positions ${positions}, with pools whose other tokens were all looked up ${checked}`);
for (const [name, t] of Object.entries(tally)) console.log(`${name.padEnd(8)} changed ${t.changed}: toward the sale ${t.toward}, away ${t.away}, no outcome ${t.noOutcome}`);
