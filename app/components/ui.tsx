import type { ReactNode } from "react";
import type { ConfidenceLevel, Severity } from "@/lib/engine/types";
import { signedUsd, usd } from "@/lib/format";
import { Mark } from "./Mark";

const LEVEL: Record<ConfidenceLevel, { label: string; cls: string; tip: string }> = {
  live: { label: "Live quote", cls: "bg-gain", tip: "Jupiter live USDC sell quote." },
  pool: { label: "Pool est.", cls: "bg-note", tip: "Estimated from active 24h pool balances." },
  estimated: { label: "Estimated", cls: "bg-warn", tip: "Estimated from wallet-level reserves." },
  base: { label: "Base", cls: "bg-rule-2", tip: "SOL, USDC, or USDT at market price." },
  none: { label: "No market", cls: "bg-loss", tip: "No active liquidity or price ($0 exit)." },
};

/** Where a token's exit value comes from: the same coloured square as the legend under the wallet totals, and the name. */
export function LevelBadge({ level }: { level: ConfidenceLevel }) {
  const l = LEVEL[level];
  return (
    <span title={l.tip} className="inline-flex items-center gap-1.5 whitespace-nowrap font-mono text-[10.5px] uppercase tracking-wider text-ink-2">
      <span aria-hidden="true" className={`inline-block h-1.5 w-1.5 shrink-0 ${l.cls}`} />
      {l.label}
    </span>
  );
}

export const levelLabel = (l: ConfidenceLevel) => LEVEL[l].label;

const SEV: Record<Severity, string> = {
  info: "border-rule-2 bg-sheet-2/80 text-ink-2",
  warn: "border-warn/40 bg-warn-wash text-warn",
  danger: "border-loss/40 bg-loss-wash text-loss",
};

export function FlagChip({ label, severity, onClick, active }: { label: string; severity: Severity; onClick?: () => void; active?: boolean }) {
  const cls = `inline-flex whitespace-nowrap rounded-[2px] border px-1.5 py-px font-mono text-[10px] font-medium uppercase leading-4 tracking-wider ${SEV[severity]} ${active ? "ring-1 ring-ink" : ""}`;
  if (!onClick) return <span className={cls}>{label}</span>;
  return (
    <button type="button" onClick={onClick} className={`${cls} hover:brightness-90`}>
      {label}
    </button>
  );
}

export const COINGECKO_API_URL = "https://www.coingecko.com/en/api/?utm_source=exitvalue&utm_medium=referral";

/**
 * CoinGecko's attribution, as its brand guide asks for on-chain data: the words, then the official
 * CoinGecko API logo (unaltered, from its brand kit) linking to the API page. `tone` picks the logo
 * made for a light or a dark background.
 */
export function Attribution({ className = "", tone = "light" }: { className?: string; tone?: "light" | "dark" }) {
  return (
    <p className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${tone === "dark" ? "text-paper/70" : "text-ink-3"} ${className}`}>
      <span>On-chain data provided by</span>
      <a href={COINGECKO_API_URL} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 transition-opacity hover:opacity-80">
        {/* eslint-disable-next-line @next/next/no-img-element -- an SVG logo, served as is */}
        <img src={tone === "dark" ? "/partners/coingecko-api-on-dark.svg" : "/partners/coingecko-api.svg"} alt="CoinGecko API" width={1000} height={182} className="h-[1.45em] w-auto" />
      </a>
    </p>
  );
}

export const SOLANA_URL = "https://solana.com";

/**
 * Where the sales happen, for a dark background: the words, then Solana's official wordmark for
 * dark backgrounds (unaltered, from its brand kit), linking to solana.com. Credit, not endorsement.
 */
export function SolanaCredit({ className = "", words = "Quotes, sales and Blinks on" }: { className?: string; words?: string }) {
  return (
    <p className={`inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 text-paper/70 ${className}`}>
      <span>{words}</span>
      <a href={SOLANA_URL} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 transition-opacity hover:opacity-80">
        {/* eslint-disable-next-line @next/next/no-img-element -- an SVG logo, served as is */}
        <img src="/partners/solana-on-dark.svg" alt="Solana" width={646} height={96} className="h-[1.05em] w-auto" />
      </a>
    </p>
  );
}

/** Formats a USD value compactly ($42.5K / $1.2M) with the exact value in a native tooltip on hover. */
export function Usd({
  value,
  compact = false,
  signed = false,
  className,
}: {
  value: number | null | undefined;
  compact?: boolean;
  signed?: boolean;
  className?: string;
}) {
  const exact = signed ? signedUsd(value) : usd(value);
  const shown = compact ? (signed ? signedUsd(value, { compact: true }) : usd(value, { compact: true })) : exact;
  return (
    <span className={className} title={shown !== exact ? exact : undefined}>
      {shown}
    </span>
  );
}

/** A sheet of the receipt. */
export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`sheet ${className}`}>{children}</section>;
}

/** The logo: the receipt mark next to the name, set in the receipt's serif. */
export function Wordmark({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-[0.35em] font-display text-[1.45rem] leading-none text-ink ${className}`}>
      <Mark className="h-[1.2em] w-[1.2em] shrink-0" />
      Exit Value
    </span>
  );
}
