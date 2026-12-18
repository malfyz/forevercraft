import type { Faction, Lookback, MaterialsFile, ModesFile, PriceMode, PublishedMarket, RecipeFile, RegionCode, ScreenerFile } from '@forevercraft/shared';
import { useQuery } from '@tanstack/react-query';

const STALE = 10 * 60 * 1000;

async function fetchJson<T>(path: string, missing: string): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}data/${path}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(missing);
  return (await res.json()) as T;
}

export function useBootScreener() {
  return useQuery({
    queryKey: ['screener', 'default'],
    queryFn: () => fetchJson<ScreenerFile>('screener.json', 'Price data is not published yet.'),
    staleTime: STALE,
  });
}

export function useMarketScreener(key: string | null, enabled: boolean) {
  return useQuery({
    queryKey: ['screener', key],
    enabled: Boolean(key) && enabled,
    queryFn: () => fetchJson<ScreenerFile>(`${key}/screener.json`, 'Price data is not published yet.'),
    staleTime: STALE,
  });
}

export function usePriceModes(key: string | null, mode: PriceMode) {
  return useQuery({
    queryKey: ['modes', key],
    enabled: Boolean(key) && mode !== 'p15',
    queryFn: () => fetchJson<ModesFile>(`${key}/modes.json`, 'Price modes are not published yet.'),
    staleTime: STALE,
  });
}

export function useRecipeDetail(key: string | null, recipeId: number | null) {
  return useQuery({
    queryKey: ['recipe', key, recipeId],
    enabled: Boolean(key) && recipeId != null,
    queryFn: () => fetchJson<RecipeFile>(`${key}/recipes/${recipeId}.json`, 'Recipe detail is not published yet.'),
    staleTime: STALE,
  });
}

export function useMaterials(key: string | null) {
  return useQuery({
    queryKey: ['materials', key],
    enabled: Boolean(key),
    queryFn: () => fetchJson<MaterialsFile>(`${key}/materials.json`, 'Shopping prices are not published yet.'),
    staleTime: STALE,
  });
}

export function pickPublished(
  markets: PublishedMarket[],
  region: RegionCode | string,
  rulesetId: number,
  faction: Faction | string,
  houseId: number | null,
): PublishedMarket | null {
  const matches = markets.filter((market) => market.region === region && market.rulesetId === rulesetId && market.faction === faction);
  if (houseId != null) {
    const chosen = matches.find((market) => market.houseId === houseId);
    if (chosen) return chosen;
  }
  return [...matches].sort((a, b) => a.houseId - b.houseId)[0] ?? null;
}

export type { Lookback };
