# T1 data check

Run on 2026-12-02 (UTC) with `npm run data-check` and `scripts/data-check-extra.ts`. Every raw response is in `fixtures/` with `fetchedAt`, URL (keys redacted), HTTP status, latency and rate-limit headers.

Sample wallets (picked from traders on trending Solana pools, ranked by number of priced thin-liquidity holdings):

| Id | Address | Holdings | Paper value (CoinGecko) |
| --- | --- | --- | --- |
| w1 | `GPWitdZ5AUmQdqs89C424GmewkWvC4zWDwKLu7mt22xf` | 14 | $1,779.94 |
| w2 | `HUXT7mw1snjxMrBVPJ9eJxMKgDb36NjDHRCL6FvfhUfM` | 14 | $1,211.52 |
| w3 | `MriyaNN8TMp6qRWjfr723PK7xgQK7yCt7Kg2v2PQu7X` | 237 | $241,445.09 |

## Answers to the plan's open questions

| Question | Answer from real data | Fixture |
| --- | --- | --- |
| Does the PnL endpoint support Solana? | **Yes.** `networks=solana` returns 200 with `token_stats` for all three wallets (399, 342, 15,438 tokens traded). | `pnl-w1..3.json` |
| Does `total_reserve_in_usd` have values for long-tail tokens? | **Mostly yes.** w1: 2 of 14 null (the same 2 have null price), w2: 0 of 14, w3: 0 of first 100. Long-tail values are small and realistic (SMAN $6,618, OWNED $499). | `balances-w1..3.json` |
| Does Jupiter `/order` quote without `taker`? | **Yes.** Returns `outAmount` with `transaction: null`. With `taker` it adds a base64 `transaction`, fees and a 100 bps default slippage. | `jup-order-no-taker.json`, `jup-order-taker.json` |
| Field names for amount received and price impact | `outAmount` (raw units of output mint), `otherAmountThreshold` (minimum after slippage), `outUsdValue`, `inUsdValue`, `priceImpact` (percentage points, e.g. `-7.07` = -7.07%). `priceImpactPct` is deprecated. | `jup-order-*.json` |
| What does "no route" look like? | HTTP 400 `{"error":"Failed to get quotes"}` for an unpriced token. | `jup-order-no-route.json` |
| Real rate limits | CoinGecko: 25+ sequential calls at ~300 ms spacing, no 429. Jupiter without a key: `x-ratelimit-remaining` started at 20 per window; 7 back-to-back calls all returned 200. | `_summary.json` |
| Liquidity events coverage | `pumpswap` and `meteora-damm-v2` pools return 200; `raydium`, `raydium-clmm`, `orca`, `meteora` (DLMM), `fluxbeam`, `pump-fun` return 400 `"Liquidity events are not tracked for this network or DEX."` | `liqevents-*.json` |
| Freeze authority via RPC | `getAccountInfo` with `jsonParsed` returns `freezeAuthority` and `mintAuthority` (null for the tested mint). Public mainnet RPC works for single lookups. | `rpc-getAccountInfo.json` |

## Plan assumption vs reality

| Assumption in plan | Reality | Change needed |
| --- | --- | --- |
| PnL support for Solana unconfirmed; F4 may be dropped | Supported | **Build F4.** Use `sort=unrealized_pnl_usd_desc`; the default sort (realized PnL) does not return currently held tokens on page 1 (0 of 14 matched for w1). |
| Jupiter `taker` may be required for a quote | Not required | Quote without `taker` for F3; pass `taker` only in F6 `/api/order`. |
| Jupiter amount/impact field names unknown | `outAmount`, `otherAmountThreshold`, `outUsdValue`, `priceImpact` | Use `outAmount` / 10^6 (USDC) as the quote value. |
| Jupiter "no route" shape unknown | 400 `Failed to get quotes` | Treat that 400 as "No route", not an error. |
| Pool DEX id comes from `include=dex` | DEX id is at `relationships.dex.data.id`; `included[]` has the display name | Read from `relationships`. |
| Liquidity events only for PumpSwap and Meteora DAMM v2 | Confirmed; DEX ids `pumpswap`, `meteora-damm-v2` | Call only for those ids; others "Not covered". |
| Wallet trades endpoint as F4 fallback | Works, 100 trades per page | Not needed since PnL works. |
| `balance` may be null | 0 nulls in our wallets | Keep the `balance_raw / 10^decimals` fallback. |
| Jupiter has a fee the model does not | Quotes include `feeBps: 10` (0.1% platform fee) | Show it in the comparison; do not change the 0.3% model fee. |
| `JUPITER_API_KEY` needed | Not set yet; keyless works within limits | Send `x-api-key` only when the variable is set. |

## First accuracy sample (one token, not tuned)

SMAN in w1: paper value $461.82 (Jupiter `inUsdValue`), `total_reserve_in_usd` $6,618.17. Model: D = 3,309.09, exitValue = 3,309.09 × 461.82 / 3,770.91 × 0.997 = **$404.0**. Jupiter live quote: **$429.32**. Error (estimate − quote) / quote = **−5.9%**, so the model is conservative here.

No deviation from the plan changes scope. F4 moves from "maybe" to "build".

## Finding: wallet-level reserve is about half the pool sum

`scripts/reserve-check.ts` (saved to `fixtures/_reserve-check.json`) compared `total_reserve_in_usd` from the balances endpoint with the sum of `reserve_in_usd` over the token's pools, for 14 tokens whose pool list is complete (fewer than 20 pools):

- Tokens with several pools: ratio 0.35–0.63, median about 0.48 (SMAN 0.484, DEAN 0.485, JOB 0.465).
- Tokens with a single pool: ratio about 1.0.
- One outlier: OWNED 0.049.

The docs describe both fields as "reserve in USD", so the cause is unknown (possibly one side of the pool, or a filter on which pools count). **Decision, following the plan's rule "do not tune the formula to match":** the formula stays `D = R / 2` for both levels. Level 2 (pool sum) is used for the 20 largest tokens; level 1 is used for the rest and may understate depth, which makes it conservative. The live-quote comparison shows the resulting error, and the README lists this limitation.

## Finding: the pool list can undercount large tokens

`/tokens/{address}/pools` returns at most 20 pools per page and cannot be sorted by liquidity (sort options are volume or tx count). For tokens with many pools (Bonk), the 20-pool sum is far below the real liquidity. These tokens almost always have a Jupiter route, so the live quote replaces the estimate for the 10 largest positions.

## Demo wallets (updated)

`NEXT_PUBLIC_SAMPLE_WALLETS` now uses wallets with real long-tail exposure, found with `scripts/find-demo-wallets.ts` (top holders of small trending tokens):

| Address | Why |
| --- | --- |
| `2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht` | ~$320k paper value, mostly pump tokens; PnL available |
| `HUXT7mw1snjxMrBVPJ9eJxMKgDb36NjDHRCL6FvfhUfM` | Small wallet with recent liquidity removals on PumpSwap |
| `GPWitdZ5AUmQdqs89C424GmewkWvC4zWDwKLu7mt22xf` | Many thin long-tail tokens, two unpriced |
