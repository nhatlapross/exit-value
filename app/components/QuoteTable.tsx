import Link from "next/link";
import { pct, signedPct, usd, utc } from "@/lib/format";
import { bestOrder, type PartQuote } from "@/lib/engine/partial";
import type { QuoteResponse, TokenReport, WalletReport } from "@/lib/report-types";
import { TokenIcon } from "./TokenIcon";
import { Card } from "./ui";

export function QuoteTable({
  candidates,
  quotes,
  parts,
  quoting,
  errors,
  medianError,
  tokens,
}: {
  candidates: WalletReport["quoteCandidates"];
  quotes: Record<string, QuoteResponse>;
  parts: Record<string, PartQuote[]>;
  quoting: boolean;
  /** (estimate − quote) ÷ quote by token address, for the estimates shown here. */
  errors: Record<string, number>;
  medianError: number | null;
  tokens: TokenReport[];
}) {
  if (candidates.length === 0) return null;
  const byMint = new Map(tokens.map((t) => [t.address, t]));
  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-3 px-5 pt-5">
        <div>
          <h2 className="font-display text-2xl leading-tight">Estimate vs live quote</h2>
          <p className="mt-0.5 text-xs text-ink-3">Is the model right? Checked against real executable prices, one token at a time.</p>
        </div>
        <div className="text-right">
          <p className="text-[11px] uppercase tracking-wider text-ink-3">Median absolute error</p>
          <p className={`tabular text-2xl font-semibold ${medianError === null ? "text-ink-3" : medianError > 0.2 ? "text-loss" : "text-ink"}`}>
            {medianError === null ? (quoting ? "…" : "—") : pct(medianError)}
          </p>
        </div>
      </div>
      {medianError !== null && medianError > 0.2 && (
        <p className="mx-5 mt-3 rounded-[3px] border border-loss/30 bg-loss-wash px-3 py-2 text-xs text-loss">
          The model is off by more than 20% for this wallet. Treat estimates as low confidence; the total uses live quotes where they exist.
        </p>
      )}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
              <th className="px-5 py-2 font-medium">Token</th>
              <th className="px-3 py-2 text-right font-medium">Paper</th>
              <th className="px-3 py-2 text-right font-medium">Estimate</th>
              <th className="px-3 py-2 text-right font-medium">Live quote</th>
              <th className="px-3 py-2 text-right font-medium">Error</th>
              <th className="px-3 py-2 text-right font-medium">Jupiter impact</th>
              <th className="px-5 py-2 font-medium">Route</th>
            </tr>
          </thead>
          <tbody>
            {candidates.map((c) => {
              const q = quotes[c.address];
              const t = byMint.get(c.address);
              const best = q ? bestOrder(q.status === "ok" ? q.quoteUsd : null, parts[c.address]) : null;
              const part = best && best.fraction < 1 ? best : null;
              const error = errors[c.address] ?? null;
              return (
                <tr key={c.address} className="border-b border-rule">
                  <td className="px-5 py-2.5 font-medium">
                    <span className="flex items-center gap-2.5">
                      <TokenIcon src={t?.image} symbol={c.symbol} size={20} />
                      {c.symbol}
                    </span>
                  </td>
                  <td className="tabular px-3 py-2.5 text-right text-ink-2">{usd(t?.paperValue)}</td>
                  <td className="tabular px-3 py-2.5 text-right text-ink-2">
                    {c.estimate > 0 ? usd(c.estimate) : <span className="text-ink-3" title="The model does not value this token (its pools have not traded recently, or there is no liquidity data). The live quote decides.">Not estimated</span>}
                  </td>
                  <td className="tabular px-3 py-2.5 text-right font-medium" title={q ? `Fetched ${utc(q.source.fetchedAt)}` : undefined}>
                    {!q ? (
                      <span className="text-ink-3">{quoting ? "…" : "—"}</span>
                    ) : q.status === "ok" ? (
                      <span className="text-gain">{usd(q.quoteUsd)}</span>
                    ) : q.status === "no_route" ? (
                      <span className="text-warn">No route</span>
                    ) : null}
                    {part && (
                      <span className="block text-xs font-normal text-warn" title="A part of the balance pays at least as much as all of it. The exit value counts this one order.">
                        {pct(part.fraction, 0)} of it: {usd(part.usd)}
                      </span>
                    )}
                    {!q || q.status === "ok" || q.status === "no_route" ? null : (
                      <span className="text-ink-3" title={q.message}>
                        Unavailable
                      </span>
                    )}
                  </td>
                  <td className={`tabular px-3 py-2.5 text-right ${error === null ? "text-ink-3" : Math.abs(error) > 0.2 ? "text-loss" : "text-ink-2"}`}>
                    {error === null ? "—" : signedPct(error)}
                  </td>
                  <td className="tabular px-3 py-2.5 text-right text-ink-2">{q?.priceImpactPct == null ? "—" : `${q.priceImpactPct.toFixed(2)}%`}</td>
                  <td className="max-w-[220px] truncate px-5 py-2.5 text-xs text-ink-3" title={q?.route.join(" → ")}>
                    {q?.route.join(" → ") || ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-3 text-xs leading-relaxed text-ink-3">
        Jupiter Swap API V2 quotes for selling the full balance into USDC, no wallet needed: the largest positions, smaller ones worth at least 1% of the exit value, and tokens whose pools did
        not trade in 24 hours. Error is (estimate − quote) ÷ quote; above zero, the model was too optimistic. Jupiter&apos;s own fee ({quotes[candidates[0].address]?.feeBps ?? 10} bps on these
        quotes) is in the quote but not in the model.{" "}
        <Link href="/accuracy" className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-ink">
          How the estimate did across many wallets
        </Link>
      </p>
    </Card>
  );
}
