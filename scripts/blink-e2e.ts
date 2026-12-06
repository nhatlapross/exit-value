/**
 * Blink (Solana Actions) test against a running server. Nothing is signed or sent:
 * the sell transaction built for a real holder is run through RPC simulateTransaction
 * (sigVerify: false) to prove it would execute against the wallet's current state.
 * Usage: npm run blink-e2e [baseUrl] [holderWallet]
 */
import { VersionedTransaction } from "@solana/web3.js";

const base = process.argv[2] ?? "http://localhost:3000";
const holder = process.argv[3] ?? "2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht";
const EMPTY = "E2XU25fZ7xmvGgrA7kPniY2YFRSXBa29M1djxGmoiYoi"; // never-funded throwaway from wallet-e2e
const RPC = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
const results: { check: string; pass: boolean; detail?: string }[] = [];
const check = (name: string, pass: boolean, detail?: string) => results.push({ check: name, pass, detail });

async function simulate(b64: string) {
  const r = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "simulateTransaction", params: [b64, { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "processed" }] }),
  });
  return (await r.json()) as { result?: { value: { err: unknown; logs: string[] | null; unitsConsumed?: number } }; error?: { message: string } };
}

async function main() {
  // Pick the holder's largest non-base token from the app's own report.
  const report = await (await fetch(`${base}/api/wallet/${holder}`)).json();
  const token = report.tokens.find((t: { level: string; deep: boolean }) => t.level !== "base" && t.deep);
  const mint: string = token.address;
  console.log(`holder ${holder.slice(0, 6)}… token ${token.symbol} (${mint})`);

  // actions.json + CORS
  const aj = await fetch(`${base}/actions.json`);
  const ajBody = await aj.json();
  check("actions.json maps /api/actions/**", aj.ok && ajBody.rules?.[0]?.apiPath === "/api/actions/**");
  const opt = await fetch(`${base}/api/actions/sell?mint=${mint}`, { method: "OPTIONS" });
  check("OPTIONS returns CORS headers", opt.headers.get("access-control-allow-origin") === "*" && !!opt.headers.get("access-control-allow-methods")?.includes("POST"));

  // GET metadata
  const g = await fetch(`${base}/api/actions/sell?mint=${mint}`);
  const meta = await g.json();
  check("GET 200 with action headers", g.ok && g.headers.get("x-action-version") === "2.4" && g.headers.get("x-blockchain-ids") === "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp");
  check("GET has icon, title, description, label", ["icon", "title", "description", "label"].every((k) => typeof meta[k] === "string" && meta[k].length > 0), meta.title);
  const actions: { label: string; href: string; parameters?: { name: string }[] }[] = meta.links?.actions ?? [];
  const trancheAction = actions.find((a) => a.label === "Sell today's tranche");
  check("GET has the percentage actions incl. a parameter", actions.filter((a) => /pct=/.test(a.href)).length === 4 && actions.at(-1)?.parameters?.[0]?.name === "pct");
  check("GET offers today's tranche when the token has 24h volume", (token.volume24hUsd ?? 0) > 0 ? !!trancheAction && /tranche=10$/.test(trancheAction.href) : !trancheAction, trancheAction?.href);
  check("description has liquidity numbers and attribution", /Pool depth \$/.test(meta.description) && meta.description.includes("Data by CoinGecko API"), meta.description);
  const icon = await fetch(meta.icon);
  check("icon is a PNG", icon.ok && (icon.headers.get("content-type") ?? "").startsWith("image/png"));

  // POST for the real holder → simulate
  const p = await fetch(`${base}/api/actions/sell?mint=${mint}&pct=10`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: holder }) });
  const post = await p.json();
  check("POST 200 returns a transaction and message", p.ok && post.type === "transaction" && typeof post.transaction === "string", post.message ?? JSON.stringify(post));
  if (post.transaction) {
    const tx = VersionedTransaction.deserialize(Buffer.from(post.transaction, "base64"));
    const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
    check("only the holder must sign, and pays the fee", signers.length === 1 && signers[0] === holder, signers.join(","));
    check("transaction is unsigned", tx.signatures.every((s) => s.every((b) => b === 0)));
    const sim = await simulate(post.transaction);
    const err = sim.error?.message ?? sim.result?.value.err;
    const tail = (sim.result?.value.logs ?? []).slice(-3).join(" | ");
    check("mainnet simulation succeeds (no signature, nothing sent)", !err, err ? `${JSON.stringify(err)} ${tail}` : `units ${sim.result?.value.unitsConsumed}`);
  }

  // One day of a gradual plan: 10% of 24h volume, sized on the server from CoinGecko volume and the on-chain balance.
  if (trancheAction) {
    const t = await fetch(trancheAction.href, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: holder }) });
    const tb = await t.json();
    check("tranche POST returns a transaction sized from 24h volume", t.ok && typeof tb.transaction === "string" && /today's tranche: 10% of 24h volume, [\d.]+% of your balance/.test(tb.message ?? ""), tb.message ?? JSON.stringify(tb));
    if (tb.transaction) {
      const sim = await simulate(tb.transaction);
      const err = sim.error?.message ?? sim.result?.value.err;
      check("tranche transaction simulates on mainnet", !err, err ? JSON.stringify(err) : `units ${sim.result?.value.unitsConsumed}`);
    }
    const t2 = await fetch(`${base}/api/actions/sell?mint=${mint}&tranche=90`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: holder }) });
    check("tranche share out of range rejected", t2.status === 400);
  }

  // POST error cases
  const e1 = await fetch(`${base}/api/actions/sell?mint=${mint}&pct=10`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: EMPTY }) });
  const e1b = await e1.json();
  check("wallet without the token gets a clear 400", e1.status === 400 && /holds no/.test(e1b.message), e1b.message);
  const e2 = await fetch(`${base}/api/actions/sell?mint=${mint}&pct=500`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: holder }) });
  check("pct out of range rejected", e2.status === 400);
  const e3 = await fetch(`${base}/api/actions/sell?mint=${mint}&pct=10`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: "nope" }) });
  check("invalid account rejected", e3.status === 400);
  const e4 = await fetch(`${base}/api/actions/sell?mint=bad`);
  check("invalid mint on GET rejected", e4.status === 400);

  // The in-app sell path (/api/order) for the same holder, simulated too.
  const amount = (BigInt(token.amountRaw) / BigInt(20)).toString();
  const o = await (await fetch(`${base}/api/order`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mint, amount, taker: holder }) })).json();
  if (o.transaction) {
    const sim = await simulate(o.transaction);
    const err = sim.error?.message ?? sim.result?.value.err;
    check(`in-app order (${o.router}) simulates on mainnet`, !err, err ? JSON.stringify(err) : `min out $${(Number(o.minOutAmount) / 1e6).toFixed(2)}`);
  } else check("in-app order built", false, JSON.stringify(o));

  for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.check}${r.detail ? `  — ${r.detail}` : ""}`);
  const failed = results.filter((r) => !r.pass).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed.`);
  if (failed) process.exit(1);
}
main();
