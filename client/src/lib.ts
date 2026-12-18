import type { BundleMarket } from '@forevercraft/shared';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

export const PROFESSION_META: Record<string, { color: string; short: string }> = {
  Alchemy: { color: '#34d399', short: 'ALC' },
  Blacksmithing: { color: '#fb923c', short: 'BS' },
  Cooking: { color: '#fbbf24', short: 'CK' },
  Enchanting: { color: '#c084fc', short: 'EN' },
  Engineering: { color: '#38bdf8', short: 'ENG' },
  Leatherworking: { color: '#d97706', short: 'LW' },
  Tailoring: { color: '#f472b6', short: 'TL' },
  Mining: { color: '#a8a29e', short: 'MN' },
};

export const QUALITY = ['#9ca3af', '#e5e7eb', '#4ade80', '#60a5fa', '#c084fc', '#fb923c'];

export function ago(ts: number | null): string {
  if (!ts) return 'never';
  const minutes = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function pickMarket(markets: BundleMarket[], region: string, rulesetId: number, faction: string, houseId: number | null): BundleMarket | null {
  const matches = markets.filter((market) => market.region === region && market.rulesetId === rulesetId && market.faction === faction);
  if (houseId != null) {
    const chosen = matches.find((market) => market.houseId === houseId);
    if (chosen) return chosen;
  }
  return [...matches].sort((a, b) => a.houseId - b.houseId)[0] ?? null;
}

export function formatWhen(ts: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ts));
}
