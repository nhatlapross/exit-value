import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { applyLiveQuote, cpmmExit, evaluateToken, medianAbs, quoteError, walletTotals } from "./exit";
import { buildPlan, gradualBounds } from "./plan";
import { computeRisk } from "./risk";
import type { PoolInput, TokenInput } from "./types";

const tok = (over: Partial<TokenInput> = {}): TokenInput => ({
  address: "Tok1111111111111111111111111111111111111111",
  symbol: "TOK",
  name: "Token",
  balance: "1000",
  priceUsd: "1",
  valueUsd: "1000",
  totalReserveUsd: "2000",
  ...over,
});

const pool = (over: Partial<PoolInput> = {}): PoolInput => ({
  address: "Pool111111111111111111111111111111111111111",
  dex: "raydium",
  name: "TOK / SOL",
  reserveUsd: "2000",
  volume24hUsd: "1000",
  transactions24h: 10,
  createdAt: "2026-01-01T00:00:00Z",
  ...over,
});

describe("required cases from the plan", () => {
  it("V=1000, D=1000", () => {
    const r = cpmmExit(1000, 1000);
    expect(r.grossOut).toBeCloseTo(500, 6);
    expect(r.exitValue).toBeCloseTo(498.5, 6);
    expect(r.priceImpact).toBeCloseTo(0.5, 6);
  });

  it("V=100, D=10000", () => {
    const r = cpmmExit(100, 10000);
    expect(r.grossOut).toBeCloseTo(99.0099, 4);
    expect(r.exitValue).toBeCloseTo(98.7129, 4);
  });

  it("V=1000, D=1000, tranche=100", () => {
    const b = gradualBounds(1000, 1000, 100);
    expect(b.upperBound).toBeCloseTo(906.36, 2);
    expect(b.lowerBound).toBeCloseTo(498.5, 6);
  });
});

describe("cpmmExit", () => {
  it("haircut = 1 - exit/V", () => {
    const r = cpmmExit(1000, 1000);
    expect(r.haircut).toBeCloseTo(1 - 498.5 / 1000, 9);
  });
  it("zero value gives zero", () => {
    expect(cpmmExit(0, 1000).exitValue).toBe(0);
  });
  it("zero depth gives zero exit and full impact", () => {
    const r = cpmmExit(100, 0);
    expect(r.exitValue).toBe(0);
    expect(r.priceImpact).toBe(1);
  });
});

describe("evaluateToken edge cases", () => {
  it("no price: excluded from paper, exit 0, No price flag", () => {
    const t = evaluateToken(tok({ priceUsd: null, valueUsd: null }));
    expect(t.paperValue).toBe(0);
    expect(t.exitValue).toBe(0);
    expect(t.level).toBe("none");
    expect(t.flags.map((f) => f.code)).toContain("no_market");
  });

  it("no liquidity (null reserve): exit 0 and No liquidity flag", () => {
    const t = evaluateToken(tok({ totalReserveUsd: null }));
    expect(t.paperValue).toBe(1000);
    expect(t.exitValue).toBe(0);
    expect(t.flags.map((f) => f.code)).toContain("no_liquidity");
  });

  it("no liquidity (zero reserve)", () => {
    const t = evaluateToken(tok({ totalReserveUsd: "0" }));
    expect(t.exitValue).toBe(0);
    expect(t.flags.map((f) => f.code)).toContain("no_liquidity");
  });

  it("base assets: exit = paper, no model", () => {
    for (const mint of ["So11111111111111111111111111111111111111112", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]) {
      const t = evaluateToken(tok({ address: mint, valueUsd: "5000", totalReserveUsd: "10" }));
      expect(t.level).toBe("base");
      expect(t.exitValue).toBe(5000);
      expect(t.haircut).toBe(0);
    }
  });

  it("level 1 uses total_reserve_in_usd with D = R/2", () => {
    const t = evaluateToken(tok());
    expect(t.level).toBe("estimated");
    expect(t.depthUsd).toBe(1000);
    expect(t.exitValue).toBeCloseTo(498.5, 6);
  });

  it("level 2 uses the sum of pool reserves", () => {
    const t = evaluateToken(tok({ pools: [pool({ reserveUsd: "1000" }), pool({ reserveUsd: "1000", address: "P2" })] }));
    expect(t.level).toBe("pool");
    expect(t.reserveUsd).toBe(2000);
    expect(t.exitValue).toBeCloseTo(498.5, 6);
    expect(t.volume24hUsd).toBe(2000);
  });

  it("level 2 falls back to level 1 when pools have no reserves", () => {
    const t = evaluateToken(tok({ pools: [pool({ reserveUsd: null })] }));
    expect(t.level).toBe("estimated");
  });

  it("concentrated main pool is Low confidence", () => {
    const t = evaluateToken(tok({ pools: [pool({ dex: "orca", reserveUsd: "5000" }), pool({ dex: "raydium", reserveUsd: "100", address: "P2" })] }));
    expect(t.lowConfidence).toBe(true);
    expect(t.flags.map((f) => f.code)).toContain("low_confidence");
  });

  it("falls back from null balance is caller's job, but accepts a string balance", () => {
    expect(evaluateToken(tok({ balance: "0.000001" })).balance).toBe("0.000001");
  });
});

