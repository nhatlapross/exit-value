/**
 * Model v7, kept so the accuracy page can replay it next to the current model on the same
 * positions. This is the estimate as it was after the sixth accuracy study (5 Dec 2026). It
 * differs from the current model (./exit) in one thing only, so it reuses that code instead of
 * copying it: a token whose pools did not trade in 24 hours paid at most $5,000 in all. The
 * current model lets it pay what its pools hold of SOL, USDC, USDT and priced tokens when that
 * is more (see QUIET_UNTESTED_MAX_USD in ./exit).
 * A test pins v7's results on its own validation sample, so a later change to ./exit that would
 * alter v7 is caught.
 */
import { DEFAULT_FEE, evaluateToken } from "./exit";
import type { TokenExit, TokenInput } from "./types";

export const V7_DEEP_TOKENS = 40;
export const V7_LIGHT_TOKENS = 160;
export const V7_TRADE_TOKENS = 40;
/** The limit on everything a quiet token could pay, as v6 and v7 had it. */
export const V7_QUIET_UNTESTED_MAX_USD = 5000;

export function evaluateTokenV7(t: TokenInput): TokenExit {
  return evaluateToken({ ...t, holders: null }, DEFAULT_FEE, V7_QUIET_UNTESTED_MAX_USD, true, false);
}
