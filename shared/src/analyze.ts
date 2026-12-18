import {
  DAY_MS,
  HOUR_MS,
  type DeepDiveDto,
  type HeatCellDto,
  type Lookback,
  type PriceMode,
  type ReagentDto,
  type ScreenerRow,
  type SeriesPointDto,
  type ShoppingDto,
  type VendorMode,
  type WindowDto,
} from './types.js';
import type { AppBundle, BundleMarket, BundleRecipe } from './bundle.js';
import {
  applyCut,
  auctionatorList,
  basketCost,
  bestContiguousWindow,
  chooseUnitCost,
  goldPerDay,
  groupByDowHour,
  guardTransientGaps,
  lookbackStart,
  medianNumbers,
  quantityAtOrBelow,
  roi,
  sellWallWarning,
  unitPrice,
  type SnapshotPoint,
} from './pricing.js';
import { formatCopper } from './gold.js';

export interface AnalyzeOpts {
  lookback: Lookback;
  priceMode: PriceMode;
  gross: boolean;
  timeZone: string;
}

interface ItemMeta {
  itemId: number;
  name: string;
  quality: number;
  isVendor: boolean;
  vendor: number | null;
}

interface ReagentRow {
  itemId: number;
  quantity: number;
  useVendor: VendorMode;
}

interface RecipeRow {
  recipeId: number;
  name: string;
  profession: string;
  notes: string | null;
  outputItemId: number;
  outputName: string;
  outputQuality: number;
  outputQuantity: number;
  cooldownHours: number | null;
  cooldownGroup: string | null;
  stationReq: string | null;
  reagents: ReagentRow[];
}

interface MarketView {
  faction: string;
}

interface Context {
  market: MarketView;
  opts: AnalyzeOpts;
  now: number;
  windowStart: number;
  wallStart: number;
  items: Map<number, ItemMeta>;
  series: Map<number, SnapshotPoint[]>;
  rawQty: Map<number, { ts: number; quantity: number }[]>;
  recipes: RecipeRow[];
}

interface Summary {
  recipe: RecipeRow;
  liveMatCost: number | null;
  liveGross: number | null;
  liveSell: number | null;
  liveProfit: number | null;
  liveRoi: number | null;
  splitNet: number | null;
  splitRoi: number | null;
  spreadDelta: number | null;
  bestBuy: WindowDto | null;
  bestSell: WindowDto | null;
  goldPerDay: number | null;
  sellWall: boolean;
  sellWallDetail: { qtyAtTarget: number; medianQty: number; target: number } | null;
  lowLiquidity: boolean;
  liquidity: number;
  supplySpark: number[];
  lowConfidenceLive: boolean;
  points: SeriesPointDto[];
  buyHeatmap: HeatCellDto[];
  sellHeatmap: HeatCellDto[];
}

export interface ShopLine {
  recipeId: number;
  targetCraftQty: number;
}

function curveOf(value: number[][]): Array<[number, number]> {
  const curve: Array<[number, number]> = [];
  for (const row of value) {
    if (row.length >= 2 && Number.isFinite(row[0]) && Number.isFinite(row[1])) curve.push([row[0], row[1]]);
  }
  return curve;
}

