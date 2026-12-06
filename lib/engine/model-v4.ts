/**
 * Model v4, kept so the accuracy page can replay it next to the current model on the same
 * positions. This is the estimate as it was after the third accuracy study and before the fourth
 * (5 Dec 2026). It differs from model v5 (./model-v5, itself the current code minus one limit) in
 * two things only, so it reuses that code instead of copying it:
 *   1. A quiet token (no pool traded in 24h) counted only when its largest pool had traded within
 *      14 days, not 30.
 *   2. The prices that bring pool figures up to date came from CoinGecko's onchain token endpoint,
 *      which turned out to lag for SOL. That is an input, not a formula: the accuracy replay hands
 *      v4 the onchain prices recorded with each sample (ModelSpec.onchainPrices).
 * A test pins v4's results on its own validation sample, so a later change to ./exit that would
 * alter v4 is caught.
 */
import { evaluateTokenV5 } from "./model-v5";
import type { TokenExit, TokenInput } from "./types";

export const V4_DEEP_TOKENS = 40;
export const V4_LIGHT_TOKENS = 100;
export const V4_TRADE_TOKENS = 40;
export const V4_QUIET_DAYS_MAX = 14;

export function evaluateTokenV4(t: TokenInput): TokenExit {
  // Past v4's limit the pools did not count; "never traded" has the same effect in the current code.
  const past = typeof t.quietDays === "number" && t.quietDays > V4_QUIET_DAYS_MAX;
  return evaluateTokenV5(past ? { ...t, quietDays: Infinity } : t);
}
