import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  bestOrder,
  liveErrors,
  needsParts,
  nextPart,
  nothingSells,
  PART_BELOW,
  PART_FRACTIONS,
  PART_TOKENS,
  partAmount,
  partCandidates,
  QUIET_QUOTE_TOKENS,
  QUOTE_TOKENS,
  quoteTokens,
  WEIGHTY_QUOTE_TOKENS,
  type PartQuote,
} from "./partial";

const ok = (fraction: number, quoteUsd: number): PartQuote => ({ fraction, status: "ok", quoteUsd });

describe("needsParts", () => {
  it("asks for parts when the full balance has no route or pays far below paper value", () => {
    expect(needsParts(1000, "no_route", null)).toBe(true);
    expect(needsParts(1000, "ok", PART_BELOW * 1000 - 1)).toBe(true);
    expect(needsParts(1000, "ok", PART_BELOW * 1000)).toBe(false);
    expect(needsParts(1000, "ok", 990)).toBe(false);
  });

  it("does not ask after a failed request or for a position with no value", () => {
    expect(needsParts(1000, "error", null)).toBe(false);
    expect(needsParts(0, "no_route", null)).toBe(false);
  });
});

describe("partAmount", () => {
  it("takes a share of a raw amount without losing precision on large balances", () => {
    expect(partAmount("1000000", 0.5)).toBe("500000");
    expect(partAmount("123456789012345678901234567890", 0.25)).toBe("30864197253086419725308641972");
    expect(partAmount("999", 0.03)).toBe("29");
    expect(partAmount("10", 0.03)).toBe("0");
  });
});

describe("bestOrder", () => {
  it("keeps the full-balance quote when no part pays more", () => {
    expect(bestOrder(6760, [ok(0.5, 4501), ok(0.25, 2698), ok(0.1, 1226), ok(0.03, 393)])).toEqual({ usd: 6760, fraction: 1 });
    expect(bestOrder(500, [])).toEqual({ usd: 500, fraction: 1 });
    expect(bestOrder(500, null)).toEqual({ usd: 500, fraction: 1 });
  });

  it("takes a part that pays more than everything at once", () => {
    // Figures from the third study: the full balance quoted $917, 3% of it $37,928.
    expect(bestOrder(917, [ok(0.5, 917), ok(0.25, 353), ok(0.1, 353), ok(0.03, 37928)])).toEqual({ usd: 37928, fraction: 0.03 });
  });

  it("prefers the smallest order among those that pay about the same", () => {
    // Selling a quarter empties the pool just as selling everything does.
    expect(bestOrder(89818, [ok(0.5, 89876), ok(0.25, 89879), ok(0.1, 45261), ok(0.03, 13652)])).toEqual({ usd: 89879, fraction: 0.25 });
  });

  it("uses a part when the full balance has no route, and ignores failed parts", () => {
    const parts: PartQuote[] = [{ fraction: 0.5, status: "no_route", quoteUsd: null }, ok(0.25, 2996), { fraction: 0.1, status: "error", quoteUsd: null }];
    expect(bestOrder(null, parts)).toEqual({ usd: 2996, fraction: 0.25 });
  });

  it("returns nothing when nothing sold", () => {
    expect(bestOrder(null, [])).toBeNull();
    expect(bestOrder(0, [{ fraction: 0.5, status: "no_route", quoteUsd: null }])).toBeNull();
  });
});

