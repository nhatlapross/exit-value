"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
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
import { pct, signedUsd, usd, utc } from "@/lib/format";
import type { QuoteResponse, TokenReport, WalletReport } from "@/lib/report-types";
import { ExitPlan } from "../../components/ExitPlan";
import { Headline } from "../../components/Headline";
import { QuoteTable } from "../../components/QuoteTable";
import { ScanPipeline } from "../../components/report/ScanPipeline";
import { TokenTable } from "../../components/TokenTable";
import { TokenIcon } from "../../components/TokenIcon";
import { Attribution, Card } from "../../components/ui";
import { WalletInput } from "../../components/WalletInput";

type State = { kind: "loading" } | { kind: "error"; message: string; status?: number } | { kind: "ready"; report: WalletReport };

const NO_ROUTE: Flag = {
  code: "no_route",
  label: "No route",
  severity: "warn",
  detail: "Jupiter returned no route to sell the full balance into USDC. The estimate is kept until a smaller part of the balance has been quoted, or when that quote could not be fetched.",
  evidence: [{ label: "Jupiter /swap/v2/order", value: "Failed to get quotes" }],
};

/** No route for the full balance nor for the smallest part of it: the estimate is dropped, the position counts as $0. */
function nothingSellsFlag(estimate: number, parts: PartQuote[]): Flag {
  return {
    code: "no_route",
    label: "No route at any size",
    severity: "danger",
    detail: `Jupiter has no route to sell this token into USDC, for the full balance or for ${parts.map((p) => pct(p.fraction, 0)).join(", ")} of it. In the accuracy study no position without a route for its smallest part had one for a larger part. The exit value counts it as $0${estimate > 0 ? `; the estimate from pool data was ${usd(estimate)}` : ""}.`,
    evidence: [
      { label: "Jupiter /order, full balance", value: "No route" },
      ...parts.map((p) => ({ label: `Jupiter /order, ${pct(p.fraction, 0)} of the balance`, value: "No route" })),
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
        ? `Jupiter has no route for the full balance, but ${share} of it sells for ${usd(best.usd)}. The exit value counts that one order; the rest stays in the wallet.`
        : `Selling ${share} of the balance pays ${usd(best.usd)}, ${best.usd > fullUsd * 1.01 ? "more than" : "about the same as"} the ${usd(fullUsd)} quoted for all of it: the position is larger than what the pools can pay. The exit value counts that one order; the rest stays in the wallet.`,
    evidence: [
      { label: "Jupiter /order, full balance", value: fullUsd === null ? "No route" : usd(fullUsd) },
      ...parts.map((p) => ({ label: `Jupiter /order, ${pct(p.fraction, 0)} of the balance`, value: p.status === "ok" ? usd(p.quoteUsd) : p.status === "no_route" ? "No route" : "Unavailable" })),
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

  if (state.kind === "loading") return <ScanPipeline address={address} />;
  if (state.kind === "error") return <ErrorView address={address} message={state.message} onRetry={valid ? reload : undefined} />;
  if (!report || !merged) return null;

  const empty = report.tokens.length === 0;
  const planToken = planFor ? merged.tokens.find((t) => t.address === planFor) ?? null : null;

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6">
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
          Connected wallet {shortAddress(publicKey.toBase58())} is not the wallet you are viewing. Signing is only available for your own wallet.{" "}
          <a className="text-gain hover:underline" href={`/w/${publicKey.toBase58()}`}>
            View my wallet
          </a>
        </p>
      )}

      {empty ? (
        <Card className="mt-8 p-8 text-center">
          <h2 className="font-display text-2xl">No priced tokens in this wallet</h2>
          <p className="mt-2 text-sm text-ink-2">
            CoinGecko found {report.totalHoldings} holdings on Solana, {report.unpriced.length} of them without a price. There is nothing to sell at a market price.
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
                    <span className={`tabular font-semibold ${merged.pnl.paper >= 0 ? "text-gain" : "text-loss"}`}>
                      {signedUsd(merged.pnl.paper)}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-rule-2">
                    →
                  </span>
                  <span>
                    Exit{" "}
                    <span className={`tabular font-semibold ${merged.pnl.exit >= 0 ? "text-gain" : "text-loss"}`}>
                      {signedUsd(merged.pnl.exit)}
                    </span>
                  </span>
                </div>
                <span className="text-ink-3">
                  Only {merged.pnl.n} of {merged.tokens.length} priced tokens have trade history in CoinGecko PnL.
                </span>
              </Card>
            ) : (
              <Card className="mt-4 grid gap-4 p-5 sm:grid-cols-3">
                <div>
                  <p className="label text-ink-3">Paper PnL</p>
                  <p className={`tabular mt-1 text-2xl font-semibold ${merged.pnl.paper >= 0 ? "text-gain" : "text-loss"}`}>{signedUsd(merged.pnl.paper)}</p>
                  <p className="mt-0.5 text-xs text-ink-3">
                    CoinGecko unrealized PnL, {merged.pnl.n} tracked token{merged.pnl.n === 1 ? "" : "s"}
                  </p>
                </div>
                <div>
                  <p className="label text-ink-3">Exit PnL</p>
                  <p className={`tabular mt-1 text-2xl font-semibold ${merged.pnl.exit >= 0 ? "text-gain" : "text-loss"}`}>{signedUsd(merged.pnl.exit)}</p>
                  <p className="mt-0.5 text-xs text-ink-3">After the haircut on the same tokens</p>
                </div>
                <p className="self-center text-sm text-ink-2">
                  {merged.pnl.paper > 0 && merged.pnl.exit < 0
                    ? `Selling now turns a ${usd(merged.pnl.paper)} paper profit into a ${usd(-merged.pnl.exit)} loss.`
                    : merged.pnl.paper > 0 && merged.pnl.exit < merged.pnl.paper
                    ? `${pct(1 - merged.pnl.exit / merged.pnl.paper, 0)} of the unrealized profit disappears when the pools absorb the sale.`
                    : `Covers ${merged.pnl.n} of ${merged.tokens.length} priced tokens; others have no trade history in CoinGecko PnL.`}
                </p>
              </Card>
            ))}

          <TokenTable tokens={merged.tokens} quotes={quotes} parts={parts} onPlan={setPlanFor} focusRequest={inspectMint} />

          <QuoteTable candidates={report.quoteCandidates} quotes={quotes} parts={parts} quoting={quoting} errors={merged.errors} medianError={merged.medianError} tokens={merged.tokens} />

          {report.unpriced.length > 0 && (
            <Card className="mt-4 p-4">
              <h2 className="font-display text-lg text-ink">No price ({report.unpriced.length})</h2>
              <p className="mt-0.5 text-xs text-ink-3">CoinGecko returned no price for these tokens. They are left out of the paper total and count as $0.</p>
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
    </main>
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
  return (
    <Card className="mt-6 p-5">
      <h2 className="font-display text-xl text-ink">How these numbers are calculated</h2>
      <ul className="mt-3 grid gap-2 text-sm leading-relaxed text-ink-2 md:grid-cols-2">
        <li>
          <b className="text-ink">Paper value</b> is CoinGecko <code>value_usd</code> per holding, not recalculated. The exception is SOL, USDC and USDT, which use
          CoinGecko&apos;s market price: the wallet endpoint&apos;s price for SOL can lag it by a few percent.
        </li>
        <li>
          <b className="text-ink">Exit value (estimate)</b> assumes a constant-product pool: with one-sided depth D and position V′, you receive D·V′ ÷ (D + V′), minus the swap
          fee. D is what the pools that traded in the last 24 hours hold of the token, and V′ is your position at the price of the pool that traded the most, which is fresher than the
          wallet&apos;s price. So an estimate can sit slightly above paper value.
        </li>
        <li>
          <b className="text-ink">The {report.assumptions.deepTokens} largest tokens</b> use their pools&apos; actual balances on each side (up to 20 pools each, CoinGecko pool
          composition). A pool that holds less than half as much on the other side pays out at most that other side. Every other token uses <code>total_reserve_in_usd</code> from the
          balances endpoint with a fresh price, and counts as $0 when CoinGecko shows no 24h volume for it.
        </li>
        <li>
          <b className="text-ink">Pools with no trades in 24 hours do not count</b> when another pool did trade. When none did, the token is still valued if its largest pool traded
          within the last {QUIET_DAYS_MAX} days, and is flagged. No trade has tested those balances, so above {usd(QUIET_UNTESTED_MAX_USD)} only what the pools hold of SOL, USDC,
          USDT and tokens with a market price counts. Past {QUIET_DAYS_MAX} days most reported reserves are stale: a pool then counts only when it is a constant-product pool
          against SOL, USDC or USDT and one of the token&apos;s largest holders (CoinGecko top holders) still holds the token balance the pool reports, up to{" "}
          {usd(QUIET_UNTESTED_MAX_USD)} in all. Otherwise the token is counted as $0 until a live quote confirms a price.
        </li>
        <li>
          <b className="text-ink">pump.fun bonding curves</b> trade as a constant product over virtual reserves: 30 SOL and 279.9 million tokens more than the curve holds. A
          coin still on its curve is valued with that curve: depth is the virtual SOL reserve, one sale takes out at most the SOL really in it, and the fee is the curve&apos;s own
          1.25%. A curve does not count once its coin trades on PumpSwap and the curve itself stopped trading (it has completed), nor when it is another coin&apos;s curve priced in
          this token (selling into it buys that coin).
        </li>
        <li>
          <b className="text-ink">Pools paired with a token nobody prices</b> are believed only so far. A pool&apos;s dollar figures come from its own last trades, so two worthless
          tokens paired with each other can report any amount. What a token&apos;s pools hold in tokens without a CoinGecko market price counts up to {UNLISTED_SIDE_MAX_RATIO}× what its
          pools hold in SOL, USDC, USDT and tokens that have one, and at least up to {usd(UNLISTED_SIDE_MAX_USD)}. A token cut by this rule is flagged Unpriced pair.
        </li>
        <li>
          <b className="text-ink">The {QUOTE_TOKENS} largest positions</b> are replaced by a live Jupiter quote for selling the full balance into USDC when one is available. So are up
          to {WEIGHTY_QUOTE_TOKENS} smaller positions whose estimate is at least {pct(WEIGHTY_SHARE, 0)} of the wallet&apos;s exit value, and up to {QUIET_QUOTE_TOKENS} tokens
          whose pools did not trade in 24 hours. When that quote pays under 75% of paper value, the {PART_TOKENS} largest such positions are also quoted at 50%, 25%, 10%
          and 3% of the balance: if a part pays as much as everything, the exit value counts that one order and the token is flagged Sell in parts. When the full balance has no route,
          3% of it is quoted first: if that has no route either, the token counts as $0 (in the accuracy study no such position sold at a larger size); otherwise the other parts are
          quoted too.
        </li>
        <li>
          <b className="text-ink">Concentrated-liquidity pools</b> (Orca Whirlpool, Raydium CLMM, Meteora DLMM) keep liquidity near the current price, which their reserves do not
          show. For the {report.assumptions.tradeTokens} largest tokens their depth is measured from how far the pool&apos;s own recent trades moved its price (CoinGecko pool trades), and
          one sale takes out at most the pool&apos;s other side. With too few trades the old rule applies (1.6× half the reserve) and the token is marked Low confidence.
        </li>
        <li>
          <b className="text-ink">The swap fee is measured</b> from the same trades: buys and sells of a pool execute apart by twice its fee. Pools in the study charged from 0.01% to
          3.6%. Where there are no trades to measure it from, {pct(report.assumptions.fee)} is assumed.
        </li>
        <li>
          <b className="text-ink">Pool figures are brought up to date.</b> A pool&apos;s dollar figures use the price of its other token (usually SOL) as of some earlier moment. The model
          multiplies them by that token&apos;s current market price ÷ the price the pool used (CoinGecko market price, for SOL, USDC and USDT), which matters most for tokens that have
          not traded for days.
        </li>
        <li>
          <b className="text-ink">Liquidity removals</b> come from CoinGecko liquidity events, which only cover PumpSwap and Meteora DAMM v2 pools. Other pools show Not covered.
        </li>
        <li>
          <b className="text-ink">SOL, USDC and USDT</b> are treated as fully liquid, at CoinGecko&apos;s market price. Tokens without a price are excluded and count as $0.
        </li>
      </ul>
      <details className="mt-4 text-xs text-ink-3">
        <summary className="cursor-pointer hover:text-ink-2">Data sources for this report</summary>
        <ul className="mt-2 space-y-1">
          {report.sources.map((s) => (
            <li key={s.endpoint}>
              {s.endpoint} · {utc(s.fetchedAt)}
            </li>
          ))}
          <li>Jupiter GET /swap/v2/order · fetched per token, see the comparison table</li>
        </ul>
      </details>
    </Card>
  );
}
