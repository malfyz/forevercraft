import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aggregateListings, factionFromHouseName, publishMarket, rulesetLabel, SERVER_TIME_ZONES, type AppBundle, type BundleItem, type BundleRecipe, type BundleSeries, type HistoryFile, type Listing, type PublishedMarket, type ScreenerFile } from '@forevercraft/shared';
import { catalogFile, ensureCatalog } from './sync-recipes.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const historyDir = path.join(root, 'data', 'history');
const publicData = path.join(root, 'client', 'public', 'data');
const USER_AGENT = 'ForeverCraft/1.0';
const DAY_MS = 86_400_000;
const KEEP_MS = 30 * DAY_MS;
const CONCURRENCY = 4;
const START_GAP_MS = 500;

interface Catalog {
  items: Map<number, BundleItem>;
  recipes: BundleRecipe[];
  tracked: number[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function loadCatalog(): Catalog {
  if (!fs.existsSync(catalogFile)) throw new Error('Recipe catalog is missing. Run npm run recipes first.');
  const raw = JSON.parse(fs.readFileSync(catalogFile, 'utf8')) as { items?: unknown[]; recipes?: unknown[] };
  const items = new Map<number, BundleItem>();
  for (const entry of raw.items ?? []) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const itemId = num(entry.itemId);
    if (!itemId) continue;
    items.set(itemId, {
      name: entry.name,
      quality: num(entry.quality, 1),
      vendor: entry.vendorPriceCopper == null ? null : num(entry.vendorPriceCopper),
      isVendor: entry.isVendorItem === true,
    });
  }
  const recipes: BundleRecipe[] = [];
  for (const entry of raw.recipes ?? []) {
    if (!isRecord(entry) || typeof entry.name !== 'string') continue;
    const recipeId = num(entry.recipeId);
    const outputItemId = num(entry.outputItemId);
    if (!recipeId || !outputItemId) continue;
    const reagents = Array.isArray(entry.reagents)
      ? entry.reagents.flatMap((reagent) => {
          if (!isRecord(reagent)) return [];
          const itemId = num(reagent.itemId);
          const quantity = num(reagent.quantity);
          return itemId && quantity ? [{ itemId, quantity }] : [];
        })
      : [];
    recipes.push({
      recipeId,
      name: entry.name,
      profession: typeof entry.profession === 'string' ? entry.profession : 'Alchemy',
      notes: typeof entry.notes === 'string' ? entry.notes : null,
      outputItemId,
      outputQuantity: Math.max(1, num(entry.outputQuantity, 1)),
      cooldownHours: entry.cooldownHours == null ? null : num(entry.cooldownHours),
      cooldownGroup: typeof entry.cooldownGroup === 'string' ? entry.cooldownGroup : null,
      stationReq: typeof entry.stationReq === 'string' ? entry.stationReq : null,
      reagents,
    });
  }
  const tracked = new Set<number>();
  for (const recipe of recipes) {
    tracked.add(recipe.outputItemId);
    for (const reagent of recipe.reagents) tracked.add(reagent.itemId);
  }
  return { items, recipes, tracked: [...tracked] };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let nextStart = 0;
let startChain: Promise<void> = Promise.resolve();

function pace(): Promise<void> {
  const ticket = startChain.then(async () => {
    const wait = Math.max(0, nextStart - Date.now());
    nextStart = Date.now() + wait + START_GAP_MS;
    if (wait) await delay(wait);
  });
  startChain = ticket.then(
    () => undefined,
    () => undefined,
  );
  return ticket;
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { raw: text.slice(0, 400) };
  }
}

async function blizzardToken(): Promise<string> {
  const clientId = process.env.BLIZZARD_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.BLIZZARD_CLIENT_SECRET?.trim() ?? '';
  if (!clientId || !clientSecret) {
    throw new Error('Set BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET.');
  }
  const res = await fetch('https://oauth.battle.net/token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  const json = await readJson(res);
  if (!res.ok || !isRecord(json) || typeof json.access_token !== 'string') {
    throw new Error('Battle.net rejected the client credentials.');
  }
  return json.access_token;
}

async function blizzardGet(token: string, region: string, pathOrUrl: string): Promise<{ status: number; json: unknown }> {
  const url = pathOrUrl.startsWith('http') ? new URL(pathOrUrl) : new URL(pathOrUrl, `https://${region}.api.blizzard.com`);
  if (!url.searchParams.has('namespace')) url.searchParams.set('namespace', `dynamic-forever-${region}`);
  if (!url.searchParams.has('locale')) url.searchParams.set('locale', 'en_US');
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, 'User-Agent': USER_AGENT } });
  return { status: res.status, json: res.status === 304 ? null : await readJson(res) };
}

