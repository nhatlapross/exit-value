import type { HistogramBin } from "@/lib/engine/accuracy";
import { usd } from "@/lib/format";

/**
 * Signed-error histogram, two series on one count axis: the model estimate (the point)
 * and the naive paper value (the context, in muted rule tone). Hover or focus a bin for the counts;
 * the same numbers are in the table below the chart.
 */
const SERIES = [
  { key: "model", label: "Estimate from CoinGecko pool data", barClass: "bg-note" },
  { key: "paper", label: "Paper value (price × balance)", barClass: "bg-rule-2" },
] as const;

const PLOT_PX = 200;

/** Smallest "nice" axis maximum at or above n whose half is a whole number. */
function niceMax(n: number): number {
  if (n <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 4, 6, 8, 10]) if (m * pow >= n) return m * pow;
  return 10 * pow;
}

/** Keep edge-bin tooltips inside the chart bounds horizontally. */
function tooltipAlign(index: number, count: number): string {
  if (index <= 1) return "left-0";
  if (index >= count - 2) return "right-0";
  return "left-1/2 -translate-x-1/2";
}

export function ErrorHistogram({
  bins,
  total,
  quotedAtZero = 0,
  quotedAtZeroUsd,
}: {
  bins: HistogramBin[];
  total: number;
  /** Quoted positions the model declined to value ($0, −100% error), all of which sit in bins[0]. */
  quotedAtZero?: number;
  /** Total Jupiter quote USD for those declined positions, for tooltip context. */
  quotedAtZeroUsd?: number;
}) {
  const max = niceMax(Math.max(1, ...bins.flatMap((b) => [b.model, b.paper])));
  const ticks = [max, max / 2, 0];
  const share = (n: number) => (total > 0 ? `${((n / total) * 100).toFixed(0)}%` : "—");
  const tallest = bins.reduce((best, b) => (b.model > best.model ? b : best), bins[0]);
  const refusedInFirst = bins.length > 0 ? Math.min(bins[0].model, Math.max(0, quotedAtZero)) : 0;

  return (
    <div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-2">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className={`inline-block h-2.5 w-2.5 ${s.barClass}`} />
            {s.label}
          </li>
        ))}
        {refusedInFirst > 0 && (
          <li className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 bg-loss" />
            Declined to value (−100%, counted as $0)
          </li>
        )}
      </ul>

      <div className="mt-2 overflow-x-auto sm:overflow-visible">
        <div className="min-w-[640px] pt-6">
          <div className="flex">
            {/* y axis: number of positions */}
            <div className="tabular relative w-9 shrink-0 text-right text-[11px] text-ink-3" style={{ height: PLOT_PX }}>
              {ticks.map((t, i) => (
                <span key={t} className="absolute right-2 -translate-y-1/2" style={{ top: `${(i / (ticks.length - 1)) * 100}%` }}>
                  {t}
                </span>
              ))}
            </div>
            <div className="relative flex-1" style={{ height: PLOT_PX }}>
              {ticks.map((t, i) => (
                <div key={t} className={`absolute inset-x-0 h-px ${t === 0 ? "bg-rule-2" : "bg-sheet-2"}`} style={{ top: `${(i / (ticks.length - 1)) * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex">
                {bins.map((b, idx) => {
                  const refused = idx === 0 ? refusedInFirst : 0;
                  const valuedMiss = Math.max(0, b.model - refused);
                  const align = tooltipAlign(idx, bins.length);

                  return (
                    <div
                      key={b.label}
                      tabIndex={0}
                      aria-label={
                        refused > 0
                          ? `${b.label}: estimate ${b.model} positions (${valuedMiss} valued misses, ${refused} declined at $0), paper value ${b.paper} positions`
                          : `${b.label}: estimate ${b.model} positions, paper value ${b.paper} positions`
                      }
                      className="group relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-sm outline-none hover:bg-sheet-2/40 focus-visible:bg-sheet-2/40 focus-visible:ring-1 focus-visible:ring-ink-3"
                    >
                      {SERIES.map((s) => {
                        const n = b[s.key];
                        const isSplitModel = s.key === "model" && refused > 0;
                        return (
                          <div key={s.key} className="relative flex h-full w-6 max-w-[24px] items-end">
                            {n > 0 &&
                              (isSplitModel ? (
                                <div
                                  className="relative flex w-full flex-col justify-end overflow-hidden rounded-t-[1px] transition group-hover:brightness-90 group-focus-visible:brightness-90"
                                  style={{ height: `${(n / max) * 100}%`, minHeight: 2 }}
                                >
                                  {valuedMiss > 0 && <div className="w-full bg-note" style={{ height: `${(valuedMiss / n) * 100}%` }} />}
                                  <div className="w-full bg-loss" style={{ height: `${(refused / n) * 100}%`, minHeight: 2 }} />
                                  {b === tallest && <span className="tabular absolute inset-x-0 -translate-y-full pb-0.5 text-center text-[11px] text-ink-2">{n}</span>}
                                </div>
                              ) : (
                                <div
                                  className={`relative w-full rounded-t-[1px] transition group-hover:brightness-90 group-focus-visible:brightness-90 ${s.barClass}`}
                                  style={{ height: `${(n / max) * 100}%`, minHeight: 2 }}
                                >
                                  {/* Direct label on the tallest bin only; the rest are in the tooltip and the table. */}
                                  {b === tallest && <span className="tabular absolute inset-x-0 -translate-y-full pb-0.5 text-center text-[11px] text-ink-2">{n}</span>}
                                </div>
                              ))}
                          </div>
                        );
                      })}
                      {/* On narrow scrollable viewports, keep the tooltip inside the plot so overflow-x-auto never clips it vertically. */}
                      <div
                        role="tooltip"
                        className={`pointer-events-none absolute top-1 z-20 hidden w-56 border border-ink bg-sheet p-2.5 text-left text-xs shadow-[3px_3px_0_rgb(23_20_15/0.18)] group-hover:block group-focus-visible:block sm:bottom-full sm:top-auto sm:mb-1 ${align}`}
                      >
                        <p className="text-ink-2">Error {b.label}</p>
                        {SERIES.map((s) => (
                          <p key={s.key} className="mt-1 flex items-center gap-2">
                            <span className={`inline-block h-1 w-3 shrink-0 ${s.barClass}`} />
                            <span className="tabular font-semibold text-ink">
                              {b[s.key]} ({share(b[s.key])})
                            </span>
                            <span className="text-ink-2">{s.key === "model" ? "estimate" : "paper value"}</span>
                          </p>
                        ))}
                        {refused > 0 && (
                          <div className="mt-1.5 border-t border-dashed border-rule-2 pt-1.5 text-[11px] leading-snug text-ink-2">
                            <p className="flex items-center gap-1.5">
                              <span className="inline-block h-1.5 w-1.5 shrink-0 bg-note" />
                              <span className="tabular font-medium text-ink">{valuedMiss}</span> valued misses (&lt; −50%)
                            </p>
                            <p className="mt-0.5 flex items-center gap-1.5">
                              <span className="inline-block h-1.5 w-1.5 shrink-0 bg-loss" />
                              <span className="tabular font-medium text-ink">{refused}</span> declined at $0 (−100%)
                              {quotedAtZeroUsd !== undefined && quotedAtZeroUsd > 0 && (
                                <span className="text-ink-3">· {usd(quotedAtZeroUsd, { compact: quotedAtZeroUsd >= 100_000 })}</span>
                              )}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          {/* x axis */}
          <div className="ml-9 flex pt-2 text-center text-[11px] text-ink-3">
            {bins.map((b) => (
              <span key={b.label} className="flex-1 whitespace-nowrap">
                {b.label}
              </span>
            ))}
          </div>
          <div className="ml-9 mt-1 flex justify-between text-[11px] text-ink-3">
            <span>← quote paid more than the number</span>
            <span>quote paid less than the number →</span>
          </div>
        </div>
      </div>

      <details className="mt-4 text-xs text-ink-2">
        <summary className="cursor-pointer text-ink-3 hover:text-ink-2">Show as table</summary>
        <table className="mt-2 w-full max-w-md">
          <thead>
            <tr className="border-b border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
              <th className="py-1.5 font-medium">Error</th>
              <th className="py-1.5 text-right font-medium">Estimate</th>
              <th className="py-1.5 text-right font-medium">Paper value</th>
            </tr>
          </thead>
          <tbody>
            {bins.map((b, idx) => (
              <tr key={b.label} className="border-b border-rule">
                <td className="py-1.5">
                  {b.label}
                  {idx === 0 && refusedInFirst > 0 && (
                    <span className="block text-[11px] text-ink-3">
                      {b.model - refusedInFirst} valued misses · {refusedInFirst} declined at $0
                    </span>
                  )}
                </td>
                <td className="tabular py-1.5 text-right text-ink">
                  {b.model} ({share(b.model)})
                </td>
                <td className="tabular py-1.5 text-right">
                  {b.paper} ({share(b.paper)})
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
