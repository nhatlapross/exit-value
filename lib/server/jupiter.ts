import "server-only";
import { cached, spacer } from "./cache";

/** Jupiter Swap API V2 (`/order`, `/execute`). V1 / quote-api.jup.ag are deprecated and not used. */
const BASE = "https://api.jup.ag/swap/v2";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const TTL_QUOTE = 15_000;
// Keyless limit is 0.5 req/s; free key 1 req/s. Calls are serialized with a gap.
const gap = spacer(process.env.JUPITER_API_KEY ? 1050 : 2050);

function headers(): Record<string, string> {
  const h: Record<string, string> = { accept: "application/json" };
  if (process.env.JUPITER_API_KEY) h["x-api-key"] = process.env.JUPITER_API_KEY;
  return h;
}

export interface JupOrder {
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  slippageBps: number;
  priceImpact?: number;
  inUsdValue?: number;
  outUsdValue?: number;
  feeBps?: number;
  router?: string;
  routePlan?: { swapInfo: { label: string } }[];
  transaction: string | null;
  requestId: string;
  errorCode?: number;
  errorMessage?: string;
  lastValidBlockHeight?: string;
}

export type QuoteResult =
  | { ok: true; order: JupOrder; fetchedAt: string }
  | { ok: false; reason: "no_route" | "error"; message: string; fetchedAt: string };

async function order(params: Record<string, string>): Promise<QuoteResult> {
  const qs = new URLSearchParams(params).toString();
  return gap(async () => {
    const fetchedAt = new Date().toISOString();
    let res: Response;
    try {
      res = await fetch(`${BASE}/order?${qs}`, { headers: headers(), cache: "no-store", signal: AbortSignal.timeout(10_000) });
    } catch (e) {
      return { ok: false, reason: "error", message: `Jupiter request failed: ${(e as Error).message}`, fetchedAt };
    }
    const body = (await res.json().catch(() => ({}))) as JupOrder & { error?: string };
    if (res.ok && body.outAmount) return { ok: true, order: body, fetchedAt };
    const msg = body.error || body.errorMessage || `HTTP ${res.status}`;
    // Verified in T1: an unroutable token returns 400 "Failed to get quotes".
    const noRoute = res.status === 400 && /quote|route/i.test(msg);
    return { ok: false, reason: noRoute ? "no_route" : "error", message: msg, fetchedAt };
  });
}

/** Quote for selling `amountRaw` of `mint` into USDC. No taker, so no transaction is built. */
export function quoteToUsdc(mint: string, amountRaw: string): Promise<QuoteResult> {
  return cached(`q:${mint}:${amountRaw}`, TTL_QUOTE, () => order({ inputMint: mint, outputMint: USDC_MINT, amount: amountRaw }));
}

/**
 * Order with a transaction for the connected wallet to sign. Never cached.
 * `selfSend` restricts routing to Metis so the transaction needs only the taker's signature
 * and can be sent by the wallet itself (Blinks), instead of through Jupiter /execute.
 */
export function createSellOrder(mint: string, amountRaw: string, taker: string, slippageBps?: number, selfSend = false): Promise<QuoteResult> {
  const p: Record<string, string> = { inputMint: mint, outputMint: USDC_MINT, amount: amountRaw, taker };
  if (slippageBps !== undefined) p.slippageBps = String(slippageBps);
  if (selfSend) p.excludeRouters = "jupiterz,dflow,okx";
  return order(p);
}

export interface ExecuteResult {
  status: string;
  signature?: string;
  code?: number;
  error?: string;
  totalOutputAmount?: string;
}

/** POST /execute with the signed transaction from /order. */
export async function execute(signedTransaction: string, requestId: string): Promise<ExecuteResult> {
  const res = await fetch(`${BASE}/execute`, {
    method: "POST",
    headers: { ...headers(), "content-type": "application/json" },
    body: JSON.stringify({ signedTransaction, requestId }),
    cache: "no-store",
    signal: AbortSignal.timeout(60_000),
  });
  const body = (await res.json().catch(() => ({}))) as ExecuteResult;
  if (!res.ok && !body.status) return { status: "Failed", error: body.error || `HTTP ${res.status}`, code: body.code, signature: body.signature };
  return body;
}
