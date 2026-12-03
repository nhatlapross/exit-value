# Exit Value

**Paste a Solana wallet and see what it can really be sold for: paper value next to exit value, token by token, checked against live Jupiter quotes.**

- Live app: `TODO: Vercel URL`
- Demo video (3 min): `TODO: video URL`
- Track: **Trading & Financial Markets** (Long Tail hackathon, CoinGecko × Solana)

Wallets and portfolio trackers value every token at price × balance. For long-tail tokens the pools are too thin to sell at that price. Exit Value shows both numbers, explains the gap for each token, compares its own estimate with real executable quotes, and lets the owner plan and sign an exit.

## Screenshots

| Two numbers | Estimate vs live quote |
| --- | --- |
| ![Report](docs/screenshots/report.png) | ![Estimate vs live quote](docs/screenshots/estimate-vs-quote.png) |

| Exit plan | Mobile |
| --- | --- |
| ![Exit plan](docs/screenshots/exit-plan.png) | ![Mobile](docs/screenshots/mobile.png) |

## Setup

Requirements: Node.js 20.9+ (tested on Node 24) and a CoinGecko API key with **Analyst** plan access.

```bash
git clone <this repo> exit-value && cd exit-value
npm install
cp .env.example .env        # then set COINGECKO_API_KEY
npm run dev                 # http://localhost:3000
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `COINGECKO_API_KEY` | yes | CoinGecko Pro API key (server only) |
| `JUPITER_API_KEY` | no | Jupiter key; without it quotes are spaced 2 s apart (0.5 req/s limit) |
| `SOLANA_RPC_URL` | no | RPC for mint freeze-authority lookups; defaults to public mainnet |
| `NEXT_PUBLIC_SAMPLE_WALLETS` | no | Sample wallets on the home page |
| `NEXT_PUBLIC_SITE_URL` | no | Public URL for share images (Vercel sets `VERCEL_URL`) |

Other commands:

```bash
npm test               # Vitest: calculation engine and address validation
npm run check          # typegen + TypeScript + ESLint + tests
npm run build && npm start
npm run check-secrets  # after a build: no key in the client bundle, tracked files or git history
npm run data-check     # re-run the real-API data check (saves to fixtures/)
```

End-to-end tests against a running server (`npm start` first; `npm run browsers` once for Playwright). None of them signs a real transaction or moves funds:

```bash
npm run wallet-e2e     # mock Wallet Standard wallet: connect, plan, review min USDC, sign (invalid sig), see the rejection; non-owner and empty-wallet states
npm run blink-e2e      # Blink spec checks; the sell transaction for a real holder is run through mainnet simulateTransaction
npm run screenshots    # README screenshots + mobile overflow check
```

Deploy: import the repo in Vercel, set the variables above as server environment variables, deploy. No database is needed.

## How CoinGecko API is used

Every analytics number comes from the CoinGecko Pro API (`https://pro-api.coingecko.com/api/v3`). The key stays on the server (`lib/server/coingecko.ts`), with retry on 429/5xx, a 60 s in-memory cache and a concurrency limit.

| Endpoint | Used for | Code |
| --- | --- | --- |
| `GET /onchain/wallets/{address}/balances?networks=solana` | Holdings, `value_usd` (paper value), `price_usd`, `total_reserve_in_usd` (level-1 exit estimate), up to 200 holdings | `getWalletBalancesPage` in `lib/server/coingecko.ts`, `lib/server/report.ts` |
| `GET /onchain/networks/solana/tokens/{token}/pools?include=dex` | Pool reserves (level-2 estimate), 24h volume (days to exit, exit plan), pool age, DEX type (concentrated liquidity → Low confidence) | `getTokenPools` |
| `GET /onchain/networks/solana/pools/{pool}/liquidity_events?kind=remove` | "Liquidity removed" flag: removals in the last 7 days with value, time and transaction link (PumpSwap and Meteora DAMM v2 pools) | `getRemoveEvents`, `lib/engine/risk.ts` |
| `GET /onchain/wallets/{address}/pnl?networks=solana` | Paper PnL (`unrealized_pnl_usd`) and Exit PnL per token and for the wallet | `getWalletPnl` |

`docs/data-check.md` records what each endpoint returned for real wallets before any logic was written; raw responses are in `fixtures/`.

## How Solana is used

