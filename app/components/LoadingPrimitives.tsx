"use client";

import { motion } from "motion/react";

/**
 * Paper-grain shimmer bar for receipt loading placeholders.
 */
export function ReceiptShimmer({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`receipt-shimmer rounded-[2px] ${className}`} />;
}

/**
 * Three dot-matrix ink pips that ripple in sequence while an action or live quote is in flight.
 */
export function ThermalDots({ className = "", dotClassName = "bg-current" }: { className?: string; dotClassName?: string }) {
  return (
    <span aria-hidden="true" className={`inline-flex items-center gap-[3px] ${className}`}>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={`thermal-dot inline-block h-[4px] w-[4px] rounded-full ${dotClassName}`}
          style={{ animationDelay: `${i * 150}ms` }}
        />
      ))}
    </span>
  );
}

/**
 * Compact thermal-printer route loader used by Next.js `loading.tsx` boundaries and Suspense fallbacks.
 */
export function ReceiptRouteLoader({ label = "Loading receipt", compact = false }: { label?: string; compact?: boolean }) {
  return (
    <div
      className={`mx-auto flex w-full flex-1 flex-col items-center justify-center px-4 sm:px-6 ${compact ? "max-w-6xl py-10" : "max-w-4xl py-16"}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      {/* Printer bezel slot */}
      <div className="relative w-full max-w-md">
        <div className="mx-auto h-3 w-[94%] rounded-t-[3px] border border-b-0 border-ink/85 bg-ink shadow-sm">
          <div className="mx-3 mt-1.5 h-[3px] rounded-full bg-paper/15" />
        </div>

        {/* Receipt slip feeding from slot */}
        <motion.div
          initial={{ opacity: 0, y: -12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 260, damping: 26 }}
          className="sheet tear-bottom relative mx-auto w-[88%] px-5 pb-7 pt-5"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="label text-ink-3">{label}</span>
            <ThermalDots className="text-ink-2" />
          </div>

          <hr className="rule-dashed mt-3.5" />

          <div className="mt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-4">
              <ReceiptShimmer className="h-3 w-24" />
              <ReceiptShimmer className="h-3.5 w-16" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <ReceiptShimmer className="h-3 w-32" />
              <ReceiptShimmer className="h-3.5 w-20" />
            </div>
            <div className="flex items-center justify-between gap-4">
              <ReceiptShimmer className="h-3 w-20" />
              <ReceiptShimmer className="h-3.5 w-14" />
            </div>
          </div>

          <hr className="rule-dashed mt-4" />

          <div className="mt-3.5 flex items-baseline justify-between gap-4">
            <ReceiptShimmer className="h-3.5 w-20" />
            <ReceiptShimmer className="h-6 w-28" />
          </div>
        </motion.div>
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}
