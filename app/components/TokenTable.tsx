"use client";

import { Fragment, useState } from "react";
import { shortAddress } from "@/lib/address";
import type { PartQuote } from "@/lib/engine/partial";
import { QUIET_DAYS_MAX } from "@/lib/engine/exit";
import type { Flag } from "@/lib/engine/types";
import { amount, days, haircutPct, pct, signedPct, timeAgo, usd, utc } from "@/lib/format";
import type { QuoteResponse, TokenReport } from "@/lib/report-types";
import { TokenIcon } from "./TokenIcon";
import { Card, FlagChip, LevelBadge } from "./ui";

const PAGE = 25;

export function TokenTable({
  tokens,
  quotes,
  parts,
  onPlan,
}: {
  tokens: TokenReport[];
  quotes: Record<string, QuoteResponse>;
  parts: Record<string, PartQuote[]>;
  onPlan: (mint: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? tokens : tokens.slice(0, PAGE);

  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-2 px-5 pt-5">
        <div>
          <h2 className="font-display text-2xl leading-tight">Tokens, by dollars lost on exit</h2>
          <p className="mt-0.5 text-xs text-ink-3">Click a row for pools, risk evidence and sources.</p>
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="whitespace-nowrap border-y border-rule text-left text-[11px] uppercase tracking-wider text-ink-3">
              <th className="px-5 py-2 font-medium">Token</th>
              <th className="px-3 py-2 text-right font-medium">Paper</th>
              <th className="px-3 py-2 text-right font-medium">Exit</th>
              <th className="px-3 py-2 text-right font-medium">Haircut</th>
              <th className="px-3 py-2 font-medium">Source</th>
              <th className="px-3 py-2 text-right font-medium">Days to exit</th>
              <th className="px-3 py-2 font-medium">Flags</th>
              <th className="px-5 py-2" />
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => {
              const isOpen = open === t.address;
              // An exit plan needs pool depth and 24h volume (only tokens analysed at pool level have volume).
              const plannable = t.level !== "base" && t.level !== "none" && t.depthUsd !== null && (t.volume24hUsd ?? 0) > 0;
              return (
                <Fragment key={t.address}>
                  <tr
                    onClick={() => setOpen(isOpen ? null : t.address)}
                    className={`cursor-pointer border-b border-rule transition hover:bg-sheet-2/30 ${isOpen ? "bg-sheet-2/30" : ""}`}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-3">
                        <TokenIcon src={t.image} symbol={t.symbol} size={28} />
                        <div className="min-w-0">
                          <div className="font-medium text-ink">{t.symbol}</div>
                          <div className="max-w-[180px] truncate text-xs text-ink-3" title={t.name}>
                            {amount(t.balance)} · {t.name}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="tabular px-3 py-3 text-right text-ink-2">{usd(t.paperValue)}</td>
                    <td className="tabular px-3 py-3 text-right font-medium text-ink">{usd(t.exitValue)}</td>
                    <td className={`tabular px-3 py-3 text-right font-medium ${t.haircut > 0.25 ? "text-loss" : t.haircut > 0.05 ? "text-warn" : t.haircut < -0.05 ? "text-note" : "text-ink-2"}`}>{haircutPct(t.haircut)}</td>
                    <td className="px-3 py-3">
                      <LevelBadge level={t.level} />
                    </td>
                    <td className="tabular px-3 py-3 text-right text-ink-2">{t.risk ? days(t.risk.daysToExit) : "—"}</td>
                    <td className="px-3 py-3">
                      <div className="flex max-w-[240px] flex-wrap gap-1">
                        {t.flags.map((f) => (
                          <FlagChip key={f.code} label={f.label} severity={f.severity} />
                        ))}
                      </div>
                    </td>
                    <td className="px-5 py-3 text-right">
                      {plannable && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPlan(t.address);
                          }}
                          className="whitespace-nowrap rounded-[2px] border border-rule-2 px-2.5 py-1 text-xs font-medium text-ink hover:border-ink hover:bg-sheet-2"
                        >
                          Plan exit
                        </button>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-rule bg-paper/60">
                      <td colSpan={8} className="px-5 py-4">
                        <TokenDetails t={t} quote={quotes[t.address]} parts={parts[t.address]} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="px-5 py-3 text-xs leading-relaxed text-ink-3">
        Exit is a live Jupiter quote where one exists, otherwise the estimate from the token&apos;s pools. Haircut is 1 − exit ÷ paper; a plus sign means the quote is above paper value. Days to
        exit is paper value ÷ 10% of the pools&apos; 24h volume.
      </p>
      {tokens.length > PAGE && (
        <div className="border-t border-rule px-5 py-3 text-center">
          <button type="button" onClick={() => setShowAll((s) => !s)} className="text-sm text-ink-2 hover:text-ink">
            {showAll ? "Show fewer" : `Show all ${tokens.length} tokens`}
          </button>
        </div>
      )}
    </Card>
  );
}

function TokenDetails({ t, quote, parts }: { t: TokenReport; quote?: QuoteResponse; parts?: PartQuote[] }) {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-2 text-xs text-ink-2">
        <h3 className="label text-ink-3">Calculation</h3>
        <Row k="Paper value (V)" v={`${usd(t.paperValue)}  (${amount(t.balance)} × ${usd(t.priceUsd)})`} />
        {typeof t.walletPriceUsd === "number" && (
          <Row k="Price" v={`CoinGecko market price; the wallet endpoint reported ${usd(t.walletPriceUsd)} (${signedPct(t.walletPriceUsd / (t.priceUsd ?? t.walletPriceUsd) - 1)}), which can lag`} />
        )}
        {t.poolValueUsd !== null && Math.abs(t.poolValueUsd / t.paperValue - 1) >= 0.005 && (
          <Row k={!t.deep ? "Value at the fresh price (V′)" : t.quietDays !== null ? "Value at today's price of the pools' other token (V′)" : "Value at the busiest pool's price (V′)"} v={`${usd(t.poolValueUsd)}  (${signedPct(t.poolValueUsd / t.paperValue - 1)} vs the wallet's price)`} />
        )}
        {t.reserveUsd !== null &&
          (t.deep ? (
            <Row
              k="Pools counted"
              v={
                t.quietDays !== null
                  ? `${t.pools.filter((p) => p.counted).length} of ${t.pools.length}; none traded in 24h, the largest ${t.quietDays < 1.5 ? "about a day" : `about ${Math.round(t.quietDays)} days`} ago${t.quietDays > QUIET_DAYS_MAX ? "; counted because one of the largest holders still holds what they report" : ""}`
                  : `${t.pools.filter((p) => p.counted).length} of ${t.pools.length} pool(s), the ones that traded in 24h (${usd(t.reserveUsd)} in reserves)`
              }
            />
          ) : (
            <Row k="Token-side reserves" v={`${usd(t.reserveUsd)} (total_reserve_in_usd)`} />
          ))}
        {t.ignoredReserveUsd > 0 && <Row k="Reserves not counted" v={`${usd(t.ignoredReserveUsd)} in pools with no trades in 24h`} />}
        {t.depthUsd !== null && (
          <Row
            k={t.depthFromTrades > 0 ? "Depth (D): measured from trades where liquidity is concentrated, else the token's side" : t.reserveSource === "pool_balances" ? "Depth (D): the token's side of those pools" : "Depth (D, one side)"}
            v={t.depthCapUsd !== null && t.depthCapUsd < t.depthUsd ? `${usd(t.depthUsd)}, at most ${usd(t.depthCapUsd)} per sale` : usd(t.depthUsd)}
          />
        )}
        {t.depthUsd !== null && t.fee !== null && <Row k="Swap fee" v={t.feeMeasured ? `${pct(t.fee, 2)}, measured from the main pool's trades` : t.feeFromCurve ? `${pct(t.fee, 2)}, the pump.fun curve's own fee` : `${pct(t.fee, 1)}, assumed (no trades to measure it from)`} />}
        {t.depthUsd !== null && <Row k="Model estimate" v={`${usd(t.estimatedExitValue)}  (impact ${pct(t.priceImpact)})`} />}
        {quote?.status === "ok" && <Row k="Jupiter live quote" v={`${usd(quote.quoteUsd)} via ${quote.route.join(" → ") || "—"}`} />}
        {quote?.status === "no_route" && <Row k="Jupiter" v="No route to USDC for the full balance" />}
        {parts && parts.length > 0 && (
          <Row k="Jupiter, parts of the balance" v={parts.map((p) => `${pct(p.fraction, 0)}: ${p.status === "ok" ? usd(p.quoteUsd) : p.status === "no_route" ? "no route" : "unavailable"}`).join(" · ")} />
        )}
        {t.pnl && <Row k="PnL paper → exit" v={`${usd(t.pnl.paperPnl)} → ${usd(t.pnl.exitPnl)}`} />}
        <Row k="Mint" v={<a className="font-mono text-ink-2 hover:underline" href={`https://solscan.io/token/${t.address}`} target="_blank" rel="noopener noreferrer">{shortAddress(t.address)}</a>} />
        {t.level !== "base" && t.level !== "none" && <Row k="Blink" v={<BlinkLink mint={t.address} />} />}
        <Row
          k="Freeze authority"
          v={t.freezeAuthority ? <span className="font-mono text-warn">{shortAddress(t.freezeAuthority)}</span> : t.sources.some((s) => s.endpoint.startsWith("Solana RPC")) ? "None" : "Not checked"}
        />
      </div>

      <div className="text-xs text-ink-2">
        <h3 className="label text-ink-3">Risk evidence</h3>
        {t.flags.length === 0 && <p className="mt-2">No flags.</p>}
        <ul className="mt-2 space-y-3">
          {t.flags.map((f) => (
            <FlagEvidence key={f.code} f={f} />
          ))}
        </ul>
      </div>

      <div className="text-xs text-ink-2">
        <h3 className="label text-ink-3">Pools {t.deep ? `(${t.pools.length})` : ""}</h3>
        {!t.deep && (
          <p className="mt-2">
            Not analysed at pool level (only the wallet&apos;s largest tokens are). The estimate uses the wallet-level reserve
            {t.sources.some((s) => s.endpoint.includes("/tokens/multi/")) ? ", a fresh price, and whether the token traded at all in 24 hours." : "."}
          </p>
        )}
        {t.deep && t.pools.length === 0 && <p className="mt-2">CoinGecko lists no pools for this token.</p>}
        <ul className="mt-2 space-y-1.5">
          {t.pools.slice(0, 6).map((p) => (
            <li key={p.address} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <a href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noopener noreferrer" className="text-ink-2 hover:underline">
                {p.name} <span className="text-ink-3">· {p.dex}</span>
              </a>
              <span className="tabular text-ink-3">
                {usd(p.reserveUsd, { compact: true })} · vol {usd(p.volume24hUsd, { compact: true })} · {timeAgo(p.createdAt).replace(" ago", " old")}
                {p.counted && p.depthBasis === "balances" && p.tokenSideUsd !== null ? (
                  <span title="What the pool holds of this token at the pool's own price, and what it holds on the other side (CoinGecko pool balances).">
                    {" "}
                    · holds {usd(p.tokenSideUsd, { compact: true })} of it, {usd(p.otherSideUsd, { compact: true })} other side
                  </span>
                ) : (
                  ""
                )}
                {p.counted && p.depthBasis === "trades" && p.depthUsd !== null ? (
                  <span title="Concentrated liquidity: the pool's reserves do not show how much sits near the price, so depth is measured from how far the pool's own recent trades moved its price (CoinGecko pool trades). One sale takes out at most the pool's other side.">
                    {" "}
                    · concentrated, depth {usd(p.depthUsd, { compact: true })} from {p.tradePairs ?? "its"} trades{p.capUsd !== null ? `, at most ${usd(p.capUsd, { compact: true })} per sale` : ""}
                  </span>
                ) : (
                  ""
                )}
                {p.counted && p.depthBasis === "concentrated" ? " · concentrated, too few trades to measure" : ""}
                {p.counted && p.depthBasis === "curve" && p.depthUsd !== null ? (
                  <span title="A pump.fun bonding curve trades as a constant product over virtual reserves: 30 SOL and 279.9 million tokens more than it holds. Its depth is that virtual SOL reserve; one sale takes out at most the SOL it really holds.">
                    {" "}
                    · bonding curve, depth {usd(p.depthUsd, { compact: true })} with its virtual reserves{p.capUsd !== null ? `, at most ${usd(p.capUsd, { compact: true })} per sale` : ""}
                  </span>
                ) : (
                  ""
                )}
                {p.counted && p.fee !== null ? ` · fee ${pct(p.fee, 2)}` : ""}
                {p.spentCurve ? (
                  <span className="text-warn" title="Either another coin's pump.fun curve that is priced in this token (selling into it buys that coin), or this token's own curve after it completed and moved to PumpSwap.">
                    {" "}
                    · pump.fun curve this token cannot be sold into, not counted
                  </span>
                ) : !p.counted && p.reserveUsd ? (
                  <span className="text-warn"> · no trades in 24h, not counted</span>
                ) : (
                  ""
                )}
                {p.eventsCoverage === "covered" ? " · LP events covered" : p.eventsCoverage === "not_covered" ? " · Not covered" : p.eventsCoverage === "error" ? " · LP events error" : ""}
              </span>
            </li>
          ))}
          {t.pools.length > 6 && <li className="text-ink-3">+{t.pools.length - 6} more</li>}
        </ul>
        <h3 className="mt-4 label text-ink-3">Sources</h3>
        <ul className="mt-1 space-y-0.5 break-words text-ink-3 [overflow-wrap:anywhere]">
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
      </div>
    </div>
  );
}

function FlagEvidence({ f }: { f: Flag }) {
  return (
    <li>
      <FlagChip label={f.label} severity={f.severity} />
      <p className="mt-1 text-ink-2">{f.detail}</p>
      {f.evidence.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {f.evidence.map((e, i) => (
            <li key={i} className="flex flex-wrap gap-x-2 text-ink-3">
              <span>{e.label}:</span>
              {e.href ? (
                <a href={e.href} target="_blank" rel="noopener noreferrer" className="font-mono text-ink-2 hover:underline">
                  {e.value}
                </a>
              ) : (
                <span className="font-mono text-ink-2">{e.value}</span>
              )}
              {e.at && <span>· {utc(e.at)}</span>}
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
    <div className="flex flex-wrap justify-between gap-x-3">
      <span className="text-ink-3">{k}</span>
      <span className="tabular text-right text-ink-2">{v}</span>
    </div>
  );
}
