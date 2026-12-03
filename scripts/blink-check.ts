/** Checks the data a Blink needs: CoinGecko token info, a Metis-only Jupiter order and its signers. */
import { VersionedTransaction } from "@solana/web3.js";
import { writeFileSync } from "node:fs";

const MINT = process.argv[2] ?? "4Cxj3SKdzTX3uQNkdkuqTiuDzSKp9vpBBXZRXmDGpump";
const TAKER = process.argv[3] ?? "2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht";
const H = { "x-cg-pro-api-key": process.env.COINGECKO_API_KEY! };

async function main() {
  const url = `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${MINT}`;
  const r = await fetch(url, { headers: H });
  const body = await r.json();
  writeFileSync("fixtures/token-info.json", JSON.stringify({ fetchedAt: new Date().toISOString(), url, status: r.status, body }, null, 2));
  const a = body.data?.attributes ?? {};
  console.log("token", r.status, { symbol: a.symbol, name: a.name, price: a.price_usd, reserve: a.total_reserve_in_usd, vol: a.volume_usd?.h24, image: a.image_url, decimals: a.decimals });

  const qs = new URLSearchParams({ inputMint: MINT, outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: "1000000000000", taker: TAKER, excludeRouters: "jupiterz,dflow,okx" });
  const o = await (await fetch(`https://api.jup.ag/swap/v2/order?${qs}`)).json();
  console.log("order", { router: o.router, gasless: o.gasless, signatureFeePayer: o.signatureFeePayer, hasTx: !!o.transaction, out: o.outAmount, err: o.error ?? o.errorMessage });
  if (o.transaction) {
    const tx = VersionedTransaction.deserialize(Buffer.from(o.transaction, "base64"));
    const signers = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
    console.log("required signers", signers, "fee payer is taker:", signers[0] === TAKER);
  }
}
main();
export {};
