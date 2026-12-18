import type { AppBundle, BundleMarket } from '@forevercraft/shared';
import { useQuery } from '@tanstack/react-query';

export function useBundle() {
  return useQuery({
    queryKey: ['bundle'],
    queryFn: async (): Promise<AppBundle> => {
      const res = await fetch(`${import.meta.env.BASE_URL}data/app.json`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Price data is not published yet.');
      return (await res.json()) as AppBundle;
    },
    staleTime: 60_000,
  });
}

export function marketHasPrices(market: BundleMarket): boolean {
  return Object.values(market.series).some((series) => series.points.length > 0);
}
