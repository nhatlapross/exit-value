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

Record at 1440×900 with the main sample wallet `2EJPiGHWCddwUnoWoRHD3dfycjQwDV9iQceshn2HDpht` and your test wallet. Numbers change with the market; read them off the screen.

| Time | Screen | Say |
| --- | --- | --- |
| 0:00–0:20 | Home page | "Your wallet shows one number. For long-tail tokens, the pools can't pay that price. Exit Value shows what you can actually sell for." |
| 0:20–1:00 | Paste the sample wallet. Two numbers appear; scroll the token table | "Paper value is CoinGecko's value_usd. Exit value uses pool depth from CoinGecko and live Jupiter quotes. This wallet loses about a fifth on exit. Its biggest token, mihao, loses a quarter." |
| 1:00–1:40 | Estimate vs live quote table; hover the ? | "Is the model right? For the ten largest positions we ask Jupiter for a real quote to sell the whole balance. The median error is shown here, per token and overall, and we never tune the formula to match." |
| 1:40–2:15 | Open the small wallet `HUXT7m…`, expand a token with **Liquidity removed**; show days to exit | "Risk: CoinGecko liquidity events show liquidity was pulled from this pool this week, with each transaction linked. Days to exit tells you how long selling at 10% of daily volume takes." |
| 2:15–2:45 | Your wallet: connect, Plan exit, slider, review, sign, Solscan | "Connected to my own wallet: sell now, or sell gradually as a range, since splitting doesn't create liquidity. I see the minimum USDC before I sign, sign in Phantom, and here it is on Solscan." |
| 2:45–3:00 | README "How CoinGecko API is used" table, then the live URL | "Balances, pools, liquidity events and PnL all come from CoinGecko's API; quotes and execution from Jupiter. Try it at <URL>." |

## 5. Checklist before submitting (by 20:00 on 15 Dec, Vietnam time)

- [ ] Public app opens in incognito with all three sample wallets
- [ ] Repo is public; `npm run check-secrets` passes; no key in code or git history
- [ ] README has "How Coingecko API is used" and "How Solana is used" (done)
- [ ] `.env.example` and 2–4 screenshots in the README (done)
- [ ] Video under 3 minutes on YouTube, Loom or X, viewable by anyone with the link
- [ ] "Data by CoinGecko API" on every screen with data (home, report header and footer, share image)
- [ ] Every number in the video is live data
- [ ] Submitted to **Trading & Financial Markets** only, on Superteam Earn
- [ ] Rotate the CoinGecko key that appeared in a screenshot during development, and update Vercel
