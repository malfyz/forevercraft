import { analyzeScreener, type ScreenerRow } from '@forevercraft/shared';
import { AlertTriangle, Clock, Plus, Search } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { Gold, Pct } from '../components/Gold';
import { Spark } from '../components/Spark';
import { EmptyMarket, useSelectedMarket } from '../components/Shell';
import { marketHasPrices } from '../data';
import { PROFESSION_META, QUALITY, cx } from '../lib';
import { addShop, readVendorOverrides } from '../local';
import { usePrefs } from '../state';

const FILTERS = ['All', 'Alchemy', 'Blacksmithing', 'Cooking', 'Enchanting', 'Engineering', 'Leatherworking', 'Tailoring', 'Mining'];

type SortKey = 'name' | 'liveMatCost' | 'liveNetProfit' | 'splitNet' | 'splitRoi';

export function Screener() {
  const { prefs, timeZone } = usePrefs();
  const { market, boot } = useSelectedMarket();
  const [profession, setProfession] = useState('All');
  const [q, setQ] = useState('');
  const [hideCd, setHideCd] = useState(false);
  const [positive, setPositive] = useState(false);
  const [liquid, setLiquid] = useState(false);
  const [liveNow, setLiveNow] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'splitNet', dir: -1 });
  const [listed, setListed] = useState<number | null>(null);
  const scored = useMemo(() => {
    if (!boot.data || !market) return [];
    return analyzeScreener(boot.data, market, { lookback: prefs.lookback, priceMode: prefs.priceMode, gross: prefs.gross, timeZone }, readVendorOverrides()).rows;
  }, [boot.data, market, prefs, timeZone]);
  const rows = useMemo(() => {
    const list = scored.filter((row) => {
      if (profession !== 'All' && row.profession !== profession) return false;
      if (q && !`${row.name} ${row.outputName}`.toLowerCase().includes(q.toLowerCase())) return false;
      if (hideCd && row.cooldownHours) return false;
      if (positive && (row.splitNet == null || row.splitNet <= 0)) return false;
      if (liquid && row.lowLiquidity) return false;
      if (liveNow && (row.liveNetProfit == null || row.liveNetProfit <= 0)) return false;
      return true;
    });
    const dir = sort.dir;
    const value = (row: ScreenerRow): number | string | null => row[sort.key];
    list.sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (typeof av === 'string' || typeof bv === 'string') return String(av).localeCompare(String(bv)) * dir;
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return (av - bv) * dir;
    });
    return list;
  }, [scored, profession, q, hideCd, positive, liquid, liveNow, sort]);

  if (boot.isLoading) return <p className="text-sm text-mist">Loading markets…</p>;
  if (!market) return <EmptyMarket />;

  const toggle = (key: SortKey) => setSort((current) => ({ key, dir: current.key === key ? (current.dir === 1 ? -1 : 1) : -1 }));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => setProfession(name)}
            className={cx(
              'rounded-full border px-2.5 py-1 text-xs',
              profession === name ? 'border-gold/60 bg-gold/15 text-gold' : 'border-line text-mist hover:text-slate-100',
            )}
            style={profession === name ? undefined : { borderColor: PROFESSION_META[name]?.color ? `${PROFESSION_META[name].color}55` : undefined }}
          >
            {name}
          </button>
        ))}
        <label className="ml-auto flex items-center gap-2 rounded-lg border border-line bg-panel px-2 py-1 text-sm">
          <Search size={14} className="text-mist" />
          <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search recipes" className="w-40 bg-transparent text-sm outline-none" />
        </label>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <Toggle on={hideCd} set={setHideCd} label="Hide Cooldowns" />
        <Toggle on={positive} set={setPositive} label="Positive Split-Window Only" />
        <Toggle on={liquid} set={setLiquid} label="Hide Low Liquidity" />
        <Toggle on={liveNow} set={setLiveNow} label="Profitable Live Now" />
        <span className="ml-auto self-center text-mist">{rows.length} recipes</span>
      </div>
      {boot.isError && <p className="text-sm text-loss">{(boot.error as Error).message}</p>}
      {!marketHasPrices(market) && (
        <p className="rounded-lg border border-dashed border-line bg-panel px-3 py-2 text-sm text-mist">
          This house has no snapshots yet. The hourly publish covers US / PvP / Alliance.
        </p>
      )}
      <div className="overflow-x-auto rounded-xl border border-line bg-panel shadow-card">
        <table className="w-full min-w-[1080px] border-collapse text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wide text-mist">
            <tr className="border-b border-line">
              <Th onClick={() => toggle('name')}>Recipe</Th>
              <Th onClick={() => toggle('liveMatCost')} align="right">Live mat cost</Th>
              <Th onClick={() => toggle('liveNetProfit')} align="right">Live net</Th>
              <Th onClick={() => toggle('splitNet')} align="right">Split-window net</Th>
              <Th onClick={() => toggle('splitRoi')} align="right">ROI</Th>
              <Th>Best buy</Th>
              <Th>Best sell</Th>
              <Th>Supply</Th>
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {boot.isLoading && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-mist">
                  Scoring crafts…
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const meta = PROFESSION_META[row.profession];
              return (
                <tr
                  key={row.recipeId}
                  className="cursor-pointer border-b border-line/70 hover:bg-white/[0.03]"
                  onClick={() => (window.location.hash = `#/recipe/${row.recipeId}`)}
                >
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ color: meta?.color ?? '#e5e7eb', background: `${meta?.color ?? '#999'}22` }}>
                        {meta?.short ?? row.profession.slice(0, 3).toUpperCase()}
                      </span>
                      <div>
                        <div className="font-medium" style={{ color: QUALITY[row.outputQuality] ?? '#e5e7eb' }}>
                          {row.name}
                          {row.notes === 'forever' && <span className="ml-2 rounded bg-gold/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-gold">Forever</span>}
                          {row.bestInGroup && <span className="ml-2 rounded bg-profit/15 px-1.5 py-0.5 text-[10px] font-semibold text-profit">Best / day</span>}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-mist">
                          {row.cooldownHours != null && (
                            <span className="inline-flex items-center gap-1 rounded border border-line px-1.5">
                              <Clock size={10} /> {row.cooldownHours}h{row.goldPerDay != null ? <> · <Gold copper={row.goldPerDay} signed />/day</> : null}
                            </span>
                          )}
                          {row.stationReq && <span className="rounded border border-line px-1.5">{row.stationReq}</span>}
                          {row.sellWall && (
                            <span className="inline-flex items-center gap-1 text-loss">
                              <AlertTriangle size={11} /> Sell wall
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right"><Gold copper={row.liveMatCost} /></td>
                  <td className="px-3 py-2 text-right"><Gold copper={row.liveNetProfit} signed /></td>
                  <td className="px-3 py-2 text-right">
                    <Gold copper={row.splitNet} signed />
                    {row.spreadDelta != null && (
                      <div className="text-[10px] text-mist">
                        <Gold copper={row.spreadDelta} signed className="text-[10px]" /> vs live
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right"><Pct value={row.splitRoi} /></td>
                  <td className="px-3 py-2"><Window label={row.bestBuyLabel} /></td>
                  <td className="px-3 py-2"><Window label={row.bestSellLabel} sell /></td>
                  <td className="px-3 py-2"><Spark values={row.supplySpark} /></td>
                  <td className="px-2 py-2">
                    <button
                      type="button"
                      title={listed === row.recipeId ? 'Added to shopping list' : 'Add to shopping list'}
                      className="rounded-md border border-line p-1.5 text-gold hover:bg-gold/10"
                      onClick={(event) => {
                        event.stopPropagation();
                        addShop(market.key, row.recipeId);
                        setListed(row.recipeId);
                      }}
                    >
                      <Plus size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
            {!boot.isLoading && rows.length === 0 && (
              <tr>
                <td colSpan={9} className="px-3 py-8 text-mist">
                  No recipes match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Th({ children, onClick, align }: { children: ReactNode; onClick?: () => void; align?: 'right' }) {
  return (
    <th className={cx('px-3 py-2 font-medium', align === 'right' && 'text-right')}>
      <button type="button" onClick={onClick} className="hover:text-gold">
        {children}
      </button>
    </th>
  );
}

function Toggle({ on, set, label }: { on: boolean; set: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      onClick={() => set(!on)}
      className={cx('rounded-full border px-2.5 py-1', on ? 'border-gold/50 bg-gold/10 text-gold' : 'border-line text-mist')}
    >
      {label}
    </button>
  );
}

function Window({ label, sell }: { label: string | null; sell?: boolean }) {
  if (!label) return <span className="text-mist">—</span>;
  return <span className={cx('num rounded px-1.5 py-0.5 text-xs', sell ? 'bg-profit/10 text-profit' : 'bg-emerald-950 text-emerald-200')}>{label}</span>;
}
