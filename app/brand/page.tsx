import type { Metadata } from "next";
import Link from "next/link";
import rawSample from "@/data/landing-sample.json";
import { shortAddress } from "@/lib/address";
import { BRAND } from "@/lib/brand";
import { ReceiptPaper, type LandingSample } from "../components/landing/ReceiptPaper";
import { Mark } from "../components/Mark";
import { Attribution, Wordmark } from "../components/ui";

export const metadata: Metadata = {
  title: "Brand",
  description: "The Exit Value mark, colours, type and ready-made images.",
  robots: { index: false },
};

const sample = rawSample as LandingSample;
const recorded = new Date(sample.fetchedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const sampleNote = `Sample wallet ${shortAddress(sample.address)}, ${recorded}`;

const COLOURS: { name: string; hex: string; use: string; dark?: boolean }[] = [
  { name: "Paper", hex: BRAND.paper, use: "The desk: every page background" },
  { name: "Sheet", hex: BRAND.sheet, use: "A receipt lying on it: cards, tables" },
  { name: "Ink", hex: BRAND.ink, use: "Text, figures, the exit value", dark: true },
  { name: "Faded ink", hex: BRAND.faded, use: "A figure that has been struck" },
  { name: "Loss red", hex: BRAND.loss, use: "Only what is lost: strikes, haircuts, the stamp", dark: true },
];

/** The claim, in the two voices of the headline. */
function Claim({ className = "", light = false }: { className?: string; light?: boolean }) {
  return (
    <p className={`font-display ${light ? "text-paper" : "text-ink"} ${className}`}>
      Your wallet says one number. <em className="text-loss">The pools pay another.</em>
    </p>
  );
}

/**
 * Brand sheet. The three boards below are also the source of the image files: scripts/brand-assets.ts
 * photographs every [data-asset] element at its real size, with the app's own fonts.
 */
export default function Brand() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-rule">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/" aria-label="Exit Value, home">
            <Wordmark />
          </Link>
          <Attribution />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
        <p className="label text-ink-3">Brand</p>
        <h1 className="font-display mt-3 max-w-3xl text-5xl leading-[1.02] sm:text-6xl">A receipt, with one line struck out.</h1>
        <p className="mt-4 max-w-2xl leading-relaxed text-ink-2">
          Paper value is what a wallet prints; exit value is what the pools pay. So everything here is ink on paper, and red is kept for one thing: what is lost between the two numbers.
        </p>

        {/* The mark */}
        <section className="mt-14">
          <h2 className="font-display text-3xl">The mark</h2>
          <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
            <div className="sheet flex items-center justify-center gap-10 p-10">
              <Mark size={200} className="shrink-0" />
              <ul className="space-y-3 text-sm leading-relaxed text-ink-2">
                <li>
                  <b className="font-medium text-ink">The paper</b> is a till receipt, torn along the bottom.
                </li>
                <li>
                  <b className="font-medium text-ink">The faded line</b> is the paper value. <b className="font-medium text-loss">The red stroke</b> strikes it, and runs off both edges of the
                  paper.
                </li>
                <li>
                  <b className="font-medium text-ink">The heavy line</b> below is the exit value: shorter, and the one that counts.
                </li>
              </ul>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="sheet flex flex-col items-center justify-center gap-4 p-6">
                <div className="flex items-end gap-4">
                  <Mark size={64} />
                  <Mark size={32} />
                  <Mark size={20} />
                  <Mark size={16} />
                </div>
                <p className="label text-ink-3">On paper</p>
              </div>
              <div className="flex flex-col items-center justify-center gap-4 border border-ink bg-ink p-6">
                <div className="flex items-end gap-4">
                  <Mark size={64} />
                  <Mark size={32} />
                  <Mark size={20} />
                  <Mark size={16} />
                </div>
                <p className="label text-paper/70">On ink</p>
              </div>
              <div className="sheet col-span-2 flex items-center justify-center gap-6 p-6">
                <div className="flex items-end gap-4">
                  <Mark variant="tile" size={96} />
                  <Mark variant="tile" size={48} />
                  <Mark variant="tile" size={32} />
                  <Mark variant="tile" size={16} />
                </div>
                <p className="max-w-[14rem] text-sm leading-relaxed text-ink-2">
                  <b className="font-medium text-ink">The tile</b> is for small, square places: browser tab, home screen, profile picture.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* The logo */}
        <section className="mt-14">
          <h2 className="font-display text-3xl">The logo</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="sheet flex items-center justify-center overflow-hidden py-14">
              <div data-asset="logo" className="px-6 py-4">
                <Wordmark className="!text-[4.5rem]" />
              </div>
            </div>
            <div className="flex items-center justify-center overflow-hidden border border-ink bg-ink py-14">
              <div data-asset="logo-on-ink" className="px-6 py-4">
                <Wordmark className="!text-[4.5rem] !text-paper" />
              </div>
            </div>
          </div>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-2">
            The name is set in Instrument Serif, the mark 1.2 times the height of the letters. Keep clear space of half the mark around it. Do not recolour the stroke, tilt the mark, or
            set the name in another face.
          </p>
        </section>

        {/* Colour */}
        <section className="mt-14">
          <h2 className="font-display text-3xl">Colour</h2>
          <ul className="mt-5 grid grid-cols-2 gap-4 lg:grid-cols-5">
            {COLOURS.map((c) => (
              <li key={c.name} className="sheet">
                <div className={`flex h-24 items-end border-b border-rule p-3 ${c.dark ? "text-paper" : "text-ink"}`} style={{ background: c.hex }}>
                  <span className="tabular text-sm">{c.hex}</span>
                </div>
                <div className="p-3">
                  <p className="text-sm font-medium text-ink">{c.name}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-3">{c.use}</p>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-2">
            Green, ochre and blue appear in the app as stamp inks for states (live quote, warning, estimate). They are not brand colours and never decorate.
          </p>
        </section>

        {/* Type */}
        <section className="mt-14">
          <h2 className="font-display text-3xl">Type</h2>
          <div className="mt-5 grid gap-4 lg:grid-cols-3">
            <div className="sheet p-6">
              <p className="label text-ink-3">Instrument Serif · headlines</p>
              <p className="font-display mt-4 text-5xl leading-none">
                Paper value, <em className="text-loss">struck.</em>
              </p>
            </div>
            <div className="sheet p-6">
              <p className="label text-ink-3">IBM Plex Mono · every figure, every label</p>
              <p className="tabular mt-4 text-4xl font-semibold leading-none">$33,281</p>
              <p className="label mt-3 text-ink-2">Exit value</p>
            </div>
            <div className="sheet p-6">
              <p className="label text-ink-3">IBM Plex Sans · reading text</p>
              <p className="mt-4 leading-relaxed text-ink-2">Wallets value tokens at price × balance. Long-tail pools are too thin to sell at that price.</p>
            </div>
          </div>
        </section>

        {/* Motifs */}
        <section className="mt-14">
          <h2 className="font-display text-3xl">Motifs</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sheet flex h-40 flex-col items-center justify-center gap-3 p-5">
              <p className="tabular relative text-3xl font-medium text-ink-3">
                $38,801
                <span aria-hidden="true" className="absolute -inset-x-1 top-1/2 h-[3px] bg-loss" />
              </p>
              <p className="label text-ink-3">The strike</p>
            </div>
            <div className="sheet flex h-40 flex-col items-center justify-center gap-5 p-5">
              <span className="stamp text-sm text-loss">−14.2% at the exit</span>
              <p className="label text-ink-3">The stamp</p>
            </div>
            <div className="flex h-40 flex-col items-center justify-end">
              <div className="sheet tear-bottom flex w-full flex-1 items-center justify-center pb-3">
                <p className="label text-ink-3">The torn edge</p>
              </div>
            </div>
            <div className="sheet flex h-40 flex-col justify-center gap-3 p-5">
              <hr className="rule-dashed" />
              <p className="label text-center text-ink-3">The dashed rule</p>
              <hr className="rule-dashed" />
            </div>
          </div>
        </section>

        {/* Boards */}
        <section className="mt-14">
          <h2 className="font-display text-3xl">Ready-made images</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">
            The figures on them are real: one report of the first sample wallet, recorded on {recorded}. Regenerate the files with <code className="tabular text-xs">npm run brand</code>{" "}
            while the app is running.
          </p>

          <h3 className="label mt-8 text-ink-3">Link preview · 1200 × 630</h3>
          <div className="board-frame mt-3 overflow-x-auto">
            <div data-asset="social-card" className="grain relative overflow-hidden bg-paper" style={{ width: 1200, height: 630 }}>
              <div className="absolute inset-y-0 left-0 flex w-[720px] flex-col justify-between p-[60px]">
                <Wordmark className="!text-[2.4rem]" />
                <Claim className="text-[5.6rem] leading-[0.94]" />
                <p className="label !text-[0.85rem] text-ink-3">A receipt for any Solana wallet · Data by CoinGecko API</p>
              </div>
              <div className="absolute right-[70px] top-[44px] rotate-[3deg] text-[14px]">
                <ReceiptPaper sample={sample} className="w-[26em]" />
              </div>
            </div>
          </div>

          <h3 className="label mt-8 text-ink-3">Video cover and thumbnail · 1920 × 1080</h3>
          <div className="board-frame mt-3 overflow-x-auto">
            <div data-asset="cover" className="grain relative overflow-hidden bg-paper" style={{ width: 1920, height: 1080 }}>
              <div className="absolute inset-y-0 left-0 flex w-[1180px] flex-col justify-between p-[96px]">
                <Wordmark className="!text-[4rem]" />
                <div>
                  <p className="label !text-[1.5rem] text-ink-3">A receipt for any Solana wallet</p>
                  <Claim className="mt-6 text-[9.4rem] leading-[0.92]" />
                </div>
                <p className="label !text-[1.4rem] text-ink-3">{sampleNote} · Data by CoinGecko API</p>
              </div>
              <div className="absolute right-[120px] top-[70px] rotate-[3deg] text-[24px]">
                <ReceiptPaper sample={sample} className="w-[26em]" />
              </div>
            </div>
          </div>

          <h3 className="label mt-8 text-ink-3">Profile header · 1500 × 500</h3>
          <div className="board-frame mt-3 overflow-x-auto">
            <div data-asset="banner" className="relative overflow-hidden bg-ink" style={{ width: 1500, height: 500 }}>
              <div className="absolute inset-y-0 left-[330px] flex w-[700px] flex-col justify-center">
                <Wordmark className="!text-[2.6rem] !text-paper" />
                <Claim light className="mt-7 text-[4.6rem] leading-[0.96]" />
              </div>
              <div className="absolute right-[90px] top-[-250px] rotate-[-4deg] text-[15px]">
                <ReceiptPaper sample={sample} className="w-[26em]" />
              </div>
            </div>
          </div>
        </section>

        {/* Files */}
        <section className="mt-14">
          <h2 className="font-display text-3xl">Files</h2>
          <ul className="sheet mt-5 divide-y divide-dashed divide-rule-2 px-5">
            {[
              ["mark.svg", "The mark, vector"],
              ["tile.svg", "The tile, vector"],
              ["logo.png", "Logo on a clear background, for paper"],
              ["logo-on-ink.png", "Logo on a clear background, for ink"],
              ["avatar-1024.png", "Profile picture"],
              ["social-card-1200x630.png", "Link preview"],
              ["cover-1920x1080.png", "Video cover and thumbnail"],
              ["banner-1500x500.png", "Profile header"],
            ].map(([file, use]) => (
              <li key={file} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2.5">
                <a href={`/brand/${file}`} className="tabular text-sm text-ink underline decoration-rule-2 underline-offset-4 hover:decoration-loss">
                  /brand/{file}
                </a>
                <span className="text-xs text-ink-3">{use}</span>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="border-t border-rule">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-xs text-ink-3 sm:px-6">
          <Attribution />
          <span>Not financial advice. Numbers and assumptions only.</span>
        </div>
      </footer>
    </div>
  );
}
