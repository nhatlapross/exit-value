"use client";

import { useEffect, useState } from "react";
import { shortAddress } from "@/lib/address";
import { Card } from "../ui";

const STAGES = [
  {
    id: "balances",
    title: "Balances",
    detail: "Wallet holdings & spot prices",
    provider: "CoinGecko",
  },
  {
    id: "pools",
    title: "Pools & Trades",
    detail: "Per-side reserves, depth & fee fit",
    provider: "CoinGecko",
  },
  {
    id: "events",
    title: "LP Events",
    detail: "Liquidity removals & risk flags",
    provider: "CoinGecko + RPC",
  },
  {
    id: "quotes",
    title: "Live Quotes",
    detail: "Executable USDC quotes",
    provider: "Jupiter",
  },
] as const;

export function ScanPipeline({ address }: { address: string }) {
  // Advance visually through the 3 server-side stages while /api/wallet/[address] runs (typical ~2-4s).
  // Stage 4 (Live Quotes) runs on the client right after the report arrives.
  const [active, setActive] = useState(0);

  useEffect(() => {
    const t1 = window.setTimeout(() => setActive(1), 650);
    const t2 = window.setTimeout(() => setActive(2), 1600);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [address]);

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6" aria-busy="true" aria-live="polite">
      <Card className="p-5 sm:p-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="label text-ink-3">Printing exit receipt</p>
            <h1 className="font-display mt-1 text-2xl sm:text-3xl">
              Scanning <span className="font-mono text-[0.7em] text-ink-2">{shortAddress(address)}</span>
            </h1>
          </div>
          <span className="font-mono text-xs text-ink-3">Stage {active + 1} of {STAGES.length}</span>
        </div>

        <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {STAGES.map((stage, i) => {
            const done = i < active;
            const current = i === active;
            return (
              <li
                key={stage.id}
                className={`rounded-[2px] border p-3.5 transition-colors ${
                  done
                    ? "border-gain/40 bg-gain-wash/60"
                    : current
                      ? "border-ink bg-paper"
                      : "border-rule bg-sheet-2/40 opacity-70"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ink">
                    {i + 1}. {stage.title}
                  </span>
                  <span
                    className={`font-mono text-[10px] uppercase tracking-wider ${
                      done ? "text-gain" : current ? "text-ink" : "text-ink-3"
                    }`}
                  >
                    {done ? "Done" : current ? "Running…" : i === 3 ? "Next" : "Queued"}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-ink-2">{stage.detail}</p>
                <p className="mt-2 font-mono text-[10px] uppercase tracking-wider text-ink-3">{stage.provider}</p>
              </li>
            );
          })}
        </ol>

        <hr className="rule-dashed mt-6" />

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="space-y-2 rounded-[2px] border border-rule bg-paper/60 p-4">
            <div className="h-3 w-24 rounded-[2px] bg-sheet-2" />
            <div className="h-9 w-40 rounded-[2px] bg-sheet-2" />
            <div className="h-3 w-48 rounded-[2px] bg-sheet-2" />
          </div>
          <div className="space-y-2 rounded-[2px] border border-rule bg-paper/60 p-4">
            <div className="h-3 w-24 rounded-[2px] bg-sheet-2" />
            <div className="h-9 w-40 rounded-[2px] bg-sheet-2" />
            <div className="h-3 w-48 rounded-[2px] bg-sheet-2" />
          </div>
        </div>
      </Card>
    </main>
  );
}
