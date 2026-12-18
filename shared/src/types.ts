export type RegionCode = 'us' | 'eu' | 'kr' | 'tw';
export type Faction = 'Alliance' | 'Horde' | 'Blackwater';
export type PriceMode = 'p15' | 'min' | 'median';
export type Lookback = '7d' | '14d' | '30d' | 'all';
export type TimeMode = 'local' | 'server';
export type VendorMode = 'auto' | 'vendor' | 'market';
export type EntryType = 'BUY_MAT' | 'SELL_CRAFT';
export type DataOrigin = 'demo' | 'live' | 'empty';

export const REGIONS: RegionCode[] = ['us', 'eu', 'kr', 'tw'];

export const SERVER_TIME_ZONES: Record<string, string> = {
  us: 'America/Los_Angeles',
  eu: 'Europe/Paris',
  kr: 'Asia/Seoul',
  tw: 'Asia/Taipei',
};

export const RULESET_PRESETS: { id: number; name: string }[] = [
  { id: 1, name: 'PvP' },
  { id: 2, name: 'Normal' },
  { id: 3, name: 'RP' },
  { id: 15, name: 'RP-PvP' },
];

export const FACTIONS: Faction[] = ['Alliance', 'Horde', 'Blackwater'];

export const PROFESSIONS = [
  'Alchemy',
  'Blacksmithing',
  'Cooking',
  'Enchanting',
  'Engineering',
  'Leatherworking',
  'Tailoring',
  'Mining',
] as const;

export type ProfessionName = (typeof PROFESSIONS)[number];

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export interface MarketDto {
  id: number;
  region: string;
  rulesetId: number;
  rulesetName: string;
  houseId: number;
  houseName: string;
  faction: string;
  enabled: boolean;
  lastModified: string | null;
  lastSyncedAt: number | null;
  dataOrigin: DataOrigin;
}

export interface ScreenerRow {
  recipeId: number;
  name: string;
  profession: string;
  notes: string | null;
  cooldownHours: number | null;
  cooldownGroup: string | null;
  stationReq: string | null;
  outputItemId: number;
  outputName: string;
  outputQuality: number;
  liveMatCost: number | null;
  liveNetProfit: number | null;
  liveRoi: number | null;
  splitNet: number | null;
  splitRoi: number | null;
  spreadDelta: number | null;
  bestBuyLabel: string | null;
  bestSellLabel: string | null;
  bestBuyAvg: number | null;
  bestSellAvg: number | null;
  goldPerDay: number | null;
  bestInGroup: boolean;
  sellWall: boolean;
  lowLiquidity: boolean;
  liquidity: number;
  supplySpark: number[];
  lowConfidenceLive: boolean;
}

export interface HeatCellDto {
  dow: number;
  hour: number;
  avg: number | null;
  samples: number;
  avgQuantity: number;
}

export interface SeriesPointDto {
  ts: number;
  matCost: number;
  grossSell: number;
  netSell: number;
  profit: number;
  quantity: number;
  lowConfidence: boolean;
}

export interface ReagentDto {
  itemId: number;
  name: string;
  quality: number;
  quantity: number;
  isVendorItem: boolean;
  vendorPriceCopper: number | null;
  useVendor: VendorMode;
  unitCost: number | null;
  costSource: 'vendor' | 'market' | 'missing';
  lineCost: number | null;
  marketUnit: number | null;
  minUnit: number | null;
  p15Unit: number | null;
  medianUnit: number | null;
  listedQty: number | null;
  bestBuyLabel: string | null;
  bestBuyAvg: number | null;
  spark: number[];
  curve: Array<[number, number]>;
}

export interface WindowDto {
  label: string;
  avg: number;
  dow: number;
  hour: number;
  length: number;
}

export interface DeepDiveDto {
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
    isCustom: boolean;
  };
  faction: string;
  cutRate: number;
  priceMode: PriceMode;
  gross: boolean;
  timeZone: string;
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
  personalBasket: number | null;
  personalCoverage: number;
  reagents: ReagentDto[];
  series: SeriesPointDto[];
  buyHeatmap: HeatCellDto[];
  sellHeatmap: HeatCellDto[];
  comparedCooldown: { recipeId: number; name: string; goldPerDay: number | null; best: boolean }[];
}

export interface ShoppingLineDto {
  id: number;
  recipeId: number;
  name: string;
  profession: string;
  targetCraftQty: number;
  outputName: string;
}

export interface ShoppingReagentDto {
  itemId: number;
  name: string;
  totalQty: number;
  targetUnit: number | null;
  liveUnit: number | null;
  buyNow: boolean;
  sources: { recipeId: number; recipeName: string; qty: number }[];
}

export interface ShoppingDto {
  lines: ShoppingLineDto[];
  reagents: ShoppingReagentDto[];
  auctionator: string;
  csv: string;
}

export interface LedgerEntryDto {
  id: number;
  marketId: number;
  itemId: number;
  itemName: string;
  entryType: EntryType;
  quantity: number;
  unitPriceCopper: number;
  timestamp: number;
  notes: string | null;
}

export interface InventoryDto {
  itemId: number;
  name: string;
  quantity: number;
  basisCopper: number;
}

export interface LedgerDto {
  entries: LedgerEntryDto[];
  inventory: InventoryDto[];
}

export interface CollectorLogDto {
  id: number;
  timestamp: number;
  marketId: number | null;
  marketLabel: string | null;
  status: string;
  itemsProcessed: number;
  durationMs: number;
  message: string | null;
}

export interface SettingsDto {
  clientId: string;
  hasSecret: boolean;
  cron: string;
}

export interface DiscoveredHouse {
  id: number;
  name: string;
  faction: string | null;
}

export interface DiscoveredRuleset {
  id: number;
  name: string;
  houses: DiscoveredHouse[];
}

export interface DiscoverResult {
  ok: boolean;
  regions: { region: string; rulesets: DiscoveredRuleset[]; error?: string }[];
  purged?: { snapshots: number; markets: number };
  sync?: { marketId: number; ok: boolean; items?: number; error?: string; status?: string }[];
  syncError?: string;
}
