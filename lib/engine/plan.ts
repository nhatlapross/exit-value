/**
 * Exit plan (pure): "sell now" vs "sell gradually" by a share of 24h volume.
 * Splitting a sale does not create liquidity, so the gradual plan is a range:
 *   lower = sell-now value (nobody buys between tranches)
 *   upper = V·D / (D + t)·(1 − f) (pool fully refills between tranches)
 */
import Decimal from "decimal.js";
import { DEFAULT_FEE } from "./exit";

export const MIN_PARTICIPATION = 0.05;
export const MAX_PARTICIPATION = 0.2;
export const DEFAULT_PARTICIPATION = 0.1;

export interface PlanInput {
  /** The position in USD as the model sells it: valued at the pools' price when known, else paper value. */
  paperValue: number;
  /** One-sided depth D in USD. */
  depthUsd: number;
  /** The most one sale can take out before fees; defaults to D (constant-product pools). */
  capUsd?: number | null;
  volume24hUsd: number;
  /** r, share of 24h volume sold per day (0.05–0.20). */
  participation?: number;
  fee?: number;
  /** True when `fee` was measured from the pool's trades rather than assumed. */
  feeMeasured?: boolean;
  /** True when `fee` is a pump.fun curve's own fee. */
  feeFromCurve?: boolean;
}

export interface GradualPlan {
  participation: number;
  trancheUsd: number;
  tranches: number;
  daysToExit: number;
  lowerBound: number;
  upperBound: number;
  /** Share of the balance to sell in the first tranche (0..1). */
  firstTrancheFraction: number;
}

export interface ExitPlan {
  sellNow: { exitValue: number; priceImpact: number };
  gradual: GradualPlan | null;
  assumptions: string[];
}

const money = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2 });

export function clampParticipation(r: number): number {
  if (!Number.isFinite(r)) return DEFAULT_PARTICIPATION;
  return Math.min(MAX_PARTICIPATION, Math.max(MIN_PARTICIPATION, r));
}

/**
 * Share of a position (0..1) that one day's tranche sells: r × 24h volume, capped at the whole
 * position. Null when the position or the volume has no USD value.
 */
export function trancheShare(positionUsd: number, volume24hUsd: number, participation: number = DEFAULT_PARTICIPATION): number | null {
  if (!(positionUsd > 0) || !(volume24hUsd > 0)) return null;
  return Math.min(1, (clampParticipation(participation) * volume24hUsd) / positionUsd);
}

/** Range for selling V in tranches of size t into depth D, each sale taking out at most `cap`. */
export function gradualBounds(V: Decimal.Value, D: Decimal.Value, tranche: Decimal.Value, fee: Decimal.Value = DEFAULT_FEE, cap?: Decimal.Value | null) {
  const v = new Decimal(V);
  const depth = new Decimal(D);
  const limit = cap === undefined || cap === null ? depth : new Decimal(cap);
  const t = Decimal.min(new Decimal(tranche), v);
  const keep = new Decimal(1).sub(fee);
  if (v.lte(0) || depth.lte(0) || t.lte(0)) return { upperBound: 0, lowerBound: 0 };
  const sale = (x: Decimal) => Decimal.min(depth.mul(x).div(depth.add(x)), limit);
  const lower = sale(v).mul(keep);
  const upper = v.div(t).mul(sale(t)).mul(keep);
  return { upperBound: upper.toNumber(), lowerBound: lower.toNumber() };
}

export function buildPlan(input: PlanInput): ExitPlan {
  const fee = input.fee ?? DEFAULT_FEE;
  const r = clampParticipation(input.participation ?? DEFAULT_PARTICIPATION);
  const V = new Decimal(input.paperValue);
  const D = new Decimal(input.depthUsd);
  const cap = input.capUsd === undefined || input.capUsd === null ? D : new Decimal(input.capUsd);
  const now = V.gt(0) && D.gt(0) ? Decimal.min(D.mul(V).div(D.add(V)), cap) : new Decimal(0);
  const sellNow = {
    exitValue: now.mul(1 - fee).toNumber(),
    priceImpact: V.gt(0) && D.gt(0) ? new Decimal(1).sub(now.div(V)).toNumber() : 0,
  };
  const assumptions = [
    `Constant-product model with one-sided depth ${money(D.toNumber())}: what the counted pools hold of the token, or what their recent trades show where liquidity is concentrated.`,
    ...(cap.lt(D) ? [`One sale is assumed to take out at most ${money(cap.toNumber())} (concentrated liquidity, or pools that hold little on the other side).`] : []),
    input.feeMeasured
      ? `Swap fee ${(fee * 100).toFixed(2)}%, measured from the main pool's recent trades.`
      : input.feeFromCurve
        ? `Swap fee ${(fee * 100).toFixed(2)}%, the pump.fun curve's own fee.`
        : `Swap fee assumed at ${(fee * 100).toFixed(1)}%: this token's pool trades were not available to measure it.`,
    "Splitting a sale does not create liquidity: if nobody buys between tranches, the total equals selling at once (lower bound).",
    "The upper bound assumes the pool fully refills between tranches.",
  ];

  const vol = new Decimal(input.volume24hUsd || 0);
  if (V.lte(0) || D.lte(0) || vol.lte(0)) {
    assumptions.push("No 24h volume, so a volume-based plan cannot be built.");
    return { sellNow, gradual: null, assumptions };
  }
  const tranche = vol.mul(r);
  const days = V.div(tranche);
  const tranches = Math.max(1, Math.ceil(days.toNumber()));
  const { upperBound, lowerBound } = gradualBounds(V, D, tranche, fee, cap);
  assumptions.push(`One tranche per day of ${(r * 100).toFixed(0)}% of 24h volume (${money(tranche.toNumber())}).`);
  return {
    sellNow,
    gradual: {
      participation: r,
      trancheUsd: Decimal.min(tranche, V).toNumber(),
      tranches,
      daysToExit: days.toNumber(),
      lowerBound,
      upperBound,
      firstTrancheFraction: Decimal.min(tranche.div(V), 1).toNumber(),
    },
    assumptions,
  };
}
