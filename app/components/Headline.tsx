import type { ConfidenceLevel, WalletTotals } from "@/lib/engine/types";
import { haircutPct, pct, usd } from "@/lib/format";
import { Card } from "./ui";

const ORDER: { level: ConfidenceLevel; label: string; cls: string }[] = [
  { level: "live", label: "live quote", cls: "bg-gain" },
  { level: "pool", label: "pool-level estimate", cls: "bg-note" },
  { level: "estimated", label: "estimate", cls: "bg-warn" },
  { level: "base", label: "SOL / USDC / USDT", cls: "bg-rule-2" },
];

export function Headline({
  totals,
  quoting,
  quotingParts = false,
  quotesDone,
  quotesTotal,
}: {
  totals: WalletTotals;
  quoting: boolean;
  /** True while parts of the balance are being quoted for positions whose full balance sold badly. */
  quotingParts?: boolean;
  quotesDone: number;
  quotesTotal: number;
}) {
  const ratio = totals.paperValue > 0 ? Math.min(1, totals.exitValue / totals.paperValue) : 0;
  const lost = totals.paperValue - totals.exitValue;
  return (
    <Card className="mt-6 p-5 sm:p-8">
      <div className="grid gap-6 sm:grid-cols-2 sm:gap-10">
        <div>
          <p className="label text-ink-3">Paper value</p>
          <p className={`tabular mt-2 text-4xl font-medium text-ink-3 sm:text-5xl ${lost > 0 ? "line-through decoration-loss decoration-2" : ""}`}>{usd(totals.paperValue)}</p>
          <p className="mt-1 text-sm text-ink-3">
            Price × balance, the number wallets show{totals.unpricedCount > 0 ? `. ${totals.unpricedCount} token${totals.unpricedCount === 1 ? "" : "s"} without a price left out` : ""}
          </p>
        </div>
        <div>
          <p className="label text-ink-3">Exit value</p>
          <p className="tabular mt-2 text-4xl font-semibold text-ink sm:text-5xl">{usd(totals.exitValue)}</p>
          {lost >= 0 ? (
            <p className="mt-1 text-sm text-ink-2">
              <span className="tabular font-semibold text-loss">−{usd(lost)}</span> ({pct(totals.haircut)} haircut) if you sold everything now
            </p>
          ) : (
            <p className="mt-1 text-sm text-ink-2">
              <span className="tabular font-medium text-note">+{usd(-lost)}</span> ({haircutPct(totals.haircut)}) above paper value: for some tokens Jupiter quotes more than CoinGecko&apos;s price, which is likely lagging
            </p>
          )}
        </div>
      </div>

      <hr className="rule-dashed mt-7" />
      <div className="mt-6" aria-hidden="true">
        {/* What sells, in ink; what is lost, hatched in red. */}
        <div
          className="h-3 w-full overflow-hidden border border-ink"
          style={{ backgroundImage: "repeating-linear-gradient(135deg, var(--color-loss) 0 1.5px, transparent 1.5px 6px)" }}
        >
          <div className="h-full bg-ink transition-[width] duration-700" style={{ width: `${ratio * 100}%` }} />
        </div>
      </div>

      <div className="mt-5">
        <p className="text-xs text-ink-3">
          Where the exit value comes from
          {quoting && (
            <span className="ml-2 font-mono text-gain">
              {quotingParts ? "Checking whether parts of the hardest positions sell better…" : `Fetching live quotes ${quotesDone}/${quotesTotal}…`}
            </span>
          )}
        </p>
        <div className="mt-2 flex h-2 w-full overflow-hidden bg-sheet-2">
          {ORDER.map((o) => (
            <div key={o.level} className={`${o.cls} h-full transition-[width] duration-700`} style={{ width: `${(totals.shareByLevel[o.level] ?? 0) * 100}%` }} />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
          {ORDER.map((o) => (
            <li key={o.level} className="flex items-center gap-1.5">
              <span className={`inline-block h-2 w-2 ${o.cls}`} />
              <span className="tabular">{pct(totals.shareByLevel[o.level] ?? 0, 0)}</span> {o.label}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