describe("live quotes and error", () => {
  it("applyLiveQuote replaces exit value and keeps the estimate", () => {
    const t = applyLiveQuote(evaluateToken(tok()), 600);
    expect(t.level).toBe("live");
    expect(t.exitValue).toBe(600);
    expect(t.estimatedExitValue).toBeCloseTo(498.5, 6);
    expect(t.haircut).toBeCloseTo(0.4, 9);
  });
  it("does not touch base assets", () => {
    const b = evaluateToken(tok({ address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" }));
    expect(applyLiveQuote(b, 1).exitValue).toBe(1000);
  });
  it("quoteError = (estimate - quote) / quote", () => {
    expect(quoteError(90, 100)).toBeCloseTo(-0.1, 9);
    expect(quoteError(110, 100)).toBeCloseTo(0.1, 9);
    expect(quoteError(1, 0)).toBeNull();
  });
  it("median of absolute errors", () => {
    expect(medianAbs([-0.3, 0.1, 0.2])).toBeCloseTo(0.2, 9);
    expect(medianAbs([-0.4, 0.1, 0.2, -0.3])).toBeCloseTo(0.25, 9);
    expect(medianAbs([])).toBeNull();
  });
});

describe("walletTotals", () => {
  it("wallet total equals the sum of tokens", () => {
    const tokens = [
      evaluateToken(tok()),
      evaluateToken(tok({ address: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", valueUsd: "250" })),
      evaluateToken(tok({ priceUsd: null, valueUsd: null })),
      applyLiveQuote(evaluateToken(tok({ address: "B" })), 700),
    ];
    const w = walletTotals(tokens);
    expect(w.paperValue).toBeCloseTo(tokens.reduce((s, t) => s + t.paperValue, 0), 9);
    expect(w.exitValue).toBeCloseTo(tokens.reduce((s, t) => s + t.exitValue, 0), 9);
    expect(w.unpricedCount).toBe(1);
    const shares = Object.values(w.shareByLevel).reduce((a, b) => a + b, 0);
    expect(shares).toBeCloseTo(1, 9);
    expect(w.shareByLevel.live).toBeCloseTo(700 / w.exitValue, 9);
  });
  it("empty wallet", () => {
    const w = walletTotals([]);
    expect(w.paperValue).toBe(0);
    expect(w.haircut).toBe(0);
  });
});

describe("buildPlan", () => {
  it("gradual range brackets sell-now", () => {
    const p = buildPlan({ paperValue: 1000, depthUsd: 1000, volume24hUsd: 1000, participation: 0.1 });
    expect(p.sellNow.exitValue).toBeCloseTo(498.5, 6);
    expect(p.gradual!.trancheUsd).toBe(100);
    expect(p.gradual!.daysToExit).toBe(10);
    expect(p.gradual!.tranches).toBe(10);
    expect(p.gradual!.lowerBound).toBeCloseTo(498.5, 6);
    expect(p.gradual!.upperBound).toBeCloseTo(906.36, 2);
    expect(p.gradual!.firstTrancheFraction).toBeCloseTo(0.1, 9);
  });
  it("clamps participation to 5-20%", () => {
    expect(buildPlan({ paperValue: 1000, depthUsd: 1000, volume24hUsd: 1000, participation: 0.9 }).gradual!.participation).toBe(0.2);
    expect(buildPlan({ paperValue: 1000, depthUsd: 1000, volume24hUsd: 1000, participation: 0.01 }).gradual!.participation).toBe(0.05);
  });
  it("tranche bigger than position collapses to sell-now", () => {
    const p = buildPlan({ paperValue: 10, depthUsd: 1000, volume24hUsd: 1_000_000 });
    expect(p.gradual!.tranches).toBe(1);
    expect(p.gradual!.upperBound).toBeCloseTo(p.sellNow.exitValue, 9);
  });
  it("no volume: no gradual plan", () => {
    expect(buildPlan({ paperValue: 10, depthUsd: 1000, volume24hUsd: 0 }).gradual).toBeNull();
  });
});

describe("computeRisk", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  it("days to exit, new pool, single pool, freezable", () => {
    const r = computeRisk({
      paperValue: 1000,
      pools: [pool({ volume24hUsd: "500", createdAt: "2026-12-01T12:00:00Z" })],
      poolEvents: [],
      freezeAuthority: "Frz1111111111111111111111111111111111111111",
      now,
    });
    expect(r.daysToExit).toBeCloseTo(20, 9);
    expect(r.mainPoolAgeDays).toBeCloseTo(1, 9);
    const codes = r.flags.map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining(["slow_exit", "new_pool", "single_pool", "freezable"]));
    for (const f of r.flags) expect(f.evidence.length).toBeGreaterThan(0);
  });
  it("counts only removals within 7 days and links the tx", () => {
    const r = computeRisk({
      paperValue: 10,
      pools: [pool({ dex: "pumpswap" })],
      poolEvents: [
        {
          poolAddress: "P",
          dex: "pumpswap",
          coverage: "covered",
          events: [
            { poolAddress: "P", kind: "remove", volumeUsd: "300", blockTimestamp: "2026-11-30T00:00:00Z", txHash: "abc123456789" },
            { poolAddress: "P", kind: "remove", volumeUsd: "999", blockTimestamp: "2026-11-01T00:00:00Z", txHash: "old" },
          ],
        },
        { poolAddress: "Q", dex: "orca", coverage: "not_covered", events: [] },
      ],
      freezeAuthority: null,
      now,
    });
    expect(r.removals7dCount).toBe(1);
    expect(r.removals7dUsd).toBe(300);
    expect(r.coverage).toEqual({ covered: 1, notCovered: 1 });
    const f = r.flags.find((x) => x.code === "liquidity_removed")!;
    expect(f.evidence[0].href).toBe("https://solscan.io/tx/abc123456789");
  });
  it("no volume is flagged as a danger", () => {
    const r = computeRisk({ paperValue: 10, pools: [pool({ volume24hUsd: "0" })], poolEvents: [], freezeAuthority: null, now });
    expect(r.daysToExit).toBeNull();
    expect(r.flags.find((f) => f.code === "slow_exit")!.severity).toBe("danger");
  });
});

describe("real fixture (balances-w1, fetched 2026-12-02)", () => {
  const fx = JSON.parse(readFileSync(path.join(__dirname, "../../fixtures/balances-w1.json"), "utf8"));
  const rows = fx.body.data.attributes.balances as Array<Record<string, string | null>>;
  const tokens = rows.map((r) =>
    evaluateToken({
      address: r.address!,
      symbol: r.symbol!,
      name: r.name!,
      balance: r.balance ?? "0",
      priceUsd: r.price_usd,
      valueUsd: r.value_usd,
      totalReserveUsd: r.total_reserve_in_usd,
    }),
  );

  it("paper total equals the sum of priced value_usd", () => {
    const expected = rows.reduce((s, r) => s + (r.price_usd && r.value_usd ? Number(r.value_usd) : 0), 0);
    expect(walletTotals(tokens).paperValue).toBeCloseTo(expected, 6);
  });

  it("exit value never exceeds paper value and unpriced tokens are flagged", () => {
    for (const t of tokens) expect(t.exitValue).toBeLessThanOrEqual(t.paperValue + 1e-9);
    expect(walletTotals(tokens).unpricedCount).toBe(rows.filter((r) => !r.price_usd || !r.value_usd).length);
  });

  it("SMAN estimate matches the hand calculation in docs/data-check.md", () => {
    const sman = tokens.find((t) => t.symbol === "SMAN")!;
    const V = sman.paperValue;
    const D = sman.reserveUsd! / 2;
    expect(sman.exitValue).toBeCloseTo(((D * V) / (D + V)) * 0.997, 6);
  });
});
