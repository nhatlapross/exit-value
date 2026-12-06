/**
 * Model v5, kept so the accuracy page can replay it next to the current model on the same
 * positions. This is the estimate as it was after the fourth accuracy study's changes and before
 * what that study's validation showed (5 Dec 2026). It differs from the current model (./exit) in
 * one thing only, so it reuses that code instead of copying it: a quiet token (no pool traded in
 * 24h, the largest within 30 days) was valued from its pools' balances without any limit. The
 * current model believes those untested balances only up to QUIET_UNTESTED_MAX_USD.
 * A test pins v5's results on its own validation sample, so a later change to ./exit that would
 * alter v5 is caught.
 */
import { DEFAULT_FEE, evaluateToken } from "./exit";
import type { TokenExit, TokenInput } from "./types";

export const V5_DEEP_TOKENS = 40;
export const V5_LIGHT_TOKENS = 100;
export const V5_TRADE_TOKENS = 40;

export function evaluateTokenV5(t: TokenInput): TokenExit {
  return evaluateToken({ ...t, listedMints: null, holders: null }, DEFAULT_FEE, Infinity, false, false);
}
