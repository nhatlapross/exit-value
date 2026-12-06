import { shortAddress } from "@/lib/address";
import { BRAND, MARK } from "@/lib/brand";
import { pct, usd } from "@/lib/format";
import type { LandingSample } from "./ReceiptPaper";
import { COL_EXIT, COL_PAPER, PAD_X, RECEIPT_W, STAMP_ANGLE, type ReceiptLayout } from "./receipt-layout";

/**
 * Canvas drawings for the 3D scene: the receipt (plain and settled), the stamp and the badge on
 * the printer. They use the page's own fonts, so the printed paper matches the HTML around it.
 */

const INK_2 = "#4a4439";
const INK_3 = "#6b6456";
const RULE_2 = "#b9b09c";

export interface Fonts {
  sans: string;
  mono: string;
  serif: string;
}

export function readFonts(): Fonts {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  return { sans: read("--font-plex-sans", "sans-serif"), mono: read("--font-plex-mono", "monospace"), serif: read("--font-display-serif", "serif") };
}

/** Make sure every face the drawings use is loaded; a canvas does not wait for fonts on its own. */
export async function loadFonts(f: Fonts): Promise<void> {
  const faces = [`400 96px ${f.serif}`, `400 38px ${f.mono}`, `500 38px ${f.mono}`, `600 64px ${f.mono}`];
  await Promise.all(faces.map((face) => document.fonts.load(face).catch(() => [])));
}

const plain = (n: number) => Math.round(n).toLocaleString("en-US");

function context(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d canvas unavailable");
  return [canvas, ctx];
}

function tracking(ctx: CanvasRenderingContext2D, px: number) {
  // Letter spacing on canvas is recent; without it the labels are simply tighter.
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${px}px`;
}

/** A small deterministic random source, so the barcode and the stamp's wear are the same on every visit. */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function dashed(ctx: CanvasRenderingContext2D, y: number) {
  ctx.save();
  ctx.strokeStyle = RULE_2;
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 9]);
  ctx.beginPath();
  ctx.moveTo(PAD_X, y);
  ctx.lineTo(RECEIPT_W - PAD_X, y);
  ctx.stroke();
  ctx.restore();
}

function label(ctx: CanvasRenderingContext2D, f: Fonts, text: string, x: number, y: number, align: CanvasTextAlign, color = INK_2) {
  ctx.font = `500 27px ${f.mono}`;
  tracking(ctx, 4);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(text.toUpperCase(), x, y);
  tracking(ctx, 0);
}

function fit(ctx: CanvasRenderingContext2D, text: string, max: number) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t}…`;
}

/**
 * The receipt. `settled` false is the plain print; true has every paper figure struck in red and
 * every exit figure printed. The scene wipes from one to the other, line by line.
 */
export function drawReceipt(sample: LandingSample, layout: ReceiptLayout, f: Fonts, settled: boolean): HTMLCanvasElement {
  const [canvas, ctx] = context(RECEIPT_W, layout.height);
  ctx.fillStyle = BRAND.sheet;
  ctx.fillRect(0, 0, RECEIPT_W, layout.height);
  ctx.textBaseline = "alphabetic";

  // Header.
  ctx.fillStyle = BRAND.ink;
  ctx.textAlign = "center";
  ctx.font = `400 96px ${f.serif}`;
  ctx.fillText("Exit Value", RECEIPT_W / 2, layout.title);
  const recorded = new Date(sample.fetchedAt);
  const when = `${recorded.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" })} ${recorded.toISOString().slice(11, 16)} UTC`;
  label(ctx, f, `Wallet ${shortAddress(sample.address)}`, RECEIPT_W / 2, layout.labels[0], "center");
  label(ctx, f, when, RECEIPT_W / 2, layout.labels[1], "center");
  label(ctx, f, `${sample.tokenCount} priced tokens`, RECEIPT_W / 2, layout.labels[2], "center");
  dashed(ctx, layout.rules[0]);

  // Items.
  label(ctx, f, "Item", PAD_X, layout.tableHead, "left");
  label(ctx, f, "Paper", COL_PAPER, layout.tableHead, "right");
  label(ctx, f, "Exit", COL_EXIT, layout.tableHead, "right");
  for (const row of layout.rows) {
    ctx.font = `500 38px ${f.mono}`;
    ctx.fillStyle = BRAND.ink;
    ctx.textAlign = "left";
    ctx.fillText(fit(ctx, row.label, 380), PAD_X, row.baseline);
    const cut = settled && row.exit < row.paper;
    ctx.font = `400 38px ${f.mono}`;
    ctx.textAlign = "right";
    ctx.fillStyle = cut ? INK_3 : BRAND.ink;
    const paper = plain(row.paper);
    ctx.fillText(paper, COL_PAPER, row.baseline);
    if (cut) {
      const w = ctx.measureText(paper).width;
      ctx.fillStyle = BRAND.loss;
      ctx.fillRect(COL_PAPER - w - 6, row.baseline - 14, w + 12, 5);
    }
    if (settled) {
      ctx.font = `600 38px ${f.mono}`;
      ctx.fillStyle = BRAND.ink;
      ctx.fillText(plain(row.exit), COL_EXIT, row.baseline);
    }
  }
  dashed(ctx, layout.rules[1]);

  // Totals.
  label(ctx, f, "Paper value", PAD_X, layout.paperTotal.baseline, "left");
  ctx.font = `400 42px ${f.mono}`;
  ctx.textAlign = "right";
  ctx.fillStyle = settled ? INK_3 : BRAND.ink;
  const paperTotal = usd(sample.totals.paperValue);
  ctx.fillText(paperTotal, COL_EXIT, layout.paperTotal.baseline);
  if (settled) {
    const w = ctx.measureText(paperTotal).width;
    ctx.fillStyle = BRAND.loss;
    ctx.fillRect(COL_EXIT - w - 6, layout.paperTotal.baseline - 14, w + 12, 5);
  }
  label(ctx, f, "Exit value", PAD_X, layout.exitTotal, "left", BRAND.ink);
  ctx.font = `600 64px ${f.mono}`;
  ctx.textAlign = "right";
  ctx.fillStyle = BRAND.ink;
  ctx.fillText(usd(sample.totals.exitValue), COL_EXIT, layout.exitTotal);
  label(ctx, f, "Haircut", PAD_X, layout.haircut, "left", BRAND.loss);
  ctx.font = `600 36px ${f.mono}`;
  ctx.textAlign = "right";
  ctx.fillStyle = BRAND.loss;
  ctx.fillText(`−${usd(sample.totals.paperValue - sample.totals.exitValue)} (${pct(sample.totals.haircut)})`, COL_EXIT, layout.haircut);

  // The clear strip for the stamp, then the foot of the receipt.
  dashed(ctx, layout.rules[2]);
  const rand = seeded(sample.address);
  const barW = RECEIPT_W * 0.7;
  let x = (RECEIPT_W - barW) / 2;
  ctx.fillStyle = BRAND.ink;
  while (x < (RECEIPT_W + barW) / 2 - 6) {
    const w = 2 + Math.floor(rand() * 4) * 2;
    if (rand() > 0.35) ctx.fillRect(x, layout.barcode.top, w, layout.barcode.height);
    x += w + 3 + Math.floor(rand() * 3) * 2;
  }
  label(ctx, f, "Data by CoinGecko API", RECEIPT_W / 2, layout.attribution, "center");

  // The torn edges, top and bottom: rows of teeth cut out of the paper.
  ctx.globalCompositeOperation = "destination-out";
  ctx.beginPath();
  const bottom = layout.height;
  for (let tx = 0; tx < RECEIPT_W; tx += 32) {
    ctx.moveTo(tx, -1);
    ctx.lineTo(tx + 16, 17);
    ctx.lineTo(tx + 32, -1);
    ctx.moveTo(tx, bottom + 1);
    ctx.lineTo(tx + 16, bottom - 17);
    ctx.lineTo(tx + 32, bottom + 1);
  }
  ctx.fill();
  ctx.globalCompositeOperation = "source-over";
  return canvas;
}