export function datasetFromBundle(
  bundle: AppBundle,
  market: BundleMarket,
  overrides: Record<string, VendorMode> = {},
): Context {
  const items = new Map<number, ItemMeta>();
  for (const [id, item] of Object.entries(bundle.items)) {
    const itemId = Number(id);
    if (!Number.isInteger(itemId)) continue;
    items.set(itemId, { itemId, name: item.name, quality: item.quality, isVendor: item.isVendor, vendor: item.vendor });
  }
  const recipes = bundle.recipes.map((recipe) => toRecipe(recipe, items, overrides));
  const series = new Map<number, SnapshotPoint[]>();
  const rawQty = new Map<number, { ts: number; quantity: number }[]>();
  for (const [id, row] of Object.entries(market.series)) {
    const itemId = Number(id);
    if (!Number.isInteger(itemId)) continue;
    const points = [...row.points]
      .filter((point) => point.length >= 6 && point.every((value) => typeof value === 'number'))
      .sort((a, b) => a[0] - b[0])
      .map((point) => ({
        ts: point[0],
        min: point[1],
        p15: point[2],
        median: point[3],
        quantity: point[4],
        listings: point[5],
        curve: [] as Array<[number, number]>,
      }));
    rawQty.set(
      itemId,
      points.map((point) => ({ ts: point.ts, quantity: point.quantity })),
    );
    const guarded = guardTransientGaps(points);
    const latest = guarded[guarded.length - 1];
    if (latest) latest.curve = curveOf(row.curve);
    series.set(itemId, guarded);
  }
  const now = Date.now();
  return {
    market: { faction: market.faction },
    opts: { lookback: '14d', priceMode: 'p15', gross: false, timeZone: 'UTC' },
    now,
    windowStart: now,
    wallStart: now - 14 * DAY_MS,
    items,
    series,
    rawQty,
    recipes,
  };
}

function toRecipe(recipe: BundleRecipe, items: Map<number, ItemMeta>, overrides: Record<string, VendorMode>): RecipeRow {
  const output = items.get(recipe.outputItemId);
  return {
    recipeId: recipe.recipeId,
    name: recipe.name,
    profession: recipe.profession,
    notes: recipe.notes,
    outputItemId: recipe.outputItemId,
    outputName: output?.name ?? `Item #${recipe.outputItemId}`,
    outputQuality: output?.quality ?? 1,
    outputQuantity: recipe.outputQuantity,
    cooldownHours: recipe.cooldownHours,
    cooldownGroup: recipe.cooldownGroup,
    stationReq: recipe.stationReq,
    reagents: recipe.reagents.map((reagent) => ({
      itemId: reagent.itemId,
      quantity: reagent.quantity,
      useVendor: overrides[`${recipe.recipeId}:${reagent.itemId}`] ?? 'auto',
    })),
  };
}

function withOpts(base: Context, opts: AnalyzeOpts): Context {
  const windowStart = lookbackStart(opts.lookback, base.now);
  return { ...base, opts, windowStart, wallStart: base.now - 14 * DAY_MS };
}

function itemMeta(ctx: Context, itemId: number): ItemMeta {
  return ctx.items.get(itemId) ?? { itemId, name: `Item #${itemId}`, quality: 1, isVendor: false, vendor: null };
}

function atTime(series: SnapshotPoint[], ts: number): SnapshotPoint | null {
  let carried: SnapshotPoint | null = null;
  for (const point of series) {
    if (point.ts === ts) return point;
    if (point.ts < ts && ts - point.ts <= 3 * HOUR_MS) carried = point;
    if (point.ts > ts) break;
  }
  return carried ? { ...carried, ts, lowConfidence: true } : null;
}

function costFor(ctx: Context, reagent: ReagentRow, snap: SnapshotPoint | null): { copper: number | null; source: 'vendor' | 'market' | 'missing'; market: number | null } {
  const meta = itemMeta(ctx, reagent.itemId);
  const market = snap ? unitPrice(snap, ctx.opts.priceMode) : null;
  const chosen = chooseUnitCost({ market, vendor: meta.vendor, isVendorItem: meta.isVendor, override: reagent.useVendor });
  return { copper: chosen.copper, source: chosen.source, market };
}

function matAt(ctx: Context, recipe: RecipeRow, ts: number): { cost: number | null; low: boolean; crafts: number } {
  const lines: { quantity: number; unit: number | null }[] = [];
  let low = false;
  let crafts = Number.POSITIVE_INFINITY;
  let marketReagents = 0;
  for (const reagent of recipe.reagents) {
    const snap = atTime(ctx.series.get(reagent.itemId) ?? [], ts);
    const chosen = costFor(ctx, reagent, snap);
    if (snap?.lowConfidence) low = true;
    lines.push({ quantity: reagent.quantity, unit: chosen.copper });
    if (chosen.source !== 'vendor') {
      marketReagents += 1;
      if (!snap || snap.quantity <= 0) crafts = 0;
      else crafts = Math.min(crafts, snap.quantity / reagent.quantity);
    }
  }
  if (marketReagents === 0) crafts = 500;
  if (!Number.isFinite(crafts)) crafts = 0;
  return { cost: basketCost(lines), low, crafts };
}

