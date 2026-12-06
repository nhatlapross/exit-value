import { describe, expect, it } from "vitest";
import { iconMint, tokenImage } from "./token-image";

describe("tokenImage", () => {
  it("keeps icons on CoinGecko's image hosts, with their version stamp", () => {
    const cg = "https://coin-images.coingecko.com/coins/images/69679/large/cash.jpg?1759283906";
    expect(tokenImage(cg)).toBe(cg);
    expect(tokenImage("https://assets.geckoterminal.com/7vk5ton2gt6j0v79qqzsd1jrhoq4")).toBe("https://assets.geckoterminal.com/7vk5ton2gt6j0v79qqzsd1jrhoq4");
    // Older listings (Wrapped Chainlink on Solana) still point at CoinGecko's previous image host.
    const old = "https://assets.coingecko.com/coins/images/24705/small/qvSHhRyC_400x400.jpg?1648646324";
    expect(tokenImage(old)).toBe(old);
    expect(tokenImage("https://assets.coingecko.com/other/a.png")).toBeNull();
  });

  it("drops missing icons and anything off those hosts", () => {
    expect(tokenImage(null)).toBeNull();
    expect(tokenImage("")).toBeNull();
    expect(tokenImage("not a url")).toBeNull();
    expect(tokenImage("https://assets.geckoterminal.com/missing.png")).toBeNull();
    expect(tokenImage("http://coin-images.coingecko.com/coins/images/1/large/a.png")).toBeNull();
    expect(tokenImage("https://coin-images.coingecko.com:8443/coins/images/1/large/a.png")).toBeNull();
    expect(tokenImage("https://coin-images.coingecko.com/other/a.png")).toBeNull();
    expect(tokenImage("https://coin-images.coingecko.com.evil.example/coins/images/1/a.png")).toBeNull();
    expect(tokenImage("https://user:pw@assets.geckoterminal.com/a")).toBeNull();
    expect(tokenImage("https://arweave.net/abc")).toBeNull();
  });
});

describe("iconMint", () => {
  it("looks native SOL up under the wrapped SOL mint, which the token endpoints know", () => {
    expect(iconMint("11111111111111111111111111111111")).toBe("So11111111111111111111111111111111111111112");
    expect(iconMint("So11111111111111111111111111111111111111112")).toBe("So11111111111111111111111111111111111111112");
    expect(iconMint("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).toBe("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
  });
});
