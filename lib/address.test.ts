import { PublicKey } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import { isSolanaAddress } from "./address";

describe("isSolanaAddress", () => {
  it("accepts real wallet and mint addresses", () => {
    for (const a of [
      "GPWitdZ5AUmQdqs89C424GmewkWvC4zWDwKLu7mt22xf",
      "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
      "So11111111111111111111111111111111111111112",
      "11111111111111111111111111111111",
    ]) {
      expect(isSolanaAddress(a)).toBe(true);
      expect(new PublicKey(a).toBase58()).toBe(a);
    }
  });
  it("rejects bad input", () => {
    for (const a of ["", "not-a-wallet", "0x9642b23ed1e01df1092b92641051881a322f5d4e", "GPWitdZ5AUmQdqs89C424GmewkWvC4zWDwKLu7mt22xO", "1".repeat(45), 42]) {
      expect(isSolanaAddress(a)).toBe(false);
    }
  });
});
