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
  paperValue: number;
  /** One-sided depth D in USD. */
  depthUsd: number;
  volume24hUsd: number;
  /** r, share of 24h volume sold per day (0.05–0.20). */
  participation?: number;
  fee?: number;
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

/** Range for selling V in tranches of size t into depth D. */
export function gradualBounds(V: Decimal.Value, D: Decimal.Value, tranche: Decimal.Value, fee: Decimal.Value = DEFAULT_FEE) {
  const v = new Decimal(V);
  const depth = new Decimal(D);
  const t = Decimal.min(new Decimal(tranche), v);
  const keep = new Decimal(1).sub(fee);
  if (v.lte(0) || depth.lte(0) || t.lte(0)) return { upperBound: 0, lowerBound: 0 };
  const lower = depth.mul(v).div(depth.add(v)).mul(keep);
  const upper = v.mul(depth).div(depth.add(t)).mul(keep);
  return { upperBound: upper.toNumber(), lowerBound: lower.toNumber() };
}

export function buildPlan(input: PlanInput): ExitPlan {
  const fee = input.fee ?? DEFAULT_FEE;
  const r = clampParticipation(input.participation ?? DEFAULT_PARTICIPATION);
  const V = new Decimal(input.paperValue);
  const D = new Decimal(input.depthUsd);
  const now = V.gt(0) && D.gt(0) ? D.mul(V).div(D.add(V)) : new Decimal(0);
  const sellNow = {
    exitValue: now.mul(1 - fee).toNumber(),
    priceImpact: V.gt(0) && D.gt(0) ? V.div(D.add(V)).toNumber() : 0,
  };
  const assumptions = [
    `Constant-product pool with one-sided depth ${money(D.toNumber())} (half of total pool reserves).`,
    `Swap fee assumed at ${(fee * 100).toFixed(1)}% because pool data has no fee field.`,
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
  const { upperBound, lowerBound } = gradualBounds(V, D, tranche, fee);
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
