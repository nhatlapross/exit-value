/**
 * Token icons come from CoinGecko's token endpoints (`image_url`). Only CoinGecko's own image hosts
 * are let through, so a token's metadata cannot point the page at another server, and the Next.js
 * image optimizer (next.config.ts) resizes them from these hosts and no others: the visitor's
 * browser never contacts CoinGecko, and a 130 KB logo arrives as a few hundred bytes.
 *
 * `next dev` rereads its config only when next.config.ts itself changes: after editing this list,
 * restart it (or touch next.config.ts), or the optimizer keeps answering 400 for the new host.
 */
export const TOKEN_IMAGE_PATTERNS = [
  // Query strings are left open: CoinGecko adds a version stamp (`?1791614028`) to its URLs.
  { protocol: "https", hostname: "coin-images.coingecko.com", port: "", pathname: "/coins/images/**" },
  // CoinGecko's previous image host, still returned for older listings (Wrapped Chainlink on Solana).
  { protocol: "https", hostname: "assets.coingecko.com", port: "", pathname: "/coins/images/**" },
  { protocol: "https", hostname: "assets.geckoterminal.com", port: "", pathname: "/**" },
] as const;

const NATIVE_SOL = "11111111111111111111111111111111";
const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

/**
 * The mint to look a token's icon up under. The balances endpoint lists native SOL under the System
 * Program's address, which the token endpoints do not know; wrapped SOL is the same asset.
 */
export function iconMint(address: string): string {
  return address === NATIVE_SOL ? WRAPPED_SOL : address;
}

/** A token's icon URL when it is on one of CoinGecko's image hosts, else null. */
export function tokenImage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password || /missing/i.test(url.pathname)) return null;
  const allowed = TOKEN_IMAGE_PATTERNS.some((p) => p.hostname === url.hostname && url.pathname.startsWith(p.pathname.replace(/\*+$/, "")));
  return allowed ? url.href : null;
}
