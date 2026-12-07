"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { shortAddress } from "@/lib/address";
import { QUIET_DAYS_MAX } from "@/lib/engine/exit";
import type { PartQuote } from "@/lib/engine/partial";
import type { Flag } from "@/lib/engine/types";
import { amount, days, haircutPct, pct, signedPct, timeAgo, usd, utc } from "@/lib/format";
import type { QuoteResponse, TokenReport } from "@/lib/report-types";
import { MiniImpactSparkline, WhatIfExitCurve } from "./report/ExitCurveSparkline";
import { InfoTip } from "./report/InfoTip";
import { SwapRouteDiagram } from "./report/SwapRouteDiagram";
import { TokenIcon } from "./TokenIcon";
import { Card, FlagChip, LevelBadge } from "./ui";

const PAGE = 25;

type FilterMode = "all" | "flagged" | "live";
type SortKey = "loss" | "paper" | "exit" | "haircut" | "days";
type SortDir = "desc" | "asc";

function daysValue(t: TokenReport): number {
  const d = t.risk?.daysToExit;
  if (d === null || d === undefined || !Number.isFinite(d)) return -1;
  return d;
}

export function TokenTable({
  tokens,
  quotes,
  parts,
  onPlan,
  focusRequest,
}: {
  tokens: TokenReport[];
  quotes: Record<string, QuoteResponse>;
  parts: Record<string, PartQuote[]>;
  onPlan: (mint: string) => void;
  focusRequest?: { mint: string; seq: number } | null;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [sortKey, setSortKey] = useState<SortKey>("loss");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [handledFocusSeq, setHandledFocusSeq] = useState(0);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

  // Jump-to-token from Headline callout: clear filters and expand during render when a new request arrives.
  if (focusRequest && focusRequest.seq !== handledFocusSeq) {
    setHandledFocusSeq(focusRequest.seq);
    setQuery("");
    setFilter("all");
    setShowAll(true);
    setOpen(focusRequest.mint);
  }

  const counts = useMemo(() => {
    let flagged = 0;
    let live = 0;
    for (const t of tokens) {
      if (t.flags.length > 0) flagged += 1;
      if (t.level === "live") live += 1;
    }
    return { all: tokens.length, flagged, live };
  }, [tokens]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = tokens.filter((t) => {
      if (filter === "flagged" && t.flags.length === 0) return false;
      if (filter === "live" && t.level !== "live") return false;
      if (!q) return true;
      return (
        t.symbol.toLowerCase().includes(q) ||
        t.name.toLowerCase().includes(q) ||
        t.address.toLowerCase().includes(q)
      );
    });

    const mult = sortDir === "desc" ? -1 : 1;
    return [...list].sort((a, b) => {
      let diff = 0;
      switch (sortKey) {
        case "paper":
          diff = a.paperValue - b.paperValue;
          break;
        case "exit":
          diff = a.exitValue - b.exitValue;
          break;
        case "haircut":
          diff = a.haircut - b.haircut;
          break;
        case "days":
          diff = daysValue(a) - daysValue(b);
          break;
        case "loss":
        default:
          diff = a.paperValue - a.exitValue - (b.paperValue - b.exitValue);
          break;
      }
      if (diff !== 0) return diff * mult;
      return b.paperValue - a.paperValue;
    });
  }, [tokens, query, filter, sortKey, sortDir]);

  // Scroll the focused token row into view after render.
  useEffect(() => {
    if (!focusRequest) return;
    const { mint } = focusRequest;
    const id = window.requestAnimationFrame(() => {
      rowRefs.current[mint]?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    return () => window.cancelAnimationFrame(id);
  }, [focusRequest]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  }

  const shown = showAll ? filtered : filtered.slice(0, PAGE);
  const sortSubtitle =
    sortKey === "loss"
      ? "by dollars lost on exit"
      : sortKey === "paper"
        ? `by paper value (${sortDir})`
        : sortKey === "exit"
          ? `by exit value (${sortDir})`
          : sortKey === "haircut"
            ? `by haircut % (${sortDir})`
            : `by days to exit (${sortDir})`;

  return (
    <Card className="mt-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 pt-3.5">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h2 className="font-display text-xl leading-tight">Tokens, {sortSubtitle}</h2>
          <p className="text-[11px] text-ink-3">Click a row for pools, simulator, risks &amp; sources.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <label htmlFor="token-search" className="sr-only">
              Filter tokens by symbol, name, or mint address
            </label>
            <input
              id="token-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search token or mint…"
              className="h-7 w-40 rounded-[2px] border border-rule-2 bg-paper px-2 font-mono text-[11.5px] text-ink placeholder:text-ink-3 focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/20 sm:w-48"
            />
          </div>
          <div className="inline-flex rounded-[2px] border border-rule-2 bg-paper p-0.5" role="group" aria-label="Filter tokens">
            {(
              [
                { id: "all", label: "All", count: counts.all },
                { id: "flagged", label: "Flagged", count: counts.flagged },
                { id: "live", label: "Live", count: counts.live },
              ] as const
            ).map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(chip.id)}
                  className={`rounded-[1px] px-2 py-0.5 font-mono text-[10.5px] transition ${
                    active ? "bg-ink font-semibold text-paper" : "text-ink-2 hover:text-ink"
                  }`}
                >
                  {chip.label} <span className={active ? "text-paper/75" : "text-ink-3"}>({chip.count})</span>
                </button>
              );
            })}
          </div>
          {sortKey !== "loss" && (
            <button
              type="button"
              onClick={() => {
                setSortKey("loss");
                setSortDir("desc");
              }}
              className="font-mono text-[11px] text-ink-3 underline decoration-rule-2 underline-offset-2 hover:text-ink"
            >
              Reset sort
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[780px] text-[13px]">
          <thead>
            <tr className="whitespace-nowrap border-y border-rule text-left text-[10.5px] uppercase tracking-wider text-ink-3">
              <th className="py-1.5 pl-4 pr-2.5 font-medium">Token</th>
              <SortHeader label="Paper" active={sortKey === "paper"} dir={sortDir} onClick={() => toggleSort("paper")} />
              <SortHeader label="Exit" active={sortKey === "exit"} dir={sortDir} onClick={() => toggleSort("exit")} />
              <SortHeader
                label="Haircut"
                active={sortKey === "haircut"}
                dir={sortDir}
                onClick={() => toggleSort("haircut")}
                tip={<InfoTip label="Haircut" term="haircut" align="right" />}
              />
              <th className="px-2 py-1.5 text-center font-medium">Curve</th>
              <th className="px-2.5 py-1.5 font-medium">Source</th>
              <SortHeader
                label="Days"
                active={sortKey === "days"}
                dir={sortDir}
                onClick={() => toggleSort("days")}
                tip={<InfoTip label="Days to exit" term="daysToExit" align="right" />}
              />
              <th className="px-2.5 py-1.5 font-medium">Flags</th>
              <th className="py-1.5 pl-2 pr-4" />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-6 text-center text-sm text-ink-3">
                  No tokens match the current filter.{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setFilter("all");
                    }}
                    className="text-ink underline decoration-rule-2 underline-offset-2"
                  >
                    Clear filters
                  </button>
                </td>
              </tr>
            ) : (
              shown.map((t) => {
                const isOpen = open === t.address;
                const detailId = `token-detail-${t.address}`;
                // An exit plan needs pool depth and 24h volume (only tokens analysed at pool level have volume).
                const plannable = t.level !== "base" && t.level !== "none" && t.depthUsd !== null && (t.volume24hUsd ?? 0) > 0;
                return (
                  <Fragment key={t.address}>
                    <tr
                      ref={(el) => {
                        rowRefs.current[t.address] = el;
                      }}
                      onClick={() => setOpen(isOpen ? null : t.address)}
                      className={`cursor-pointer border-b border-rule transition hover:bg-sheet-2/30 ${isOpen ? "bg-sheet-2/40" : ""}`}
                    >
                      <td className="py-2 pl-4 pr-2.5">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={detailId}
                            aria-label={`${isOpen ? "Collapse" : "Expand"} details for ${t.symbol}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpen(isOpen ? null : t.address);
                            }}
                            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border border-transparent text-ink-3 transition hover:border-rule-2 hover:bg-paper hover:text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink/25"
                          >
                            <svg
                              width="11"
                              height="11"
                              viewBox="0 0 12 12"
                              fill="none"
                              aria-hidden="true"
                              className={`transition-transform duration-150 ${isOpen ? "rotate-90 text-ink" : ""}`}
                            >
                              <path d="M4.25 2.5L7.75 6L4.25 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" />
                            </svg>
                          </button>
                          <TokenIcon src={t.image} symbol={t.symbol} size={24} />
                          <div className="min-w-0 leading-tight">
                            <div className="font-medium text-ink">{t.symbol}</div>
                            <div className="max-w-[160px] truncate text-[11px] text-ink-3" title={t.name}>
                              {amount(t.balance)} · {t.name}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="tabular px-2.5 py-2 text-right text-ink-2">{usd(t.paperValue)}</td>
                      <td className="tabular px-2.5 py-2 text-right font-medium text-ink">{usd(t.exitValue)}</td>
                      <td className={`tabular px-2.5 py-2 text-right font-medium ${t.haircut > 0.25 ? "text-loss" : t.haircut > 0.05 ? "text-warn" : t.haircut < -0.05 ? "text-note" : "text-ink-2"}`}>
                        {haircutPct(t.haircut)}
                      </td>
                      <td className="px-2 py-2 text-center">
                        <MiniImpactSparkline token={t} />
                      </td>
                      <td className="px-2.5 py-2">
                        <LevelBadge level={t.level} />
                      </td>
                      <td className="tabular whitespace-nowrap px-2.5 py-2 text-right text-ink-2">{t.risk ? days(t.risk.daysToExit) : "—"}</td>
                      <td className="px-2.5 py-2">
                        <div className="flex max-w-[230px] flex-wrap items-center gap-1">
                          {t.flags.map((f) => (
                            <FlagChip key={f.code} label={f.label} severity={f.severity} />
                          ))}
                        </div>
                      </td>
                      <td className="py-2 pl-2 pr-4 text-right">
                        {plannable && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPlan(t.address);
                            }}
                            className="whitespace-nowrap rounded-[2px] border border-rule-2 px-2 py-0.5 text-[11px] font-medium text-ink hover:border-ink hover:bg-sheet-2"
                          >
                            Plan exit
                          </button>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr id={detailId} className="border-b border-rule bg-paper/70">
                        <td colSpan={9} className="px-4 py-3">
                          <TokenDetails t={t} quote={quotes[t.address]} parts={parts[t.address]} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      <p className="px-4 py-2.5 text-[11px] leading-relaxed text-ink-3">
        Exit is a live Jupiter quote where one exists, otherwise the estimate from the token&apos;s pools. Haircut is 1 − exit ÷ paper; a plus sign means the quote is above paper value. Days to
        exit is paper value ÷ 10% of the pools&apos; 24h volume.
      </p>
      {filtered.length > PAGE && (
        <div className="border-t border-rule px-4 py-2 text-center">
          <button type="button" onClick={() => setShowAll((s) => !s)} className="text-xs font-medium text-ink-2 hover:text-ink">
            {showAll ? "Show fewer" : `Show all ${filtered.length} tokens`}
          </button>
        </div>
      )}
    </Card>
  );
}

function SortHeader({
  label,
  active,
  dir,
  onClick,
  tip,
}: {
  label: string;
  active: boolean;
  dir: SortDir;
  onClick: () => void;
  tip?: React.ReactNode;
}) {
  return (
    <th
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}
      className="px-2.5 py-1.5 text-right font-medium"
    >
      <span className="inline-flex items-center justify-end gap-0.5">
        <button
          type="button"
          onClick={onClick}
          className={`inline-flex items-center gap-1 uppercase tracking-wider transition hover:text-ink focus:outline-none focus:underline ${
            active ? "font-semibold text-ink" : "text-ink-3"
          }`}
        >
          {label}
          <span aria-hidden="true" className="font-mono text-[10px]">
            {active ? (dir === "desc" ? "↓" : "↑") : "↕"}
          </span>
        </button>
        {tip}
      </span>
    </th>
  );
}

function TokenDetails({ t, quote, parts }: { t: TokenReport; quote?: QuoteResponse; parts?: PartQuote[] }) {
  const [showAllPools, setShowAllPools] = useState(false);
  const sourceCount = t.sources.length + (quote ? 1 : 0);
  const visiblePools = showAllPools ? t.pools : t.pools.slice(0, 5);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.15fr)]">
      {/* Column 1: Calculation + Route + Metadata */}
      <div className="min-w-0 space-y-1 text-[11.5px] leading-snug text-ink-2">
        <h3 className="label mb-1.5 text-ink-3">Calculation</h3>
        <Row k="Paper value (V)" v={`${usd(t.paperValue)} (${amount(t.balance)} × ${usd(t.priceUsd)})`} />
        {typeof t.walletPriceUsd === "number" && (
          <Row k="Price" v={`CoinGecko market; wallet ${usd(t.walletPriceUsd)} (${signedPct(t.walletPriceUsd / (t.priceUsd ?? t.walletPriceUsd) - 1)})`} />
        )}
        {t.poolValueUsd !== null && Math.abs(t.poolValueUsd / t.paperValue - 1) >= 0.005 && (
          <Row
            k={!t.deep ? "Fresh-price (V′)" : t.quietDays !== null ? "Repriced pool (V′)" : "Busiest-pool (V′)"}
            v={`${usd(t.poolValueUsd)} (${signedPct(t.poolValueUsd / t.paperValue - 1)})`}
          />
        )}
        {t.reserveUsd !== null &&
          (t.deep ? (
            <Row
              k="Pools counted"
              v={
                t.quietDays !== null
                  ? `${t.pools.filter((p) => p.counted).length} of ${t.pools.length} (quiet ${t.quietDays < 1.5 ? "~1d" : `~${Math.round(t.quietDays)}d`}${t.quietDays > QUIET_DAYS_MAX ? ", holder-verified" : ""})`
                  : `${t.pools.filter((p) => p.counted).length} of ${t.pools.length} active (${usd(t.reserveUsd)})`
              }
            />
          ) : (
            <Row k="Token reserves" v={`${usd(t.reserveUsd)} (total_reserve_in_usd)`} />
          ))}
        {t.ignoredReserveUsd > 0 && <Row k="Not counted" v={`${usd(t.ignoredReserveUsd)} (no 24h trades)`} />}
        {t.depthUsd !== null && (
          <Row
            k={t.depthFromTrades > 0 ? "Depth (D, trades)" : t.reserveSource === "pool_balances" ? "Depth (D, pool)" : "Depth (D, 1 side)"}
            v={t.depthCapUsd !== null && t.depthCapUsd < t.depthUsd ? `${usd(t.depthUsd)} (cap ${usd(t.depthCapUsd)})` : usd(t.depthUsd)}
          />
        )}
        {t.depthUsd !== null && t.fee !== null && (
          <Row
            k="Swap fee"
            v={t.feeMeasured ? `${pct(t.fee, 2)} (measured)` : t.feeFromCurve ? `${pct(t.fee, 2)} (pump.fun)` : `${pct(t.fee, 1)} (assumed)`}
          />
        )}
        {t.depthUsd !== null && <Row k="Model estimate" v={`${usd(t.estimatedExitValue)} (impact ${pct(t.priceImpact)})`} />}
        {quote?.status === "ok" && <Row k="Jupiter live quote" v={<span className="font-semibold text-gain">{usd(quote.quoteUsd)}</span>} />}
        {parts && parts.length > 0 && (
          <Row k="Partial quotes" v={parts.map((p) => `${pct(p.fraction, 0)}: ${p.status === "ok" ? usd(p.quoteUsd) : p.status === "no_route" ? "no route" : "n/a"}`).join(" · ")} />
        )}
        {t.pnl && <Row k="PnL paper → exit" v={`${usd(t.pnl.paperPnl)} → ${usd(t.pnl.exitPnl)}`} />}

        {(quote?.status === "ok" || quote?.status === "no_route") && (
          <div className="pt-1.5">
            <span className="block text-[10.5px] uppercase tracking-wider text-ink-3">Swap route</span>
            <div className="mt-1">
              <SwapRouteDiagram route={quote.route} status={quote.status} />
            </div>
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-rule pt-2 text-[11px] text-ink-3">
          <span>
            Mint{" "}
            <a className="font-mono text-ink-2 hover:underline" href={`https://solscan.io/token/${t.address}`} target="_blank" rel="noopener noreferrer">
              {shortAddress(t.address)}
            </a>
          </span>
          {t.level !== "base" && t.level !== "none" && <BlinkLink mint={t.address} />}
          <span>
            Freeze{" "}
            {t.freezeAuthority ? (
              <span className="font-mono text-warn" title={t.freezeAuthority}>
                {shortAddress(t.freezeAuthority)}
              </span>
            ) : t.sources.some((s) => s.endpoint.startsWith("Solana RPC")) ? (
              <span className="text-ink-2">None</span>
            ) : (
              <span>Unchecked</span>
            )}
          </span>
        </div>
      </div>

      {/* Column 2: Risk evidence + What-if sell simulator */}
      <div className="min-w-0 space-y-3 text-[11.5px] leading-snug text-ink-2">
        <div>
          <h3 className="label text-ink-3">Risk evidence</h3>
          {t.flags.length === 0 ? (
            <p className="mt-1.5 text-ink-3">No flags.</p>
          ) : (
            <ul className="mt-1.5 space-y-2">
              {t.flags.map((f) => (
                <FlagEvidence key={f.code} f={f} />
              ))}
            </ul>
          )}
        </div>
        <WhatIfExitCurve token={t} parts={parts} />
      </div>

      {/* Column 3: Pools + Sources */}
      <div className="min-w-0 text-[11.5px] leading-snug text-ink-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="label text-ink-3">Pools {t.deep ? `(${t.pools.length})` : ""}</h3>
          {t.deep && t.pools.length > 5 && (
            <button
              type="button"
              onClick={() => setShowAllPools((s) => !s)}
              className="font-mono text-[10.5px] text-ink-3 underline decoration-rule-2 underline-offset-2 hover:text-ink"
            >
              {showAllPools ? "Show top 5" : `Show all ${t.pools.length}`}
            </button>
          )}
        </div>
        {!t.deep && (
          <p className="mt-1.5 text-ink-3">
            Not analysed at pool level (only the wallet&apos;s largest tokens are). Uses wallet-level reserve
            {t.sources.some((s) => s.endpoint.includes("/tokens/multi/")) ? ", a fresh price, and 24h trade activity." : "."}
          </p>
        )}
        {t.deep && t.pools.length === 0 && <p className="mt-1.5 text-ink-3">CoinGecko lists no pools for this token.</p>}
        {visiblePools.length > 0 && (
          <ul className={`mt-1.5 divide-y divide-rule/60 ${showAllPools ? "max-h-[260px] overflow-y-auto pr-1" : ""}`}>
            {visiblePools.map((p) => (
              <li key={p.address} className="min-w-0 py-1.5 first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-2">
                  <a
                    href={`https://www.geckoterminal.com/solana/pools/${p.address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-w-0 truncate font-medium text-ink hover:underline"
                    title={`${p.name} · ${p.dex}`}
                  >
                    {p.name} <span className="font-normal text-ink-3">· {p.dex}</span>
                  </a>
                  <span className="tabular shrink-0 text-[11px] text-ink-2">
                    {usd(p.reserveUsd, { compact: true })} · v{usd(p.volume24hUsd, { compact: true })} · {timeAgo(p.createdAt).replace(" ago", "")}
                  </span>
                </div>
                  {(() => {
                    const items: React.ReactNode[] = [];
                    if (p.counted && p.depthBasis === "balances" && p.tokenSideUsd !== null) {
                      items.push(
                        <span key="bal" title="What the pool holds of this token at the pool's own price, and what it holds on the other side (CoinGecko pool balances).">
                          Holds {usd(p.tokenSideUsd, { compact: true })} / {usd(p.otherSideUsd, { compact: true })} other
                        </span>,
                      );
                    }
                    if (p.counted && p.depthBasis === "trades" && p.depthUsd !== null) {
                      items.push(
                        <span key="trd" title="Concentrated liquidity: depth is measured from how far recent trades moved price. One sale takes out at most the pool's other side.">
                          Conc. · depth {usd(p.depthUsd, { compact: true })} ({p.tradePairs ?? "?"} trades{p.capUsd !== null ? `, cap ${usd(p.capUsd, { compact: true })}` : ""})
                        </span>,
                      );
                    }
                    if (p.counted && p.depthBasis === "concentrated") {
                      items.push(<span key="conc">Conc. · too few trades</span>);
                    }
                    if (p.counted && p.depthBasis === "curve" && p.depthUsd !== null) {
                      items.push(
                        <span key="crv" title="pump.fun bonding curve: constant product over virtual reserves. Depth is virtual SOL reserve; one sale takes out at most real SOL.">
                          Curve · depth {usd(p.depthUsd, { compact: true })}
                          {p.capUsd !== null ? ` (cap ${usd(p.capUsd, { compact: true })})` : ""}
                        </span>,
                      );
                    }
                    if (p.counted && p.fee !== null) {
                      items.push(<span key="fee">fee {pct(p.fee, 2)}</span>);
                    }
                    if (p.spentCurve) {
                      items.push(
                        <span key="sc" className="text-warn" title="Either another coin's pump.fun curve priced in this token, or a completed curve moved to PumpSwap.">
                          spent curve (ignored)
                        </span>,
                      );
                    } else if (!p.counted && p.reserveUsd) {
                      items.push(
                        <span key="nt" className="text-warn">
                          no 24h trades (ignored)
                        </span>,
                      );
                    }
                    if (p.eventsCoverage === "covered") items.push(<span key="ev">LP covered</span>);
                    else if (p.eventsCoverage === "not_covered") items.push(<span key="ev">LP n/a</span>);
                    else if (p.eventsCoverage === "error") items.push(<span key="ev">LP err</span>);

                    if (items.length === 0) return null;
                    return (
                      <div className="mt-0.5 break-words text-[10.5px] leading-snug text-ink-3">
                        {items.map((item, idx) => (
                          <Fragment key={idx}>
                            {idx > 0 && " · "}
                            {item}
                          </Fragment>
                        ))}
                      </div>
                    );
                  })()}
              </li>
            ))}
          </ul>
        )}
        {t.deep && !showAllPools && t.pools.length > 5 && (
          <button
            type="button"
            onClick={() => setShowAllPools(true)}
            className="mt-1.5 font-mono text-[10.5px] text-ink-3 hover:text-ink"
          >
            +{t.pools.length - 5} more pools
          </button>
        )}
        <details className="mt-2.5 w-full min-w-0 rounded-[2px] border border-rule bg-sheet px-2.5 py-1.5 text-[11px] text-ink-3">
          <summary className="cursor-pointer font-mono text-[10.5px] uppercase tracking-wider text-ink-2 hover:text-ink">
            Sources ({sourceCount})
          </summary>
          <ul className="mt-1.5 space-y-0.5 break-words text-[10.5px] text-ink-3 [overflow-wrap:anywhere]">
            {t.sources.map((s) => (
              <li key={s.endpoint}>
                {s.endpoint} · {utc(s.fetchedAt)}
              </li>
            ))}
            {quote && (
              <li>
                {quote.source.endpoint} · {utc(quote.source.fetchedAt)}
              </li>
            )}
          </ul>
        </details>
      </div>
    </div>
  );
}

function FlagEvidence({ f }: { f: Flag }) {
  return (
    <li className="min-w-0">
      <FlagChip label={f.label} severity={f.severity} />
      <p className="mt-1 text-[11.5px] leading-snug text-ink-2">{f.detail}</p>
      {f.evidence.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {f.evidence.map((e, i) => (
            <li key={i} className="min-w-0 break-all text-[10.5px] text-ink-3">
              <span>{e.label}: </span>
              {e.href ? (
                <a href={e.href} target="_blank" rel="noopener noreferrer" className="font-mono text-ink-2 hover:underline">
                  {e.value}
                </a>
              ) : (
                <span className="font-mono text-ink-2">{e.value}</span>
              )}
              {e.at && <span> · {utc(e.at)}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Copies a dial.to Blink URL for the token's sell action (works in X with Blink-enabled wallets). */
function BlinkLink({ mint }: { mint: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async (e) => {
        e.stopPropagation();
        const action = `solana-action:${window.location.origin}/api/actions/sell?mint=${mint}`;
        const url = `https://dial.to/?action=${encodeURIComponent(action)}`;
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          window.prompt("Copy this Blink link", url);
        }
      }}
      className="text-gain hover:underline"
    >
      {copied ? "Blink link copied" : "Copy sell Blink"}
    </button>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] items-baseline gap-x-3">
      <span className="text-ink-3">{k}</span>
      <span className="tabular min-w-0 break-words text-right text-ink-2">{v}</span>
    </div>
  );
}
