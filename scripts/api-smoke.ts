/**
 * Smoke test against a running server (npm run dev or npm start).
 * Usage: npm run script scripts/api-smoke.ts [baseUrl]
 */
const base = process.argv[2] ?? "http://localhost:3000";
const wallets = (process.env.NEXT_PUBLIC_SAMPLE_WALLETS ?? "").split(",").filter(Boolean);

async function main() {
  const bad = await fetch(`${base}/api/wallet/not-a-wallet`);
  console.log("invalid address ->", bad.status, JSON.stringify(await bad.json()));

  for (const w of wallets) {
    for (const pass of ["cold", "warm"]) {
      const t = Date.now();
      const r = await fetch(`${base}/api/wallet/${w}`);
      const j = await r.json();
      const ms = Date.now() - t;
      if (!r.ok) {
        console.log(w.slice(0, 6), pass, r.status, ms + "ms", JSON.stringify(j));
        continue;
      }
      const sum = j.tokens.reduce((s: number, x: { exitValue: number }) => s + x.exitValue, 0);
      console.log(
        w.slice(0, 6),
        pass,
        r.status,
        `${ms}ms`,
        `paper=$${j.totals.paperValue.toFixed(2)} exit=$${j.totals.exitValue.toFixed(2)} sumTokens=$${sum.toFixed(2)}`,
        `tokens=${j.tokens.length} unpriced=${j.unpriced.length} deep=${j.assumptions.deepTokens} pnl=${j.pnl ? j.pnl.tokensCovered : "none"}`,
        `warnings=${j.warnings.length}`,
      );
      if (pass === "cold") {
        for (const t2 of j.tokens.slice(0, 5))
          console.log(
            "   ",
            t2.symbol.padEnd(10),
            t2.level.padEnd(9),
            `paper=${t2.paperValue.toFixed(2)}`,
            `exit=${t2.exitValue.toFixed(2)}`,
            `haircut=${(t2.haircut * 100).toFixed(1)}%`,
            t2.flags.map((f: { label: string }) => f.label).join(","),
            t2.pnl ? `pnl=${t2.pnl.paperPnl.toFixed(0)}/${t2.pnl.exitPnl.toFixed(0)}` : "",
          );
        const c = j.quoteCandidates[0];
        if (c) {
          const q = await fetch(`${base}/api/quote?mint=${c.address}&amount=${c.amountRaw}&estimate=${c.estimate}`).then((x) => x.json());
          console.log("    quote", c.symbol, q.status, q.quoteUsd, "est", c.estimate.toFixed(2), "err", q.error);
        }
      }
    }
  }
}
main();

export {};
