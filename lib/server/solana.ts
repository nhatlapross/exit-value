import "server-only";
import { cached, limiter } from "./cache";

const limit = limiter(4);
type Authorities = { freezeAuthority: string | null; mintAuthority: string | null };
type RpcResult = { result?: { value: ({ data?: { parsed?: { info?: { freezeAuthority?: string | null; mintAuthority?: string | null } } } } | null)[] } };

/** Mint account info never changes quickly; cache each mint for 10 minutes. */
const known = new Map<string, { value: Authorities; expires: number }>();

/** Reads `freezeAuthority` / `mintAuthority` via getMultipleAccounts (jsonParsed), chunks of 100 in parallel. */
export async function getMintAuthorities(mints: string[]): Promise<Map<string, Authorities>> {
  const out = new Map<string, Authorities>();
  const url = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  const now = Date.now();
  const missing: string[] = [];
  for (const m of new Set(mints)) {
    const k = known.get(m);
    if (k && k.expires > now) out.set(m, k.value);
    else missing.push(m);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += 100) chunks.push(missing.slice(i, i + 100));
  await Promise.all(
    chunks.map(async (chunk) => {
      const res = await cached(`mints:${chunk.join(",")}`, 60_000, () =>
        limit(async () => {
          const r = await fetch(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [chunk, { encoding: "jsonParsed" }] }),
            cache: "no-store",
            signal: AbortSignal.timeout(6_000),
          });
          if (!r.ok) throw new Error(`RPC ${r.status}`);
          return (await r.json()) as RpcResult;
        }),
      ).catch(() => null);
      const values = res?.result?.value ?? [];
      chunk.forEach((m, j) => {
        const info = values[j]?.data?.parsed?.info;
        if (!info) return;
        const v = { freezeAuthority: info.freezeAuthority ?? null, mintAuthority: info.mintAuthority ?? null };
        out.set(m, v);
        known.set(m, { value: v, expires: Date.now() + 10 * 60_000 });
      });
    }),
  );
  return out;
}
