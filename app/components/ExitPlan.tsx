"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { VersionedTransaction } from "@solana/web3.js";
import { useEffect, useMemo, useState } from "react";
import { buildPlan, DEFAULT_PARTICIPATION, MAX_PARTICIPATION, MIN_PARTICIPATION } from "@/lib/engine/plan";
import { amount, days, pct, usd } from "@/lib/format";
import type { QuoteResponse, TokenReport } from "@/lib/report-types";
import { Info } from "./ui";

interface Order {
  transaction: string;
  requestId: string;
  inAmount: string;
  outAmount: string;
  minOutAmount: string;
  slippageBps: number;
  priceImpactPct: number | null;
  feeBps: number | null;
  router: string | null;
  fetchedAt: string;
}

type Step =
  | { kind: "idle" }
  | { kind: "ordering" }
  | { kind: "review"; order: Order }
  | { kind: "signing"; order: Order }
  | { kind: "sending"; order: Order }
  | { kind: "done"; signature: string; outAmount?: string }
  | { kind: "failed"; message: string; signature?: string };

const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

/** Raw amount × fraction using integer math (fraction resolved to 1e-6). */
function scaleRaw(raw: string, fraction: number): string {
  const f = BigInt(Math.max(0, Math.min(1_000_000, Math.round(fraction * 1_000_000))));
  return ((BigInt(raw) * f) / BigInt(1_000_000)).toString();
}

function toUi(raw: string, decimals: number): string {
  const s = raw.padStart(decimals + 1, "0");
  const int = s.slice(0, s.length - decimals);
  const frac = decimals ? s.slice(-decimals).replace(/0+$/, "") : "";
  return frac ? `${int}.${frac}` : int;
}

