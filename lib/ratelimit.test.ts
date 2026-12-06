import { describe, expect, it } from "vitest";
import { clientKey, createRateLimiter } from "./ratelimit";

describe("rate limiter", () => {
  it("allows up to max hits per window, then reports seconds to wait", () => {
    const rl = createRateLimiter();
    for (let i = 0; i < 3; i++) expect(rl.hit("a", 3, 60_000, 1_000)).toBe(0);
    expect(rl.hit("a", 3, 60_000, 31_000)).toBe(30);
  });
  it("resets after the window and keeps keys separate", () => {
    const rl = createRateLimiter();
    expect(rl.hit("a", 1, 60_000, 0)).toBe(0);
    expect(rl.hit("b", 1, 60_000, 0)).toBe(0);
    expect(rl.hit("a", 1, 60_000, 59_999)).toBe(1);
    expect(rl.hit("a", 1, 60_000, 60_000)).toBe(0);
  });
  it("drops expired entries so memory stays bounded", () => {
    const rl = createRateLimiter(2);
    rl.hit("a", 1, 1_000, 0);
    rl.hit("b", 1, 1_000, 0);
    rl.hit("c", 1, 1_000, 5_000);
    expect(rl.size()).toBe(1);
  });
});

describe("clientKey", () => {
  const req = (h: Record<string, string>) => new Request("http://x/", { headers: h });
  it("uses the first forwarded address", () => {
    expect(clientKey(req({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
  });
  it("falls back to x-real-ip, then to a shared key", () => {
    expect(clientKey(req({ "x-real-ip": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientKey(req({}))).toBe("unknown");
  });
});
