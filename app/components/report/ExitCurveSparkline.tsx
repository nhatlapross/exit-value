"use client";

import { useMemo, useState } from "react";
import { DEFAULT_FEE } from "@/lib/engine/exit";
import type { PartQuote } from "@/lib/engine/partial";
import { amount, pct, usd } from "@/lib/format";
import type { TokenReport } from "@/lib/report-types";

export interface SimulatedPoint {
  /** Fraction of balance sold (0..1). */
  fraction: number;
  /** Paper value of that slice. */
  slicePaperUsd: number;
  /** Expected USD received from constant-product math. */
  exitUsd: number;
  /** Effective realization ratio (exitUsd / slicePaperUsd), clamped 0..1.2 for plotting. */
  realization: number;
  /** Price impact + fee haircut on that slice. */
  haircut: number;
  /** Pure AMM price impact (excluding fee). */
  priceImpact: number;
}

/**
 * Pure constant-product simulation at a given sell fraction (0..1) and optional LP drain (0..0.95).
 * Mirrors lib/engine/exit.ts `depthExit` without allocating Decimal instances per render frame.
 */
export function simulateCpmmSlice({
  positionUsd,
  depthUsd,
  capUsd,
  fee,
  fraction,
  lpDrain = 0,
}: {
  positionUsd: number;
  depthUsd: number;
  capUsd: number | null;
  fee: number;
  fraction: number;
  lpDrain?: number;
}): SimulatedPoint {
  const f = Math.max(0, Math.min(1, fraction));
  const v = positionUsd * f;
  if (v <= 0) {
    return { fraction: f, slicePaperUsd: 0, exitUsd: 0, realization: 1, haircut: 0, priceImpact: 0 };
  }
  const remain = Math.max(0.01, 1 - Math.max(0, Math.min(0.99, lpDrain)));
  const d = depthUsd * remain;
  const cap = (capUsd ?? depthUsd) * remain;
  if (d <= 0) {
    return { fraction: f, slicePaperUsd: v, exitUsd: 0, realization: 0, haircut: 1, priceImpact: 1 };
  }
  const grossOut = Math.min((d * v) / (d + v), cap);
  const exitUsd = grossOut * (1 - fee);
  const priceImpact = Math.max(0, 1 - grossOut / v);
  const haircut = Math.max(0, 1 - exitUsd / v);
  return {
    fraction: f,
    slicePaperUsd: v,
    exitUsd,
    realization: v > 0 ? Math.max(0, Math.min(1.2, exitUsd / v)) : 0,
    haircut,
    priceImpact,
  };
}

/**
 * Compact inline sparkline for TokenTable rows.
 * Plots realization ratio (exit / slice paper) across sell sizes 10% -> 100%.
 * Zero API calls: derived purely from existing depthUsd / poolValueUsd / paperValue.
 */
export function MiniImpactSparkline({ token }: { token: TokenReport }) {
  const w = 56;
  const h = 20;
  const padY = 2;

  if (token.level === "base") {
    return (
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        className="inline-block align-middle"
        role="img"
        aria-label="Base asset: 100% realized across all sell sizes"
      >
        <line x1={2} y1={padY + 1} x2={w - 2} y2={padY + 1} stroke="var(--color-gain)" strokeWidth={1.75} />
      </svg>
    );
  }

  const positionUsd = token.poolValueUsd ?? token.paperValue;
  const depthUsd = token.depthUsd ?? 0;

  if (token.level === "none" || depthUsd <= 0 || positionUsd <= 0) {
    return (
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        className="inline-block align-middle"
        role="img"
        aria-label="No liquidity curve"
      >
        <line x1={2} y1={h - padY} x2={w - 2} y2={h - padY} stroke="var(--color-loss)" strokeWidth={1.5} strokeDasharray="2 2" />
      </svg>
    );
  }

  const fee = token.fee ?? DEFAULT_FEE;
  const fracs = [0.05, 0.2, 0.4, 0.6, 0.8, 1.0];
  const pts = fracs.map((f, i) => {
    const sim = simulateCpmmSlice({
      positionUsd,
      depthUsd,
      capUsd: token.depthCapUsd,
      fee,
      fraction: f,
    });
    const x = 2 + (i / (fracs.length - 1)) * (w - 4);
    const y = padY + (1 - Math.min(1, sim.realization)) * (h - padY * 2);
    return { x, y, sim };
  });

  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
  const end = pts[pts.length - 1];
  const stroke =
    end.sim.haircut > 0.25
      ? "var(--color-loss)"
      : end.sim.haircut > 0.05
        ? "var(--color-warn)"
        : "var(--color-ink)";

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="inline-block align-middle"
      role="img"
      aria-label={`Exit curve: ${pct(pts[0].sim.realization, 0)} realized at 5% size, ${pct(end.sim.realization, 0)} at 100%`}
    >
      {/* 100% spot reference */}
      <line x1={2} y1={padY} x2={w - 2} y2={padY} stroke="var(--color-rule)" strokeWidth={1} strokeDasharray="2 2" />
      <path d={path} fill="none" stroke={stroke} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={end.x} cy={end.y} r={2} fill={stroke} />
    </svg>
  );
}

