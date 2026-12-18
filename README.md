# ForeverCraft

Static auction-house trend and craft-profit analyzer for **World of Warcraft: Forever**. An hourly GitHub Actions job downloads the live Blizzard snapshot, keeps a rolling 30-day history, and publishes a GitHub Pages site. The browser does the screener, recipe deep-dive, and shopping list math. Nothing in the site holds an API key.

The first time a market history file is empty, the job backfills 14 days from [Umbral Market](https://umbralmarket.com/forever)'s public API (`User-Agent: ForeverCraft/1.0`). Umbral currently allows `24h`, `7d`, `30d`, and `all`. If `period=14d` is rejected, the job stores 7 days of hourly prices and daily prices through day 14.

## Local preview

Requires Node.js 22.

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. The page reads `client/public/data/app.json`.

## Data job

Put Battle.net credentials in the environment, or in a local `.env` that is not committed:

```bash
BLIZZARD_CLIENT_ID=...
BLIZZARD_CLIENT_SECRET=...
npm run data
```

That writes `data/history/{region}-{ruleset}-{house}.json` and refreshes `client/public/data/app.json`. The default house is **US / PvP / Alliance**.

On GitHub, store the same two names as repository secrets. `.github/workflows/update-and-deploy.yml` runs at minute 17 of every hour, on manual **Run workflow**, and on pushes to `main`. It commits updated history with `[skip ci]` and deploys `client/dist` to GitHub Pages.

## Views

- **Opportunity Screener** ranks crafted items by live profit and by the best buy window versus the best sell window.
- **Recipe deep-dive** opens from a screener row: dual-overlay trend, 7×24 buy and sell heatmaps, and the reagent breakdown.
- **Shopping list** is stored in this browser's `localStorage`, with one-click Auctionator copy and a CSV download.
