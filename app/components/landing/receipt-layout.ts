import type { LandingSample } from "./ReceiptPaper";
import { receiptRows } from "./ReceiptPaper";

/**
 * The printed receipt of the 3D landing scene, laid out in canvas pixels. Pure, so the scene that
 * draws it and the text beside it that counts down agree on where each line is.
 */
export const RECEIPT_W = 1024;
export const PAD_X = 64;
export const ROW_H = 70;
/** Right edges of the two figure columns. */
export const COL_PAPER = 690;
export const COL_EXIT = RECEIPT_W - PAD_X;

/** A line that changes as it settles: the part from u0 to u1 is wiped from the plain to the settled print. */
export interface Band {
  top: number;
  bottom: number;
  u0: number;
  u1: number;
}

export interface ReceiptLayout {
  height: number;
  /** Baselines of the header lines. */
  title: number;
  labels: [number, number, number];
  rules: [number, number, number];
  tableHead: number;
  rows: (Band & { baseline: number; label: string; paper: number; exit: number })[];
  paperTotal: Band & { baseline: number };
  exitTotal: number;
  haircut: number;
  /** Where the hero shot stops feeding: the header and the column heads are out. */
  heroEnd: number;
  stamp: { x: number; y: number; w: number; h: number };
  barcode: { top: number; height: number };
  attribution: number;
}

export function layoutReceipt(sample: LandingSample): ReceiptLayout {
  const rows = receiptRows(sample).slice(0, 11);
  const firstRow = 406;
  const rowsEnd = firstRow + rows.length * ROW_H;
  const totalsTop = rowsEnd + 50;
  const stripTop = totalsTop + 224;
  const stripH = 256;
  const rule3 = stripTop + stripH;
  const barcodeTop = rule3 + 34;
  return {
    title: 150,
    labels: [214, 256, 298],
    rules: [336, rowsEnd + 24, rule3],
    tableHead: 390,
    rows: rows.map((r, i) => ({
      top: firstRow + i * ROW_H,
      bottom: firstRow + (i + 1) * ROW_H,
      baseline: firstRow + i * ROW_H + 48,
      u0: 520 / RECEIPT_W,
      u1: (COL_EXIT + 8) / RECEIPT_W,
      label: r.label,
      paper: r.paper,
      exit: r.exit,
    })),
    paperTotal: { top: totalsTop, bottom: totalsTop + 60, baseline: totalsTop + 44, u0: 640 / RECEIPT_W, u1: (COL_EXIT + 8) / RECEIPT_W },
    exitTotal: totalsTop + 132,
    haircut: totalsTop + 194,
    heroEnd: firstRow - 6,
    // A little below the middle of its strip, so its tilted corner stays clear of the totals the cut keeps.
    stamp: { x: RECEIPT_W / 2, y: stripTop + stripH / 2 + 16, w: 640, h: 190 },
    barcode: { top: barcodeTop, height: 96 },
    attribution: barcodeTop + 96 + 52,
    height: barcodeTop + 96 + 92,
  };
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const span = (p: number, from: number, to: number) => clamp01((p - from) / (to - from));

/** Share of the receipt out of the printer for a scene progress p. The header is already out when the scene starts. */
export const printedAt = (layout: ReceiptLayout, p: number) => {
  const hero = layout.heroEnd / layout.height;
  return hero + (1 - hero) * span(p, 0.02, 0.8);
};

/** How far line i has settled (0 to 1) once `printed` of the receipt is out: it settles just after it clears the slot. */
export const settledAt = (layout: ReceiptLayout, printed: number, i: number) => {
  const end = layout.rows[i].bottom / layout.height;
  return span(printed, end + 0.006, end + 0.05);
};

/** The paper total is struck once the totals are out. */
export const totalsAt = (layout: ReceiptLayout, printed: number) => span(printed, layout.paperTotal.bottom / layout.height + 0.01, layout.haircut / layout.height + 0.05);

/** The stamp comes down near the end of the scene. */
export const stampAt = (p: number) => span(p, 0.82, 0.94);

/**
 * The strip of totals the cut keeps, as it stands in every layout: its height and the baselines of
 * its three lines, in receipt pixels from its top. The tape's items are set on the same grid.
 */
export const STRIP = { height: 256, baselines: [66, 154, 216] } as const;

/** The stamp's tilt, in radians (clockwise is positive on the receipt, whose y runs down). */
export const STAMP_ANGLE = (-6 * Math.PI) / 180;

/**
 * The 3D section runs in two parts: the print (everything above, in its own progress p) takes the
 * first PRINT_END of the scroll; the cut takes the rest, in its own progress c. In the cut the
 * receipt comes up to fill the screen, the page takes it over, a blade cuts out the totals, and that
 * strip becomes the first item of a tape of real quotes.
 */
export const PRINT_END = 0.62;
export const printOf = (scene: number) => clamp01(scene / PRINT_END);
export const cutOf = (scene: number) => clamp01((scene - PRINT_END) / (1 - PRINT_END));
/** The cut's steps, as ranges of c. */
export const CUT = {
  /** The camera comes round to face the receipt; the paper is pulled straight and fills the screen. */
  grow: [0, 0.28],
  /** The page's own picture of the receipt fades in over the 3D one, then the canvas goes. */
  handoff: [0.28, 0.34],
  canvasOut: [0.33, 0.39],
  /** One blade runs across above the totals, a second below them. */
  blade1: [0.4, 0.48],
  blade2: [0.47, 0.55],
  /** The head of the receipt flies up and its foot drops away. */
  split: [0.55, 0.72],
  /** The strip of totals moves to the middle of the screen... */
  bar: [0.63, 0.78],
  /** ...the tape unrolls on both sides of it, and the strip becomes the tape's first item. */
  unroll: [0.78, 0.91],
  lead: [0.85, 0.92],
  /** The tape starts to run. */
  run: 0.93,
} as const;
export const phase = (c: number, [from, to]: readonly [number, number]) => span(c, from, to);

/**
 * The strip that survives the cut, in receipt pixels: from just under the rule below the items to
 * just under the haircut. Both cuts are rows of teeth `tooth` wide and half as deep.
 */
export const cutStrip = (layout: ReceiptLayout) => {
  const top = layout.rules[1] + 4;
  const bottom = layout.haircut + 40;
  return {
    top,
    bottom,
    tooth: 32,
    /** Baselines of the three totals, from the top of the strip. */
    baselines: [layout.paperTotal.baseline - top, layout.exitTotal - top, layout.haircut - top] as const,
  };
};