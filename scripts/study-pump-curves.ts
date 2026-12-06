/**
 * The figures behind model v10's rule for pump.fun bonding curves, on the seven samples it was
 * designed on (or on the sample files given as arguments, relative to data/).
 *
 *   1. Does a curve's reported price follow its balances, with pump.fun's virtual reserves?
 *      (30 + SOL held) ÷ (279.9M + tokens held), over the price CoinGecko reports.
 *   2. Positions whose only counted pool is a curve against SOL: model v9, model v10 and the
 *      curve's formula alone (with and without the curve's fee), each against the full-balance quote.
 *   3. The fee a fit over a curve's own trades gives.
 *   4. How many positions have a pump.fun pool the token cannot be sold into: its own curve after
 *      it completed, or another coin's curve priced in the token.
 *   5. What v10 changes against v9, per sample and in all: the positions among a wallet's 40
 *      largest whose estimate moves, against what selling paid (the best single order; $0 when no
 *      size had a route).
 *   6. Tried and dropped: reading a PumpSwap or Raydium pool as x·y=k straight from the reported
 *      balances, for positions with one counted pool against SOL.
 *
 * Inputs: the sample files, data/study/listed-others-2026-12-05.json and
 * data/study/quiet-holders-2026-12-05.json (looked up after the samples; see README).
 * Usage: npm run script scripts/study-pump-curves.ts [accuracy-val8.json ...]
 */
import { readFileSync } from "node:fs";
import { inputOf, replay, summarize, withHolders, withListed, type AccuracyDataset, type HoldersLookup, type ListedLookup, type Observation, type Sample } from "../lib/engine/accuracy";
import { DEFAULT_FEE, exitPools, isActivePool, isSpentCurve, parseNum, PUMP_CURVE_DEX, PUMP_CURVE_FEE, PUMP_MIGRATION_DEX, PUMP_VIRTUAL_SOL, PUMP_VIRTUAL_TOKENS } from "../lib/engine/exit";
import { MODEL_V10, MODEL_V9 } from "../lib/engine/models";
import type { PoolInput } from "../lib/engine/types";

const SOL = "So11111111111111111111111111111111111111112";
const DESIGNED_ON = ["accuracy-dev2.json", "accuracy-val2.json", "accuracy-val3.json", "accuracy-val4.json", "accuracy-val5.json", "accuracy-val6.json", "accuracy-val7.json"];
const files = process.argv.slice(2).length ? process.argv.slice(2) : DESIGNED_ON;

const listed = JSON.parse(readFileSync("data/study/listed-others-2026-12-05.json", "utf8")) as ListedLookup;
const holders = JSON.parse(readFileSync("data/study/quiet-holders-2026-12-05.json", "utf8")) as HoldersLookup;

const sorted = (a: number[]) => [...a].sort((x, y) => x - y);
const quantile = (a: number[], p: number) => sorted(a)[Math.min(a.length - 1, Math.floor(a.length * p))];
const median = (a: number[]) => (a.length ? quantile(a, 0.5) : NaN);
const pc = (x: number, digits = 2) => (Number.isFinite(x) ? (x * 100).toFixed(digits) + "%" : "—");
const usd = (x: number) => "$" + (Math.abs(x) >= 100 ? Math.round(x).toLocaleString("en-US") : x.toFixed(2));
const hasReserve = (p: PoolInput) => parseNum(p.reserveUsd)?.gt(0) ?? false;

/** Token and other-side balances and prices of a pool, seen from `mint`; null when a figure is missing. */
function sidesOf(p: PoolInput, mint: string) {
  if (!p.sides) return null;
  const tokenIsBase = p.baseToken === mint;
  const tokens = Number(tokenIsBase ? p.sides.baseBalance : p.sides.quoteBalance);
  const other = Number(tokenIsBase ? p.sides.quoteBalance : p.sides.baseBalance);
  const tokenPrice = Number(tokenIsBase ? p.sides.basePriceUsd : p.sides.quotePriceUsd);
  const otherPrice = Number(tokenIsBase ? p.sides.quotePriceUsd : p.sides.basePriceUsd);
  return tokens > 0 && other >= 0 && tokenPrice > 0 && otherPrice > 0 ? { tokens, other, tokenPrice, otherPrice } : null;
}
const otherOf = (p: PoolInput, mint: string) => (p.baseToken === mint ? p.quoteToken : p.baseToken);

interface Row {
  file: string;
  s: Sample;
  v9: Observation;
  v10: Observation;
}
const rows: Row[] = [];
for (const f of files) {
  const ds = JSON.parse(readFileSync("data/" + f, "utf8")) as AccuracyDataset;
  const samples = withHolders(withListed(ds.observations, listed), holders);
  const v9 = replay(samples, MODEL_V9);
  const v10 = replay(samples, MODEL_V10);
  samples.forEach((s, i) => rows.push({ file: f, s, v9: v9[i], v10: v10[i] }));
}
console.log(`samples: ${files.join(", ")}; positions ${rows.length}\n`);

