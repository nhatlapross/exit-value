"use client";

export function SwapRouteDiagram({
  route,
  status,
  compact = false,
}: {
  route?: string[] | null;
  status?: "ok" | "no_route" | "error";
  compact?: boolean;
}) {
  if (status === "no_route") {
    return (
      <span className="inline-flex items-center rounded-[2px] border border-loss/35 bg-loss-wash px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-loss">
        No route → USDC
      </span>
    );
  }

  const hops = (route ?? []).filter(Boolean);
  if (hops.length === 0) {
    return <span className="font-mono text-[11px] text-ink-3">—</span>;
  }

  // Collapse duplicate consecutive DEX labels while preserving hop count.
  const grouped: { label: string; count: number }[] = [];
  for (const hop of hops) {
    const prev = grouped[grouped.length - 1];
    if (prev && prev.label === hop) prev.count += 1;
    else grouped.push({ label: hop, count: 1 });
  }

  const shown = compact ? grouped.slice(0, 3) : grouped;
  const hidden = grouped.length - shown.length;

  return (
    <div
      className="flex flex-wrap items-center gap-1"
      aria-label={`Swap route: ${hops.join(" to ")}`}
      title={hops.join(" → ")}
    >
      {shown.map((hop, idx) => (
        <span key={`${hop.label}-${idx}`} className="inline-flex items-center gap-1">
          {idx > 0 && (
            <span aria-hidden="true" className="font-mono text-[10px] text-ink-3">
              →
            </span>
          )}
          <span className="inline-flex items-center gap-1 rounded-[2px] border border-rule-2 bg-sheet px-1.5 py-0.5 font-mono text-[10.5px] leading-tight text-ink-2">
            <span className="max-w-[120px] truncate">{hop.label}</span>
            {hop.count > 1 && <span className="text-[9.5px] text-ink-3">×{hop.count}</span>}
          </span>
        </span>
      ))}
      {hidden > 0 && (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="font-mono text-[10px] text-ink-3">
            →
          </span>
          <span className="rounded-[2px] border border-rule bg-sheet-2 px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
            +{hidden}
          </span>
        </span>
      )}
      {!compact && (
        <span className="inline-flex items-center gap-1">
          <span aria-hidden="true" className="font-mono text-[10px] text-ink-3">
            →
          </span>
          <span className="rounded-[2px] border border-gain/40 bg-gain-wash px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-gain">
            USDC
          </span>
        </span>
      )}
    </div>
  );
}
