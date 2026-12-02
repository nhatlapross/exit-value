import "server-only";
import { cached, limiter } from "./cache";

const limit = limiter(4);

/** Reads `freezeAuthority` / `mintAuthority` for mints via getMultipleAccounts (jsonParsed). */
export async function getMintAuthorities(mints: string[]): Promise<Map<string, { freezeAuthority: string | null; mintAuthority: string | null }>> {
  const out = new Map<string, { freezeAuthority: string | null; mintAuthority: string | null }>();
  const url = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  const unique = [...new Set(mints)];
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const res = await cached(`mints:${chunk.join(",")}`, 10 * 60_000, () =>
      limit(async () => {
        const r = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [chunk, { encoding: "jsonParsed" }] }),
          cache: "no-store",
          signal: AbortSignal.timeout(8_000),
        });
        if (!r.ok) throw new Error(`RPC ${r.status}`);
        return (await r.json()) as { result?: { value: ({ data?: { parsed?: { info?: { freezeAuthority?: string | null; mintAuthority?: string | null } } } } | null)[] } };
      }),
    ).catch(() => null);
    const values = res?.result?.value ?? [];
    chunk.forEach((m, j) => {
      const info = values[j]?.data?.parsed?.info;
      if (info) out.set(m, { freezeAuthority: info.freezeAuthority ?? null, mintAuthority: info.mintAuthority ?? null });
    });
  }
  return out;
}
