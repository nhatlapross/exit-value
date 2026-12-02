/**
 * Captures README screenshots and a mobile check from a running server, waiting for live quotes.
 * Usage: npm run screenshots [baseUrl] [wallet]
 */
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://localhost:3000";
const wallet = process.argv[3] ?? "2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht";
const out = "docs/screenshots";

async function main() {
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const errors: string[] = [];

  const desktop = await browser.newPage({ viewport: { width: 1360, height: 900 }, deviceScaleFactor: 2 });
  desktop.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));
  desktop.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));

  await desktop.goto(base, { waitUntil: "networkidle" });
  await desktop.screenshot({ path: `${out}/home.png` });

  await desktop.goto(`${base}/w/${wallet}`, { waitUntil: "domcontentloaded" });
  await desktop.getByText("Tokens, by dollars lost on exit").waitFor({ timeout: 30_000 });
  // Wait until the live-quote progress text disappears (all quotes fetched).
  await desktop.waitForFunction(() => !document.body.innerText.includes("Fetching live quotes"), null, { timeout: 90_000 });
  await desktop.waitForTimeout(800);
  await desktop.screenshot({ path: `${out}/report.png` });

  const quoteCard = desktop.locator("section", { hasText: "Estimate vs live quote" });
  await quoteCard.scrollIntoViewIfNeeded();
  await quoteCard.screenshot({ path: `${out}/estimate-vs-quote.png` });

  // Expand the first token row for evidence.
  await desktop.locator("tbody tr").first().click();
  const tokenCard = desktop.locator("section", { hasText: "Tokens, by dollars lost on exit" });
  await tokenCard.screenshot({ path: `${out}/tokens.png` });

  // Exit plan modal (read-only, no wallet connected).
  await desktop.getByRole("button", { name: "Plan exit" }).first().click();
  await desktop.getByRole("dialog").waitFor();
  await desktop.locator("#participation").fill("15");
  await desktop.waitForTimeout(300);
  await desktop.getByRole("dialog").locator("> div").screenshot({ path: `${out}/exit-plan.png` });

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });
  mobile.on("pageerror", (e) => errors.push(`mobile pageerror: ${e.message}`));
  await mobile.goto(`${base}/w/${wallet}`, { waitUntil: "domcontentloaded" });
  await mobile.getByText("Tokens, by dollars lost on exit").waitFor({ timeout: 30_000 });
  await mobile.waitForTimeout(1500);
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await mobile.screenshot({ path: `${out}/mobile.png` });

  // Error and empty states.
  await desktop.goto(`${base}/w/not-a-wallet`, { waitUntil: "networkidle" });
  const invalid = await desktop.getByText("Could not load this wallet").isVisible();

  await browser.close();
  console.log(JSON.stringify({ mobileHorizontalOverflowPx: overflow, invalidAddressShowsError: invalid, errors }, null, 2));
}
main();