// 1. The identity.
{
  const seen = new Set<string>();
  const ratios: number[] = [];
  let pools = 0;
  let againstSol = 0;
  for (const { file, s } of rows) {
    for (const p of s.pools ?? []) {
      if (p.dex !== PUMP_CURVE_DEX || p.baseToken !== s.mint || seen.has(file + p.address)) continue;
      seen.add(file + p.address);
      pools++;
      if (p.quoteToken !== SOL) continue;
      againstSol++;
      const b = sidesOf(p, s.mint);
      if (b) ratios.push((PUMP_VIRTUAL_SOL + b.other) / (PUMP_VIRTUAL_TOKENS + b.tokens) / (b.tokenPrice / b.otherPrice));
    }
  }
  console.log(`1. pump.fun curves of the sampled tokens: ${pools}; against SOL ${againstSol}; with balances and prices ${ratios.length}`);
  console.log(`   (${PUMP_VIRTUAL_SOL} + SOL) ÷ (${PUMP_VIRTUAL_TOKENS / 1e6}M + tokens) over the reported price: p5 ${quantile(ratios, 0.05).toFixed(3)}  p25 ${quantile(ratios, 0.25).toFixed(3)}  median ${median(ratios).toFixed(4)}  p75 ${quantile(ratios, 0.75).toFixed(4)}  p95 ${quantile(ratios, 0.95).toFixed(3)}\n`);
}

// 2. Positions whose only counted pool is a curve against SOL.
{
  const only: { v9: number; v10: number; formula: number; noFee: number; quote: number }[] = [];
  for (const { s, v9, v10 } of rows) {
    if (s.rank > MODEL_V10.deepTokens || s.status !== "ok" || !(s.quoteUsd! > 0)) continue;
    const pools = (s.pools ?? []).filter(hasReserve);
    const counted = pools.some(isActivePool) ? pools.filter(isActivePool) : pools;
    if (counted.length !== 1 || counted[0].dex !== PUMP_CURVE_DEX || otherOf(counted[0], s.mint) !== SOL) continue;
    const b = sidesOf(counted[0], s.mint);
    if (!b) continue;
    const solPrice = Number(s.quotePrices?.[SOL] ?? b.otherPrice);
    const amount = Number(s.valueUsd) / Number(s.priceUsd);
    const out = Math.min(((PUMP_VIRTUAL_SOL + b.other) * amount) / (PUMP_VIRTUAL_TOKENS + b.tokens + amount), b.other);
    only.push({ v9: v9.estimate, v10: v10.estimate, formula: out * solPrice * (1 - PUMP_CURVE_FEE), noFee: out * solPrice, quote: s.quoteUsd! });
  }
  const line = (label: string, pick: (r: (typeof only)[number]) => number) => {
    const e = only.map((r) => Math.abs(pick(r) - r.quote) / r.quote);
    const signed = median(only.map((r) => (pick(r) - r.quote) / r.quote));
    console.log(`   ${label.padEnd(31)} median error ${pc(median(e)).padStart(7)}   median signed error ${pc(signed).padStart(7)}   within 10%: ${e.filter((x) => x <= 0.1).length} of ${e.length}   within 2%: ${e.filter((x) => x <= 0.02).length}`);
  };
  console.log(`2. quoted positions whose only counted pool is a pump.fun curve against SOL: ${only.length}`);
  line("model v9", (r) => r.v9);
  line("the curve's formula, no fee", (r) => r.noFee);
  line(`the curve's formula, ${pc(PUMP_CURVE_FEE)} fee`, (r) => r.formula);
  line("model v10", (r) => r.v10);
  console.log("");
}

// 3. The fee a fit over the curve's trades gives.
{
  const seen = new Set<string>();
  const fees: number[] = [];
  for (const { s } of rows)
    for (const p of s.pools ?? []) {
      if (p.dex !== PUMP_CURVE_DEX || !p.tradeFit || seen.has(p.address)) continue;
      seen.add(p.address);
      fees.push(p.tradeFit.fee);
    }
  console.log(`3. pump.fun curves with a fit over their trades: ${fees.length}; fitted fee: p25 ${pc(quantile(fees, 0.25), 3)}  median ${pc(median(fees), 3)}  p75 ${pc(quantile(fees, 0.75), 3)}`);
  console.log(`   (the fit sees no fee in a curve's trades, so it cannot measure one: v10 uses the curve's ${pc(PUMP_CURVE_FEE)}; other pools without a fit use ${pc(DEFAULT_FEE, 1)})\n`);
}

