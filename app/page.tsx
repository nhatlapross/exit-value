import Link from "next/link";
import type { CSSProperties } from "react";
import rawValidation from "@/data/accuracy.json";
import rawSample from "@/data/landing-sample.json";
import { shortAddress } from "@/lib/address";
import { getSampleWallets } from "@/lib/sample-wallets";
import flagsScreen from "@/docs/screenshots/flags.png";
import planScreen from "@/docs/screenshots/exit-plan.png";
import reportScreen from "@/docs/screenshots/report.png";
import tourFocus from "@/docs/screenshots/tour.json";
import { replay, summarize, type AccuracyDataset } from "@/lib/engine/accuracy";
import { MODEL_V10 } from "@/lib/engine/models";
import { pct, usd } from "@/lib/format";
import { DepthScene } from "./components/landing/DepthScene";
import { CountUp, Reveal } from "./components/landing/motion";
import { ProductTour } from "./components/landing/ProductTour";
import type { LandingSample } from "./components/landing/ReceiptPaper";
import { Stage } from "./components/landing/Stage";
import { Statement } from "./components/landing/Statement";
import type { TapeData } from "./components/landing/Tape";
import { Attribution, COINGECKO_API_URL, SOLANA_URL, SolanaCredit, Wordmark } from "./components/ui";
import { WalletInput } from "./components/WalletInput";

const SAMPLES = getSampleWallets();

/** Positions below this paper value are left off the tape: at a few dollars, fees and rounding say more than depth. */
const TAPE_MIN = 1_000;

const sample = rawSample as LandingSample;
const validation = rawValidation as unknown as AccuracyDataset;

const SOURCES: [string, string][] = [
  ["/onchain/wallets/{address}/balances", "holdings, paper value"],
  ["/onchain/networks/solana/tokens/{token}/pools", "which pools count"],
  ["/onchain/networks/solana/pools/multi/{addresses}", "what each pool holds"],
  ["/onchain/networks/solana/pools/{pool}/trades", "depth and fee, from swaps"],
  ["/onchain/networks/solana/pools/{pool}/ohlcv/day", "when a quiet pool last traded"],
  ["/onchain/networks/solana/tokens/{token}/top_holders", "whether a quiet pool still holds its balance"],
  ["/onchain/networks/solana/pools/{pool}/liquidity_events", "liquidity removed"],
  ["/onchain/wallets/{address}/pnl", "paper PnL and exit PnL"],
  ["/simple/token_price/solana", "current price of SOL, USDC, USDT"],
];

/** A line of the headline, set word by word so each word can rise into place on load. */
function Words({ text, from }: { text: string; from: number }) {
  return (
    <>
      {text.split(" ").map((word, i) => (
        <span key={i}>
          {i > 0 && " "}
          <span className="rise-word">
            <span style={{ "--i": from + i } as CSSProperties}>{word}</span>
          </span>
        </span>
      ))}
    </>
  );
}

