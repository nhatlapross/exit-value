import "server-only";
import { cached, limiter } from "./cache";

const limit = limiter(4);
type Authorities = { freezeAuthority: string | null; mintAuthority: string | null };
type RpcResult = { result?: { value: ({ data?: { parsed?: { info?: { freezeAuthority?: string | null; mintAuthority?: string | null } } } } | null)[] } };

/** Mint account info never changes quickly; cache each mint for 10 minutes. */
const known = new Map<string, { value: Authorities; expires: number }>();

/** Total raw balance of `mint` held by `owner` across its token accounts (SPL and Token-2022). */
export async function getTokenBalanceRaw(owner: string, mint: string): Promise<{ amountRaw: bigint; decimals: number } | null> {
  const url = process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
  const r = await limit(() =>
    fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTokenAccountsByOwner", params: [owner, { mint }, { encoding: "jsonParsed" }] }),
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    }),
  );
  if (!r.ok) throw new Error(`RPC ${r.status}`);
  const j = (await r.json()) as {
    error?: { message: string };
    result?: { value: { account: { data: { parsed: { info: { tokenAmount: { amount: string; decimals: number } } } } } }[] };
  };
  if (j.error) throw new Error(j.error.message);
  const accounts = j.result?.value ?? [];
  if (accounts.length === 0) return null;
  let total = BigInt(0);
  let decimals = 0;
  for (const a of accounts) {
    const t = a.account.data.parsed.info.tokenAmount;
    total += BigInt(t.amount);
    decimals = t.decimals;
  }
  return { amountRaw: total, decimals };
}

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
