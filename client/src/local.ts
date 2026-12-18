import type { ShopLine, VendorMode } from '@forevercraft/shared';

const SHOP_KEY = 'forevercraft.shopping.v1';
const VENDOR_KEY = 'forevercraft.vendor.v1';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function readShop(marketKey: string): ShopLine[] {
  const all = readJson<Record<string, ShopLine[]>>(SHOP_KEY, {});
  return all[marketKey] ?? [];
}

export function writeShop(marketKey: string, lines: ShopLine[]): void {
  const all = readJson<Record<string, ShopLine[]>>(SHOP_KEY, {});
  all[marketKey] = lines;
  localStorage.setItem(SHOP_KEY, JSON.stringify(all));
}

export function addShop(marketKey: string, recipeId: number): void {
  const lines = readShop(marketKey);
  const existing = lines.find((line) => line.recipeId === recipeId);
  if (existing) existing.targetCraftQty += 1;
  else lines.push({ recipeId, targetCraftQty: 1 });
  writeShop(marketKey, lines);
}

export function readVendorOverrides(): Record<string, VendorMode> {
  return readJson<Record<string, VendorMode>>(VENDOR_KEY, {});
}

export function writeVendorOverride(recipeId: number, itemId: number, mode: VendorMode): Record<string, VendorMode> {
  const next = { ...readVendorOverrides(), [`${recipeId}:${itemId}`]: mode };
  localStorage.setItem(VENDOR_KEY, JSON.stringify(next));
  return next;
}
