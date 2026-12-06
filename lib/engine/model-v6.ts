/**
 * Model v6, kept so the accuracy page can replay it next to the current model on the same
 * positions. This is the estimate as it was after the fifth accuracy study (5 Dec 2026). It
 * reuses the current code (./exit) instead of copying it, without the market prices of the
 * pools' other tokens: what a pool holds of a token without a market price then counts in full
 * (the current model counts it up to a multiple of what the pools hold of priced tokens, see
 * UNLISTED_SIDE_MAX_USD in ./exit), and a token whose pools did not trade pays at most $5,000
 * in all.
 * A test pins v6's results on its own validation sample, so a later change to ./exit that would
 * alter v6 is caught.
 */
import { DEFAULT_FEE, evaluateToken } from "./exit";
import type { TokenExit, TokenInput } from "./types";

export const V6_DEEP_TOKENS = 40;
export const V6_LIGHT_TOKENS = 160;
export const V6_TRADE_TOKENS = 40;
/** The limit on a quiet token's untested balances, as v6 had it. */
export const V6_QUIET_UNTESTED_MAX_USD = 5000;

export function evaluateTokenV6(t: TokenInput): TokenExit {
  return evaluateToken({ ...t, listedMints: null, holders: null }, DEFAULT_FEE, V6_QUIET_UNTESTED_MAX_USD, false, false);
}