function displaySell(ctx: Context, gross: number): number {
  return applyCut(gross, ctx.market.faction, ctx.opts.gross);
}

function summarize(ctx: Context, recipe: RecipeRow): Summary {
  const output = (ctx.series.get(recipe.outputItemId) ?? []).filter((point) => point.ts >= ctx.windowStart);
  const points: SeriesPointDto[] = [];
  for (const snap of output) {
    const mat = matAt(ctx, recipe, snap.ts);
    if (mat.cost == null) continue;
    const gross = unitPrice(snap, ctx.opts.priceMode) * recipe.outputQuantity;
    const net = displaySell(ctx, gross);
    points.push({
      ts: snap.ts,
      matCost: mat.cost,
      grossSell: gross,
      netSell: net,
      profit: net - mat.cost,
      quantity: snap.quantity,
      lowConfidence: Boolean(snap.lowConfidence) || mat.low,
    });
  }
  const buyHeatmap = groupByDowHour(
    points.map((point) => ({
      ts: point.ts,
      value: point.matCost,
      quantity: matAt(ctx, recipe, point.ts).crafts,
      lowConfidence: point.lowConfidence,
    })),
    ctx.opts.timeZone,
  );
  const sellHeatmap = groupByDowHour(
    points.map((point) => ({ ts: point.ts, value: point.netSell, quantity: point.quantity, lowConfidence: point.lowConfidence })),
    ctx.opts.timeZone,
  );
  const buy = bestContiguousWindow(buyHeatmap, 'low');
  const sell = bestContiguousWindow(sellHeatmap, 'high');
  const bestBuy = buy ? { label: buy.label, avg: Math.round(buy.avg), dow: buy.dow, hour: buy.hour, length: buy.length } : null;
  const bestSell = sell ? { label: sell.label, avg: Math.round(sell.avg), dow: sell.dow, hour: sell.hour, length: sell.length } : null;
  const latest = [...output].reverse().find((snap) => matAt(ctx, recipe, snap.ts).cost != null) ?? null;
  let liveMatCost: number | null = null;
  let liveGross: number | null = null;
  let liveSell: number | null = null;
  let lowConfidenceLive = false;
  if (latest) {
    const mat = matAt(ctx, recipe, latest.ts);
    liveMatCost = mat.cost;
    liveGross = unitPrice(latest, ctx.opts.priceMode) * recipe.outputQuantity;
    liveSell = displaySell(ctx, liveGross);
    lowConfidenceLive = Boolean(latest.lowConfidence) || mat.low;
  }
  const liveProfit = liveSell != null && liveMatCost != null ? liveSell - liveMatCost : null;
  const splitNet = bestSell && bestBuy ? bestSell.avg - bestBuy.avg : null;
  const spreadDelta = splitNet != null && liveProfit != null ? splitNet - liveProfit : null;
  const raw = (ctx.rawQty.get(recipe.outputItemId) ?? []).filter((point) => point.ts >= ctx.wallStart);
  const medianQty = medianNumbers(raw.map((point) => point.quantity)) ?? 0;
  let sellWall = false;
  let sellWallDetail: Summary['sellWallDetail'] = null;
  if (latest && bestSell && !latest.lowConfidence) {
    const cut = ctx.market.faction === 'Blackwater' ? 0.15 : 0.05;
    const unitShown = bestSell.avg / Math.max(1, recipe.outputQuantity);
    const grossTarget = Math.round(ctx.opts.gross ? unitShown : unitShown / (1 - cut));
    const qtyAtTarget = quantityAtOrBelow(latest.curve, latest.median, latest.quantity, grossTarget);
    sellWall = sellWallWarning(qtyAtTarget, medianQty);
    sellWallDetail = { qtyAtTarget, medianQty: Math.round(medianQty), target: grossTarget };
  }
  const liquidity = Math.max(0, Math.min(1, medianQty / 80));
  const sparkSource = (ctx.series.get(recipe.outputItemId) ?? []).filter((point) => point.ts >= ctx.windowStart);
  return {
    recipe,
    liveMatCost,
    liveGross,
    liveSell,
    liveProfit,
    liveRoi: roi(liveProfit, liveMatCost),
    splitNet,
    splitRoi: roi(splitNet, bestBuy?.avg ?? null),
    spreadDelta,
    bestBuy,
    bestSell,
    goldPerDay: goldPerDay(splitNet ?? liveProfit, recipe.cooldownHours),
    sellWall,
    sellWallDetail,
    lowLiquidity: medianQty < 8,
    liquidity,
    supplySpark: sparkSource.slice(-36).map((point) => point.quantity),
    lowConfidenceLive,
    points,
    buyHeatmap,
    sellHeatmap,
  };
}

