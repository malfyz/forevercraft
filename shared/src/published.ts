import type { HeatCellDto, Lookback, PriceMode, SeriesPointDto, ShoppingDto, VendorMode, WindowDto } from './types.js';
import { formatCopper } from './gold.js';
import { auctionatorList, chooseUnitCost, goldPerDay } from './pricing.js';

export const LOOKBACKS: Lookback[] = ['7d', '14d', '30d', 'all'];
export const PRICE_MODES: PriceMode[] = ['p15', 'min', 'median'];

export interface PublishedMarket {
  key: string;
  region: string;
  rulesetId: number;
  rulesetName: string;
  houseId: number;
  houseName: string;
  faction: string;
  lastSyncedAt: number | null;
  hasPrices: boolean;
}

/** [liveMat, liveNet, liveGross, splitBuy, splitNet, buyLabel, sellLabel, flags]. Flag bit 0 = sell wall, bit 1 = low confidence. */
export type MetricTuple = [
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  number,
];

/** [id, name, profession, quality, notes, cooldownHours, cooldownGroup, station, outputName, liquidity, lowLiquidity, spark, p15 metrics]. */
export type PackedRow = [
  number,
  string,
  string,
  number,
  string | null,
  number | null,
  string | null,
  string | null,
  string,
  number,
  0 | 1,
  number[],
  Array<MetricTuple | null>,
];

export interface ScreenerFile {
  generatedAt: number;
  umbral: boolean;
  timeZone: string;
  cutRate: number;
  market: PublishedMarket;
  markets: PublishedMarket[];
  labels: string[];
  rows: PackedRow[];
}

export interface ModesFile {
  min: Array<Array<MetricTuple | null>>;
  median: Array<Array<MetricTuple | null>>;
}

export interface ShownMetric {
  liveMatCost: number | null;
  liveNetProfit: number | null;
  splitNet: number | null;
  splitRoi: number | null;
  spreadDelta: number | null;
  bestBuyLabel: string | null;
  bestSellLabel: string | null;
  sellWall: boolean;
  lowConfidence: boolean;
}

export function lookbackIndex(lookback: Lookback): number {
  const index = LOOKBACKS.indexOf(lookback);
  return index < 0 ? 1 : index;
}

export function showMetric(tuple: MetricTuple | null | undefined, labels: string[], gross: boolean, cutRate: number): ShownMetric {
  const empty: ShownMetric = {
    liveMatCost: null,
    liveNetProfit: null,
    splitNet: null,
    splitRoi: null,
    spreadDelta: null,
    bestBuyLabel: null,
    bestSellLabel: null,
    sellWall: false,
    lowConfidence: false,
  };
  if (!tuple) return empty;
  const [liveMat, liveNet, liveGross, splitBuy, splitNet, buyIdx, sellIdx, flags] = tuple;
  const shown: ShownMetric = {
    liveMatCost: liveMat,
    liveNetProfit: liveNet,
    splitNet,
    splitRoi: splitNet != null && splitBuy != null && splitBuy > 0 ? splitNet / splitBuy : null,
    spreadDelta: splitNet != null && liveNet != null ? splitNet - liveNet : null,
    bestBuyLabel: buyIdx == null ? null : (labels[buyIdx] ?? null),
    bestSellLabel: sellIdx == null ? null : (labels[sellIdx] ?? null),
    sellWall: (flags & 1) === 1,
    lowConfidence: (flags & 2) === 2,
  };
  if (!gross || cutRate >= 1) return shown;
  const liveProfit = liveGross != null && liveMat != null ? liveGross - liveMat : null;
  let grossSplit: number | null = null;
  if (splitNet != null && splitBuy != null) {
    grossSplit = Math.round((splitBuy + splitNet) / (1 - cutRate)) - splitBuy;
  }
  return {
    ...shown,
    liveNetProfit: liveProfit,
    splitNet: grossSplit,
    splitRoi: grossSplit != null && splitBuy != null && splitBuy > 0 ? grossSplit / splitBuy : null,
    spreadDelta: grossSplit != null && liveProfit != null ? grossSplit - liveProfit : null,
  };
}

export function bestCooldownIds(rows: Array<{ recipeId: number; cooldownGroup: string | null; cooldownHours: number | null; splitNet: number | null }>): Set<number> {
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!row.cooldownGroup) continue;
    const list = groups.get(row.cooldownGroup) ?? [];
    list.push(row);
    groups.set(row.cooldownGroup, list);
  }
  const best = new Set<number>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const ranked = [...list].sort(
      (a, b) => (goldPerDay(b.splitNet, b.cooldownHours) ?? -Infinity) - (goldPerDay(a.splitNet, a.cooldownHours) ?? -Infinity),
    );
    best.add(ranked[0].recipeId);
  }
  return best;
}

export interface MaterialsFile {
  recipes: Record<string, Array<[number, number]>>;
  items: Record<
    string,
    {
      n: string;
      q: number;
      v: number | null;
      iv: 0 | 1;
      live: Array<number | null>;
      /** 12 slots: price mode index * 4 + lookback index. [label, avg]. */
      best: Array<[string | null, number | null] | null>;
    }
  >;
}

