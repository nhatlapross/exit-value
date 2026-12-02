import Link from "next/link";
import { shortAddress } from "@/lib/address";
import { Attribution } from "./components/ui";
import { WalletInput } from "./components/WalletInput";

const SAMPLES = (process.env.NEXT_PUBLIC_SAMPLE_WALLETS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .slice(0, 3);

const SAMPLE_LABELS = ["Pump-token whale", "Small trader, recent LP pulls", "Many thin long-tail tokens"];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-5 py-16 sm:py-24">
      <p className="text-sm font-semibold uppercase tracking-widest text-emerald-400">Exit Value</p>
      <h1 className="mt-3 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
        Your wallet says one number.
        <br />
        <span className="text-zinc-400">The pools say another.</span>
      </h1>
      <p className="mt-5 max-w-2xl text-lg leading-relaxed text-zinc-400">
        Wallets value tokens at price × balance. Long-tail pools are too thin to sell at that price. Paste a Solana wallet to see its paper value next to what it can
        actually be sold for, token by token, checked against live Jupiter quotes.
      </p>

      <div className="mt-10">
        <WalletInput />
        <p className="mt-3 text-sm text-zinc-500">No wallet connection needed. Read-only.</p>
      </div>

      {SAMPLES.length > 0 && (
        <div className="mt-10">
          <h2 className="text-sm font-medium text-zinc-400">Try a sample wallet</h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-3">
            {SAMPLES.map((w, i) => (
              <li key={w}>
                <Link
                  href={`/w/${w}`}
                  className="block rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 transition hover:border-emerald-500/50 hover:bg-zinc-900"
                >
                  <span className="block text-sm font-medium text-zinc-200">{SAMPLE_LABELS[i] ?? `Sample ${i + 1}`}</span>
                  <span className="mt-1 block font-mono text-xs text-zinc-500">{shortAddress(w)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <section className="mt-16 grid gap-6 border-t border-zinc-800 pt-10 text-sm text-zinc-400 sm:grid-cols-3">
        <div>
          <h3 className="font-medium text-zinc-200">Paper value</h3>
          <p className="mt-1">Balance × price, exactly as CoinGecko reports it for each holding.</p>
        </div>
        <div>
          <h3 className="font-medium text-zinc-200">Exit value</h3>
          <p className="mt-1">USD you would receive selling everything now, from pool depth and live Jupiter quotes.</p>
        </div>
        <div>
          <h3 className="font-medium text-zinc-200">Exit plan</h3>
          <p className="mt-1">Connect your wallet to compare selling now with selling gradually, and sign the first sale yourself.</p>
        </div>
      </section>

      <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-16 text-xs text-zinc-500">
        <Attribution />
        <span>Not financial advice. Numbers and assumptions only.</span>
      </footer>
    </main>
  );
}
