"use client";

import Link from "next/link";
import { useState, type CSSProperties, type ReactNode } from "react";
import { haircutPct, pct, usd } from "@/lib/format";
import { STRIP } from "./receipt-layout";

export interface TapeItem {
  /** Shortened mint address: the study records tokens by mint, not by name. */
  token: string;
  paper: number;
  quote: number;
}

/** The sample wallet's totals: the strip the receipt is cut down to, and the tape's first item. */
export interface TapeLead {
  paper: number;
  exit: number;
  haircut: number;
}

export interface TapeData {
  items: TapeItem[];
  lead: TapeLead;
  caption: string;
}

// Sizes as the receipt prints them, in its own pixels (receipt-canvas.ts). The tape is drawn in the
// same units (--u in CSS), so its first item matches the strip cut out of the receipt.
const SIZE = { label: 27, paper: 42, exit: 64, haircut: 36 };
const PAD = 64;
const GAP = 48;
/** Advance of one character of the mono face, in ems, and of a label character with its tracking, in receipt pixels. */
const ADVANCE = 0.6;
const LABEL_ADVANCE = SIZE.label * ADVANCE + 4;
/** The strip is the receipt's full width. */
const LEAD_W = 1024;

/** An item's width in receipt pixels: wide enough for its longest line, never narrower than half the strip. */
function widthOf(rows: [label: string, value: string, size: number][]): number {
  const longest = Math.max(...rows.map(([label, value, size]) => [...label].length * LABEL_ADVANCE + GAP + [...value].length * size * ADVANCE));
  return Math.max(LEAD_W / 2, Math.ceil(2 * PAD + longest));
}

function Row({ line, size, label, children, labelClass = "text-ink-2" }: { line: 0 | 1 | 2; size: number; label: ReactNode; children: ReactNode; labelClass?: string }) {
  return (
    <span className="tape-row" style={{ "--y": STRIP.baselines[line], "--s": size } as CSSProperties}>
      <span className={`tape-label ${labelClass}`}>{label}</span>
      {children}
    </span>
  );
}

function Struck({ value }: { value: number }) {
  return (
    <span className="tape-struck">
      {usd(value)}
      <span className="sr-only"> on paper,</span>
    </span>
  );
}

/** One copy of the tape: the wallet's totals, then every position. */
export function TapeRun({ data, hidden = false }: { data: TapeData; hidden?: boolean }) {
  const { lead } = data;
  const lost = `−${usd(lead.paper - lead.exit)} (${pct(lead.haircut)})`;
  return (
    <ul className="flex h-full shrink-0" aria-hidden={hidden || undefined}>
      <li className="tape-item" data-lead="" style={{ "--w": LEAD_W } as CSSProperties}>
        <Row line={0} size={SIZE.paper} label="Paper value">
          <Struck value={lead.paper} />
        </Row>
        <Row line={1} size={SIZE.exit} label="Exit value" labelClass="text-ink">
          <span className="font-semibold text-ink">{usd(lead.exit)}</span>
        </Row>
        <Row line={2} size={SIZE.haircut} label="Haircut" labelClass="text-loss">
          <span className="font-semibold text-loss">{lost}</span>
        </Row>
      </li>
      {data.items.map((item, i) => {
        const cut = 1 - item.quote / item.paper;
        const shown = cut > 0.0005 ? `−${haircutPct(cut)}` : haircutPct(cut);
        const width = widthOf([
          [item.token, usd(item.paper), SIZE.paper],
          ["Quote", usd(item.quote), SIZE.exit],
          ["Haircut", shown, SIZE.haircut],
        ]);
        return (
          <li key={i} className="tape-item" style={{ "--w": width } as CSSProperties}>
            <Row line={0} size={SIZE.paper} label={item.token} labelClass="tape-label-plain text-ink-3">
              <Struck value={item.paper} />
            </Row>
            <Row line={1} size={SIZE.exit} label="Quote" labelClass="text-ink">
              <span className="font-semibold text-ink">{usd(item.quote)}</span>
            </Row>
            <Row line={2} size={SIZE.haircut} label="Haircut" labelClass={cut > 0.0005 ? "text-loss" : "text-ink-2"}>
              <span className={`font-semibold ${cut > 0.0005 ? "text-loss" : "text-ink-3"}`}>{shown}</span>
            </Row>
          </li>
        );
      })}
    </ul>
  );
}

export function TapeCaption({ caption, paused, onToggle }: { caption: string; paused: boolean; onToggle: () => void }) {
  return (
    <div className="mx-auto mt-4 flex w-full max-w-6xl items-baseline justify-between gap-6 px-5 sm:px-8">
      <p className="max-w-3xl text-xs leading-relaxed text-ink-3">
        {caption}{" "}
        <Link href="/accuracy" className="text-ink-2 underline decoration-rule-2 underline-offset-4 hover:text-ink hover:decoration-loss">
          See the study
        </Link>
      </p>
      <button type="button" onClick={onToggle} className="tape-toggle label shrink-0 text-ink-3 hover:text-ink" aria-pressed={paused}>
        {paused ? "Play" : "Pause"}
      </button>
    </div>
  );
}

export const TAPE_LABEL = "The sample wallet's totals, then paper value against live quotes, position by position";

/**
 * A strip of receipt tape that runs sideways: the sample wallet's totals, then real positions from
 * the latest accuracy round, each with its paper value struck and the live Jupiter quote under it.
 * It stops on hover, on focus and with the pause button; with reduced motion it stands still and
 * scrolls by hand. This is the tape on its own, for the 2D page; with the 3D stage the receipt is
 * cut down to its first item and the tape unrolls from it (CutScene).
 */
export function Tape({ data }: { data: TapeData }) {
  const [paused, setPaused] = useState(false);
  return (
    <section aria-label={TAPE_LABEL} className="py-10 sm:py-14">
      <div className="tape-viewport tape-band sheet tear-both relative overflow-hidden" data-paused={paused || undefined}>
        <div className="tape-track flex h-full w-max" style={{ "--tape-duration": `${Math.max(60, (data.items.length + 1) * 7)}s` } as CSSProperties}>
          <TapeRun data={data} />
          <TapeRun data={data} hidden />
        </div>
      </div>
      <TapeCaption caption={data.caption} paused={paused} onToggle={() => setPaused((p) => !p)} />
    </section>
  );
}