function listingsFrom(body: unknown, commodity: boolean): Listing[] {
  if (!isRecord(body)) return [];
  const rows = Array.isArray(body.auctions) ? body.auctions : Array.isArray(body.commodities) ? body.commodities : [];
  const listings: Listing[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const item = isRecord(row.item) ? row.item : null;
    const itemId = typeof item?.id === 'number' ? item.id : null;
    if (!itemId) continue;
    const quantity = Math.max(1, Math.round(typeof row.quantity === 'number' ? row.quantity : 1));
    if (commodity) {
      const unit = typeof row.unit_price === 'number' ? row.unit_price : 0;
      if (unit <= 0) continue;
      listings.push({ itemId, unitPrice: Math.round(unit), quantity });
      continue;
    }
    const buyout = typeof row.buyout === 'number' ? row.buyout : 0;
    const bid = typeof row.bid === 'number' ? row.bid : 0;
    const total = buyout > 0 ? buyout : bid;
    if (total <= 0) continue;
    listings.push({ itemId, unitPrice: Math.max(1, Math.round(total / quantity)), quantity });
  }
  return listings;
}

async function discoverDefault(token: string): Promise<HistoryFile> {
  const region = 'us';
  const rulesetId = 1;
  const detail = await blizzardGet(token, region, `/data/wow/ruleset/${rulesetId}`);
  let name = 'PvP';
  let auctionsHref: string | null = null;
  if (detail.status === 200 && isRecord(detail.json)) {
    if (typeof detail.json.name === 'string') name = detail.json.name;
    if (isRecord(detail.json.auctions) && typeof detail.json.auctions.href === 'string') auctionsHref = detail.json.auctions.href;
  }
  const candidates = [auctionsHref, `/data/wow/ruleset/${rulesetId}/auctions/`, `/data/wow/ruleset/${rulesetId}/auctions/index`].filter(
    (value): value is string => Boolean(value),
  );
  let houses: { id: number; name: string; faction: string }[] = [];
  for (const candidate of candidates) {
    const res = await blizzardGet(token, region, candidate);
    if (res.status === 200 && isRecord(res.json) && Array.isArray(res.json.auctions)) {
      houses = res.json.auctions.flatMap((entry) => {
        if (!isRecord(entry) || typeof entry.id !== 'number') return [];
        const houseName = typeof entry.name === 'string' ? entry.name : `Auction House ${entry.id}`;
        const faction = factionFromHouseName(houseName);
        return faction ? [{ id: entry.id, name: houseName, faction }] : [];
      });
      if (houses.length) break;
    }
  }
  const alliance = houses.filter((house) => house.faction === 'Alliance').sort((a, b) => a.id - b.id)[0];
  if (!alliance) throw new Error('Could not find the US / PvP / Alliance auction house.');
  return {
    key: `${region}-${rulesetId}-${alliance.id}`,
    region,
    rulesetId,
    rulesetName: rulesetLabel(name, rulesetId),
    houseId: alliance.id,
    houseName: alliance.name,
    faction: alliance.faction,
    lastSyncedAt: null,
    umbral: false,
    series: {},
  };
}

function loadHistory(file: HistoryFile): HistoryFile {
  const target = path.join(historyDir, `${file.key}.json`);
  if (!fs.existsSync(target)) return file;
  const saved = JSON.parse(fs.readFileSync(target, 'utf8')) as HistoryFile;
  return { ...file, ...saved, key: file.key, series: saved.series ?? {} };
}

function historyFiles(): HistoryFile[] {
  if (!fs.existsSync(historyDir)) return [];
  return fs
    .readdirSync(historyDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => JSON.parse(fs.readFileSync(path.join(historyDir, name), 'utf8')) as HistoryFile);
}

function toCopper(value: number): number {
  if (!Number.isInteger(value) && Math.abs(value) < 100_000) return Math.round(value * 10_000);
  return Math.round(value);
}

function columnIndex(fields: unknown, name: string, fallback: number): number {
  if (!Array.isArray(fields)) return fallback;
  const index = fields.findIndex((field) => field === name);
  return index >= 0 ? index : fallback;
}

