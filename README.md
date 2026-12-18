# ForeverCraft

Static auction-house trend and craft-profit analyzer for **World of Warcraft: Forever**. An hourly GitHub Actions job downloads the live Blizzard snapshot, keeps a rolling 30-day history, and publishes a GitHub Pages site. The browser does the screener, recipe deep-dive, and shopping list math. Nothing in the site holds an API key.

When a tracked item has no saved prices yet, the job backfills 14 days from [Umbral Market](https://umbralmarket.com/forever)'s bulk daily history (`User-Agent: ForeverCraft/1.0`). Live Blizzard hours already stored for that item are left as they are. If the bulk feed is unavailable, the job falls back to per-item history.

## Local preview

Requires Node.js 22.

```bash
npm install
npm run dev
```

Open http://127.0.0.1:5173. The page loads `client/public/data/screener.json` and fetches a recipe file only when you open that recipe.

## Data job

Put Battle.net credentials in the environment, or in a local `.env` that is not committed:

```bash
BLIZZARD_CLIENT_ID=...
BLIZZARD_CLIENT_SECRET=...
npm run data
```

That writes `data/history/{region}-{ruleset}-{house}.json` and precomputes `client/public/data/{market}/screener.json` plus one JSON file per recipe. The default house is **US / PvP / Alliance**. `npm run publish` rebuilds those files from history already on disk.

If `data/recipes-catalog.json` is missing, or its `syncedAt` is older than 7 days, the same job rebuilds it first (`npm run recipes` does only that step). It reads Blizzard's Forever profession API for Alchemy, Blacksmithing, Cooking, Enchanting, Engineering, Leatherworking, and Tailoring, keeps tradeable recipes at skill 200 and above, and merges `data/forever-recipes-seed.json` on top so vendor prices, cooldowns, and Forever-only recipes stay.

On GitHub, store the same two names as repository secrets. `.github/workflows/update-and-deploy.yml` runs at minute 17 of every hour, on manual **Run workflow**, and on pushes to `main`. It commits updated history with `[skip ci]` and deploys `client/dist` to GitHub Pages.

## Views

- **Opportunity Screener** ranks crafted items by live profit and by the best buy window versus the best sell window.
- **Recipe deep-dive** opens from a screener row: dual-overlay trend, 7×24 buy and sell heatmaps, and the reagent breakdown.
- **Shopping list** is stored in this browser's `localStorage`, with one-click Auctionator copy and a CSV download.
