import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { isSolanaAddress, shortAddress } from "@/lib/address";
import { usd } from "@/lib/format";
import { buildReport } from "@/lib/server/report";
import { Mark } from "../../components/Mark";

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

  // The receipt: paper, ink, and one red for what is lost.
  const ink = "#17140f";
  const faded = "#6b6456";
  const loss = "#b92c18";
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#f3efe6", color: ink, padding: "60px 72px", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28 }}>
          <div style={{ display: "flex", alignItems: "center" }}>
            <Mark size={44} />
            <span style={{ fontWeight: 700, letterSpacing: 2, marginLeft: 14 }}>EXIT VALUE</span>
          </div>
          <span style={{ color: faded }}>Wallet {shortAddress(address)}</span>
        </div>
        <div style={{ display: "flex", marginTop: 64, gap: 60 }}>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <span style={{ fontSize: 26, color: faded, textTransform: "uppercase", letterSpacing: 4 }}>Paper value</span>
            <div style={{ display: "flex", position: "relative", marginTop: 8, alignSelf: "flex-start" }}>
              <span style={{ fontSize: 92, fontWeight: 700, color: faded }}>{paper}</span>
              {ratio < 1 && haircut !== "" && <div style={{ display: "flex", position: "absolute", left: -8, right: -8, top: "52%", height: 6, background: loss }} />}
            </div>
          </div>
          <div style={{ display: "flex", flexDirection: "column", flex: 1 }}>
            <span style={{ fontSize: 26, color: ink, textTransform: "uppercase", letterSpacing: 4 }}>Exit value</span>
            <span style={{ fontSize: 92, fontWeight: 700, marginTop: 8 }}>{exit}</span>
          </div>
        </div>
        <div style={{ display: "flex", marginTop: 44, height: 24, width: "100%", border: `2px solid ${ink}`, background: loss }}>
          <div style={{ display: "flex", width: `${ratio * 100}%`, height: 20, background: ink }} />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: "auto", paddingTop: 22, borderTop: "2px dashed #b9b09c", fontSize: 26, color: faded }}>
          <span style={{ color: loss, fontWeight: 700 }}>{haircut}</span>
          <span>Data by CoinGecko API</span>
        </div>
      </div>
    ),
    size,
  );
}
