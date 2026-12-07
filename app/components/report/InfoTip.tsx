"use client";

import { useEffect, useId, useRef, useState } from "react";

export const TERM_DEFINITIONS = {
  haircut: "Share lost on exit: 1 − (exit ÷ paper). Plus sign means quote > spot.",
  exitValue: "Net USDC from selling now (live Jupiter quotes or pool-depth model).",
  daysToExit: "Estimated days to exit at 10% of 24h pool volume.",
  trapped: "Paper value in tokens with no route or zero liquidity ($0 exit).",
  slippage: "Value lost to price impact and fees in thin pools.",
} as const;

export type TermKey = keyof typeof TERM_DEFINITIONS;

export function InfoTip({
  label,
  content,
  term,
  align = "center",
}: {
  /** Short accessible name of the term being explained, e.g. "Haircut". */
  label: string;
  /** Custom definition text; falls back to TERM_DEFINITIONS[term]. */
  content?: string;
  term?: TermKey;
  align?: "left" | "center" | "right";
}) {
  const text = content ?? (term ? TERM_DEFINITIONS[term] : "");
  const [open, setOpen] = useState(false);
  const tipId = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onPointer(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  if (!text) return null;

  const posClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <span
      ref={wrapRef}
      className="relative inline-flex items-center align-middle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`What is ${label}?`}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
        }}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-[2px] border border-rule-2 bg-paper font-mono text-[10px] font-semibold leading-none text-ink-3 transition hover:border-ink hover:text-ink focus:outline-none focus:ring-2 focus:ring-ink/25"
      >
        ?
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className={`pointer-events-auto absolute bottom-full z-30 mb-2 w-64 rounded-[2px] border border-ink bg-sheet p-2.5 text-left font-sans text-xs font-normal normal-case leading-relaxed tracking-normal text-ink shadow-md ${posClass}`}
        >
          <span className="block font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-3">{label}</span>
          <span className="mt-1 block text-ink-2">{text}</span>
        </span>
      )}
    </span>
  );
}
