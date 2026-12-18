import { FACTIONS, REGIONS, RULESET_PRESETS, type Faction, type Lookback, type PriceMode, type RegionCode, type TimeMode } from '@forevercraft/shared';
import { useQueryClient } from '@tanstack/react-query';
import { LayoutGrid, RefreshCw, ShoppingCart } from 'lucide-react';
import type { ReactNode } from 'react';
import { pickPublished, useBootScreener, useMarketScreener } from '../data';
import { ago, cx } from '../lib';
import { usePrefs } from '../state';

const NAV = [
  { hash: '#/screener', label: 'Opportunity Screener', icon: LayoutGrid },
  { hash: '#/shopping', label: 'Shopping List', icon: ShoppingCart },
];

export function useSelectedMarket() {
  const { prefs } = usePrefs();
  const boot = useBootScreener();
  const markets = boot.data?.markets ?? [];
  const market = pickPublished(markets, prefs.region, prefs.rulesetId, prefs.faction, prefs.houseId);
  const switched = Boolean(market && boot.data && market.key !== boot.data.market.key);
  const placeholder = Boolean(boot.data && boot.data.rows.length === 0 && market && !switched);
  const marketFile = switched || placeholder;
  const other = useMarketScreener(market?.key ?? null, marketFile);
  const file = marketFile ? (other.data ?? (other.isError ? (boot.data ?? null) : null)) : (boot.data ?? null);
  return {
    file,
    market: file?.market ?? market,
    markets,
    isLoading: boot.isLoading || (marketFile && other.isLoading),
    isError: boot.isError || (switched && other.isError),
    error: (marketFile ? other.error : boot.error) ?? boot.error,
    isFetching: boot.isFetching || other.isFetching,
    umbral: Boolean((file ?? boot.data)?.umbral),
  };
}

