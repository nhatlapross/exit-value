/**
 * Depth and fee of a pool, measured from its own recent trades (pure, no network).
 *
 * In a constant-product pool with quote reserve Y, a swap of q quote tokens executes at
 *   e = p · (1 + s·q / Y) · (1 + s·fee)        (s = +1 for a buy, −1 for a sell)
 * and moves the pool's price p by the factor (1 + s·q / Y)². Between two consecutive swaps of the
 * same pool the execution price therefore changes by
 *   ln e_i − ln e_{i−1} = ln(1 + s_{i−1}·q_{i−1}/Y) + ln(1 + s_i·q_i/Y) + (s_i − s_{i−1})·fee
 * which, for swaps small against the pool, is linear in 1/Y and in the fee. A least-squares fit
 * over the pool's last trades gives both. A concentrated-liquidity pool behaves like a
 * constant-product pool around its current price, so the same fit returns its local depth, which
 * its reported reserves do not show.
 *
 * Checked against known answers in the third accuracy study: on constant-product pools the fitted
 * depth matched the pool's balances (median ratio 1.00 to 1.03), and where CoinGecko reports
 * pool_fee_percentage the fitted fee matched it.
 */

/** One swap in a pool, as CoinGecko's pool trades endpoint returns it. */
export interface PoolTrade {
  block: number;
  /** The index inside the trade id, to order swaps that share a block. */
  index: number;
  /** Unix seconds. */
  timestamp: number;
  fromToken: string;
  toToken: string;
  fromAmount: string | number;
  toAmount: string | number;
  volumeUsd: string | number | null;
  anomalous?: boolean;
}

export interface TradeFit {
  /** One-sided depth around the current price, in USD. */
  depthUsd: number;
  /** One-way swap fee as a fraction (0.0025 = 0.25%), as fitted; can be slightly negative from noise. */
  fee: number;
  /** Consecutive trade pairs the fit kept. */
  pairs: number;
  /** Share of the price changes the fit explains (through the origin). */
  r2: number;
  /** Unix seconds of the first and last trade used. */
  from: number;
  to: number;
}

/** A fit is used only with enough trades behind it and when it explains the price changes. */
export const FIT_MIN_PAIRS = 20;
export const FIT_MIN_R2 = 0.5;
/** A fitted fee outside this range is clipped: no pool the study met charged more. */
export const FIT_MAX_FEE = 0.05;

export function usableFit(f: TradeFit | null | undefined): f is TradeFit {
  return !!f && f.pairs >= FIT_MIN_PAIRS && f.r2 >= FIT_MIN_R2 && Number.isFinite(f.depthUsd) && f.depthUsd > 0;
}

/** The fee a usable fit stands for, clipped to a sane range. */
export function fitFee(f: TradeFit): number {
  return Math.min(FIT_MAX_FEE, Math.max(0, f.fee));
}

function quantile(xs: number[], p: number): number {
  const a = [...xs].sort((x, y) => x - y);
  const k = (a.length - 1) * p;
  const lo = Math.floor(k);
  const hi = Math.ceil(k);
  return a[lo] + (a[hi] - a[lo]) * (k - lo);
}

interface Point {
  y: number;
  x1: number;
  x2: number;
}

function solve(ps: Point[]): { k: number; fee: number } | null {
  let a = 0;
  let b = 0;
  let c = 0;
  let dd = 0;
  let e = 0;
  for (const p of ps) {
    a += p.x1 * p.x1;
    b += p.x1 * p.x2;
    c += p.x2 * p.x2;
    dd += p.x1 * p.y;
    e += p.x2 * p.y;
  }
  const det = a * c - b * b;
  if (Math.abs(det) < 1e-30) return a > 0 ? { k: dd / a, fee: 0 } : null;
  return { k: (dd * c - b * e) / det, fee: (a * e - b * dd) / det };
}

/**
 * Fit depth and fee from the trades of one pool for `mint`. Null when there are too few trades
 * or the fit finds no positive depth. `upTo` (unix seconds) drops later trades.
 */
export function fitTrades(trades: PoolTrade[], mint: string, upTo?: number): TradeFit | null {
  const rows = trades
    .filter((t) => !t.anomalous && (upTo === undefined || t.timestamp <= upTo))
    .map((t) => {
      const buy = t.toToken === mint;
      const q = Number(buy ? t.fromAmount : t.toAmount);
      const b = Number(buy ? t.toAmount : t.fromAmount);
      return { block: t.block, index: t.index, ts: t.timestamp, s: buy ? 1 : -1, q, b, e: q / b, usd: Number(t.volumeUsd) };
    })
    .filter((r) => r.q > 0 && r.b > 0 && Number.isFinite(r.e));
  rows.sort((x, y) => x.block - y.block || x.index - y.index);
  if (rows.length < 8) return null;
  const usdPerQuote = quantile(
    rows.map((r) => r.usd / r.q).filter((x) => Number.isFinite(x) && x > 0),
    0.5,
  );
  if (!(usdPerQuote > 0)) return null;

  let pts: Point[] = rows
    .slice(1)
    .map((r, k) => {
      const p = rows[k];
      return { y: Math.log(r.e / p.e), x1: p.s * p.q + r.s * r.q, x2: r.s - p.s };
    })
    .filter((p) => Number.isFinite(p.y));
  let sol = solve(pts);
  if (!sol) return null;
  // Two rounds of dropping the 10% of pairs the fit explains worst (out-of-order swaps, liquidity changes).
  for (let round = 0; round < 2; round++) {
    const res = pts.map((p) => Math.abs(p.y - sol!.k * p.x1 - sol!.fee * p.x2));
    const cut = quantile(res, 0.9);
    const kept = pts.filter((_, i) => res[i] <= cut);
    const next = solve(kept);
    if (!next) break;
    sol = next;
    pts = kept;
  }
  if (!(sol.k > 0)) return null;
  const ssTot = pts.reduce((t, p) => t + p.y * p.y, 0);
  const ssRes = pts.reduce((t, p) => t + (p.y - sol!.k * p.x1 - sol!.fee * p.x2) ** 2, 0);
  return {
    depthUsd: usdPerQuote / sol.k,
    fee: sol.fee,
    pairs: pts.length,
    r2: 1 - ssRes / (ssTot || 1),
    from: rows[0].ts,
    to: rows[rows.length - 1].ts,
  };
}
