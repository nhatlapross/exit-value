/**
 * Model v9, the model the app ran before the ninth accuracy study (docs/data-check.md).
 *
 * It shares its code with the current model, without the rule for pump.fun's bonding curve: v9
 * read a curve like any other pool, with what it holds of the token as its depth, and took the
 * fee from a fit over its trades (which shows none, because the curve charges it on top) or
 * assumed 0.3%. The test next to this file pins what v9 scored on its own validation sample; if
 * a later change to the current model moves those figures, v9 needs its own copy of the code.
 */
import { DEFAULT_FEE, evaluateToken, QUIET_UNTESTED_MAX_USD } from "./exit";
import type { TokenExit, TokenInput } from "./types";

export const V9_DEEP_TOKENS = 40;
export const V9_LIGHT_TOKENS = 160;
export const V9_TRADE_TOKENS = 40;

export function evaluateTokenV9(t: TokenInput): TokenExit {
  return evaluateToken(t, DEFAULT_FEE, QUIET_UNTESTED_MAX_USD, false, false);
}
