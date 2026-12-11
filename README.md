# Clearline

A Telegram mini app where customers deposit crypto into a managed trading account and see their **real** balance and results. It comes with an admin panel where you record deposits, withdrawals and the account's actual value.

The name "Clearline" is a placeholder. You can change it in the admin panel under Settings.

## What's in it

**Customer app** (opens inside Telegram):
- **Home:** balance, profit or loss, return %, amounts deposited and withdrawn, and the fund's real performance chart (7 day, 30 day, all time).
- **Quick links:** Learn, Support, Community, How to start.
- **Wallet:** deposit (choose coin and network, copy the address, paste the transaction ID) and withdraw (amount or everything, plus a wallet address).
- **Activity:** every deposit and withdrawal with its status.
- **Learn:** plain-language FAQ, including the risks.
- **Profile:** account details, units held and the current unit price.

**Admin panel** at `/admin`:
- Fund overview: account value, unit price, units issued, all-time return.
- **Record account value:** enter the real total value of the trading account. Every balance updates from this number.
- Pending deposits: confirm with the amount actually received, or reject.
- Pending withdrawals: mark as paid with the payout transaction ID, or reject.
- Customer list with balances and profit or loss.
- Ledger: every money event in order, so every balance can be traced.
- Settings: app name, support and community links, deposit addresses.

## How balances work (in plain words)

All customer money sits in one trading account, split into equal shares called **units**.

1. A new deposit buys units at the current unit price (it starts at $1.00).
2. When you record a new account value, the unit price changes. Everyone's balance moves by the same percentage.
3. A withdrawal sells units back at the current price.

So someone who joins late doesn't get earlier profits, and nobody is shielded from losses. The app never makes up a return. Numbers only change when you record a real deposit, withdrawal or account value.

**What this app deliberately leaves out:** fixed or promised returns, daily % "income plans", profit calculators showing future earnings, referral rewards, token sales and "claim profit" buttons. Those features are the hallmarks of schemes that collapse and get operators prosecuted.

## Important: licensing and legal

Taking other people's money to trade on their behalf is a regulated activity in most countries (for example as investment management, a collective investment scheme, or a crypto asset service provider). Before you accept a single customer deposit:

- Talk to a lawyer or financial regulator in the country where you operate **and** where your customers live.
- Expect to need a license, know-your-customer (KYC) checks, anti-money-laundering (AML) procedures, proper customer agreements and risk disclosures.
- Keep customer money separate from your own and keep records (the ledger in this app helps, but is not a substitute for proper accounts).

Running this without the right license can be a serious offence. Until you have legal advice, use it only with your own money or as a demo.

## Running it on your computer (to try it out)

You need [Node.js](https://nodejs.org) version 22.13 or newer.

```bash
npm install
cp .env.example .env      # then open .env and fill in the values
npm run dev               # starts in test mode
```

Then open:
- Customer app: http://localhost:3000/?dev=1001 (the number is a fake test user)
- Admin panel: http://localhost:3000/admin (log in with `ADMIN_PASSWORD` from `.env`)

Test mode (`DEV_MODE=1`) lets you open the app in a normal browser without Telegram. **Never** turn it on for real customers.

Run the automated checks with `npm test`.

## Putting it live on Telegram

The easiest host is [Render](https://render.com), because this repo includes a `render.yaml` that sets everything up:

1. In Telegram, message **@BotFather**, send `/newbot`, and follow the steps. Copy the token it gives you.
2. Sign up at render.com with your GitHub account. Click **New → Blueprint**, pick this repo, paste the bot token into `BOT_TOKEN`, choose an `ADMIN_PASSWORD`, and click **Apply**. After a few minutes Render shows your address, like `https://clearline-xxxx.onrender.com`.
3. Back in @BotFather, send `/mybots`, pick your bot, then **Bot Settings → Configure Mini App → Enable**, and paste your Render address.
4. Open `your-address/admin`, log in, and add your deposit addresses and support link under Settings.

Other hosts work too:

1. In Telegram, message **@BotFather**, send `/newbot`, and follow the steps. Copy the token it gives you into `BOT_TOKEN` in `.env`.
2. Host the app somewhere with an `https://` address (for example Render, Railway, Fly.io or a small VPS). Set the same values from `.env` there, with `DEV_MODE=0`. Make sure the database file (`DB_PATH`) is on storage that survives restarts, and back it up.
3. In @BotFather, send `/mybots`, pick your bot, then **Bot Settings → Configure Mini App** (or **Menu Button**), and paste your https address.
4. Open the admin panel, add your deposit addresses and support link under Settings.

## Files

| Path | What it does |
| --- | --- |
| `server.js` | Starts the app and reads settings from `.env` |
| `src/app.js` | The web server and all API routes |
| `src/fund.js` | Balance and unit-price math |
| `src/auth.js` | Checks that customers really come from Telegram; admin login |
| `src/db.js` | Database tables (SQLite, a single file) |
| `public/` | The customer app and admin panel pages |
| `test/` | Automated checks |
