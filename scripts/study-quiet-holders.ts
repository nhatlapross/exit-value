/**
 * The study behind model v9: can a token's largest holders tell which pools of a long-quiet
 * token still hold what they report?
 *
 * A token whose pools all had no trades in 24 hours and whose largest pool last traded more than
 * 30 days before counted as $0 up to model v8. This script scores, on every such position of the
 * samples opened before v9, the variants that were compared when the rule was designed:
 *   tolerance   how close a holder's amount must be to the pool's reported token balance
 *   side        pools against SOL, USDC and USDT only ("base"), or against any priced token
 *   limit       $5,000 in all ("5k"), or model v8's rule for quiet tokens ("any")
 *   noCL        leave out concentrated-liquidity pools
 * In every variant one holder confirms one pool (the one with the least on its other side when
 * several report the same balance) or one DEX's pools together, and a pool's own address may
 * hold more than the pool reports. Each estimate is scored against what selling paid: the best
 * single order, $0 when no size had a route.
 *
 * Input: data/study/quiet-holders-2026-12-05.json, the raw answers of
 * GET /onchain/networks/solana/tokens/{address}/top_holders?holders=40 for the 554 quiet tokens
 * of the samples, fetched a few hours after them (5 Dec 2026).
 *
 * Usage: npm run script scripts/study-quiet-holders.ts            score the variants
 *        npm run script scripts/study-quiet-holders.ts fetch <out.json>   fetch the holders again (needs COINGECKO_API_KEY)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { inputOf, replay, withListed, type AccuracyDataset, type ListedLookup } from "../lib/engine/accuracy";
import { BASE_ASSET_MINTS, CONCENTRATED_DEXES, evaluateToken, HELD_BALANCE_TOLERANCE, isActivePool, parseNum, QUIET_DAYS_MAX, quietDaysFrom } from "../lib/engine/exit";
import { MODEL_V8 } from "../lib/engine/models";
import type { PoolInput } from "../lib/engine/types";

const SAMPLES = ["accuracy-dev2", "accuracy-val2", "accuracy-val3", "accuracy-val4", "accuracy-val5", "accuracy-val6", "accuracy-val7a", "accuracy-val7"];
const HOLDERS_FILE = "data/study/quiet-holders-2026-12-05.json";
type Answers = Record<string, { fetchedAt: string; status: number; body: { data?: { attributes?: { holders?: { address: string; amount: string }[] } } } | null }>;

const quietMints = () => {
  const mints = new Set<string>();
  for (const f of SAMPLES) {
    for (const s of (JSON.parse(readFileSync(`data/${f}.json`, "utf8")) as AccuracyDataset).observations) {
      const valid = (s.pools ?? []).filter((p) => parseNum(p.reserveUsd)?.gt(0));
      if (valid.length > 0 && !valid.some(isActivePool)) mints.add(s.mint);
    }
  }
  return [...mints];
};

async function fetchHolders(out: string) {
  const saved: { endpoint: string; note: string; answers: Answers } = existsSync(out)
    ? JSON.parse(readFileSync(out, "utf8"))
    : { endpoint: "GET /onchain/networks/solana/tokens/{address}/top_holders?holders=40", note: "Top holders of every sampled token whose pools all had no trades in 24 hours, fetched after the samples.", answers: {} };
  const todo = quietMints().filter((m) => saved.answers[m]?.status !== 200);
  console.log(`to fetch ${todo.length}`);
  for (const mint of todo) {
    const r = await fetch(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${mint}/top_holders?holders=40`, { headers: { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! } });
    saved.answers[mint] = { fetchedAt: new Date().toISOString(), status: r.status, body: await r.json().catch(() => null) };
    await new Promise((done) => setTimeout(done, 250));
  }
  writeFileSync(out, JSON.stringify(saved));
  console.log(`saved ${Object.keys(saved.answers).length} answers to ${out}`);
}

type Holder = { address: string; amount: number };
const tokenBalance = (p: PoolInput, mint: string) => Number(p.baseToken === mint ? p.sides?.baseBalance : p.quoteToken === mint ? p.sides?.quoteBalance : NaN);
const otherUsd = (p: PoolInput, mint: string) => Number(p.baseToken === mint ? p.sides?.quoteUsd : p.sides?.baseUsd) || 0;
const otherOf = (p: PoolInput, mint: string) => (p.baseToken === mint ? p.quoteToken : p.baseToken) ?? "";

/** lib/engine/exit.ts heldPools with the tolerance as a parameter. */
function held(pools: PoolInput[], mint: string, hs: Holder[], tol: number): Set<string> {
  const ok = new Set<string>();
  const used = new Set<number>();
  const same = (a: number, b: number) => Math.abs(a - b) <= tol * b;
  const live = pools.filter((p) => tokenBalance(p, mint) > 0);
  for (const p of live) {
    const i = hs.findIndex((h) => h.address === p.address);
    if (i >= 0 && hs[i].amount >= tokenBalance(p, mint) * (1 - tol)) {
      ok.add(p.address);
      used.add(i);
    }
  }
  for (const p of [...live].sort((a, b) => otherUsd(a, mint) - otherUsd(b, mint))) {
    if (ok.has(p.address)) continue;
    const i = hs.findIndex((h, k) => !used.has(k) && same(h.amount, tokenBalance(p, mint)));
    if (i < 0) continue;
    ok.add(p.address);
    used.add(i);
  }
  const byDex = new Map<string, PoolInput[]>();
  for (const p of live) byDex.set(p.dex, [...(byDex.get(p.dex) ?? []), p]);
  for (const group of byDex.values()) {
    if (group.length < 2 || group.every((p) => ok.has(p.address))) continue;
    const total = group.reduce((t, p) => t + tokenBalance(p, mint), 0);
    const i = hs.findIndex((h, k) => !used.has(k) && same(h.amount, total));
    if (i < 0) continue;
    for (const p of group) ok.add(p.address);
    used.add(i);
  }
  return ok;
}

