/**
 * Model v8, the model the app ran before the eighth accuracy study (docs/data-check.md).
 *
 * It shares its code with the current model: v8 never saw a token's holders, so a token whose
 * largest pool had not traded for more than 30 days counted as $0 whatever its pools held. The
 * test next to this file pins what v8 scored on its own validation sample; if a later change to
 * the current model moves those figures, v8 needs its own copy of the code.
 */
import { DEFAULT_FEE, evaluateToken, QUIET_UNTESTED_MAX_USD } from "./exit";
import type { TokenExit, TokenInput } from "./types";

export const V8_DEEP_TOKENS = 40;
export const V8_LIGHT_TOKENS = 160;
export const V8_TRADE_TOKENS = 40;

export function evaluateTokenV8(t: TokenInput): TokenExit {
  return evaluateToken({ ...t, holders: null }, DEFAULT_FEE, QUIET_UNTESTED_MAX_USD, false, false);
}