function markGroups(rows: Summary[]): Map<number, boolean> {
  const groups = new Map<string, Summary[]>();
  for (const row of rows) {
    if (!row.recipe.cooldownGroup) continue;
    const list = groups.get(row.recipe.cooldownGroup) ?? [];
    list.push(row);
    groups.set(row.recipe.cooldownGroup, list);
  }
  const flags = new Map<number, boolean>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const ranked = [...list].sort((a, b) => (b.goldPerDay ?? -Infinity) - (a.goldPerDay ?? -Infinity));
    flags.set(ranked[0].recipe.recipeId, true);
  }
  return flags;
}

function toScreener(row: Summary, bestInGroup: boolean): ScreenerRow {
  return {
    recipeId: row.recipe.recipeId,
    name: row.recipe.name,
    profession: row.recipe.profession,
    notes: row.recipe.notes,
    cooldownHours: row.recipe.cooldownHours,
    cooldownGroup: row.recipe.cooldownGroup,
    stationReq: row.recipe.stationReq,
    outputItemId: row.recipe.outputItemId,
    outputName: row.recipe.outputName,
    outputQuality: row.recipe.outputQuality,
    liveMatCost: row.liveMatCost,
    liveNetProfit: row.liveProfit,
    liveRoi: row.liveRoi,
    splitNet: row.splitNet,
    splitRoi: row.splitRoi,
    spreadDelta: row.spreadDelta,
    bestBuyLabel: row.bestBuy?.label ?? null,
    bestSellLabel: row.bestSell?.label ?? null,
    bestBuyAvg: row.bestBuy?.avg ?? null,
    bestSellAvg: row.bestSell?.avg ?? null,
    goldPerDay: row.goldPerDay,
    bestInGroup,
    sellWall: row.sellWall,
    lowLiquidity: row.lowLiquidity,
    liquidity: row.liquidity,
    supplySpark: row.supplySpark,
    lowConfidenceLive: row.lowConfidenceLive,
  };
}

function summaries(ctx: Context): Summary[] {
  return ctx.recipes.map((recipe) => summarize(ctx, recipe));
}

export function analyzeScreener(bundle: AppBundle, market: BundleMarket, opts: AnalyzeOpts, overrides: Record<string, VendorMode> = {}): { rows: ScreenerRow[] } {
  const ctx = withOpts(datasetFromBundle(bundle, market, overrides), opts);
  const rows = summaries(ctx);
  const flags = markGroups(rows);
  return { rows: rows.map((row) => toScreener(row, flags.get(row.recipe.recipeId) === true)) };
}

function reagentWindow(ctx: Context, reagent: ReagentRow): { label: string; avg: number } | null {
  const series = (ctx.series.get(reagent.itemId) ?? []).filter((point) => point.ts >= ctx.windowStart);
  const samples = series.map((point) => {
    const chosen = costFor(ctx, reagent, point);
    return { ts: point.ts, value: chosen.copper ?? Number.NaN, quantity: point.quantity, lowConfidence: point.lowConfidence };
  });
  const finite = samples.map((sample) => sample.value).filter((value) => Number.isFinite(value));
  if (finite.length < 4) return null;
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  if (min <= 0 || max <= min * 1.01) return null;
  const window = bestContiguousWindow(groupByDowHour(samples, ctx.opts.timeZone), 'low');
  return window ? { label: window.label, avg: Math.round(window.avg) } : null;
}

