import { BRAND, MARK } from "@/lib/brand";

/**
 * The mark, drawn inline. Plain SVG with explicit sizes and colours, so the same component
 * also works inside generated images (next/og).
 */
export function Mark({ variant = "mark", size = 32, className }: { variant?: "mark" | "tile"; size?: number; className?: string }) {
  const m = MARK[variant];
  const box = (b: readonly [number, number, number, number], fill: string) => <rect x={b[0]} y={b[1]} width={b[2]} height={b[3]} fill={fill} />;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className={className}>
      {variant === "tile" ? (
        <>
          <rect width="32" height="32" fill={BRAND.ink} />
          <path d={m.receipt} fill={BRAND.paper} />
        </>
      ) : (
        <path d={m.receipt} fill={BRAND.sheet} stroke={BRAND.ink} strokeWidth={2} />
      )}
      {box(m.paperLine, BRAND.faded)}
      {box(m.strike, BRAND.loss)}
      {box(m.exitLine, BRAND.ink)}
    </svg>
  );
}