describe("nothingSells", () => {
  const none = PART_FRACTIONS.map((fraction) => ({ fraction, status: "no_route" as const, quoteUsd: null }));
  it("is true when the full balance and the smallest part had no route, and no part sold", () => {
    expect(nothingSells("no_route", none)).toBe(true);
    expect(nothingSells("no_route", [{ fraction: 0.03, status: "no_route", quoteUsd: null }])).toBe(true);
    expect(nothingSells("ok", none)).toBe(false);
    expect(nothingSells("error", none)).toBe(false);
    // The smallest part not quoted yet, or it failed for another reason, or a part sold.
    expect(nothingSells("no_route", none.slice(0, 2))).toBe(false);
    expect(nothingSells("no_route", [...none.slice(0, 3), { fraction: 0.03, status: "error", quoteUsd: null }])).toBe(false);
    expect(nothingSells("no_route", [...none.slice(0, 3), { fraction: 0.03, status: "ok", quoteUsd: 5 }])).toBe(false);
    expect(nothingSells("no_route", [{ fraction: 0.5, status: "ok", quoteUsd: 5 }, { fraction: 0.03, status: "no_route", quoteUsd: null }])).toBe(false);
    expect(nothingSells("no_route", [])).toBe(false);
    expect(nothingSells("no_route", null)).toBe(false);
  });

  it("agrees with the full ladder on every position of the samples that have one", () => {
    // The rule rests on this: no position without a route for 3% of the balance had one for a larger part.
    let stuck = 0;
    let none = 0;
    for (const file of ["accuracy-val3.json", "accuracy-val4.json", "accuracy-val5.json"]) {
      const { observations } = JSON.parse(readFileSync(join(__dirname, "../../data", file), "utf8")) as { observations: { status: PartQuote["status"]; ladder?: PartQuote[] }[] };
      for (const o of observations) {
        if (o.status !== "no_route") continue;
        stuck += 1;
        const ladder = o.ladder ?? [];
        const smallest = ladder.filter((p) => p.fraction === 0.03);
        const all = ladder.length >= PART_FRACTIONS.length && ladder.every((p) => p.status === "no_route");
        expect(nothingSells(o.status, smallest)).toBe(all);
        if (all) none += 1;
      }
    }
    expect([stuck, none]).toEqual([81, 56]);
  });
});

describe("nextPart", () => {
  const step = (fraction: number, status: PartQuote["status"], quoteUsd: number | null = null): PartQuote => ({ fraction, status, quoteUsd });
  const run = (status: PartQuote["status"], answer: (fraction: number) => PartQuote) => {
    const steps: PartQuote[] = [];
    for (let f = nextPart(status, steps); f !== null; f = nextPart(status, steps)) steps.push(answer(f));
    return steps.map((s) => s.fraction);
  };

  it("quotes all four parts, largest first, after a poor quote", () => {
    expect(run("ok", (f) => step(f, "ok", 10))).toEqual([0.5, 0.25, 0.1, 0.03]);
    expect(run("ok", (f) => step(f, "no_route"))).toEqual([0.5, 0.25, 0.1, 0.03]);
  });

  it("starts with the smallest part after no route, and stops there when it has no route either", () => {
    expect(run("no_route", (f) => step(f, "no_route"))).toEqual([0.03]);
    expect(run("no_route", (f) => step(f, "ok", 10))).toEqual([0.03, 0.5, 0.25, 0.1]);
  });

  it("goes on after a failed request, without asking for the same part twice", () => {
    expect(run("no_route", (f) => step(f, "error"))).toEqual([0.03, 0.5, 0.25, 0.1]);
  });
});

describe("liveErrors", () => {
  const quotes: Record<string, { status: "ok" | "no_route" | "error"; quoteUsd: number | null }> = {
    a: { status: "ok", quoteUsd: 100 },
    b: { status: "ok", quoteUsd: 200 },
    stuck: { status: "no_route", quoteUsd: null },
    failed: { status: "error", quoteUsd: null },
    nothing: { status: "ok", quoteUsd: 0 },
    unvalued: { status: "ok", quoteUsd: 50 },
  };
  const at = (address: string) => quotes[address];

  it("scores the estimate on screen against the quote, signed", () => {
    const e = liveErrors(
      [
        { address: "a", estimate: 103 },
        { address: "b", estimate: 150 },
      ],
      at,
    );
    expect(e.a).toBeCloseTo(0.03, 12);
    expect(e.b).toBeCloseTo(-0.25, 12);
  });

  it("follows a refreshed estimate while the quote is kept", () => {
    expect(liveErrors([{ address: "a", estimate: 96 }], at).a).toBeCloseTo(-0.04, 12);
    expect(liveErrors([{ address: "a", estimate: 102.8 }], at).a).toBeCloseTo(0.028, 12);
  });

  it("leaves out what cannot be scored", () => {
    const e = liveErrors(
      [
        { address: "unvalued", estimate: 0 },
        { address: "stuck", estimate: 80 },
        { address: "failed", estimate: 80 },
        { address: "nothing", estimate: 80 },
        { address: "notQuotedYet", estimate: 80 },
      ],
      at,
    );
    expect(e).toEqual({});
  });
});

