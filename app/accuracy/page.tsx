import type { Metadata } from "next";
import Link from "next/link";
import rawDev2 from "@/data/accuracy-dev2.json";
import rawEarlier from "@/data/accuracy-val1.json";
import rawVal2 from "@/data/accuracy-val2.json";
import rawVal3 from "@/data/accuracy-val3.json";
import rawVal4 from "@/data/accuracy-val4.json";
import rawVal5 from "@/data/accuracy-val5.json";
import rawVal6 from "@/data/accuracy-val6.json";
import rawVal7 from "@/data/accuracy-val7.json";
import rawVal7a from "@/data/accuracy-val7a.json";
import rawVal8 from "@/data/accuracy-val8.json";
import rawValidation from "@/data/accuracy.json";
import rawFakePair from "@/data/study/fake-pair-2026-12-05.json";
import rawListed from "@/data/study/listed-others-2026-12-05.json";
import rawHolders from "@/data/study/quiet-holders-2026-12-05.json";
import { shortAddress } from "@/lib/address";
import { replay, summarize, withHolders, withListed, type AccuracyDataset, type AccuracySummary, type ErrorStats, type Group, type HoldersLookup, type ListedLookup, type Observation, type Sample } from "@/lib/engine/accuracy";
import {
  CL_NEAR_PRICE,
  CL_USABLE,
  DEEP_TOKENS,
  DEFAULT_FEE,
  evaluateToken,
  HELD_BALANCE_TOLERANCE,
  isActivePool,
  isSpentCurve,
  LIGHT_TOKENS,
  parseNum,
  PUMP_CURVE_DEX,
  PUMP_CURVE_FEE,
  PUMP_VIRTUAL_SOL,
  PUMP_VIRTUAL_TOKENS,
  QUIET_DAYS_MAX,
  quietDaysFrom,
  QUIET_UNTESTED_MAX_USD,
  TRADE_TOKENS,
  UNLISTED_SIDE_MAX_RATIO,
  UNLISTED_SIDE_MAX_USD,
} from "@/lib/engine/exit";
import { evaluateTokenV6 } from "@/lib/engine/model-v6";
import { MODEL_V1, MODEL_V2, MODEL_V3, MODEL_V4, MODEL_V5, MODEL_V6, MODEL_V7, MODEL_V8, MODEL_V9, MODEL_V10 } from "@/lib/engine/models";
import { PART_BELOW, PART_FRACTIONS, QUOTE_TOKENS, WEIGHTY_QUOTE_TOKENS, WEIGHTY_SHARE } from "@/lib/engine/partial";
import { FIT_MIN_PAIRS } from "@/lib/engine/trades";
import type { PoolInput, TokenInput } from "@/lib/engine/types";
import { errorPct, pct, usd, utc } from "@/lib/format";
import { ErrorHistogram } from "../components/ErrorHistogram";
import { Attribution, Card, Wordmark } from "../components/ui";
import { WalletInput } from "../components/WalletInput";

const validation = rawValidation as unknown as AccuracyDataset;
/** The validation sample of the eighth round: out-of-sample for v9, looked at once before v10 was frozen. */
const val8 = rawVal8 as unknown as AccuracyDataset;
/** The validation sample of the seventh round: out-of-sample for v8, later used to design v9. */
const val7 = rawVal7 as unknown as AccuracyDataset;
/** The largest holders of the earlier samples' quiet tokens, looked up on 5 Dec 2026. */
const holders = rawHolders as unknown as HoldersLookup;
/** The first, short collection of the seventh round: its sampling ran out of new wallets after 13 positions. */
const val7a = rawVal7a as unknown as AccuracyDataset;
/** The validation sample of the sixth round: out-of-sample for v7, later used to design v8. */
const val6 = rawVal6 as unknown as AccuracyDataset;
/** The validation sample of the fifth round: out-of-sample for v6, later used to design v7. */
const val5 = rawVal5 as unknown as AccuracyDataset;
/** Whether the other tokens of the earlier samples' pools have a market price, looked up on 5 Dec 2026. */
const listed = rawListed as unknown as ListedLookup;
/** Two tokens paired with each other in a pool that traded, as CoinGecko returned them on 5 Dec 2026. */
const fakePair = rawFakePair as unknown as {
  balancesFetchedAt: string;
  tokens: Record<string, { balance: { symbol: string; name: string; price_usd: string; value_usd: string; total_reserve_in_usd: string }; pools: PoolInput[]; quotePrices: Record<string, string>; listedOthers: Record<string, string> }>;
};
/** The validation sample of the fourth round: out-of-sample for v5, later used to design v6. */
const val4 = rawVal4 as unknown as AccuracyDataset;
/** The validation sample of the third round: out-of-sample for v4, later used to design v5. */
const val3 = rawVal3 as unknown as AccuracyDataset;
/** The validation sample of the second round: out-of-sample for v3, later used to design v4. */
const val2 = rawVal2 as unknown as AccuracyDataset;
/** The sample model v3 was designed on; with the one above, the samples v4 was designed on. */
const dev = rawDev2 as unknown as AccuracyDataset;
/** The validation sample of the first round: out-of-sample for v2, later used to design v3. */
const earlier = rawEarlier as unknown as AccuracyDataset;

export const metadata: Metadata = {
  title: "Accuracy study",
  description: "How close the Exit Value estimate, built from CoinGecko pool and trade data, is to live Jupiter quotes, measured on wallets and tokens the model had never seen.",
};

const med = (s: ErrorStats) => (s.medianAbs === null ? "—" : pct(s.medianAbs));
/** Two decimals, for the comparisons a decision rule hangs on. */
const med2 = (s: ErrorStats) => (s.medianAbs === null ? "—" : pct(s.medianAbs, 2));
const SOL = "So11111111111111111111111111111111111111112";
/** The three assets every version prices from the market: a pool against one of them is never "unpriced". */
const BASE_ASSETS = new Set([SOL, "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);
const signed = (x: number | null) => (x === null ? "—" : errorPct(x));
const money = (n: number) => usd(n, { compact: n >= 100_000 });

/**
 * The positions model v9 was made for: none of the token's pools traded in 24 hours and the
 * largest last traded more than QUIET_DAYS_MAX days before. With what selling paid: the best
 * single order, $0 when no size had a route.
 */
function longQuiet(samples: Sample[], estimates: Observation[], withoutWallet?: string) {
  const rows: { o: Observation; days: number; outcome: number }[] = [];
  samples.forEach((x, i) => {
    const valid = (x.pools ?? []).filter((q) => parseNum(q.reserveUsd)?.gt(0));
    if (valid.length === 0 || valid.some(isActivePool) || x.rank > DEEP_TOKENS || !x.history || x.wallet === withoutWallet) return;
    const days = quietDaysFrom(x.history.days.map((d) => d[0]), Date.parse(x.inputsFetchedAt));
    const o = estimates[i];
    const outcome = o.bestSaleUsd ?? (o.status === "no_route" ? 0 : null);
    if (days > QUIET_DAYS_MAX && Number.isFinite(days) && outcome !== null) rows.push({ o, days, outcome });
  });
  const sold = rows.filter((r) => r.outcome > 0);
  const unsold = rows.filter((r) => r.outcome === 0);
  const valuedSold = sold.filter((r) => r.o.estimate > 0);
  const errors = valuedSold.map((r) => Math.abs(r.o.estimate - r.outcome) / r.outcome).sort((a, b) => a - b);
  return {
    rows,
    sold: sold.length,
    soldUsd: sold.reduce((t, r) => t + r.outcome, 0),
    unsold: unsold.length,
    valued: rows.filter((r) => r.o.estimate > 0).length,
    valuedSold: valuedSold.length,
    valuedUnsold: unsold.filter((r) => r.o.estimate > 0).length,
    medianError: errors.length ? errors[Math.floor(errors.length / 2)] : null,
    within10: errors.filter((e) => e <= 0.1).length,
    sumAbs: rows.reduce((t, r) => t + Math.abs(r.o.estimate - r.outcome), 0),
    toUnsold: unsold.reduce((t, r) => t + r.o.estimate, 0),
    recovered: rows.reduce((t, r) => t + Math.min(r.o.estimate, r.outcome), 0),
  };
}

/**
 * The positions model v10 changes, with what selling paid: the best single order, $0 when no size
 * had a route. `before` and `after` are the same positions under two models.
 */
function curveChanges(before: Observation[], after: Observation[], withoutWallet?: string) {
  const rows = after
    .map((o, i) => ({ i, o, was: before[i].estimate, outcome: o.bestSaleUsd ?? (o.status === "no_route" ? 0 : null) }))
    .filter((r): r is { i: number; o: Observation; was: number; outcome: number } => Math.abs(r.o.estimate - r.was) > 0.005 && r.outcome !== null && r.o.wallet !== withoutWallet);
  const sold = rows.filter((r) => r.outcome > 0);
  const unsold = rows.filter((r) => r.outcome === 0);
  const errWas = sold.map((r) => Math.abs(r.was - r.outcome) / r.outcome);
  const errNow = sold.map((r) => Math.abs(r.o.estimate - r.outcome) / r.outcome);
  const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);
  return {
    rows,
    sold: sold.length,
    unsold: unsold.length,
    medianWas: median(errWas),
    medianNow: median(errNow),
    within10Was: errWas.filter((e) => e <= 0.1).length,
    within10Now: errNow.filter((e) => e <= 0.1).length,
    closer: errNow.filter((e, i) => e < errWas[i]).length,
    toUnsoldWas: unsold.reduce((t, r) => t + r.was, 0),
    toUnsoldNow: unsold.reduce((t, r) => t + r.o.estimate, 0),
  };
}

/** A token's own pump.fun curve that has completed, and other coins' curves priced in the token (isSpentCurve, by kind). */
const completedCurve = (q: PoolInput, x: Sample) => isSpentCurve(q, x.mint, x.pools ?? []) && q.baseToken === x.mint;
const foreignCurve = (q: PoolInput, x: Sample) => isSpentCurve(q, x.mint, x.pools ?? []) && q.baseToken !== x.mint;
/** A live curve of the token itself: the pool model v10 reads through its virtual reserves. */
const ownCurve = (q: PoolInput, x: Sample) => q.dex === PUMP_CURVE_DEX && q.baseToken === x.mint && q.quoteToken === SOL && !isSpentCurve(q, x.mint, x.pools ?? []) && (parseNum(q.reserveUsd)?.gt(0) ?? false);
/** The same sample without some of its pools: one part of the rule, applied alone. */
const withoutPools = (x: Sample, drop: (q: PoolInput, x: Sample) => boolean): Sample => (x.pools ? { ...x, pools: x.pools.filter((q) => !drop(q, x)) } : x);
/** The same sample with its spent curves left in as ordinary pools, so that only the curve formula applies. */
const keepingSpent = (x: Sample): Sample => (x.pools ? { ...x, pools: x.pools.map((q) => (isSpentCurve(q, x.mint, x.pools!) ? { ...q, dex: "pump.fun curve, as before v10" } : q)) } : x);
const pc2 = (x: number | null) => (x === null ? "—" : pct(x, 2));
/**
 * The account that owns the token accounts of Raydium LaunchLab's launch pools. It was sampled as a
 * top holder in the ninth round: what it "holds" of a token is the pool's own unsold balance.
 */
const LAUNCH_AUTHORITY = "WLHv2UAZm6z4KyaaELi5pjdbJh6RESMva1Rnn8pJVVh";
/** What a position's pools report on their other side, in USD. */
const otherSideUsd = (x: Sample) => (x.pools ?? []).reduce((t, q) => t + (Number(q.baseToken === x.mint ? q.sides?.quoteUsd : q.sides?.baseUsd) || 0), 0);
/** Figures of the ninth study on the seven samples v10 was designed on, as scripts/study-pump-curves.ts prints them. */
const CURVE_STUDY = {
  positions: "2,358",
  curves: 180,
  identityP25: "0.974",
  identityMedian: "0.997",
  identityP75: "1.000",
  curveOnly: 98,
  curveOnlyV9: "1.3%",
  curveOnlyV10: "0.2%",
  noFeeBias: "1.5%",
  feeBias: "0.2%",
  withSpent: "1,017",
  pumpswapExact: "19%",
  pumpswapV9: "0.6%",
  raydiumV9: "0.38%",
  raydiumExact: "0.22%",
};

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-[3px] border border-rule bg-sheet p-4">
      <p className="label text-ink-3">{label}</p>
      <p className="tabular mt-2 text-3xl font-semibold text-ink">{value}</p>
      <p className="mt-1 text-xs leading-relaxed text-ink-3">{note}</p>
    </div>
  );
}

