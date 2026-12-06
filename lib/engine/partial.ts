/**
 * Selling part of a position (pure, no network).
 *
 * A quote for the full balance says little when the balance is far larger than the pools: the
 * route can end in a nearly empty pool and pay less than a small part of the balance would, or
 * there is no route at all although a part sells. In the third accuracy study a $6.9M paper
 * position quoted $917 for everything and $37,928 for 3% of it. So when the full-balance quote
 * fails or pays far below paper value, parts of the balance are quoted as well, and the position
 * is worth the best single order among them: selling that part and keeping the rest never pays
 * less than selling everything in one order.
 */

import { quoteError } from "./exit";

/** Shares of the balance quoted after a poor full-balance quote, largest first. */
export const PART_FRACTIONS = [0.5, 0.25, 0.1, 0.03] as const;
/** Parts are quoted when the full balance has no route or pays under this share of paper value. */
export const PART_BELOW = 0.75;
/**
 * How many of a wallet's positions with a poor full-balance quote get their parts quoted in the
 * app (each costs four quotes). Positions with no route at all are not counted against it: one
 * quote settles most of them, see nextPart.
 */
export const PART_TOKENS = 3;
/** The smallest part: the one that says whether anything sells at all. */
export const SMALLEST_PART = Math.min(...PART_FRACTIONS);
/** Orders paying at least this share of the best one count as equal; the smallest of them wins. */
export const PART_TIE = 0.99;

export interface PartQuote {
  /** Share of the balance quoted (0.5 = half). */
  fraction: number;
  status: "ok" | "no_route" | "error";
  quoteUsd: number | null;
}

export interface BestOrder {
  usd: number;
  /** Share of the balance sold by that order (1 = the full balance). */
  fraction: number;
}

/** True when the full-balance quote is poor enough to look at parts of the balance. */
export function needsParts(paperValue: number, status: PartQuote["status"], quoteUsd: number | null): boolean {
  if (!(paperValue > 0)) return false;
  if (status === "no_route") return true;
  return status === "ok" && quoteUsd !== null && quoteUsd < PART_BELOW * paperValue;
}

/**
 * True when Jupiter had no route for the full balance nor for the smallest part of it, and no
 * other part sold: nothing could be sold, so the position is worth $0 whatever the pools report.
 * The smallest part decides: in the third, fourth and fifth accuracy samples 81 positions had no
 * route for the full balance, 56 of them had none for 3% of it, and not one of those 56 had a
 * route for 10%, 25% or 50%. The model had valued two of them at $2.2 billion each from pools of
 * worthless tokens paired with each other.
 */
export function nothingSells(status: PartQuote["status"], parts: PartQuote[] | null | undefined): boolean {
  return status === "no_route" && !!parts && parts.some((p) => p.fraction === SMALLEST_PART && p.status === "no_route") && !parts.some((p) => p.status === "ok");
}

/**
 * The next part of the balance to quote for a position, or null when its parts are done.
 * After a full-balance quote that paid poorly: largest first, all four. After no route at all:
 * the smallest part first, and nothing more when that has no route either (see nothingSells), so
 * an unsellable position costs one quote instead of four.
 */
export function nextPart(status: PartQuote["status"], parts: PartQuote[]): number | null {
  if (nothingSells(status, parts)) return null;
  const order = status === "no_route" ? [SMALLEST_PART, ...PART_FRACTIONS.filter((f) => f !== SMALLEST_PART)] : [...PART_FRACTIONS];
  return order.find((f) => !parts.some((p) => p.fraction === f)) ?? null;
}

/**
 * Which positions get their parts quoted, in order: every one with no route for the full balance
 * (their estimate is all that is left, and it may rest on nothing), then the PART_TOKENS largest
 * of those whose quote paid poorly, each group by paper value.
 */
export function partCandidates<T extends { paperValue: number }>(items: T[], quote: (item: T) => { status: PartQuote["status"]; quoteUsd: number | null } | undefined): T[] {
  const wanted = items
    .filter((x) => {
      const q = quote(x);
      return !!q && needsParts(x.paperValue, q.status, q.quoteUsd);
    })
    .sort((a, b) => b.paperValue - a.paperValue);
  const stuck = (x: T) => quote(x)?.status === "no_route";
  return [...wanted.filter(stuck), ...wanted.filter((x) => !stuck(x)).slice(0, PART_TOKENS)];
}

