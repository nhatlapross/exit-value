"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { isSolanaAddress } from "@/lib/address";

export function WalletInput({ initial = "", compact = false }: { initial?: string; compact?: boolean }) {
  const router = useRouter();
  const id = useId();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = value.trim();
    if (!isSolanaAddress(v)) {
      setError("That is not a valid Solana wallet address.");
      return;
    }
    setError(null);
    router.push(`/w/${v}`);
  }

  return (
    <form onSubmit={submit} className="w-full">
      <div className={`flex w-full gap-2 ${compact ? "" : "flex-col sm:flex-row"}`}>
        <label htmlFor={id} className="sr-only">
          Solana wallet address
        </label>
        <input
          id={id}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Paste a Solana wallet address"
          autoComplete="off"
          spellCheck={false}
          className={`min-w-0 rounded-[2px] border border-ink bg-sheet px-4 font-mono text-sm text-ink placeholder:text-ink-3 focus:outline-none focus:ring-2 focus:ring-ink/25 ${compact ? "h-10 flex-1" : "h-13 flex-none sm:flex-1"}`}
        />
        <button
          type="submit"
          className={`rounded-[2px] bg-ink px-5 font-mono text-sm font-semibold uppercase tracking-wider text-paper transition hover:bg-loss ${compact ? "h-10" : "h-13"}`}
        >
          Check exit value
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-loss">{error}</p>}
    </form>
  );
}
