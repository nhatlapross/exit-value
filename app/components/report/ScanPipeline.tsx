"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";
import { shortAddress } from "@/lib/address";
import { ReceiptShimmer, ThermalDots } from "../LoadingPrimitives";

const STAGES = [
  {
    id: "balances",
    title: "Balances",
    detail: "Wallet holdings & spot prices",
    provider: "CoinGecko",
    feedLine: "READING WALLET BALANCES & SPOT PRICES",
  },
  {
    id: "pools",
    title: "Pools & Trades",
    detail: "Per-side reserves, depth & fee fit",
    provider: "CoinGecko",
    feedLine: "SAMPLING ACTIVE POOLS & SWAP DEPTH",
  },
  {
    id: "events",
    title: "LP Events",
    detail: "Liquidity removals & risk flags",
    provider: "CoinGecko + RPC",
    feedLine: "CHECKING LP REMOVALS & RISK SIGNALS",
  },
  {
    id: "quotes",
    title: "Live Quotes",
    detail: "Executable USDC quotes",
    provider: "Jupiter",
    feedLine: "QUEUING JUPITER LIVE USDC QUOTES",
  },
] as const;

export function ScanPipeline({ address }: { address: string }) {
  // Advance visually through the 3 server-side stages while /api/wallet/[address] runs (typical ~2-4s).
  // Stage 4 (Live Quotes) runs on the client right after the report arrives.
  const [active, setActive] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    const started = performance.now();
    const t1 = window.setTimeout(() => setActive(1), 650);
    const t2 = window.setTimeout(() => setActive(2), 1600);
    const tick = window.setInterval(() => {
      setElapsedMs(performance.now() - started);
    }, 100);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearInterval(tick);
    };
  }, [address]);

  const progress = Math.min(0.86, (active + 0.55) / STAGES.length);
  const elapsedSec = (elapsedMs / 1000).toFixed(1);

  return (
    <motion.main
      key="scan-pipeline"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12, transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } }}
      transition={{ duration: 0.28, ease: [0.2, 0.7, 0.2, 1] }}
      className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10"
      aria-busy="true"
      aria-live="polite"
    >
      {/* Thermal printer slot bezel */}
      <div className="mx-auto w-full">
        <div className="mx-auto flex h-4 w-[98%] items-center justify-between rounded-t-[3px] border border-b-0 border-ink bg-ink px-3.5 shadow-sm">
          <div className="flex items-center gap-2">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-gain" aria-hidden="true" />
            <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-paper/75">
              Thermal feed · active
            </span>
          </div>
          <span className="tabular text-[9.5px] text-paper/70">{elapsedSec}s</span>
        </div>

        {/* Receipt paper feeding out of the printer slot */}
        <motion.section
          initial={{ y: -14, opacity: 0.7 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 240, damping: 24 }}
          className="sheet tear-bottom relative overflow-hidden px-5 pb-10 pt-5 sm:px-8 sm:pt-7"
        >
          {/* Thin animated ink progress track along the top feed edge */}
          <div className="absolute inset-x-0 top-0 h-[3px] bg-sheet-2" aria-hidden="true">
            <motion.div
              className="h-full origin-left bg-ink"
              initial={{ scaleX: 0.08 }}
              animate={{ scaleX: progress }}
              transition={{ type: "spring", stiffness: 90, damping: 20 }}
            />
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="label flex items-center gap-2 text-ink-3">
                <span>Printing exit receipt</span>
                <ThermalDots className="text-ink-2" />
              </p>
              <h1 className="font-display mt-1 text-2xl sm:text-3xl">
                Scanning{" "}
                <span className="font-mono text-[0.7em] text-ink-2" title={address}>
                  {shortAddress(address)}
                </span>
              </h1>
            </div>
            <div className="flex items-center gap-3 font-mono text-xs text-ink-3">
              <span>
                Stage <strong className="tabular font-semibold text-ink">{active + 1}</strong> of {STAGES.length}
              </span>
            </div>
          </div>

          <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STAGES.map((stage, i) => {
              const done = i < active;
              const current = i === active;
              return (
                <motion.li
                  key={stage.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: done || current ? 1 : 0.72, y: 0 }}
                  transition={{ type: "spring", stiffness: 280, damping: 26, delay: i * 0.05 }}
                  className={`relative rounded-[2px] border p-3.5 transition-colors duration-300 ${
                    done
                      ? "border-gain/45 bg-gain-wash/60"
                      : current
                        ? "print-head-sweep border-ink bg-paper shadow-[0_6px_16px_-12px_rgb(23_20_15/0.4)]"
                        : "border-rule bg-sheet-2/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ink">
                      {i + 1}. {stage.title}
                    </span>
                    <AnimatePresence mode="wait" initial={false}>
                      {done ? (
                        <motion.span
                          key="done"
                          initial={{ scale: 1.35, opacity: 0, rotate: -14 }}
                          animate={{ scale: 1, opacity: 1, rotate: -6 }}
                          transition={{ type: "spring", stiffness: 420, damping: 22 }}
                          className="inline-block border border-gain/60 px-1.5 py-px font-mono text-[9.5px] font-semibold uppercase tracking-[0.12em] text-gain"
                        >
                          Done
                        </motion.span>
                      ) : current ? (
                        <motion.span
                          key="running"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          className="inline-flex items-center gap-1.5 font-mono text-[10px] font-medium uppercase tracking-wider text-ink"
                        >
                          Running
                          <ThermalDots className="text-loss" />
                        </motion.span>
                      ) : (
                        <span key="queued" className="font-mono text-[10px] uppercase tracking-wider text-ink-3">
                          {i === 3 ? "Next" : "Queued"}
                        </span>
                      )}
                    </AnimatePresence>
                  </div>
                  <p className="mt-1.5 text-xs text-ink-2">{stage.detail}</p>
                  <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-ink-3">{stage.provider}</p>
                </motion.li>
              );
            })}
          </ol>

          {/* Live printed receipt lines */}
          <div className="mt-5 rounded-[2px] border border-rule bg-paper/75 px-3.5 py-2.5 font-mono text-[11px] text-ink-2">
            <ul className="space-y-1">
              {STAGES.slice(0, active + 1).map((stage, i) => {
                const isDone = i < active;
                return (
                  <motion.li
                    key={stage.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.22, ease: [0.2, 0.7, 0.2, 1] }}
                    className="flex items-center justify-between gap-3"
                  >
                    <span className="truncate">
                      <span className="mr-2 text-ink-3">{String(i + 1).padStart(2, "0")}</span>
                      {stage.feedLine}
                    </span>
                    <span className={`shrink-0 uppercase ${isDone ? "text-gain" : "text-ink-3"}`}>
                      {isDone ? "OK" : "…"}
                    </span>
                  </motion.li>
                );
              })}
            </ul>
          </div>

          <hr className="rule-dashed mt-6" />

          {/* Receipt totals preview skeleton with thermal ink shimmer */}
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="space-y-2.5 rounded-[2px] border border-rule bg-paper/60 p-4">
              <div className="flex items-center justify-between">
                <span className="label text-ink-3">Paper value</span>
                <ReceiptShimmer className="h-2.5 w-12" />
              </div>
              <ReceiptShimmer className="h-9 w-44" />
              <ReceiptShimmer className="h-3 w-52" />
            </div>
            <div className="space-y-2.5 rounded-[2px] border border-rule bg-paper/60 p-4">
              <div className="flex items-center justify-between">
                <span className="label text-ink-3">Exit value</span>
                <ReceiptShimmer className="h-2.5 w-16" />
              </div>
              <ReceiptShimmer className="h-9 w-40" />
              <ReceiptShimmer className="h-3 w-48" />
            </div>
          </div>
        </motion.section>
      </div>
    </motion.main>
  );
}