const PRESETS = [0.1, 0.25, 0.5, 1.0];

/**
 * Interactive "What-if sell %" exit curve simulator for expanded TokenDetails.
 * Pure CPMM math over existing depthUsd + overlays any real Jupiter partial quotes.
 */
export function WhatIfExitCurve({
  token,
  parts,
}: {
  token: TokenReport;
  parts?: PartQuote[];
}) {
  const [sellPct, setSellPct] = useState(100);
  const positionUsd = token.poolValueUsd ?? token.paperValue;
  const depthUsd = token.depthUsd ?? 0;
  const fee = token.fee ?? DEFAULT_FEE;

  const curve = useMemo(() => {
    const steps = 20;
    const arr: SimulatedPoint[] = [];
    for (let i = 1; i <= steps; i++) {
      arr.push(
        simulateCpmmSlice({
          positionUsd,
          depthUsd,
          capUsd: token.depthCapUsd,
          fee,
          fraction: i / steps,
        }),
      );
    }
    return arr;
  }, [positionUsd, depthUsd, token.depthCapUsd, fee]);

  if (token.level === "base" || depthUsd <= 0 || positionUsd <= 0) return null;

  const selected = simulateCpmmSlice({
    positionUsd,
    depthUsd,
    capUsd: token.depthCapUsd,
    fee,
    fraction: sellPct / 100,
  });

  const balanceNum = Number(token.balance);
  const sellTokens = Number.isFinite(balanceNum) ? balanceNum * (sellPct / 100) : null;

  // SVG coordinates
  const W = 280;
  const H = 72;
  const padL = 32;
  const padR = 8;
  const padT = 8;
  const padB = 16;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxY = Math.max(positionUsd, selected.exitUsd, 1e-9);
  const toX = (frac: number) => padL + frac * plotW;
  const toY = (val: number) => padT + (1 - Math.min(1, val / maxY)) * plotH;

  const linePath =
    `M${toX(0).toFixed(1)},${toY(0).toFixed(1)} ` +
    curve.map((p) => `L${toX(p.fraction).toFixed(1)},${toY(p.exitUsd).toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${toX(1).toFixed(1)},${toY(0).toFixed(1)} Z`;

  const selX = toX(selected.fraction);
  const selY = toY(selected.exitUsd);

  const livePartDots = (parts ?? []).filter((p) => p.status === "ok" && p.quoteUsd !== null);

  return (
    <div className="rounded-[2px] border border-rule bg-sheet p-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="label text-ink-3">What-if sell simulator</span>
        <span className="tabular text-[11.5px] font-semibold text-ink">
          Sell {sellPct}% → {usd(selected.exitUsd)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-1.5 h-[72px] w-full overflow-visible"
        role="img"
        aria-label={`Simulated exit proceeds curve for ${token.symbol}`}
      >
        {/* Grid lines */}
        <line x1={padL} y1={padT} x2={W - padR} y2={padT} stroke="var(--color-rule)" strokeWidth={0.75} strokeDasharray="2 2" />
        <line x1={padL} y1={padT + plotH / 2} x2={W - padR} y2={padT + plotH / 2} stroke="var(--color-rule)" strokeWidth={0.75} strokeDasharray="2 2" />
        <line x1={padL} y1={H - padB} x2={W - padR} y2={H - padB} stroke="var(--color-rule-2)" strokeWidth={1} />

        {/* Zero-slippage reference (paper value) */}
        <line x1={toX(0)} y1={toY(0)} x2={toX(1)} y2={toY(positionUsd)} stroke="var(--color-rule-2)" strokeWidth={1} strokeDasharray="3 3" />

        {/* Area & CPMM curve */}
        <path d={areaPath} fill="var(--color-ink)" fillOpacity={0.07} />
        <path d={linePath} fill="none" stroke="var(--color-ink)" strokeWidth={1.75} strokeLinejoin="round" />

        {/* Real Jupiter partial quotes overlaid as green dots */}
        {livePartDots.map((p) => (
          <circle
            key={p.fraction}
            cx={toX(p.fraction)}
            cy={toY(p.quoteUsd!)}
            r={3}
            fill="var(--color-gain)"
            stroke="var(--color-sheet)"
            strokeWidth={1}
          >
            <title>
              Jupiter live quote at {pct(p.fraction, 0)}: {usd(p.quoteUsd)}
            </title>
          </circle>
        ))}

        {/* Selected sell % marker */}
        <line x1={selX} y1={padT} x2={selX} y2={H - padB} stroke="var(--color-loss)" strokeWidth={1} strokeDasharray="2 2" />
        <circle cx={selX} cy={selY} r={3.5} fill="var(--color-loss)" stroke="var(--color-sheet)" strokeWidth={1.25} />

        {/* Axis labels */}
        <text x={padL - 4} y={padT + 3} textAnchor="end" fontSize={8} fill="var(--color-ink-3)" fontFamily="var(--font-mono)">
          {usd(maxY, { compact: true })}
        </text>
        <text x={padL - 4} y={H - padB + 3} textAnchor="end" fontSize={8} fill="var(--color-ink-3)" fontFamily="var(--font-mono)">
          $0
        </text>
        <text x={toX(0)} y={H - 5} textAnchor="start" fontSize={8} fill="var(--color-ink-3)" fontFamily="var(--font-mono)">
          0%
        </text>
        <text x={toX(0.5)} y={H - 5} textAnchor="middle" fontSize={8} fill="var(--color-ink-3)" fontFamily="var(--font-mono)">
          50%
        </text>
        <text x={toX(1)} y={H - 5} textAnchor="end" fontSize={8} fill="var(--color-ink-3)" fontFamily="var(--font-mono)">
          100%
        </text>
      </svg>

      <div className="mt-1.5 flex items-center gap-2">
        <label htmlFor={`whatif-${token.address}`} className="sr-only">
          Percentage of {token.symbol} balance to simulate selling
        </label>
        <input
          id={`whatif-${token.address}`}
          type="range"
          min={5}
          max={100}
          step={5}
          value={sellPct}
          onChange={(e) => setSellPct(Number(e.target.value))}
          className="h-1.5 flex-1 accent-ink"
        />
        <div className="flex gap-1">
          {PRESETS.map((p) => {
            const val = Math.round(p * 100);
            const active = sellPct === val;
            return (
              <button
                key={val}
                type="button"
                onClick={() => setSellPct(val)}
                className={`rounded-[2px] border px-1.5 py-px font-mono text-[10px] transition ${
                  active
                    ? "border-ink bg-ink text-paper"
                    : "border-rule-2 bg-paper text-ink-2 hover:border-ink hover:text-ink"
                }`}
              >
                {val}%
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-1.5 grid grid-cols-3 gap-2 border-t border-rule pt-1.5 text-[10.5px]">
        <div className="min-w-0">
          <span className="block text-ink-3">Selling</span>
          <span className="tabular block truncate font-medium text-ink">
            {sellTokens !== null ? amount(sellTokens) : `${sellPct}%`} {token.symbol}
          </span>
        </div>
        <div className="min-w-0">
          <span className="block text-ink-3">Est. proceeds</span>
          <span className="tabular font-medium text-ink">{usd(selected.exitUsd)}</span>
        </div>
        <div className="min-w-0 text-right">
          <span className="block text-ink-3">Slice haircut</span>
          <span className={`tabular font-medium ${selected.haircut > 0.25 ? "text-loss" : selected.haircut > 0.05 ? "text-warn" : "text-ink"}`}>
            {pct(selected.haircut)}
          </span>
        </div>
      </div>
      {livePartDots.length > 0 && (
        <p className="mt-1 flex items-center gap-1.5 text-[10px] text-ink-3">
          <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-gain" aria-hidden="true" />
          Green dots: live Jupiter partial quotes; dashed: zero-slippage.
        </p>
      )}
    </div>
  );
}