export function shoppingFromMaterials(
  file: MaterialsFile,
  queued: Array<{ recipeId: number; name: string; profession: string; outputName: string; targetCraftQty: number }>,
  priceMode: PriceMode,
  lookback: Lookback,
  overrides: Record<string, VendorMode>,
): ShoppingDto {
  const modeIndex = Math.max(0, PRICE_MODES.indexOf(priceMode));
  const slot = modeIndex * LOOKBACKS.length + lookbackIndex(lookback);
  const bucket = new Map<
    number,
    {
      name: string;
      totalQty: number;
      target: number | null;
      live: number | null;
      vendor: boolean;
      sources: { recipeId: number; recipeName: string; qty: number }[];
    }
  >();
  const known = queued.filter((line) => file.recipes[String(line.recipeId)]);
  for (const line of known) {
    for (const [itemId, perCraft] of file.recipes[String(line.recipeId)]) {
      const item = file.items[String(itemId)];
      const qty = perCraft * line.targetCraftQty;
      const market = item?.live[modeIndex] ?? null;
      const best = item?.best[slot] ?? null;
      const chosen = chooseUnitCost({
        market,
        vendor: item?.v ?? null,
        isVendorItem: item?.iv === 1,
        override: overrides[`${line.recipeId}:${itemId}`] ?? 'auto',
      });
      const target = chosen.source === 'vendor' ? chosen.copper : (best?.[1] ?? chosen.copper);
      const current = bucket.get(itemId) ?? {
        name: item?.n ?? `Item ${itemId}`,
        totalQty: 0,
        target,
        live: chosen.copper,
        vendor: chosen.source === 'vendor',
        sources: [],
      };
      current.totalQty += qty;
      current.sources.push({ recipeId: line.recipeId, recipeName: line.name, qty });
      if (target != null) current.target = current.target == null ? target : Math.min(current.target, target);
      bucket.set(itemId, current);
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
  const cell = (value: string | number | null | undefined) => {
    if (value == null || value === '') return '';
    const text = String(value);
    return /[",\n ]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const csv = [
    'Item,Quantity,Target Copper,Target,Live Copper,Live,Buy Now',
    ...reagents.map((row) =>
      [
        cell(row.name),
        row.totalQty,
        cell(row.targetUnit),
        cell(row.targetUnit != null ? formatCopper(row.targetUnit) : ''),
        cell(row.liveUnit),
        cell(row.liveUnit != null ? formatCopper(row.liveUnit) : ''),
        row.buyNow ? 'YES' : '',
      ].join(','),
    ),
  ].join('\n');
  return {
    lines: known.map((line) => ({
      id: line.recipeId,
      recipeId: line.recipeId,
      name: line.name,
      profession: line.profession,
      targetCraftQty: line.targetCraftQty,
      outputName: line.outputName,
    })),
    reagents,
    auctionator: auctionatorList(reagents.filter((row) => row.liveUnit != null && !bucket.get(row.itemId)?.vendor).map((row) => row.name)),
    csv,
  };
}

/** [dow, hour, avg, samples, avgQuantity] for cells that have samples. */
export type SparseHeat = Array<[number, number, number, number, number]>;

export function expandHeat(sparse: SparseHeat): HeatCellDto[] {
  const byKey = new Map(sparse.map((cell) => [cell[0] * 24 + cell[1], cell]));
  const cells: HeatCellDto[] = [];
  for (let dow = 0; dow < 7; dow += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const hit = byKey.get(dow * 24 + hour);
      cells.push(
        hit
          ? { dow, hour, avg: hit[2], samples: hit[3], avgQuantity: hit[4] }
          : { dow, hour, avg: null, samples: 0, avgQuantity: 0 },
      );
    }
  }
  return cells;
}

export interface RecipeReagentFile {
  itemId: number;
  name: string;
  quality: number;
  quantity: number;
  isVendorItem: boolean;
  vendorPriceCopper: number | null;
  listedQty: number | null;
  minUnit: number | null;
  p15Unit: number | null;
  medianUnit: number | null;
  curve: Array<[number, number]>;
  marketUnit: Record<PriceMode, number | null>;
  unitCost: Record<PriceMode, number | null>;
  costSource: Record<PriceMode, 'vendor' | 'market' | 'missing'>;
}

export interface RecipeViewFile {
  liveMatCost: number | null;
  liveGrossSell: number | null;
  liveNetSell: number | null;
  liveNetProfit: number | null;
  liveRoi: number | null;
  splitNet: number | null;
  splitRoi: number | null;
  spreadDelta: number | null;
  bestBuy: WindowDto | null;
  bestSell: WindowDto | null;
  goldPerDay: number | null;
  bestInGroup: boolean;
  sellWall: boolean;
  sellWallDetail: { qtyAtTarget: number; medianQty: number; target: number } | null;
  lowConfidenceLive: boolean;
  buyHeat: SparseHeat;
  sellHeat: SparseHeat;
  reagentBest: Array<{ label: string | null; avg: number | null }>;
  reagentSpark: number[][];
  compared: Array<{
    recipeId: number;
    name: string;
    goldPerDay: number | null;
    best: boolean;
    cooldownHours: number | null;
    splitBuy: number | null;
    splitNet: number | null;
  }>;
}

export interface RecipeFile {
  recipe: {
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
  };
  faction: string;
  cutRate: number;
  serverTimeZone: string;
  reagents: RecipeReagentFile[];
  series: Record<PriceMode, SeriesPointDto[]>;
  views: Record<PriceMode, Record<Lookback, RecipeViewFile>>;
}