function pointsFromBulk(json: unknown, sinceMs: number, tracked: Set<number>): Map<number, number[][]> {
  const out = new Map<number, number[][]>();
  if (!isRecord(json) || !Array.isArray(json.days) || !isRecord(json.items)) return out;
  const days = json.days;
  const iMin = columnIndex(json.fields, 'minp', 0);
  const iMkt = columnIndex(json.fields, 'mkt', 1);
  const iMed = columnIndex(json.fields, 'med', 2);
  const iQty = columnIndex(json.fields, 'qty', 3);
  for (const [key, rows] of Object.entries(json.items)) {
    const itemId = Number(key);
    if (!Number.isInteger(itemId) || !tracked.has(itemId) || !Array.isArray(rows)) continue;
    const points: number[][] = [];
    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const day = days[index];
      if (!Array.isArray(row) || typeof day !== 'number') continue;
      const ts = day < 1e12 ? Math.round(day * 1000) : Math.round(day);
      if (ts < sinceMs) continue;
      const min = typeof row[iMin] === 'number' ? toCopper(row[iMin]) : null;
      const market = typeof row[iMkt] === 'number' ? toCopper(row[iMkt]) : null;
      const median = typeof row[iMed] === 'number' ? toCopper(row[iMed]) : null;
      const qty = typeof row[iQty] === 'number' ? Math.max(0, Math.round(row[iQty])) : 0;
      const unit = market ?? median ?? min;
      if (unit == null || qty <= 0) continue;
      points.push([ts, min ?? unit, market ?? unit, median ?? unit, qty, 0]);
    }
    if (points.length) out.set(itemId, points);
  }
  return out;
}

function pointsFromItem(json: unknown, sinceMs: number, itemId: number): number[][] {
  if (!isRecord(json) || !Array.isArray(json.points)) return [];
  const iTs = columnIndex(json.fields, 'ts', 0);
  const iMin = columnIndex(json.fields, 'minp', 1);
  const iMkt = columnIndex(json.fields, 'mkt', 2);
  const iMed = columnIndex(json.fields, 'med', 3);
  const iQty = columnIndex(json.fields, 'qty', 4);
  const points: number[][] = [];
  for (const row of json.points) {
    if (!Array.isArray(row) || typeof row[iTs] !== 'number') continue;
    const ts = row[iTs] < 1e12 ? Math.round(row[iTs] * 1000) : Math.round(row[iTs]);
    if (ts < sinceMs) continue;
    const min = typeof row[iMin] === 'number' ? toCopper(row[iMin]) : null;
    const market = typeof row[iMkt] === 'number' ? toCopper(row[iMkt]) : null;
    const median = typeof row[iMed] === 'number' ? toCopper(row[iMed]) : null;
    const qty = typeof row[iQty] === 'number' ? Math.max(0, Math.round(row[iQty])) : 0;
    const unit = market ?? median ?? min;
    if (unit == null || qty <= 0) continue;
    points.push([ts, min ?? unit, market ?? unit, median ?? unit, qty, 0]);
  }
  void itemId;
  return points;
}

async function umbralGet(url: string): Promise<unknown> {
  for (let attempt = 0; attempt < 4; attempt++) {
    await pace();
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (res.status === 429 && attempt < 3) {
      const retry = Number(res.headers.get('retry-after')) || 2;
      await delay(Math.min(retry, 30) * 1000);
      continue;
    }
    const json = await readJson(res);
    if (!res.ok) {
      const message = isRecord(json) && typeof json.error === 'string' ? json.error : `Umbral Market returned HTTP ${res.status}.`;
      const error = new Error(message) as Error & { status?: number };
      error.status = res.status;
      throw error;
    }
    return json;
  }
  throw new Error('Umbral Market rate limit persisted.');
}

function historyUrl(itemId: number, region: string, houseId: number, period: string): string {
  return `https://umbralmarket.com/api/forever/v1/history/${itemId}?region=${encodeURIComponent(region)}&house=${houseId}&period=${period}`;
}

async function backfillItem(itemId: number, region: string, houseId: number, since: number, split: boolean, cached?: unknown): Promise<number[][]> {
  if (!split) {
    const json = cached ?? (await umbralGet(historyUrl(itemId, region, houseId, '14d')));
    return pointsFromItem(json, since, itemId);
  }
  const hourly = pointsFromItem(await umbralGet(historyUrl(itemId, region, houseId, '7d')), since, itemId);
  const covered = new Set(hourly.map((point) => point[0]));
  const daily = pointsFromItem(await umbralGet(historyUrl(itemId, region, houseId, '30d')), since, itemId).filter((point) => !covered.has(point[0]));
  return [...hourly, ...daily];
}