function Segment<T extends string | number>({
  value,
  options,
  onChange,
  title,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
  title?: string;
}) {
  return (
    <div className="flex rounded-lg border border-line bg-[#0b0e14] p-0.5" title={title}>
      {options.map((option) => (
        <button
          key={String(option.id)}
          type="button"
          onClick={() => onChange(option.id)}
          className={cx(
            'rounded-md px-2 py-1 text-[11px] font-semibold tracking-wide',
            value === option.id ? 'bg-gold text-[#1a1406]' : 'text-mist hover:text-slate-100',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Shell({ route, children }: { route: string; children: ReactNode }) {
  const { prefs, setPrefs, timeZone } = usePrefs();
  const selected = useSelectedMarket();
  const { market, markets, isFetching, umbral } = selected;
  const queryClient = useQueryClient();
  const houses = markets.filter((row) => row.region === prefs.region && row.rulesetId === prefs.rulesetId && row.faction === prefs.faction);
  const pill = market ? `Updated ${ago(market.lastSyncedAt)}` : 'No published house';
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line border-t-2 border-t-gold/80 bg-[#0b0e14]/95 backdrop-blur">
        <div className="flex flex-wrap items-center gap-3 px-4 py-2.5">
          <button type="button" onClick={() => (window.location.hash = '#/screener')} className="mr-1 text-left">
            <div className="text-[11px] font-semibold tracking-[0.22em] text-gold">FOREVERCRAFT</div>
            <div className="text-[10px] uppercase tracking-widest text-mist">Buy low · sell high</div>
          </button>
          <Segment
            value={prefs.region}
            options={REGIONS.map((region) => ({ id: region, label: region.toUpperCase() }))}
            onChange={(region) => setPrefs({ region: region as RegionCode })}
          />
          <Segment
            value={prefs.rulesetId}
            options={RULESET_PRESETS.map((ruleset) => ({ id: ruleset.id, label: ruleset.name }))}
            onChange={(rulesetId) => setPrefs({ rulesetId: Number(rulesetId) })}
          />
          <Segment
            value={prefs.faction}
            options={FACTIONS.map((faction) => ({ id: faction, label: faction }))}
            onChange={(faction) => setPrefs({ faction: faction as Faction })}
          />
          {houses.length > 1 && (
            <select
              className="rounded-lg border border-line bg-panel px-2 py-1 text-xs"
              value={market?.houseId ?? ''}
              onChange={(event) => setPrefs({ houseId: Number(event.target.value) })}
            >
              {houses.map((house) => (
                <option key={house.key} value={house.houseId}>
                  House #{house.houseId}
                </option>
              ))}
            </select>
          )}
          <Segment<Lookback>
            value={prefs.lookback}
            title="7D and 14D keep a hotfix or patch from skewing the windows. 14D is the default."
            options={[
              { id: '7d', label: '7D' },
              { id: '14d', label: '14D' },
              { id: '30d', label: '30D' },
              { id: 'all', label: 'All' },
            ]}
            onChange={(lookback) => setPrefs({ lookback })}
          />
          <Segment<PriceMode>
            value={prefs.priceMode}
            options={[
              { id: 'p15', label: '15% Avg' },
              { id: 'min', label: 'Lowest' },
              { id: 'median', label: 'Median' },
            ]}
            onChange={(priceMode) => setPrefs({ priceMode })}
          />
          <Segment<'net' | 'gross'>
            value={prefs.gross ? 'gross' : 'net'}
            options={[
              { id: 'net', label: market?.faction === 'Blackwater' ? 'Net 15%' : 'Net 5%' },
              { id: 'gross', label: 'Gross' },
            ]}
            onChange={(mode) => setPrefs({ gross: mode === 'gross' })}
          />
          <Segment<TimeMode>
            value={prefs.timeMode}
            title={prefs.timeMode === 'server' ? `Server time: ${timeZone}` : `Local time: ${timeZone}`}
            options={[
              { id: 'local', label: 'Local' },
              { id: 'server', label: 'Server' },
            ]}
            onChange={(timeMode) => setPrefs({ timeMode })}
          />
          <div className="ml-auto flex items-center gap-2">
            {market?.hasPrices && (
              <span className="rounded-full border border-profit/50 bg-profit/15 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-profit">
                LIVE
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                void queryClient.invalidateQueries({ queryKey: ['screener'] });
                void queryClient.invalidateQueries({ queryKey: ['modes'] });
                void queryClient.invalidateQueries({ queryKey: ['recipe'] });
                void queryClient.invalidateQueries({ queryKey: ['materials'] });
              }}
              className="inline-flex items-center gap-2 rounded-full border border-line bg-panel px-3 py-1 text-xs text-slate-200 hover:border-gold/50"
            >
              <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} />
              {pill}
            </button>
          </div>
        </div>
      </header>
      <div className="grid grid-cols-1 md:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="border-b border-line md:min-h-[calc(100vh-58px)] md:border-b-0 md:border-r">
          <nav className="flex gap-1 overflow-x-auto p-2 md:flex-col">
            {NAV.map((item) => {
              const Icon = item.icon;
              const active = route === item.hash || (item.hash === '#/screener' && route.startsWith('#/recipe'));
              return (
                <button
                  key={item.hash}
                  type="button"
                  onClick={() => (window.location.hash = item.hash)}
                  className={cx(
                    'flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm',
                    active ? 'border border-gold/40 bg-gold/10 text-gold' : 'text-slate-300 hover:bg-white/5',
                  )}
                >
                  <Icon size={16} />
                  {item.label}
                </button>
              );
            })}
          </nav>
        </aside>
        <main className="min-w-0 px-4 py-4">{children}</main>
      </div>
      {umbral && (
        <footer className="border-t border-line px-4 py-2 text-center text-[11px] text-mist">
          <a href="https://umbralmarket.com/forever" target="_blank" rel="noreferrer" className="hover:text-gold">
            Data by Umbral Market
          </a>
        </footer>
      )}
    </div>
  );
}

export function EmptyMarket({ message }: { message?: string }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-panel p-8 text-sm text-mist">
      {message ?? 'This region, ruleset, and faction is not in the published snapshot. The hourly job covers US / PvP / Alliance.'}
    </div>
  );
}

