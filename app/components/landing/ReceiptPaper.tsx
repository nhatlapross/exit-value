import type { CSSProperties } from "react";
import { shortAddress } from "@/lib/address";
import { pct, usd } from "@/lib/format";

/** The recorded report the landing page prints (data/landing-sample.json, scripts/landing-snapshot.ts). */
export interface LandingSample {
  address: string;
  fetchedAt: string;
  totals: { paperValue: number; exitValue: number; haircut: number };
  tokenCount: number;
  lines: { symbol: string; paperValue: number; exitValue: number }[];
  others: { count: number; paperValue: number; exitValue: number };
}

const plain = (n: number) => Math.round(n).toLocaleString("en-US");

/** The lines of the receipt: the largest holdings, then everything else as one line. */
export const receiptRows = (sample: LandingSample) => [
  ...sample.lines.map((l) => ({ label: l.symbol, paper: l.paperValue, exit: l.exitValue })),
  { label: `${sample.others.count} other tokens`, paper: sample.others.paperValue, exit: sample.others.exitValue },
];

/**
 * The paper itself. Every measure is in em, so the font size of the parent sets its size.
 * With the defaults it is the finished receipt; the landing scene passes how far each line has
 * been settled while it prints.
 */
export function ReceiptPaper({
  sample,
  settled = () => 1,
  totalsDone = true,
  stamp = 1,
  className = "",
  style,
}: {
  sample: LandingSample;
  /** How far line i has been settled, 0 to 1: its paper figure is struck and its exit figure shown. */
  settled?: (i: number) => number;
  totalsDone?: boolean;
  /** How far the stamp has come down, 0 to 1. */
  stamp?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const rows = receiptRows(sample);
  const recorded = new Date(sample.fetchedAt);
  const when = `${recorded.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })} ${recorded.toISOString().slice(11, 16)} UTC`;
  return (
    <div className={`tear-top sheet relative px-[1.6em] pb-[1.4em] pt-[2em] ${className}`} style={style}>
      <header className="text-center">
        <p className="font-display text-[2em] leading-none text-ink">Exit Value</p>
        <p className="label mt-[0.8em] !text-[0.72em] text-ink-3">Wallet {shortAddress(sample.address)}</p>
        <p className="label mt-[0.3em] !text-[0.72em] text-ink-3">{when}</p>
        <p className="label mt-[0.3em] !text-[0.72em] text-ink-3">{sample.tokenCount} priced tokens</p>
      </header>
      <hr className="rule-dashed my-[1em]" />
      <table className="w-full text-[0.95em]">
        <thead>
          <tr className="label !text-[0.72em] text-ink-3">
            <th className="pb-[0.5em] text-left font-medium">Item</th>
            <th className="pb-[0.5em] text-right font-medium">Paper</th>
            <th className="pb-[0.5em] text-right font-medium">Exit</th>
          </tr>
        </thead>
        <tbody className="tabular">
          {rows.map((r, i) => {
            const cut = r.exit < r.paper && settled(i) > 0;
            return (
              <tr key={r.label} className="leading-[2em]">
                <td className="max-w-[9em] truncate text-left font-medium text-ink">{r.label}</td>
                <td className={`text-right ${cut ? "text-ink-3 line-through decoration-loss decoration-[1.5px]" : "text-ink"}`}>{plain(r.paper)}</td>
                <td className="text-right font-medium text-ink" style={{ opacity: settled(i) }}>
                  {plain(r.exit)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <hr className="rule-dashed my-[1em]" />
      <dl className="tabular space-y-[0.4em]">
        <div className="flex items-baseline justify-between">
          <dt className="label !text-[0.72em] text-ink-3">Paper value</dt>
          <dd className={totalsDone ? "text-ink-3 line-through decoration-loss decoration-2" : "text-ink"}>{usd(sample.totals.paperValue)}</dd>
        </div>
        <div className="flex items-baseline justify-between">
          <dt className="label !text-[0.72em] text-ink">Exit value</dt>
          <dd className="text-[1.7em] font-semibold leading-none text-ink">{usd(sample.totals.exitValue)}</dd>
        </div>
        <div className="flex items-baseline justify-between text-loss">
          <dt className="label !text-[0.72em]">Haircut</dt>
          <dd className="font-semibold">
            −{usd(sample.totals.paperValue - sample.totals.exitValue)} ({pct(sample.totals.haircut)})
          </dd>
        </div>
      </dl>
      {/* A clear strip of paper, so the stamp lands on nothing. */}
      <div aria-hidden="true" className="flex h-[4.6em] items-center justify-center">
        <span className="stamp text-[1.05em] text-loss" style={{ opacity: stamp * 0.92, transform: `rotate(-6deg) scale(${1 + (1 - stamp) * 0.9})` }}>
          −{pct(sample.totals.haircut)} at the exit
        </span>
      </div>
      <hr className="rule-dashed mb-[1em]" />
      <div
        aria-hidden="true"
        className="mx-auto h-[2.2em] w-[70%]"
        style={{ backgroundImage: "repeating-linear-gradient(90deg, var(--color-ink) 0 2px, transparent 2px 5px, var(--color-ink) 5px 6px, transparent 6px 10px, var(--color-ink) 10px 13px, transparent 13px 15px)" }}
      />
      <p className="label mt-[0.8em] text-center !text-[0.68em] text-ink-3">Data by CoinGecko API</p>
    </div>
  );
}