/** Groups that do not depend on the model (size, pool type, activity) can show two versions side by side. */
function GroupTable({ groups, before, first }: { groups: Group[]; before?: Group[]; first: string }) {
  const rows = groups.filter((g) => g.n > 0);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[680px] text-sm">
        <thead>
          <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
            <th className="px-5 py-2 font-medium">{first}</th>
            <th className="px-3 py-2 text-right font-medium">Positions</th>
            <th className="px-3 py-2 text-right font-medium">Paper value</th>
            {before && <th className="px-3 py-2 text-right font-medium">Model v3</th>}
            <th className="px-3 py-2 text-right font-medium">Estimate (v10)</th>
            <th className="px-5 py-2 text-right font-medium">Estimate within 10%</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((g) => {
            const b = before?.find((x) => x.key === g.key);
            return (
              <tr key={g.key} className="border-b border-rule">
                <td className="px-5 py-2.5 text-ink">{g.label}</td>
                <td className="tabular px-3 py-2.5 text-right text-ink-2">{g.n}</td>
                <td className="tabular px-3 py-2.5 text-right text-ink-2">{med(g.paper)}</td>
                {before && <td className="tabular px-3 py-2.5 text-right text-ink-2">{b ? med(b.model) : "—"}</td>}
                <td className="tabular px-3 py-2.5 text-right font-medium text-ink">{med(g.model)}</td>
                <td className="tabular px-5 py-2.5 text-right text-ink-2">{pct(g.model.within10, 0)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="px-5 py-2 text-[11px] text-ink-3">Median of |number − quote| ÷ quote in each group.</p>
    </div>
  );
}

function VersionTable({ versions }: { versions: { label: string; s: AccuracySummary }[] }) {
  const current = versions[versions.length - 1].s;
  // Newest first, so the current model sits next to paper value without scrolling.
  const newestFirst = [...versions].reverse();
  const cols: { label: string; s: ErrorStats; strong?: boolean }[] = [
    { label: "Paper value", s: current.paper },
    ...newestFirst.map((v, i) => ({ label: v.label, s: v.s.model, strong: i === 0 })),
  ];
  const cell = (strong: boolean) => `tabular whitespace-nowrap px-3 py-2.5 text-right last:pr-5 ${strong ? "font-medium text-ink" : "text-ink-2"}`;
  const rows: { label: string; cell: (s: ErrorStats) => string }[] = [
    { label: "Median error", cell: med },
    { label: "Bias (median signed error)", cell: (s) => signed(s.medianSigned) },
    { label: "Within 10% of the quote", cell: (s) => pct(s.within10, 0) },
    { label: "Within 20% of the quote", cell: (s) => pct(s.within20, 0) },
    { label: "Error not exceeded by 9 in 10 positions", cell: (s) => (s.p90Abs === null ? "—" : pct(s.p90Abs)) },
  ];
  const stickyCol = "sticky left-0 z-10 min-w-[210px] max-w-[300px] bg-sheet shadow-[1px_0_0_var(--color-rule)]";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1320px] text-[13px]">
        <thead>
          <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
            <th className={`${stickyCol} px-5 py-2 font-medium`}>{current.quoted} quoted positions</th>
            {cols.map((c) => (
              <th key={c.label} className="px-3 py-2 text-right font-medium last:pr-5">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-b border-rule">
              <td className={`${stickyCol} px-5 py-2.5 text-ink`}>{r.label}</td>
              {cols.map((c) => (
                <td key={c.label} className={cell(!!c.strong)}>
                  {r.cell(c.s)}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-b border-rule">
            <td className={`${stickyCol} px-5 py-2.5 text-ink`}>
              Quoted positions the model declined to value
              <span className="block text-xs text-ink-3">Counted as $0 because their pools had gone quiet. They are included in every row above, at an error of −100%.</span>
            </td>
            <td className={cell(false)}>—</td>
            {newestFirst.map((v, i) => (
              <td key={v.label} className={cell(i === 0)}>
                {v.s.quotedAtZero}
                {v.s.quotedAtZero > 0 ? ` (${money(v.s.quotedAtZeroUsd)})` : ""}
              </td>
            ))}
          </tr>
          <tr className="border-b border-rule">
            <td className={`${stickyCol} px-5 py-2.5 text-ink`}>Median error on the positions it did value</td>
            <td className={cell(false)}>—</td>
            {newestFirst.map((v, i) => (
              <td key={v.label} className={cell(i === 0)}>
                {med(v.s.valued)} ({v.s.valued.n})
              </td>
            ))}
          </tr>
          <tr className="border-b border-rule">
            <td className={`${stickyCol} px-5 py-2.5 text-ink`}>
              Value given to the {current.unsellable.n} positions with no route for the full balance
              <span className="block text-xs text-ink-3">Some of these sold in part: see the best single order above.</span>
            </td>
            <td className={cell(false)}>{money(current.unsellable.paperUsd)}</td>
            {newestFirst.map((v, i) => (
              <td key={v.label} className={cell(i === 0)}>
                {money(v.s.unsellable.modelUsd)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** The same positions scored against the best single order instead of the full-balance quote. */
function BestOrderTable({ versions }: { versions: { label: string; s: AccuracySummary }[] }) {
  const b = versions[versions.length - 1].s.best;
  // Newest first, so the current model sits next to paper value without scrolling.
  const newestFirst = [...versions].reverse();
  const cell = (strong: boolean) => `tabular whitespace-nowrap px-3 py-2.5 text-right last:pr-5 ${strong ? "font-medium text-ink" : "text-ink-2"}`;
  const rows: { label: string; note?: string; paper: ErrorStats | null; pick: (s: AccuracySummary) => ErrorStats }[] = [
    { label: `Every position something could be sold of (${b.sellable})`, note: "Median error against the best single order.", paper: b.paper, pick: (x) => x.best.model },
    { label: `Positions whose parts were quoted (${b.partsModel.n})`, note: "Against the best single order.", paper: b.partsPaper, pick: (x) => x.best.partsModel },
    { label: `The same positions against the full-balance quote (${b.partsModelVsFull.n})`, note: "Those with no route for the full balance drop out.", paper: null, pick: (x) => x.best.partsModelVsFull },
  ];
  const stickyCol = "sticky left-0 z-10 min-w-[210px] max-w-[300px] bg-sheet shadow-[1px_0_0_var(--color-rule)]";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1320px] text-[13px]">
        <thead>
          <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
            <th className={`${stickyCol} px-5 py-2 font-medium`}>Median error</th>
            <th className="px-3 py-2 text-right font-medium">Paper value</th>
            {newestFirst.map((v) => (
              <th key={v.label} className="px-3 py-2 text-right font-medium last:pr-5">
                {v.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-b border-rule">
              <td className={`${stickyCol} px-5 py-2.5 text-ink`}>
                {r.label}
                {r.note && <span className="block text-xs text-ink-3">{r.note}</span>}
              </td>
              <td className={cell(false)}>{r.paper ? med(r.paper) : "—"}</td>
              {newestFirst.map((v, i) => (
                <td key={v.label} className={cell(i === 0)}>
                  {med(r.pick(v.s))}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-b border-rule">
            <td className={`${stickyCol} px-5 py-2.5 text-ink`}>
              Value given to the {b.unsellable.n} positions nothing could be sold of
              <span className="block text-xs text-ink-3">No route for the full balance or for any part of it, so the right answer is $0.</span>
            </td>
            <td className={cell(false)}>{money(b.unsellable.paperUsd)}</td>
            {newestFirst.map((v, i) => (
              <td key={v.label} className={cell(i === 0)}>
                {money(v.s.best.unsellable.modelUsd)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export default function AccuracyPage() {
  const obs = replay(validation.observations, MODEL_V10);
  const s = summarize(obs);
  const obs9 = replay(validation.observations, MODEL_V9);
  const s9 = summarize(obs9);
  const s8 = summarize(replay(validation.observations, MODEL_V8));
  const s7 = summarize(replay(validation.observations, MODEL_V7));
  const s6 = summarize(replay(validation.observations, MODEL_V6));
  const s5 = summarize(replay(validation.observations, MODEL_V5));
  const s4 = summarize(replay(validation.observations, MODEL_V4));
  const s3 = summarize(replay(validation.observations, MODEL_V3));
  const s2 = summarize(replay(validation.observations, MODEL_V2));
  const s1 = summarize(replay(validation.observations, MODEL_V1));
  const versions = [
    { label: "Model v1", s: s1 },
    { label: "Model v2", s: s2 },
    { label: "Model v3", s: s3 },
    { label: "Model v4", s: s4 },
    { label: "Model v5", s: s5 },
    { label: "Model v6", s: s6 },
    { label: "Model v7", s: s7 },
    { label: "Model v8", s: s8 },
    { label: "Model v9", s: s9 },
    { label: "Model v10", s },
  ];
  // The rule set before this sample was collected. v10 changes how pump.fun curves are read, so it is judged on the positions that changes.
  const c = curveChanges(obs9, obs);
  const worse = (a: number | null, b: number | null) => a !== null && b !== null && a > b;
  const passMedianC = c.medianNow !== null && c.medianWas !== null && c.medianNow < c.medianWas;
  const passCloser = c.closer > c.sold / 2;
  const passUnsoldC = c.toUnsoldNow <= c.toUnsoldWas * 1.1;
  const passWhole = !worse(s.model.medianAbs, s9.model.medianAbs) && !worse(s.best.model.medianAbs, s9.best.model.medianAbs) && !worse(s9.model.within10, s.model.within10);
  const passed10 = passMedianC && passCloser && passUnsoldC && passWhole;
  // How much of that group is one wallet: the one with the most positions in it.
  const perWallet = new Map<string, number>();
  for (const r of c.rows) perWallet.set(r.o.wallet, (perWallet.get(r.o.wallet) ?? 0) + 1);
  const busiest = [...perWallet].sort((a, b) => b[1] - a[1])[0] ?? null;
  const cRest = busiest ? curveChanges(obs9, obs, busiest[0]) : null;
  // Each part of the rule alone, against v9.
  const partFormula = curveChanges(obs9, replay(validation.observations.map(keepingSpent), MODEL_V10));
  const partCompleted = curveChanges(obs9, replay(validation.observations.map((x) => withoutPools(x, completedCurve)), MODEL_V9));
  const partForeign = curveChanges(obs9, replay(validation.observations.map((x) => withoutPools(x, foreignCurve)), MODEL_V9));
  const completedHere = validation.observations.filter((x) => (x.pools ?? []).some((q) => completedCurve(q, x))).length;
  const changeKind = (i: number) => {
    const x = validation.observations[i];
    const kinds = [
      (x.pools ?? []).some((q) => ownCurve(q, x)) ? "curve read through its virtual reserves" : null,
      (x.pools ?? []).some((q) => completedCurve(q, x)) ? "completed curve set aside" : null,
      (x.pools ?? []).some((q) => foreignCurve(q, x)) ? "other coins' curves set aside" : null,
    ].filter(Boolean);
    return kinds.join("; ") || "—";
  };
  // One sampled holder is a pool authority: its positions are pools' own balances. Kept in every figure, and shown apart.
  const ownIndex = validation.observations.map((x, i) => (x.wallet === LAUNCH_AUTHORITY ? i : -1)).filter((i) => i >= 0);
  const own = {
    n: ownIndex.length,
    equal: ownIndex.filter((i) => {
      const x = validation.observations[i];
      const held = Number(x.valueUsd) / Number(x.priceUsd);
      return (x.pools ?? []).some((q) => Math.abs(Number(q.baseToken === x.mint ? q.sides?.baseBalance : q.sides?.quoteBalance) / held - 1) < 1e-6);
    }).length,
    quoted: ownIndex.filter((i) => obs[i].status === "ok" && (obs[i].quoteUsd ?? 0) > 0),
    part: ownIndex.filter((i) => obs[i].status !== "ok" && (obs[i].bestSaleUsd ?? 0) > 0),
  };
  const ownQuotedUsd = own.quoted.reduce((t, i) => t + (obs[i].quoteUsd ?? 0), 0);
  const ownQuotedOtherSide = own.quoted.reduce((t, i) => t + otherSideUsd(validation.observations[i]), 0);
  const ownQuotedEstimate = own.quoted.reduce((t, i) => t + obs[i].estimate, 0);
  const others = validation.observations.filter((x) => x.wallet !== LAUNCH_AUTHORITY);
  const sOthers = summarize(replay(others, MODEL_V10));
  const sOthers9 = summarize(replay(others, MODEL_V9));
  // The eighth validation sample: what v9 was judged on, and a first look at v10 before it was frozen.
  const eighth9 = replay(val8.observations, MODEL_V9);
  const eighth8 = replay(val8.observations, MODEL_V8);
  const z9 = summarize(eighth9);
  const z8 = summarize(eighth8);
  const z3 = summarize(replay(val8.observations, MODEL_V3));
  const eighth10 = replay(val8.observations, MODEL_V10);
  const z10 = summarize(eighth10);
  const c8 = curveChanges(eighth9, eighth10);
  // The rule set before the eighth sample was collected. v9 changes only tokens quiet for more than a month, so it was judged on those.
  const g9 = longQuiet(val8.observations, eighth9);
  const g8 = longQuiet(val8.observations, eighth8);
  const passSum = g9.sumAbs < g8.sumAbs;
  const passMedian = g9.medianError !== null && g9.medianError <= 0.1;
  const passUnsold = g9.toUnsold < g9.recovered / 2;
  const longQuietKeys = new Set(g9.rows.map((r) => `${r.o.wallet}:${r.o.mint}`));
  // How much of that result is one address: the one whose long-quiet positions sold for the most.
  const soldByWallet = new Map<string, { n: number; usd: number }>();
  for (const r of g9.rows) {
    const w = soldByWallet.get(r.o.wallet) ?? { n: 0, usd: 0 };
    soldByWallet.set(r.o.wallet, { n: w.n + 1, usd: w.usd + r.outcome });
  }
  const heaviest = [...soldByWallet].sort((a, b) => b[1].usd - a[1].usd)[0] ?? null;
  const rest9 = heaviest ? longQuiet(val8.observations, eighth9, heaviest[0]) : null;
  const rest8 = heaviest ? longQuiet(val8.observations, eighth8, heaviest[0]) : null;
  const changedElsewhere = eighth9.filter((o, i) => Math.abs(o.estimate - eighth8[i].estimate) > 0.005 && !longQuietKeys.has(`${o.wallet}:${o.mint}`)).length;
  const holdersRecorded = val8.observations.filter((o) => o.topHolders !== undefined).length;
  // What each of the two inputs added in v4 is worth on this sample: the same replay without one of them.
  const noTrades = summarize(replay(validation.observations, { ...MODEL_V10, tradeTokens: 0 }));
  const noPrices = summarize(replay(validation.observations.map((o) => ({ ...o, quotePrices: null })), MODEL_V10));
  // In-sample figures for v9 and v10: the seven samples both were designed on, given the market prices and the holders looked up afterwards.
  const designedOn = withHolders(withListed([...val7.observations, ...val6.observations, ...val5.observations, ...val4.observations, ...val3.observations, ...val2.observations, ...dev.observations], listed), holders);
  const designed9 = replay(designedOn, MODEL_V9);
  const d9 = summarize(designed9);
  const designed10 = replay(designedOn, MODEL_V10);
  const d10 = summarize(designed10);
  const cd = curveChanges(designed9, designed10);
  const d3 = summarize(replay(designedOn, MODEL_V3));
  // The long-quiet positions of those samples: what v9 was designed on.
  const dl = longQuiet(designedOn, designed9);
  // What v8 scored on its own validation sample (the seventh).
  const y8 = summarize(replay(val7.observations, MODEL_V8));
  const y7 = summarize(replay(val7.observations, MODEL_V7));
  const y3 = summarize(replay(val7.observations, MODEL_V3));
  // The short first collection of the seventh round, reported apart.
  const first8 = replay(val7a.observations, MODEL_V8);
  const first7 = replay(val7a.observations, MODEL_V7);
  const a8 = summarize(first8);
  const firstSame = first8.every((o, i) => Math.abs(o.estimate - first7[i].estimate) <= 0.005);
  // What v7 scored on its own validation sample (the sixth), and the position its limit on quiet tokens cut there.
  const sixth7 = replay(val6.observations, MODEL_V7);
  const sixth5 = replay(val6.observations, MODEL_V5);
  const x7 = summarize(sixth7);
  const x6 = summarize(replay(val6.observations, MODEL_V6));
  const x3 = summarize(replay(val6.observations, MODEL_V3));
  const cut = sixth7.map((o, i) => ({ o, v5: sixth5[i].estimate })).filter((x) => Math.abs(x.o.estimate - x.v5) > 0.005);
  // How many positions of that sample had a pool against a token without a market price at all.
  const sixthLooked = val6.observations.filter((o) => !!o.listedOthers).length;
  const sixthUnpriced = val6.observations.filter((o) => {
    if (!o.pools || !o.listedOthers) return false;
    const known = o.listedOthers;
    return o.pools.some((p) => {
      const other = p.baseToken === o.mint ? p.quoteToken : p.quoteToken === o.mint ? p.baseToken : undefined;
      return !!other && !BASE_ASSETS.has(other) && known[other] === undefined;
    });
  }).length;
  // The case the new rule was written for: recorded inputs, valued by both versions.
  const fake = Object.entries(fakePair.tokens).map(([mint, r]) => {
    const input: TokenInput = {
      address: mint,
      symbol: r.balance.symbol,
      name: r.balance.name,
      balance: "0",
      priceUsd: r.balance.price_usd,
      valueUsd: r.balance.value_usd,
      totalReserveUsd: r.balance.total_reserve_in_usd,
      pools: r.pools,
      quotePrices: r.quotePrices,
      listedMints: Object.keys(r.listedOthers),
    };
    return { mint, paper: Number(r.balance.value_usd), v6: evaluateTokenV6(input).estimatedExitValue, v7: evaluateToken(input).estimatedExitValue };
  });
  const fakeMints = new Set(Object.keys(fakePair.tokens));
  const fakePool = Object.values(fakePair.tokens)
    .flatMap((r) => r.pools)
    .find((p) => !!p.baseToken && !!p.quoteToken && fakeMints.has(p.baseToken) && fakeMints.has(p.quoteToken));
  // What v6 scored on its own validation sample (the fifth).
  const w6 = summarize(replay(val5.observations, MODEL_V6));
  const w5 = summarize(replay(val5.observations, MODEL_V5));
  const w3 = summarize(replay(val5.observations, MODEL_V3));
  // What each earlier version scored on its own validation sample.
  const u6 = summarize(replay(val4.observations, MODEL_V6));
  const u5 = summarize(replay(val4.observations, MODEL_V5));
  const u3 = summarize(replay(val4.observations, MODEL_V3));
  const t4 = summarize(replay(val3.observations, MODEL_V4));
  const t3 = summarize(replay(val3.observations, MODEL_V3));
  const e3 = summarize(replay(val2.observations, MODEL_V3));
  const e2 = summarize(replay(earlier.observations, MODEL_V2));
  // The SOL price the third validation sample was given by the onchain token endpoint, and the market's at the time.
  const solOnchain = val3.observations.map((o) => Number(o.quotePricesOnchain?.[SOL])).filter((x) => x > 0);
  const solMarket = val3.observations.map((o) => Number(o.quotePrices?.[SOL])).filter((x) => x > 0);
  // What a token outside the wallet's largest gets: the same positions with no pool data at all.
  const light3 = summarize(replay(validation.observations, { ...MODEL_V10, deepTokens: 0, lightTokens: Infinity, tradeTokens: 0 }));
  const light2 = summarize(replay(validation.observations, { ...MODEL_V2, deepTokens: 0 }));
  const group = (x: AccuracySummary, list: "byPoolType" | "byActivity", key: string) => x[list].find((g) => g.key === key);
  const cl4 = group(s, "byPoolType", "clmm");
  const cl3 = group(s3, "byPoolType", "clmm");
  const dead5 = group(u5, "byActivity", "dead");
  const dead3 = group(u3, "byActivity", "dead");

  // Positions counted as $0 are all off by exactly −100% and are reported in the version table instead.
  const misses = obs
    .filter((o) => o.status === "ok" && o.quoteUsd !== null && o.quoteUsd > 0 && o.estimate > 0)
    .map((o) => ({ o, model: (o.estimate - (o.quoteUsd as number)) / (o.quoteUsd as number), paper: (o.paperValue - (o.quoteUsd as number)) / (o.quoteUsd as number) }))
    .sort((a, b) => Math.abs(b.model) - Math.abs(a.model))
    .slice(0, 8);
  // The heaviest size bucket with enough positions to say something about.
  const heavy = [...s.bySize].reverse().find((g) => g.n >= 5);
  const excluded = validation.sampling.excluded;

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-rule">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-4 sm:gap-6">
            <Link href="/" aria-label="Exit Value, home" className="shrink-0">
              <Wordmark />
            </Link>
            <Link href="/" className="label whitespace-nowrap text-ink-2 underline decoration-rule-2 underline-offset-4 hover:text-ink hover:decoration-loss">
              ← Check a wallet
            </Link>
          </div>
          <Attribution />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
        <h1 className="font-display max-w-3xl text-4xl leading-[1.04] sm:text-5xl">How accurate is the exit value estimate?</h1>
        <p className="mt-4 max-w-3xl text-sm leading-relaxed text-ink-2">
          The estimate is built only from CoinGecko data. It was tested nine times against live Jupiter quotes; each of the first eight tests showed where it could be closer, and the model was changed after each. The numbers below
          measure the current model on {s.positions} positions in {s.wallets} wallets it had never seen: each was compared with a live Jupiter quote for selling the whole position into USDC. Positions
          that could not be quoted are counted, not dropped.
        </p>
        <p className="mt-1 text-xs text-ink-3">
          Measured {utc(validation.startedAt)} to {utc(validation.finishedAt).slice(11)}. A snapshot: every wallet report also shows its own live comparison.
        </p>

        <nav aria-label="On this page" className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-rule py-2.5 text-xs">
          <span className="label text-ink-3">Jump to</span>
          {[
            ["#summary", "Summary"],
            ["#breakdowns", "Breakdowns"],
            ["#misses", "Largest misses"],
            ["#history", "Model history"],
            ["#method", "Method"],
          ].map(([href, label]) => (
            <a key={href} href={href} className="font-mono text-ink-2 underline decoration-rule-2 underline-offset-4 hover:text-ink hover:decoration-loss">
              {label}
            </a>
          ))}
        </nav>

        <section id="summary" className="scroll-mt-6">
          <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile label="Positions quoted" value={String(s.quoted)} note={`of ${s.positions} sampled, across ${s.tokens} tokens. ${s.noRoute} had no route, ${s.failed} failed to quote.`} />
            <Tile label="Estimate, median error" value={med(s.model)} note="Median of |estimate − quote| ÷ quote on full-balance quotes. Earlier models are in the history table below." />
            <Tile label="Paper value, median error" value={med(s.paper)} note="The same measure for price × balance, the number wallets show." />
            <Tile label="Estimate within 10% of the quote" value={pct(s.model.within10, 0)} note={`${pct(s.model.within20, 0)} within 20%. Paper value: ${pct(s.paper.within10, 0)} within 10%.`} />
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div className="rounded-[3px] border border-rule bg-sheet-2/40 px-4 py-3 text-xs leading-relaxed text-ink-2">
              <p className="label text-ink-3">Best single order</p>
              <p className="mt-1">
                <span className="tabular font-semibold text-ink">{med(s.best.model)}</span> median error across {s.best.sellable} sellable positions (paper{" "}
                <span className="tabular text-ink">{med(s.best.paper)}</span>), counting partial exits when a full-balance order has no route or drains the pool.
              </p>
            </div>
            {own.n > 0 && (
              <div className="rounded-[3px] border border-rule bg-sheet-2/40 px-4 py-3 text-xs leading-relaxed text-ink-2">
                <p className="label text-ink-3">Excluding pool authority ({shortAddress(LAUNCH_AUTHORITY)})</p>
                <p className="mt-1">
                  <span className="tabular font-semibold text-ink">{med2(sOthers.model)}</span> median error,{" "}
                  <span className="tabular font-semibold text-ink">{pct(sOthers.model.within10, 1)}</span> within 10% ({sOthers.quoted} quoted). That address is Raydium
                  LaunchLab&apos;s pool vault ({own.n} positions), kept in all headline figures for pre-registered integrity.
                </p>
              </div>
            )}
            <div className="rounded-[3px] border border-rule bg-sheet-2/40 px-4 py-3 text-xs leading-relaxed text-ink-2">
              <p className="label text-ink-3">Signed bias &amp; Jupiter fee offset</p>
              <p className="mt-1">
                <span className="tabular font-semibold text-ink">{signed(s.model.medianSigned)}</span> median signed error. Live Jupiter quotes deduct Jupiter&apos;s ~10 bps
                (0.10%) platform fee and SOL→USDC hop fee, which the CoinGecko-only model does not deduct.
              </p>
            </div>
          </div>

          <Card className="mt-6 p-5">
            <h2 className="font-display text-2xl leading-tight">Error distribution</h2>
            <p className="mt-0.5 text-xs text-ink-3">
              Number of positions by signed error, (number − quote) ÷ quote. Right of centre, the number promised more than the sale would pay. Positions the model declined to value ($0) sit at −100% and are separated in red.
            </p>
            <div className="mt-4">
              <ErrorHistogram bins={s.histogram} total={s.quoted} quotedAtZero={s.quotedAtZero} quotedAtZeroUsd={s.quotedAtZeroUsd} />
            </div>
          </Card>
        </section>

        <section id="breakdowns" className="mt-6 grid scroll-mt-6 gap-6">
          <Card className="overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="font-display text-2xl leading-tight">By position size against pool depth</h2>
              <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-ink-3">
                Size is paper value ÷ half the reserves the token&apos;s pools report. A small position barely moves the pool, so paper value is already close; the estimate has to earn its place on the large ones.
                {heavy && heavy.model.medianAbs !== null && heavy.paper.medianAbs !== null && (
                  <>
                    {" "}
                    In the {heavy.n} positions in the &quot;{heavy.label.toLowerCase()}&quot; group, paper value was off by a median {pct(heavy.paper.medianAbs)} and the estimate by {pct(heavy.model.medianAbs)}.
                  </>
                )}
              </p>
            </div>
            <div className="mt-4">
              <GroupTable groups={s.bySize} before={s3.bySize} first="Position size" />
            </div>
          </Card>
          <Card className="overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="font-display text-2xl leading-tight">By pool type</h2>
              <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-ink-3">
                The model is a constant-product curve. A concentrated-liquidity pool behaves like one only near its current price, so the model measures that local depth from the pool&apos;s trades; a
                position large enough to leave the range, or a token that mostly sells through market makers instead of pools, is still outside what the model sees.
              </p>
            </div>
            <div className="mt-4">
              <GroupTable groups={s.byPoolType} before={s3.byPoolType} first="Main pool" />
            </div>
          </Card>
          <Card className="overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="font-display text-2xl leading-tight">By trading activity</h2>
              <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-ink-3">
                When no pool traded for a day, the model values the token only if its largest pool traded within {QUIET_DAYS_MAX} days (14 before v5), from balances no trade has tested
                since, brought up to date with the market price of the pool&apos;s other token; above {usd(QUIET_UNTESTED_MAX_USD)} it counts only what the pools hold of SOL, USDC,
                USDT and tokens with a market price. Past {QUIET_DAYS_MAX} days it counts only constant-product pools against SOL, USDC or USDT whose balance one of the
                token&apos;s largest holders still holds, up to {usd(QUIET_UNTESTED_MAX_USD)} in all. Otherwise the token counts as $0. These remain its least reliable estimates, and
                reports flag them and send them to Jupiter.
              </p>
            </div>
            <div className="mt-4">
              <GroupTable groups={s.byActivity} before={s3.byActivity} first="Pools" />
            </div>
          </Card>
          <Card className="overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="font-display text-2xl leading-tight">By source of the estimate</h2>
              <p className="mt-0.5 text-xs text-ink-3">
                Pool-level estimates cover a wallet&apos;s {DEEP_TOKENS} largest tokens; the rest use the reserve figure from the balances endpoint. Sampled positions are almost always among
                the largest, so the second kind is measured separately in the model history below, by replaying every position without its pool data.
              </p>
            </div>
            <div className="mt-4">
              <GroupTable groups={s.byLevel} first="Estimate" />
            </div>
          </Card>
          {s.best.partsQuoted > 0 && (
            <Card className="overflow-hidden">
              <div className="px-5 pt-5">
                <h2 className="font-display text-2xl leading-tight">Against the best single order</h2>
                <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-ink-3">
                  A quote for the full balance says little when the balance is far larger than the pools: the route can end in a drained pool, or not exist, while a part of the balance sells. So
                  whenever the full balance had no route or paid under {pct(PART_BELOW, 0)} of paper value, {PART_FRACTIONS.map((f) => pct(f, 0)).join(", ")} of the balance were quoted right after.
                  That happened for {s.best.partsQuoted} positions. In {s.best.partBeatFull} of them a part paid as much as, or more than, the full balance; of the {s.best.noRouteAtFullSize} with
                  no route for the full balance, {s.best.soldInPart} sold in part. The best single order is the most any one of those orders paid. The full-balance quote stays the main benchmark
                  above, as in the earlier rounds; the app shows the best single order for such tokens and flags them &quot;Sell in parts&quot;.
                </p>
              </div>
              <div className="mt-4">
                <BestOrderTable versions={versions} />
              </div>
            </Card>
          )}
        </section>

        <section id="misses" className="mt-6 scroll-mt-6">
          <Card className="overflow-hidden">
            <div className="px-5 pt-5">
              <h2 className="font-display text-2xl leading-tight">Largest misses</h2>
              <p className="mt-0.5 text-xs text-ink-3">The {misses.length} positions the model valued where its estimate was furthest from the quote.</p>
            </div>
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
                    <th className="px-5 py-2 font-medium">Token mint</th>
                    <th className="px-3 py-2 font-medium">Main pool</th>
                    <th className="px-3 py-2 text-right font-medium">Paper</th>
                    <th className="px-3 py-2 text-right font-medium">Estimate</th>
                    <th className="px-3 py-2 text-right font-medium">Live quote</th>
                    <th className="px-3 py-2 text-right font-medium">Estimate error</th>
                    <th className="px-5 py-2 text-right font-medium">Paper error</th>
                  </tr>
                </thead>
                <tbody>
                  {misses.map(({ o, model, paper }) => (
                    <tr key={`${o.wallet}:${o.mint}`} className="border-b border-rule">
                      <td className="px-5 py-2.5 font-mono text-xs">
                        <a href={`https://solscan.io/token/${o.mint}`} target="_blank" rel="noopener noreferrer" className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-ink">
                          {shortAddress(o.mint)}
                        </a>
                      </td>
                      <td className="px-3 py-2.5 text-xs text-ink-2">
                        {o.mainPoolDex ?? "—"}
                        {o.concentrated ? " (concentrated)" : ""}
                        {o.trades24h === 0 ? ", no trades in 24h" : ""}
                      </td>
                      <td className="tabular px-3 py-2.5 text-right text-ink-2">{usd(o.paperValue)}</td>
                      <td className="tabular px-3 py-2.5 text-right text-ink-2">{usd(o.estimate)}</td>
                      <td className="tabular px-3 py-2.5 text-right text-ink">{usd(o.quoteUsd)}</td>
                      <td className="tabular px-3 py-2.5 text-right font-medium text-ink">{errorPct(model)}</td>
                      <td className="tabular px-5 py-2.5 text-right text-ink-2">{errorPct(paper)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </section>

        <section id="history" className="mt-6 scroll-mt-6">
        <Card className="overflow-hidden">
          <div className="px-5 pt-5">
            <h2 className="font-display text-2xl leading-tight">Ten versions of the model, same positions</h2>
            <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-ink-3">
              All ten replayed on the same recorded inputs of the validation sample. Model v1 is the estimate before any study, v2 to v9 the ones after the first eight studies, v10 what the app
              runs now. Model v4 is given the prices it read at the time (see below).
            </p>
          </div>
          <div className="mt-4">
            <VersionTable versions={versions} />
          </div>
          <p className="px-5 pt-4 text-sm leading-relaxed text-ink-2">
            <b className="font-medium text-ink">The rule, set before this sample was collected.</b> v10 is v9 with one change: pump.fun bonding curves are read as what they are (below). So
            v10 replaces v9 only if, on the positions of this sample whose estimate it changes, the median error of those that sold is lower than v9&apos;s, v10 is the closer of the two for more
            than half of them, and what it gives to those nothing could be sold of is at most 110% of what v9 gives; and if, on the whole sample, its median error against the full-balance quote
            and against the best single order is no higher and its share within 10% no lower. {passed10 ? "It passed on all counts. " : "It did not pass. "}
            The sample has {c.rows.length} such positions in {perWallet.size} wallets; {c.sold} sold. For those the median error against the best single order is {pc2(c.medianWas)} for v9 and{" "}
            {pc2(c.medianNow)} for v10 ({c.within10Was} and {c.within10Now} within 10%), and v10 is the closer one for {c.closer}.{" "}
            {c.unsold === 0
              ? "None of them is a position nothing could be sold of, so the third condition was not put to the test. "
              : `The ${c.unsold} that could not be sold ${c.unsold === 1 ? "gets" : "get"} ${usd(c.toUnsoldWas)} from v9 and ${usd(c.toUnsoldNow)} from v10. `}
            On the whole sample v9 scores {med2(s9.model)} against the full-balance quote and{" "}
            {med2(s9.best.model)} against the best single order, v10 {med2(s.model)} and {med2(s.best.model)}; {pct(s9.model.within10, 1)} and {pct(s.model.within10, 1)} are within 10%.{" "}
            {busiest && cRest && busiest[1] > 1 && (
              <>
                The wallet with the most of these positions, <span className="font-mono text-xs">{shortAddress(busiest[0])}</span>, has {busiest[1]} of the {c.rows.length}; without it the{" "}
                {cRest.sold} that sold are a median {pc2(cRest.medianWas)} away for v9 and {pc2(cRest.medianNow)} for v10, and v10 is the closer one for {cRest.closer}.{" "}
              </>
            )}
            Each part of the rule alone, against v9: reading live curves through their virtual reserves changes {partFormula.rows.length} positions ({partFormula.sold} sold: median{" "}
            {pc2(partFormula.medianWas)} to {pc2(partFormula.medianNow)}, closer for {partFormula.closer}); setting other coins&apos; curves aside changes {partForeign.rows.length} ({partForeign.sold} sold: {pc2(partForeign.medianWas)} to{" "}
            {pc2(partForeign.medianNow)}, closer for {partForeign.closer});{" "}
            {partCompleted.rows.length === 0
              ? `setting completed curves aside changes none by itself (${completedHere} positions have one, and v9 already left it out as a pool without trades), so that part of the rule rests on the earlier samples.`
              : `setting completed curves aside changes ${partCompleted.rows.length} (${partCompleted.sold} sold: ${pc2(partCompleted.medianWas)} to ${pc2(partCompleted.medianNow)}, closer for ${partCompleted.closer}).`}
          </p>
          {own.n > 0 && (
            <p className="px-5 pt-3 text-sm leading-relaxed text-ink-2">
              <b className="font-medium text-ink">One of the {s.wallets} sampled holders is not a wallet.</b>{" "}
              <span className="font-mono text-xs">{shortAddress(LAUNCH_AUTHORITY)}</span> is the account that holds the tokens of Raydium LaunchLab&apos;s launch pools, and it was sampled as a
              top holder: {own.equal === own.n ? `each of its ${own.n} positions` : `${own.equal} of its ${own.n} positions`} is exactly the balance a pool reports, the pool&apos;s own
              unsold tokens. {own.quoted.length} of them still got a quote for the full balance, for {money(ownQuotedUsd)} in all, where the tokens&apos; pools report{" "}
              {money(ownQuotedOtherSide)} on their other side{own.part.length > 0 ? `, and ${own.part.length} more for a part of it` : ""}: quotes no pool here could pay. The model counts
              those {own.quoted.length} as {usd(ownQuotedEstimate)}. They are kept in every figure on this page, as errors of −100%, because the positions of a sample are fixed
              before they are quoted. Without that address the sample has {sOthers.quoted} quoted positions: a median error of {med2(sOthers.model)} for v10 and{" "}
              {med2(sOthers9.model)} for v9, {pct(sOthers.model.within10, 1)} and {pct(sOthers9.model.within10, 1)} within 10%.
            </p>
          )}
          {c.rows.length > 0 && (
            <div className="overflow-x-auto px-5 pt-3">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
                    <th className="py-2 pr-3 font-medium">Estimate changed by v10</th>
                    <th className="px-3 py-2 font-medium">What changed</th>
                    <th className="px-3 py-2 text-right font-medium">Paper</th>
                    <th className="px-3 py-2 text-right font-medium">Model v9</th>
                    <th className="px-3 py-2 text-right font-medium">Model v10</th>
                    <th className="py-2 pl-3 text-right font-medium">Best single order</th>
                  </tr>
                </thead>
                <tbody>
                  {[...c.rows]
                    .sort((x, y) => y.outcome - x.outcome)
                    .map(({ i, o, was, outcome }) => (
                      <tr key={`${o.wallet}:${o.mint}`} className="border-b border-rule">
                        <td className="py-2.5 pr-3 font-mono text-xs">
                          <a href={`https://solscan.io/token/${o.mint}`} target="_blank" rel="noopener noreferrer" className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-ink">
                            {shortAddress(o.mint)}
                          </a>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-ink-2">{changeKind(i)}</td>
                        <td className="tabular px-3 py-2.5 text-right text-ink-2">{usd(o.paperValue)}</td>
                        <td className="tabular px-3 py-2.5 text-right text-ink-2">{usd(was)}</td>
                        <td className="tabular px-3 py-2.5 text-right font-medium text-ink">{usd(o.estimate)}</td>
                        <td className="tabular py-2.5 pl-3 text-right text-ink-2">{outcome > 0 ? usd(outcome) : "Nothing sold"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
          <h3 className="px-5 pt-4 font-display text-xl text-ink">What the ninth study changed (v9 to v10)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Model v9 passed its validation.</b> On {z9.quoted} quoted positions it scored {med2(z9.model)} against {med2(z8.model)} for v8, and the
              long-quiet positions it was made for came out as the rule asked, most of them in one wallet (next section).
            </li>
            <li>
              <b className="font-medium text-ink">A pump.fun curve is not an ordinary pool.</b> A coin launched on pump.fun trades on a bonding curve until the curve fills: a constant
              product over virtual reserves, {PUMP_VIRTUAL_SOL} SOL and {(PUMP_VIRTUAL_TOKENS / 1e6).toFixed(1)} million tokens more than the curve holds. Every version up to v9 read it as a
              pool holding only its real balances, so it took the curve for shallower than it is, the more so the newer the coin. Over the curves in the earlier samples, ({PUMP_VIRTUAL_SOL} +
              SOL held) ÷ ({(PUMP_VIRTUAL_TOKENS / 1e6).toFixed(1)}M + tokens held) is a median {CURVE_STUDY.identityMedian} of the price CoinGecko reports ({CURVE_STUDY.identityP25} to{" "}
              {CURVE_STUDY.identityP75} for the middle half of {CURVE_STUDY.curves}). On the {CURVE_STUDY.curveOnly} quoted positions whose only counted pool is such a curve, v9 was a median{" "}
              {CURVE_STUDY.curveOnlyV9} from the quote and the curve&apos;s own formula {CURVE_STUDY.curveOnlyV10}. The fee is the one thing a curve&apos;s trades do not show: without it the
              formula is {CURVE_STUDY.noFeeBias} above the quotes, with pump.fun&apos;s {pct(PUMP_CURVE_FEE, 2)} it is {CURVE_STUDY.feeBias} above.
            </li>
            <li>
              <b className="font-medium text-ink">What v10 does.</b> A pump.fun pool against SOL that reports its balances is valued with the curve: depth is the virtual SOL reserve,
              the price is the one the two virtual reserves give, one sale takes out at most the SOL the curve really holds, and the fee is the curve&apos;s {pct(PUMP_CURVE_FEE, 2)}. Two kinds
              of pump.fun pool stop counting, before anything else is decided: the token&apos;s own curve once the token trades on PumpSwap and the curve had no trade in 24 hours (it has
              completed, and what it still reports is its state before), and another coin&apos;s curve that is priced in this token (selling into it buys that coin). In the earlier samples{" "}
              {CURVE_STUDY.withSpent} of {CURVE_STUDY.positions} positions had at least one such pool.
            </li>
            <li>
              <b className="font-medium text-ink">In-sample, which is why it needed new data.</b> On the seven samples v10 was designed on it changes {cd.rows.length} estimates with an
              outcome. For the {cd.sold} that sold the median error goes from {pc2(cd.medianWas)} to {pc2(cd.medianNow)}, {cd.within10Was} against {cd.within10Now} are within 10%, and v10 is
              the closer one for {cd.closer}; the {cd.unsold} that could not be sold get {usd(cd.toUnsoldWas)} and {usd(cd.toUnsoldNow)}. The eighth sample was opened once before v10 was
              fixed, and not used to choose anything: {c8.rows.length} change, and the {c8.sold} that sold go from {pc2(c8.medianWas)} to {pc2(c8.medianNow)} (closer for {c8.closer}); the
              whole sample from {med2(z9.model)} to {med2(z10.model)}.
            </li>
            <li>
              <b className="font-medium text-ink">Looked at and not changed.</b> The same exactness for other pools did not hold up. Reading PumpSwap pools as x·y=k straight from the
              balances CoinGecko reports was a median {CURVE_STUDY.pumpswapExact} off where v9 is {CURVE_STUDY.pumpswapV9}: the reported SOL balance is not the pool&apos;s depth. For Raydium
              pools it moved the median from {CURVE_STUDY.raydiumV9} to {CURVE_STUDY.raydiumExact}, too little for a rule. Bringing a pool&apos;s figures up to date with the market price of
              any other token, not only SOL, USDC and USDT, helped slightly on two samples and made three positions ten times wrong; on the eighth sample it was farther for more positions than
              it was closer for. Curves of other launchpads are too few in the samples and have other constants. pump.fun curves against a coin other than SOL are still read as ordinary
              pools, and remain a weak group.
            </li>
            <li>
              <b className="font-medium text-ink">What the collector records differently.</b> A token is quiet when none of its pools traded in 24 hours, and its largest pool is the one
              that is dated. From this round those are the pools left after the spent curves are set aside, as in the app; where the models before v10 would have dated a different pool, that
              pool&apos;s trading days are recorded too, so that they are replayed on what they would have looked up.
            </li>
          </ul>
          <details className="border-t border-rule">
            <summary className="cursor-pointer select-none px-5 py-4 text-sm font-medium text-ink transition hover:bg-sheet-2/40">
              Earlier model rounds (v1 → v9) — eight prior studies and validation results
            </summary>
            <div className="pb-2">
          <h3 className="px-5 pt-2 font-display text-xl text-ink">What the eighth study changed (v8 to v9)</h3>
          <p className="px-5 pt-4 text-sm leading-relaxed text-ink-2">
            <b className="font-medium text-ink">The rule for v9, set before the eighth sample was collected.</b> v9 is v8 with one change: a token whose largest pool last traded more than{" "}
            {QUIET_DAYS_MAX} days before is no longer counted as $0 outright (below). So v9 would replace v8 only if, on the positions of that sample that were quiet for that long, the sum of
            |estimate − what selling paid| is lower than v8&apos;s, the median error of those that sold and that v9 values is at most 10%, and what it gives to those nothing could be sold of
            is less than half of what it recovers; and no other estimate may change. {passSum && passMedian && passUnsold && changedElsewhere === 0 ? "It passed on all counts. " : "It did not pass. "}
            That sample ({z9.quoted} quoted positions, {med2(z9.model)} for v9 against {med2(z8.model)} for v8 and {med2(z3.model)} for v3) has {g9.rows.length} such positions; {g9.sold} sold, for {money(g9.soldUsd)} in all. v8 counts every one as $0, so it is off by {money(g8.sumAbs)} in all; v9 values{" "}
            {g9.valued} of them and is off by {money(g9.sumAbs)}. The {g9.valuedSold} it values that sold are a median {g9.medianError === null ? "—" : pct(g9.medianError)} from the estimate (
            {g9.within10} within 10%). The {g9.unsold} that could not be sold {g9.unsold === 1 ? "gets" : "get"} {usd(g9.toUnsold)}, against {money(g9.recovered)} recovered.{" "}
            {heaviest && rest9 && rest8 && heaviest[1].usd > g9.soldUsd / 2 && (
              <>
                The dollar figures rest mostly on one address: {heaviest[1].n} of the {g9.rows.length} positions belong to <span className="font-mono text-xs">{shortAddress(heaviest[0])}</span>{" "}
                and sold for {money(heaviest[1].usd)} of the {money(g9.soldUsd)}. Without it {rest9.rows.length} positions in {soldByWallet.size - 1} wallets remain
                {rest9.rows.length < 20 ? ", fewer than the 20 the rule asked for" : ""}: v8 is off by {money(rest8.sumAbs)} on them and v9 by {money(rest9.sumAbs)}, the {rest9.valuedSold} it
                values that sold are a median {rest9.medianError === null ? "—" : pct(rest9.medianError)} away ({rest9.within10} within 10%), and {usd(rest9.toUnsold)} goes to what could
                not be sold against {money(rest9.recovered)} recovered.{" "}
              </>
            )}
            {changedElsewhere === 0 ? "No other estimate changed" : `${changedElsewhere} other estimates changed`}, so for every other position that sample is a fifth measurement of v5&apos;s
            formulas on wallets they had not seen. The holders were recorded with the other inputs, before each quote ({holdersRecorded} tokens whose pools had no trades in 24 hours).
          </p>
          {g9.rows.length > 0 && (
            <div className="overflow-x-auto px-5 pt-3">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
                    <th className="py-2 pr-3 font-medium">Quiet for more than {QUIET_DAYS_MAX} days</th>
                    <th className="px-3 py-2 font-medium">Largest pool</th>
                    <th className="px-3 py-2 text-right font-medium">Days since it traded</th>
                    <th className="px-3 py-2 text-right font-medium">Paper</th>
                    <th className="px-3 py-2 text-right font-medium">Model v8</th>
                    <th className="px-3 py-2 text-right font-medium">Model v9</th>
                    <th className="py-2 pl-3 text-right font-medium">Best single order</th>
                  </tr>
                </thead>
                <tbody>
                  {[...g9.rows]
                    .sort((x, y) => y.outcome - x.outcome)
                    .map(({ o, days, outcome }) => (
                      <tr key={`${o.wallet}:${o.mint}`} className="border-b border-rule">
                        <td className="py-2.5 pr-3 font-mono text-xs">
                          <a href={`https://solscan.io/token/${o.mint}`} target="_blank" rel="noopener noreferrer" className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-ink">
                            {shortAddress(o.mint)}
                          </a>
                        </td>
                        <td className="px-3 py-2.5 text-xs text-ink-2">
                          {o.mainPoolDex ?? "—"}
                          {o.concentrated ? " (concentrated)" : ""}
                        </td>
                        <td className="tabular px-3 py-2.5 text-right text-ink-2">{Math.round(days)}</td>
                        <td className="tabular px-3 py-2.5 text-right text-ink-2">{usd(o.paperValue)}</td>
                        <td className="tabular px-3 py-2.5 text-right text-ink-2">{usd(0)}</td>
                        <td className="tabular px-3 py-2.5 text-right font-medium text-ink">{usd(o.estimate)}</td>
                        <td className="tabular py-2.5 pl-3 text-right text-ink-2">{outcome > 0 ? usd(outcome) : "Nothing sold"}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Model v8 passed its validation, as a tie.</b> The rule was: a median error no worse than v7&apos;s against the full-balance quote and
              against the best single order, and no more value to the positions nothing could be sold of. On {y8.quoted} quoted positions both scored {med2(y8.model)} and{" "}
              {med2(y8.best.model)} ({med2(y7.model)} and {med2(y7.best.model)} for v7), and both gave {money(y8.best.unsellable.modelUsd)} to the {y8.best.unsellable.n} unsellable
              positions: no quiet position of that sample was estimated above the old limit, so v8&apos;s change rests on the two earlier positions it was made for. v3 scored{" "}
              {med2(y3.model)} and {med2(y3.best.model)} there.
            </li>
            <li>
              <b className="font-medium text-ink">What every version had left at $0.</b> Since v5 a token whose largest pool last traded more than {QUIET_DAYS_MAX} days before counted
              as $0, because most such reserves had turned out stale. In the samples opened before v9 that was {dl.rows.length} positions with an outcome; {dl.sold} of them sold, for{" "}
              {money(dl.soldUsd)} in all. Pool data alone could not tell those from the rest (sixth study, below).
            </li>
            <li>
              <b className="font-medium text-ink">The token&apos;s largest holders say which pools still hold their balance.</b> A pool nobody trades with holds exactly what it held, so
              some account must hold the token balance the pool reports. CoinGecko&apos;s <code>top_holders</code> endpoint lists the 40 largest holders by owner: a PumpSwap pool appears
              under its own address, a Raydium or Meteora pool under the DEX&apos;s authority. v9 counts a long-quiet token&apos;s constant-product pools against SOL, USDC or USDT when a
              holder holds the pool&apos;s reported balance (within {pct(HELD_BALANCE_TOLERANCE, 2)}), or when the pool&apos;s own address holds at least that much, up to{" "}
              {usd(QUIET_UNTESTED_MAX_USD)} in all. On the {dl.rows.length} earlier positions, with the holders looked up afterwards, it values {dl.valued}: {dl.valuedSold} of them sold, at a
              median of {dl.medianError === null ? "—" : pct(dl.medianError)} from the estimate, and the {dl.valuedUnsold} that could not be sold get {usd(dl.toUnsold)} in all.
            </li>
            <li>
              <b className="font-medium text-ink">One balance, one pool.</b> Three tokens of one wallet in the third validation sample each had a PumpSwap pool reporting $94,000 to
              $216,000 of SOL, and a Meteora pool reporting the same token balance and no SOL. The tokens had 9 to 17 holders in all, and one of them held that balance: Meteora&apos;s
              authority. No account of the PumpSwap pool held anything, and Jupiter had no route for any part of the three positions. So a holder confirms one pool, and when several
              pools report the same balance the one with the least on its other side takes it.
            </li>
            <li>
              <b className="font-medium text-ink">Picked from 24 variants, which is why it needed new data.</b> Three tolerances, pools against any priced token or only against SOL,
              USDC and USDT, with or without the {usd(QUIET_UNTESTED_MAX_USD)} limit, with or without concentrated-liquidity pools. Concentrated pools stay out: one whose own address held
              exactly the reported balance, next to $8,739 of USDC, sold for $1,342, because where its liquidity sits cannot be read from balances and a long-quiet pool has no trades to
              measure it from. The match has to be exact: at 0.1% a pool reporting 200,184,251 tokens was &quot;confirmed&quot; by a holder of exactly 200,000,000, and nothing of that
              position could be sold. A rule chosen this way looks better on the data it was chosen on than it is; the sample above is the test.
            </li>
            <li>
              <b className="font-medium text-ink">Looked at and not changed.</b> The same check for tokens quiet for less than {QUIET_DAYS_MAX} days would take $19,742 down to $58
              for the 24 earlier positions that could not be sold, and leave $51,045 of what the 313 others sold for uncounted, against $3,980: within a month concentrated pools and
              pools against other tokens still pay. For positions several times larger than their pools, counting only the largest one, two or three pools, or only pools against SOL,
              USDC and USDT, was no closer than the sum (median error 15% against 14% to 21%). And two positions whose only active pool was on a DEX Jupiter did not route are too few
              for a rule. Reports send all of these to Jupiter.
            </li>
            <li>
              <b className="font-medium text-ink">A correction.</b> The &quot;wallet&quot; in which the fifth and sixth studies found pools of worthless tokens is Meteora&apos;s pool
              authority, the owner of every DAMM v2 pool&apos;s token accounts. It was sampled as a top holder; so, in other rounds, were Raydium&apos;s authorities and the incinerator.
              What those studies say about the pools stands. The holders of a token are not all wallets.
            </li>
          </ul>
          <h3 className="px-5 pt-4 font-display text-xl text-ink">What the seventh study changed (v7 to v8)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Model v7 passed its validation, as a tie.</b> The rule was the same as for v8, against v6. On {x7.quoted} quoted positions both scored{" "}
              {med2(x7.model)} on the full-balance quote and {med2(x7.best.model)} on the best single order ({med2(x6.model)} and {med2(x6.best.model)} for v6), and both gave{" "}
              {money(x7.best.unsellable.modelUsd)} to the {x7.best.unsellable.n} positions nothing could be sold of. {sixthUnpriced} of the {sixthLooked} positions had a pool against a
              token without a market price and the new rule changed none of their estimates: it leaves ordinary positions alone. v3 scored {med2(x3.model)} and {med2(x3.best.model)} there.
            </li>
            {cut.length > 0 && (
              <li>
                <b className="font-medium text-ink">The same sample caught the limit on quiet tokens cutting a real position.</b> v6 and v7 believed a token whose pools had not
                traded in 24 hours up to {usd(QUIET_UNTESTED_MAX_USD)} in all. In five samples no quiet position had been estimated above that and then sold for more than $5,667.{" "}
                {cut.map(({ o, v5 }) => (
                  <span key={o.mint}>
                    Here one did: a position quiet for a day and a half, in a Raydium pool holding $112,000 of SOL, sold for {usd(o.quoteUsd)}; v6 and v7 estimated {usd(o.estimate)}, v5,
                    which had no limit, {usd(v5)}.{" "}
                  </span>
                ))}
              </li>
            )}
            <li>
              <b className="font-medium text-ink">
                A quiet token is believed up to {usd(QUIET_UNTESTED_MAX_USD)}, or up to what its pools hold of priced tokens when that is more.
              </b>{" "}
              With the market prices v7 looks up, the model can tell what the limit was made for from what it hit by accident. Across the eight earlier samples (2,470 positions) the limit
              bound on five positions: the three it was made for, whose pools held nothing but tokens without a market price, and two whose pools held SOL, which sold for $5,667 and
              $41,372. v8 leaves the first three at $4,985 and values the other two at $7,615 and $38,340; nothing else changes, and nothing more goes to positions that could not be
              sold. The seven real quiet positions that v5 estimated above $1,000 in those samples all sold, six of them within 8% of the estimate. When the market prices cannot be
              looked up, the whole estimate is limited as before.
            </li>
            <li>
              <b className="font-medium text-ink">Seen there and not fixed:</b> a $2.6 million position spread over twenty pools was estimated at $379,169; the full balance and half
              of it had no route, and the best of the smaller orders paid $75,831. A $688,000 position whose only active pool is on a DEX Jupiter did not route had no route at any size
              and was estimated at $36,274. And {x7.quotedAtZero} positions whose pools last traded more than {QUIET_DAYS_MAX} days earlier were counted as $0 and sold for{" "}
              {money(x7.quotedAtZeroUsd)} in all. Reports send positions like these to Jupiter; the estimate alone is not a guide to them. The eighth study took up the last of the three.
            </li>
          </ul>
          <h3 className="px-5 pt-4 font-display text-xl text-ink">What the sixth study changed (v6 to v7)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Model v6 passed its validation.</b> The rule was the same, against v5. On {w6.quoted} quoted positions its median error was{" "}
              {med2(w6.model)} on the full-balance quote and {med2(w6.best.model)} on the best single order, the same as v5 ({med2(w5.model)} and {med2(w5.best.model)}): no quiet position of
              that sample was estimated above the new limit. v3, the last version before trades and market prices were used, scored {med2(w3.model)} and {med2(w3.best.model)} there. The{" "}
              {w6.best.unsellable.n} positions nothing could be sold of were given {money(w6.best.unsellable.modelUsd)} in all.
            </li>
            <li>
              <b className="font-medium text-ink">The hole was found outside the sample.</b> A wallet checked on {utc(fakePair.balancesFetchedAt).slice(0, 11)} held two tokens named like
              USDT, worth {fake.map((f) => money(f.paper)).join(" and ")} on paper.
              {fakePool && (
                <>
                  {" "}
                  Their largest pool pairs them with each other and reported {money(Number(fakePool.reserveUsd))} in reserves and {money(Number(fakePool.volume24hUsd))} traded in 24 hours, so
                  the limit for quiet tokens did not apply.
                </>
              )}{" "}
              Their pools against SOL, USDC and USDT held a few dollars. Model v6 valued the two positions at {fake.map((f) => money(f.v6)).join(" and ")}. A pool&apos;s dollar figures come
              from its own last trades: when both sides are worthless, a few trades between them can make the pool report any amount, and trade any volume.
            </li>
            <li>
              <b className="font-medium text-ink">Pools against a token nobody prices are believed only so far.</b> CoinGecko&apos;s <code>simple/token_price</code> endpoint returns a
              price only for tokens it tracks as a market. v7 asks it about the other token of each pool: what the pools hold in tokens without such a price counts up to{" "}
              {UNLISTED_SIDE_MAX_RATIO}× what they hold in SOL, USDC, USDT and tokens that have one, and at least up to {usd(UNLISTED_SIDE_MAX_USD)}. The two positions above come out at{" "}
              {fake.map((f) => usd(f.v7)).join(" and ")}, and are flagged &quot;Unpriced pair&quot;. When the lookup fails the rule is skipped.
            </li>
            <li>
              <b className="font-medium text-ink">Two stricter rules were tried first and dropped.</b> The other tokens of every pool in the seven earlier samples that recorded pools
              (2,168 positions) were looked up afterwards. A flat {usd(UNLISTED_SIDE_MAX_USD)} limit on everything held in unpriced tokens changed 30 estimates there: 10 moved towards what
              the sale paid and 18 away from it (2 had no outcome to compare), because real tokens are often paired with a token that has no market listing and do sell through those pools.
              Counting an unpriced token only as far as its own pools hold SOL, USDC or USDT changed 25, 10 towards and 13 away, and needs more calls. The rule kept changes none of the
              2,168: a pool against an unpriced token is cut only when it dwarfs everything else the token trades against.
            </li>
            <li>
              <b className="font-medium text-ink">In the app, not in the model.</b> Until then a report sent only its {QUOTE_TOKENS} largest positions by paper value to Jupiter. In the wallet above
              those ten were all worthless, and the two positions that made up most of the total were never quoted; now up to {WEIGHTY_QUOTE_TOKENS} more are quoted when their estimate is at
              least {pct(WEIGHTY_SHARE, 0)} of the wallet&apos;s exit value. For a position with no route, 3% of the balance is now quoted first: across the three samples with parts quoted, 56 of
              the 81 positions with no route had none at 3% either, and none of those 56 sold at any larger size, so one extra quote is enough to count them as $0, for every such position
              instead of the three largest. And the error shown next to each live quote is computed from the estimate on screen.
            </li>
            <li>
              <b className="font-medium text-ink">Looked at and not changed then:</b> tokens whose pools last traded more than {QUIET_DAYS_MAX} days ago still counted as $0 (until v9, above). Of the 123 such
              positions with an outcome in the validation samples of rounds two to five, 74 could be sold, for $5,501 in all. Valuing them from their pools, like a token quiet for a
              shorter time, would have given those 74 positions $24,851, and $61,569 to the 49 that sold nothing: five positions in pools reporting $52,000 to $120,000 of SOL paid a cent
              or less. Reports send these tokens to Jupiter instead.
            </li>
          </ul>
          <h3 className="px-5 pt-4 font-display text-xl text-ink">What the fifth study changed (v5 to v6)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Model v5 passed its validation, and the same sample showed a hole in it.</b> The rule was: v5 replaces v3, the last version that had passed,
              only if its median error is no worse on both benchmarks. On {u5.quoted} quoted positions it was {med2(u5.model)} against {med2(u3.model)} for v3 on the full-balance quote, and{" "}
              {med2(u5.best.model)} against {med2(u3.best.model)} on the best single order. But of the {u5.best.unsellable.n} positions nothing could be sold of, v5 gave{" "}
              {money(u5.best.unsellable.modelUsd)} to a handful, almost all of it to three positions in pools of worthless tokens paired with each other. Those pools reported billions in
              reserves, had not traded in 24 hours, and had last traded a few cents 12 to 18 days earlier, so the {QUIET_DAYS_MAX}-day rule let them in.
            </li>
            <li>
              <b className="font-medium text-ink">Untested balances are believed up to {usd(QUIET_UNTESTED_MAX_USD)}</b> (relaxed in v8, see above). When none of a token&apos;s pools traded in 24 hours, nothing has
              tested what the pools report, so v6 limits what such a token can pay to {usd(QUIET_UNTESTED_MAX_USD)} before the fee. Across the four samples it was designed on, the largest quiet position that sold
              paid $5,667. On the fourth sample the limit changes the three positions above and nothing else: {money(u6.best.unsellable.modelUsd)} instead of{" "}
              {money(u5.best.unsellable.modelUsd)} given to unsellable positions, the same median error.
            </li>
            <li>
              <b className="font-medium text-ink">Volume does not lift the limit.</b> A limit of &quot;what the pool traded in the last month&quot; was tried first. Two more pools in the same
              wallet showed $3 million and $8 million of volume within the month and had no route at any size either: volume can be manufactured, a live quote cannot.
            </li>
            <li>
              <b className="font-medium text-ink">In the app, not in the model:</b> when Jupiter has no route for the full balance nor for 50%, 25%, 10% or 3% of it, the report now counts
              the position as $0 instead of keeping the estimate, and positions without a route get their parts quoted before positions with a poor quote. SOL, USDC and USDT held in a
              wallet are valued at CoinGecko&apos;s market price, because the wallet endpoint&apos;s price for SOL lagged it by 2 to 3% all day. Every analysed token now gets at least the
              24-hour volume check ({DEEP_TOKENS + LIGHT_TOKENS} per wallet); no position in any sample ranks that low, so the study does not measure this.
            </li>
          </ul>
          <h3 className="px-5 pt-4 font-display text-xl text-ink">What the fourth study changed (v4 to v5)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Model v4 did not pass its own validation.</b> The rule then was the same against v3, on the full-balance quote. On {t4.quoted} quoted
              positions v4&apos;s median error was {med2(t4.model)} against {med2(t3.model)} for v3: a tie in practice, not a pass, although {pct(t4.model.within10, 0)} of its estimates were
              within 10% of the quote against {pct(t3.model.within10, 0)} for v3. Its estimates were too low as a group (median signed error {signed(t4.model.medianSigned)}). The sample showed why.
            </li>
            <li>
              <b className="font-medium text-ink">The price behind the correction was stale.</b> v4 took the current price of each pool&apos;s other token from CoinGecko&apos;s onchain
              token endpoint.
              {solOnchain.length > 0 && solMarket.length > 0 && (
                <>
                  {" "}
                  For the whole half hour of that sample the endpoint returned {usd(Math.min(...solOnchain))} for SOL while CoinGecko&apos;s own market price was {usd(Math.min(...solMarket))} to{" "}
                  {usd(Math.max(...solMarket))}, so every estimate through a SOL pool came out low, by up to {pct(1 - Math.min(...solOnchain) / Math.max(...solMarket), 0)}.
                </>
              )}{" "}
              v5 reads the market price of SOL, USDC and USDT from CoinGecko&apos;s <code>simple/token_price</code> endpoint instead, and corrects only pools that have one of those three on
              the other side.
            </li>
            <li>
              <b className="font-medium text-ink">A quiet token counts for {QUIET_DAYS_MAX} days, not 14.</b> Across the three samples of rounds two and three, 22 of the 26 quiet positions
              whose largest pool had last traded 14 to 30 days earlier could still be sold, at about the estimate; past 30 days most could not.
              {dead5 && dead3 && dead5.n > 0 && (
                <>
                  {" "}
                  On v5&apos;s own validation sample the {dead5.n} quoted positions whose pools did not trade in 24 hours had a median error of {med(dead5.model)} with v5 and{" "}
                  {med(dead3.model)} with v3; v5 counted {u5.quotedAtZero} of them as $0 ({money(u5.quotedAtZeroUsd)} at the quote), v3 {u3.quotedAtZero} ({money(u3.quotedAtZeroUsd)}).
                </>
              )}
            </li>
          </ul>
          <h3 className="px-5 pt-4 font-display text-xl text-ink">What the third study changed (v3 to v4)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Concentrated-liquidity pools are measured from their own trades.</b> Their reserves do not show how much liquidity sits near the price, so
              v3 still used a fixed rule ({CL_NEAR_PRICE}× half the reserve). CoinGecko returns each pool&apos;s recent swaps; between two consecutive swaps the execution price moves by an amount
              that depends on the depth around the price and on the fee. v4 fits both over the last swaps of a token&apos;s main pools, for the {TRADE_TOKENS} largest tokens in a wallet, and uses
              the fitted depth when at least {FIT_MIN_PAIRS} swap pairs support it. On constant-product pools, where the answer is known, the fit matched the pool&apos;s balances within 3%.
              {cl4 && cl3 && cl4.n > 0 && (
                <>
                  {" "}
                  On this sample the {cl4.n} positions whose main pool is concentrated have a median error of {med(cl4.model)} with the current model and {med(cl3.model)} with v3.
                </>
              )}
            </li>
            <li>
              <b className="font-medium text-ink">The swap fee is measured, not assumed.</b> v3 took {pct(DEFAULT_FEE)} off every sale. The same fit returns what the pool actually charges:
              buys and sells execute apart by twice the fee. Where CoinGecko reports a pool fee the fitted one matched it; across the pools of the development samples it ran from 0.01% to 3.6%,
              and about 1% on the most common long-tail pools.
            </li>
            <li>
              <b className="font-medium text-ink">Pool figures are brought up to date.</b> A pool&apos;s dollar figures use a price of its other token (mostly SOL) that can be minutes
              or days old, and so does the wallet&apos;s price of a token that has not traded. v4 multiplies them by the current price of that token ÷ the price the pool used. The idea
              held; the source of the current price did not (see above).
            </li>
            <li>
              <b className="font-medium text-ink">What each input is worth here.</b> Replayed without the trades, the current model&apos;s median error on this sample is {med(noTrades.model)} (
              {pct(noTrades.model.within10, 0)} within 10%); without the price correction it is {med(noPrices.model)} ({pct(noPrices.model.within10, 0)}). With both it is {med(s.model)} (
              {pct(s.model.within10, 0)}).
            </li>
            <li>
              <b className="font-medium text-ink">Not changed then:</b> the depth of constant-product pools (their balances predicted quotes slightly better than a fit from trades), the
              14-day rule for tokens whose pools went quiet, and the tokens outside a wallet&apos;s {DEEP_TOKENS} largest.
            </li>
          </ul>
          <h3 className="px-5 pt-4 font-display text-xl text-ink">What the second study changed (v2 to v3)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Depth is read from what each pool actually holds.</b> CoinGecko returns the balance on each side of a pool. v2 took half of the pool&apos;s reported
              reserve; v3 takes what the pool holds of the token, at the pool&apos;s own price. For a constant-product pool that is exactly its depth, and for a bonding curve it is close to the
              curve&apos;s virtual depth. A pool that holds less than half as much on the other side pays out at most that other side.
            </li>
            <li>
              <b className="font-medium text-ink">The position is valued at the price of the pool that traded the most.</b> The wallet&apos;s <code>price_usd</code> lags the pools by a little.
              Selling happens in the pools, so v3 starts from the price in the busiest one (a thin or one-sided pool can sit far from the market). Quiet tokens keep the wallet&apos;s price: a
              pool that has not traded shows the price of its last trade. The two changes only pay off together: on the development sample either one alone barely moved the median error.
            </li>
            <li>
              <b className="font-medium text-ink">A quiet day no longer means $0 by itself.</b> v2 counted a token as $0 whenever none of its pools traded in 24 hours, which was wrong for most
              of the positions Jupiter could still sell. v3 looks up when the largest pool last traded: within 14 days the pools still count and the token is flagged, beyond that it is $0
              as before. On this sample that leaves {s3.quotedAtZero} quoted positions at $0 (Jupiter quoted {money(s3.quotedAtZeroUsd)} for them) where v2 left {s2.quotedAtZero} (
              {money(s2.quotedAtZeroUsd)}).
            </li>
            <li>
              <b className="font-medium text-ink">Tokens outside a wallet&apos;s {DEEP_TOKENS} largest</b> get no pool data, to keep a report fast. For the next {LIGHT_TOKENS} one call now
              returns a fresh price and the token&apos;s 24h volume: no volume means $0, as above. Replaying every position here as if it had no pool data gives a median error of {med(light3.model)}{" "}
              with that call and {med(light2.model)} without it ({pct(light3.model.within10, 0)} and {pct(light2.model.within10, 0)} within 10%).
            </li>
            <li>
              <b className="font-medium text-ink">Not changed then:</b> concentrated-liquidity pools. Reading their balances did not predict quotes better than the v2 rule, so v3 kept it:{" "}
              {CL_NEAR_PRICE}× half the reported reserve as depth, at most {pct(CL_USABLE, 0)} of that half per sale. v4 still falls back to it when a pool has too few trades to measure.
            </li>
          </ul>
          <h3 className="px-5 pt-2 font-display text-xl text-ink">What the first study changed (v1 to v2)</h3>
          <ul className="max-w-4xl list-disc space-y-2 px-5 py-3 pl-10 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Pools with no trades in 24 hours stopped counting.</b> Their reported reserves were often stale: a pool with no trades reported $1.5 billion and the
              position sold for a fraction of a cent.
            </li>
            <li>
              <b className="font-medium text-ink">The wallet-level reserve is read as one side of the pools</b>, which is what CoinGecko&apos;s <code>total_reserve_in_usd</code> turned out to be.
              v1 halved a figure that was already one-sided.
            </li>
            <li>
              <b className="font-medium text-ink">Pool data for the {DEEP_TOKENS} largest tokens in a wallet</b>, up from {MODEL_V1.deepTokens}, and a separate rule for concentrated-liquidity
              pools.
            </li>
          </ul>
            </div>
          </details>
          <div className="border-t border-rule px-5 py-3 text-xs leading-relaxed text-ink-3">
            In-sample, for comparison only: on the seven samples v9 and v10 were designed on ({d10.quoted} quoted positions) the median error is {med2(d3.model)} for v3, {med2(d9.model)} for v9
            and {med2(d10.model)} for v10, paper value {med(d10.paper)}. Two of those samples were collected before trades were recorded, so their trades were fetched afterwards and some are later
            than the quote they are compared with; three were given market prices afterwards, from CoinGecko&apos;s price history; for five of them, whether a pool&apos;s other token
            has a market price was looked up afterwards; and for all seven the holders of quiet tokens were looked up afterwards, on 5 Dec 2026. The validation sample above has none of
            these overlaps. What each earlier version scored on its own validation sample: v2 {med(e2.model)} ({e2.quoted} quoted positions), v3 {med(e3.model)} ({e3.quoted}), v4{" "}
            {med2(t4.model)} against {med2(t3.model)} for v3 ({t4.quoted}), v5 {med2(u5.model)} against {med2(u3.model)} for v3 ({u5.quoted}), v6 {med2(w6.model)} against {med2(w3.model)}{" "}
            for v3 ({w6.quoted}), v7 {med2(x7.model)} against {med2(x3.model)} for v3 ({x7.quoted}), v8 {med2(y8.model)} against {med2(y3.model)} for v3 ({y8.quoted}), v9 {med2(z9.model)} against {med2(z3.model)} for v3 ({z9.quoted}). Each validation
            sample was then used to design the next version.
          </div>
        </Card>
        </section>

        <section id="method" className="mt-6 scroll-mt-6">
        <Card className="p-5">
          <h2 className="font-display text-2xl leading-tight">Method and limits</h2>
          <ul className="mt-3 max-w-4xl list-disc space-y-2 pl-5 text-sm leading-relaxed text-ink-2">
            <li>
              <b className="font-medium text-ink">Sample.</b> {validation.sampling.description} {validation.sampling.walletsScanned} wallets were scanned; {validation.sampling.walletsBelowMinimum} held under $
              {String(validation.sampling.rules.minWalletPaperUsd)} and were skipped. Holders of trending tokens are not a random sample of Solana wallets.
            </li>
            <li>
              <b className="font-medium text-ink">Kept apart from development.</b> Each round used every earlier sample to change the model, including the validation sample of the round before.
              {excluded && (
                <>
                  {" "}
                  This validation sample was collected after model v10 was fixed and skips the {excluded.wallets} wallets and {excluded.tokens} tokens that appear in any earlier sample, so no wallet
                  and no token here was seen while the model was being changed.
                </>
              )}{" "}
              To find enough wallets no earlier sample had used, this round, the seventh and the eighth took each token&apos;s top holders down to rank {Number(validation.sampling.rules.holdersPerToken) + 1}; the
              first three rounds stopped at rank 5, the fourth at rank 9, the fifth and sixth at rank 10. A first collection for the seventh round found only {a8.positions} positions in{" "}
              {a8.wallets} new wallets: the holders endpoint returns ten holders unless asked for more, and the collector had not asked. The collector was corrected and the model left as
              it was frozen; on those {a8.positions} positions the estimate&apos;s median error is {med(a8.model)} (paper value {med(a8.paper)}){firstSame ? ", and v7 and v8 give the same estimate for each" : ""}.
              The model was not changed after the results above came in. The rule set beforehand is stated under the version table.
            </li>
            <li>
              <b className="font-medium text-ink">Estimate.</b> The dataset stores the raw inputs ({validation.sources.inputs}), not an estimate. Each model version is replayed over them with the same
              code as every wallet report: constant-product formula, with the fee measured from the pool&apos;s trades or {pct(DEFAULT_FEE)} when there are none (a pump.fun curve: its own
              virtual reserves and its own {pct(PUMP_CURVE_FEE, 2)}). The trades were fetched before
              the quote was requested, and only the fit (depth, fee, number of swap pairs) is stored per pool.
            </li>
            <li>
              <b className="font-medium text-ink">Quote.</b> {validation.sources.quote}. It includes Jupiter&apos;s own fee, which the model does not, and it is the price for selling everything in one
              order at that moment. Parts of the balance were quoted only as described above.
            </li>
            <li>
              <b className="font-medium text-ink">Negative errors.</b> A quote above paper value means CoinGecko&apos;s price was below the executable price, usually on pools a few hours old. Neither number can
              be right there; reports flag these as &quot;Quote above paper&quot;.
            </li>
            <li>
              <b className="font-medium text-ink">Reproduce it.</b> <code className="rounded bg-sheet-2 px-1 py-0.5 text-xs text-ink-2">npm run accuracy</code> collects a new sample from live data;
              the numbers move with the market. Every observation is public:{" "}
              <a href="/accuracy/data.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample
              </a>
              ,{" "}
              <a href="/accuracy/validation-8.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the eighth round
              </a>
              ,{" "}
              <a href="/accuracy/validation-7a.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                first collection of the seventh round
              </a>
              ,{" "}
              <a href="/accuracy/validation-7.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the seventh round
              </a>
              ,{" "}
              <a href="/accuracy/validation-6.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the sixth round
              </a>
              ,{" "}
              <a href="/accuracy/validation-5.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the fifth round
              </a>
              ,{" "}
              <a href="/accuracy/validation-4.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the fourth round
              </a>
              ,{" "}
              <a href="/accuracy/validation-3.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the third round
              </a>
              ,{" "}
              <a href="/accuracy/validation-2.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the second round
              </a>
              ,{" "}
              <a href="/accuracy/dev2.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                development sample for v3
              </a>
              ,{" "}
              <a href="/accuracy/validation-1.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                validation sample of the first round
              </a>
              ,{" "}
              <a href="/accuracy/dev.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                development sample for v2
              </a>
              ,{" "}
              <a href="/accuracy/first-run.json" className="text-ink underline decoration-rule-2 underline-offset-2 hover:text-ink">
                first study
              </a>{" "}
              (JSON).
            </li>
          </ul>
        </Card>
        </section>

        <Card className="mt-6 p-5 sm:p-6">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-md">
              <p className="label text-ink-3">Test it on a live wallet</p>
              <h2 className="font-display mt-1 text-2xl leading-tight text-ink">Check a wallet&apos;s exit value</h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-3">
                Read-only. Every report checks its own estimates against live Jupiter quotes.{" "}
                <Link href="/" className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-ink">
                  Back to home
                </Link>
              </p>
            </div>
            <div className="w-full max-w-xl">
              <WalletInput compact />
            </div>
          </div>
        </Card>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-5 text-xs text-ink-3">
          <Attribution />
          <span>
            Live quotes by{" "}
            <a href="https://jup.ag" target="_blank" rel="noopener noreferrer" className="font-medium text-ink-2 hover:text-ink">
              Jupiter
            </a>
            . Not financial advice.
          </span>
        </footer>
      </main>
    </div>
  );
}
