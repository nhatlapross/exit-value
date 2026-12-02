"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { isSolanaAddress } from "@/lib/address";

export function WalletInput({ initial = "", compact = false }: { initial?: string; compact?: boolean }) {
  const router = useRouter();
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
        <label htmlFor="wallet" className="sr-only">
          Solana wallet address
        </label>
        <input
          id="wallet"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="Paste a Solana wallet address"
          autoComplete="off"
          spellCheck={false}
          className={`min-w-0 flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-4 font-mono text-sm text-zinc-100 placeholder:font-sans placeholder:text-zinc-500 focus:border-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400/30 ${compact ? "h-10" : "h-12"}`}
        />
        <button
          type="submit"
          className={`rounded-xl bg-emerald-500 px-5 font-semibold text-emerald-950 transition hover:bg-emerald-400 ${compact ? "h-10 text-sm" : "h-12"}`}
        >
          Check exit value
        </button>
      </div>
      {error && <p className="mt-2 text-sm text-rose-400">{error}</p>}
    </form>
  );
}