- **On-chain data.** Holdings and pools are Solana on-chain data served by CoinGecko. Mint accounts are read directly over Solana RPC (`getMultipleAccounts`, `jsonParsed`) to flag tokens with a `freezeAuthority` (`lib/server/solana.ts`).
- **Live executable quotes.** Jupiter Swap API V2 `GET /swap/v2/order` quotes selling each of the 10 largest positions in full into USDC (no wallet needed; `lib/server/jupiter.ts`, `app/api/quote/route.ts`).
- **Wallet connection.** `@solana/wallet-adapter-react` with Wallet Standard (Phantom, Solflare and others). When the connected wallet is the wallet being viewed, the exit plan can sell its first tranche.
- **Blink (Solana Action).** Every token row has "Copy sell Blink": a shareable `dial.to` link to `GET/POST /api/actions/sell?mint=…` (`app/api/actions/sell/route.ts`, `lib/server/blink.ts`, discovery file `/actions.json`). The card shows the token's pool depth and what selling $1k or $10k at once would cost; any holder can sell 10%, 25%, 50% or a custom share of their own balance. The server reads the balance over RPC (`getTokenAccountsByOwner`), asks Jupiter for a Metis-only order so the wallet can send it itself, and checks the transaction needs only the holder's signature. The message shows the minimum USDC before signing.
- **Signing and sending.** `POST /api/order` asks Jupiter `/order` for a transaction with the user as `taker`; the browser shows the token, amount, minimum USDC received, slippage and price impact; the wallet signs; `POST /api/order {action:"execute"}` forwards it to Jupiter `/execute`; the result links to Solscan. The server never sees keys or holds funds.

## How the numbers are calculated

All formulas live in `lib/engine/` as pure functions with unit tests (`lib/engine/engine.test.ts`), using `decimal.js` for API strings.

**Paper value** is CoinGecko `value_usd` for each priced holding, not recalculated. Tokens with no price are listed separately and excluded.

**Exit value** of a token is the USD received selling the whole balance now, from the best of three sources:

| Level | Source | Applies to | Label |
| --- | --- | --- | --- |
| 1 | `total_reserve_in_usd` from the balances endpoint | every token | Estimated |
| 2 | sum of `reserve_in_usd` over the token's pools | 20 largest tokens | Estimated (pool-level) |
| 3 | Jupiter `/order` quote for the full balance into USDC | 10 largest tokens | Live quote |

The estimate (levels 1 and 2) assumes a constant-product pool:

```
V = paper value, R = pool reserves (both sides), D = R / 2, f = 0.3%
exit value   = D·V / (D + V) · (1 − f)
price impact = V / (D + V)
haircut      = 1 − exit value / V
```

The wallet's exit value is the sum of its tokens; the headline shows what share of it comes from live quotes, pool-level estimates, wallet-level estimates and base assets.

**Exit plan.** Selling gradually sells r × 24h volume per day (r adjustable from 5% to 20%, default 10%): `days to exit = V / (r · volume24h)`. Splitting a sale does not create liquidity, so the plan shows a range: the lower bound equals selling at once (nobody buys between tranches) and the upper bound `V·D / (D + tranche) · (1 − f)` assumes the pool fully refills between tranches.

**Edge cases.** SOL, USDC and USDT exit at paper value. No price → excluded, flag "No price". No reserves → exit value $0, flag "No liquidity". No Jupiter route → estimate kept, flag "No route". Freeze authority → flag "Freezable", value unchanged.

**Reading the comparison error.** `error = (estimate − quote) / quote`, per token, and the median absolute error for the wallet. Positive means the model was too optimistic. The formula is never tuned to match the quotes; above 20% median error the app warns that estimates are low confidence. On the main sample wallet the median absolute error was 2.9% across 9 quoted tokens (2 Dec 2026).

**Assumptions and limits**

- The 0.3% fee is an assumption: CoinGecko pool data has no fee field. Jupiter quotes include Jupiter's own 10 bps fee; the model does not.
- Concentrated-liquidity pools (Orca Whirlpool, Raydium CLMM, Meteora DLMM) do not follow the constant-product curve; tokens whose main pool is one of them are marked Low confidence and the live quote is preferred.
- The pools endpoint returns at most 20 pools and cannot be sorted by liquidity, so level 2 can undercount tokens with many pools.
- On real data, `total_reserve_in_usd` was about half of the summed pool reserves for multi-pool tokens (see `docs/data-check.md`), so level-1 estimates are conservative.
- Liquidity events cover PumpSwap and Meteora DAMM v2 only, from May 2026; other pools show "Not covered".
- PnL comes from CoinGecko's trade history for the wallet; tokens received without a trade have no PnL.
- Nothing here is financial advice. The app shows numbers and assumptions only.

## Built during the hackathon

This is a new public repository created for the Long Tail hackathon. All code was written from 1 December 2026 onward; the first commit is from 2 December 2026.

## Attribution and license

Data by [CoinGecko API](https://www.coingecko.com/en/api/?utm_source=exitvalue&utm_medium=referral). Live quotes and swap execution by [Jupiter](https://jup.ag). Exit Value is not affiliated with or endorsed by CoinGecko or Jupiter.

MIT License, see [LICENSE](LICENSE).