export function analyzeRecipe(
  bundle: AppBundle,
  market: BundleMarket,
  opts: AnalyzeOpts,
  recipeId: number,
  overrides: Record<string, VendorMode> = {},
): DeepDiveDto | null {
  const ctx = withOpts(datasetFromBundle(bundle, market, overrides), opts);
  const recipe = ctx.recipes.find((row) => row.recipeId === recipeId);
  if (!recipe) return null;
  const rows = summaries(ctx);
  const flags = markGroups(rows);
  const mine = rows.find((row) => row.recipe.recipeId === recipeId);
  if (!mine) return null;
  const latestOutput = [...(ctx.series.get(recipe.outputItemId) ?? [])].reverse().find((point) => point.ts >= ctx.windowStart) ?? null;
  const liveTs = latestOutput?.ts ?? ctx.now;
  const reagents: ReagentDto[] = recipe.reagents.map((reagent) => {
    const meta = itemMeta(ctx, reagent.itemId);
    const snap = atTime(ctx.series.get(reagent.itemId) ?? [], liveTs);
    const chosen = costFor(ctx, reagent, snap);
    const window = reagentWindow(ctx, reagent);
    const spark = (ctx.series.get(reagent.itemId) ?? [])
      .filter((point) => point.ts >= ctx.windowStart)
      .slice(-72)
      .map((point) => unitPrice(point, ctx.opts.priceMode));
    return {
      itemId: reagent.itemId,
      name: meta.name,
      quality: meta.quality,
      quantity: reagent.quantity,
      isVendorItem: meta.isVendor,
      vendorPriceCopper: meta.vendor,
      useVendor: reagent.useVendor,
      unitCost: chosen.copper,
      costSource: chosen.source,
      lineCost: chosen.copper == null ? null : chosen.copper * reagent.quantity,
      marketUnit: chosen.market,
      minUnit: snap?.min ?? null,
      p15Unit: snap?.p15 ?? null,
      medianUnit: snap?.median ?? null,
      listedQty: snap?.quantity ?? null,
      bestBuyLabel: window?.label ?? null,
      bestBuyAvg: window?.avg ?? null,
      spark,
      curve: snap?.curve ?? [],
    };
  });
  const siblings = rows
    .filter((row) => recipe.cooldownGroup && row.recipe.cooldownGroup === recipe.cooldownGroup)
    .map((row) => ({
      recipeId: row.recipe.recipeId,
      name: row.recipe.name,
      goldPerDay: row.goldPerDay,
      best: flags.get(row.recipe.recipeId) === true,
    }))
    .sort((a, b) => (b.goldPerDay ?? -Infinity) - (a.goldPerDay ?? -Infinity));
  return {
    recipe: {
      recipeId: recipe.recipeId,
      name: recipe.name,
      profession: recipe.profession,
      notes: recipe.notes,
      outputItemId: recipe.outputItemId,
      outputName: recipe.outputName,
      outputQuality: recipe.outputQuality,
      outputQuantity: recipe.outputQuantity,
      cooldownHours: recipe.cooldownHours,
      cooldownGroup: recipe.cooldownGroup,
      stationReq: recipe.stationReq,
      isCustom: false,
    },
    faction: ctx.market.faction,
    cutRate: ctx.market.faction === 'Blackwater' ? 0.15 : 0.05,
    priceMode: ctx.opts.priceMode,
    gross: ctx.opts.gross,
    timeZone: ctx.opts.timeZone,
    liveMatCost: mine.liveMatCost,
    liveGrossSell: mine.liveGross,
    liveNetSell: mine.liveSell,
    liveNetProfit: mine.liveProfit,
    liveRoi: mine.liveRoi,
    splitNet: mine.splitNet,
    splitRoi: mine.splitRoi,
    spreadDelta: mine.spreadDelta,
    bestBuy: mine.bestBuy,
    bestSell: mine.bestSell,
    goldPerDay: mine.goldPerDay,
    bestInGroup: flags.get(recipe.recipeId) === true,
    sellWall: mine.sellWall,
    sellWallDetail: mine.sellWallDetail,
    lowConfidenceLive: mine.lowConfidenceLive,
    personalBasket: null,
    personalCoverage: 0,
    reagents,
    series: mine.points,
    buyHeatmap: mine.buyHeatmap,
    sellHeatmap: mine.sellHeatmap,
    comparedCooldown: siblings,
  };
}