// 4. Spent curves.
{
  let withSpent = 0;
  let withForeign = 0;
  let withCompleted = 0;
  let onlySpent = 0;
  let ownAfterMigration = 0;
  let ownAfterMigrationActive = 0;
  for (const { s } of rows) {
    const pools = s.pools ?? [];
    const spent = pools.filter((p) => isSpentCurve(p, s.mint, pools));
    if (spent.length) withSpent++;
    if (spent.some((p) => p.baseToken !== s.mint)) withForeign++;
    if (spent.some((p) => p.baseToken === s.mint)) withCompleted++;
    if (spent.some(hasReserve) && !exitPools(pools, s.mint).some(hasReserve)) onlySpent++;
    const migrated = pools.some((p) => p.dex === PUMP_MIGRATION_DEX && hasReserve(p));
    const own = pools.filter((p) => p.dex === PUMP_CURVE_DEX && p.baseToken === s.mint && p.quoteToken === SOL);
    if (migrated && own.length) {
      ownAfterMigration++;
      if (own.some(isActivePool)) ownAfterMigrationActive++;
    }
  }
  console.log(`4. positions with a pump.fun pool the token cannot be sold into: ${withSpent} of ${rows.length}`);
  console.log(`   another coin's curve priced in the token: ${withForeign}; the token's own curve, completed: ${withCompleted}; nothing but such pools: ${onlySpent}`);
  console.log(`   tokens' own curves next to a PumpSwap pool: ${ownAfterMigration} positions, the curve still trading in ${ownAfterMigrationActive}\n`);
}

// 5. v9 against v10.
{
  const outcome = (r: Row) => r.v9.bestSaleUsd ?? (r.v9.status === "no_route" ? 0 : null);
  const compare = (label: string, rs: Row[]) => {
    const changed = rs.filter((r) => Math.abs(r.v9.estimate - r.v10.estimate) > 0.005 && outcome(r) !== null);
    const sold = changed.filter((r) => outcome(r)! > 0);
    const unsold = changed.filter((r) => outcome(r) === 0);
    const e9 = sold.map((r) => Math.abs(r.v9.estimate - outcome(r)!) / outcome(r)!);
    const e10 = sold.map((r) => Math.abs(r.v10.estimate - outcome(r)!) / outcome(r)!);
    const s9 = summarize(rs.map((r) => r.v9));
    const s10 = summarize(rs.map((r) => r.v10));
    console.log(
      `   ${label.padEnd(20)} positions ${String(rs.length).padStart(4)}  changed ${String(changed.length).padStart(3)}  sold ${String(sold.length).padStart(3)}: median ${pc(median(e9)).padStart(7)} -> ${pc(median(e10)).padStart(7)}, within 10% ${e9.filter((x) => x <= 0.1).length} -> ${e10.filter((x) => x <= 0.1).length}, within 2% ${e9.filter((x) => x <= 0.02).length} -> ${e10.filter((x) => x <= 0.02).length}, closer ${e10.filter((x, i) => x < e9[i]).length}, farther ${e10.filter((x, i) => x > e9[i]).length} | unsold ${unsold.length}: ${usd(unsold.reduce((t, r) => t + r.v9.estimate, 0))} -> ${usd(unsold.reduce((t, r) => t + r.v10.estimate, 0))} | whole sample: median ${pc(s9.model.medianAbs ?? NaN)} -> ${pc(s10.model.medianAbs ?? NaN)}, within 10% ${pc(s9.model.within10, 1)} -> ${pc(s10.model.within10, 1)}`,
    );
  };
  console.log("5. model v9 -> model v10, against the best single order");
  for (const f of files) compare(f.replace("accuracy-", "").replace(".json", ""), rows.filter((r) => r.file === f));
  if (files.length > 1) compare("all", rows);
  console.log("");
}

// 6. x·y=k straight from the reported balances, for other pools.
{
  console.log("6. tried and dropped: one counted pool against SOL, valued as x·y=k from its reported balances");
  for (const dex of [PUMP_MIGRATION_DEX, "raydium"]) {
    const e9: number[] = [];
    const exact: number[] = [];
    for (const { s, v9 } of rows) {
      if (s.rank > MODEL_V10.deepTokens || s.status !== "ok" || !(s.quoteUsd! > 0)) continue;
      const pools = (s.pools ?? []).filter(hasReserve);
      const counted = pools.some(isActivePool) ? pools.filter(isActivePool) : pools;
      if (counted.length !== 1 || counted[0].dex !== dex || otherOf(counted[0], s.mint) !== SOL) continue;
      const b = sidesOf(counted[0], s.mint);
      if (!b || !(b.other > 0)) continue;
      const solPrice = Number(s.quotePrices?.[SOL] ?? b.otherPrice);
      const amount = Number(s.valueUsd) / Number(s.priceUsd);
      const fee = MODEL_V9.evaluate(inputOf(s, MODEL_V9)).fee ?? DEFAULT_FEE;
      const value = ((b.other * amount) / (b.tokens + amount)) * solPrice * (1 - fee);
      e9.push(Math.abs(v9.estimate - s.quoteUsd!) / s.quoteUsd!);
      exact.push(Math.abs(value - s.quoteUsd!) / s.quoteUsd!);
    }
    console.log(`   ${dex.padEnd(10)} positions ${String(e9.length).padStart(4)}: model v9 median ${pc(median(e9))} (${e9.filter((x) => x <= 0.1).length} within 10%), from balances ${pc(median(exact))} (${exact.filter((x) => x <= 0.1).length} within 10%)`);
  }
}
