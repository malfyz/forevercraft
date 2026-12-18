import { DAY_MS, HOUR_MS, type Faction, type PriceMode, type VendorMode } from './types.js';

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface Listing {
  itemId: number;
  unitPrice: number;
  quantity: number;
}

export interface Aggregate {
  minBuyout: number;
  p15Avg: number;
  median: number;
  totalQuantity: number;
  listingCount: number;
  /** Cheapest ~100 units as [unitPrice, cumulativeQty], ascending. */
  curve: Array<[number, number]>;
}

export interface SnapshotPoint {
  ts: number;
  min: number;
  p15: number;
  median: number;
  quantity: number;
  listings: number;
  curve: Array<[number, number]>;
  lowConfidence?: boolean;
}

export interface HeatCell {
  dow: number;
  hour: number;
  avg: number | null;
  samples: number;
  avgQuantity: number;
}

export interface WindowPick {
  dow: number;
  hour: number;
  length: number;
  avg: number;
  avgQuantity: number;
  label: string;
}

export function ahCutRate(faction: string): number {
  return faction === 'Blackwater' ? 0.15 : 0.05;
}

export function applyCut(grossCopper: number, faction: string, grossView = false): number {
  if (grossView) return Math.round(grossCopper);
  const net = grossCopper * (1 - ahCutRate(faction));
  return Math.round(net);
}

export function unitPrice(snap: { min: number; p15: number; median: number }, mode: PriceMode): number {
  if (mode === 'min') return snap.min;
  if (mode === 'median') return snap.median;
  return snap.p15;
}

/**
 * Anti-bait reagent cost.
 * Vendor items (vials, thread, flux) default to the vendor price.
 * Gathered items that also have a vendor buy price use the cheaper of AH and vendor (a ceiling).
 * Override forces one source.
 */
export function chooseUnitCost(opts: {
  market: number | null;
  vendor: number | null;
  isVendorItem: boolean;
  override: VendorMode;
}): { copper: number | null; source: 'vendor' | 'market' | 'missing' } {
  const { market, vendor, isVendorItem, override } = opts;
  if (override === 'vendor') {
    return vendor != null ? { copper: vendor, source: 'vendor' } : { copper: null, source: 'missing' };
  }
  if (override === 'market') {
    return market != null ? { copper: market, source: 'market' } : { copper: null, source: 'missing' };
  }
  if (isVendorItem && vendor != null) return { copper: vendor, source: 'vendor' };
  if (market != null && vendor != null) {
    return market <= vendor
      ? { copper: market, source: 'market' }
      : { copper: vendor, source: 'vendor' };
  }
  if (market != null) return { copper: market, source: 'market' };
  if (vendor != null) return { copper: vendor, source: 'vendor' };
  return { copper: null, source: 'missing' };
}

export function basketCost(lines: Array<{ quantity: number; unit: number | null }>): number | null {
  let total = 0;
  for (const line of lines) {
    if (line.unit == null || !Number.isFinite(line.unit)) return null;
    total += line.unit * line.quantity;
  }
  return Math.round(total);
}

export function roi(profit: number | null, cost: number | null): number | null {
  if (profit == null || cost == null || cost <= 0) return null;
  return profit / cost;
}

export function goldPerDay(profit: number | null, cooldownHours: number | null): number | null {
  if (profit == null || cooldownHours == null || cooldownHours <= 0) return null;
  return (profit * 24) / cooldownHours;
}

/** Quantity-weighted stats for one item's live listings. Prices are integer copper per unit. */
export function aggregateListings(listings: Listing[], curveUnits = 100, curveTiers = 24): Aggregate | null {
  const clean = listings.filter((l) => l.quantity > 0 && l.unitPrice > 0 && Number.isFinite(l.unitPrice));
  if (!clean.length) return null;
  const sorted = [...clean].sort((a, b) => a.unitPrice - b.unitPrice || b.quantity - a.quantity);
  const totalQuantity = sorted.reduce((sum, l) => sum + l.quantity, 0);
  const target = Math.max(1, Math.ceil(totalQuantity * 0.15));
  let remaining = target;
  let cost = 0;
  let taken = 0;
  for (const listing of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(listing.quantity, remaining);
    cost += take * listing.unitPrice;
    taken += take;
    remaining -= take;
  }
  const p15Avg = taken > 0 ? Math.round(cost / taken) : sorted[0].unitPrice;
  const mid = totalQuantity / 2;
  let acc = 0;
  let median = sorted[sorted.length - 1].unitPrice;
  for (const listing of sorted) {
    acc += listing.quantity;
    if (acc >= mid) {
      median = listing.unitPrice;
      break;
    }
  }
  const curve: Array<[number, number]> = [];
  let cum = 0;
  for (const listing of sorted) {
    if (cum >= curveUnits || curve.length >= curveTiers) break;
    const take = Math.min(listing.quantity, curveUnits - cum);
    cum += take;
    const last = curve[curve.length - 1];
    if (last && last[0] === listing.unitPrice) last[1] = cum;
    else curve.push([listing.unitPrice, cum]);
  }
  return {
    minBuyout: sorted[0].unitPrice,
    p15Avg,
    median,
    totalQuantity,
    listingCount: sorted.length,
    curve,
  };
}