async function eachItem(ids: number[], worker: (itemId: number) => Promise<void>): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, ids.length) }, async () => {
    while (cursor < ids.length) {
      const itemId = ids[cursor];
      cursor += 1;
      await worker(itemId);
    }
  });
  await Promise.all(runners);
}

function upsertPoints(series: BundleSeries, points: number[][], replaceExisting: boolean): void {
  const byTs = new Map(series.points.map((point) => [point[0], point]));
  for (const point of points) {
    const current = byTs.get(point[0]);
    if (current && current[5] > 0 && !replaceExisting) continue;
    byTs.set(point[0], point);
  }
  series.points = [...byTs.values()].sort((a, b) => a[0] - b[0]);
}

async function backfill(history: HistoryFile, tracked: number[]): Promise<void> {
  if (history.region !== 'us' && history.region !== 'eu') return;
  const since = Date.now() - 14 * DAY_MS;
  try {
    const json = await umbralGet(
      `https://umbralmarket.com/api/forever/v1/history?region=${encodeURIComponent(history.region)}&house=${history.houseId}`,
    );
    const bulk = pointsFromBulk(json, since, new Set(tracked));
    let filled = 0;
    for (const itemId of tracked) {
      const points = bulk.get(itemId);
      if (!points?.length) continue;
      const series = history.series[String(itemId)] ?? { points: [], curve: [] };
      upsertPoints(series, points, false);
      history.series[String(itemId)] = series;
      filled += 1;
    }
    if (filled) history.umbral = true;
    console.log(`Umbral bulk history filled ${filled}/${tracked.length} item(s) for house ${history.houseId}.`);
    return;
  } catch (error) {
    console.warn(`Umbral bulk history failed; falling back to per-item history. ${error instanceof Error ? error.message : error}`);
  }
  let split = false;
  let firstBody: unknown;
  try {
    firstBody = await umbralGet(historyUrl(tracked[0], history.region, history.houseId, '14d'));
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status !== 400) throw error;
    split = true;
    console.log('Umbral rejected period=14d. Using 7d hourly plus daily prices through day 14.');
  }
  let done = 0;
  await eachItem(tracked, async (itemId) => {
    const series = history.series[String(itemId)] ?? { points: [], curve: [] };
    try {
      const cached = !split && itemId === tracked[0] ? firstBody : undefined;
      upsertPoints(series, await backfillItem(itemId, history.region, history.houseId, since, split, cached), false);
      history.series[String(itemId)] = series;
    } catch (error) {
      console.error('Umbral history failed', itemId, error instanceof Error ? error.message : error);
    } finally {
      done += 1;
      if (done % 10 === 0 || done === tracked.length) console.log(`Backfill ${done}/${tracked.length}`);
    }
  });
  history.umbral = true;
}

async function appendBlizzard(token: string, history: HistoryFile, tracked: Set<number>): Promise<void> {
  const auctionPath = `/data/wow/ruleset/${history.rulesetId}/auctions/${history.houseId}`;
  const auctions = await blizzardGet(token, history.region, auctionPath);
  if (auctions.status !== 200) throw new Error(`Auction download failed (${auctions.status}).`);
  const commodities = await blizzardGet(token, history.region, `${auctionPath}/commodities`);
  const grouped = new Map<number, Listing[]>();
  const rows = [...listingsFrom(auctions.json, false), ...(commodities.status === 200 ? listingsFrom(commodities.json, true) : [])];
  for (const listing of rows) {
    if (!tracked.has(listing.itemId)) continue;
    const bucket = grouped.get(listing.itemId);
    if (bucket) bucket.push(listing);
    else grouped.set(listing.itemId, [listing]);
  }
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  for (const itemId of tracked) {
    const listings = grouped.get(itemId);
    if (!listings?.length) continue;
    const agg = aggregateListings(listings);
    if (!agg) continue;
    const series = history.series[String(itemId)] ?? { points: [], curve: [] };
    upsertPoints(series, [[hour, agg.minBuyout, agg.p15Avg, agg.median, agg.totalQuantity, agg.listingCount]], true);
    series.curve = agg.curve;
    history.series[String(itemId)] = series;
  }
  history.lastSyncedAt = Date.now();
}

