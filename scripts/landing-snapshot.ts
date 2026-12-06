/**
 * Records the receipt shown on the landing page: one real report of a sample wallet, as the app
 * returned it, cut down to what the page prints. The landing page shows a recorded receipt with
 * its date so that opening it costs no API call; nothing on it is made up.
 *
 * Usage: npm run script scripts/landing-snapshot.ts <appUrl> [wallet] [out.json]
 */
import { writeFileSync } from "node:fs";
import type { WalletReport } from "../lib/report-types";

const base = process.argv[2] ?? "http://localhost:3000";
const wallet = process.argv[3] ?? "HhmZp65YmWSddyumkFcHDzaykYKCDeLMTSwJqnw9sbtH";
const out = process.argv[4] ?? "data/landing-sample.json";
/** Lines printed one by one; the rest of the wallet is one line, so the totals still add up. */
const LINES = 8;

async function main() {
  const res = await fetch(`${base}/api/wallet/${wallet}`);
  if (!res.ok) throw new Error(`report failed: HTTP ${res.status}`);
  const r = (await res.json()) as WalletReport;
  const priced = r.tokens.filter((t) => t.paperValue > 0).sort((a, b) => b.paperValue - a.paperValue);
  const shown = priced.slice(0, LINES);
  const rest = priced.slice(LINES);
  const sum = (list: typeof priced, pick: (t: (typeof priced)[number]) => number) => list.reduce((total, t) => total + pick(t), 0);
  const snapshot = {
    note: "A real report of this wallet from the app's /api/wallet endpoint (CoinGecko data, model estimates before live quotes), recorded at fetchedAt. Regenerate with scripts/landing-snapshot.ts.",
    address: r.address,
    fetchedAt: r.fetchedAt,
    totals: { paperValue: r.totals.paperValue, exitValue: r.totals.exitValue, haircut: r.totals.haircut },
    tokenCount: priced.length,
    lines: shown.map((t) => ({ symbol: t.symbol, paperValue: t.paperValue, exitValue: t.exitValue, level: t.level })),
    others: { count: rest.length, paperValue: sum(rest, (t) => t.paperValue), exitValue: sum(rest, (t) => t.exitValue) },
  };
  const printed = sum(shown, (t) => t.paperValue) + snapshot.others.paperValue;
  if (Math.abs(printed - r.totals.paperValue) > 0.01 * Math.max(1, r.totals.paperValue)) throw new Error(`lines add up to ${printed}, report says ${r.totals.paperValue}`);
  writeFileSync(out, JSON.stringify(snapshot, null, 2) + "\n");
  console.log(`saved ${out}: ${shown.map((t) => t.symbol).join(", ")} and ${rest.length} more; paper ${r.totals.paperValue.toFixed(2)}, exit ${r.totals.exitValue.toFixed(2)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
