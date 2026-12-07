/** Liquidity risk flags (pure). Every flag carries the evidence it was built from. */
import Decimal from "decimal.js";
import { mainPool, parseNum, totalPoolVolume } from "./exit";
import { DEFAULT_PARTICIPATION } from "./plan";
import type { Flag, PoolInput } from "./types";

/** DEX ids the CoinGecko liquidity_events endpoint covers (verified in docs/data-check.md). */
export const LIQUIDITY_EVENT_DEXES = new Set(["pumpswap", "meteora-damm-v2"]);

export const SLOW_EXIT_DAYS = 7;
export const NEW_POOL_DAYS = 7;
export const REMOVAL_WINDOW_DAYS = 7;
/** 24h price change thresholds (percent, negative = drop) for emitting a price_collapse flag. */
export const PRICE_DROP_WARN_PCT = -30;
export const PRICE_DROP_DANGER_PCT = -50;

export interface LiquidityEvent {
  poolAddress: string;
  kind: "add" | "remove";
  volumeUsd: string;
  blockTimestamp: string;
  txHash: string;
}

export interface PoolEvents {
  poolAddress: string;
  dex: string;
  /** "covered" when the DEX is tracked; "not_covered" otherwise; "error" when the call failed. */
  coverage: "covered" | "not_covered" | "error";
  events: LiquidityEvent[];
}

export interface RiskInput {
  paperValue: number;
  pools: PoolInput[];
  poolEvents: PoolEvents[];
  freezeAuthority: string | null | undefined;
  mintAuthority?: string | null;
  h24PriceChange?: number | null;
  now: Date;
  participation?: number;
}

export interface RiskSummary {
  daysToExit: number | null;
  poolCount: number;
  mainPoolAgeDays: number | null;
  removals7dUsd: number;
  removals7dCount: number;
  coverage: { covered: number; notCovered: number };
  flags: Flag[];
}

const DAY_MS = 86_400_000;
const solscanTx = (h: string) => `https://solscan.io/tx/${h}`;
const solscanAccount = (a: string) => `https://solscan.io/account/${a}`;

export function ageDays(createdAt: string | null, now: Date): number | null {
  if (!createdAt) return null;
  const t = Date.parse(createdAt);
  if (Number.isNaN(t)) return null;
  return Math.max(0, (now.getTime() - t) / DAY_MS);
}

export function computeRisk(input: RiskInput): RiskSummary {
  const flags: Flag[] = [];
  const r = input.participation ?? DEFAULT_PARTICIPATION;
  const vol = totalPoolVolume(input.pools);
  const daysToExit = input.paperValue > 0 && vol > 0 ? input.paperValue / (r * vol) : input.paperValue > 0 ? null : 0;

  if (input.paperValue > 0 && (daysToExit === null || daysToExit > SLOW_EXIT_DAYS)) {
    flags.push({
      code: "slow_exit",
      label: daysToExit === null ? "No volume" : `${Math.ceil(daysToExit)}d to exit`,
      severity: daysToExit === null || daysToExit > 30 ? "danger" : "warn",
      detail:
        daysToExit === null
          ? "No 24h trading volume across this token's pools."
          : `Selling ${(r * 100).toFixed(0)}% of 24h volume per day takes ${daysToExit.toFixed(1)} days.`,
      evidence: [
        { label: "24h volume (all pools)", value: `$${vol.toFixed(2)}` },
        { label: "Position", value: `$${input.paperValue.toFixed(2)}` },
      ],
    });
  }

  const main = mainPool(input.pools);
  const mainAge = main ? ageDays(main.createdAt, input.now) : null;
  if (main && mainAge !== null && mainAge < NEW_POOL_DAYS) {
    flags.push({
      code: "new_pool",
      label: "New pool",
      severity: "warn",
      detail: `The largest pool was created ${mainAge.toFixed(1)} days ago.`,
      evidence: [{ label: main.name || "Main pool", value: main.address, href: solscanAccount(main.address), at: main.createdAt ?? undefined }],
    });
  }

  if (input.pools.length === 1) {
    flags.push({
      code: "single_pool",
      label: "Single pool",
      severity: "info",
      detail: "All liquidity sits in one pool.",
      evidence: [{ label: input.pools[0].name || "Pool", value: input.pools[0].address, href: solscanAccount(input.pools[0].address) }],
    });
  }

  const cutoff = input.now.getTime() - REMOVAL_WINDOW_DAYS * DAY_MS;
  const removals = input.poolEvents
    .flatMap((p) => p.events)
    .filter((e) => e.kind === "remove" && Date.parse(e.blockTimestamp) >= cutoff)
    .sort((a, b) => Date.parse(b.blockTimestamp) - Date.parse(a.blockTimestamp));
  let removedUsd = new Decimal(0);
  for (const e of removals) removedUsd = removedUsd.add(parseNum(e.volumeUsd) ?? 0);

  if (removals.length > 0) {
    const reserve = input.pools.reduce((s, p) => s.add(parseNum(p.reserveUsd) ?? 0), new Decimal(0));
    const ratio = reserve.gt(0) ? removedUsd.div(reserve.add(removedUsd)).toNumber() : 1;
    flags.push({
      code: "liquidity_removed",
      label: "Liquidity removed",
      severity: ratio > 0.2 ? "danger" : "warn",
      detail: `$${removedUsd.toFixed(0)} removed in ${removals.length} event(s) over the last ${REMOVAL_WINDOW_DAYS} days.`,
      evidence: removals.slice(0, 10).map((e) => ({
        label: `Remove $${(parseNum(e.volumeUsd) ?? new Decimal(0)).toFixed(2)}`,
        value: `${e.txHash.slice(0, 8)}…`,
        href: solscanTx(e.txHash),
        at: e.blockTimestamp,
      })),
    });
  }

  if (input.freezeAuthority) {
    flags.push({
      code: "freezable",
      label: "Freezable",
      severity: "warn",
      detail: "The mint has a freeze authority that can freeze holders' token accounts. The exit value is not changed.",
      evidence: [{ label: "Freeze authority", value: input.freezeAuthority, href: solscanAccount(input.freezeAuthority) }],
    });
  }

  if (input.mintAuthority) {
    flags.push({
      code: "mintable",
      label: "Mintable",
      severity: "warn",
      detail: "The mint has an active mint authority that can mint additional supply and dilute holders. The exit value is not changed.",
      evidence: [{ label: "Mint authority", value: input.mintAuthority, href: solscanAccount(input.mintAuthority) }],
    });
  }

  if (typeof input.h24PriceChange === "number" && Number.isFinite(input.h24PriceChange) && input.h24PriceChange <= PRICE_DROP_WARN_PCT) {
    const severe = input.h24PriceChange <= PRICE_DROP_DANGER_PCT;
    flags.push({
      code: "price_collapse",
      label: severe ? "Price crash" : "Sharp 24h drop",
      severity: severe ? "danger" : "warn",
      detail: `Token price fell ${Math.abs(input.h24PriceChange).toFixed(1)}% over the last 24 hours.`,
      evidence: [{ label: "24h price change", value: `${input.h24PriceChange.toFixed(1)}%` }],
    });
  }

  return {
    daysToExit,
    poolCount: input.pools.length,
    mainPoolAgeDays: mainAge,
    removals7dUsd: removedUsd.toNumber(),
    removals7dCount: removals.length,
    coverage: {
      covered: input.poolEvents.filter((p) => p.coverage === "covered").length,
      notCovered: input.poolEvents.filter((p) => p.coverage === "not_covered").length,
    },
    flags,
  };
}
