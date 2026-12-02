import type { ReactNode } from "react";
import type { ConfidenceLevel, Severity } from "@/lib/engine/types";

/** Hover/focus tooltip explaining how a number is calculated. */
export function Info({ children, label = "How is this calculated?" }: { children: ReactNode; label?: string }) {
  return (
    <span className="group relative inline-flex align-middle">
      <button
        type="button"
        aria-label={label}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-zinc-600 text-[10px] leading-none text-zinc-400 hover:border-zinc-300 hover:text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
      >
        ?
      </button>
      <span
        role="tooltip"
        className="pointer-events-none invisible absolute left-1/2 top-6 z-30 w-72 -translate-x-1/2 rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-left text-xs font-normal normal-case leading-relaxed tracking-normal text-zinc-300 opacity-0 shadow-xl transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100"
      >
        {children}
      </span>
    </span>
  );
}

const LEVEL: Record<ConfidenceLevel, { label: string; cls: string; tip: string }> = {
  live: { label: "Live quote", cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300", tip: "Jupiter /swap/v2/order quote for selling the full balance into USDC." },
  pool: { label: "Estimated (pool-level)", cls: "border-sky-500/40 bg-sky-500/10 text-sky-300", tip: "Constant-product estimate from the summed reserve_in_usd of up to 20 pools (CoinGecko token pools endpoint)." },
  estimated: { label: "Estimated", cls: "border-amber-500/40 bg-amber-500/10 text-amber-300", tip: "Constant-product estimate from total_reserve_in_usd (CoinGecko wallet balances endpoint)." },
  base: { label: "Base asset", cls: "border-zinc-600 bg-zinc-800 text-zinc-300", tip: "SOL, USDC and USDT are treated as fully liquid: exit value equals paper value." },
  none: { label: "No market", cls: "border-rose-500/40 bg-rose-500/10 text-rose-300", tip: "No price or no liquidity, so the exit value is $0." },
};

export function LevelBadge({ level }: { level: ConfidenceLevel }) {
  const l = LEVEL[level];
  return (
    <span title={l.tip} className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium ${l.cls}`}>
      {l.label}
    </span>
  );
}

export const levelLabel = (l: ConfidenceLevel) => LEVEL[l].label;

const SEV: Record<Severity, string> = {
  info: "border-zinc-600 bg-zinc-800/80 text-zinc-300",
  warn: "border-amber-500/40 bg-amber-500/10 text-amber-300",
  danger: "border-rose-500/40 bg-rose-500/10 text-rose-300",
};

export function FlagChip({ label, severity, onClick, active }: { label: string; severity: Severity; onClick?: () => void; active?: boolean }) {
  const cls = `inline-flex whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${SEV[severity]} ${active ? "ring-1 ring-white/40" : ""}`;
  if (!onClick) return <span className={cls}>{label}</span>;
  return (
    <button type="button" onClick={onClick} className={`${cls} hover:brightness-125`}>
      {label}
    </button>
  );
}

export function Attribution({ className = "" }: { className?: string }) {
  return (
    <p className={`text-xs text-zinc-500 ${className}`}>
      Data by{" "}
      <a href="https://www.coingecko.com/en/api/?utm_source=exitvalue&utm_medium=referral" target="_blank" rel="noopener noreferrer" className="font-medium text-zinc-300 underline decoration-zinc-600 underline-offset-2 hover:text-white">
        CoinGecko API
      </a>
    </p>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-zinc-800 bg-zinc-900/60 ${className}`}>{children}</section>;
}