/** How many of a wallet's largest positions (by paper value) get a live quote. */
export const QUOTE_TOKENS = 10;
/** Tokens the model counts as $0 because no pool traded: only a live quote can value them. */
export const QUIET_QUOTE_TOKENS = 5;
/** Tokens outside the largest positions that still carry a real share of the wallet's exit value. */
export const WEIGHTY_QUOTE_TOKENS = 5;
/** A token is weighty when its estimate is at least this share of the wallet's exit value. */
export const WEIGHTY_SHARE = 0.01;

/**
 * Which tokens get a live quote, in the order they are asked for:
 *  1. the QUOTE_TOKENS largest positions by paper value;
 *  2. up to WEIGHTY_QUOTE_TOKENS more whose estimate is at least WEIGHTY_SHARE of the wallet's
 *     exit value, largest estimate first. In a wallet full of worthless tokens the largest
 *     positions on paper are not the ones the total is made of: on 5 Dec 2026 a wallet's ten
 *     largest were all worth nothing, and two tokens ranked below them were estimated at $61.8
 *     million each from a pool that pairs them with each other;
 *  3. up to QUIET_QUOTE_TOKENS the model counts as $0 for lack of trades.
 * Base assets and positions without a paper value are never quoted.
 */
export function quoteTokens<T extends { address: string; paperValue: number; estimatedExitValue: number; level: string; flags: { code: string }[] }>(tokens: T[], walletExitValue: number): T[] {
  const quotable = tokens.filter((t) => t.level !== "base" && t.paperValue > 0).sort((a, b) => b.paperValue - a.paperValue);
  const largest = quotable.slice(0, QUOTE_TOKENS);
  const rest = quotable.slice(QUOTE_TOKENS);
  const weighty = rest
    .filter((t) => walletExitValue > 0 && t.estimatedExitValue >= 1 && t.estimatedExitValue >= WEIGHTY_SHARE * walletExitValue)
    .sort((a, b) => b.estimatedExitValue - a.estimatedExitValue)
    .slice(0, WEIGHTY_QUOTE_TOKENS);
  const taken = new Set(weighty.map((t) => t.address));
  const quiet = rest.filter((t) => !taken.has(t.address) && t.paperValue >= 1 && t.flags.some((f) => f.code === "no_trades")).slice(0, QUIET_QUOTE_TOKENS);
  return [...largest, ...weighty, ...quiet];
}

/**
 * Error of each estimate against its live full-balance quote, (estimate − quote) ÷ quote, by token
 * address. Taken from the estimates of the report on screen, not from the one sent along with the
 * quote request: a report is refreshed while its quotes are kept (pool data arriving, a newer
 * price), and the error has to match the two numbers shown next to it. A token the model does not
 * value (estimate 0) has no estimate to score, and neither has a quote that failed or paid nothing.
 */
export function liveErrors(
  candidates: { address: string; estimate: number }[],
  quote: (address: string) => { status: PartQuote["status"]; quoteUsd: number | null } | undefined,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of candidates) {
    const q = quote(c.address);
    if (!(c.estimate > 0) || !q || q.status !== "ok" || q.quoteUsd === null) continue;
    const e = quoteError(c.estimate, q.quoteUsd);
    if (e !== null) out[c.address] = e;
  }
  return out;
}

/** `fraction` of a raw token amount, rounded down to a whole unit. "0" when nothing is left. */
export function partAmount(amountRaw: string, fraction: number): string {
  return ((BigInt(amountRaw) * BigInt(Math.round(fraction * 10_000))) / BigInt(10_000)).toString();
}

/**
 * The best single order among the full-balance quote (null when it failed) and the quoted parts:
 * the one that pays the most, and among orders within 1% of it the one that sells the least.
 * Null when nothing sold.
 */
export function bestOrder(fullUsd: number | null, parts: PartQuote[] | null | undefined): BestOrder | null {
  const orders: BestOrder[] = [];
  if (fullUsd !== null && fullUsd > 0) orders.push({ usd: fullUsd, fraction: 1 });
  for (const p of parts ?? []) if (p.status === "ok" && p.quoteUsd !== null && p.quoteUsd > 0) orders.push({ usd: p.quoteUsd, fraction: p.fraction });
  if (orders.length === 0) return null;
  const top = Math.max(...orders.map((o) => o.usd));
  return orders.filter((o) => o.usd >= PART_TIE * top).sort((a, b) => a.fraction - b.fraction)[0];
}
