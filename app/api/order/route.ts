import type { NextRequest } from "next/server";
import { isSolanaAddress } from "@/lib/address";
import { tooMany, tooManyResponse } from "@/lib/ratelimit";
import { createSellOrder, execute } from "@/lib/server/jupiter";

/**
 * POST /api/order  { mint, amount, taker, slippageBps? }            → unsigned transaction from Jupiter /order
 * POST /api/order  { action: "execute", signedTransaction, requestId } → Jupiter /execute
 * The server never holds keys; the browser wallet signs.
 */
export async function POST(req: NextRequest) {
  const wait = tooMany(req, "order");
  if (wait) return tooManyResponse(wait);
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return Response.json({ error: "Expected a JSON body." }, { status: 400 });

  if (body.action === "execute") {
    const tx = typeof body.signedTransaction === "string" ? body.signedTransaction : "";
    const id = typeof body.requestId === "string" ? body.requestId : "";
    if (!/^[A-Za-z0-9+/=]{100,4000}$/.test(tx) || !/^[\w-]{8,80}$/.test(id)) {
      return Response.json({ error: "Invalid signed transaction or request id." }, { status: 400 });
    }
    const r = await execute(tx, id);
    return Response.json(r, { status: r.status === "Success" ? 200 : 502 });
  }

  const mint = String(body.mint ?? "");
  const amount = String(body.amount ?? "");
  const taker = String(body.taker ?? "");
  const slippage = body.slippageBps === undefined ? undefined : Number(body.slippageBps);
  if (!isSolanaAddress(mint) || !isSolanaAddress(taker)) return Response.json({ error: "Invalid mint or wallet address." }, { status: 400 });
  if (!/^\d{1,30}$/.test(amount) || /^0+$/.test(amount)) return Response.json({ error: "amount must be a positive integer in raw units." }, { status: 400 });
  if (slippage !== undefined && !(Number.isInteger(slippage) && slippage >= 1 && slippage <= 5000)) {
    return Response.json({ error: "slippageBps must be an integer between 1 and 5000." }, { status: 400 });
  }

  const r = await createSellOrder(mint, amount, taker, slippage);
  if (!r.ok) return Response.json({ error: r.reason === "no_route" ? "No route: Jupiter cannot sell this token right now." : r.message }, { status: 502 });
  const o = r.order;
  if (!o.transaction) {
    return Response.json({ error: o.errorMessage || "Jupiter quoted a price but could not build a transaction (check SOL for fees and token balance)." }, { status: 502 });
  }
  return Response.json({
    transaction: o.transaction,
    requestId: o.requestId,
    inAmount: o.inAmount,
    outAmount: o.outAmount,
    minOutAmount: o.otherAmountThreshold,
    slippageBps: o.slippageBps,
    priceImpactPct: o.priceImpact ?? null,
    feeBps: o.feeBps ?? null,
    router: o.router ?? null,
    fetchedAt: r.fetchedAt,
  });
}
