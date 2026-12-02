import type { ConfidenceLevel, WalletTotals } from "@/lib/engine/types";
import { pct, usd } from "@/lib/format";
import { Card, Info } from "./ui";

const ORDER: { level: ConfidenceLevel; label: string; cls: string }[] = [
  { level: "live", label: "live quote", cls: "bg-emerald-400" },
  { level: "pool", label: "pool-level estimate", cls: "bg-sky-400" },
  { level: "estimated", label: "estimate", cls: "bg-amber-400" },
  { level: "base", label: "SOL / USDC / USDT", cls: "bg-zinc-400" },
];

export function Headline({ totals, quoting, quotesDone, quotesTotal }: { totals: WalletTotals; quoting: boolean; quotesDone: number; quotesTotal: number }) {
  const ratio = totals.paperValue > 0 ? Math.min(1, totals.exitValue / totals.paperValue) : 0;
  const lost = totals.paperValue - totals.exitValue;
  return (
    <Card className="mt-6 p-5 sm:p-7">
      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
            Paper value
            <Info>
              Sum of <code>value_usd</code> (balance × price) from CoinGecko GET /onchain/wallets/{"{address}"}/balances, for every priced holding. This is what wallets and trackers show.
            </Info>
          </p>
          <p className="tabular mt-2 text-4xl font-semibold tracking-tight text-zinc-100 sm:text-5xl">{usd(totals.paperValue)}</p>
          {totals.unpricedCount > 0 && <p className="mt-1 text-xs text-zinc-500">{totals.unpricedCount} unpriced token(s) excluded</p>}
        </div>
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
            Exit value
            <Info>
              USD received selling every token now, summed token by token. Each token uses the best number available: a live Jupiter quote, else a pool-level estimate, else a wallet-level estimate. See the
              breakdown below.
            </Info>
          </p>
          <p className="tabular mt-2 text-4xl font-semibold tracking-tight text-emerald-300 sm:text-5xl">{usd(totals.exitValue)}</p>
          <p className="mt-1 text-sm text-zinc-400">
            <span className="tabular font-medium text-rose-300">−{usd(lost)}</span> ({pct(totals.haircut)} haircut) if you sold everything now
          </p>
        </div>
      </div>

      <div className="mt-6" aria-hidden="true">
        <div className="h-3 w-full overflow-hidden rounded-full bg-rose-500/25">
          <div className="h-full rounded-full bg-emerald-400 transition-[width] duration-700" style={{ width: `${ratio * 100}%` }} />
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-zinc-500">
          <span>Exit value {pct(ratio)}</span>
          <span>Paper value 100%</span>
        </div>
      </div>

      <div className="mt-5">
        <p className="text-xs text-zinc-500">
          How sure is the exit value?
          <Info>Share of the exit-value total that comes from each source. Live quotes are real Jupiter prices for the full balance; estimates come from the constant-product model.</Info>
          {quoting && (
            <span className="ml-2 text-emerald-400">
              Fetching live quotes {quotesDone}/{quotesTotal}…
            </span>
          )}
        </p>
        <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-zinc-800">
          {ORDER.map((o) => (
            <div key={o.level} className={`${o.cls} h-full transition-[width] duration-700`} style={{ width: `${(totals.shareByLevel[o.level] ?? 0) * 100}%` }} />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-400">
          {ORDER.map((o) => (
            <li key={o.level} className="flex items-center gap-1.5">
              <span className={`inline-block h-2 w-2 rounded-full ${o.cls}`} />
              <span className="tabular">{pct(totals.shareByLevel[o.level] ?? 0, 0)}</span> {o.label}
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
