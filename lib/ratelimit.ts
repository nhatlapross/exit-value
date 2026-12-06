/**
 * Per-client fixed-window rate limit, in process memory (no database by design).
 * It protects the CoinGecko and Jupiter quotas from one client looping over the API.
 * On serverless hosts each instance counts separately, so this is a brake, not a hard cap.
 */
type Window = { count: number; resetAt: number };

export function createRateLimiter(maxKeys = 5000) {
  const windows = new Map<string, Window>();
  return {
    /** Records one hit. Returns 0 when allowed, else the seconds until the window resets. */
    hit(key: string, max: number, windowMs: number, now: number = Date.now()): number {
      if (windows.size >= maxKeys) {
        for (const [k, w] of windows) if (w.resetAt <= now) windows.delete(k);
        if (windows.size >= maxKeys) windows.delete(windows.keys().next().value as string);
      }
      const w = windows.get(key);
      if (!w || w.resetAt <= now) {
        windows.set(key, { count: 1, resetAt: now + windowMs });
        return 0;
      }
      if (w.count < max) {
        w.count++;
        return 0;
      }
      return Math.max(1, Math.ceil((w.resetAt - now) / 1000));
    },
    size: () => windows.size,
  };
}

/** Best available client identifier behind a proxy (Vercel sets x-forwarded-for). */
export function clientKey(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return fwd || req.headers.get("x-real-ip")?.trim() || "unknown";
}

const shared = createRateLimiter();

/** Requests per minute allowed per client, by route. */
export const LIMITS = { wallet: 30, quote: 120, order: 20, blink: 30 } as const;

/** Returns 0 when the request may proceed, else the seconds to wait. */
export function tooMany(req: Request, bucket: keyof typeof LIMITS): number {
  return shared.hit(`${bucket}:${clientKey(req)}`, LIMITS[bucket], 60_000);
}

export function tooManyResponse(seconds: number, headers: Record<string, string> = {}): Response {
  return Response.json({ error: `Too many requests. Try again in ${seconds} s.`, message: `Too many requests. Try again in ${seconds} s.` }, { status: 429, headers: { ...headers, "retry-after": String(seconds) } });
}
