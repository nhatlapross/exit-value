import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { isSolanaAddress, shortAddress } from "@/lib/address";
import { usd } from "@/lib/format";
import { buildReport } from "@/lib/server/report";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
export const alt = "Paper value vs exit value of a Solana wallet";

export default async function Image({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  await connection();
  let paper = "—";
  let exit = "—";
  let haircut = "";
  let ratio = 0;
  if (isSolanaAddress(address)) {
    try {
      const r = await buildReport(address);
      paper = usd(r.totals.paperValue);
      exit = usd(r.totals.exitValue);
      haircut = `${(r.totals.haircut * 100).toFixed(1)}% haircut`;
      ratio = r.totals.paperValue > 0 ? Math.min(1, r.totals.exitValue / r.totals.paperValue) : 0;
    } catch {
      // Fall back to an image without numbers.
    }
  }

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#09090b", color: "#f4f4f5", padding: "64px 72px", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28 }}>
          <span style={{ color: "#34d399", fontWeight: 700, letterSpacing: 2 }}>EXIT VALUE</span>
          <span style={{ color: "#71717a" }}>Wallet {shortAddress(address)}</span>
        </div>
        <div style={{ display: "flex", marginTop: 70, gap: 60 }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <span style={{ fontSize: 28, color: "#a1a1aa", textTransform: "uppercase", letterSpacing: 3 }}>Paper value</span>
            <span style={{ fontSize: 96, fontWeight: 700, marginTop: 8 }}>{paper}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <span style={{ fontSize: 28, color: "#a1a1aa", textTransform: "uppercase", letterSpacing: 3 }}>Exit value</span>
            <span style={{ fontSize: 96, fontWeight: 700, marginTop: 8, color: "#6ee7b7" }}>{exit}</span>
          </div>
        </div>
        <div style={{ display: "flex", marginTop: 48, height: 24, width: "100%", borderRadius: 12, background: "rgba(244,63,94,0.3)" }}>
          <div style={{ display: "flex", width: `${ratio * 100}%`, height: 24, borderRadius: 12, background: "#34d399" }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "auto", fontSize: 26, color: "#71717a" }}>
          <span style={{ color: "#fda4af" }}>{haircut}</span>
          <span>Data by CoinGecko API</span>
        </div>
      </div>
    ),
    size,
  );
}