function prune(history: HistoryFile): void {
  const cutoff = Date.now() - KEEP_MS;
  for (const series of Object.values(history.series)) {
    series.points = series.points.filter((point) => point[0] >= cutoff);
  }
}

function writeHistory(history: HistoryFile): void {
  fs.mkdirSync(historyDir, { recursive: true });
  fs.writeFileSync(path.join(historyDir, `${history.key}.json`), `${JSON.stringify(history)}\n`);
}

function writePublished(catalog: Catalog, markets: HistoryFile[]): void {
  const items: Record<string, BundleItem> = {};
  for (const [id, item] of catalog.items) items[String(id)] = item;
  const generatedAt = Date.now();
  const bundle: AppBundle = {
    generatedAt,
    umbral: markets.some((market) => market.umbral),
    items,
    recipes: catalog.recipes,
    markets: markets.map(({ umbral: _umbral, ...market }) => market),
  };
  const summaries: PublishedMarket[] = markets.map((market) => ({
    key: market.key,
    region: market.region,
    rulesetId: market.rulesetId,
    rulesetName: market.rulesetName,
    houseId: market.houseId,
    houseName: market.houseName,
    faction: market.faction,
    lastSyncedAt: market.lastSyncedAt,
    hasPrices: Object.values(market.series).some((series) => series.points.length > 0),
  }));
  fs.mkdirSync(publicData, { recursive: true });
  let fallback: ScreenerFile | null = null;
  for (const market of markets) {
    const zone = SERVER_TIME_ZONES[market.region] ?? 'UTC';
    console.log(`Precomputing ${market.key} for ${zone}…`);
    const published = publishMarket(bundle, market, zone);
    const screener: ScreenerFile = {
      generatedAt,
      umbral: bundle.umbral,
      timeZone: zone,
      cutRate: published.cutRate,
      market: summaries.find((row) => row.key === market.key) ?? summaries[0],
      markets: summaries,
      labels: published.labels,
      rows: published.rows,
    };
    const dir = path.join(publicData, market.key);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(dir, 'recipes'), { recursive: true });
    const body = JSON.stringify(screener);
    fs.writeFileSync(path.join(dir, 'screener.json'), body);
    fs.writeFileSync(path.join(dir, 'modes.json'), JSON.stringify(published.modes));
    fs.writeFileSync(path.join(dir, 'materials.json'), JSON.stringify(published.materials));
    for (const [recipeId, file] of published.recipes) {
      fs.writeFileSync(path.join(dir, 'recipes', `${recipeId}.json`), JSON.stringify(file));
    }
    const kb = Buffer.byteLength(body) / 1024;
    console.log(`${market.key}: screener ${kb.toFixed(0)} KB, ${published.rows.length} recipes, ${published.recipes.size} detail files.`);
    if (kb > 250) console.warn(`${market.key} screener is above 250 KB.`);
    if (!fallback || market.faction === 'Alliance') fallback = screener;
  }
  if (fallback) fs.writeFileSync(path.join(publicData, 'screener.json'), JSON.stringify(fallback));
}

function loadEnvFile(): void {
  const file = path.join(root, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match || process.env[match[1]]) continue;
    process.env[match[1]] = match[2].trim().replace(/^['"]|['"]$/g, '');
  }
}

async function main(): Promise<void> {
  loadEnvFile();
  await ensureCatalog();
  const catalog = loadCatalog();
  const token = await blizzardToken();
  const existing = historyFiles();
  const markets = existing.length ? existing : [loadHistory(await discoverDefault(token))];
  const tracked = new Set(catalog.tracked);
  for (const market of markets) {
    console.log(`Updating ${market.region.toUpperCase()} ${market.rulesetName} ${market.faction} #${market.houseId}`);
    const missing = catalog.tracked.filter((itemId) => (market.series[String(itemId)]?.points.length ?? 0) === 0);
    if (missing.length) await backfill(market, missing);
    await appendBlizzard(token, market, tracked);
    prune(market);
    writeHistory(market);
  }
  writePublished(catalog, markets);
  console.log(`Wrote ${markets.length} market history file(s) and the screener bundle.`);
}

async function publishOnly(): Promise<void> {
  writePublished(loadCatalog(), historyFiles());
}

const entry = process.argv[1]?.replace(/\\/g, '/') ?? '';
if (entry.endsWith('/fetch-and-build-data.ts') || entry.endsWith('/fetch-and-build-data.js')) {
  const run = process.argv.includes('--publish-only') ? publishOnly : main;
  run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
