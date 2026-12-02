import { pct, signedPct, usd, utc } from "@/lib/format";
import type { QuoteResponse, TokenReport, WalletReport } from "@/lib/report-types";
import { Card, Info } from "./ui";

export function QuoteTable({
  candidates,
  quotes,
  quoting,
  medianError,
  tokens,
}: {
  candidates: WalletReport["quoteCandidates"];
  quotes: Record<string, QuoteResponse>;
  quoting: boolean;
  medianError: number | null;
  tokens: TokenReport[];
}) {
  if (candidates.length === 0) return null;
  const byMint = new Map(tokens.map((t) => [t.address, t]));
  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3 px-5 pt-5">
        <div>
          <h2 className="text-base font-semibold">
            Estimate vs live quote
            <Info>
              For the {candidates.length} largest positions, Jupiter GET /swap/v2/order quotes selling the full balance into USDC. Error = (estimate − quote) ÷ quote. Positive means the model was
              too optimistic. The formula is not tuned to match.
            </Info>
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">Is the model right? Checked against real executable prices, one token at a time.</p>
        </div>
        <div className="text-right">
          <p className="text-[11px] uppercase tracking-wider text-zinc-500">Median absolute error</p>
          <p className={`tabular text-2xl font-semibold ${medianError === null ? "text-zinc-500" : medianError > 0.2 ? "text-rose-300" : "text-zinc-100"}`}>
            {medianError === null ? (quoting ? "…" : "—") : pct(medianError)}
          </p>
        </div>
      </div>
      {medianError !== null && medianError > 0.2 && (
        <p className="mx-5 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          The model is off by more than 20% for this wallet. Treat estimates as low confidence; the total uses live quotes where they exist.
        </p>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="whitespace-nowrap border-y border-zinc-800 text-left text-[11px] uppercase tracking-wider text-zinc-500">
              <th className="px-5 py-2 font-medium">Token</th>
              <th className="px-3 py-2 text-right font-medium">Paper</th>
              <th className="px-3 py-2 text-right font-medium">Estimate</th>
              <th className="px-3 py-2 text-right font-medium">Live quote</th>
              <th className="px-3 py-2 text-right font-medium">Error</th>
              <th className="px-3 py-2 text-right font-medium">
                Jupiter impact
                <Info>Jupiter priceImpact for this order, in percent of the input value.</Info>
              </th>
              <th className="px-5 py-2 font-medium">Route</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => {
              const q = quotes[c.address];
              const t = byMint.get(c.address);
              return (
                <tr key={c.address} className="border-b border-zinc-800/70">
                  <td className="px-5 py-2.5 font-medium">{c.symbol}</td>
                  <td className="tabular px-3 py-2.5 text-right text-zinc-400">{usd(t?.paperValue)}</td>
                  <td className="tabular px-3 py-2.5 text-right text-zinc-300">{usd(c.estimate)}</td>
                  <td className="tabular px-3 py-2.5 text-right font-medium" title={q ? `Fetched ${utc(q.source.fetchedAt)}` : undefined}>
                    {!q ? (
                      <span className="text-zinc-600">{quoting ? "…" : "—"}</span>
                    ) : q.status === "ok" ? (
                      <span className="text-emerald-300">{usd(q.quoteUsd)}</span>
                    ) : q.status === "no_route" ? (
                      <span className="text-amber-300">No route</span>
                    ) : (
                      <span className="text-zinc-500" title={q.message}>
                        Unavailable
                      </span>
                    )}
                  </td>
                  <td className={`tabular px-3 py-2.5 text-right ${q?.error == null ? "text-zinc-600" : Math.abs(q.error) > 0.2 ? "text-rose-300" : "text-zinc-300"}`}>
                    {q?.error == null ? "—" : signedPct(q.error)}
                  </td>
                  <td className="tabular px-3 py-2.5 text-right text-zinc-400">{q?.priceImpactPct == null ? "—" : `${q.priceImpactPct.toFixed(2)}%`}</td>
                  <td className="max-w-[220px] truncate px-5 py-2.5 text-xs text-zinc-500" title={q?.route.join(" → ")}>
                    {q?.route.join(" → ") || ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-3 text-xs text-zinc-500">
        Quotes by Jupiter Swap API V2, no wallet needed. Jupiter&apos;s own fee ({quotes[candidates[0].address]?.feeBps ?? 10} bps on these quotes) is included in the quote but not in the model.
      </p>
    </Card>
  );
}
