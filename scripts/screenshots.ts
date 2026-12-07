/**
 * Captures README screenshots and a mobile check from a running server, waiting for live quotes.
 * Usage: npm run screenshots [baseUrl] [wallet]
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Locator, type Page } from "playwright";

const base = process.argv[2] ?? "http://localhost:3000";
const wallet = process.argv[3] ?? "HhmZp65YmWSddyumkFcHDzaykYKCDeLMTSwJqnw9sbtH";
const out = "docs/screenshots";

type Box = { x: number; y: number; w: number; h: number };
/**
 * The box around everything a CSS selector finds (or their parents) whose top is above `maxTop`, in
 * viewport pixels. Passed as a string: tsx would rename helpers inside a function.
 */
const union = (page: Page, selector: string, test: string, parent: boolean, maxTop = 1e9) =>
  page.evaluate(`(() => {
    const els = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => new RegExp(${JSON.stringify(test)}, "i").test(el.textContent.trim()));
    const rs = els.map((el) => (${parent} ? el.parentElement : el).getBoundingClientRect()).filter((r) => r.width > 0 && r.top < ${maxTop});
    if (!rs.length) return null;
    const x = Math.min(...rs.map((r) => r.left)), y = Math.min(...rs.map((r) => r.top));
    return { x, y, w: Math.max(...rs.map((r) => r.right)) - x, h: Math.max(...rs.map((r) => r.bottom)) - y };
  })()`) as Promise<Box | null>;
/** A box as shares of the screenshot it is in, with a margin, for the product tour to zoom to. */
const share = (b: Box | null, frame: Box, pad = 10) =>
  b && [(b.x - pad - frame.x) / frame.w, (b.y - pad - frame.y) / frame.h, (b.w + 2 * pad) / frame.w, (b.h + 2 * pad) / frame.h].map((n) => Math.round(n * 1e4) / 1e4);
const focus: Record<string, number[] | null> = {};

/** The top of the token table, cut to the 3:2 screen of the landing page's product tour. */
async function captureFlags(page: Page, card: Locator) {
  await card.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 24));
  await page.waitForTimeout(400);
  const b = await card.boundingBox();
  if (!b) throw new Error("The token table is not on the page.");
  const clip = { x: b.x, y: b.y, width: b.width, height: Math.min(b.height, b.width / 1.5) };
  await page.screenshot({ path: `${out}/flags.png`, clip });
  // The flags column: its heading and the flags in the upper half of the capture, so the tour can
  // push in on them (the whole column is too tall to zoom).
  const head = await union(page, "th", "^flags$", false);
  const chips = await union(page, "tbody td span.border.uppercase", ".", false, clip.y + clip.height * 0.5);
  const frame = { x: clip.x, y: clip.y, w: clip.width, h: clip.height };
  if (head && chips) {
    const bottom = Math.min(chips.y + chips.h, clip.y + clip.height - 12);
    focus.flags = share({ x: Math.min(head.x, chips.x), y: head.y, w: Math.max(head.x + head.w, chips.x + chips.w) - Math.min(head.x, chips.x), h: bottom - head.y }, frame);
  }
}

