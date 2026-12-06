import "server-only";
import { VersionedTransaction } from "@solana/web3.js";
import { DEFAULT_FEE, depthExit, exitPools, longQuietPools, parseNum, poolDepth, totalPoolVolume } from "../engine/exit";
import { clampParticipation, trancheShare } from "../engine/plan";
import { getTokenInfo } from "./coingecko";
import { loadPoolData } from "./pooldata";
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
  /** Fee used for those two figures (fraction) and whether it was measured from the pools' trades. */
  fee: number;
  feeMeasured: boolean;
  /** True when the fee is a pump.fun curve's own fee. */
  feeFromCurve: boolean;
}

export async function tokenLiquidity(mint: string): Promise<TokenLiquidity | null> {
  const [info, data] = await Promise.all([getTokenInfo(mint), loadPoolData(mint, Date.now(), { trades: true }).catch(() => null)]);
  if (!info) return null;
  const pools = data?.pools ?? [];
  const inputs = data?.inputs ?? [];
  // Same depth as the report: what the counted pools hold of the token, or the token-side reserve when no pool is known.
  const pd = poolDepth(inputs, mint, parseNum(info.price_usd), data?.quietDays, data?.quotePrices, undefined, data?.listedMints ? new Set(data.listedMints) : null, false, data?.holders ? longQuietPools(exitPools(inputs, mint), mint, data.holders) : null);
  const fee = pd?.fee ?? DEFAULT_FEE;
  const r1 = parseNum(info.total_reserve_in_usd);
  const depth = pd ? (pd.counted ? pd.depth : null) : r1 && r1.gt(0) ? r1 : null;
  const cap = pd ? pd.cap : depth;
  const D = depth ? depth.toNumber() : null;
  return {
    mint,
    symbol: info.symbol,
    name: info.name,
    decimals: info.decimals,
    priceUsd: parseNum(info.price_usd)?.toNumber() ?? null,
    depthUsd: D,
    volume24hUsd: totalPoolVolume(inputs),
    poolCount: pools.length,
    haircut1k: depth && cap ? depthExit(1_000, depth, cap, fee).haircut : null,
    haircut10k: depth && cap ? depthExit(10_000, depth, cap, fee).haircut : null,
    fee: Number(fee),
    feeMeasured: !!pd?.fee && pd.feeFromTrades,
    feeFromCurve: !!pd?.fee && !pd.feeFromTrades,
  };
}

export type SellTx =
  | { ok: true; transaction: string; message: string }
  | { ok: false; message: string; status: number };

/** What to sell: a share of the balance, or one day of a gradual plan (a share of the token's 24h volume). */
export type SellSize = { pct: number } | { tranche: number };

/** Builds a self-sendable sell transaction for part of the account's balance of `mint`. */
export async function buildSellTx(mint: string, account: string, size: SellSize): Promise<SellTx> {
  const [bal, liq] = await Promise.all([getTokenBalanceRaw(account, mint).catch(() => undefined), tokenLiquidity(mint).catch(() => null)]);
  if (bal === undefined) return { ok: false, status: 502, message: "Could not read your token balance from Solana RPC. Try again." };
  if (!bal || bal.amountRaw === BigInt(0)) return { ok: false, status: 400, message: `This wallet holds no ${liq?.symbol ?? "tokens of this mint"}.` };
  let pct: number;
  let sizeNote: string;
  if ("tranche" in size) {
    const r = clampParticipation(size.tranche);
    // One day of a gradual plan: r × 24h volume at CoinGecko's price, capped at the whole balance.
    const share = liq && liq.priceUsd !== null ? trancheShare((Number(bal.amountRaw) / 10 ** bal.decimals) * liq.priceUsd, liq.volume24hUsd, r) : null;
    const t = share === null ? null : Math.max(0.01, Math.round(share * 10_000) / 100);
    if (t === null) return { ok: false, status: 400, message: "This token has no 24h trading volume or price on CoinGecko, so a volume-based tranche cannot be sized. Pick a percentage instead." };
    pct = t;
    sizeNote = `today's tranche: ${(r * 100).toFixed(0)}% of 24h volume, ${pct}% of your balance`;
  } else {
    pct = size.pct;
    sizeNote = `${pct}% of your balance`;
  }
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
    message: `Selling ${ui(amount, bal.decimals)} ${liq?.symbol ?? ""} (${sizeNote}) for at least ${minUsdc.toLocaleString("en-US", { style: "currency", currency: "USD" })} USDC. Max slippage ${(o.slippageBps / 100).toFixed(2)}%, price impact ${impact}. Quote by Jupiter.`,
  };
}
