"use client";

import { Fragment, useState } from "react";
import { shortAddress } from "@/lib/address";
import type { Flag } from "@/lib/engine/types";
import { amount, days, pct, timeAgo, usd, utc } from "@/lib/format";
import type { QuoteResponse, TokenReport } from "@/lib/report-types";
import { Card, FlagChip, Info, LevelBadge } from "./ui";

const PAGE = 25;

export function TokenTable({ tokens, quotes, onPlan }: { tokens: TokenReport[]; quotes: Record<string, QuoteResponse>; onPlan: (mint: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? tokens : tokens.slice(0, PAGE);

  return (
    <Card className="mt-6 overflow-hidden">
      <div className="flex flex-wrap items-end justify-between gap-2 px-5 pt-5">
        <div>
          <h2 className="text-base font-semibold">Tokens, by dollars lost on exit</h2>
          <p className="mt-0.5 text-xs text-zinc-500">Click a row for pools, risk evidence and sources.</p>
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="whitespace-nowrap border-y border-zinc-800 text-left text-[11px] uppercase tracking-wider text-zinc-500">
              <th className="px-5 py-2 font-medium">Token</th>
              <th className="px-3 py-2 text-right font-medium">Paper</th>
              <th className="px-3 py-2 text-right font-medium">
                Exit
                <Info>Best available: live Jupiter quote, else constant-product estimate D·V ÷ (D + V) × (1 − 0.3%), with D = pool reserves ÷ 2.</Info>
              </th>
              <th className="px-3 py-2 text-right font-medium">
                Haircut
                <Info>1 − exit value ÷ paper value.</Info>
              </th>
              <th className="px-3 py-2 font-medium">Confidence</th>
              <th className="px-3 py-2 text-right font-medium">
                Days to exit
                <Info>Paper value ÷ (10% × 24h volume across the token&apos;s pools). How long selling at 10% of daily volume would take.</Info>
              </th>
              <th className="px-3 py-2 font-medium">Flags</th>
              <th className="px-5 py-2" />
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => {
              const isOpen = open === t.address;
              // An exit plan needs pool depth and 24h volume (only the 20 deep-analysed tokens have volume).
              const plannable = t.level !== "base" && t.level !== "none" && t.depthUsd !== null && (t.volume24hUsd ?? 0) > 0;
              return (
                <Fragment key={t.address}>
                  <tr
                    onClick={() => setOpen(isOpen ? null : t.address)}
                    className={`cursor-pointer border-b border-zinc-800/70 transition hover:bg-zinc-800/30 ${isOpen ? "bg-zinc-800/30" : ""}`}
                  >
                    <td className="px-5 py-3">
                      <div className="font-medium text-zinc-100">{t.symbol}</div>
                      <div className="max-w-[180px] truncate text-xs text-zinc-500" title={t.name}>
                        {amount(t.balance)} · {t.name}
                      </div>
                    </td>
                    <td className="tabular px-3 py-3 text-right text-zinc-300">{usd(t.paperValue)}</td>
                    <td className="tabular px-3 py-3 text-right font-medium text-zinc-100">{usd(t.exitValue)}</td>
                    <td className={`tabular px-3 py-3 text-right font-medium ${t.haircut > 0.25 ? "text-rose-300" : t.haircut > 0.05 ? "text-amber-300" : "text-zinc-400"}`}>{pct(t.haircut)}</td>
                    <td className="px-3 py-3">
                      <LevelBadge level={t.level} />
                    </td>
                    <td className="tabular px-3 py-3 text-right text-zinc-400">{t.risk ? days(t.risk.daysToExit) : "—"}</td>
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
                          className="whitespace-nowrap rounded-lg border border-emerald-500/40 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-500/10"
                        >
                          Plan exit
                        </button>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-zinc-800/70 bg-zinc-950/60">
                      <td colSpan={8} className="px-5 py-4">
                        <TokenDetails t={t} quote={quotes[t.address]} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {tokens.length > PAGE && (
        <div className="border-t border-zinc-800 px-5 py-3 text-center">
          <button type="button" onClick={() => setShowAll((s) => !s)} className="text-sm text-zinc-400 hover:text-white">
            {showAll ? "Show fewer" : `Show all ${tokens.length} tokens`}
          </button>
        </div>
      )}
    </Card>
  );
}

function TokenDetails({ t, quote }: { t: TokenReport; quote?: QuoteResponse }) {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <div className="space-y-2 text-xs text-zinc-400">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Calculation</h3>
        <Row k="Paper value (V)" v={`${usd(t.paperValue)}  (${amount(t.balance)} × ${usd(t.priceUsd)})`} />
        {t.reserveUsd !== null && <Row k="Reserves (R)" v={`${usd(t.reserveUsd)} from ${t.reserveSource === "token_pools.reserve_in_usd" ? `${t.pools.length} pool(s)` : "total_reserve_in_usd"}`} />}
        {t.depthUsd !== null && <Row k="Depth (D = R ÷ 2)" v={usd(t.depthUsd)} />}
        {t.depthUsd !== null && <Row k="Model estimate" v={`${usd(t.estimatedExitValue)}  (impact ${pct(t.priceImpact)})`} />}
        {quote?.status === "ok" && <Row k="Jupiter live quote" v={`${usd(quote.quoteUsd)} via ${quote.route.join(" → ") || "—"}`} />}
        {quote?.status === "no_route" && <Row k="Jupiter" v="No route to USDC" />}
        {t.pnl && <Row k="PnL paper → exit" v={`${usd(t.pnl.paperPnl)} → ${usd(t.pnl.exitPnl)}`} />}
        <Row k="Mint" v={<a className="font-mono text-zinc-300 hover:underline" href={`https://solscan.io/token/${t.address}`} target="_blank" rel="noopener noreferrer">{shortAddress(t.address)}</a>} />
        {t.level !== "base" && t.level !== "none" && <Row k="Blink" v={<BlinkLink mint={t.address} />} />}
        <Row
          k="Freeze authority"
          v={t.freezeAuthority ? <span className="font-mono text-amber-300">{shortAddress(t.freezeAuthority)}</span> : t.sources.some((s) => s.endpoint.startsWith("Solana RPC")) ? "None" : "Not checked"}
        />
      </div>

      <div className="text-xs text-zinc-400">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Risk evidence</h3>
        {t.flags.length === 0 && <p className="mt-2">No flags.</p>}
        <ul className="mt-2 space-y-3">
          {t.flags.map((f) => (
            <FlagEvidence key={f.code} f={f} />
          ))}
        </ul>
      </div>

      <div className="text-xs text-zinc-400">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Pools {t.deep ? `(${t.pools.length})` : ""}</h3>
        {!t.deep && <p className="mt-2">Not analysed at pool level (only the 20 largest tokens are). Estimate uses the wallet-level reserve.</p>}
        {t.deep && t.pools.length === 0 && <p className="mt-2">CoinGecko lists no pools for this token.</p>}
        <ul className="mt-2 space-y-1.5">
          {t.pools.slice(0, 6).map((p) => (
            <li key={p.address} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <a href={`https://www.geckoterminal.com/solana/pools/${p.address}`} target="_blank" rel="noopener noreferrer" className="text-zinc-300 hover:underline">
                {p.name} <span className="text-zinc-500">· {p.dex}</span>
              </a>
              <span className="tabular text-zinc-500">
                {usd(p.reserveUsd, { compact: true })} · vol {usd(p.volume24hUsd, { compact: true })} · {timeAgo(p.createdAt).replace(" ago", " old")} ·{" "}
                {p.eventsCoverage === "covered" ? "LP events ✓" : p.eventsCoverage === "not_covered" ? "Not covered" : p.eventsCoverage === "error" ? "LP events error" : ""}
              </span>
            </li>
          ))}
          {t.pools.length > 6 && <li className="text-zinc-600">+{t.pools.length - 6} more</li>}
        </ul>
        <h3 className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Sources</h3>
        <ul className="mt-1 space-y-0.5 text-zinc-500">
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
      <p className="mt-1 text-zinc-400">{f.detail}</p>
      {f.evidence.length > 0 && (
        <ul className="mt-1 space-y-0.5">
          {f.evidence.map((e, i) => (
            <li key={i} className="flex flex-wrap gap-x-2 text-zinc-500">
              <span>{e.label}:</span>
              {e.href ? (
                <a href={e.href} target="_blank" rel="noopener noreferrer" className="font-mono text-zinc-300 hover:underline">
                  {e.value}
                </a>
              ) : (
                <span className="font-mono text-zinc-300">{e.value}</span>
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
      className="text-emerald-300 hover:underline"
    >
      {copied ? "Blink link copied" : "Copy sell Blink"}
    </button>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <span className="text-zinc-500">{k}</span>
      <span className="tabular text-right text-zinc-300">{v}</span>
    </div>
  );
}
