import type { NextRequest } from "next/server";
import { isSolanaAddress } from "@/lib/address";
import { tooMany, tooManyResponse } from "@/lib/ratelimit";
import { UpstreamError } from "@/lib/server/coingecko";
import { buildReport } from "@/lib/server/report";

export async function GET(req: NextRequest, ctx: RouteContext<"/api/wallet/[address]">) {
  const wait = tooMany(req, "wallet");
  if (wait) return tooManyResponse(wait);
  const { address } = await ctx.params;
  if (!isSolanaAddress(address)) {
    return Response.json({ error: "Invalid Solana wallet address. Paste a base58 address, 32–44 characters." }, { status: 400 });
  }
  const started = Date.now();
  try {
    const report = await buildReport(address);
    return Response.json(report, {
      // A partial report is refreshed by the client a few seconds later, so it must not be cached.
      headers: { "cache-control": report.partial ? "no-store" : "public, max-age=30, s-maxage=60", "server-timing": `report;dur=${Date.now() - started}` },
    });
  } catch (e) {
    if (e instanceof UpstreamError) {
      const status = e.status === 429 ? 503 : e.status >= 400 && e.status < 500 ? 502 : 502;
      const msg =
        e.status === 429
          ? "CoinGecko rate limit reached. Try again in a minute."
          : e.status === 500 && e.endpoint === "config"
            ? "Server is missing its CoinGecko API key."
            : `CoinGecko returned an error (${e.status}). Try again shortly.`;
      return Response.json({ error: msg }, { status: e.endpoint === "config" ? 500 : status });
    }
    console.error("wallet report failed", e);
    return Response.json({ error: "Could not build the report. Try again shortly." }, { status: 500 });
  }
}
