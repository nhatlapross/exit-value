"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isSolanaAddress, shortAddress } from "@/lib/address";
import { applyLiveQuote, medianAbs, walletTotals } from "@/lib/engine/exit";
import type { Flag } from "@/lib/engine/types";
import { pct, signedUsd, usd, utc } from "@/lib/format";
import type { QuoteResponse, TokenReport, WalletReport } from "@/lib/report-types";
import { ExitPlan } from "../../components/ExitPlan";
import { Headline } from "../../components/Headline";
import { QuoteTable } from "../../components/QuoteTable";
import { TokenTable } from "../../components/TokenTable";
import { Attribution, Card, Info } from "../../components/ui";
import { WalletInput } from "../../components/WalletInput";

type State = { kind: "loading" } | { kind: "error"; message: string; status?: number } | { kind: "ready"; report: WalletReport };

const NO_ROUTE: Flag = {
  code: "no_route",
  label: "No route",
  severity: "warn",
  detail: "Jupiter returned no route to sell this token into USDC. The estimate is kept.",
  evidence: [{ label: "Jupiter /swap/v2/order", value: "Failed to get quotes" }],
};

export function Report({ address }: { address: string }) {
  const valid = isSolanaAddress(address);
  const [state, setState] = useState<State>(valid ? { kind: "loading" } : { kind: "error", message: "That is not a valid Solana wallet address.", status: 400 });
  const [quotes, setQuotes] = useState<Record<string, QuoteResponse>>({});
  const [quoting, setQuoting] = useState(false);
  const quotesRef = useRef(quotes);
  useEffect(() => {
    quotesRef.current = quotes;
  }, [quotes]);
  const [reloadKey, setReloadKey] = useState(0);
  const [planFor, setPlanFor] = useState<string | null>(null);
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

  // Live quotes, one at a time (Jupiter rate limit), for the 10 largest positions.
  const candidatesKey = report ? report.quoteCandidates.map((c) => `${c.address}:${c.amountRaw}`).join(",") : "";
  // Recompute only when the set of tokens to quote changes, or on a manual refresh.
  const candidates = useMemo(() => report?.quoteCandidates ?? [], [candidatesKey, reloadKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (candidates.length === 0) return;
    let cancelled = false;
    const ctrl = new AbortController();
    (async () => {
      setQuoting(true);
      for (const c of candidates) {
        if (quotesRef.current[c.address]) continue;
        if (cancelled) break;
        try {
          const r = await fetch(`/api/quote?mint=${c.address}&amount=${c.amountRaw}&estimate=${c.estimate}`, { signal: ctrl.signal });
          const q = (await r.json()) as QuoteResponse;
          if (!cancelled && r.ok) setQuotes((prev) => ({ ...prev, [c.address]: q }));
        } catch {
          if (cancelled) break;
        }
      }
      if (!cancelled) setQuoting(false);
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
      if (q.status === "ok" && q.quoteUsd !== null) {
        const live = applyLiveQuote(t, q.quoteUsd) as TokenReport;
        const pnl = t.pnl ? { ...t.pnl, exitPnl: t.pnl.paperPnl + live.exitValue - t.paperValue } : null;
        return { ...live, pnl, flags: t.flags.filter((f) => f.code !== "low_confidence") };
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
    const errors = Object.values(quotes)
      .map((q) => q.error)
      .filter((e): e is number => e !== null);
    return { tokens, totals, pnl, medianError: medianAbs(errors) };
  }, [report, quotes]);

  const reload = useCallback(() => {
    setState({ kind: "loading" });
    setReloadKey((k) => k + 1);
  }, []);

  if (state.kind === "loading") return <Loading address={address} />;
  if (state.kind === "error") return <ErrorView address={address} message={state.message} onRetry={valid ? reload : undefined} />;
  if (!report || !merged) return null;

  const empty = report.tokens.length === 0;
  const planToken = planFor ? merged.tokens.find((t) => t.address === planFor) ?? null : null;

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
            Wallet{" "}
            <a href={`https://solscan.io/account/${address}`} target="_blank" rel="noopener noreferrer" className="font-mono text-zinc-300 hover:text-white" title={address}>
              {shortAddress(address)}
            </a>
          </h1>
          <p className="mt-1 text-xs text-zinc-500">
            Data fetched {utc(report.fetchedAt)} · {report.totalHoldings} holdings on Solana ·{" "}
            <button type="button" onClick={reload} className="underline decoration-zinc-700 underline-offset-2 hover:text-zinc-300">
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
        <p className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-400">
          Connected wallet {shortAddress(publicKey.toBase58())} is not the wallet you are viewing. Signing is only available for your own wallet.{" "}
          <a className="text-emerald-400 hover:underline" href={`/w/${publicKey.toBase58()}`}>
            View my wallet
          </a>
        </p>
      )}

      {empty ? (
        <Card className="mt-8 p-8 text-center">
          <h2 className="text-lg font-semibold">No priced tokens in this wallet</h2>
          <p className="mt-2 text-sm text-zinc-400">
            CoinGecko found {report.totalHoldings} holdings on Solana, {report.unpriced.length} of them without a price. There is nothing to sell at a market price.
          </p>
          <div className="mx-auto mt-6 max-w-xl">
            <WalletInput compact />
          </div>
        </Card>
      ) : (
        <>
          <Headline totals={merged.totals} quoting={quoting} quotesDone={Object.keys(quotes).length} quotesTotal={report.quoteCandidates.length} />

          {merged.pnl && (
            <Card className="mt-4 grid gap-4 p-5 sm:grid-cols-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Paper PnL
                  <Info>Sum of CoinGecko unrealized_pnl_usd for the {merged.pnl.n} held tokens it tracks (GET /onchain/wallets/{"{address}"}/pnl). Profit if you could sell at market price.</Info>
                </p>
                <p className={`tabular mt-1 text-2xl font-semibold ${merged.pnl.paper >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{signedUsd(merged.pnl.paper)}</p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
                  Exit PnL
                  <Info>Paper PnL minus the haircut on the same tokens: unrealized PnL + (exit value − paper value). Profit if you sold everything now.</Info>
                </p>
                <p className={`tabular mt-1 text-2xl font-semibold ${merged.pnl.exit >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{signedUsd(merged.pnl.exit)}</p>
              </div>
              <p className="self-center text-sm text-zinc-400">
                {merged.pnl.paper > 0 && merged.pnl.exit < 0
                  ? `Selling now turns a ${usd(merged.pnl.paper)} paper profit into a ${usd(-merged.pnl.exit)} loss.`
                  : merged.pnl.paper > 0 && merged.pnl.exit < merged.pnl.paper
                  ? `${pct(1 - merged.pnl.exit / merged.pnl.paper, 0)} of the unrealized profit disappears when the pools absorb the sale.`
                  : `Covers ${merged.pnl.n} of ${merged.tokens.length} priced tokens; others have no trade history in CoinGecko PnL.`}
              </p>
            </Card>
          )}

          <TokenTable tokens={merged.tokens} quotes={quotes} onPlan={setPlanFor} />

          <QuoteTable candidates={report.quoteCandidates} quotes={quotes} quoting={quoting} medianError={merged.medianError} tokens={merged.tokens} />

          {report.unpriced.length > 0 && (
            <Card className="mt-6 p-5">
              <h2 className="text-sm font-semibold text-zinc-200">
                No price ({report.unpriced.length})
                <Info>CoinGecko returned price_usd = null. These tokens are excluded from the paper total and their exit value is $0.</Info>
              </h2>
              <p className="mt-2 flex flex-wrap gap-2 text-xs text-zinc-400">
                {report.unpriced.map((t) => (
                  <a key={t.address} href={`https://solscan.io/token/${t.address}`} target="_blank" rel="noopener noreferrer" className="rounded border border-zinc-800 px-2 py-1 hover:border-zinc-600">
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
        <ul className="mt-6 space-y-1 text-xs text-amber-300/80">
          {report.warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}

      <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-6 text-xs text-zinc-500">
        <Attribution />
        <span>
          Live quotes by{" "}
          <a href="https://jup.ag" target="_blank" rel="noopener noreferrer" className="text-zinc-300 hover:text-white">
            Jupiter
          </a>
          . Not financial advice.
        </span>
      </footer>

      {planToken && <ExitPlan token={planToken} quote={quotes[planToken.address] ?? null} isOwner={isOwner} owner={address} onClose={() => setPlanFor(null)} />}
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
      className="h-9 rounded-lg border border-zinc-700 px-3 text-sm text-zinc-300 hover:border-zinc-500 hover:text-white"
    >
      {copied ? "Link copied" : "Share"}
    </button>
  );
}

function Loading({ address }: { address: string }) {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6" aria-busy="true">
      <p className="text-sm text-zinc-400">
        Reading <span className="font-mono">{shortAddress(address)}</span>: balances, pools and liquidity events from CoinGecko…
      </p>
      <div className="mt-6 grid animate-pulse gap-4 sm:grid-cols-2">
        <div className="h-36 rounded-2xl bg-zinc-900" />
        <div className="h-36 rounded-2xl bg-zinc-900" />
      </div>
      <div className="mt-6 h-64 animate-pulse rounded-2xl bg-zinc-900" />
    </main>
  );
}

function ErrorView({ address, message, onRetry }: { address: string; message: string; onRetry?: () => void }) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-16 sm:px-6">
      <Card className="p-8">
        <h1 className="text-lg font-semibold">Could not load this wallet</h1>
        <p className="mt-2 text-sm text-zinc-400">{message}</p>
        <p className="mt-1 break-all font-mono text-xs text-zinc-600">{address}</p>
        <div className="mt-6 flex flex-col gap-3">
          {onRetry && (
            <button type="button" onClick={onRetry} className="h-10 w-fit rounded-lg border border-zinc-700 px-4 text-sm hover:border-zinc-500">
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
      <h2 className="text-sm font-semibold text-zinc-200">How these numbers are calculated</h2>
      <ul className="mt-3 grid gap-2 text-sm leading-relaxed text-zinc-400 md:grid-cols-2">
        <li>
          <b className="text-zinc-200">Paper value</b> is CoinGecko <code>value_usd</code> per holding, not recalculated.
        </li>
        <li>
          <b className="text-zinc-200">Exit value (estimate)</b> assumes a constant-product pool: with one-sided depth D = reserves ÷ 2 and position V, you receive D·V ÷ (D + V), minus a{" "}
          {pct(report.assumptions.fee)} swap fee.
        </li>
        <li>
          <b className="text-zinc-200">The {report.assumptions.deepTokens} largest tokens</b> use the sum of their pools&apos; <code>reserve_in_usd</code> (up to 20 pools). The rest use{" "}
          <code>total_reserve_in_usd</code> from the balances endpoint.
        </li>
        <li>
          <b className="text-zinc-200">The 10 largest positions</b> are replaced by a live Jupiter quote for selling the full balance into USDC when one is available.
        </li>
        <li>
          <b className="text-zinc-200">Concentrated-liquidity pools</b> (Orca Whirlpool, Raydium CLMM, Meteora DLMM) do not follow the constant-product curve; those tokens are marked Low confidence.
        </li>
        <li>
          <b className="text-zinc-200">The {pct(report.assumptions.fee)} fee is an assumption</b>: CoinGecko pool data has no fee field.
        </li>
        <li>
          <b className="text-zinc-200">Liquidity removals</b> come from CoinGecko liquidity events, which only cover PumpSwap and Meteora DAMM v2 pools. Other pools show Not covered.
        </li>
        <li>
          <b className="text-zinc-200">SOL, USDC and USDT</b> are treated as fully liquid. Tokens without a price are excluded and count as $0.
        </li>
      </ul>
      <details className="mt-4 text-xs text-zinc-500">
        <summary className="cursor-pointer hover:text-zinc-300">Data sources for this report</summary>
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
