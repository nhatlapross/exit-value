import "server-only";
import { cached, spacer } from "./cache";
import { getQuoteAssetPrices } from "./coingecko";

/** Jupiter Swap API V2 (`/order`, `/execute`). V1 / quote-api.jup.ag are deprecated and not used. */
const BASE = "https://api.jup.ag/swap/v2";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOL_MINT = "So11111111111111111111111111111111111111112";
/** Price loss above this percent (negative priceImpact < -95) triggers a SOL-leg fallback quote. */
export const FALLBACK_IMPACT_PCT = 95;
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
  /** True when the quote was routed to SOL and converted to USDC micro-units via the SOL USD price. */
  viaSolFallback?: boolean;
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

/** True when a Jupiter order has zero output or worse than 95% price loss (negative priceImpact). */
export function isSeverePriceImpact(o: Pick<JupOrder, "priceImpact" | "outAmount">): boolean {
  if (!(Number(o.outAmount) > 0)) return true;
  return typeof o.priceImpact === "number" && Number.isFinite(o.priceImpact) && o.priceImpact < -FALLBACK_IMPACT_PCT;
}

/** Convert a SOL-denominated Jupiter order (lamports, 1e9) into USDC micro-units (1e6) using SOL USD price. */
export function convertSolOrderToUsdc(o: JupOrder, solPriceUsd: number): JupOrder {
  const solOut = Number(o.outAmount) / 1e9;
  const solMinOut = Number(o.otherAmountThreshold) / 1e9;
  const usdcOut = Number.isFinite(solOut) && solOut > 0 ? Math.round(solOut * solPriceUsd * 1e6) : 0;
  const usdcMinOut = Number.isFinite(solMinOut) && solMinOut > 0 ? Math.round(solMinOut * solPriceUsd * 1e6) : 0;
  return {
    ...o,
    outAmount: String(usdcOut),
    otherAmountThreshold: String(usdcMinOut),
    outUsdValue: o.outUsdValue ?? (Number.isFinite(solOut) ? solOut * solPriceUsd : undefined),
    viaSolFallback: true,
  };
}

/**
 * Resolve a quote to USDC, falling back to a SOL-leg quote when a non-SOL/non-USDC token has no
 * USDC route or >95% price loss and a positive SOL USD price is available.
 */
export async function quoteToUsdcWithFallback(
  mint: string,
  amountRaw: string,
  fetchOrder: (outputMint: string) => Promise<QuoteResult>,
  getSolPriceUsd: () => Promise<number>,
): Promise<QuoteResult> {
  const primary = await fetchOrder(USDC_MINT);
  if (primary.ok && !isSeverePriceImpact(primary.order)) return primary;

  const shouldFallback =
    mint !== SOL_MINT &&
    mint !== USDC_MINT &&
    ((!primary.ok && primary.reason === "no_route") || (primary.ok && isSeverePriceImpact(primary.order)));
  if (!shouldFallback) return primary;

  const solPriceUsd = await getSolPriceUsd().catch(() => 0);
  if (!(Number.isFinite(solPriceUsd) && solPriceUsd > 0)) return primary;

  const fallback = await fetchOrder(SOL_MINT);
  if (!fallback.ok) return primary;

  const converted: QuoteResult = {
    ok: true,
    order: convertSolOrderToUsdc(fallback.order, solPriceUsd),
    fetchedAt: fallback.fetchedAt,
  };
  if (!isSeverePriceImpact(fallback.order)) return converted;
  if (!primary.ok) return converted;
  return Number(converted.order.outAmount) > Number(primary.order.outAmount) ? converted : primary;
}

/** Quote for selling `amountRaw` of `mint` into USDC (with SOL-leg fallback). No taker, so no transaction is built. */
export function quoteToUsdc(mint: string, amountRaw: string, solPriceUsd?: number): Promise<QuoteResult> {
  return cached(`q:${mint}:${amountRaw}`, TTL_QUOTE, () =>
    quoteToUsdcWithFallback(
      mint,
      amountRaw,
      (outputMint) => order({ inputMint: mint, outputMint, amount: amountRaw }),
      async () => {
        if (typeof solPriceUsd === "number" && Number.isFinite(solPriceUsd) && solPriceUsd > 0) return solPriceUsd;
        const prices = await getQuoteAssetPrices();
        return Number(prices.get(SOL_MINT) ?? 0);
      },
    ),
  );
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
