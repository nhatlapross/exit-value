"use client";

import { motion } from "motion/react";
import Link from "next/link";
import { pct, signedPct, utc } from "@/lib/format";
import { bestOrder, type PartQuote } from "@/lib/engine/partial";
import type { QuoteResponse, TokenReport, WalletReport } from "@/lib/report-types";
import { ReceiptShimmer, ThermalDots } from "./LoadingPrimitives";
import { SwapRouteDiagram } from "./report/SwapRouteDiagram";
import { TokenIcon } from "./TokenIcon";
import { Card, Usd } from "./ui";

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
    <Card className="mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 pt-3.5">
        <h2 className="font-display text-xl leading-tight">Estimate vs live quote</h2>
        <div className="flex items-baseline gap-2 text-right">
          <p className="text-[10.5px] uppercase tracking-wider text-ink-3">Median abs error</p>
          <p className={`tabular text-lg font-semibold ${medianError === null ? "text-ink-3" : medianError > 0.2 ? "text-loss" : "text-ink"}`}>
            {medianError === null ? (quoting ? <ThermalDots className="text-gain" /> : "—") : pct(medianError)}
          </p>
        </div>
      </div>
      {medianError !== null && medianError > 0.2 && (
        <p className="mx-4 mt-2.5 rounded-[3px] border border-loss/30 bg-loss-wash px-3 py-1.5 text-xs text-loss">
          Model error &gt; 20% on this wallet — totals use live quotes where available.
        </p>
      )}
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[660px] text-[13px]">
          <thead>
            <tr className="whitespace-nowrap border-y border-rule text-left text-[10.5px] uppercase tracking-wider text-ink-3">
              <th className="py-1.5 pl-4 pr-2.5 font-medium">Token</th>
              <th className="px-2.5 py-1.5 text-right font-medium">Paper</th>
              <th className="px-2.5 py-1.5 text-right font-medium">Estimate</th>
              <th className="px-2.5 py-1.5 text-right font-medium">Live quote</th>
              <th className="px-2.5 py-1.5 text-right font-medium">Error</th>
              <th className="px-2.5 py-1.5 text-right font-medium">Jupiter impact</th>
              <th className="py-1.5 pl-2.5 pr-4 font-medium">Route</th>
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
                  <td className="py-1.5 pl-4 pr-2.5 font-medium">
                    <span className="flex items-center gap-2">
                      <TokenIcon src={t?.image} symbol={c.symbol} size={18} />
                      {c.symbol}
                    </span>
                  </td>
                  <td className="tabular px-2.5 py-1.5 text-right text-ink-2">
                    <Usd value={t?.paperValue} compact />
                  </td>
                  <td className="tabular px-2.5 py-1.5 text-right text-ink-2">
                    {c.estimate > 0 ? <Usd value={c.estimate} compact /> : <span className="text-ink-3" title="No active pool data; live quote decides.">—</span>}
                  </td>
                  <td className="tabular px-2.5 py-1.5 text-right font-medium" title={q ? `Fetched ${utc(q.source.fetchedAt)}` : undefined}>
                    {!q ? (
                      quoting ? (
                        <ReceiptShimmer className="ml-auto h-4 w-16" />
                      ) : (
                        <span className="text-ink-3">—</span>
                      )
                    ) : q.status === "ok" ? (
                      <motion.span initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} className="inline-block">
                        <Usd value={q.quoteUsd} compact className="text-gain" />
                      </motion.span>
                    ) : q.status === "no_route" ? (
                      <motion.span initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }} className="text-warn">
                        No route
                      </motion.span>
                    ) : null}
                    {part && (
                      <span className="block text-[11px] font-normal text-warn" title="Best single partial order.">
                        {pct(part.fraction, 0)}: <Usd value={part.usd} compact />
                      </span>
                    )}
                    {!q || q.status === "ok" || q.status === "no_route" ? null : (
                      <span className="text-ink-3" title={q.message}>
                        Unavailable
                      </span>
                    )}
                  </td>
                  <td className={`tabular px-2.5 py-1.5 text-right ${error === null ? "text-ink-3" : Math.abs(error) > 0.2 ? "text-loss" : "text-ink-2"}`}>
                    {error === null ? "—" : signedPct(error)}
                  </td>
                  <td className="tabular px-2.5 py-1.5 text-right text-ink-2">{q?.priceImpactPct == null ? "—" : `${q.priceImpactPct.toFixed(2)}%`}</td>
                  <td className="py-1.5 pl-2.5 pr-4 text-xs">
                    <SwapRouteDiagram route={q?.route} status={q?.status} compact />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-4 py-2 font-mono text-[10.5px] text-ink-3">
        Jupiter USDC quotes (incl. {quotes[candidates[0].address]?.feeBps ?? 10} bps fee) · Error = (est − quote) ÷ quote.{" "}
        <Link href="/accuracy" className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-ink">
          Accuracy study →
        </Link>
      </p>
    </Card>
  );
}
