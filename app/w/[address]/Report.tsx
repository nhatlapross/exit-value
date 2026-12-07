"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSolanaAddress, shortAddress } from "@/lib/address";
import { applyLiveQuote, medianAbs, QUIET_DAYS_MAX, QUIET_UNTESTED_MAX_USD, UNLISTED_SIDE_MAX_RATIO, UNLISTED_SIDE_MAX_USD, walletTotals } from "@/lib/engine/exit";
import {
  bestOrder,
  liveErrors,
  nextPart,
  nothingSells,
  PART_TOKENS,
  partAmount,
  partCandidates,
  QUIET_QUOTE_TOKENS,
  QUOTE_TOKENS,
  WEIGHTY_QUOTE_TOKENS,
  WEIGHTY_SHARE,
  type BestOrder,
  type PartQuote,
} from "@/lib/engine/partial";
import type { Flag } from "@/lib/engine/types";
import { pct, usd, utc } from "@/lib/format";
import type { QuoteResponse, TokenReport, WalletReport } from "@/lib/report-types";
import { ExitPlan } from "../../components/ExitPlan";
import { Headline } from "../../components/Headline";
import { QuoteTable } from "../../components/QuoteTable";
import { ScanPipeline } from "../../components/report/ScanPipeline";
import { TokenTable } from "../../components/TokenTable";
import { TokenIcon } from "../../components/TokenIcon";
import { Attribution, Card, Usd } from "../../components/ui";
import { WalletInput } from "../../components/WalletInput";

type State = { kind: "loading" } | { kind: "error"; message: string; status?: number } | { kind: "ready"; report: WalletReport };

const NO_ROUTE: Flag = {
  code: "no_route",
  label: "No route",
  severity: "warn",
  detail: "No Jupiter USDC route for full balance; checking smaller sizes.",
  evidence: [{ label: "Jupiter /swap/v2/order", value: "No route" }],
};

/** No route for the full balance nor for the smallest part of it: the estimate is dropped, the position counts as $0. */
function nothingSellsFlag(estimate: number, parts: PartQuote[]): Flag {
  return {
    code: "no_route",
    label: "No route at any size",
    severity: "danger",
    detail: `No route at 100% or ${parts.map((p) => pct(p.fraction, 0)).join(" / ")}. Counted as $0${estimate > 0 ? ` (pool est. ${usd(estimate, { compact: true })})` : ""}.`,
    evidence: [
      { label: "Full balance", value: "No route" },
      ...parts.map((p) => ({ label: `${pct(p.fraction, 0)} size`, value: "No route" })),
    ],
  };
}

/** A part of the balance pays at least as much as all of it: the exit value counts that one order. */
function partSaleFlag(best: BestOrder, full: QuoteResponse, parts: PartQuote[]): Flag {
  const share = pct(best.fraction, 0);
  const fullUsd = full.status === "ok" ? full.quoteUsd : null;
  return {
    code: "part_sale",
    label: "Sell in parts",
    severity: "warn",
    detail:
      fullUsd === null
        ? `No full route; ${share} sells for ${usd(best.usd, { compact: true })}.`
        : `${share} sells for ${usd(best.usd, { compact: true })} vs ${usd(fullUsd, { compact: true })} for 100%.`,
    evidence: [
      { label: "Full balance", value: fullUsd === null ? "No route" : usd(fullUsd) },
      ...parts.map((p) => ({ label: `${pct(p.fraction, 0)} size`, value: p.status === "ok" ? usd(p.quoteUsd) : p.status === "no_route" ? "No route" : "Unavailable" })),
    ],
  };
}

