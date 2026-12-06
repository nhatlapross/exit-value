/**
 * Writes the brand files from the running app, so every image uses the app's own fonts and CSS.
 *  - public/brand/*.svg         the mark and the tile, from lib/brand.ts
 *  - public/brand/*.png         logo, profile picture, link preview, video cover, profile header
 *  - app/favicon.ico, app/icon.svg, app/apple-icon.png, app/opengraph-image.png
 * Usage: npm run brand [baseUrl]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { markSvg } from "../lib/brand";

const base = process.argv[2] ?? "http://localhost:3000";
const out = "public/brand";

/**
 * An .ico file with classic bitmap entries (32-bit BGRA, bottom-up, then an empty transparency
 * mask), built from raw RGBA pixels. Next.js reads the file at build time and rejects PNG entries
 * that have no alpha channel, which is what a screenshot of an opaque square gives.
 */
function ico(images: { size: number; rgba: number[] }[]): Buffer {
  const bitmaps = images.map(({ size, rgba }) => {
    const header = Buffer.alloc(40);
    header.writeUInt32LE(40, 0);
    header.writeInt32LE(size, 4);
    header.writeInt32LE(size * 2, 8); // colour rows plus mask rows
    header.writeUInt16LE(1, 12);
    header.writeUInt16LE(32, 14);
    header.writeUInt32LE(size * size * 4, 20);
    const pixels = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const from = (y * size + x) * 4;
        const to = ((size - 1 - y) * size + x) * 4;
        pixels[to] = rgba[from + 2];
        pixels[to + 1] = rgba[from + 1];
        pixels[to + 2] = rgba[from];
        pixels[to + 3] = rgba[from + 3];
      }
    }
    const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
    return Buffer.concat([header, pixels, mask]);
  });
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + 16 * images.length;
  const entries = images.map(({ size }, i) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(size, 0);
    e.writeUInt8(size, 1);
    e.writeUInt16LE(1, 4); // colour planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(bitmaps[i].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += bitmaps[i].length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...bitmaps]);
}

async function main() {
  mkdirSync(out, { recursive: true });
  const written: string[] = [];
  const save = (path: string, data: Buffer | string) => {
    writeFileSync(path, data);
    written.push(path);
  };

  save(`${out}/mark.svg`, markSvg("mark", 512));
  save(`${out}/tile.svg`, markSvg("tile", 512));
  save("app/icon.svg", markSvg("tile", 32));

  const browser = await chromium.launch();

  // The tile at fixed sizes, straight from the vector.
  const square = await browser.newPage({ deviceScaleFactor: 1 });
  const tile = async (size: number) => {
    await square.setViewportSize({ width: size, height: size });
    await square.setContent(`<body style="margin:0">${markSvg("tile", size)}</body>`);
    return square.screenshot({ clip: { x: 0, y: 0, width: size, height: size } });
  };
  /** The tile's raw pixels at one size, drawn from the vector on a canvas. */
  const pixels = (size: number) =>
    square.evaluate(
      async ([svg, n]) => {
        const img = new Image();
        img.src = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = n;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, 0, 0, n, n);
        return Array.from(ctx.getImageData(0, 0, n, n).data);
      },
      [markSvg("tile", size), size] as const,
    );
  save("app/favicon.ico", ico([{ size: 16, rgba: await pixels(16) }, { size: 32, rgba: await pixels(32) }, { size: 48, rgba: await pixels(48) }]));
  save("app/apple-icon.png", await tile(180));
  save(`${out}/icon-192.png`, await tile(192));
  save(`${out}/icon-512.png`, await tile(512));
  save(`${out}/avatar-1024.png`, await tile(1024));

  // The boards and the logo, photographed on the brand sheet.
  const errors: string[] = [];
  for (const [asset, file, scale, clear] of [
    ["social-card", `${out}/social-card-1200x630.png`, 1, false],
    ["cover", `${out}/cover-1920x1080.png`, 1, false],
    ["banner", `${out}/banner-1500x500.png`, 1, false],
    ["logo", `${out}/logo.png`, 3, true],
    ["logo-on-ink", `${out}/logo-on-ink.png`, 3, true],
  ] as const) {
    const page = await browser.newPage({ viewport: { width: 2100, height: 1200 }, deviceScaleFactor: scale });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${base}/brand`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    // Pin the piece to the top left corner, alone on the page, so it is captured on whole pixels at its exact size.
    await page.addStyleTag({
      content: `html, body { background: transparent !important } body * { visibility: hidden !important }
        [data-asset="${asset}"], [data-asset="${asset}"] * { visibility: visible !important }
        [data-asset="${asset}"] { position: fixed !important; left: 0 !important; top: 0 !important; z-index: 9999 }`,
    });
    const box = (await page.locator(`[data-asset="${asset}"]`).boundingBox())!;
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: Math.ceil(box.width), height: Math.ceil(box.height) }, omitBackground: clear });
    save(file, png);
    if (asset === "social-card") save("app/opengraph-image.png", png);
    await page.close();
  }

  await browser.close();
  console.log(JSON.stringify({ written, errors }, null, 2));
  if (errors.length) process.exit(1);
}
main();
