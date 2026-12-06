/** Model versions the accuracy study can replay over the same recorded inputs. */
import type { ModelSpec } from "./accuracy";
import { DEEP_TOKENS, evaluateToken, LIGHT_TOKENS, TRADE_TOKENS } from "./exit";
import { evaluateTokenV1, V1_DEEP_TOKENS } from "./model-v1";
import { evaluateTokenV2, V2_DEEP_TOKENS } from "./model-v2";
import { evaluateTokenV3, V3_DEEP_TOKENS, V3_LIGHT_TOKENS } from "./model-v3";
import { evaluateTokenV4, V4_DEEP_TOKENS, V4_LIGHT_TOKENS, V4_TRADE_TOKENS } from "./model-v4";
import { evaluateTokenV5, V5_DEEP_TOKENS, V5_LIGHT_TOKENS, V5_TRADE_TOKENS } from "./model-v5";
import { evaluateTokenV6, V6_DEEP_TOKENS, V6_LIGHT_TOKENS, V6_TRADE_TOKENS } from "./model-v6";
import { evaluateTokenV7, V7_DEEP_TOKENS, V7_LIGHT_TOKENS, V7_TRADE_TOKENS } from "./model-v7";
import { evaluateTokenV8, V8_DEEP_TOKENS, V8_LIGHT_TOKENS, V8_TRADE_TOKENS } from "./model-v8";
import { evaluateTokenV9, V9_DEEP_TOKENS, V9_LIGHT_TOKENS, V9_TRADE_TOKENS } from "./model-v9";

export const MODEL_V1: ModelSpec = { key: "v1", label: "Model v1 (before the first study)", deepTokens: V1_DEEP_TOKENS, evaluate: evaluateTokenV1 };
export const MODEL_V2: ModelSpec = { key: "v2", label: "Model v2 (after the first study)", deepTokens: V2_DEEP_TOKENS, evaluate: evaluateTokenV2 };
export const MODEL_V3: ModelSpec = { key: "v3", label: "Model v3 (after the second study)", deepTokens: V3_DEEP_TOKENS, lightTokens: V3_LIGHT_TOKENS, evaluate: evaluateTokenV3 };
export const MODEL_V4: ModelSpec = {
  key: "v4",
  label: "Model v4 (after the third study)",
  deepTokens: V4_DEEP_TOKENS,
  lightTokens: V4_LIGHT_TOKENS,
  tradeTokens: V4_TRADE_TOKENS,
  onchainPrices: true,
  evaluate: evaluateTokenV4,
};
export const MODEL_V5: ModelSpec = { key: "v5", label: "Model v5 (after the fourth study)", deepTokens: V5_DEEP_TOKENS, lightTokens: V5_LIGHT_TOKENS, tradeTokens: V5_TRADE_TOKENS, evaluate: evaluateTokenV5 };
export const MODEL_V6: ModelSpec = { key: "v6", label: "Model v6 (after the fifth study)", deepTokens: V6_DEEP_TOKENS, lightTokens: V6_LIGHT_TOKENS, tradeTokens: V6_TRADE_TOKENS, evaluate: evaluateTokenV6 };
export const MODEL_V7: ModelSpec = { key: "v7", label: "Model v7 (after the sixth study)", deepTokens: V7_DEEP_TOKENS, lightTokens: V7_LIGHT_TOKENS, tradeTokens: V7_TRADE_TOKENS, evaluate: evaluateTokenV7 };
export const MODEL_V8: ModelSpec = { key: "v8", label: "Model v8 (after the seventh study)", deepTokens: V8_DEEP_TOKENS, lightTokens: V8_LIGHT_TOKENS, tradeTokens: V8_TRADE_TOKENS, evaluate: evaluateTokenV8 };
export const MODEL_V9: ModelSpec = { key: "v9", label: "Model v9 (after the eighth study)", deepTokens: V9_DEEP_TOKENS, lightTokens: V9_LIGHT_TOKENS, tradeTokens: V9_TRADE_TOKENS, evaluate: evaluateTokenV9 };
export const MODEL_V10: ModelSpec = { key: "v10", label: "Model v10 (current)", deepTokens: DEEP_TOKENS, lightTokens: LIGHT_TOKENS, tradeTokens: TRADE_TOKENS, spentCurves: true, evaluate: evaluateToken };