export function Report({ address }: { address: string }) {
  const valid = isSolanaAddress(address);
  const [state, setState] = useState<State>(valid ? { kind: "loading" } : { kind: "error", message: "That is not a valid Solana wallet address.", status: 400 });
  const [quotes, setQuotes] = useState<Record<string, QuoteResponse>>({});
  const [quoting, setQuoting] = useState(false);
  const quotesRef = useRef(quotes);
  useEffect(() => {
    quotesRef.current = quotes;
  }, [quotes]);
  // Quotes for parts of the balance, for positions whose full-balance quote failed or paid far below paper value.
  const [parts, setParts] = useState<Record<string, PartQuote[]>>({});
  const [quotingParts, setQuotingParts] = useState(false);
  const partsRef = useRef(parts);
  useEffect(() => {
    partsRef.current = parts;
  }, [parts]);
  const [reloadKey, setReloadKey] = useState(0);
  // ?plan=<mint> opens that token's exit plan once the report has loaded (used by calendar reminders).
  const [planFor, setPlanFor] = useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("plan")));
  const [inspectMint, setInspectMint] = useState<{ mint: string; seq: number } | null>(null);
  const handleInspectToken = useCallback((mint: string) => {
    setInspectMint((prev) => ({ mint, seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  const closePlan = useCallback(() => {
    setPlanFor(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has("plan")) {
      url.searchParams.delete("plan");
      window.history.replaceState(null, "", url);
    }
  }, []);
  const { publicKey } = useWallet();
  const isOwner = !!publicKey && publicKey.toBase58() === address;

  // Load the report.
  useEffect(() => {
    if (!valid) return;
    const ctrl = new AbortController();
    fetch(`/api/wallet/${address}`, { signal: ctrl.signal })
      .then(async (r) => {
        const j = await r.json().catch(() => ({ error: "Unexpected response from the server." }));
        setQuotes({});
        setParts({});
        if (!r.ok) setState({ kind: "error", message: j.error ?? `Request failed (${r.status}).`, status: r.status });
        else setState({ kind: "ready", report: j as WalletReport });
      })
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setState({ kind: "error", message: "Network error. Check your connection and try again." });
      });
    return () => ctrl.abort();
  }, [address, valid, reloadKey]);

  // A partial report (time budget ran out) is refreshed once in the background; quotes are kept.
  const report = state.kind === "ready" ? state.report : null;
  const partial = report?.partial ?? false;
  useEffect(() => {
    if (!partial) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      fetch(`/api/wallet/${address}`, { signal: ctrl.signal })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: WalletReport | null) => {
          if (j) setState({ kind: "ready", report: j });
        })
        .catch(() => undefined);
    }, 4000);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [partial, address]);

  // Live quotes, one at a time (Jupiter rate limit), for the largest positions and the ones the model cannot value.
  const candidatesKey = report ? report.quoteCandidates.map((c) => `${c.address}:${c.amountRaw}`).join(",") : "";
  // Recompute only when the set of tokens to quote changes, or on a manual refresh.
  const candidates = useMemo(() => report?.quoteCandidates ?? [], [candidatesKey, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (candidates.length === 0) return;
    let cancelled = false;
    const ctrl = new AbortController();
    (async () => {
      setQuoting(true);
      const got: Record<string, QuoteResponse> = { ...quotesRef.current };
      for (const c of candidates) {
        if (got[c.address]) continue;
        if (cancelled) break;
        try {
          // No estimate is sent for tokens the model counts as $0 for lack of trades: that is not an estimate to score.
          const r = await fetch(`/api/quote?mint=${c.address}&amount=${c.amountRaw}${c.estimate > 0 ? `&estimate=${c.estimate}` : ""}`, { signal: ctrl.signal });
          const q = (await r.json()) as QuoteResponse;
          if (!cancelled && r.ok) {
            got[c.address] = q;
            setQuotes((prev) => ({ ...prev, [c.address]: q }));
          }
        } catch {
          if (cancelled) break;
        }
      }
      // Then the largest positions whose full balance sold badly or not at all: would a part of it sell better?
      // Every position without a route (one quote of its smallest part usually settles it), and the largest poor quotes.
      const poor = partCandidates(candidates, (c) => got[c.address]).filter((c) => nextPart(got[c.address].status, partsRef.current[c.address] ?? []) !== null);
      if (!cancelled && poor.length > 0) setQuotingParts(true);
      for (const c of poor) {
        const status = got[c.address].status;
        const steps: PartQuote[] = [];
        for (let fraction = nextPart(status, steps); fraction !== null && !cancelled; fraction = nextPart(status, steps)) {
          // A part that cannot be asked for or fetched is recorded as failed, so the same part is not asked for again.
          let step: PartQuote = { fraction, status: "error", quoteUsd: null };
          const part = partAmount(c.amountRaw, fraction);
          if (part !== "0") {
            try {
              const r = await fetch(`/api/quote?mint=${c.address}&amount=${part}`, { signal: ctrl.signal });
              const q = (await r.json()) as QuoteResponse;
              if (r.ok) step = { fraction, status: q.status, quoteUsd: q.quoteUsd };
            } catch {
              if (cancelled) break;
            }
          }
          if (cancelled) break;
          steps.push(step);
          setParts((prev) => ({ ...prev, [c.address]: [...steps] }));
        }
      }
      if (!cancelled) {
        setQuoting(false);
        setQuotingParts(false);
      }
    })();
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [candidates]);

  // Merge live quotes into tokens and recompute totals (wallet = sum of tokens).
  const merged = useMemo(() => {
    if (!report) return null;
    const tokens: TokenReport[] = report.tokens.map((t) => {
      const q = quotes[t.address];
      if (!q) return t;
      const steps = parts[t.address] ?? [];
      const best = bestOrder(q.status === "ok" ? q.quoteUsd : null, steps);
      if (best || (q.status === "ok" && q.quoteUsd !== null)) {
        const live = applyLiveQuote(t, best ? best.usd : q.quoteUsd!) as TokenReport;
        const pnl = t.pnl ? { ...t.pnl, exitPnl: t.pnl.paperPnl + live.exitValue - t.paperValue } : null;
        const flags = live.flags.filter((f) => f.code !== "low_confidence");
        return { ...live, pnl, flags: best && best.fraction < 1 ? [...flags, partSaleFlag(best, q, steps)] : flags };
      }
      if (nothingSells(q.status, steps)) {
        const live = applyLiveQuote(t, 0) as TokenReport;
        const pnl = t.pnl ? { ...t.pnl, exitPnl: t.pnl.paperPnl - t.paperValue } : null;
        return { ...live, pnl, flags: [...live.flags.filter((f) => f.code !== "low_confidence"), nothingSellsFlag(t.estimatedExitValue, steps)] };
      }
      if (q.status === "no_route") return { ...t, flags: [...t.flags, NO_ROUTE] };
      return t;
    });
    tokens.sort((a, b) => b.paperValue - b.exitValue - (a.paperValue - a.exitValue));
    const totals = walletTotals(tokens);
    const withPnl = tokens.filter((t) => t.pnl);
    const pnl = withPnl.length
      ? { paper: withPnl.reduce((s, t) => s + t.pnl!.paperPnl, 0), exit: withPnl.reduce((s, t) => s + t.pnl!.exitPnl, 0), n: withPnl.length }
      : null;
    // From the estimates of this report: a refreshed report changes them while the quotes are kept.
    const errors = liveErrors(report.quoteCandidates, (address) => quotes[address]);
    return { tokens, totals, pnl, errors, medianError: medianAbs(Object.values(errors)) };
  }, [report, quotes, parts]);

  const reload = useCallback(() => {
    setState({ kind: "loading" });
    setReloadKey((k) => k + 1);
  }, []);

  const empty = report ? report.tokens.length === 0 : false;
  const planToken = report && merged && planFor ? merged.tokens.find((t) => t.address === planFor) ?? null : null;

  return (
    <AnimatePresence mode="wait" initial={false}>
      {state.kind === "loading" ? (
        <ScanPipeline key={`scan-${address}-${reloadKey}`} address={address} />
      ) : state.kind === "error" ? (
        <motion.div
          key="report-error"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.22, ease: [0.2, 0.7, 0.2, 1] }}
          className="flex flex-1 flex-col"
        >
          <ErrorView address={address} message={state.message} onRetry={valid ? reload : undefined} />
        </motion.div>
      ) : report && merged ? (
        <motion.main
          key={`report-${address}-${reloadKey}`}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.3, ease: [0.2, 0.7, 0.2, 1] }}
          className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6"
        >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl leading-tight sm:text-3xl">
            Wallet{" "}
            <a href={`https://solscan.io/account/${address}`} target="_blank" rel="noopener noreferrer" className="font-mono text-[0.62em] font-medium text-ink-2 hover:text-ink" title={address}>
              {shortAddress(address)}
            </a>
          </h1>
          <p className="mt-0.5 text-[11.5px] text-ink-3">
            Fetched {utc(report.fetchedAt)} · {report.totalHoldings} holdings on Solana ·{" "}
            <button type="button" onClick={reload} className="underline decoration-rule-2 underline-offset-2 hover:text-ink-2">
              Refresh
            </button>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ShareButton address={address} />
          <WalletMultiButton />
        </div>
      </div>

      {publicKey && !isOwner && (
        <p className="mt-4 rounded-[3px] border border-rule bg-sheet px-3 py-2 text-xs text-ink-2">
          Read-only · connected as {shortAddress(publicKey.toBase58())}.{" "}
          <a className="text-gain hover:underline" href={`/w/${publicKey.toBase58()}`}>
            Open my wallet →
          </a>
        </p>
      )}

      {empty ? (
        <Card className="mt-8 p-8 text-center">
          <h2 className="font-display text-2xl">No priced tokens</h2>
          <p className="mt-2 font-mono text-xs text-ink-3">
            {report.totalHoldings} holdings · {report.unpriced.length} unpriced · $0 exit value
          </p>
          <div className="mx-auto mt-6 max-w-xl">
            <WalletInput compact />
          </div>
        </Card>
      ) : (
        <>
          <Headline
            totals={merged.totals}
            tokens={merged.tokens}
            quoting={quoting}
            quotingParts={quotingParts}
            quotesDone={Object.keys(quotes).length}
            quotesTotal={report.quoteCandidates.length}
            onInspectToken={handleInspectToken}
            onPlanToken={setPlanFor}
          />

          {merged.pnl &&
            (merged.tokens.length > 0 && merged.pnl.n / merged.tokens.length < 0.25 ? (
              <Card className="mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 px-4 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="label text-ink-3">Partial PnL</span>
                  <span>
                    Paper{" "}
                    <Usd
                      value={merged.pnl.paper}
                      compact
                      signed
                      className={`tabular font-semibold ${merged.pnl.paper >= 0 ? "text-gain" : "text-loss"}`}
                    />
                  </span>
                  <span aria-hidden="true" className="text-rule-2">
                    →
                  </span>
                  <span>
                    Exit{" "}
                    <Usd
                      value={merged.pnl.exit}
                      compact
                      signed
                      className={`tabular font-semibold ${merged.pnl.exit >= 0 ? "text-gain" : "text-loss"}`}
                    />
                  </span>
                </div>
                <span className="font-mono text-[11px] text-ink-3">
                  {merged.pnl.n}/{merged.tokens.length} tracked
                </span>
              </Card>
            ) : (
              <Card className="mt-4 grid grid-cols-2 gap-4 p-4 sm:grid-cols-3 sm:p-5">
                <div>
                  <p className="label text-ink-3">Paper PnL</p>
                  <p className={`tabular mt-1 text-2xl font-semibold ${merged.pnl.paper >= 0 ? "text-gain" : "text-loss"}`}>
                    <Usd value={merged.pnl.paper} compact signed />
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-3">
                    {merged.pnl.n}/{merged.tokens.length} tracked
                  </p>
                </div>
                <div>
                  <p className="label text-ink-3">Exit PnL</p>
                  <p className={`tabular mt-1 text-2xl font-semibold ${merged.pnl.exit >= 0 ? "text-gain" : "text-loss"}`}>
                    <Usd value={merged.pnl.exit} compact signed />
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-3">After haircut</p>
                </div>
                <div className="col-span-2 sm:col-span-1 sm:border-l sm:border-rule sm:pl-5">
                  <p className="label text-ink-3">PnL delta</p>
                  <p className={`tabular mt-1 text-2xl font-semibold ${merged.pnl.exit - merged.pnl.paper < 0 ? "text-loss" : "text-gain"}`}>
                    <Usd value={merged.pnl.exit - merged.pnl.paper} compact signed />
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-ink-3">
                    {merged.pnl.paper > 0 && merged.pnl.exit < merged.pnl.paper
                      ? `${pct(1 - merged.pnl.exit / merged.pnl.paper, 0)} profit lost`
                      : "Exit vs paper"}
                  </p>
                </div>
              </Card>
            ))}

          <TokenTable tokens={merged.tokens} quotes={quotes} parts={parts} onPlan={setPlanFor} focusRequest={inspectMint} />

          <QuoteTable candidates={report.quoteCandidates} quotes={quotes} parts={parts} quoting={quoting} errors={merged.errors} medianError={merged.medianError} tokens={merged.tokens} />

          {report.unpriced.length > 0 && (
            <Card className="mt-4 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-lg text-ink">Unpriced ({report.unpriced.length})</h2>
                <span className="font-mono text-[11px] text-ink-3">Excluded · $0 exit</span>
              </div>
              <p className="mt-2 flex flex-wrap gap-1.5 text-xs text-ink-2">
                {report.unpriced.map((t) => (
                  <a key={t.address} href={`https://solscan.io/token/${t.address}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded border border-rule px-2 py-0.5 hover:border-rule-2">
                    {t.image && <TokenIcon src={t.image} symbol={t.symbol} size={14} />}
                    {t.symbol || shortAddress(t.address)}
                  </a>
                ))}
              </p>
            </Card>
          )}

          <Assumptions report={report} />
        </>
      )}

      {report.warnings.length > 0 && (
        <ul className="mt-6 space-y-1 text-xs text-warn">
          {report.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-6 text-xs text-ink-3">
        <Attribution />
        <span>
          Live quotes by{" "}
          <a href="https://jup.ag" target="_blank" rel="noopener noreferrer" className="text-ink-2 hover:text-ink">
            Jupiter
          </a>
          . Not financial advice.
        </span>
      </footer>

      {planToken && <ExitPlan token={planToken} quote={quotes[planToken.address] ?? null} isOwner={isOwner} owner={address} onClose={closePlan} />}
        </motion.main>
      ) : null}
    </AnimatePresence>
  );
}

function ShareButton({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        const url = `${window.location.origin}/w/${address}`;
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          window.prompt("Copy this link", url);
        }
      }}
      className="h-9 rounded-[3px] border border-rule-2 px-3 text-sm text-ink-2 hover:border-ink-3 hover:text-ink"
    >
      {copied ? "Link copied" : "Share"}
    </button>
  );
}

function ErrorView({ address, message, onRetry }: { address: string; message: string; onRetry?: () => void }) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-16 sm:px-6">
      <Card className="p-8">
        <h1 className="font-display text-2xl">Could not load this wallet</h1>
        <p className="mt-2 text-sm text-ink-2">{message}</p>
        <p className="mt-1 break-all font-mono text-xs text-ink-3">{address}</p>
        <div className="mt-6 flex flex-col gap-3">
          {onRetry && (
            <button type="button" onClick={onRetry} className="h-10 w-fit rounded-[3px] border border-rule-2 px-4 text-sm hover:border-ink-3">
              Try again
            </button>
          )}
          <WalletInput compact />
        </div>
      </Card>
    </main>
  );
}

function Assumptions({ report }: { report: WalletReport }) {
  const rules: [string, string][] = [
    ["Paper value", "CoinGecko value_usd per token (SOL/USDC/USDT use live market price)."],
    ["Exit model", `Constant-product D·V′ ÷ (D + V′) minus swap fee (measured from trades, else ${pct(report.assumptions.fee)}).`],
    ["Live quotes", `Top ${QUOTE_TOKENS} positions + up to ${WEIGHTY_QUOTE_TOKENS} >= ${pct(WEIGHTY_SHARE, 0)} weight + ${QUIET_QUOTE_TOKENS} quiet tokens via Jupiter USDC quotes.`],
    ["Partial sells", `Quotes under 75% paper check 50/25/10/3% sizes (top ${PART_TOKENS}); no route at 3% = $0.`],
    ["Pool depth", `Top ${report.assumptions.deepTokens} tokens use per-side pool balances (up to 20 pools); others use total_reserve_in_usd.`],
    ["Concentrated LP", `Top ${report.assumptions.tradeTokens} tokens measure depth from recent trade impact (Orca/Raydium/Meteora).`],
    ["Quiet pools", `No 24h trades: valid up to ${QUIET_DAYS_MAX}d (capped at ${usd(QUIET_UNTESTED_MAX_USD)} untested), else holder-verified or $0.`],
    ["Unpriced pairs", `Capped at ${UNLISTED_SIDE_MAX_RATIO}× priced-side depth (min ${usd(UNLISTED_SIDE_MAX_USD)}).`],
    ["pump.fun & LP", "Virtual curve (30 SOL + 279.9M, 1.25% fee). LP removals cover PumpSwap & Meteora DAMM v2."],
  ];

  return (
    <Card className="mt-4">
      <details className="group p-4">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-4">
          <span className="font-mono text-xs font-medium uppercase tracking-wider text-ink-2 group-hover:text-ink">
            Methodology &amp; data sources ({report.sources.length + 1})
          </span>
          <span className="font-mono text-[11px] text-ink-3 group-open:hidden">Show +</span>
          <span className="hidden font-mono text-[11px] text-ink-3 group-open:inline">Hide −</span>
        </summary>
        <dl className="mt-3 grid gap-x-6 gap-y-2 border-t border-rule pt-3 text-xs leading-relaxed text-ink-2 md:grid-cols-2">
          {rules.map(([k, v]) => (
            <div key={k}>
              <dt className="inline font-semibold text-ink">{k}: </dt>
              <dd className="inline">{v}</dd>
            </div>
          ))}
        </dl>
        <ul className="mt-3 space-y-0.5 border-t border-rule pt-3 font-mono text-[10.5px] text-ink-3">
          {report.sources.map((s) => (
            <li key={s.endpoint}>
              {s.endpoint} · {utc(s.fetchedAt)}
            </li>
          ))}
          <li>Jupiter GET /swap/v2/order · per token</li>
        </ul>
      </details>
    </Card>
  );
}
