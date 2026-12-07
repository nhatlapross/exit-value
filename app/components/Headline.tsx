"use client";

import { AnimatePresence, motion } from "motion/react";
import type { ConfidenceLevel, WalletTotals } from "@/lib/engine/types";
import { haircutPct, pct, usd } from "@/lib/format";
import type { TokenReport } from "@/lib/report-types";
import { ThermalDots } from "./LoadingPrimitives";
import { InfoTip } from "./report/InfoTip";
import { Card, Usd } from "./ui";

const ORDER: { level: ConfidenceLevel; label: string; cls: string }[] = [
  { level: "live", label: "Live", cls: "bg-gain" },
  { level: "pool", label: "Pool", cls: "bg-note" },
  { level: "estimated", label: "Est.", cls: "bg-warn" },
  { level: "base", label: "Base", cls: "bg-rule-2" },
];

function isTrappedToken(t: TokenReport): boolean {
  if (t.paperValue <= 0) return false;
  if (t.exitValue <= 0 || t.level === "none") return true;
  const hasSevereNoRoute = t.flags.some((f) => f.code === "no_route" || f.code === "no_liquidity");
  return hasSevereNoRoute && t.exitValue < t.paperValue * 0.01;
}

export function Headline({
  totals,
  tokens = [],
  quoting,
  quotingParts = false,
  quotesDone,
  quotesTotal,
  onInspectToken,
  onPlanToken,
}: {
  totals: WalletTotals;
  tokens?: TokenReport[];
  quoting: boolean;
  /** True while parts of the balance are being quoted for positions whose full balance sold badly. */
  quotingParts?: boolean;
  quotesDone: number;
  quotesTotal: number;
  onInspectToken?: (mint: string) => void;
  onPlanToken?: (mint: string) => void;
}) {
  const lost = totals.paperValue - totals.exitValue;

  // Separate trapped / no-route losses from slippage / thin-pool losses.
  let trappedLoss = 0;
  let trappedCount = 0;
  let slippageLoss = 0;
  let slippageCount = 0;
  let positiveSpread = 0;

  for (const t of tokens) {
    const diff = t.paperValue - t.exitValue;
    if (diff > 0.005) {
      if (isTrappedToken(t)) {
        trappedLoss += diff;
        trappedCount += 1;
      } else {
        slippageLoss += diff;
        slippageCount += 1;
      }
    } else if (diff < -0.005) {
      positiveSpread += -diff;
    }
  }

  // Largest bleeding or flagged position for the actionable callout.
  const topBleeder =
    tokens.find((t) => t.paperValue - t.exitValue > 1 && (t.haircut > 0.1 || t.flags.length > 0)) ??
    tokens.find((t) => t.flags.some((f) => f.severity === "danger" || f.severity === "warn") && t.paperValue > 1) ??
    null;

  const topBleederPlannable =
    !!topBleeder &&
    topBleeder.level !== "base" &&
    topBleeder.level !== "none" &&
    topBleeder.depthUsd !== null &&
    (topBleeder.volume24hUsd ?? 0) > 0;

  // Bar proportions relative to paperValue (or paperValue + positiveSpread if exit > paper).
  const denom = Math.max(totals.paperValue, totals.exitValue, 1e-9);
  const exitWidth = Math.max(0, Math.min(100, (totals.exitValue / denom) * 100));
  const slippageWidth = Math.max(0, Math.min(100 - exitWidth, (slippageLoss / denom) * 100));
  const trappedWidth = Math.max(0, Math.min(100 - exitWidth - slippageWidth, (trappedLoss / denom) * 100));

  const showWaterfall = tokens.length > 0 && (trappedLoss > 0.01 || slippageLoss > 0.01);
  const recoverable = totals.paperValue > 0 ? totals.exitValue / totals.paperValue : 0;

  return (
    <Card className="mt-4 p-4 sm:p-5">
      <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
        <div>
          <p className="label text-ink-3">Paper value</p>
          <p className={`tabular mt-1 text-2xl font-medium text-ink-3 sm:text-3xl lg:text-4xl ${lost > 0 ? "line-through decoration-loss decoration-2" : ""}`}>
            {usd(totals.paperValue)}
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink-3">
            {tokens.length} priced{totals.unpricedCount > 0 ? ` · ${totals.unpricedCount} unpriced` : ""}
          </p>
        </div>

        <div>
          <p className="label text-ink-3">
            Exit value
            <InfoTip label="Exit value" term="exitValue" align="left" />
          </p>
          <p className="tabular mt-1 text-2xl font-semibold text-ink sm:text-3xl lg:text-4xl">{usd(totals.exitValue)}</p>
          <p className="mt-1 font-mono text-[11px] text-ink-3">Net USDC now</p>
        </div>

        <div className="lg:border-l lg:border-rule lg:pl-6">
          <p className="label text-ink-3">
            Haircut
            <InfoTip label="Haircut" term="haircut" />
          </p>
          <p className={`tabular mt-1 text-2xl font-semibold sm:text-3xl lg:text-4xl ${lost > 0 ? "text-loss" : lost < 0 ? "text-note" : "text-ink"}`}>
            {lost > 0 ? `−${pct(totals.haircut)}` : haircutPct(totals.haircut)}
          </p>
          <p className={`tabular mt-1 font-mono text-[11px] font-medium ${lost > 0 ? "text-loss" : lost < 0 ? "text-note" : "text-ink-3"}`}>
            {lost >= 0 ? (
              <>
                −<Usd value={lost} compact />
              </>
            ) : (
              <>
                +<Usd value={-lost} compact />
              </>
            )}
          </p>
        </div>

        <div className="lg:border-l lg:border-rule lg:pl-6">
          <p className="label text-ink-3">Recoverable</p>
          <p className="tabular mt-1 text-2xl font-semibold text-ink sm:text-3xl lg:text-4xl">{pct(recoverable)}</p>
          <p className="mt-1 font-mono text-[11px] text-ink-3">
            {trappedCount > 0 ? `${trappedCount} trapped` : "Of paper value"}
          </p>
        </div>
      </div>

      <hr className="rule-dashed mt-4" />

      {/* Receipt value-loss waterfall: Paper -> Trapped -> Slippage -> Net Exit */}
      <div className="mt-3.5">
        <div
          className="flex h-2.5 w-full overflow-hidden border border-ink bg-paper"
          aria-hidden="true"
        >
          <div className="h-full bg-ink transition-[width] duration-700" style={{ width: `${exitWidth}%` }} />
          {slippageWidth > 0 && (
            <div
              className="h-full border-l border-sheet/40 transition-[width] duration-700"
              style={{
                width: `${slippageWidth}%`,
                backgroundImage: "repeating-linear-gradient(135deg, var(--color-warn) 0 1.5px, var(--color-warn-wash) 1.5px 6px)",
              }}
            />
          )}
          {trappedWidth > 0 && (
            <div
              className="h-full border-l border-sheet/40 transition-[width] duration-700"
              style={{
                width: `${trappedWidth}%`,
                backgroundImage: "repeating-linear-gradient(135deg, var(--color-loss) 0 1.5px, transparent 1.5px 6px)",
              }}
            />
          )}
        </div>

        {showWaterfall && (
          <dl className="mt-2.5 grid grid-cols-2 gap-2.5 rounded-[2px] border border-rule bg-paper/70 px-3 py-2 sm:grid-cols-4">
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-wider text-ink-3">Paper</dt>
              <dd className="tabular text-[13px] font-medium text-ink-2">
                <Usd value={totals.paperValue} compact />
              </dd>
            </div>
            <div>
              <dt className="flex items-center font-mono text-[10px] uppercase tracking-wider text-loss">
                <span className="mr-1.5 inline-block h-1.5 w-1.5 shrink-0 bg-loss" aria-hidden="true" />
                Trapped
                <InfoTip label="Trapped / No-route loss" term="trapped" />
              </dt>
              <dd className="tabular text-[13px] font-semibold text-loss">
                {trappedLoss > 0 ? (
                  <>
                    −<Usd value={trappedLoss} compact />
                  </>
                ) : (
                  "$0.00"
                )}
                {trappedCount > 0 && <span className="ml-1 font-sans text-[10.5px] font-normal text-ink-3">({trappedCount})</span>}
              </dd>
            </div>
            <div>
              <dt className="flex items-center font-mono text-[10px] uppercase tracking-wider text-warn">
                <span className="mr-1.5 inline-block h-1.5 w-1.5 shrink-0 bg-warn" aria-hidden="true" />
                Slippage
                <InfoTip label="Slippage / Thin-pool loss" term="slippage" />
              </dt>
              <dd className="tabular text-[13px] font-semibold text-warn">
                {slippageLoss > 0 ? (
                  <>
                    −<Usd value={slippageLoss} compact />
                  </>
                ) : (
                  "$0.00"
                )}
                {slippageCount > 0 && <span className="ml-1 font-sans text-[10.5px] font-normal text-ink-3">({slippageCount})</span>}
              </dd>
            </div>
            <div className="sm:border-l sm:border-rule sm:pl-3">
              <dt className="flex items-center font-mono text-[10px] uppercase tracking-wider text-ink">
                <span className="mr-1.5 inline-block h-1.5 w-1.5 shrink-0 bg-ink" aria-hidden="true" />
                Net exit
              </dt>
              <dd className="tabular text-[13px] font-semibold text-ink">
                <Usd value={totals.exitValue} compact />
                {positiveSpread > 1 && (
                  <span className="ml-1.5 font-sans text-[10px] font-normal text-note">
                    (+<Usd value={positiveSpread} compact />)
                  </span>
                )}
              </dd>
            </div>
          </dl>
        )}
      </div>

      {topBleeder && (onInspectToken || onPlanToken) && (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-rule-2 bg-paper px-3 py-1.5 text-xs">
          <p className="text-ink-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-loss">Top loss</span>
            <span className="mx-1.5 text-rule-2">|</span>
            <span className="font-semibold text-ink">{topBleeder.symbol}</span>{" "}
            <span className="tabular text-loss">
              −<Usd value={Math.max(0, topBleeder.paperValue - topBleeder.exitValue)} compact /> ({haircutPct(topBleeder.haircut)})
            </span>
            {topBleeder.flags[0] ? <span className="text-ink-3"> · {topBleeder.flags[0].label}</span> : null}
          </p>
          <div className="flex items-center gap-1.5">
            {onInspectToken && (
              <button
                type="button"
                onClick={() => onInspectToken(topBleeder.address)}
                className="rounded-[2px] border border-rule-2 bg-sheet px-2 py-0.5 font-mono text-[10.5px] font-medium text-ink transition hover:border-ink hover:bg-sheet-2"
              >
                Inspect {topBleeder.symbol} ↓
              </button>
            )}
            {topBleederPlannable && onPlanToken && (
              <button
                type="button"
                onClick={() => onPlanToken(topBleeder.address)}
                className="rounded-[2px] bg-ink px-2 py-0.5 font-mono text-[10.5px] font-medium text-paper transition hover:bg-ink-2"
              >
                Plan exit
              </button>
            )}
          </div>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="flex min-w-[180px] flex-1 items-center gap-2.5">
          <span className="shrink-0 text-[11px] text-ink-3">Sources</span>
          <div className="flex h-1.5 flex-1 overflow-hidden bg-sheet-2">
            {ORDER.map((o) => (
              <div key={o.level} className={`${o.cls} h-full transition-[width] duration-700`} style={{ width: `${(totals.shareByLevel[o.level] ?? 0) * 100}%` }} />
            ))}
          </div>
        </div>
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-2">
          {ORDER.map((o) => (
            <li key={o.level} className="flex items-center gap-1">
              <span className={`inline-block h-1.5 w-1.5 ${o.cls}`} />
              <span className="tabular">{pct(totals.shareByLevel[o.level] ?? 0, 0)}</span> {o.label}
            </li>
          ))}
          <AnimatePresence initial={false}>
            {quoting && (
              <motion.li
                key="live-quoting"
                initial={{ opacity: 0, x: 6 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -4 }}
                transition={{ duration: 0.2 }}
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-gain/30 bg-gain-wash/60 px-2 py-0.5 font-mono text-[10.5px] text-gain"
              >
                <ThermalDots className="text-gain" />
                <span>{quotingParts ? "Checking partial quotes" : `Quotes ${quotesDone}/${quotesTotal}`}</span>
              </motion.li>
            )}
          </AnimatePresence>
        </ul>
      </div>
    </Card>
  );
}
