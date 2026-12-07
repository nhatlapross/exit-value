"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { isSolanaAddress } from "@/lib/address";

export function WalletInput({
  initial = "",
  compact = false,
  placeholder = "Paste a Solana wallet address",
  submitLabel = "Check exit value",
}: {
  initial?: string;
  compact?: boolean;
  placeholder?: string;
  submitLabel?: string;
}) {
  const router = useRouter();
  const id = useId();
  const errorId = useId();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (!isSolanaAddress(v)) {
      setError("That is not a valid Solana wallet address.");
      return;
    }
    setError(null);
    if (typeof window !== "undefined" && window.location.pathname === `/w/${v}`) {
      return;
    }
    startTransition(() => {
      router.push(`/w/${v}`);
    });
  }

  return (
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
          className={`shrink-0 whitespace-nowrap rounded-[2px] bg-ink font-mono font-semibold uppercase tracking-wider text-paper transition hover:bg-ink-2 disabled:cursor-wait disabled:opacity-70 ${compact ? "h-9 px-3.5 text-xs" : "h-13 px-5 text-sm"}`}
        >
          {isPending ? "Checking…" : submitLabel}
        </button>
      </div>
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs text-loss">
          {error}
        </p>
      )}
    </form>
  );
}
