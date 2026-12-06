/**
 * End-to-end wallet test with a mock Wallet Standard wallet injected into the page.
 * No real funds move: the mock wallet either signs with a fresh, empty keypair or, when it
 * impersonates a sample wallet, puts an invalid signature on the transaction, which Jupiter rejects.
 *
 * Scenarios:
 *  A. Connect as the viewed sample wallet → Plan exit → Review (real Jupiter order, minimum USDC shown)
 *     → Sign and send (invalid signature) → the real /execute rejection is shown.
 *  B. Connect a fresh keypair while viewing someone else's wallet → "not the wallet you are viewing".
 *  C. Open the fresh keypair's own page → empty-wallet state.
 *
 * Usage: npm run wallet-e2e [baseUrl] [sampleWallet]
 */
import { Keypair, PublicKey, VersionedTransaction } from "@solana/web3.js";
import { chromium, type Page } from "playwright";

const base = process.argv[2] ?? "http://localhost:3000";
const sample = process.argv[3] ?? "HUXT7mw1snjxMrBVPJ9eJxMKgDb36NjDHRCL6FvfhUfM";
const fresh = Keypair.generate();
const results: { scenario: string; check: string; pass: boolean; detail?: string }[] = [];
const check = (scenario: string, name: string, pass: boolean, detail?: string) => results.push({ scenario, check: name, pass, detail });

/** Signs with the fresh keypair when it is the fee payer; otherwise writes an invalid signature. */
function mockSign(b64: string): string {
  const tx = VersionedTransaction.deserialize(Buffer.from(b64, "base64"));
  const payer = tx.message.staticAccountKeys[0];
  if (payer.equals(fresh.publicKey)) tx.sign([fresh]);
  else tx.signatures[0] = new Uint8Array(64).fill(1);
  return Buffer.from(tx.serialize()).toString("base64");
}

/** Registers a minimal Wallet Standard wallet named "E2E Test Wallet". */
function walletInitScript(address: string, publicKey: number[]) {
  return `(() => {
    const b64ToBytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const bytesToB64 = (b) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
    const account = { address: ${JSON.stringify(address)}, publicKey: new Uint8Array(${JSON.stringify(publicKey)}), chains: ["solana:mainnet"], features: ["solana:signTransaction"] };
    const wallet = {
      version: "1.0.0",
      name: "E2E Test Wallet",
      icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiPjxyZWN0IHdpZHRoPSIxIiBoZWlnaHQ9IjEiIGZpbGw9IiMxMGI5ODEiLz48L3N2Zz4=",
      chains: ["solana:mainnet"],
      accounts: [],
      features: {
        "standard:connect": { version: "1.0.0", connect: async () => { wallet.accounts = [account]; return { accounts: [account] }; } },
        "standard:disconnect": { version: "1.0.0", disconnect: async () => { wallet.accounts = []; } },
        "standard:events": { version: "1.0.0", on: () => () => {} },
        "solana:signTransaction": {
          version: "1.0.0",
          supportedTransactionVersions: ["legacy", 0],
          signTransaction: async (...inputs) => Promise.all(inputs.map(async (i) => ({ signedTransaction: b64ToBytes(await window.__e2eSign(bytesToB64(i.transaction))) }))),
        },
      },
    };
    const callback = ({ register }) => register(wallet);
    try { window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: callback })); } catch {}
    try { window.addEventListener("wallet-standard:app-ready", ({ detail: api }) => callback(api)); } catch {}
  })();`;
}

async function connect(page: Page) {
  await page.getByRole("button", { name: /Select Wallet/i }).first().click();
  await page.getByRole("button", { name: /E2E Test Wallet/ }).click();
}

async function waitForReport(page: Page) {
  await page.getByText(/Tokens, by dollars lost on exit|No priced tokens in this wallet/).first().waitFor({ timeout: 30_000 });
}

