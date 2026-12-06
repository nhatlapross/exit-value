import type { HistogramBin } from "@/lib/engine/accuracy";

/**
 * Signed-error histogram, two series on one count axis: the model estimate (the point)
 * and the naive paper value (the context, in gray). Hover or focus a bin for the counts;
 * the same numbers are in the table below the chart.
 */
const SERIES = [
  { key: "model", label: "Estimate from CoinGecko pool data", color: "#1b6fb0" },
  { key: "paper", label: "Paper value (price × balance)", color: "#8f8672" },
] as const;

const PLOT_PX = 200;

/** Smallest "nice" axis maximum at or above n whose half is a whole number. */
function niceMax(n: number): number {
  if (n <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(n));
  for (const m of [1, 2, 4, 6, 8, 10]) if (m * pow >= n) return m * pow;
  return 10 * pow;
}

export function ErrorHistogram({ bins, total }: { bins: HistogramBin[]; total: number }) {
  const max = niceMax(Math.max(1, ...bins.flatMap((b) => [b.model, b.paper])));
  const ticks = [max, max / 2, 0];
  const share = (n: number) => (total > 0 ? `${((n / total) * 100).toFixed(0)}%` : "—");
  const tallest = bins.reduce((best, b) => (b.model > best.model ? b : best), bins[0]);

  return (
    <div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-2">
        {SERIES.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5" style={{ background: s.color }} />
            {s.label}
          </li>
        ))}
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
                {bins.map((b) => (
                  <div
                    key={b.label}
                    tabIndex={0}
                    aria-label={`${b.label}: estimate ${b.model} positions, paper value ${b.paper} positions`}
                    className="group relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-sm outline-none hover:bg-sheet-2/40 focus-visible:bg-sheet-2/40 focus-visible:ring-1 focus-visible:ring-ink-3"
                  >
                    {SERIES.map((s) => {
                      const n = b[s.key];
                      return (
                        <div key={s.key} className="relative flex h-full w-6 max-w-[24px] items-end">
                          {n > 0 && (
                            <div className="relative w-full rounded-t-[1px] transition group-hover:brightness-90 group-focus-visible:brightness-90" style={{ height: `${(n / max) * 100}%`, minHeight: 2, background: s.color }}>
                              {/* Direct label on the tallest bin only; the rest are in the tooltip and the table. */}
                              {b === tallest && <span className="tabular absolute inset-x-0 -translate-y-full pb-0.5 text-center text-[11px] text-ink-2">{n}</span>}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div
                      role="tooltip"
                      className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 w-52 -translate-x-1/2 border border-ink bg-sheet p-2.5 hidden text-left text-xs shadow-[3px_3px_0_rgb(23_20_15/0.18)] group-hover:block group-focus-visible:block"
                    >
                      <p className="text-ink-2">Error {b.label}</p>
                      {SERIES.map((s) => (
                        <p key={s.key} className="mt-1 flex items-center gap-2">
                          <span className="inline-block h-0.5 w-3 rounded-full" style={{ background: s.color }} />
                          <span className="tabular font-semibold text-ink">
                            {b[s.key]} ({share(b[s.key])})
                          </span>
                          <span className="text-ink-2">{s.key === "model" ? "estimate" : "paper value"}</span>
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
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
            {bins.map((b) => (
              <tr key={b.label} className="border-b border-rule">
                <td className="py-1.5">{b.label}</td>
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