function score() {
  const answers = (JSON.parse(readFileSync(HOLDERS_FILE, "utf8")) as { answers: Answers }).answers;
  const listed = JSON.parse(readFileSync("data/study/listed-others-2026-12-05.json", "utf8")) as ListedLookup;
  const variants: { key: string; tol: number; side: "base" | "priced"; capAll: boolean; noCL: boolean }[] = [];
  for (const tol of [1e-2, 1e-3, 1e-4])
    for (const side of ["base", "priced"] as const)
      for (const capAll of [true, false])
        for (const noCL of [false, true]) variants.push({ key: `${tol.toExponential(0)} ${side.padEnd(6)} ${capAll ? "5k " : "any"} ${noCL ? "noCL" : "    "}`, tol, side, capAll, noCL });
  const chosen = variants.find((v) => v.tol === HELD_BALANCE_TOLERANCE && v.side === "base" && v.capAll && v.noCL)!.key;

  type Row = { file: string; outcome: number; est: Record<string, number> };
  const rows: Row[] = [];
  const phantoms: string[] = [];
  for (const file of SAMPLES) {
    const samples = withListed((JSON.parse(readFileSync(`data/${file}.json`, "utf8")) as AccuracyDataset).observations, listed);
    replay(samples, MODEL_V8).forEach((o, i) => {
      const s = samples[i];
      if (!s.pools?.length || s.rank > MODEL_V8.deepTokens || !s.history) return;
      const valid = s.pools.filter((p) => parseNum(p.reserveUsd)?.gt(0));
      if (valid.length === 0 || valid.some(isActivePool)) return;
      const days = quietDaysFrom(s.history.days.map((x) => x[0]), Date.parse(s.inputsFetchedAt));
      const outcome = o.bestSaleUsd ?? (o.status === "no_route" ? 0 : null);
      if (!(days > QUIET_DAYS_MAX) || !Number.isFinite(days) || outcome === null) return;
      const a = answers[s.mint];
      const hs: Holder[] = (a?.status === 200 ? (a.body?.data?.attributes?.holders ?? []) : []).map((h) => ({ address: h.address, amount: Number(h.amount) })).filter((h) => h.amount > 0);
      const input = inputOf(s, MODEL_V8);
      const known = new Set(Object.keys(s.listedOthers ?? {}));
      const est: Record<string, number> = { v8: o.estimate };
      for (const v of variants) {
        const ok = held(s.pools, s.mint, hs, v.tol);
        const pools = (input.pools ?? []).filter((p) => ok.has(p.address) && !(v.noCL && CONCENTRATED_DEXES.has(p.dex)) && (BASE_ASSET_MINTS.has(otherOf(p, s.mint)) || (v.side === "priced" && known.has(otherOf(p, s.mint)))));
        // Valued as a token quiet for a day, with no holders given: the day limit and the engine's own holder rule stay out of it.
        est[v.key] = pools.length ? evaluateToken({ ...input, pools, quietDays: 1, holders: null }, undefined, undefined, v.capAll).estimatedExitValue : 0;
      }
      rows.push({ file, outcome, est });
      // Pools that report a balance a holder confirms for another pool of the same token.
      const strict = held(s.pools, s.mint, hs, HELD_BALANCE_TOLERANCE);
      for (const p of valid) {
        const twin = s.pools.find((x) => x.address !== p.address && strict.has(x.address) && Math.abs(tokenBalance(x, s.mint) - tokenBalance(p, s.mint)) <= HELD_BALANCE_TOLERANCE * tokenBalance(p, s.mint));
        if (!strict.has(p.address) && twin && otherUsd(p, s.mint) > 1000)
          phantoms.push(`${file} ${s.mint.slice(0, 6)}: ${p.dex} pool ${p.address.slice(0, 6)} reports $${Math.round(otherUsd(p, s.mint)).toLocaleString("en-US")} on its other side and the token balance of ${twin.dex} pool ${twin.address.slice(0, 6)} ($${otherUsd(twin, s.mint).toFixed(2)} on its other side); ${o.status}, sold $${outcome.toFixed(2)}`);
      }
    });
  }

  const usd = (x: number) => "$" + Math.round(x).toLocaleString("en-US");
  const median = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN);
  const sold = rows.filter((r) => r.outcome > 0);
  const unsold = rows.filter((r) => !(r.outcome > 0));
  console.log(`Positions quiet for more than ${QUIET_DAYS_MAX} days: ${rows.length}; ${sold.length} sold for ${usd(sold.reduce((t, r) => t + r.outcome, 0))}, nothing could be sold of ${unsold.length}.`);
  console.log(`\n${"variant".padEnd(24)} valued  sold  unsold  median error  within 10%  sum |est − sale|  given to unsold  worse than v8 in`);
  for (const key of ["v8", ...variants.map((v) => v.key)]) {
    const valuedSold = sold.filter((r) => r.est[key] > 0);
    const errors = valuedSold.map((r) => Math.abs(r.est[key] - r.outcome) / r.outcome);
    const sum = (g: Row[], k: string) => g.reduce((t, r) => t + Math.abs(r.est[k] - r.outcome), 0);
    const worse = SAMPLES.filter((f) => sum(rows.filter((r) => r.file === f), key) > sum(rows.filter((r) => r.file === f), "v8")).length;
    console.log(
      `${(key + (key === chosen ? " *" : "")).padEnd(24)} ${String(rows.filter((r) => r.est[key] > 0).length).padStart(6)} ${String(valuedSold.length).padStart(5)} ${String(unsold.filter((r) => r.est[key] > 0).length).padStart(7)} ${(errors.length ? (median(errors) * 100).toFixed(1) + "%" : "—").padStart(13)} ${String(errors.filter((e) => e <= 0.1).length).padStart(11)} ${usd(sum(rows, key)).padStart(17)} ${usd(unsold.reduce((t, r) => t + r.est[key], 0)).padStart(16)} ${`${worse} of ${SAMPLES.length} samples`.padStart(17)}`,
    );
  }
  console.log("\n* the rule model v9 uses");
  console.log(`\nPools whose reported balance a holder confirms for another pool of the same token (${phantoms.length}):`);
  for (const line of phantoms) console.log("  " + line);
}

if (process.argv[2] === "fetch") fetchHolders(process.argv[3] ?? HOLDERS_FILE);
else score();