/**
 * A single missing hour, or a 1–2 unit bait spike between healthy neighbors,
 * is carried forward and marked low-confidence so it cannot create a fake spike.
 */
export function guardTransientGaps(points: SnapshotPoint[], neighborHours = 3): SnapshotPoint[] {
  const sorted = [...points].sort((a, b) => a.ts - b.ts);
  return sorted.map((point, index) => {
    const prev = sorted[index - 1];
    const next = sorted[index + 1];
    const prevClose = Boolean(prev && point.ts - prev.ts <= neighborHours * HOUR_MS && prev.quantity > 0);
    const nextClose = Boolean(next && next.ts - point.ts <= neighborHours * HOUR_MS && next.quantity > 0);
    const isolatedZero = point.quantity <= 0 && prevClose && nextClose;
    const neighborPrice = prev && next ? (prev.p15 + next.p15) / 2 : prev?.p15 ?? point.p15;
    const baitSpike = Boolean(
      prev &&
        next &&
        prevClose &&
        nextClose &&
        point.quantity > 0 &&
        point.quantity <= 2 &&
        prev.quantity >= 8 &&
        next.quantity >= 8 &&
        point.p15 > neighborPrice * 2.5,
    );
    if ((isolatedZero || baitSpike) && prev) {
      return {
        ...point,
        min: prev.min,
        p15: prev.p15,
        median: prev.median,
        quantity: prev.quantity,
        listings: prev.listings,
        curve: prev.curve,
        lowConfidence: true,
      };
    }
    return { ...point, lowConfidence: point.lowConfidence ?? false };
  });
}

export function zonedParts(ts: number, timeZone: string): { dow: number; hour: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(ts)).map((part) => [part.type, part.value]));
  const dowMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  let hour = Number(parts.hour);
  if (!Number.isFinite(hour)) hour = 0;
  if (hour === 24) hour = 0;
  const dow = dowMap[parts.weekday ?? ''] ?? new Date(ts).getUTCDay();
  return { dow, hour };
}

export function groupByDowHour(
  points: Array<{ ts: number; value: number; quantity: number; lowConfidence?: boolean }>,
  timeZone: string,
): HeatCell[] {
  const buckets = new Map<number, { sum: number; n: number; qty: number; qtyN: number }>();
  for (const point of points) {
    if (point.lowConfidence) continue;
    if (!Number.isFinite(point.value)) continue;
    const { dow, hour } = zonedParts(point.ts, timeZone);
    const key = dow * 24 + hour;
    const bucket = buckets.get(key) ?? { sum: 0, n: 0, qty: 0, qtyN: 0 };
    bucket.sum += point.value;
    bucket.n += 1;
    if (point.quantity > 0) {
      bucket.qty += point.quantity;
      bucket.qtyN += 1;
    }
    buckets.set(key, bucket);
  }
  const cells: HeatCell[] = [];
  for (let dow = 0; dow < 7; dow += 1) {
    for (let hour = 0; hour < 24; hour += 1) {
      const bucket = buckets.get(dow * 24 + hour);
      cells.push({
        dow,
        hour,
        avg: bucket && bucket.n > 0 ? bucket.sum / bucket.n : null,
        samples: bucket?.n ?? 0,
        avgQuantity: bucket && bucket.qtyN > 0 ? bucket.qty / bucket.qtyN : 0,
      });
    }
  }
  return cells;
}

function formatClock(hour: number): { h: number; suffix: 'AM' | 'PM' } {
  const suffix: 'AM' | 'PM' = hour >= 12 ? 'PM' : 'AM';
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return { h, suffix };
}

/** 12-hour clock. Minute defaults to the top of the hour. */
export function formatHourLabel(hour: number, minute = 0): string {
  const clock = formatClock(((hour % 24) + 24) % 24);
  return `${clock.h}:${String(minute).padStart(2, '0')} ${clock.suffix}`;
}

/**
 * A single clock time in the middle of a good hourly block.
 * A 5–6 PM window (length 2 starting at 17) is 5:30 PM.
 */
