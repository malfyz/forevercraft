export interface BundleItem {
  name: string;
  quality: number;
  vendor: number | null;
  isVendor: boolean;
}

export interface BundleRecipe {
  recipeId: number;
  name: string;
  profession: string;
  notes: string | null;
  outputItemId: number;
  outputQuantity: number;
  cooldownHours: number | null;
  cooldownGroup: string | null;
  stationReq: string | null;
  reagents: { itemId: number; quantity: number }[];
}

export interface BundleSeries {
  /** [ts, min, p15, median, qty, listings] */
  points: number[][];
  curve: number[][];
}

export interface BundleMarket {
  key: string;
  region: string;
  rulesetId: number;
  rulesetName: string;
  houseId: number;
  houseName: string;
  faction: string;
  lastSyncedAt: number | null;
  series: Record<string, BundleSeries>;
}

export interface AppBundle {
  generatedAt: number;
  umbral: boolean;
  items: Record<string, BundleItem>;
  recipes: BundleRecipe[];
  markets: BundleMarket[];
}

export interface HistoryFile {
  key: string;
  region: string;
  rulesetId: number;
  rulesetName: string;
  houseId: number;
  houseName: string;
  faction: string;
  lastSyncedAt: number | null;
  umbral: boolean;
  series: Record<string, BundleSeries>;
}