export function buildShopping(bundle: AppBundle, market: BundleMarket, opts: AnalyzeOpts, lines: ShopLine[], overrides: Record<string, VendorMode> = {}): ShoppingDto {
  const ctx = withOpts(datasetFromBundle(bundle, market, overrides), opts);
  const rows = new Map(summaries(ctx).map((row) => [row.recipe.recipeId, row]));
  const bucket = new Map<
    number,
    { name: string; totalQty: number; target: number | null; live: number | null; vendor: boolean; sources: { recipeId: number; recipeName: string; qty: number }[] }
  >();
  const queued = lines
    .map((line) => {
      const recipe = ctx.recipes.find((row) => row.recipeId === line.recipeId);
      return recipe ? { line, recipe } : null;
    })
    .filter((row): row is { line: ShopLine; recipe: RecipeRow } => Boolean(row));
  for (const { line, recipe } of queued) {
    const summary = rows.get(recipe.recipeId);
    const liveTs = summary?.points.length ? summary.points[summary.points.length - 1].ts : ctx.now;
    for (const reagent of recipe.reagents) {
      const meta = itemMeta(ctx, reagent.itemId);
      const snap = atTime(ctx.series.get(reagent.itemId) ?? [], liveTs);
      const chosen = costFor(ctx, reagent, snap);
      const window = reagentWindow(ctx, reagent);
      const target = chosen.source === 'vendor' ? chosen.copper : (window?.avg ?? chosen.copper);
      const current = bucket.get(reagent.itemId) ?? {
        name: meta.name,
        totalQty: 0,
        target,
        live: chosen.copper,
        vendor: chosen.source === 'vendor',
        sources: [],
      };
      current.totalQty += reagent.quantity * line.targetCraftQty;
      current.sources.push({ recipeId: recipe.recipeId, recipeName: recipe.name, qty: reagent.quantity * line.targetCraftQty });
      if (target != null) current.target = current.target == null ? target : Math.min(current.target, target);
      bucket.set(reagent.itemId, current);
    }
  }
  const reagents = [...bucket.entries()].map(([itemId, row]) => ({
    itemId,
    name: row.name,
    totalQty: row.totalQty,
    targetUnit: row.target,
    liveUnit: row.live,
    buyNow: !row.vendor && row.live != null && row.target != null && row.live <= row.target,
    sources: row.sources,
  }));
  reagents.sort((a, b) => a.name.localeCompare(b.name));
  const auctionator = auctionatorList(reagents.filter((row) => row.liveUnit != null && !bucket.get(row.itemId)?.vendor).map((row) => row.name));
  const cell = (value: string | number | null | undefined) => {
    if (value == null || value === '') return '';
    const text = String(value);
    return /[",\n ]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const csv = [
    'Item,Quantity,Target Copper,Target,Live Copper,Live,Buy Now',
    ...reagents.map((row) =>
      [cell(row.name), row.totalQty, cell(row.targetUnit), cell(row.targetUnit != null ? formatCopper(row.targetUnit) : ''), cell(row.liveUnit), cell(row.liveUnit != null ? formatCopper(row.liveUnit) : ''), row.buyNow ? 'YES' : ''].join(','),
    ),
  ].join('\n');
  return {
    lines: queued.map(({ line, recipe }) => ({
      id: recipe.recipeId,
      recipeId: recipe.recipeId,
      name: recipe.name,
      profession: recipe.profession,
      targetCraftQty: line.targetCraftQty,
      outputName: recipe.outputName,
    })),
    reagents,
    auctionator,
    csv,
  };
}