/** The rubber stamp, red on transparent, with the uneven ink of a real one. */
export function drawStamp(sample: LandingSample, layout: ReceiptLayout, f: Fonts): HTMLCanvasElement {
  const { w, h } = layout.stamp;
  const [canvas, ctx] = context(w, h);
  ctx.strokeStyle = BRAND.loss;
  ctx.fillStyle = BRAND.loss;
  ctx.lineWidth = 7;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 24, w - 48, h - 48);
  // As large as fits inside the inner border.
  const text = `−${pct(sample.totals.haircut)} AT THE EXIT`;
  let size = 52;
  do {
    ctx.font = `600 ${size}px ${f.mono}`;
    tracking(ctx, Math.round(size * 0.12));
    size -= 2;
  } while (size > 20 && ctx.measureText(text).width > w - 100);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, w / 2 + 3, h / 2 + 3);
  tracking(ctx, 0);
  const rand = seeded(`${sample.address}:stamp`);
  ctx.globalCompositeOperation = "destination-out";
  for (let i = 0; i < 900; i++) {
    ctx.globalAlpha = 0.25 + rand() * 0.6;
    ctx.beginPath();
    ctx.arc(rand() * w, rand() * h, 0.6 + rand() * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 0.22;
  for (let i = 0; i < 7; i++) {
    const y = rand() * h;
    ctx.fillRect(0, y, w, 1 + rand() * 3);
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  return canvas;
}

/**
 * The finished receipt as the 3D scene ends on it: settled, with the stamp inked in the way the
 * paper's shader does it (multiplied, at 92%). The page takes this picture over from the scene.
 */
export function drawPrint(sample: LandingSample, layout: ReceiptLayout, f: Fonts): HTMLCanvasElement {
  const canvas = drawReceipt(sample, layout, f, true);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const stamp = drawStamp(sample, layout, f);
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = 0.92;
  ctx.translate(layout.stamp.x, layout.stamp.y);
  ctx.rotate(STAMP_ANGLE);
  ctx.drawImage(stamp, -layout.stamp.w / 2, -layout.stamp.h / 2);
  ctx.restore();
  return canvas;
}

/** The badge on the front of the printer: the mark and the name, in one light ink. */
export function drawBadge(f: Fonts): HTMLCanvasElement {
  const [canvas, ctx] = context(640, 128);
  const ink = BRAND.paper;
  ctx.save();
  ctx.translate(8, 8);
  ctx.scale(3.5, 3.5);
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.6;
  ctx.stroke(new Path2D(MARK.mark.receipt));
  const box = (b: readonly [number, number, number, number]) => ctx.fillRect(b[0], b[1], b[2], b[3]);
  ctx.fillStyle = ink;
  box(MARK.mark.paperLine);
  box(MARK.mark.exitLine);
  ctx.fillStyle = BRAND.loss;
  box(MARK.mark.strike);
  ctx.restore();
  ctx.fillStyle = ink;
  ctx.font = `400 84px ${f.serif}`;
  ctx.textBaseline = "middle";
  ctx.fillText("Exit Value", 140, 68);
  return canvas;
}
