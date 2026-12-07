import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  convertSolOrderToUsdc,
  isSeverePriceImpact,
  quoteToUsdcWithFallback,
  SOL_MINT,
  USDC_MINT,
  type JupOrder,
  type QuoteResult,
} from "./jupiter";

const TOKEN_MINT = "Token11111111111111111111111111111111111111";
const NOW = "2026-12-07T00:00:00.000Z";

function makeOrder(overrides: Partial<JupOrder> = {}): JupOrder {
  return {
    inAmount: "1000000",
    outAmount: "50000000",
    otherAmountThreshold: "49500000",
    slippageBps: 50,
    priceImpact: -2.5,
    feeBps: 10,
    routePlan: [{ swapInfo: { label: "PumpSwap" } }],
    transaction: null,
    requestId: "req-1",
    ...overrides,
  };
}

describe("isSeverePriceImpact", () => {
  it("flags >95% negative price impact or zero output", () => {
    expect(isSeverePriceImpact({ outAmount: "0", priceImpact: 0 })).toBe(true);
    expect(isSeverePriceImpact({ outAmount: "100", priceImpact: -95.1 })).toBe(true);
    expect(isSeverePriceImpact({ outAmount: "100", priceImpact: -100 })).toBe(true);
    expect(isSeverePriceImpact({ outAmount: "100", priceImpact: -95 })).toBe(false);
    expect(isSeverePriceImpact({ outAmount: "100", priceImpact: -10 })).toBe(false);
    // Positive priceImpact means favorable execution vs reference price, not a loss.
    expect(isSeverePriceImpact({ outAmount: "100", priceImpact: 120 })).toBe(false);
  });
});

describe("convertSolOrderToUsdc", () => {
  it("converts SOL lamports (1e9) to USDC micro-units (1e6) using SOL USD price", () => {
    const solOrder = makeOrder({
      outAmount: "2000000000", // 2 SOL
      otherAmountThreshold: "1980000000", // 1.98 SOL
      priceImpact: -4.2,
    });
    const converted = convertSolOrderToUsdc(solOrder, 150);
    expect(converted.outAmount).toBe("300000000"); // $300 in 1e6
    expect(converted.otherAmountThreshold).toBe("297000000"); // $297 in 1e6
    expect(converted.outUsdValue).toBeCloseTo(300, 6);
    expect(converted.viaSolFallback).toBe(true);
  });
});

describe("quoteToUsdcWithFallback", () => {
  it("returns primary USDC quote directly when healthy", async () => {
    const fetchOrder = vi.fn(async (): Promise<QuoteResult> => ({ ok: true, order: makeOrder({ outAmount: "25000000", priceImpact: -3 }), fetchedAt: NOW }));
    const getSolPrice = vi.fn(async () => 150);

    const res = await quoteToUsdcWithFallback(TOKEN_MINT, "1000000", fetchOrder, getSolPrice);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.order.outAmount).toBe("25000000");
      expect(res.order.viaSolFallback).toBeUndefined();
    }
    expect(fetchOrder).toHaveBeenCalledTimes(1);
    expect(fetchOrder).toHaveBeenCalledWith(USDC_MINT);
    expect(getSolPrice).not.toHaveBeenCalled();
  });

  it("falls back to SOL_MINT and converts to USDC when USDC returns no_route", async () => {
    const fetchOrder = vi.fn(async (outputMint: string): Promise<QuoteResult> => {
      if (outputMint === USDC_MINT) return { ok: false, reason: "no_route", message: "Failed to get quotes", fetchedAt: NOW };
      return { ok: true, order: makeOrder({ outAmount: "500000000", otherAmountThreshold: "490000000", priceImpact: -8.5 }), fetchedAt: NOW };
    });

    const res = await quoteToUsdcWithFallback(TOKEN_MINT, "1000000", fetchOrder, async () => 160);
    expect(res.ok).toBe(true);
    if (res.ok) {
      // 0.5 SOL * $160 = $80 => 80_000_000 micro-USDC
      expect(res.order.outAmount).toBe("80000000");
      expect(res.order.otherAmountThreshold).toBe("78400000");
      expect(res.order.viaSolFallback).toBe(true);
    }
    expect(fetchOrder).toHaveBeenCalledTimes(2);
    expect(fetchOrder).toHaveBeenNthCalledWith(1, USDC_MINT);
    expect(fetchOrder).toHaveBeenNthCalledWith(2, SOL_MINT);
  });

  it("falls back to SOL_MINT when USDC quote has >95% price impact", async () => {
    const fetchOrder = vi.fn(async (outputMint: string): Promise<QuoteResult> => {
      if (outputMint === USDC_MINT) return { ok: true, order: makeOrder({ outAmount: "500000", priceImpact: -98.4 }), fetchedAt: NOW };
      return { ok: true, order: makeOrder({ outAmount: "1000000000", otherAmountThreshold: "990000000", priceImpact: -12 }), fetchedAt: NOW };
    });

    const res = await quoteToUsdcWithFallback(TOKEN_MINT, "1000000", fetchOrder, async () => 140);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.order.outAmount).toBe("140000000");
      expect(res.order.viaSolFallback).toBe(true);
    }
  });

  it("does not fall back for SOL_MINT, USDC_MINT, or upstream errors", async () => {
    const noRoute = vi.fn(async (): Promise<QuoteResult> => ({ ok: false, reason: "no_route", message: "No route", fetchedAt: NOW }));
    await quoteToUsdcWithFallback(SOL_MINT, "1000", noRoute, async () => 150);
    await quoteToUsdcWithFallback(USDC_MINT, "1000", noRoute, async () => 150);
    expect(noRoute).toHaveBeenCalledTimes(2);

    const errFetch = vi.fn(async (): Promise<QuoteResult> => ({ ok: false, reason: "error", message: "HTTP 429", fetchedAt: NOW }));
    const errRes = await quoteToUsdcWithFallback(TOKEN_MINT, "1000", errFetch, async () => 150);
    expect(errRes.ok).toBe(false);
    expect(errFetch).toHaveBeenCalledTimes(1);
  });

  it("keeps primary result when SOL price is unavailable or SOL fallback also fails", async () => {
    const noRoute = vi.fn(async (): Promise<QuoteResult> => ({ ok: false, reason: "no_route", message: "No route", fetchedAt: NOW }));
    const r1 = await quoteToUsdcWithFallback(TOKEN_MINT, "1000", noRoute, async () => 0);
    expect(r1.ok).toBe(false);
    expect(noRoute).toHaveBeenCalledTimes(1);

    const r2 = await quoteToUsdcWithFallback(TOKEN_MINT, "1000", noRoute, async () => 150);
    expect(r2.ok).toBe(false);
    expect(noRoute).toHaveBeenCalledTimes(3);
  });
});
