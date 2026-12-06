import { describe, expect, it } from "vitest";
import rawSample from "@/data/landing-sample.json";
import { CUT, cutOf, cutStrip, layoutReceipt, PRINT_END, printedAt, printOf, settledAt, stampAt, STRIP, totalsAt } from "./receipt-layout";
import { receiptRows, type LandingSample } from "./ReceiptPaper";

const sample = rawSample as LandingSample;
const layout = layoutReceipt(sample);

/** The total beside the printer, as ReceiptScene computes it in 3D mode. */
const running = (p: number) => {
  const printed = printedAt(layout, p);
  return sample.totals.paperValue - receiptRows(sample).reduce((lost, r, i) => lost + settledAt(layout, printed, i) * (r.paper - r.exit), 0);
};

describe("3D receipt layout", () => {
  it("has one band per receipt line, in order, inside the paper", () => {
    expect(layout.rows).toHaveLength(receiptRows(sample).length);
    layout.rows.forEach((row, i) => {
      expect(row.bottom).toBeGreaterThan(row.top);
      if (i > 0) expect(row.top).toBe(layout.rows[i - 1].bottom);
    });
    expect(layout.paperTotal.top).toBeGreaterThan(layout.rows.at(-1)!.bottom);
    expect(layout.stamp.y + layout.stamp.h / 2).toBeLessThan(layout.rules[2]);
    expect(layout.height).toBeGreaterThan(layout.attribution);
  });

  it("starts with only the header out and nothing settled", () => {
    expect(printedAt(layout, 0)).toBeCloseTo(layout.heroEnd / layout.height);
    expect(layout.heroEnd).toBeLessThan(layout.rows[0].top);
    expect(running(0)).toBe(sample.totals.paperValue);
    expect(stampAt(0)).toBe(0);
  });

  it("counts down to the exit value once every line has printed and settled", () => {
    expect(printedAt(layout, 0.72)).toBe(1);
    expect(totalsAt(layout, 1)).toBe(1);
    expect(running(0.72)).toBeCloseTo(sample.totals.exitValue, 6);
    expect(stampAt(1)).toBe(1);
  });

  it("cuts only once the receipt is printed and stamped", () => {
    expect(printOf(PRINT_END)).toBe(1);
    expect(cutOf(PRINT_END)).toBe(0);
    expect(cutOf(1)).toBe(1);
    expect(stampAt(printOf(PRINT_END))).toBe(1);
    // The 3D receipt is in place before the page's picture of it fades in, and that picture is whole before the canvas goes.
    expect(CUT.grow[1]).toBeLessThanOrEqual(CUT.handoff[0]);
    expect(CUT.handoff[1]).toBeGreaterThan(CUT.canvasOut[0]);
    expect(CUT.canvasOut[1]).toBeLessThanOrEqual(CUT.blade1[0]);
    expect(CUT.blade2[1]).toBeLessThanOrEqual(CUT.split[0]);
    expect(CUT.bar[1]).toBeLessThanOrEqual(CUT.unroll[0]);
    expect(CUT.lead[1]).toBeLessThanOrEqual(CUT.run);
  });

  it("keeps the totals, and only the totals, in the strip that survives the cut", () => {
    const strip = cutStrip(layout);
    expect(strip.top).toBeGreaterThan(layout.rows.at(-1)!.bottom);
    expect(strip.top).toBeLessThan(layout.paperTotal.top);
    expect(strip.bottom).toBeGreaterThan(layout.haircut);
    // The stamp, tilted 6 degrees, stays below the cut.
    const stampTop = layout.stamp.y - layout.stamp.h / 2 - (layout.stamp.w / 2) * Math.sin((6 * Math.PI) / 180);
    expect(strip.bottom).toBeLessThan(stampTop);
    // The tape's items are set on the same grid, so the strip can become one.
    expect(strip.bottom - strip.top).toBe(STRIP.height);
    expect(strip.baselines).toEqual(STRIP.baselines);
  });

  it("settles each line only after it has cleared the slot", () => {
    layout.rows.forEach((row, i) => {
      expect(settledAt(layout, row.bottom / layout.height, i)).toBe(0);
    });
  });
});
