import type { NextRequest } from "next/server";
import { isSolanaAddress } from "@/lib/address";
import { tooMany, tooManyResponse } from "@/lib/ratelimit";
import { quoteError } from "@/lib/engine/exit";
import type { QuoteResponse } from "@/lib/report-types";
import { quoteToUsdc } from "@/lib/server/jupiter";

/** GET /api/quote?mint=…&amount=<raw>&estimate=<usd>: Jupiter quote for selling the full amount into USDC. */
export async function GET(req: NextRequest) {
  const wait = tooMany(req, "quote");
  if (wait) return tooManyResponse(wait);
  const sp = req.nextUrl.searchParams;
  const mint = sp.get("mint") ?? "";
  const amount = sp.get("amount") ?? "";
  const estimateRaw = sp.get("estimate");
  if (!isSolanaAddress(mint)) return Response.json({ error: "Invalid mint address." }, { status: 400 });
  if (!/^\d{1,30}$/.test(amount) || /^0+$/.test(amount)) return Response.json({ error: "amount must be a positive integer in raw token units." }, { status: 400 });
  const estimate = estimateRaw !== null && Number.isFinite(Number(estimateRaw)) ? Number(estimateRaw) : null;

  const q = await quoteToUsdc(mint, amount);
  const source = { endpoint: "Jupiter GET /swap/v2/order", fetchedAt: q.fetchedAt };
  if (!q.ok) {
    const body: QuoteResponse = {
      mint,
      amountRaw: amount,
      status: q.reason,
      quoteUsd: null,
      minOutUsd: null,
      priceImpactPct: null,
      feeBps: null,
      route: [],
      estimate,
      error: null,
      message: q.message,
      source,
    };
    return Response.json(body);
  }
  const o = q.order;
  const quoteUsd = Number(o.outAmount) / 1e6;
  const body: QuoteResponse = {
    mint,
    amountRaw: amount,
    status: "ok",
    quoteUsd,
    minOutUsd: Number(o.otherAmountThreshold) / 1e6,
    priceImpactPct: typeof o.priceImpact === "number" ? o.priceImpact : null,
    feeBps: o.feeBps ?? null,
    route: [...new Set((o.routePlan ?? []).map((r) => r.swapInfo.label))],
    estimate,
    error: estimate !== null ? quoteError(estimate, quoteUsd) : null,
    source,
  };
  return Response.json(body, { headers: { "cache-control": "private, max-age=15" } });
}
