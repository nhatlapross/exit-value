# Submission kit (T10–T12)

Everything the project owner does by hand: deploy, the mainnet test sale, the video and the submission. The agent does not deploy, push, sign or submit.

## 1. Publish the repo

```bash
gh repo create exit-value --public --source=. --push
# or: create an empty public repo on GitHub, then
git remote add origin git@github.com:<you>/exit-value.git && git push -u origin main
```

Before pushing, run `npm run build && npm run check-secrets`. It must print "No secrets found."

## 2. Deploy on Vercel

1. vercel.com → Add New → Project → import the GitHub repo. Framework preset: Next.js (auto).
2. Environment variables (Production): `COINGECKO_API_KEY`, `JUPITER_API_KEY` (optional), `SOLANA_RPC_URL`, `NEXT_PUBLIC_SAMPLE_WALLETS` (copy from `.env.example`), `NEXT_PUBLIC_SITE_URL=https://<your-domain>`.
3. Deploy. Then in an incognito window open the home page and each of the three sample wallets.
4. Paste a `/w/<address>` link into X or Telegram and check the preview shows the two numbers.
5. Put the URL in the README (`TODO: Vercel URL`).

## 3. Mainnet test sale (F6 acceptance)

Use a separate wallet holding a few dollars of a long-tail token plus ~0.01 SOL for fees.

1. Open `/w/<your wallet>`, click Select Wallet, connect Phantom or Solflare.
2. Click **Plan exit** on the token, set the slider, click **Review sale**.
3. Check the token, amount, **minimum USDC received** and slippage, then **Sign and send**.
4. Copy the Solscan link shown after "Sale confirmed". Keep it for the video and README.

If it fails, the panel shows Jupiter's error and code (for example insufficient SOL for fees).

## 4. Video script (max 3:00, real data only)

Ready-made images are in `public/brand/`: `cover-1920x1080.png` for the video's opening frame and thumbnail, `avatar-1024.png` for the project picture on the submission form, `banner-1500x500.png` for a profile header. Their figures come from the dated sample in `data/landing-sample.json`; if you re-record that sample, run `npm run brand` again.

Record at 1440×900 with the main sample wallet `HhmZp65YmWSddyumkFcHDzaykYKCDeLMTSwJqnw9sbtH` and your test wallet. Numbers change with the market; read them off the screen.

The day you record, open all three sample wallets first. Holders trade: a sample can turn into dust or pick up a token with an offensive name, and that name would be in the video. If one has gone bad, find a replacement with `npm run script scripts/find-demo-wallets.ts <app url>`, read its token names, and update `NEXT_PUBLIC_SAMPLE_WALLETS` (locally and in Vercel, then redeploy).

| Time | Screen | Say |
| --- | --- | --- |
| 0:00–0:20 | Landing page: hold two seconds on the headline while the 3D printer feeds the top of the receipt, then scroll steadily until the red stamp lands, keep going while the receipt comes up to fill the screen and is cut down to its totals, and stop when the tape of real quotes has unrolled and runs for a second (record in a browser with hardware acceleration on, so the printer runs smoothly) | "Your wallet shows one number. For long-tail tokens, the pools can't pay that price. This is a real wallet: watch its total drop as each token is priced at what its pools can pay. Exit Value shows what you can actually sell for." |
| 0:20–1:00 | Click **Open the live report** under the receipt (the same sample wallet). Two numbers appear; scroll the token table | "Paper value is CoinGecko's value_usd. Exit value uses pool depth from CoinGecko and live Jupiter quotes. Read the two numbers and the haircut off the screen, then the biggest token's. It also holds tokenized stocks, flagged Freezable." |
| 1:00–1:40 | Estimate vs live quote table; point at the fine print under it | "Is the model right? For the ten largest positions we ask Jupiter for a real quote to sell the whole balance. The median error is shown here, per token and overall, with nothing hidden." Then open **/accuracy** (link under the table): "And across many wallets. Eight rounds of testing showed where the model could be closer; each time we changed it, froze it, and measured it again on wallets it had never seen. In the ninth round, on 190 quoted positions, the estimate from CoinGecko pool, trade and holder data is off by a median of about 1%, paper value by about 11%, and the page lists where it still misses." |
| 1:40–2:15 | Open the second sample wallet `CHUPgn…`, expand GIGA (**Liquidity removed**); show days to exit | "Risk: CoinGecko liquidity events show liquidity was pulled from this pool this week, with each transaction linked. Days to exit tells you how long selling at 10% of daily volume takes." |
| 2:15–2:45 | Your wallet: connect, Plan exit, slider, review, sign, Solscan | "Connected to my own wallet: sell now, or sell gradually as a range, since splitting doesn't create liquidity. I see the minimum USDC before I sign, sign in Phantom, and here it is on Solscan. For the other days the plan gives calendar reminders and a Blink that sells that day's tranche." |
| 2:45–3:00 | README "How CoinGecko API is used" table, then the live URL | "Balances, pools, what each pool holds, liquidity events and PnL all come from CoinGecko's API; quotes and execution from Jupiter. Try it at <URL>." |

## 5. Checklist before submitting (by 20:00 on 15 Dec, Vietnam time)

- [ ] Public app opens in incognito with all three sample wallets
- [ ] Repo is public; `npm run check-secrets` passes; no key in code or git history
- [ ] README has "How Coingecko API is used" and "How Solana is used" (done)
- [ ] `.env.example` and 2–4 screenshots in the README (done)
- [ ] Video under 3 minutes on YouTube, Loom or X, viewable by anyone with the link
- [ ] "Data by CoinGecko API" on every screen with data (home, report header and footer, share image)
- [ ] Optional: collect a fresh validation sample with `npm run accuracy -- <app url>` within a day or two of submitting (it excludes the development samples by default), update the validation table in the README from `npm run script scripts/accuracy-report.ts data/accuracy.json`, commit `data/accuracy.json`, redeploy. Do not change the model after looking at it: the /accuracy page says the model was not changed after the results came in. If the model does change, the current `data/accuracy.json` becomes a development sample (move it aside, add it to `DEVELOPMENT_FILES` in `scripts/accuracy-run.ts`) and a new validation sample is needed. That has happened seven times: `data/accuracy-val1.json` to `data/accuracy-val7.json` are the validation samples of the first seven rounds. A new sample needs `HOLDERS_PER_TOKEN=30` (at most 39) in front of the command, and a day with other trending tokens than 5 Dec 2026, to find wallets and tokens no earlier sample used; a run that stops after a handful of wallets has run out of them
- [ ] Every number in the video is live data
- [ ] Submitted to **Trading & Financial Markets** only, on Superteam Earn
- [ ] Rotate the CoinGecko key that appeared in a screenshot during development, and update Vercel
