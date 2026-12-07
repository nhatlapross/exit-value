<p align="center"><img src="public/brand/logo.png" alt="Exit Value" width="420"></p>

# Exit Value

![Your wallet says one number. The pools pay another.](public/brand/social-card-1200x630.png)

**Paste a Solana wallet and see what it can really be sold for: paper value next to exit value, token by token, checked against live Jupiter quotes.**

- Live app: https://exit-value-roan.vercel.app ([sample report](https://exit-value-roan.vercel.app/w/HhmZp65YmWSddyumkFcHDzaykYKCDeLMTSwJqnw9sbtH), [accuracy study](https://exit-value-roan.vercel.app/accuracy))
- Demo video (2:44): https://youtu.be/UpykJPm0j4s
- Track: **Trading & Financial Markets** (Long Tail hackathon, CoinGecko × Solana)

Wallets and portfolio trackers value every token at price × balance. For long-tail tokens the pools are too thin to sell at that price. Exit Value shows both numbers, explains the gap for each token, compares its own estimate with real executable quotes, and lets the owner plan and sign an exit.

## Screenshots

| Landing page | A 3D printer prints the receipt as you scroll |
| --- | --- |
| ![Landing page](docs/screenshots/home.png) | ![A sample wallet's receipt](docs/screenshots/landing-receipt.png) |
| **The receipt is cut down to its totals** | **Why the two numbers differ** |
| ![The receipt cut above and below its totals](docs/screenshots/landing-cut.png) | ![A sale walking down a pool, step by step](docs/screenshots/landing-depth.png) |

The printer on the landing page is a three.js scene drawn in the browser (`app/components/landing/printer3d.ts`, no model files): the receipt it prints is drawn on a canvas with the page's own fonts, and scrolling feeds the paper, strikes each paper figure in red and brings the stamp down while the total beside it counts down. Then the receipt is pulled straight out of the printer and the camera, still close from the stamp, swings round to face it with its totals in the middle of the screen; the page takes over with its own picture of the same receipt (`CutScene.tsx`), two blades cut it above and below the totals, the head flies up and the foot drops away, and the strip of totals, already in the middle, becomes the first item of a tape that unrolls on both sides of it and starts to run. The tape holds every position worth $1,000 or more that got a live Jupiter quote in the latest accuracy round, set on the same grid as the strip, paper value struck and the quote under it. Everything follows the scroll, so scrolling back plays it backwards. Without WebGL, or with reduced motion requested, the page shows the same receipt in HTML and the tape on its own below it.

Further down, the statement comes into focus word by word, the depth chart walks a growing sale down a pool one $5k slice at a time (a labelled worked example of the formula, not a measurement), and the report tour pushes in on one part of the report in each step: the two numbers, the flags column, the two ways to sell. The tour's screens are the README screenshots of the same wallet (`docs/screenshots/report.png`, `flags.png`, `exit-plan.png`), and `npm run screenshots` also writes where each step zooms to (`docs/screenshots/tour.json`); rebuild after re-running it. The figures on the landing page are real: the receipt is one report of the first sample wallet, recorded with `npm run script scripts/landing-snapshot.ts <app url>` into `data/landing-sample.json` (the page shows the date), and the accuracy figures and the tape are computed from `data/accuracy.json` when the site is built.

The CoinGecko API and Solana logos on the pages are the official files from each brand kit, unaltered (`public/partners/`): the CoinGecko API logo links to its API page wherever it credits the data, and the Solana wordmark (made for dark backgrounds) and mark link to solana.com. They credit the data and the chain; neither project endorses Exit Value.

| Two numbers | Estimate vs live quote |
| --- | --- |
| ![Report](docs/screenshots/report.png) | ![Estimate vs live quote](docs/screenshots/estimate-vs-quote.png) |

| Exit plan | Accuracy study |
| --- | --- |
| ![Exit plan](docs/screenshots/exit-plan.png) | ![Accuracy study](docs/screenshots/accuracy.png) |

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
npm run accuracy       # collect a fresh validation sample against a running app (saves to data/accuracy.json, 10 to 15 minutes)
```

End-to-end tests against a running server (`npm start` first; `npm run browsers` once for Playwright). None of them signs a real transaction or moves funds:

```bash
npm run wallet-e2e     # mock Wallet Standard wallet: connect, plan, review min USDC, sign (invalid sig), see the rejection; non-owner and empty-wallet states
npm run blink-e2e      # Blink spec checks; the sell transaction for a real holder is run through mainnet simulateTransaction
npm run screenshots    # README screenshots + mobile overflow check
npm run brand          # regenerate the brand files (below) from the running app
```

## Brand

The mark is a till receipt with two lines: the upper one, the paper value, is struck through in red by a stroke that runs off both edges of the paper; the lower, heavier one is the exit value. Its geometry and the five brand colours live in `lib/brand.ts`, and the `/brand` page of the app is the brand sheet (mark, logo, colour, type, motifs).

| File | Use |
| --- | --- |
| `public/brand/mark.svg`, `tile.svg` | The mark, and the mark inside a square of ink for small square places |
| `public/brand/logo.png`, `logo-on-ink.png` | Logo on a clear background, for light and for dark surfaces |
| `public/brand/avatar-1024.png` | Profile picture |
| `public/brand/social-card-1200x630.png` | Link preview (also served as the site's Open Graph image) |
| `public/brand/cover-1920x1080.png` | Video cover and submission thumbnail |
| `public/brand/banner-1500x500.png` | Profile header |

No design library is involved: `npm run brand` photographs the boards on `/brand` with Playwright, so the images use the app's own fonts and CSS, and writes the favicon, app icons and Open Graph image into `app/`. The figures on the images are real, from the dated sample in `data/landing-sample.json`.

Deploy: import the repo in Vercel, set the variables above as server environment variables, deploy. No database is needed.

The public API routes are rate limited per client (`lib/ratelimit.ts`: 30 wallet reports, 120 quotes, 20 orders a minute) so one caller cannot drain the CoinGecko or Jupiter quota. A report that hits its 4.3 s time budget is returned as partial, is not cached, and finishes in the background (`after()` from `next/server`) so the page's automatic refresh gets the complete numbers.

## How CoinGecko API is used

Every analytics number comes from the CoinGecko Pro API (`https://pro-api.coingecko.com/api/v3`). The key stays on the server (`lib/server/coingecko.ts`), with retry on 429/5xx, a 60 s in-memory cache and a concurrency limit.

| Endpoint | Used for | Code |
| --- | --- | --- |
| `GET /onchain/wallets/{address}/balances?networks=solana` | Holdings, `value_usd` (paper value), `price_usd`, `total_reserve_in_usd` (level-1 exit estimate: the token's own side of its pools), up to 200 holdings | `getWalletBalancesPage` in `lib/server/coingecko.ts`, `lib/server/report.ts` |
| `GET /onchain/networks/solana/tokens/{token}/pools?include=dex` | The token's pools: reserves, 24h trade count (which pools count toward depth), 24h volume (days to exit, exit plan), pool age, DEX type (concentrated liquidity gets its own depth rule and a Low confidence mark) | `getTokenPools` |
| `GET /onchain/networks/solana/pools/multi/{addresses}?include_composition=true` | What each pool holds on each side in USD (`base_token_liquidity_usd`, `quote_token_liquidity_usd`), the token's price in that pool and the price the pool used for its other token (`quote_token_price_usd`): the level-2 depth and the price the position is valued at. One call covers up to 50 pools, and a report batches the pools of all its tokens | `getPoolSides`, `lib/server/pooldata.ts` |
| `GET /onchain/networks/solana/pools/{pool}/trades` | The swaps of the last 24 hours in a token's largest traded pool (and the second largest when it is concentrated liquidity), for the 40 largest tokens: a fit over consecutive swaps measures the pool's real depth near the current price and its real fee (`lib/engine/trades.ts`) | `getPoolTrades`, `getPoolTradeFit` |
| `GET /simple/token_price/solana?contract_addresses=…` | The current market price of SOL, USDC and USDT. They are on the other side of almost every pool: a pool's dollar figures use a price of that token that can be minutes or days old, and the model brings them up to date. The same price values SOL, USDC and USDT held in the wallet (the onchain token endpoints lagged the market by 2 to 3% for SOL during the study, see `docs/data-check.md`). The endpoint also says which tokens CoinGecko prices as a market at all: it returns nothing for the rest, and a pool paired with such a token is believed only so far (40 addresses per call, asked only for tokens whose pools hold more than $2,500 against something other than SOL, USDC and USDT) | `getQuoteAssetPrices`, `getListedMints` |
| `GET /onchain/networks/solana/pools/{pool}/ohlcv/day` | Only for tokens whose pools all had no trades in 24 hours: the last day the largest pool traded, which decides whether the token is still valued | `getPoolTradedDays` |
| `GET /onchain/networks/solana/tokens/{token}/top_holders?holders=40` | Only for tokens whose largest pool last traded more than 30 days ago: whether one of the largest holders still holds the token balance a pool reports, which decides whether that pool counts. The accuracy study also draws its wallets from this endpoint | `getTopHolders`, `heldPools` in `lib/engine/exit.ts` |
| `GET /onchain/networks/solana/tokens/multi/{addresses}` | Fresh price and 24h volume for the tokens ranked 41 to 200 in a wallet, 50 per call. Its `image_url` is each token's icon; one more call fetches the icons of the 40 largest tokens and of SOL, USDC and USDT. Icons are shown only, never used in a figure. They are kept to CoinGecko's own image hosts and resized by the Next.js image optimizer, so a visitor's browser never contacts CoinGecko (`lib/token-image.ts`) | `getTokensLight` |
| `GET /onchain/networks/solana/pools/{pool}/liquidity_events?kind=remove` | "Liquidity removed" flag: removals in the last 7 days with value, time and transaction link (PumpSwap and Meteora DAMM v2 pools) | `getRemoveEvents`, `lib/engine/risk.ts` |
| `GET /onchain/wallets/{address}/pnl?networks=solana` | Paper PnL (`unrealized_pnl_usd`) and Exit PnL per token and for the wallet | `getWalletPnl` |

`docs/data-check.md` records what each endpoint returned for real wallets before any logic was written; raw responses are in `fixtures/`.

## How Solana is used

- **On-chain data.** Holdings and pools are Solana on-chain data served by CoinGecko. Mint accounts are read directly over Solana RPC (`getMultipleAccounts`, `jsonParsed`) to flag tokens with a `freezeAuthority` (`lib/server/solana.ts`).
- **Live executable quotes.** Jupiter Swap API V2 `GET /swap/v2/order` quotes selling each of the 10 largest positions in full into USDC, plus up to 5 smaller positions whose estimate is at least 1% of the wallet's exit value, plus up to 5 tokens the model refuses to value because their pools did not trade (no wallet needed; `lib/server/jupiter.ts`, `app/api/quote/route.ts`). When a full-balance quote pays under 75% of paper value, the 3 largest such positions are also quoted at 50%, 25%, 10% and 3% of the balance; every position with no route at all gets 3% of it quoted, and the other parts if that sells (`lib/engine/partial.ts`).
- **Wallet connection.** `@solana/wallet-adapter-react` with Wallet Standard (Phantom, Solflare and others). When the connected wallet is the wallet being viewed, the exit plan can sell its first tranche. The other days of a gradual plan are not scheduled on-chain: the plan offers daily calendar reminders (`.ics`, `lib/ics.ts`) that link back to the plan (`/w/<address>?plan=<mint>`) and to the tranche Blink below, so each tranche is still one signature.
- **Blink (Solana Action).** Every token row has "Copy sell Blink": a shareable `dial.to` link to `GET/POST /api/actions/sell?mint=…` (`app/api/actions/sell/route.ts`, `lib/server/blink.ts`, discovery file `/actions.json`). The card shows the token's pool depth and what selling $1k or $10k at once would cost; any holder can sell 10%, 25%, 50% or a custom share of their own balance. "Sell today's tranche" (`&tranche=10`) sizes the sale on the server as 10% of the token's 24h volume, capped at the balance, which is one day of the gradual plan. The server reads the balance over RPC (`getTokenAccountsByOwner`), asks Jupiter for a Metis-only order so the wallet can send it itself, and checks the transaction needs only the holder's signature. The message shows the minimum USDC before signing.
- **Signing and sending.** `POST /api/order` asks Jupiter `/order` for a transaction with the user as `taker`; the browser shows the token, amount, minimum USDC received, slippage and price impact; the wallet signs; `POST /api/order {action:"execute"}` forwards it to Jupiter `/execute`; the result links to Solscan. The server never sees keys or holds funds.

## How the numbers are calculated

All formulas live in `lib/engine/` as pure functions with unit tests (`lib/engine/engine.test.ts`), using `decimal.js` for API strings.

**Paper value** is CoinGecko `value_usd` for each priced holding, not recalculated, with one exception: SOL, USDC and USDT are valued at CoinGecko's market price (`simple/token_price`), because the wallet endpoint's price for SOL stayed 2 to 3% behind it for hours (the token's details show both prices). Tokens with no price are listed separately and excluded.

**Exit value** of a token is the USD received selling the whole balance now, from the best of three sources:

| Level | Source | Applies to | Label |
| --- | --- | --- | --- |
| 1 | `total_reserve_in_usd` from the balances endpoint | every token | Estimated |
| 2 | What the token's pools hold, pool by pool (`pools/multi?include_composition=true`), with depth and fee measured from the main pools' trades (`pools/{pool}/trades`) | 40 largest tokens | Estimated (pool-level) |
| 3 | Jupiter `/order` quote for the full balance into USDC, or for the part of it that pays best | 10 largest tokens, up to 5 more that carry at least 1% of the exit value, and up to 5 with no trades | Live quote |

The estimate (levels 1 and 2) assumes a constant-product pool:

```
V  = paper value (CoinGecko value_usd)
V′ = V × (the token's price in its most-traded pool ÷ the wallet's price_usd)
D  = one-sided depth
f  = swap fee measured from the pool's trades, 0.3% when there are none to measure it from (1.25% on a pump.fun curve)
exit value   = min(D·V′ / (D + V′), cap) · (1 − f)
price impact = 1 − (exit value before fee) / V′
haircut      = 1 − exit value / V
```

Depth D comes from CoinGecko data (model v10, after the nine accuracy studies below):

- **Which pools count.** Pools with a reserve and at least one trade in the last 24 hours. Pools with no trades add nothing: their reported reserves are often stale.
- **Depth of a pool.** The USD value of what the pool holds of the token itself (`base_token_liquidity_usd` or `quote_token_liquidity_usd`, whichever side the token is on). `cap`, the most one sale can take out, equals that depth, unless the pool holds less than half as much on the other side; then `cap` is the other side. Pools without per-side figures fall back to half of `reserve_in_usd`.
- **Up-to-date dollar figures.** A pool's USD figures are computed with a price of its other token (mostly SOL) from some earlier moment: minutes ago for a busy pool, days ago for a quiet one. Each pool's figures and price are multiplied by g = that token's current market price ÷ the price the pool used (`quote_token_price_usd`). The market price is CoinGecko's `simple/token_price` for SOL, USDC and USDT; for any other token on the other side, or when either price is unknown, g is 1.
- **Concentrated-liquidity pools** (Orca Whirlpool, Raydium CLMM, Meteora DLMM) keep liquidity near the current price, so their balances do not show their depth. For the 40 largest tokens the depth of such a pool is measured from its own trades: between consecutive swaps the execution price moves by `ln(1 + s₁q₁/Y) + ln(1 + s₂q₂/Y) + (s₂ − s₁)·fee`, and a least-squares fit over the last swaps gives the local depth Y and the fee (`lib/engine/trades.ts`). The fit is used when it rests on at least 20 swap pairs and explains at least half of the price changes, and never above 100 × half the reserve. `cap` is what the pool holds on the other side. Without a usable fit the pool adds 1.6 × half its reserve to D and at most 40% of half its reserve to `cap`, as in v2 and v3, and the token is marked Low confidence.
- **Fee.** The same fit returns the pool's fee (buys and sells execute apart by twice the fee). f is the depth-weighted fee of the counted pools that have a fit, limited to between 0% and 5%; 0.3% otherwise.
- **Price.** The wallet's `price_usd` can lag. The position is valued at the token's price in the counted pool with the most 24h volume, brought up to date with g (V′). The haircut is still measured against paper value, so it can be negative when the pools price the token above CoinGecko's wallet price.
- **Tokens whose pools all went quiet.** If no pool traded in 24 hours, the app looks up when the largest pool last traded (daily candles). Within 30 days, every pool with a reserve counts, the token keeps the wallet price multiplied by g of its largest pool (the wallet price of a token that has not traded is as old as that pool's last trade), and it is flagged "No trades in 24h" and Low confidence. Nothing has tested those balances, and pools of worthless tokens paired with each other can report billions. So a quiet token is believed up to $5,000 before the fee, or up to what its pools hold of SOL, USDC, USDT and tokens with a market price when that is more: what they hold of unpriced tokens only counts as far as it brings the total to $5,000 (when the market prices could not be looked up, $5,000 in all). A quiet token is always sent to Jupiter for a live quote, whatever the estimate.
- **Quiet for more than 30 days.** A pool that old can have been emptied without a trade showing it, and some report a balance that is not there. So the reports are checked against the token's 40 largest holders (`top_holders`): a constant-product pool against SOL, USDC or USDT counts when a holder holds the token balance the pool reports, to within 0.01%, or when the pool's own address holds at least that much. One holder confirms one pool, the one with the least on its other side first, or all of one DEX's pools when it holds their sum (Raydium, Meteora DAMM v2 and Meteora DBC each keep all their pools' tokens under one authority). Concentrated-liquidity pools never count: their balances do not show where their liquidity sits, and there are no trades to measure it from. The token is valued from the confirmed pools, up to $5,000 in all, and flagged Low confidence. With no confirmed pool, or when the date of the last trade is unknown, it is counted as $0.
- **pump.fun bonding curves.** A coin launched on pump.fun trades on a bonding curve until the curve fills, and the curve is a constant product over virtual reserves: 30 SOL and 279.9 million tokens more than it holds. Read as an ordinary pool it looks shallower than it is. So a pump.fun pool against SOL that reports its balances is valued with the curve itself: D = (30 + SOL held) × the price of SOL, the price is (30 + SOL held) ÷ (279.9M + tokens held), `cap` is the SOL it really holds, and f is the curve's 1.25% (a curve's trades do not show its fee, so it cannot be measured like other pools'). Two kinds of pump.fun pool are set aside before anything else is decided, because the token cannot be sold into them: the token's own curve once the token trades on PumpSwap and the curve had no trade in 24 hours (it has completed, and still reports its last state), and another coin's curve that is priced in this token (selling into it buys that coin). They do not make a token "traded in 24 hours" and are listed in the report as not counted. A token with no other pool counts as $0, flag "No liquidity".
- **Pools paired with a token nobody prices.** A pool's dollar figures come from its own last trades, so two worthless tokens paired with each other can report any reserve and trade any volume. For each pool the app asks `simple/token_price` whether the other token has a market price. What the counted pools hold (`cap`) against tokens without one counts up to 3 × what they hold against SOL, USDC, USDT and tokens that have one, and at least up to $5,000; a token cut by this is flagged "Unpriced pair". On 5 Dec 2026 a wallet held two tokens named like USDT, paired with each other in a pool reporting $438 million in reserves and $193 million of 24h volume: the rule takes them from about $62 million each to $4,985 each (`data/study/fake-pair-2026-12-05.json`, a test in `lib/engine/engine.test.ts`). When the lookup fails the rule is skipped.
- **Level 1.** D = `total_reserve_in_usd`, which is the token's own side of its pools (`docs/data-check.md`). For the tokens ranked 41 to 200 (every token a report analyses), one `tokens/multi` call per 50 tokens adds a fresh price (V′) and the 24h volume; zero volume means $0 and "No trades in 24h".

Earlier versions are kept so the accuracy page can replay all ten on the same positions: model v1 (`lib/engine/model-v1.ts`: D = half of all reported reserves at both levels, pool data for 20 tokens), model v2 (`lib/engine/model-v2.ts`: half the reserves of pools that traded, $0 for every token with no trades in 24 hours), model v3 (`lib/engine/model-v3.ts`: per-side balances and the busiest pool's price, a fixed 0.3% fee, the 1.6× rule for every concentrated pool, no price correction, quiet tokens valued for 14 days), model v4 (`lib/engine/model-v4.ts`: the current code with the onchain token price as the current price of every pool's other token, and the 14-day rule), model v5 (`lib/engine/model-v5.ts`: the current code without any limit on quiet tokens), model v6 (`lib/engine/model-v6.ts`: a quiet token limited to $5,000 in all, and no rule for pools paired with unpriced tokens), model v7 (`lib/engine/model-v7.ts`: a quiet token still limited to $5,000 in all), model v8 (`lib/engine/model-v8.ts`: a token quiet for more than 30 days counts as $0, without the holders lookup) and model v9 (`lib/engine/model-v9.ts`: the current code with pump.fun curves read as ordinary pools).

**Best single order.** A quote for the full balance says little when the balance is far larger than the pools: the route can end in a drained pool, or not exist. When the full-balance quote pays under 75% of paper value, the 3 largest such positions are also quoted at 50%, 25%, 10% and 3% of the balance. The exit value then counts the single order that pays the most (among orders within 1% of it, the smallest), and the token is flagged "Sell in parts" with every quote as evidence. Selling that part and keeping the rest never pays less than selling everything in one order.

Every position whose full balance has no route is checked, before the poor quotes, starting with the smallest part. When 3% of the balance has no route either, the position counts as $0 and is flagged "No route at any size": the estimate from pool data is dropped, and no larger part is quoted. In the three samples that quoted parts, 81 positions had no route for the full balance; 56 of them had none for 3% either, and not one of those 56 had a route for 10%, 25% or 50% (`lib/engine/partial.test.ts` checks this against the data). When 3% does sell, the other three parts are quoted and the best single order counts, as above.

The wallet's exit value is the sum of its tokens; the headline shows what share of it comes from live quotes, pool-level estimates, wallet-level estimates and base assets.

**Exit plan.** Selling gradually sells r × 24h volume per day (r adjustable from 5% to 20%, default 10%): `days to exit = V / (r · volume24h)`. Splitting a sale does not create liquidity, so the plan shows a range: the lower bound equals selling at once (nobody buys between tranches) and the upper bound `V·D / (D + tranche) · (1 − f)` assumes the pool fully refills between tranches. Each sale is limited by the same `cap` as above. Only today's tranche can be signed in the app; for the remaining days the plan gives calendar reminders and a Blink that sizes that day's tranche from that day's volume. Nothing is scheduled or held on-chain.

**Edge cases.** SOL, USDC and USDT exit at paper value (CoinGecko's market price). No price → excluded, flag "No price". No reserves, or only pump.fun curves the token cannot be sold into → exit value $0, flag "No liquidity". Pools mostly paired with tokens that have no market price → what they hold is counted only up to the limit above, flag "Unpriced pair". No pool traded in 24 hours → flag "No trades in 24h"; valued from the pools' balances if the largest traded within 30 days, from the pools a large holder confirms (up to $5,000) if longer, otherwise $0; a live quote replaces either. No Jupiter route → estimate kept, flag "No route", unless parts of the balance were quoted: then a part that sells sets the value (flag "Sell in parts"), and no route at any size means $0 (flag "No route at any size"). Freeze authority → flag "Freezable", value unchanged. Live quote more than 5% above paper value → the quote is kept, the token is flagged "Quote above paper" with both numbers, and the haircut is shown as a gain (CoinGecko's price lags the executable price, typically on pools a few hours old).

**Reading the comparison error.** `error = (estimate − quote) / quote`, per token, and the median absolute error for the wallet. Positive means the model was too optimistic. Tokens the model counts as $0 for lack of trades are quoted but not scored. Above 20% median error the app warns that estimates are low confidence. On the main sample wallet the median absolute error was 1.3% across 13 scored tokens (6 Dec 2026, model v10; 0.7% the day before with model v9); it moves with the market, and the app always shows the current figure. The error is computed from the estimate on screen, so it still matches after a report is refreshed while its quotes are kept.

**Accuracy study.** One wallet proves little, so the `/accuracy` page checks the estimate across many. `npm run accuracy` samples top holders of small trending Solana tokens, takes their largest positions, records the raw CoinGecko inputs of each (balance row, pools, what each pool holds, trade history of quiet pools), and asks Jupiter for a live quote to sell each position in full. Positions are picked before they are quoted and failed quotes are counted. Because the datasets store inputs and not estimates, any model version can be replayed on exactly the same positions (`lib/engine/accuracy.ts`, `npm run script scripts/accuracy-report.ts data/accuracy.json`).

The study ran in nine rounds on 5 and 6 Dec 2026. In each round the model was changed on the samples already opened, frozen, and then measured on wallets and tokens no earlier sample contained, against a rule written down before the sample was collected. An opened validation sample becomes development data for the next version.

| Round | Validation sample | Positions | Model tested and what the sample showed |
| --- | --- | --- | --- |
| 1 | `data/accuracy-val1.json` | 252 | **v2 passed:** median error 2.6% (v1 5.3%, paper value 14.2%). Weak spots: every token with no trades in 24 hours counted as $0, and a wallet-level estimate barely better than paper value |
| 2 | `data/accuracy-val2.json` | 270 | **v3 passed:** 2.2% (v2 3.5%). Weak spots: concentrated-liquidity pools no better than paper value (14.6%), a fixed 0.3% fee, quiet tokens 22% too high |
| 3 | `data/accuracy-val3.json` | 293 | **v4 did not pass:** 2.52% against 2.50% for v3, although 85% of its estimates were within 10% against 73%. Cause: the onchain price of SOL it used to bring pool figures up to date lagged the market by up to 3% |
| 4 | `data/accuracy-val4.json` | 337 | **v5 passed:** 1.13% against 2.60% for v3 (best single order: 1.23% against 3.00%). Weak spot: $4.5 billion given to three unsellable positions in pools of worthless tokens paired with each other |
| 5 | `data/accuracy-val5.json` | 362 | **v6 passed, as a tie:** 0.90% like v5 (v3 2.26%), because no quiet position there was above its new $5,000 limit. Weak spot, found outside the sample: two tokens paired with each other in a pool that did trade, valued at $62 million each |
| 6 | `data/accuracy-val6.json` | 302 | **v7 passed, as a tie:** 0.98% like v6 (v3 2.89%); 144 positions had a pool against a token without a market price and its new rule changed none of them. Weak spot: the $5,000 limit on quiet tokens cut a position that sold for $41,372 |
| 7 | `data/accuracy-val7.json` | 344 | **v8 passed, as a tie:** 0.96% like v7 (v3 3.08%); no quiet position there was estimated above $5,000, so its exception changed nothing. Weak spot: every token quiet for more than 30 days counted as $0, although 19 such positions sold (for $927; 21 for $11,524 in the sixth sample) |
| 8 | `data/accuracy-val8.json` | 257 | **v9 passed:** 0.89% against 1.05% for v8 (v3 3.32%), and the long-quiet positions it was made for came out as its rule asked, most of them in one address (below). Weak spot: pump.fun bonding curves read as ordinary pools |
| **9** | `data/accuracy.json` | 207 in 90 wallets, 185 tokens | **v10 passed**, see below. Collected on 6 Dec 2026 after v10 was frozen, skipping the 753 wallets and 2,407 tokens of every earlier sample. 190 positions were quoted, 16 had no route, 1 failed to quote |

The samples the first three versions were designed on are `data/accuracy-run1.json` (201 positions), `data/accuracy-dev.json` (204) and `data/accuracy-dev2.json` (450).

A first collection for the seventh round (`data/accuracy-val7a.json`) ended after 13 positions in 10 wallets. The collector asked CoinGecko's `top_holders` without the `holders` parameter, which returns ten holders, so asking for more holders per token had added nothing since the fifth round, and the holders ranked 2 to 10 of the day's trending tokens had no unseen tokens left. The collector now sends the parameter (ranks 2 to 31 from the seventh round on); the model was not touched. On those 13 positions v7 and v8 give the same estimates (median error 1.4%, paper value 9.0%). They are excluded from the seventh sample and shown apart on the page.

The rule for the eighth round, set before its sample was collected. v9 is v8 with one change: a token whose largest pool last traded more than 30 days before is no longer counted as $0 outright. So the rule looks at those positions only (among a wallet's 40 largest, with a known outcome: the best single order, or $0 when no size had a route) and asks for at least 20 of them. v9 replaces v8 only if (1) the sum of \|estimate − outcome\| over them is lower than v8's, (2) those it values that did sell have a median error of at most 10%, (3) what it gives to those nothing could be sold of is less than half of what it recovers (the smaller of estimate and outcome, summed), and no estimate changes anywhere else. Had it failed, the app would have gone back to v8 and the result would have been published as it was.

That sample (`data/accuracy-val8.json`) has 23 such positions; 22 sold, for $10,730 in all. v8 counts every one as $0 and is off by $10,730; v9 values 21 of them and is off by $307. The 20 it values that sold are a median 1.2% from the estimate (16 within 10%). The one that could not be sold gets $19, against $10,482 recovered. No other estimate changed. v9 passed on all counts.

Two things qualify that result. The dollar figures rest mostly on one address: 7 of the 23 positions belong to `3tod4e…`, and they sold for $10,107 of the $10,730. Without it 16 positions in 13 wallets remain, fewer than the 20 the rule asked for; on them v8 is off by $623 and v9 by $230, the 13 it values that sold are a median 2.0% away (9 within 10%), and $19 goes to what could not be sold against $434 recovered. And the rule was picked from 24 variants on the opened samples, where it values 124 of 214 such positions (104 that sold, at a median 2.3% from the estimate, 71 within 10%) and gives $517 to 20 that could not be sold. For every other position this round is a fifth measurement of v5's formulas on wallets they had not seen: v5 to v8 give the same estimates here (1.05%, after 1.13%, 0.90%, 0.98% and 0.96% in rounds four to seven), and v9, which also values the long-quiet positions, is at 0.89%.

The rule for the ninth round, set before its sample was collected. v10 is v9 with one change, the reading of pump.fun bonding curves, so the rule looks at the positions whose estimate that changes (among a wallet's 40 largest, with a known outcome) and asks for at least 20 of them. v10 replaces v9 only if (1) among those that sold its median error is lower than v9's, (2) it is the closer of the two for more than half of them, (3) what it gives to those nothing could be sold of is at most 110% of what v9 gives them, and (4) on the whole sample its median error against the full-balance quote and against the best single order is no higher than v9's and its share within 10% no lower. Had it failed, the app would have gone back to v9 and the result would have been published as it was.

The sample has 26 such positions in 22 wallets, and all 26 sold. Their median error against the best single order is 1.07% for v9 and 0.56% for v10 (24 within 10% for both, 18 against 20 within 2%); v10 is the closer one for 18 and the farther one for 8. On the whole sample v9 scores 1.20% against the full-balance quote and 1.23% against the best single order, v10 1.06% and 1.19%, and 82.6% of the estimates are within 10% for both. v10 passed on all counts.

Four things qualify that result. The gain is small in dollars: the 26 positions are worth $10 to $3,700 and most estimates move by less than a dollar. None of the 26 was unsellable, so condition (3) was not put to the test. The three parts of the rule did not carry it equally: reading live curves through their virtual reserves changes 11 positions (median error 0.98% to 0.15%, closer for 9), setting other coins' curves aside changes 15 (1.40% to 0.95%, closer for 9, farther for 6), and setting completed curves aside changes none by itself, here or in the eighth sample (51 positions have one, and v9 already left it out as a pool without trades), so that part rests on the two positions of the opened samples it was made for. And the rule was chosen among variants on those seven samples, where it changes 347 estimates with an outcome (the 333 that sold: 1.42% to 0.70%, closer for 237, farther for 96). No wallet dominates this time: the one with the most of the 26 positions has 3, and without it the median goes from 0.98% to 0.56%. The sample as a whole is harder than the eighth, where the same model scores 0.78%: its quiet tokens are further off (below). The model was not changed after these results came in.

One of the 90 sampled holders is not a wallet. `WLHv2U…JVVh` is the account that holds the tokens of Raydium LaunchLab's launch pools, and each of its 10 positions is exactly the balance a pool reports: the pool's own unsold tokens, $20 billion on paper. Three of them still got a quote for the full balance, for $5.5 million in all, where the tokens' pools report $10,067 on their other side, and two more for 3% of the balance ($9.8 million and $2.3 million): quotes no pool here could pay. The model counts the ten at $2,447 in all. They are kept in every figure, because the positions of a sample are fixed before they are quoted: three errors of −100%, a position "counted as $0" that sold for $1.15 million, and the billions in the paper-value column below. Without that address the sample has 187 quoted positions, a median error of 0.99% for v10 and 1.18% for v9, and 84.0% within 10% for both.

| Ninth validation sample | Paper value | Model v1 | Model v2 | Model v3 | Model v4 | Model v5 | Model v6 | Model v7 | Model v8 | Model v9 | Model v10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Median error against the quote | 11.2% | 5.8% | 6.0% | 2.7% | 1.2% | 1.3% | 1.3% | 1.3% | 1.3% | 1.2% | **1.1%** |
| Median signed error (bias) | +10.9% | +3.2% | −1.7% | +0.5% | −0.6% | +0.1% | +0.1% | +0.1% | +0.1% | +0.2% | **+0.1%** |
| Within 10% of the quote | 46% | 64% | 60% | 72% | 78% | 79% | 79% | 79% | 79% | 83% | **83%** |
| Within 20% of the quote | 66% | 74% | 66% | 77% | 81% | 83% | 83% | 83% | 83% | 87% | **87%** |
| 90th percentile of the error | 81% | 62% | 100% | 100% | 100% | 100% | 100% | 100% | 100% | 29% | **29%** |
| Positions whose pools traded in 24h (134), median error | 7.3% | 3.5% | 2.5% | 1.2% | 1.0% | 0.7% | 0.7% | 0.7% | 0.7% | 0.7% | **0.7%** |
| Positions with no trades in 24h that Jupiter still quoted (56), median error | 27.8% | 22.9% | 100.0% | 89.6% | 89.2% | 24.2% | 24.2% | 24.2% | 24.2% | 7.2% | **7.2%** |
| Main pool is constant-product (171), median error | 11.2% | 5.7% | 5.5% | 2.4% | 1.2% | 1.2% | 1.2% | 1.2% | 1.2% | 1.1% | **0.8%** |
| Main pool is concentrated liquidity (19), median error | 13.5% | 9.1% | 8.9% | 8.9% | 5.1% | 8.9% | 8.9% | 8.9% | 8.9% | 4.5% | **4.5%** |
| Positions worth 5% to 20% of pool depth (58), median error | 11.3% | 5.2% | 4.2% | 2.2% | 1.2% | 1.3% | 1.3% | 1.3% | 1.3% | 1.3% | **1.2%** |
| Positions worth 20% to 100% of pool depth (14), median error | 49.0% | 9.9% | 8.3% | 5.0% | 2.5% | 4.2% | 4.2% | 4.2% | 4.2% | 4.2% | **4.2%** |
| Positions larger than the pool depth (6), median error | 139.0% | 27.1% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | **100.0%** |
| Quoted positions counted as $0 | none | 0 | 56 ($5,525,667) | 23 ($1,152,722) | 23 ($1,152,722) | 15 ($1,152,535) | 15 ($1,152,535) | 15 ($1,152,535) | 15 ($1,152,535) | 5 ($1,151,221) | **5 ($1,151,221)** |
| Value given to the 16 positions with no route for the full balance | $19,978,958,031 | $6,557,260,960 | $3,489 | $6,022 | $5,329 | $5,397 | $5,397 | $5,397 | $5,397 | $5,440 | **$5,441** |

Model v4 is replayed with the onchain prices recorded at the same time, which is what it read: during this sample the onchain price of SOL stayed within 1% of the market's, so v4 lands near v5 where pools traded; it values quiet tokens for 14 days only.

| Against the best single order | Paper value | Model v1 | Model v2 | Model v3 | Model v4 | Model v5 | Model v6 | Model v7 | Model v8 | Model v9 | Model v10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Every position something could be sold of (195), median error | 11.4% | 5.9% | 6.2% | 2.8% | 1.3% | 1.4% | 1.4% | 1.4% | 1.4% | 1.2% | **1.2%** |
| Within 10% | 45% | 62% | 58% | 70% | 76% | 77% | 77% | 77% | 77% | 81% | **81%** |
| Positions whose parts were quoted (47), median error | 87.4% | 61.9% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 100.0% | 21.1% | **21.1%** |
| Value given to the 11 positions nothing could be sold of | $10,766,532,039 | $3,569,492,549 | $189 | $307 | $237 | $293 | $293 | $293 | $293 | $293 | **$293** |

Parts of the balance (50%, 25%, 10%, 3%) were quoted for the 58 positions whose full-balance quote had no route or paid under 75% of paper value. 5 of the 16 positions without a full-size route sold in part; 11 sold nothing at any size.

Where the current model is still weak, from this sample and three earlier ones:

- **Quiet tokens.** The 56 quoted positions whose pools had no trades in 24 hours have a median error of 7.2% (v8 24.2%, v3 89.6%), and 30 are within 10%. In the eighth sample the same group was at 2.1%, so this figure depends on what a sample holds. The 51 the model valued are off by a median 5.9%: 41 whose largest pool traded within 30 days (7.0%, 23 within 10%) and 10 a holder confirmed (2.0%, 7 within 10%). Of the 5 counted as $0, one is the pool authority's; the other four sold for $580 in all: a token quiet for 482 days ($484) and three Raydium tokens quiet for 36 to 47 days that no holder confirmed ($21 to $43).
- **Quiet pump.fun curves, and curves against another coin.** v10 is right about curves that trade (the 9 quoted positions whose only counted pool is a curve against SOL: 1.0% to 0.1%). It does not help when a curve has stopped trading. A position on a curve against SOL that had not traded for a day was estimated at $44 and only a tenth of it sold, for $4.52. Three positions on curves priced in another coin, quiet for 11 to 25 days, were estimated at $18.51, $19.19 and $68.39 and nothing of them could be sold.
- **Concentrated-liquidity pools.** The 19 quoted positions whose main pool is concentrated have a median error of 4.5% (paper value 13.5%; 0.9% in the eighth sample). Two positions of one token with 14 pools, most of them Raydium CLMM pools without trades, were estimated at $1,714 and $2,581; the first sold for $479, the second had no route and sold for $481 a quarter at a time.
- **Positions worth 20% to 100% of the pool depth** (14): 4.2% median error, 71% within 10%. Paper value is off by 49.0% there. Of the six positions larger than the pool depth, three are the pool authority's.
- **Positions whose full-balance quote failed or paid under 75% of paper value** (47 with a part that sold): 21.1% median error against the best single order. Without the pool authority's five, 42 positions at 12.9%, where v8 is at 45.1%. These are the positions where a quote decides.
- **Unsellable positions.** Of the 11 positions nothing could be sold of, five are the pool authority's ($31 in all). The model valued five of the other six, at $261 in total: a Meteora position whose pool traded once in 24 hours ($139), a quiet token whose pool had traded within 30 days ($16), and the three quiet curves above.
- **The largest misses in dollars** among real wallets: an Orca position estimated at $11,179 sold for $9,695 (15% too high); a quiet token whose largest pool, a Raydium pool against another long-tail token, had traded two days before was estimated at $767 and sold for $50.
- **The rules added in v6, v7 and v8 were not exercised here.** v5 to v8 give the same estimate for every position of this sample: no quiet position was estimated above $5,000, and although 104 of the 207 positions have a pool against a token without a market price, the rule for unpriced pairs changes none.
- **Very large positions.** In the sixth sample a $2.6 million position spread over 20 pools was estimated at $379,169, the sum of what those pools hold on the other side; the full balance and half of it had no route, and the best of the smaller orders paid $75,831. A $688,341 position whose only active pool is on Byreal was estimated at $36,274 and had no Jupiter route at any size. The eighth study tried capping such positions by their largest pools, and telling unroutable DEXes apart; neither gave a rule (`docs/data-check.md`). The live quote catches both; the estimate does not.
- **What the model cannot see.** In the fourth sample two positions of a lending receipt token with $4.9M and $1.2M of paper value were estimated at about $10,000 from their small pool and sold at par through redemption (Jupiter Lend). Tokens that are redeemed or quoted by market makers are worth more than their pools show; only the live quote finds that. And the sampling takes top holders, so program accounts get in, as in this round: what they "hold" is not a position anyone can sell.

To refresh the validation sample, start the app and run `HOLDERS_PER_TOKEN=30 npm run accuracy -- <appUrl>`; by default it excludes the twelve earlier files. The first three rounds took holders ranked 2 to 5 of each token, the fourth 2 to 9, the fifth and sixth 2 to 10, the seventh, eighth and ninth 2 to 31. The collector also records the 40 largest holders of every token whose pools had no trades in 24 hours, before the quote, so the rule for long-quiet tokens can be replayed. CoinGecko returns at most 40 holders per token on Solana, so a later sample also needs a day with other trending tokens. Any further change to the model would need a new validation sample to keep the page's claim true.

**Assumptions and limits**

- The rule for pump.fun curves uses pump.fun's constants as they are today (30 SOL and 279.9 million tokens of virtual reserves, a 1.25% fee) and applies only to curves against SOL. A curve against another coin, and the curves of other launchpads, are read as ordinary pools.
- The swap fee is measured from the trades of a token's main pool for the 40 largest tokens (pools in the study charged 0.01% to 3.6%). Without trades to measure it from, for quiet tokens and for tokens beyond rank 40, it is assumed to be 0.3%. Jupiter quotes include Jupiter's own 10 bps fee; the model does not.
- Concentrated-liquidity pools (Orca Whirlpool, Raydium CLMM, Meteora DLMM) follow the constant-product curve only near their current price. The depth fitted from trades describes that neighbourhood: a sale large enough to leave the range, or a pool with fewer than 20 usable swap pairs in 24 hours (then the old 1.6× rule applies and the token is marked Low confidence), is estimated less well.
- The trade fit reads up to 300 swaps of the last 24 hours per pool, for at most two pools per token. On a cold load of a wallet with 40 tokens some of those lookups can miss the 4.3 s budget; the report then shows estimates without them, says so, and refreshes itself a few seconds later.
- A pool's dollar figures are brought up to date with the price of its other token only. If the token itself has moved since the pool last traded, nothing in pool data shows it.
- A token whose pools all had no trades in 24 hours is valued from balances no trade has tested. Within 30 days of the last trade every pool counts: in the validation sample those 58 quoted positions had a median error of 2.6%, 41 of them within 10%. Above $5,000 such a token is believed only as far as its pools hold SOL, USDC, USDT or priced tokens; such a pool can have been emptied since its last trade, which did not happen to a large position within 30 days in the samples.
- Past 30 days a pool counts only when one of the token's 40 largest holders holds what it reports, and only up to $5,000 for the token. A pool whose tokens sit beyond the 40th holder, a concentrated-liquidity pool, a pool against anything but SOL, USDC and USDT, and a position worth more than $5,000 are all left out or cut: in the samples this was designed on, 30 of 134 long-quiet positions that sold stay at $0, one of them sold for $19,029. A holder that happens to hold exactly a pool's reported balance would confirm a pool that is not its own; the 0.01% tolerance makes that unlikely, not impossible. The validation result for this rule rests mostly on one address (above). The live quote corrects all of this for up to 20 tokens per wallet.
- The rule for pools paired with unpriced tokens is a guard written for one case, not a measure of depth. A real token that trades almost only against a token without a market listing (more than 3 × its priced side, and above $5,000) would be undervalued; none of the 2,470 positions sampled before v8 was. A fictitious pool paired with a token that does have a market price is not caught.
- The model sees AMM pools only. Tokens that mostly trade through market makers or redemption (large caps, liquid staking tokens, LP tokens) can sell for more than the estimate; the live quote covers the 10 largest positions and up to 5 more that carry at least 1% of the wallet's exit value.
- The best single order looks at four sizes (50%, 25%, 10%, 3%), for every position without a route and for at most 3 positions with a poor quote per wallet. The real optimum can sit between them, and what the rest of the balance sells for afterwards is not estimated. "No route at any size" is decided by the 3% quote alone: a position that only sells below 3% of its balance is counted as $0.
- A report that is still loading pool data (marked partial, refreshed automatically) values the tokens it is waiting for from the wallet-level reserve alone. For a wallet full of worthless tokens with fictitious reserves that first number can be far too high for a few seconds.
- The pools endpoint returns at most 20 pools and cannot be sorted by liquidity, so level 2 can undercount tokens with many pools.
- `total_reserve_in_usd` is read as the token's own side of its pools: it was half the reserves of the pools that traded for most tokens (`docs/data-check.md`). For the minority where it is closer to the full pool reserve, level 1 is optimistic.
- Liquidity events cover PumpSwap and Meteora DAMM v2 only, from May 2026; other pools show "Not covered".
- PnL comes from CoinGecko's trade history for the wallet; tokens received without a trade have no PnL.
- Nothing here is financial advice. The app shows numbers and assumptions only.

## Built during the hackathon

This is a new public repository created for the Long Tail hackathon. All code was written from 1 December 2026 onward; the first commit is from 2 December 2026.

## Attribution and license

Data by [CoinGecko API](https://www.coingecko.com/en/api/?utm_source=exitvalue&utm_medium=referral). Live quotes and swap execution by [Jupiter](https://jup.ag). Exit Value is not affiliated with or endorsed by CoinGecko or Jupiter.

MIT License, see [LICENSE](LICENSE).
