import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { isSolanaAddress } from "@/lib/address";
import { tokenLiquidity } from "@/lib/server/blink";

/** Square Blink icon with the token's liquidity numbers. */
export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get("mint") ?? "";
  const liq = isSolanaAddress(mint) ? await tokenLiquidity(mint).catch(() => null) : null;
  const pct = (n: number | null | undefined) => (n == null ? "—" : `${(n * 100).toFixed(1)}%`);
  const usd = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }));

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#09090b", color: "#f4f4f5", padding: 56, fontFamily: "sans-serif" }}>
        <span style={{ fontSize: 30, color: "#34d399", fontWeight: 700, letterSpacing: 2 }}>EXIT VALUE</span>
        <span style={{ fontSize: 84, fontWeight: 700, marginTop: 28 }}>{liq?.symbol ?? "Token"}</span>
        <span style={{ fontSize: 30, color: "#a1a1aa", marginTop: 8 }}>Pool depth {usd(liq?.depthUsd)} per side</span>
        <div style={{ display: "flex", flexDirection: "column", marginTop: 48, gap: 14 }}>
          <div style={{ display: "flex", fontSize: 34 }}>
            <span>Sell $1k now:</span>
            <span style={{ color: "#fda4af", marginLeft: 12 }}>−{pct(liq?.haircut1k)}</span>
          </div>
          <div style={{ display: "flex", fontSize: 34 }}>
            <span>Sell $10k now:</span>
            <span style={{ color: "#fda4af", marginLeft: 12 }}>−{pct(liq?.haircut10k)}</span>
          </div>
        </div>
        <span style={{ marginTop: "auto", fontSize: 24, color: "#71717a" }}>Data by CoinGecko API</span>
      </div>
    ),
    { width: 600, height: 600, headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } },
  );
}
