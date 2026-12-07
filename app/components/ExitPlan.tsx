"use client";

import { useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { VersionedTransaction } from "@solana/web3.js";
import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_FEE } from "@/lib/engine/exit";
import { buildPlan, DEFAULT_PARTICIPATION, MAX_PARTICIPATION, MIN_PARTICIPATION } from "@/lib/engine/plan";
import { amount, days, pct, usd } from "@/lib/format";
import { buildIcs, MAX_PLAN_REMINDERS, planReminders } from "@/lib/ics";
import type { QuoteResponse, TokenReport } from "@/lib/report-types";
import { simulateCpmmSlice } from "./report/ExitCurveSparkline";
import { TokenIcon } from "./TokenIcon";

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

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

const DRAIN_PRESETS = [0, 25, 50, 75];

export function ExitPlan({ token, quote, isOwner, owner, onClose }: { token: TokenReport; quote: QuoteResponse | null; isOwner: boolean; owner: string; onClose: () => void }) {
  const [r, setR] = useState(DEFAULT_PARTICIPATION);
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [copied, setCopied] = useState(false);
  const [stressOpen, setStressOpen] = useState(false);
  const [drainPct, setDrainPct] = useState(50);
  const { publicKey, signTransaction } = useWallet();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const plan = useMemo(
    () => buildPlan({ paperValue: token.poolValueUsd ?? token.paperValue, depthUsd: token.depthUsd ?? 0, capUsd: token.depthCapUsd, volume24hUsd: token.volume24hUsd ?? 0, participation: r, fee: token.fee ?? undefined, feeMeasured: token.feeMeasured, feeFromCurve: token.feeFromCurve }),
    [token, r],
  );
  const g = plan.gradual;
  const trancheRaw = g ? scaleRaw(token.amountRaw, g.firstTrancheFraction) : "0";
  const trancheUi = toUi(trancheRaw, token.decimals);

  // Body scroll lock, initial focus, focus restoration, Escape-to-close, and Tab focus trap.
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    closeBtnRef.current?.focus();

    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !dialogRef.current) return;
      const nodes = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null,
      );
      if (nodes.length === 0) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !dialogRef.current.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus();
    };
  }, [onClose]);

  const stressed = useMemo(() => {
    const depth = token.depthUsd ?? 0;
    const pos = token.poolValueUsd ?? token.paperValue;
    if (depth <= 0 || pos <= 0) return null;
    return simulateCpmmSlice({
      positionUsd: pos,
      depthUsd: depth,
      capUsd: token.depthCapUsd,
      fee: token.fee ?? DEFAULT_FEE,
      fraction: 1,
      lpDrain: drainPct / 100,
    });
  }, [token, drainPct]);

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
  const partSale = token.flags.find((f) => f.code === "part_sale") ?? null;

  // Links that reopen this plan tomorrow: the report with the plan open, and the Blink for the day's tranche.
  const links = () => {
    const origin = window.location.origin;
    return {
      planUrl: `${origin}/w/${owner}?plan=${token.address}`,
      blinkUrl: `https://dial.to/?action=${encodeURIComponent(`solana-action:${origin}/api/actions/sell?mint=${token.address}`)}`,
    };
  };

  function downloadReminders() {
    if (!g) return;
    const now = new Date();
    const ics = buildIcs(planReminders({ symbol: token.symbol, mint: token.address, tranches: g.tranches, participation: r, now, ...links() }), now);
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `exit-plan-${token.symbol.replace(/[^A-Za-z0-9]+/g, "") || "token"}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function copyBlink() {
    const { blinkUrl } = links();
    try {
      await navigator.clipboard.writeText(blinkUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      window.prompt("Copy this Blink link", blinkUrl);
    }
  }

  const baselineSellNow = plan.sellNow.exitValue;
  const stressDelta = stressed ? stressed.exitUsd - baselineSellNow : 0;

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-ink/50 p-0 sm:items-center sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Exit plan for ${token.symbol}`}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-[3px] border border-rule bg-paper p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="label text-ink-3">Exit plan</p>
            <h2 className="font-display mt-1 text-3xl leading-tight">
              <TokenIcon src={token.image} symbol={token.symbol} size={30} className="mr-2.5 align-[-0.2em]" />
              {token.symbol} <span className="font-sans text-sm font-normal text-ink-3">· {amount(token.balance)} tokens · paper {usd(token.paperValue)}</span>
            </h2>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="label rounded-[2px] border border-rule-2 px-2.5 py-1.5 text-ink-2 hover:border-ink hover:text-ink focus:outline-none focus:ring-2 focus:ring-ink/25"
          >
            Close
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <div className="rounded-[3px] border border-rule bg-sheet p-4">
            <p className="label text-ink-3">Sell now</p>
            <p className="tabular mt-2 text-2xl font-semibold">{usd(liveNow ?? plan.sellNow.exitValue)}</p>
            <p className="mt-1 text-xs text-ink-3">
              {liveNow !== null ? `Live Jupiter quote · model ${usd(plan.sellNow.exitValue)}` : `Model estimate · price impact ${pct(plan.sellNow.priceImpact)}`}
            </p>
            {/* The full balance sells worse than a part of it: say so where the user is about to decide. */}
            {partSale && <p className="mt-2 text-xs leading-relaxed text-warn">{partSale.detail}</p>}
          </div>
          <div className="rounded-[3px] border border-gain/30 bg-gain-wash p-4">
            <p className="label text-ink-3">Sell gradually</p>
            {g ? (
              <>
                <p className="tabular mt-2 text-2xl font-semibold text-gain">
                  {/* One tranche is the same single sale as "Sell now", so it shows the same number. */}
                  {g.tranches === 1 ? usd(liveNow ?? g.lowerBound) : `${usd(g.lowerBound)} – ${usd(g.upperBound)}`}
                </p>
                <p className="mt-1 text-xs text-ink-3">
                  {g.tranches === 1
                    ? `One day of ${pct(r, 0)} volume covers the whole position, so this equals selling now.`
                    : `${g.tranches} tranches of ${usd(g.trancheUsd)} · ${days(g.daysToExit)}${liveNow !== null ? ` · model range; the model values selling now at ${usd(plan.sellNow.exitValue)}` : ""}`}
                </p>
              </>
            ) : (
              <p className="mt-2 text-sm text-ink-2">No 24h volume data, so no volume-based plan.</p>
            )}
          </div>
        </div>

        {g && (
          <div className="mt-5">
            <label htmlFor="participation" className="flex items-center justify-between text-sm text-ink-2">
              <span>Share of the token&apos;s daily volume sold per day</span>
              <span className="tabular font-semibold text-gain">{pct(r, 0)}</span>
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
              className="mt-2 w-full accent-ink"
            />
            <div className="flex justify-between text-[11px] text-ink-3">
              <span>5%</span>
              <span>24h volume {usd(token.volume24hUsd)}</span>
              <span>20%</span>
            </div>
          </div>
        )}

        <div className="mt-5 border-t border-rule pt-5">
          <h3 className="text-sm font-semibold">Sell the first tranche</h3>
          {!g ? (
            <p className="mt-1 text-sm text-ink-2">Unavailable without a gradual plan.</p>
          ) : !publicKey ? (
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-ink-2">
              <WalletMultiButton />
              <span>Connect the wallet {owner.slice(0, 4)}… to sign. Read-only until then.</span>
            </div>
          ) : !isOwner ? (
            <p className="mt-1 text-sm text-ink-2">The connected wallet is not this wallet. Only the owner can sign.</p>
          ) : (
            <SignPanel step={step} token={token} trancheUi={trancheUi} trancheUsd={g.trancheUsd} onPrepare={prepare} onSign={signAndSend} onReset={() => setStep({ kind: "idle" })} />
          )}
          <p className="mt-3 text-[11px] text-ink-3">You sign in your own wallet. Exit Value never holds keys or funds. Not financial advice.</p>
        </div>

        {g && g.tranches > 1 && (
          <div className="mt-5 border-t border-rule pt-5">
            <h3 className="text-sm font-semibold">Follow the plan on the other {g.tranches - 1} days</h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-2">
              Nothing is scheduled on-chain and nothing sells by itself: each day you sign that day&apos;s tranche, sized from that day&apos;s 24h volume. The reminders link back to this plan and to
              a Blink whose &quot;Sell today&apos;s tranche&quot; button does the same from any Blink-enabled wallet.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" onClick={downloadReminders} className="h-9 rounded-[3px] border border-rule-2 bg-sheet px-3 text-sm hover:border-ink">
                Add {Math.min(g.tranches - 1, MAX_PLAN_REMINDERS)} daily reminders to my calendar (.ics)
              </button>
              <button type="button" onClick={copyBlink} className="h-9 rounded-[3px] border border-rule-2 bg-sheet px-3 text-sm hover:border-ink">
                {copied ? "Blink link copied" : "Copy the tranche Blink"}
              </button>
            </div>
          </div>
        )}

        <div className="mt-5 space-y-2.5 border-t border-rule pt-4">
          {stressed && (
            <div className="rounded-[2px] border border-rule bg-sheet px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={stressOpen}
                  onClick={() => setStressOpen((v) => !v)}
                  className="flex w-full items-center justify-between text-left font-mono text-[11px] font-medium uppercase tracking-wider text-ink-2 hover:text-ink"
                >
                  <span>LP drain stress test</span>
                  <span className="text-ink-3">{stressOpen ? "Hide −" : "Simulate +"}</span>
                </button>
              </div>
              {stressOpen && (
                <div className="mt-3 border-t border-rule pt-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="lp-drain-slider" className="text-ink-2">
                      If LPs pull <span className="tabular font-semibold text-loss">{drainPct}%</span> of current pool depth ({usd(token.depthUsd)}):
                    </label>
                    <div className="flex gap-1">
                      {DRAIN_PRESETS.map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setDrainPct(p)}
                          className={`rounded-[2px] border px-1.5 py-0.5 font-mono text-[10px] transition ${
                            drainPct === p
                              ? "border-ink bg-ink text-paper"
                              : "border-rule-2 bg-paper text-ink-2 hover:border-ink hover:text-ink"
                          }`}
                        >
                          {p}%
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    id="lp-drain-slider"
                    type="range"
                    min={0}
                    max={75}
                    step={5}
                    value={drainPct}
                    onChange={(e) => setDrainPct(Number(e.target.value))}
                    className="mt-2 w-full accent-ink"
                  />
                  <div className="mt-2.5 grid grid-cols-3 gap-2 rounded-[2px] border border-rule bg-paper p-2.5 text-[11px]">
                    <div>
                      <span className="block text-ink-3">Stressed exit</span>
                      <span className="tabular font-semibold text-ink">{usd(stressed.exitUsd)}</span>
                    </div>
                    <div>
                      <span className="block text-ink-3">vs baseline model</span>
                      <span className={`tabular font-semibold ${stressDelta < -0.5 ? "text-loss" : "text-ink-2"}`}>
                        {stressDelta < -0.01 ? `−${usd(-stressDelta)}` : "$0.00"}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-ink-3">Stressed haircut</span>
                      <span className={`tabular font-semibold ${stressed.haircut > 0.25 ? "text-loss" : stressed.haircut > 0.05 ? "text-warn" : "text-ink"}`}>
                        {pct(stressed.haircut)}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1.5 text-[10.5px] text-ink-3">
                    Constant-product stress estimate scaling depth D and cap by {100 - drainPct}% (zero extra API calls).
                  </p>
                </div>
              )}
            </div>
          )}

          <details className="rounded-[2px] border border-rule bg-sheet px-3.5 py-2.5 text-xs text-ink-2">
            <summary className="cursor-pointer font-mono text-[11px] font-medium uppercase tracking-wider text-ink-2 hover:text-ink">
              Model assumptions ({plan.assumptions.length + (token.lowConfidence ? 1 : 0)})
            </summary>
            <ul className="mt-2.5 list-disc space-y-1.5 pl-5 leading-relaxed marker:text-rule-2">
              {plan.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
              {token.lowConfidence && <li className="text-warn">Main pool is concentrated liquidity ({token.mainPoolDex}); the model is low confidence here.</li>}
            </ul>
          </details>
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
          className="h-10 rounded-[3px] bg-ink px-4 text-sm font-semibold text-paper transition hover:bg-ink-2 disabled:opacity-60"
        >
          {step.kind === "ordering" ? "Getting order…" : `Review sale of ${amount(trancheUi)} ${token.symbol}`}
        </button>
        <span className="text-xs text-ink-3">≈ {usd(trancheUsd)} at paper value, into USDC</span>
      </div>
    );
  }
  if (step.kind === "review" || step.kind === "signing" || step.kind === "sending") {
    const o = step.order;
    const out = Number(o.outAmount) / 1e6;
    const min = Number(o.minOutAmount) / 1e6;
    return (
      <div className="mt-3 rounded-[3px] border border-warn/30 bg-warn-wash p-4">
        <p className="text-xs font-semibold uppercase tracking-wider text-warn">Check before signing</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <dt className="text-ink-2">You sell</dt>
          <dd className="tabular text-right font-medium">
            {amount(toUi(o.inAmount, token.decimals))} {token.symbol}
          </dd>
          <dt className="text-ink-2">Expected USDC</dt>
          <dd className="tabular text-right">{usd(out)}</dd>
          <dt className="text-ink-2">Minimum USDC received</dt>
          <dd className="tabular text-right text-lg font-semibold text-gain">{usd(min)}</dd>
          <dt className="text-ink-2">Max slippage</dt>
          <dd className="tabular text-right">{(o.slippageBps / 100).toFixed(2)}%</dd>
          <dt className="text-ink-2">Price impact</dt>
          <dd className="tabular text-right">{o.priceImpactPct === null ? "—" : `${o.priceImpactPct.toFixed(2)}%`}</dd>
          <dt className="text-ink-2">Route</dt>
          <dd className="text-right text-ink-2">Jupiter {o.router ?? ""}</dd>
        </dl>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            disabled={step.kind !== "review"}
            onClick={() => onSign(o)}
            className="h-10 rounded-[3px] bg-ink px-4 text-sm font-semibold text-paper transition hover:bg-ink-2 disabled:opacity-60"
          >
            {step.kind === "signing" ? "Approve in your wallet…" : step.kind === "sending" ? "Sending…" : "Sign and send"}
          </button>
          <button type="button" disabled={step.kind !== "review"} onClick={onReset} className="h-10 rounded-[3px] border border-rule-2 px-4 text-sm hover:border-ink-3 disabled:opacity-60">
            Cancel
          </button>
        </div>
        <p className="mt-2 text-[11px] text-ink-3">Orders expire within about a minute. If signing fails with an expiry error, review again.</p>
      </div>
    );
  }
  if (step.kind === "done") {
    return (
      <div className="mt-3 rounded-[3px] border border-gain/40 bg-gain-wash p-4 text-sm">
        <p className="font-semibold text-gain">Sale confirmed{step.outAmount ? `: received ${usd(Number(step.outAmount) / 1e6)} USDC` : ""}</p>
        <a href={`https://solscan.io/tx/${step.signature}`} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all font-mono text-xs text-gain underline">
          View on Solscan: {step.signature}
        </a>
        <button type="button" onClick={onReset} className="mt-3 text-xs text-ink-2 hover:text-ink">
          Done
        </button>
      </div>
    );
  }
  return (
    <div className="mt-3 rounded-[3px] border border-loss/40 bg-loss-wash p-4 text-sm">
      <p className="font-semibold text-loss">Sale did not go through</p>
      <p data-testid="sale-failure-reason" className="mt-1 text-loss">{step.message}</p>
      {step.signature && (
        <a href={`https://solscan.io/tx/${step.signature}`} target="_blank" rel="noopener noreferrer" className="mt-1 block break-all font-mono text-xs underline">
          {step.signature}
        </a>
      )}
      <button type="button" onClick={onReset} className="mt-3 h-9 rounded-[3px] border border-rule-2 px-3 text-xs hover:border-ink-3">
        Try again
      </button>
    </div>
  );
}
