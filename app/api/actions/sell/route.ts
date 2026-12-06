import type { NextRequest } from "next/server";
import { isSolanaAddress } from "@/lib/address";
import { tooMany, tooManyResponse } from "@/lib/ratelimit";
import { ACTION_HEADERS, actionError, actionJson, buildSellTx, tokenLiquidity } from "@/lib/server/blink";

/**
 * Solana Action (Blink): "sell a long-tail token without dumping it".
 * GET  /api/actions/sell?mint=…            → action metadata with liquidity numbers
 * POST /api/actions/sell?mint=…&pct=10     → { type: "transaction", transaction, message } for body.account
 * POST /api/actions/sell?mint=…&tranche=10 → the same for one day of a gradual plan: 10% of the token's 24h volume
 */
const pctText = (n: number | null) => (n === null ? "n/a" : `${(n * 100).toFixed(1)}%`);
const money = (n: number | null) => (n === null ? "n/a" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }));

export async function OPTIONS() {
  return new Response(null, { headers: ACTION_HEADERS });
}

export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  if (!isSolanaAddress(mint)) return actionError("Pass ?mint=<token mint address>.");
  const liq = await tokenLiquidity(mint).catch(() => null);
  if (!liq) return actionError("CoinGecko has no data for this token.", 404);

  const origin = req.nextUrl.origin;
  const href = (pct: string) => `${origin}/api/actions/sell?mint=${mint}&pct=${pct}`;
  const hasVolume = liq.volume24hUsd > 0 && liq.priceUsd !== null;
  const description = [
    `Pool depth ${money(liq.depthUsd)} on the token's side across ${liq.poolCount} pool(s), 24h volume ${money(liq.volume24hUsd)}.`,
    `Selling $1,000 at once loses about ${pctText(liq.haircut1k)}; $10,000 loses about ${pctText(liq.haircut10k)} (constant-product estimate, ${(liq.fee * 100).toFixed(2)}% fee${liq.feeMeasured ? " measured from the pool's trades" : liq.feeFromCurve ? ", the pump.fun curve's" : " assumed"}).`,
    hasVolume ? `"Sell today's tranche" sells 10% of the 24h volume (about ${money(liq.volume24hUsd * 0.1)}), or your whole balance if it is smaller: one day of a gradual exit.` : "",
    "Sell a slice of your balance into USDC via Jupiter. You see the minimum USDC before signing. Data by CoinGecko API. Not financial advice.",
  ]
    .filter(Boolean)
    .join(" ");

  return actionJson({
    type: "action",
    icon: `${origin}/api/actions/sell/icon?mint=${mint}`,
    title: `Exit ${liq.symbol} without dumping it`,
    description,
    label: "Sell",
    links: {
      actions: [
        ...(hasVolume ? [{ type: "transaction", label: "Sell today's tranche", href: `${origin}/api/actions/sell?mint=${mint}&tranche=10` }] : []),
        { type: "transaction", label: "Sell 10%", href: href("10") },
        { type: "transaction", label: "Sell 25%", href: href("25") },
        { type: "transaction", label: "Sell 50%", href: href("50") },
        {
          type: "transaction",
          label: "Sell",
          href: href("{pct}"),
          parameters: [{ type: "number", name: "pct", label: "% of your balance (1–100)", required: true, min: 1, max: 100 }],
        },
      ],
    },
  });
}

export async function POST(req: NextRequest) {
  const wait = tooMany(req, "blink");
  if (wait) return tooManyResponse(wait, ACTION_HEADERS);
  const sp = req.nextUrl.searchParams;
  const mint = sp.get("mint") ?? "";
  const trancheRaw = sp.get("tranche");
  const tranche = trancheRaw === null ? null : Number(trancheRaw);
  const pct = Number(sp.get("pct"));
  if (!isSolanaAddress(mint)) return actionError("Invalid mint.");
  if (tranche !== null && (!Number.isFinite(tranche) || tranche < 5 || tranche > 20)) return actionError("tranche must be a share of 24h volume from 5 to 20 (percent).");
  if (tranche === null && (!Number.isFinite(pct) || pct < 1 || pct > 100)) return actionError("pct must be a number from 1 to 100.");
  const body = (await req.json().catch(() => null)) as { account?: unknown } | null;
  const account = body?.account;
  if (!isSolanaAddress(account)) return actionError("Body must include a valid `account` (your wallet address).");

  const r = await buildSellTx(mint, account, tranche !== null ? { tranche: tranche / 100 } : { pct: Math.round(pct * 100) / 100 });
  if (!r.ok) return actionError(r.message, r.status);
  return actionJson({ type: "transaction", transaction: r.transaction, message: r.message });
}
