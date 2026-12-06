/**
 * The Exit Value mark: a till receipt with two lines on it. The upper line is the paper value,
 * struck through in red by a stroke that runs off both edges of the paper; the lower, heavier
 * line is the exit value. One source of truth for the app, the icons and the brand files.
 */
export const BRAND = {
  paper: "#f3efe6",
  sheet: "#fbf8f1",
  ink: "#17140f",
  faded: "#8f8672",
  loss: "#b92c18",
} as const;

type Box = readonly [x: number, y: number, width: number, height: number];

export interface MarkShape {
  /** Outline of the receipt, torn along the bottom. */
  receipt: string;
  paperLine: Box;
  strike: Box;
  exitLine: Box;
}

/** On a 32 × 32 grid. `mark` stands on its own; `tile` sits inside a square of ink (app icons, avatars). */
export const MARK: Record<"mark" | "tile", MarkShape> = {
  mark: {
    receipt: "M7 3H25V28.6L22.75 26 20.5 28.6 18.25 26 16 28.6 13.75 26 11.5 28.6 9.25 26 7 28.6Z",
    paperLine: [11.5, 8.5, 9.5, 3.5],
    strike: [3, 9.4, 26, 1.7],
    exitLine: [14.5, 16, 6.5, 4.5],
  },
  tile: {
    receipt: "M8 5H24V27L22 24.6 20 27 18 24.6 16 27 14 24.6 12 27 10 24.6 8 27Z",
    paperLine: [11.5, 9.5, 9, 3.5],
    strike: [5, 10.4, 22, 1.7],
    exitLine: [14.5, 16.5, 6, 4.5],
  },
};

const rect = ([x, y, width, height]: Box, fill: string) => `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill}"/>`;

/** The mark as a standalone SVG file. */
export function markSvg(variant: "mark" | "tile", size = 32): string {
  const m = MARK[variant];
  const receipt =
    variant === "tile"
      ? `<rect width="32" height="32" fill="${BRAND.ink}"/><path d="${m.receipt}" fill="${BRAND.paper}"/>`
      : `<path d="${m.receipt}" fill="${BRAND.sheet}" stroke="${BRAND.ink}" stroke-width="2"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32" role="img" aria-label="Exit Value">${receipt}${rect(m.paperLine, BRAND.faded)}${rect(m.strike, BRAND.loss)}${rect(m.exitLine, BRAND.ink)}</svg>\n`;
}