export function ExitPlan({ token, quote, isOwner, owner, onClose }: { token: TokenReport; quote: QuoteResponse | null; isOwner: boolean; owner: string; onClose: () => void }) {
  const [r, setR] = useState(DEFAULT_PARTICIPATION);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const { publicKey, signTransaction } = useWallet();

  const plan = useMemo(
    () => buildPlan({ paperValue: token.paperValue, depthUsd: token.depthUsd ?? 0, volume24hUsd: token.volume24hUsd ?? 0, participation: r }),
    [token, r],
  );
  const g = plan.gradual;
  const trancheRaw = g ? scaleRaw(token.amountRaw, g.firstTrancheFraction) : "0";
  const trancheUi = toUi(trancheRaw, token.decimals);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);


  async function prepare() {
    if (!publicKey) return;
    setStep({ kind: "ordering" });
    try {
      const res = await fetch("/api/order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mint: token.address, amount: trancheRaw, taker: publicKey.toBase58() }),
      });
      const j = await res.json();
      if (!res.ok) return setStep({ kind: "failed", message: j.error ?? `Order failed (${res.status}).` });
      setStep({ kind: "review", order: j as Order });
    } catch {
      setStep({ kind: "failed", message: "Network error while creating the order." });
    }
  }

  async function signAndSend(order: Order) {
    if (!signTransaction) return setStep({ kind: "failed", message: "This wallet cannot sign transactions." });
    setStep({ kind: "signing", order });
    let signed: VersionedTransaction;
    try {
      signed = await signTransaction(VersionedTransaction.deserialize(b64ToBytes(order.transaction)));
    } catch (e) {
      return setStep({ kind: "failed", message: `Signing was cancelled or failed: ${(e as Error).message}` });
    }
    setStep({ kind: "sending", order });
    try {
      const res = await fetch("/api/order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "execute", signedTransaction: bytesToB64(signed.serialize()), requestId: order.requestId }),
      });
      const j = await res.json();
      if (j.status === "Success" && j.signature) setStep({ kind: "done", signature: j.signature, outAmount: j.totalOutputAmount ?? j.outputAmountResult });
      else setStep({ kind: "failed", message: `${j.error ?? "Transaction failed."}${j.code !== undefined ? ` (code ${j.code})` : ""}`, signature: j.signature });
    } catch {
      setStep({ kind: "failed", message: "Network error while sending. Check the explorer before retrying." });
    }
  }

  const liveNow = quote?.status === "ok" ? quote.quoteUsd : null;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-6" onClick={onClose} role="dialog" aria-modal="true" aria-label={`Exit plan for ${token.symbol}`}>
      <div onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl border border-zinc-800 bg-zinc-950 p-5 shadow-2xl sm:rounded-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-wider text-zinc-500">Exit plan</p>
            <h2 className="mt-0.5 text-xl font-semibold">
              {token.symbol} <span className="text-sm font-normal text-zinc-500">· {amount(token.balance)} tokens · paper {usd(token.paperValue)}</span>
            </h2>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-2 py-1 text-zinc-500 hover:bg-zinc-800 hover:text-white" aria-label="Close">
            ✕
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-zinc-800 p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Sell now
              <Info>Sell the full balance in one order. Model: D·V ÷ (D + V) × (1 − fee). Live quote: Jupiter /order for the full balance.</Info>
            </p>
            <p className="tabular mt-2 text-2xl font-semibold">{usd(liveNow ?? plan.sellNow.exitValue)}</p>
            <p className="mt-1 text-xs text-zinc-500">
              {liveNow !== null ? `Live Jupiter quote · model ${usd(plan.sellNow.exitValue)}` : `Model estimate · price impact ${pct(plan.sellNow.priceImpact)}`}
            </p>
          </div>
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Sell gradually
              <Info>One tranche per day of r × 24h volume. Lower bound: nobody buys between tranches (same as selling at once). Upper bound: the pool fully refills between tranches.</Info>
            </p>
            {g ? (
              <>
                <p className="tabular mt-2 text-2xl font-semibold text-emerald-300">
                  {g.tranches === 1 ? usd(g.lowerBound) : `${usd(g.lowerBound)} – ${usd(g.upperBound)}`}
                </p>
                <p className="mt-1 text-xs text-zinc-500">
                  {g.tranches === 1
                    ? `One day of ${pct(r, 0)} volume covers the whole position, so this equals selling now.`
                    : `${g.tranches} tranches of ${usd(g.trancheUsd)} · ${days(g.daysToExit)}`}
                </p>
              </>
            ) : (
              <p className="mt-2 text-sm text-zinc-400">No 24h volume data, so no volume-based plan.</p>
            )}
          </div>
        </div>

        {g && (
          <div className="mt-5">
            <label htmlFor="participation" className="flex items-center justify-between text-sm text-zinc-300">
              <span>
                Share of daily volume per tranche
                <Info>r: what share of the token&apos;s 24h trading volume you sell each day. Higher is faster but moves the price more.</Info>
              </span>
              <span className="tabular font-semibold text-emerald-300">{pct(r, 0)}</span>
            </label>
            <input
              id="participation"
              type="range"
              min={MIN_PARTICIPATION * 100}
              max={MAX_PARTICIPATION * 100}
              step={1}
              value={Math.round(r * 100)}
              onChange={(e) => {
                setR(Number(e.target.value) / 100);
                // A changed tranche invalidates a prepared order.
                setStep((s) => (s.kind === "review" || s.kind === "failed" ? { kind: "idle" } : s));
              }}
              className="mt-2 w-full accent-emerald-400"
            />
            <div className="flex justify-between text-[11px] text-zinc-500">
              <span>5%</span>
              <span>24h volume {usd(token.volume24hUsd)}</span>
              <span>20%</span>
            </div>
          </div>
        )}

        <ul className="mt-5 space-y-1.5 rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 text-xs leading-relaxed text-zinc-400">
          {plan.assumptions.map((a) => (
            <li key={a}>• {a}</li>
          ))}
          {token.lowConfidence && <li className="text-amber-300">• Main pool is concentrated liquidity ({token.mainPoolDex}); the model is low confidence here.</li>}
        </ul>

        <div className="mt-5 border-t border-zinc-800 pt-5">
          <h3 className="text-sm font-semibold">Sell the first tranche</h3>
          {!g ? (
            <p className="mt-1 text-sm text-zinc-400">Unavailable without a gradual plan.</p>
          ) : !publicKey ? (
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-zinc-400">
              <WalletMultiButton />
              <span>Connect the wallet {owner.slice(0, 4)}… to sign. Read-only until then.</span>
            </div>
          ) : !isOwner ? (
            <p className="mt-1 text-sm text-zinc-400">The connected wallet is not this wallet. Only the owner can sign.</p>
          ) : (
            <SignPanel step={step} token={token} trancheUi={trancheUi} trancheUsd={g.trancheUsd} onPrepare={prepare} onSign={signAndSend} onReset={() => setStep({ kind: "idle" })} />
          )}
          <p className="mt-3 text-[11px] text-zinc-600">You sign in your own wallet. Exit Value never holds keys or funds. Not financial advice.</p>
        </div>
      </div>
    </div>
  );
}

