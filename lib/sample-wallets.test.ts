import { describe, expect, it } from "vitest";
import { isSolanaAddress } from "./address";
import { DEFAULT_SAMPLE_WALLETS, getSampleWallets } from "./sample-wallets";

describe("sample-wallets", () => {
  it("ships valid unique Solana addresses by default", () => {
    expect(DEFAULT_SAMPLE_WALLETS.length).toBeGreaterThanOrEqual(6);
    const seen = new Set<string>();
    for (const w of DEFAULT_SAMPLE_WALLETS) {
      expect(isSolanaAddress(w.address)).toBe(true);
      expect(seen.has(w.address)).toBe(false);
      seen.add(w.address);
    }
  });

  it("falls back to defaults when env is empty or invalid", () => {
    expect(getSampleWallets("")).toEqual(DEFAULT_SAMPLE_WALLETS);
    expect(getSampleWallets("not-an-address, 123")).toEqual(DEFAULT_SAMPLE_WALLETS);
  });

  it("preserves known metadata and labels custom addresses from env", () => {
    const first = DEFAULT_SAMPLE_WALLETS[0];
    const custom = "5MWcyoBsSNVQCzJocUdaaZd8H5W6KPpsCfMUUtp1cdcA";
    const result = getSampleWallets(`${first.address}, ${custom}, ${first.address}`);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual(first);
    expect(result[1].address).toBe(custom);
    expect(result[1].shortLabel).toBe("Sample 2");
  });
});