async function main() {
  mkdirSync(out, { recursive: true });
  // SwiftShader gives headless Chromium WebGL, so the landing's 3D printer is captured as visitors see it.
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist"] });
  const errors: string[] = [];

  const desktop = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  desktop.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
  desktop.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

  await desktop.goto(base, { waitUntil: "networkidle" });
  // Wait for the 3D stage to fade in and its camera to settle (it stays 2D where WebGL is missing).
  await desktop
    .waitForFunction(() => getComputedStyle(document.querySelector("canvas")!.parentElement!).opacity === "1", null, { timeout: 60_000 })
    .catch(() => console.warn("The 3D stage did not start; capturing the 2D landing."));
  await desktop.waitForTimeout(4000);
  await desktop.screenshot({ path: `${out}/home.png` });
  // The landing page's pinned scenes, each at a scroll position where it shows its point: the
  // receipt printed and stamped (the print is the first 58% of its section), then cut in two
  // places with its head and foot coming away, and the depth chart halfway.
  for (const [label, file, at] of [
    ["A sample wallet's receipt", "landing-receipt.png", 0.52],
    ["A sample wallet's receipt", "landing-cut.png", 0.8],
    ["Why a pool cannot pay the paper price", "landing-depth.png", 0.5],
  ] as const) {
    const y = await desktop.evaluate(
      ([l, f]) => {
        const r = document.querySelector(`section[aria-label="${l}"]`)!.getBoundingClientRect();
        return r.top + window.scrollY + (r.height - window.innerHeight) * f;
      },
      [label, at] as const,
    );
    await desktop.evaluate((v) => window.scrollTo(0, v), y);
    await desktop.waitForTimeout({ "landing-receipt.png": 9000, "landing-cut.png": 4000 }[file as string] ?? 800); // the printer eases to the scroll position
    await desktop.screenshot({ path: `${out}/${file}` });
  }

  await desktop.goto(`${base}/w/${wallet}`, { waitUntil: "domcontentloaded" });
  await desktop.getByText("Tokens, by dollars lost on exit").waitFor({ timeout: 30_000 });
  // Wait until the headline's quote progress chip disappears (all quotes fetched).
  await desktop.waitForFunction(() => !/Checking partial quotes|Quotes \d+\/\d+/.test(document.body.innerText), null, { timeout: 150_000 });
  await desktop.waitForTimeout(800);
  await desktop.screenshot({ path: `${out}/report.png` });
  // The two numbers at the top of the report (the exit value's label ends in its "?" tip button).
  focus.report = share(await union(desktop, "p.label", "^(paper value|exit value)\\??$", true), { x: 0, y: 0, w: 1360, h: 900 }, 14);

  const quoteCard = desktop.locator("section", { hasText: "Estimate vs live quote" });
  await quoteCard.scrollIntoViewIfNeeded();
  await quoteCard.screenshot({ path: `${out}/estimate-vs-quote.png` });

  // The token table with its flags, cut to the 3:2 screen of the landing page's product tour.
  const tokenCard = desktop.locator("section", { hasText: "Tokens, by dollars lost on exit" });
  await captureFlags(desktop, tokenCard);

  // Expand the first token row for evidence.
  await desktop.locator("tbody tr").first().click();
  await tokenCard.screenshot({ path: `${out}/tokens.png` });

  // Exit plan modal (read-only, no wallet connected).
  // Prefer the largest token whose plan runs several days, so the screenshot shows the whole plan.
  const report = (await (await fetch(`${base}/api/wallet/${wallet}`)).json()) as { tokens: { symbol: string; level: string; paperValue: number; volume24hUsd: number | null }[] };
  const multiDay = report.tokens
    .filter((t) => t.level === "pool" && (t.volume24hUsd ?? 0) > 0 && t.paperValue / (0.1 * (t.volume24hUsd ?? 0)) > 1.5)
    .sort((x, y) => y.paperValue - x.paperValue)[0];
  const showAll = desktop.getByRole("button", { name: /Show all \d+ tokens/ });
  if (await showAll.count()) await showAll.click();
  const planButton = multiDay
    ? desktop.locator("tbody tr", { hasText: multiDay.symbol }).getByRole("button", { name: "Plan exit" }).first()
    : desktop.getByRole("button", { name: "Plan exit" }).first();
  await ((await planButton.count()) ? planButton : desktop.getByRole("button", { name: "Plan exit" }).first()).click();
  await desktop.getByRole("dialog").waitFor();
  if (!multiDay) await desktop.locator("#participation").fill("15");
  // Wait for the token's icon in the plan's heading (a new size of it, so a new image request).
  await desktop
    .waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('[role="dialog"] img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15_000 })
    .catch(() => console.warn("The plan's token icon did not load."));
  // The plan focuses its Close button when it opens; drop the focus ring from the capture.
  await desktop.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await desktop.waitForTimeout(300);
  const plan = desktop.getByRole("dialog").locator("> div");
  await plan.screenshot({ path: `${out}/exit-plan.png` });
  // Selling now against selling over days, and the slider that sets the pace.
  const planBox = await plan.boundingBox();
  const options = await union(desktop, "p.label", "^(sell now|sell gradually)$", true);
  const slider = await union(desktop, "#participation", "", true);
  if (planBox && options) {
    const parts = [options, ...(slider ? [slider] : [])];
    const x = Math.min(...parts.map((b) => b.x));
    const y = Math.min(...parts.map((b) => b.y));
    focus.plan = share({ x, y, w: Math.max(...parts.map((b) => b.x + b.w)) - x, h: Math.max(...parts.map((b) => b.y + b.h)) - y }, { x: planBox.x, y: planBox.y, w: planBox.width, h: planBox.height }, 14);
  }
  writeFileSync(`${out}/tour.json`, `${JSON.stringify(focus, null, 2)}\n`);

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
  mobile.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mobile.goto(`${base}/w/${wallet}`, { waitUntil: "domcontentloaded" });
  await mobile.getByText("Tokens, by dollars lost on exit").waitFor({ timeout: 30_000 });
  await mobile.waitForTimeout(1500);
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await mobile.screenshot({ path: `${out}/mobile.png` });

  // Accuracy study (static page built from data/accuracy.json).
  await desktop.goto(`${base}/accuracy`, { waitUntil: "networkidle" });
  await desktop.getByText("Error distribution").waitFor();
  await desktop.screenshot({ path: `${out}/accuracy.png` });
  await mobile.goto(`${base}/accuracy`, { waitUntil: "networkidle" });
  const accuracyOverflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

  // Error and empty states.
  await desktop.goto(`${base}/w/not-a-wallet`, { waitUntil: "networkidle" });
  const invalid = await desktop.getByText("Could not load this wallet").isVisible();

  await browser.close();
  console.log(JSON.stringify({ mobileHorizontalOverflowPx: overflow, accuracyMobileOverflowPx: accuracyOverflow, invalidAddressShowsError: invalid, errors }, null, 2));
}
main();
