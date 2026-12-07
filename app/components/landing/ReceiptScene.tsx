"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { shortAddress } from "@/lib/address";
import { usd } from "@/lib/format";
import { span, usePinnedProgress, useReducedMotion } from "./motion";
import { ReceiptPaper, receiptRows, type LandingSample } from "./ReceiptPaper";
import { CutScene } from "./CutScene";
import { layoutReceipt, PRINT_END, printedAt, printOf, settledAt, stampAt, totalsAt } from "./receipt-layout";
import type { ProgressStore, StageMode } from "./Stage";
import type { TapeData } from "./Tape";

export type { LandingSample };

// Where the parts of the 2D receipt sit, as shares of its height from the top (the layout below is in em).
const ITEMS_FROM = 0.24;
const ITEMS_TO = 0.6;
const TOTALS_AT = 0.76;

const STEPS = [
  { title: "What your wallet shows", body: "Every token at price × balance, the figure CoinGecko reports as value_usd." },
  { title: "What each pool can pay", body: "Each line is priced again from its pools: what they hold, whether they still trade, how deep they are." },
  { title: "The difference is the haircut", body: "What is left is the exit value: the dollars this wallet would actually receive." },
];

interface Milestone {
  started: boolean;
  step: 0 | 1 | 2;
  totalsDone: boolean;
  printedDone: boolean;
}

function ReceiptFooter({ address, printedDone, size }: { address: string; printedDone: boolean; size: string }) {
  return (
    <p className={`label flex justify-between gap-4 text-ink-3 ${size}`}>
      <span>{printedDone ? "Printed" : "Printing…"}</span>
      <Link href={`/w/${address}`} className="text-ink underline decoration-rule-2 underline-offset-4 hover:decoration-loss">
        Open the live report
      </Link>
    </p>
  );
}

function ReceiptCaption({
  address,
  amount,
  amountRef,
  milestone,
  extra,
  className = "",
}: {
  address: string;
  amount: string;
  amountRef?: RefObject<HTMLParagraphElement | null>;
  milestone: Milestone;
  extra?: ReactNode;
  className?: string;
}) {
  const { started, step, totalsDone } = milestone;
  return (
    <div className={className}>
      <p className="label text-ink-3">Sample wallet {shortAddress(address)}</p>
      <p ref={amountRef} className="tabular mt-3 text-[clamp(2.6rem,8.5vw,6.5rem)] font-semibold leading-none text-ink" aria-live="off">
        {amount}
      </p>
      <p className="label mt-3 flex items-center gap-2 text-ink-3">
        <span aria-hidden="true" className={`inline-block h-2 w-2 ${totalsDone ? "bg-ink" : started ? "bg-loss" : "bg-rule-2"}`} />
        {totalsDone ? "Exit value" : started ? "Paper value, less what the pools cannot pay" : "Paper value"}
      </p>

      <ol className="mt-8 hidden max-w-sm space-y-5 sm:block">
        {STEPS.map((s, i) => (
          <li key={s.title} className="border-l-2 pl-4 transition-[opacity,border-color] duration-500" style={{ opacity: i === step ? 1 : 0.32, borderColor: i === step ? "var(--color-loss)" : "var(--color-rule-2)" }}>
            <h3 className="font-display text-2xl leading-tight text-ink">{s.title}</h3>
            <p className="mt-1 text-sm leading-relaxed text-ink-2">{s.body}</p>
          </li>
        ))}
      </ol>
      <p className="mt-2 min-h-[2.5rem] text-sm leading-snug text-ink-2 sm:hidden">
        <b className="font-medium text-ink">{STEPS[step].title}.</b> {STEPS[step].body}
      </p>
      {extra}
    </div>
  );
}

