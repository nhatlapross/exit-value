"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { isSolanaAddress, shortAddress } from "@/lib/address";
import { getSampleWallets } from "@/lib/sample-wallets";
import { ThermalDots } from "./LoadingPrimitives";

const SAMPLES = getSampleWallets();

export function WalletInput({
  initial = "",
  compact = false,
  placeholder = "Paste a Solana wallet address",
  submitLabel = "Check exit value",
  showSamples = false,
}: {
  initial?: string;
  compact?: boolean;
  placeholder?: string;
  submitLabel?: string;
  showSamples?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const id = useId();
  const errorId = useId();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (!samplesOpen) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setSamplesOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setSamplesOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [samplesOpen]);

  function navigateTo(address: string) {
    setError(null);
    setSamplesOpen(false);
    if (pathname === `/w/${address}`) {
      return;
    }
    startTransition(() => {
      router.push(`/w/${address}`);
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (!isSolanaAddress(v)) {
      setError("That is not a valid Solana wallet address.");
      return;
    }
    navigateTo(v);
  }

  return (
    <div ref={rootRef} className="relative w-full">
      <form onSubmit={submit} className="w-full" noValidate>
        <div className={`flex w-full gap-2 ${compact ? "" : "flex-col sm:flex-row"}`}>
          <label htmlFor={id} className="sr-only">
            Solana wallet address
          </label>
          <input
            id={id}
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) setError(null);
            }}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            disabled={isPending}
            className={`min-w-0 rounded-[2px] border bg-sheet px-3.5 font-mono text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-2 focus:ring-ink/25 disabled:opacity-70 ${error ? "border-loss" : "border-ink"} ${compact ? "h-9 flex-1 text-xs" : "h-13 flex-none px-4 sm:flex-1"}`}
          />
          <button
            type="submit"
            disabled={isPending}
            aria-busy={isPending || undefined}
            className={`inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[2px] bg-ink font-mono font-semibold uppercase tracking-wider text-paper transition hover:bg-ink-2 disabled:cursor-wait disabled:opacity-85 ${compact ? "h-9 px-3.5 text-xs" : "h-13 px-5 text-sm"}`}
          >
            {isPending ? (
              <>
                <span>Checking</span>
                <ThermalDots className="text-paper" />
              </>
            ) : (
              submitLabel
            )}
          </button>
          {showSamples && SAMPLES.length > 0 && (
            <button
              type="button"
              disabled={isPending}
              aria-expanded={samplesOpen}
              aria-controls={menuId}
              onClick={() => setSamplesOpen((open) => !open)}
              className={`inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-[2px] border border-rule-2 bg-sheet font-mono uppercase tracking-wider text-ink-2 transition hover:border-ink hover:text-ink disabled:opacity-70 ${compact ? "h-9 px-2.5 text-[11px]" : "h-13 px-4 text-xs"}`}
            >
              Samples
            </button>
          )}
        </div>
        {error && (
          <p id={errorId} role="alert" className="mt-1.5 text-xs text-loss">
            {error}
          </p>
        )}
      </form>
      {showSamples && samplesOpen && (
        <div
          id={menuId}
          role="region"
          aria-label="Sample wallets"
          className="sheet absolute right-0 top-full z-40 mt-2 w-full min-w-[18rem] max-w-sm p-2 shadow-lg"
        >
          <p className="label px-2 pb-1.5 pt-1 text-ink-3">Test wallets</p>
          <ul className="space-y-1">
            {SAMPLES.map((w) => {
              const active = pathname === `/w/${w.address}`;
              return (
                <li key={w.address}>
                  <button
                    type="button"
                    onClick={() => {
                      setValue(w.address);
                      navigateTo(w.address);
                    }}
                    className={`flex w-full items-center justify-between gap-3 rounded-[2px] px-2.5 py-2 text-left transition ${active ? "bg-ink/8 text-ink" : "hover:bg-paper text-ink-2 hover:text-ink"}`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-ink">{w.shortLabel}</span>
                      <span className="block truncate font-mono text-[11px] text-ink-3">{shortAddress(w.address)}</span>
                    </span>
                    {active && <span className="label shrink-0 text-ink-3">Current</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
