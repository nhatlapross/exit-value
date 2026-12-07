export function usd(n: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const abs = Math.abs(n);
  if (opts.compact && abs >= 10_000) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 }).format(n);
  }
  // Dust prices and values (memecoins priced far below a cent) would round to "$0.0000".
  if (abs > 0 && abs < 0.0001) {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 2 }).format(n);
  }
  const digits = abs >= 100 ? 0 : abs >= 0.01 || abs === 0 ? 2 : 4;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

export function signedUsd(n: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return (n > 0 ? "+" : n < 0 ? "−" : "") + usd(Math.abs(n), opts);
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${(n * 100).toFixed(digits)}%`;
}

/**
 * Haircut for display. A negative haircut (live quote above paper value) is shown as a gain,
 * e.g. "+63.9%", never as "-63.9%"; rounding noise shows as "0.0%".
 */
export function haircutPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (n >= 0) return pct(n, digits);
  const v = (-n * 100).toFixed(digits);
  return Number(v) === 0 ? `${v}%` : `+${v}%`;
}

export function signedPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  const v = (n * 100).toFixed(digits);
  return n > 0 ? `+${v}%` : `${v}%`;
}

/** Signed percentage for error columns; beyond ±1,000% the exact figure says nothing more. */
export function errorPct(n: number | null | undefined, digits = 1): string {
  if (n !== null && n !== undefined && Number.isFinite(n) && Math.abs(n) > 10) return n > 0 ? "over +1,000%" : "under −1,000%";
  return signedPct(n, digits);
}

export function amount(s: string | number, maxDigits = 4): string {
  const n = typeof s === "number" ? s : Number(s);
  if (!Number.isFinite(n)) return String(s);
  if (n !== 0 && Math.abs(n) < 0.0001) return n.toExponential(2);
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: maxDigits, notation: Math.abs(n) >= 1e9 ? "compact" : "standard" }).format(n);
}

export function days(n: number | null | undefined): string {
  if (n === null || n === undefined) return "No volume";
  if (!Number.isFinite(n)) return "—";
  if (n < 1) return "< 1 day";
  if (n > 365) return "> 1 year";
  return `${n.toFixed(n < 10 ? 1 : 0)} days`;
}

/** A count with its noun: "1 day", "2 days". The plural adds "s" to the last word. */
export function counted(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "—";
  const s = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function utc(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}