function ReceiptScene3D({ sample, progress, tape }: { sample: LandingSample; progress: ProgressStore; tape?: TapeData }) {
  const layout = useMemo(() => layoutReceipt(sample), [sample]);
  const rows = useMemo(() => receiptRows(sample), [sample]);
  const amountRef = useRef<HTMLParagraphElement>(null);
  const [milestone, setMilestone] = useState<Milestone>({ started: false, step: 0, totalsDone: false, printedDone: false });

  useEffect(() => {
    let lastText = "";
    const sync = () => {
      const p = printOf(progress.get());
      const printed = printedAt(layout, p);
      let lost = 0;
      let firstSettled = 0;
      for (let i = 0; i < rows.length; i++) {
        const s = i < layout.rows.length ? settledAt(layout, printed, i) : 1;
        if (i === 0) firstSettled = s;
        lost += s * (rows[i].paper - rows[i].exit);
      }
      const text = usd(sample.totals.paperValue - lost);
      if (amountRef.current && text !== lastText) {
        amountRef.current.textContent = text;
        lastText = text;
      }
      const totalsDone = totalsAt(layout, printed) > 0.5;
      const started = firstSettled > 0;
      const step: 0 | 1 | 2 = totalsDone ? 2 : started || p > 0.3 ? 1 : 0;
      const printedDone = printed >= 1;
      setMilestone((prev) =>
        prev.started === started && prev.step === step && prev.totalsDone === totalsDone && prev.printedDone === printedDone
          ? prev
          : { started, step, totalsDone, printedDone },
      );
    };
    sync();
    return progress.subscribe(sync);
  }, [layout, rows, sample.totals.paperValue, progress]);

  return (
    // Tightened 3D section: ~180svh print scroll, remainder for the cut and tape.
    <section data-stage-section="print" aria-label="A sample wallet's receipt" className="relative" style={{ height: `${Math.round(100 + 180 / PRINT_END)}svh` }}>
      <div data-stage-pin className="sticky top-0 h-svh overflow-hidden">
        <div className="mx-auto grid h-full w-full max-w-6xl grid-rows-[auto_minmax(0,1fr)] gap-2 px-5 pt-[max(4.5rem,9svh)] sm:px-8 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:grid-rows-1 lg:items-center lg:gap-10 lg:pt-0">
          <div className="cut-fade relative z-10 lg:max-w-[21.5rem]">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -inset-x-6 -inset-y-5 -z-10 hidden lg:block"
              style={{
                background:
                  "radial-gradient(ellipse at 35% 50%, color-mix(in srgb, var(--color-paper) 94%, transparent) 0%, color-mix(in srgb, var(--color-paper) 84%, transparent) 64%, transparent 100%)",
              }}
            />
            <ReceiptCaption
              address={sample.address}
              amount={usd(sample.totals.paperValue)}
              amountRef={amountRef}
              milestone={milestone}
              extra={
                <div className="mt-4 max-w-sm sm:mt-8">
                  <ReceiptFooter address={sample.address} printedDone={milestone.printedDone} size="" />
                </div>
              }
            />
          </div>
          <div data-stage-target="print" className="h-full min-h-0 lg:h-[88svh]" />
        </div>
        {tape && <CutScene sample={sample} layout={layout} tape={tape} store={progress} />}
      </div>
    </section>
  );
}

function ReceiptScene2D({ sample, reduced }: { sample: LandingSample; reduced: boolean }) {
  const [ref, scrolled] = usePinnedProgress<HTMLElement>();
  const p = reduced ? 1 : scrolled;

  const rows = useMemo(() => receiptRows(sample), [sample]);
  const printed = span(p, 0.02, 0.8);
  const rowAt = (i: number) => ITEMS_FROM + ((ITEMS_TO - ITEMS_FROM) * (i + 1)) / rows.length;
  /** How far line i has been settled, 0 to 1: its paper figure is struck and its loss leaves the total. */
  const settled = (i: number) => span(printed, rowAt(i), rowAt(i) + 0.05);
  const running = sample.totals.paperValue - rows.reduce((lost, r, i) => lost + settled(i) * (r.paper - r.exit), 0);
  const totalsDone = printed > TOTALS_AT;
  const started = settled(0) > 0;
  const step: 0 | 1 | 2 = totalsDone ? 2 : started || p > 0.3 ? 1 : 0;
  const printedDone = printed >= 1;

  return (
    <section ref={ref} data-stage-section="print" aria-label="A sample wallet's receipt" className="relative" style={{ height: reduced ? undefined : "260svh" }}>
      <div className={`${reduced ? "py-16" : "sticky top-0 h-svh"} flex items-center overflow-hidden`}>
        <div className="mx-auto grid w-full max-w-6xl items-center gap-3 px-5 sm:gap-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-16">
          <ReceiptCaption address={sample.address} amount={usd(running)} milestone={{ started, step, totalsDone, printedDone }} />

          {/* The printer: the receipt rises out of the slot, top first. All of its measures are in em so it scales with the screen's height. */}
          <div data-stage-2d className="mx-auto w-full max-w-[26em] text-[clamp(9px,1.3svh,15px)] lg:w-[26em] lg:text-[clamp(10px,1.55svh,15px)]">
            <div className="overflow-hidden px-[0.6em] pt-[0.4em]">
              <ReceiptPaper sample={sample} settled={settled} totalsDone={totalsDone} stamp={stampAt(p)} className="will-change-transform" style={{ transform: `translateY(${(1 - printed) * 100}%)` }} />
            </div>
            <div aria-hidden="true" className="h-[0.9em] rounded-[2px] bg-ink shadow-[0_10px_18px_-8px_rgb(23_20_15/0.6)]" />
            <div className="mt-[0.9em]">
              <ReceiptFooter address={sample.address} printedDone={printedDone} size="!text-[0.72em]" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * A pinned scene: the receipt of a real wallet feeds out of the printer as the page scrolls. Each
 * line strikes the paper figure and the large number counts down from paper value to exit value.
 * With the 3D stage the printer is drawn behind this section and the progress comes from it, so
 * the count and the paper move together, and the section goes on to cut the receipt down to its
 * totals (CutScene); otherwise the receipt below is the HTML one.
 */
export function ReceiptScene({ sample, stage, tape }: { sample: LandingSample; stage?: { mode: StageMode; progress: ProgressStore }; tape?: TapeData }) {
  const reduced = useReducedMotion();
  const three = stage?.mode === "3d" && !reduced;
  if (three && stage) return <ReceiptScene3D sample={sample} progress={stage.progress} tape={tape} />;
  return <ReceiptScene2D sample={sample} reduced={reduced} />;
}