async function main() {
  const browser = await chromium.launch();
  const pageErrors: string[] = [];

  // ---------- A: impersonate the viewed wallet ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.exposeFunction("__e2eSign", mockSign);
    await page.addInitScript(walletInitScript(sample, [...new PublicKey(sample).toBytes()]));
    await page.goto(`${base}/w/${sample}`);
    await waitForReport(page);
    await connect(page);
    const connected = await page.getByText(/not the wallet you are viewing/).isVisible().catch(() => false);
    check("A", "connected wallet recognised as owner", !connected);

    await page.getByRole("button", { name: "Plan exit" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    await dialog.locator("#participation").fill("5");
    const review = dialog.getByRole("button", { name: /Review sale of/ });
    check("A", "review button enabled for the owner", await review.isEnabled());
    await review.click();
    const minLine = dialog.getByText("Minimum USDC received");
    const reviewShown = await minLine.waitFor({ timeout: 20_000 }).then(() => true).catch(() => false);
    const failedEarly = await dialog.getByText("Sale did not go through").isVisible().catch(() => false);
    check("A", "order review shows minimum USDC before signing", reviewShown, failedEarly ? await dialog.innerText() : undefined);
    if (reviewShown) {
      const reviewText = await dialog.locator("dl").innerText();
      check("A", "review lists sell amount, expected, minimum, slippage, impact", ["You sell", "Expected USDC", "Minimum USDC received", "Max slippage", "Price impact"].every((k) => reviewText.includes(k)), reviewText.replace(/\n/g, " | "));
      await dialog.getByRole("button", { name: "Sign and send" }).click();
      const failed = await dialog.getByText("Sale did not go through").waitFor({ timeout: 60_000 }).then(() => true).catch(() => false);
      const reason = failed ? await dialog.getByTestId("sale-failure-reason").innerText().catch(() => "") : "";
      check("A", "invalid signature is rejected and the reason is shown", failed && reason.length > 0, reason);
      const confirmed = await dialog.getByText("Sale confirmed").isVisible().catch(() => false);
      check("A", "nothing was confirmed on-chain", !confirmed);
      await dialog.getByRole("button", { name: "Try again" }).click();
      check("A", "can retry after a failure", await dialog.getByRole("button", { name: /Review sale of/ }).isVisible());
    }
    await ctx.close();
  }

  // ---------- B: fresh wallet viewing someone else's wallet ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.exposeFunction("__e2eSign", mockSign);
    await page.addInitScript(walletInitScript(fresh.publicKey.toBase58(), [...fresh.publicKey.toBytes()]));
    await page.goto(`${base}/w/${sample}`);
    await waitForReport(page);
    await connect(page);
    const warn = await page.getByText(/not the wallet you are viewing/).waitFor({ timeout: 10_000 }).then(() => true).catch(() => false);
    check("B", "non-owner wallet gets a warning", warn);
    await page.getByRole("button", { name: "Plan exit" }).first().click();
    const dialog = page.getByRole("dialog");
    check("B", "plan is read-only for a non-owner", await dialog.getByText("Only the owner can sign").isVisible());
    check("B", "no review/sign button for a non-owner", (await dialog.getByRole("button", { name: /Review sale of/ }).count()) === 0);
    await ctx.close();
  }

  // ---------- C: empty wallet state ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(`${base}/w/${fresh.publicKey.toBase58()}`);
    await waitForReport(page);
    check("C", "empty wallet shows the empty state", await page.getByText("No priced tokens in this wallet").isVisible());
    // CoinGecko's attribution: the words, then its API logo linking to the API page.
    const attribution = page.getByRole("link", { name: "CoinGecko API" }).first();
    check(
      "C",
      "attribution visible on empty state",
      (await page.getByText("On-chain data provided by").first().isVisible()) && (await attribution.isVisible()) && /coingecko\.com\/en\/api/.test((await attribution.getAttribute("href")) ?? ""),
    );
    await page.screenshot({ path: "docs/screenshots/empty-wallet.png" });
    await ctx.close();
  }

  await browser.close();
  check("all", "no page errors", pageErrors.length === 0, pageErrors.join(" | "));
  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  [${r.scenario}] ${r.check}${r.detail ? `  — ${r.detail}` : ""}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed. Throwaway wallet: ${fresh.publicKey.toBase58()} (never funded).`);
  if (failed) process.exit(1);
}
main();