describe("quoteTokens", () => {
  const tok = (address: string, paperValue: number, estimatedExitValue: number, extra: { level?: string; quiet?: boolean } = {}) => ({
    address,
    paperValue,
    estimatedExitValue,
    level: extra.level ?? "pool",
    flags: extra.quiet ? [{ code: "no_trades" }] : [],
  });
  const big = Array.from({ length: 12 }, (_, i) => tok(`big${i}`, 1000 - i, 900 - i));

  it("takes the largest positions by paper value, never a base asset", () => {
    const got = quoteTokens([tok("sol", 1e6, 1e6, { level: "base" }), ...big], 1e6 + 10000);
    expect(got.map((t) => t.address)).toEqual(big.slice(0, QUOTE_TOKENS).map((t) => t.address));
  });

  it("adds tokens below them that carry a real share of the exit value, largest estimate first", () => {
    // Ten large positions worth nothing, and the wallet's exit value sits in tokens ranked below them.
    const junk = Array.from({ length: 10 }, (_, i) => tok(`junk${i}`, 1e9 - i, 0));
    const real = [tok("a", 500, 400), tok("b", 900, 300), tok("c", 800, 700), tok("dust", 700, 0.5)];
    const got = quoteTokens([...junk, ...real], 1400.5);
    expect(got.slice(0, 10).map((t) => t.address)).toEqual(junk.map((t) => t.address));
    expect(got.slice(10).map((t) => t.address)).toEqual(["c", "a", "b"]);
  });

  it("limits how many it adds, and leaves small estimates alone", () => {
    const many = Array.from({ length: 9 }, (_, i) => tok(`w${i}`, 10 - i, 100 + i));
    const small = tok("small", 5, 8);
    const got = quoteTokens([...big, ...many, small], 10000);
    const added = got.slice(QUOTE_TOKENS).map((t) => t.address);
    // big10 and big11 (estimates near 890) outrank the w tokens (100 to 108).
    expect(added).toEqual(["big10", "big11", "w8", "w7", "w6"].slice(0, WEIGHTY_QUOTE_TOKENS));
    expect(added).not.toContain("small");
  });

  it("still quotes tokens the model counts as $0 for lack of trades", () => {
    const quiet = Array.from({ length: 7 }, (_, i) => tok(`q${i}`, 50 - i, 0, { quiet: true }));
    const got = quoteTokens([...big, ...quiet], 11000);
    expect(got.filter((t) => t.address.startsWith("q")).map((t) => t.address)).toEqual(quiet.slice(0, QUIET_QUOTE_TOKENS).map((t) => t.address));
  });
});

describe("partCandidates", () => {
  const q = (status: "ok" | "no_route" | "error", quoteUsd: number | null) => ({ status, quoteUsd });
  const quotes: Record<string, ReturnType<typeof q>> = {
    fine: q("ok", 950),
    poorBig: q("ok", 100),
    poorSmall: q("ok", 10),
    stuckSmall: q("no_route", null),
    stuckBig: q("no_route", null),
    failed: q("error", null),
  };
  const items = [
    { id: "fine", paperValue: 1000 },
    { id: "poorBig", paperValue: 5000 },
    { id: "poorSmall", paperValue: 200 },
    { id: "stuckSmall", paperValue: 50 },
    { id: "stuckBig", paperValue: 900 },
    { id: "failed", paperValue: 9000 },
    { id: "notQuoted", paperValue: 9000 },
  ];
  it("takes positions with no route first, then poor quotes, each by paper value", () => {
    expect(partCandidates(items, (x) => quotes[x.id]).map((x) => x.id)).toEqual(["stuckBig", "stuckSmall", "poorBig", "poorSmall"]);
  });

  it("takes every position with no route, and a limited number of poor quotes", () => {
    const many = [
      ...Array.from({ length: 6 }, (_, i) => ({ id: `stuck${i}`, paperValue: 100 + i })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `poor${i}`, paperValue: 1000 + i })),
    ];
    const got = partCandidates(many, (x) => (x.id.startsWith("stuck") ? { status: "no_route", quoteUsd: null } : { status: "ok", quoteUsd: 1 }));
    expect(got.filter((x) => x.id.startsWith("stuck"))).toHaveLength(6);
    expect(got.filter((x) => x.id.startsWith("poor")).map((x) => x.id)).toEqual(["poor5", "poor4", "poor3"].slice(0, PART_TOKENS));
    expect(got[0].id).toBe("stuck5");
  });
});