export default function Home() {
  const observations = replay(validation.observations, MODEL_V10);
  const study = summarize(observations);
  const round = new Date(validation.startedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  // Every position of the latest round worth at least $1,000 on paper that got a live quote, in the order it was recorded.
  const positions = observations
    .filter((o) => o.status === "ok" && o.quoteUsd !== null && o.paperValue >= TAPE_MIN)
    .map((o) => ({ token: shortAddress(o.mint), paper: o.paperValue, quote: o.quoteUsd! }));
  const tape: TapeData = {
    lead: { paper: sample.totals.paperValue, exit: sample.totals.exitValue, haircut: sample.totals.haircut },
    items: positions,
    caption: `Sample totals + ${positions.length} positions ≥ ${usd(TAPE_MIN, { compact: true })} (${round}): paper value vs. live Jupiter quote.`,
  };
  const paperError = (study.paper.medianAbs ?? 0) * 100;
  const modelError = (study.model.medianAbs ?? 0) * 100;
  const lost = sample.totals.paperValue - sample.totals.exitValue;
  const recorded = new Date(sample.fetchedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  return (
    <div className="flex flex-1 flex-col">
      <noscript>
        <style>{".reveal{opacity:1;transform:none}"}</style>
      </noscript>

      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
        <Link href="/" aria-label="Exit Value, home" className="shrink-0">
          <Wordmark />
        </Link>
        <nav className="label flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-ink-2 sm:gap-x-5">
          <Link href="/accuracy" className="whitespace-nowrap hover:text-ink">
            Accuracy study
          </Link>
          <Attribution className="!font-mono !text-[0.6875rem] !tracking-[0.12em]" />
        </nav>
      </header>

      <main>
        {/* 1. The claim, and the form. 2. The receipt prints, and is cut down to its totals. 3. Those
            totals become the first item of a tape of real positions. One 3D printer stands behind 1 and 2. */}
        <Stage sample={sample} tape={tape}>
        <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pb-20 pt-10 sm:px-8 sm:pt-16 lg:min-h-[calc(100vh-5rem)] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:pb-28">
          <div>
            <p className="label rise-in text-ink-3">A receipt for any Solana wallet</p>
            <h1 className="font-display mt-4 text-[clamp(3rem,8.4vw,6.75rem)] leading-[0.94] text-ink">
              <Words text="Your wallet says one number." from={0} /> <em className="text-loss">
                <Words text="The pools pay another." from={5} />
              </em>
            </h1>
            <p className="rise-in mt-6 max-w-xl text-lg leading-relaxed text-ink-2" style={{ "--d": "650ms" } as CSSProperties}>
              Paper value vs. real exit value across every Solana token — checked against live Jupiter quotes.
            </p>
            <div className="rise-in mt-8 max-w-xl" style={{ "--d": "800ms" } as CSSProperties}>
              <WalletInput />
              <div className="mt-3.5 flex flex-wrap items-center gap-2">
                <span className="label text-ink-3">Try a sample</span>
                {SAMPLES.map((w) => (
                  <Link
                    key={w.address}
                    href={`/w/${w.address}`}
                    title={`${w.label} — ${w.description}`}
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-rule-2 bg-sheet px-2.5 py-1 text-xs text-ink-2 transition hover:border-ink hover:text-ink"
                  >
                    <span className="font-medium text-ink">{w.shortLabel}</span>
                    <span className="font-mono text-[11px] text-ink-3">{shortAddress(w.address)}</span>
                  </Link>
                ))}
              </div>
              <p className="mt-3 font-mono text-xs text-ink-3">
                Read-only · No connect needed ·{" "}
                <Link href="/accuracy" className="text-ink-2 underline decoration-rule-2 underline-offset-4 hover:text-ink hover:decoration-loss">
                  {modelError.toFixed(1)}% median error
                </Link>
              </p>
            </div>
          </div>

          {/* The two numbers of a real wallet, as the whole argument. */}
          <aside aria-label="A sample wallet" data-stage-target="hero" className="hero-figure relative">
            <div data-stage-2d className="sheet tear-bottom px-6 pb-10 pt-7 sm:px-8">
              <p className="label text-ink-3">Your wallet says</p>
              <p className="tabular relative mt-1 inline-block text-[clamp(2.25rem,5.4vw,4rem)] font-medium leading-none text-ink-3">
                {usd(sample.totals.paperValue)}
                <span aria-hidden="true" className="hero-strike absolute -inset-x-1 top-1/2 h-[3px] bg-loss" />
              </p>
              <p className="label mt-7 text-ink">The pools pay</p>
              <p className="tabular mt-1 text-[clamp(2.25rem,5.4vw,4rem)] font-semibold leading-none text-ink">{usd(sample.totals.exitValue)}</p>
              <hr className="rule-dashed my-6" />
              <p className="tabular text-base font-semibold text-loss" title={`−${usd(lost)}`}>
                −{usd(lost, { compact: true })} · {pct(sample.totals.haircut)} haircut
              </p>
              <p className="mt-2 font-mono text-[11px] text-ink-3">
                <Link href={`/w/${sample.address}`} className="text-ink-2 underline decoration-rule-2 underline-offset-2 hover:text-ink">
                  {shortAddress(sample.address)}
                </Link>
                {" "}· {sample.tokenCount} tokens · {recorded}
              </p>
            </div>
          </aside>
        </section>
        </Stage>

        {/* 4. The claim, in one breath. */}
        <Statement
          className="font-display max-w-5xl text-[clamp(2.1rem,5vw,4.5rem)] leading-[1.08] text-ink"
          parts={[
            { text: "Wallets price by the last buyer. Exit Value measures" },
            { text: "what the next buyer pays:", accent: true },
            { text: "pool depth, live Jupiter quotes, and a staged way out." },
          ]}
        />

        {/* 5. Why. */}
        <DepthScene />

        {/* 6. Checked, not claimed. */}
        <section className="tear-top bg-ink text-paper" style={{ "--tooth": "18px" } as CSSProperties}>
          <div className="mx-auto w-full max-w-6xl px-5 py-20 sm:px-8 sm:py-28">
            <Reveal>
              <h2 className="font-display max-w-4xl text-4xl leading-[1.02] sm:text-6xl">
                9 blind rounds. Live Jupiter quotes.
              </h2>
            </Reveal>
            <div className="mt-12 grid gap-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] lg:gap-16">
              <Reveal delay={120}>
                <p className="label text-paper/60">Median error vs. live quote</p>
                <div className="mt-5 space-y-6">
                  <div>
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="text-sm text-paper/80">Paper value (wallets)</span>
                      <CountUp value={paperError} format="pct1" className="text-3xl font-semibold sm:text-5xl" />
                    </div>
                    <div
                      className="bar-grow mt-2 h-4 border border-paper/70"
                      style={{ width: "100%", backgroundImage: "repeating-linear-gradient(135deg, var(--color-loss) 0 2px, transparent 2px 7px)", backgroundColor: "rgb(185 44 24 / 0.35)" }}
                    />
                  </div>
                  <div>
                    <div className="flex items-baseline justify-between gap-4">
                      <span className="text-sm text-paper/80">Exit Value model</span>
                      <CountUp value={modelError} format="pct1" className="text-3xl font-semibold sm:text-5xl" />
                    </div>
                    <div className="bar-grow mt-2 h-4 bg-paper" style={{ width: `${Math.max(2, (modelError / Math.max(paperError, 0.0001)) * 100)}%` }} />
                  </div>
                </div>
                <dl className="tabular mt-8 grid grid-cols-3 gap-4 border-t border-paper/15 pt-5">
                  <div>
                    <dt className="label text-paper/50">Positions</dt>
                    <dd className="mt-1 text-2xl font-semibold text-paper">{study.positions}</dd>
                  </div>
                  <div>
                    <dt className="label text-paper/50">Wallets</dt>
                    <dd className="mt-1 text-2xl font-semibold text-paper">{study.wallets}</dd>
                  </div>
                  <div>
                    <dt className="label text-paper/50">Quoted</dt>
                    <dd className="mt-1 text-2xl font-semibold text-paper">{study.quoted}</dd>
                  </div>
                </dl>
              </Reveal>
              <Reveal delay={240} className="grid content-start gap-8 sm:grid-cols-2 lg:grid-cols-1">
                <div>
                  <CountUp value={study.model.within10 * 100} format="pct1" className="text-4xl font-semibold sm:text-5xl" />
                  <p className="mt-1.5 font-mono text-xs text-paper/70">Within 10% of quote · paper: {pct(study.paper.within10, 1)}</p>
                </div>
                <div>
                  <Link href="/accuracy" className="label inline-block border border-paper px-4 py-3 text-paper transition hover:bg-paper hover:text-ink">
                    Read accuracy study
                  </Link>
                  <p className="mt-2 font-mono text-xs text-paper/60">Latest round · {round}</p>
                </div>
              </Reveal>
            </div>
            {/* What it is built on, each in its own official logo. */}
            <Reveal delay={120} className="mt-16 flex flex-wrap items-center justify-between gap-x-10 gap-y-5 border-t border-paper/15 pt-8 sm:mt-20">
              <Attribution tone="dark" className="!text-sm" />
              <SolanaCredit className="text-sm" />
            </Reveal>
          </div>
        </section>

        {/* 7. What a report holds, on the real screens. */}
        <ProductTour screens={{ report: reportScreen, flags: flagsScreen, plan: planScreen }} focus={tourFocus} wallet={sample.address} />

        {/* 8. Itemised sources. */}
        <section className="border-t border-rule bg-sheet-2/40">
          <div className="mx-auto grid w-full max-w-6xl gap-10 px-5 py-20 sm:px-8 sm:py-24 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
            <Reveal>
              <h2 className="font-display text-4xl leading-[1.02] text-ink sm:text-5xl">Every number has a source.</h2>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-ink-2">
                Pool depth, trades, and PnL from CoinGecko. Live quotes and swaps via Jupiter on Solana.
              </p>
              <dl className="tabular mt-6 grid max-w-xs grid-cols-2 gap-4 border-t border-rule pt-4">
                <div>
                  <dt className="label text-ink-3">CoinGecko</dt>
                  <dd className="mt-1 text-3xl font-semibold text-ink">{SOURCES.length}</dd>
                  <dd className="font-mono text-[11px] text-ink-3">API endpoints</dd>
                </div>
                <div>
                  <dt className="label text-ink-3">Solana</dt>
                  <dd className="mt-1 text-3xl font-semibold text-ink">3</dd>
                  <dd className="font-mono text-[11px] text-ink-3">Execution rails</dd>
                </div>
              </dl>
            </Reveal>
            <Reveal delay={150} className="sheet tear-both px-6 py-7 sm:px-8">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <a href={COINGECKO_API_URL} target="_blank" rel="noopener noreferrer" className="inline-flex transition-opacity hover:opacity-80">
                  {/* eslint-disable-next-line @next/next/no-img-element -- an SVG logo, served as is */}
                  <img src="/partners/coingecko-api.svg" alt="CoinGecko API" width={1000} height={182} className="h-6 w-auto" />
                </a>
                <a href={SOLANA_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 transition-opacity hover:opacity-80">
                  {/* eslint-disable-next-line @next/next/no-img-element -- an SVG logo, served as is */}
                  <img src="/partners/solana-mark.svg" alt="" width={101} height={88} className="h-5 w-auto" />
                  <span className="label text-ink-2">Solana</span>
                </a>
              </div>
              <ul className="mt-5 grid gap-2 sm:grid-cols-2">
                {[
                  ["Jupiter Swap API", "Live quotes & swaps"],
                  ["Wallet Standard", "Self-custody signing"],
                  ["Solana Actions", "Sell Blinks"],
                  ["CoinGecko On-Chain", `${SOURCES.length} pool & trade feeds`],
                ].map(([name, use]) => (
                  <li key={name} className="rounded-[2px] border border-rule bg-paper/70 px-3 py-2">
                    <span className="block font-mono text-xs font-medium text-ink">{name}</span>
                    <span className="block text-[11px] text-ink-3">{use}</span>
                  </li>
                ))}
              </ul>
              <details className="group mt-5 border-t border-dashed border-rule-2 pt-4">
                <summary className="flex cursor-pointer list-none items-center justify-between font-mono text-xs uppercase tracking-wider text-ink-2 hover:text-ink">
                  <span>All {SOURCES.length} CoinGecko endpoints</span>
                  <span className="text-ink-3 group-open:hidden">Show +</span>
                  <span className="hidden text-ink-3 group-open:inline">Hide −</span>
                </summary>
                <ul className="mt-3">
                  {SOURCES.map(([endpoint, use]) => (
                    <li key={endpoint} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-dashed border-rule-2 py-2 last:border-0">
                      <code className="tabular break-all text-xs text-ink">{endpoint}</code>
                      <span className="text-xs text-ink-3">{use}</span>
                    </li>
                  ))}
                </ul>
              </details>
            </Reveal>
          </div>
        </section>

        {/* 9. The form again. */}
        <section className="mx-auto w-full max-w-4xl px-5 py-24 text-center sm:px-8 sm:py-32">
          <Reveal>
            <h2 className="font-display text-[clamp(3rem,9vw,7rem)] leading-[0.94] text-ink">
              Print <em className="text-loss">yours.</em>
            </h2>
            <div className="mx-auto mt-8 max-w-xl text-left">
              <WalletInput />
            </div>
          </Reveal>
          {SAMPLES.length > 0 && (
            <Reveal delay={150} className="mt-12 text-left">
              <h2 className="label text-center text-ink-3">Try a sample wallet</h2>
              <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {SAMPLES.map((w) => (
                  <li key={w.address}>
                    <Link href={`/w/${w.address}`} className="sheet block h-full p-4 transition hover:-translate-y-0.5 hover:border-ink">
                      <span className="block text-sm font-medium text-ink">{w.label}</span>
                      <span className="mt-1 block text-xs leading-relaxed text-ink-2">{w.description}</span>
                      <span className="mt-2 block font-mono text-xs text-ink-3">{shortAddress(w.address)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Reveal>
          )}
        </section>
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-6 text-xs text-ink-3 sm:px-8">
          <Attribution />
          <span>Not financial advice. Numbers and assumptions only.</span>
        </div>
      </footer>
    </div>
  );
}