export function formatWindowLabel(dow: number, hour: number, length: number): string {
  const span = Math.max(1, length);
  const offsetMinutes = ((span - 1) * 60) / 2;
  const totalMinutes = hour * 60 + offsetMinutes;
  const dayShift = Math.floor(totalMinutes / (24 * 60));
  const minuteOfDay = ((totalMinutes % (24 * 60)) + 24 * 60) % (24 * 60);
  const midHour = Math.floor(minuteOfDay / 60);
  const midMinute = minuteOfDay % 60;
  return `${DAYS[(dow + dayShift) % 7]} ${formatHourLabel(midHour, midMinute)}`;
}

function medianOf(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Best contiguous 2–3 hour block.
 * `low` finds the cheapest healthy buy window. `high` finds the richest sell window.
 * A longer block wins when it is within 3% of the shorter one.
 */
export function bestContiguousWindow(cells: HeatCell[], mode: 'low' | 'high'): WindowPick | null {
  const byKey = new Map(cells.map((cell) => [cell.dow * 24 + cell.hour, cell]));
  const quantities = cells.map((cell) => cell.avgQuantity).filter((qty) => qty > 0);
  const medianQty = medianOf(quantities);
  const floors = [medianQty * 0.35, medianQty * 0.15, 1];
  for (const floor of floors) {
    const pick = searchWindows(byKey, mode, floor);
    if (pick) return pick;
  }
  return searchWindows(byKey, mode, 0);
}

function searchWindows(
  byKey: Map<number, HeatCell>,
  mode: 'low' | 'high',
  floor: number,
): WindowPick | null {
  let best2: WindowPick | null = null;
  let best3: WindowPick | null = null;
  for (let start = 0; start < 168; start += 1) {
    for (const length of [2, 3] as const) {
      const block: HeatCell[] = [];
      let ok = true;
      for (let step = 0; step < length; step += 1) {
        const cell = byKey.get((start + step) % 168);
        if (!cell || cell.avg == null || cell.samples < 1 || cell.avgQuantity < floor || cell.avgQuantity <= 0) {
          ok = false;
          break;
        }
        block.push(cell);
      }
      if (!ok) continue;
      const avg = block.reduce((sum, cell) => sum + (cell.avg ?? 0), 0) / block.length;
      const avgQuantity = block.reduce((sum, cell) => sum + cell.avgQuantity, 0) / block.length;
      const dow = Math.floor(start / 24);
      const hour = start % 24;
      const pick: WindowPick = {
        dow,
        hour,
        length,
        avg,
        avgQuantity,
        label: formatWindowLabel(dow, hour, length),
      };
      const current = length === 2 ? best2 : best3;
      const better = !current || (mode === 'low' ? avg < current.avg - 0.5 : avg > current.avg + 0.5);
      if (better) {
        if (length === 2) best2 = pick;
        else best3 = pick;
      }
    }
  }
  if (best3 && best2) {
    if (mode === 'low') return best3.avg <= best2.avg * 1.03 ? best3 : best2;
    return best3.avg >= best2.avg * 0.97 ? best3 : best2;
  }
  return best3 ?? best2;
}

export function walkOrderBook(
  curve: Array<[number, number]>,
  units: number,
  fallbackUnit: number | null = null,
): { totalCost: number; unitCost: number; filled: number; shortfall: number } {
  if (units <= 0) return { totalCost: 0, unitCost: 0, filled: 0, shortfall: 0 };
  let prev = 0;
  let cost = 0;
  let need = units;
  for (const [price, cum] of curve) {
    const tierQty = Math.max(0, cum - prev);
    const take = Math.min(need, tierQty);
    cost += take * price;
    need -= take;
    prev = cum;
    if (need <= 0) break;
  }
  const filledFromBook = units - need;
  if (need > 0) {
    const last = curve.length ? curve[curve.length - 1][0] : fallbackUnit;
    if (last == null) {
      return {
        totalCost: Math.round(cost),
        unitCost: filledFromBook ? Math.round(cost / filledFromBook) : 0,
        filled: filledFromBook,
        shortfall: need,
      };
    }
    cost += need * Math.round(last * 1.15);
  }
  const totalCost = Math.round(cost);
  return {
    totalCost,
    unitCost: Math.round(totalCost / units),
    filled: units,
    shortfall: need,
  };
}

export function simulateCraft(
  reagents: Array<{ quantityPerCraft: number; curve: Array<[number, number]>; flatUnit: number | null; marketUnit: number | null }>,
  craftQty: number,
): { total: number | null; perCraft: number | null; perCraftAtOne: number | null; spiked: boolean; shortfall: boolean } {
  const qty = Math.max(1, Math.round(craftQty));
  const once = costForCrafts(reagents, 1);
  const many = costForCrafts(reagents, qty);
  if (once.total == null || many.total == null) {
    return { total: many.total, perCraft: null, perCraftAtOne: null, spiked: false, shortfall: many.shortfall };
  }
  const perCraft = Math.round(many.total / qty);
  const spiked = perCraft > once.total * 1.15;
  return { total: many.total, perCraft, perCraftAtOne: once.total, spiked, shortfall: many.shortfall };
}

function costForCrafts(
  reagents: Array<{ quantityPerCraft: number; curve: Array<[number, number]>; flatUnit: number | null; marketUnit: number | null }>,
  crafts: number,
): { total: number | null; shortfall: boolean } {
  let total = 0;
  let shortfall = false;
  for (const reagent of reagents) {
    const units = reagent.quantityPerCraft * crafts;
    if (reagent.flatUnit != null) {
      total += reagent.flatUnit * units;
      continue;
    }
    if (!reagent.curve.length) {
      if (reagent.marketUnit == null) return { total: null, shortfall: true };
      total += reagent.marketUnit * units;
      continue;
    }
    const walked = walkOrderBook(reagent.curve, units, reagent.marketUnit);
    if (walked.filled < units) return { total: null, shortfall: true };
    if (walked.shortfall > 0) shortfall = true;
    total += walked.totalCost;
  }
  return { total: Math.round(total), shortfall };
}

export function quantityAtOrBelow(
  curve: Array<[number, number]>,
  medianPrice: number,
  totalQuantity: number,
  target: number,
): number {
  if (totalQuantity <= 0) return 0;
  if (medianPrice <= target) return totalQuantity;
  let qty = 0;
  for (const [price, cum] of curve) {
    if (price > target) break;
    qty = cum;
  }
  return qty;
}

export function sellWallWarning(qtyAtTarget: number, medianQuantity14d: number): boolean {
  if (medianQuantity14d <= 0) return false;
  return qtyAtTarget > medianQuantity14d * 2.5;
}

export function medianNumbers(values: number[]): number | null {
  const finite = values.filter((value) => Number.isFinite(value));
  if (!finite.length) return null;
  return medianOf(finite);
}

export interface LedgerMove {
  entryType: 'BUY_MAT' | 'SELL_CRAFT';
  quantity: number;
  unitPriceCopper: number;
  timestamp: number;
}

/** Weighted-average inventory. Sales reduce quantity and do not change basis. */
export function rollingCostBasis(entries: LedgerMove[]): { quantity: number; basis: number | null } {
  const sorted = [...entries].sort((a, b) => a.timestamp - b.timestamp);
  let quantity = 0;
  let basis = 0;
  for (const entry of sorted) {
    const qty = Math.max(0, Math.round(entry.quantity));
    if (qty <= 0) continue;
    if (entry.entryType === 'BUY_MAT') {
      const next = quantity + qty;
      basis = next > 0 ? Math.round((basis * quantity + entry.unitPriceCopper * qty) / next) : 0;
      quantity = next;
    } else {
      quantity = Math.max(0, quantity - qty);
      if (quantity === 0) basis = 0;
    }
  }
  return { quantity, basis: quantity > 0 ? basis : null };
}

export function lookbackStart(lookback: string, now = Date.now()): number {
  if (lookback === '7d') return now - 7 * DAY_MS;
  if (lookback === '30d') return now - 30 * DAY_MS;
  if (lookback === 'all') return 0;
  return now - 14 * DAY_MS;
}

export function auctionatorList(itemNames: string[], listName = 'ForeverCraft Buy List'): string {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const name of itemNames) {
    const trimmed = name.trim();
    if (!trimmed || seen.has(trimmed.toLowerCase())) continue;
    seen.add(trimmed.toLowerCase());
    unique.push(trimmed);
  }
  return `^"${listName}";${unique.map((name) => `${name};;`).join('')}`;
}

export function rulesetLabel(name: string, id: number): string {
  const normalized = name.toLowerCase();
  if (normalized.includes('role') && normalized.includes('pvp')) return 'RP-PvP';
  if (normalized.includes('rp') && normalized.includes('pvp')) return 'RP-PvP';
  if (normalized === 'pvp' || (normalized.includes('pvp') && !normalized.includes('role'))) return 'PvP';
  if (normalized.includes('role') || normalized === 'rp') return 'RP';
  if (normalized.includes('normal') || normalized.includes('pve')) return 'Normal';
  const known = [
    [1, 'PvP'],
    [2, 'Normal'],
    [3, 'RP'],
    [15, 'RP-PvP'],
  ] as const;
  const match = known.find((entry) => entry[0] === id);
  return match ? match[1] : name || `Ruleset ${id}`;
}

export function factionFromHouseName(name: string): Faction | null {
  const normalized = name.toLowerCase();
  if (normalized.includes('blackwater') || normalized.includes('neutral')) return 'Blackwater';
  if (normalized.includes('alliance')) return 'Alliance';
  if (normalized.includes('horde')) return 'Horde';
  return null;
}

export function isFaction(value: string): value is Faction {
  return value === 'Alliance' || value === 'Horde' || value === 'Blackwater';
}