function SignPanel({
  step,
  token,
  trancheUi,
  trancheUsd,
  onPrepare,
  onSign,
  onReset,
}: {
  step: Step;
  token: TokenReport;
  trancheUi: string;
  trancheUsd: number;
  onPrepare: () => void;
  onSign: (o: Order) => void;
  onReset: () => void;
}) {
  if (step.kind === "idle" || step.kind === "ordering") {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={step.kind === "ordering"}
          onClick={onPrepare}
          className="h-10 rounded-lg bg-emerald-500 px-4 text-sm font-semibold text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
        >
          {step.kind === "ordering" ? "Getting order…" : `Review sale of ${amount(trancheUi)} ${token.symbol}`}
        </button>
        <span className="text-xs text-zinc-500">≈ {usd(trancheUsd)} at paper value, into USDC</span>
      </div>
    );
  }
  if (step.kind === "review" || step.kind === "signing" || step.kind === "sending") {
    const o = step.order;
    const out = Number(o.outAmount) / 1e6;
    const min = Number(o.minOutAmount) / 1e6;
    return (
      <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">Check before signing</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <dt className="text-zinc-400">You sell</dt>
          <dd className="tabular text-right font-medium">
            {amount(toUi(o.inAmount, token.decimals))} {token.symbol}
          </dd>
          <dt className="text-zinc-400">Expected USDC</dt>
          <dd className="tabular text-right">{usd(out)}</dd>
          <dt className="text-zinc-400">Minimum USDC received</dt>
          <dd className="tabular text-right text-lg font-semibold text-emerald-300">{usd(min)}</dd>
          <dt className="text-zinc-400">Max slippage</dt>
          <dd className="tabular text-right">{(o.slippageBps / 100).toFixed(2)}%</dd>
          <dt className="text-zinc-400">Price impact</dt>
          <dd className="tabular text-right">{o.priceImpactPct === null ? "—" : `${o.priceImpactPct.toFixed(2)}%`}</dd>
          <dt className="text-zinc-400">Route</dt>
          <dd className="text-right text-zinc-300">Jupiter {o.router ?? ""}</dd>
        </dl>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={step.kind !== "review"}
            onClick={() => onSign(o)}
            className="h-10 rounded-lg bg-emerald-500 px-4 text-sm font-semibold text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
          >
            {step.kind === "signing" ? "Approve in your wallet…" : step.kind === "sending" ? "Sending…" : "Sign and send"}
          </button>
          <button type="button" disabled={step.kind !== "review"} onClick={onReset} className="h-10 rounded-lg border border-zinc-700 px-4 text-sm hover:border-zinc-500 disabled:opacity-60">
            Cancel
          </button>
        </div>
        <p className="mt-2 text-[11px] text-zinc-500">Orders expire within about a minute. If signing fails with an expiry error, review again.</p>
      </div>
    );
  }
  if (step.kind === "done") {
    return (
      <div className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4 text-sm">
        <p className="font-semibold text-emerald-300">Sale confirmed{step.outAmount ? `: received ${usd(Number(step.outAmount) / 1e6)} USDC` : ""}</p>
        <a href={`https://solscan.io/tx/${step.signature}`} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all font-mono text-xs text-emerald-200 underline">
          View on Solscan: {step.signature}
        </a>
        <button type="button" onClick={onReset} className="mt-3 text-xs text-zinc-400 hover:text-white">
          Done
        </button>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm">
      <p className="font-semibold text-rose-300">Sale did not go through</p>
      <p className="mt-1 text-rose-200/90">{step.message}</p>
      {step.signature && (
        <a href={`https://solscan.io/tx/${step.signature}`} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all font-mono text-xs underline">
          {step.signature}
        </a>
      )}
      <button type="button" onClick={onReset} className="mt-3 h-9 rounded-lg border border-zinc-700 px-3 text-xs hover:border-zinc-500">
        Try again
      </button>
    </div>
  );
}
