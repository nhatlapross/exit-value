import "server-only";
import { VersionedTransaction } from "@solana/web3.js";
import { cpmmExit, parseNum, totalPoolReserve, totalPoolVolume } from "../engine/exit";
import type { PoolInput } from "../engine/types";
import { getTokenInfo, getTokenPools } from "./coingecko";
import { createSellOrder } from "./jupiter";
import { getTokenBalanceRaw } from "./solana";

/** Solana Actions (Blinks) helpers. Spec: @solana/actions-spec v2.4. */
export const ACTION_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Accept-Action-Version, X-Accept-Blockchain-Ids",
  "Access-Control-Expose-Headers": "X-Action-Version, X-Blockchain-Ids",
  "Content-Type": "application/json",
  "X-Action-Version": "2.4",
  "X-Blockchain-Ids": "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
};

export const actionJson = (body: unknown, status = 200) => Response.json(body, { status, headers: ACTION_HEADERS });
export const actionError = (message: string, status = 400) => actionJson({ message }, status);

export interface TokenLiquidity {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  priceUsd: number | null;
  depthUsd: number | null;
  volume24hUsd: number;
  poolCount: number;
  /** Haircut for selling $1k and $10k now under the constant-product model. */
  haircut1k: number | null;
  haircut10k: number | null;
}

export async function tokenLiquidity(mint: string): Promise<TokenLiquidity | null> {
  const [info, pools] = await Promise.all([getTokenInfo(mint), getTokenPools(mint).catch(() => [])]);
  if (!info) return null;
  const inputs: PoolInput[] = pools.map((p) => ({
    address: p.address,
    dex: p.dex,
    name: p.name,
    reserveUsd: p.reserve_in_usd,
    volume24hUsd: p.volume_h24,
    transactions24h: p.transactions_h24,
    createdAt: p.pool_created_at,
  }));
  const R = totalPoolReserve(inputs) ?? parseNum(info.total_reserve_in_usd);
  const D = R && R.gt(0) ? R.div(2).toNumber() : null;
  return {
    mint,
    symbol: info.symbol,
    name: info.name,
    decimals: info.decimals,
    priceUsd: parseNum(info.price_usd)?.toNumber() ?? null,
    depthUsd: D,
    volume24hUsd: totalPoolVolume(inputs),
    poolCount: pools.length,
    haircut1k: D ? cpmmExit(1_000, D).haircut : null,
    haircut10k: D ? cpmmExit(10_000, D).haircut : null,
  };
}

export type SellTx =
  | { ok: true; transaction: string; message: string }
  | { ok: false; message: string; status: number };

/** Builds a self-sendable sell transaction for `pct`% of the account's balance of `mint`. */
export async function buildSellTx(mint: string, account: string, pct: number): Promise<SellTx> {
  const [bal, liq] = await Promise.all([getTokenBalanceRaw(account, mint).catch(() => undefined), tokenLiquidity(mint).catch(() => null)]);
  if (bal === undefined) return { ok: false, status: 502, message: "Could not read your token balance from Solana RPC. Try again." };
  if (!bal || bal.amountRaw === BigInt(0)) return { ok: false, status: 400, message: `This wallet holds no ${liq?.symbol ?? "tokens of this mint"}.` };
  const amount = (bal.amountRaw * BigInt(Math.round(pct * 100))) / BigInt(10_000);
  if (amount === BigInt(0)) return { ok: false, status: 400, message: "Amount is too small to sell." };

  const r = await createSellOrder(mint, amount.toString(), account, undefined, true);
  if (!r.ok) return { ok: false, status: r.reason === "no_route" ? 400 : 502, message: r.reason === "no_route" ? "No route: Jupiter cannot sell this token right now." : `Jupiter: ${r.message}` };
  const o = r.order;
  if (!o.transaction) return { ok: false, status: 400, message: o.errorMessage || "Jupiter could not build the transaction (check SOL for fees)." };

  // The wallet sends this itself, so it must need only the account's signature.
  const tx = VersionedTransaction.deserialize(Buffer.from(o.transaction, "base64"));
  const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
  if (signers.length !== 1 || signers[0] !== account) {
    return { ok: false, status: 502, message: "Jupiter returned a transaction that needs another signer. Use the Exit Value app instead." };
  }

  const ui = (raw: bigint | string, d: number) => (Number(raw) / 10 ** d).toLocaleString("en-US", { maximumFractionDigits: 4 });
  const minUsdc = Number(o.otherAmountThreshold) / 1e6;
  const impact = typeof o.priceImpact === "number" ? `${o.priceImpact.toFixed(2)}%` : "n/a";
  return {
    ok: true,
    transaction: o.transaction,
    message: `Selling ${ui(amount, bal.decimals)} ${liq?.symbol ?? ""} (${pct}% of your balance) for at least ${minUsdc.toLocaleString("en-US", { style: "currency", currency: "USD" })} USDC. Max slippage ${(o.slippageBps / 100).toFixed(2)}%, price impact ${impact}. Quote by Jupiter.`,
  };
}
