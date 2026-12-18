import {
  DAYS,
  bestContiguousWindow,
  chooseUnitCost,
  expandHeat,
  formatCopper,
  formatHourLabel,
  goldPerDay,
  groupByDowHour,
  lookbackStart,
  simulateCraft,
  type HeatCellDto,
  type RecipeFile,
  type SeriesPointDto,
  type VendorMode,
  type WindowDto,
} from '@forevercraft/shared';
import { AlertTriangle, ArrowLeft, Clock } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Area, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Gold, Pct } from '../components/Gold';
import { Heatmap } from '../components/Heatmap';
import { Spark } from '../components/Spark';
import { EmptyMarket, useSelectedMarket } from '../components/Shell';
import { useRecipeDetail } from '../data';
import { formatWhen, PROFESSION_META, QUALITY, cx } from '../lib';
import { readVendorOverrides, writeVendorOverride } from '../local';
import { usePrefs } from '../state';

function asWindow(pick: { label: string; avg: number; dow: number; hour: number; length: number } | null): WindowDto | null {
  if (!pick) return null;
  return { label: pick.label, avg: Math.round(pick.avg), dow: pick.dow, hour: pick.hour, length: pick.length };
}

function presentRecipe(file: RecipeFile, lookback: '7d' | '14d' | '30d' | 'all', priceMode: 'p15' | 'min' | 'median', gross: boolean, timeZone: string, overrides: Record<string, VendorMode>) {
  const view = file.views[priceMode]?.[lookback];
  if (!view) return null;
  const full = file.series[priceMode] ?? [];
  const start = lookbackStart(lookback, full.at(-1)?.ts ?? Date.now());
  const windowed = full.filter((point) => point.ts >= start);
  const sellScale = gross && file.cutRate < 1 ? 1 / (1 - file.cutRate) : 1;
  const localClock = timeZone !== file.serverTimeZone;
  let buyHeatmap = expandHeat(view.buyHeat);
  let sellHeatmap = expandHeat(view.sellHeat);
  let bestBuy = view.bestBuy;
  let bestSell = view.bestSell;
  if (localClock) {
    const buyCells = groupByDowHour(
      windowed.map((point) => ({ ts: point.ts, value: point.matCost, quantity: point.quantity, lowConfidence: point.lowConfidence })),
      timeZone,
    );
    const sellCells = groupByDowHour(
      windowed.map((point) => ({ ts: point.ts, value: point.netSell * sellScale, quantity: point.quantity, lowConfidence: point.lowConfidence })),
      timeZone,
    );
    buyHeatmap = buyCells;
    sellHeatmap = sellCells;
    bestBuy = asWindow(bestContiguousWindow(buyCells, 'low'));
    bestSell = asWindow(bestContiguousWindow(sellCells, 'high'));
  } else if (sellScale !== 1) {
    sellHeatmap = sellHeatmap.map((cell) => (cell.avg == null ? cell : { ...cell, avg: Math.round(cell.avg * sellScale) }));
    if (bestSell) bestSell = { ...bestSell, avg: Math.round(bestSell.avg * sellScale) };
  }
  let liveMat = view.liveMatCost;
  const reagents = file.reagents.map((reagent, index) => {
    const chosen = chooseUnitCost({
      market: reagent.marketUnit[priceMode],
      vendor: reagent.vendorPriceCopper,
      isVendorItem: reagent.isVendorItem,
      override: overrides[`${file.recipe.recipeId}:${reagent.itemId}`] ?? 'auto',
    });
    const auto = reagent.unitCost[priceMode];
    if (liveMat != null && auto != null && chosen.copper != null) liveMat += (chosen.copper - auto) * reagent.quantity;
    const best = view.reagentBest[index];
    return {
      itemId: reagent.itemId,
      name: reagent.name,
      quality: reagent.quality,
      quantity: reagent.quantity,
      useVendor: overrides[`${file.recipe.recipeId}:${reagent.itemId}`] ?? 'auto',
      unitCost: chosen.copper,
      costSource: chosen.source,
      lineCost: chosen.copper == null ? null : chosen.copper * reagent.quantity,
      marketUnit: reagent.marketUnit[priceMode],
      bestBuyLabel: best?.label ?? null,
      spark: file.views[priceMode]?.['14d']?.reagentSpark[index] ?? [],
      curve: reagent.curve,
    };
  });
  const splitNet = localClock || gross ? (bestBuy && bestSell ? Math.round(bestSell.avg - bestBuy.avg) : null) : view.splitNet;
  const splitBuy = bestBuy?.avg ?? null;
  const sellSide = gross ? view.liveGrossSell : view.liveNetSell;
  const liveNetProfit = liveMat != null && sellSide != null ? sellSide - liveMat : null;
  const siblings = view.compared.map((row) => {
    if (!gross || row.splitNet == null || row.splitBuy == null || file.cutRate >= 1) return row;
    const profit = Math.round((row.splitBuy + row.splitNet) / (1 - file.cutRate)) - row.splitBuy;
    return { ...row, goldPerDay: goldPerDay(profit, row.cooldownHours) };
  });
  let bestId: number | null = null;
  if (gross && siblings.length > 1) {
    const ranked = [...siblings].sort((a, b) => (b.goldPerDay ?? -Infinity) - (a.goldPerDay ?? -Infinity));
    bestId = ranked[0]?.recipeId ?? null;
  }
  const series: SeriesPointDto[] = windowed.map((point) =>
    gross ? { ...point, netSell: point.grossSell, profit: point.grossSell - point.matCost } : point,
  );
  return {
    recipe: file.recipe,
    cutRate: file.cutRate,
    series,
    reagents,
    buyHeatmap,
    sellHeatmap,
    bestBuy,
    bestSell,
    splitNet,
    splitRoi: splitNet != null && splitBuy != null && splitBuy > 0 ? splitNet / splitBuy : view.splitRoi,
    liveNetProfit,
    goldPerDay: goldPerDay(splitNet, file.recipe.cooldownHours),
    sellWall: view.sellWall,
    sellWallDetail: view.sellWallDetail,
    lowConfidenceLive: view.lowConfidenceLive,
    comparedCooldown: siblings.map((row) => ({ ...row, best: bestId == null ? row.best : row.recipeId === bestId })),
    personalBasket: null as number | null,
    personalCoverage: 0,
  };
}

export function DeepDive({ recipeId }: { recipeId: number }) {
  const { prefs, timeZone } = usePrefs();
  const { market, isLoading, isError, error } = useSelectedMarket();
  const detail = useRecipeDetail(market?.key ?? null, recipeId);
  const [qty, setQty] = useState(1);
  const [showQty, setShowQty] = useState(true);
  const [pinBuy, setPinBuy] = useState<HeatCellDto | null>(null);
  const [pinSell, setPinSell] = useState<HeatCellDto | null>(null);
  const [overrides, setOverrides] = useState(readVendorOverrides);
  const data = useMemo(
    () => (detail.data ? presentRecipe(detail.data, prefs.lookback, prefs.priceMode, prefs.gross, timeZone, overrides) : null),
    [detail.data, prefs.lookback, prefs.priceMode, prefs.gross, timeZone, overrides],
  );
  const chart = useMemo(() => {
    return (data?.series ?? []).map((point) => {
      const lower = Math.min(point.matCost, point.netSell);
      return {
        ...point,
        label: formatWhen(point.ts, timeZone),
        bandBase: lower,
        bandProfit: Math.max(0, point.netSell - point.matCost),
        bandLoss: Math.max(0, point.matCost - point.netSell),
      };
    });
  }, [data, timeZone]);
  const sim = useMemo(() => {
    if (!data) return null;
    return simulateCraft(
      data.reagents.map((reagent) => ({
        quantityPerCraft: reagent.quantity,
        curve: reagent.costSource === 'vendor' ? [] : reagent.curve,
        flatUnit: reagent.costSource === 'vendor' ? reagent.unitCost : null,
        marketUnit: reagent.marketUnit,
      })),
      qty,
    );
  }, [data, qty]);

  if (isLoading || detail.isLoading) return <p className="text-sm text-mist">Loading recipe…</p>;
  if (!market) return <EmptyMarket />;
  if (isError || detail.isError || !data) return <p className="text-sm text-loss">{((detail.error ?? error) as Error)?.message ?? 'Recipe unavailable.'}</p>;

  const pinned = pinBuy?.avg != null && pinSell?.avg != null;
  const buyAvg = pinned ? pinBuy.avg! : data.bestBuy?.avg ?? null;
  const sellAvg = pinned ? pinSell.avg! : data.bestSell?.avg ?? null;
  const profit = buyAvg != null && sellAvg != null ? Math.round(sellAvg - buyAvg) : data.splitNet;
  const roi = profit != null && buyAvg ? profit / buyAvg : data.splitRoi;
  const buyLabel = pinned ? `${DAYS[pinBuy.dow]} ${formatHourLabel(pinBuy.hour)}` : data.bestBuy?.label;
  const sellLabel = pinned ? `${DAYS[pinSell.dow]} ${formatHourLabel(pinSell.hour)}` : data.bestSell?.label;
  const meta = PROFESSION_META[data.recipe.profession];

  return (
    <div className="space-y-4">
      <button type="button" onClick={() => (window.location.hash = '#/screener')} className="inline-flex items-center gap-1 text-xs text-mist hover:text-gold">
        <ArrowLeft size={14} /> Screener
      </button>
      <div className="rounded-xl border border-gold/30 bg-gradient-to-br from-[#1a160e] to-panel p-4 shadow-card">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ color: meta?.color, background: `${meta?.color ?? '#999'}22` }}>
            {data.recipe.profession}
          </span>
          <h1 className="text-xl font-semibold" style={{ color: QUALITY[data.recipe.outputQuality] ?? '#fff' }}>
            {data.recipe.name}
          </h1>
          {data.recipe.stationReq && <span className="rounded border border-line px-2 py-0.5 text-xs text-mist">{data.recipe.stationReq}</span>}
          {data.recipe.cooldownHours != null && (
            <span className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-xs text-mist">
              <Clock size={12} /> {data.recipe.cooldownHours}h
              {data.goldPerDay != null && (
                <>
                  {' '}
                  · <Gold copper={data.goldPerDay} signed />/day
                </>
              )}
            </span>
          )}
          {data.sellWall && (
            <span className="inline-flex items-center gap-1 text-xs text-loss">
              <AlertTriangle size={14} /> Sell wall — {data.sellWallDetail?.qtyAtTarget ?? 0} listed at or below the target vs a 14d median of {data.sellWallDetail?.medianQty ?? 0}
            </span>
          )}
        </div>
        <p className="text-sm leading-6 text-slate-200">
          Buy mats around <strong className="text-gold">{buyLabel ?? '—'}</strong>
          {buyAvg != null && (
            <>
              {' '}
              (~<Gold copper={Math.round(buyAvg)} />)
            </>
          )}
          {' → '}
          Craft & sell <strong className="text-profit">{sellLabel ?? '—'}</strong>
          {sellAvg != null && (
            <>
              {' '}
              (~<Gold copper={Math.round(sellAvg)} />)
            </>
          )}
          {' → '}
          Est. {pinned ? 'pinned' : 'split-window'} net:{' '}
          <Gold copper={profit} signed /> <Pct value={roi} />
          <span className="text-mist">
            {' '}
            (vs. <Gold copper={data.liveNetProfit} signed /> live).
          </span>
        </p>
        {data.lowConfidenceLive && <p className="mt-1 text-xs text-amber-200/80">The latest hour looks like a transient stock gap, so the live price was carried forward.</p>}
        {data.comparedCooldown.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            {data.comparedCooldown.map((row) => (
              <button
                key={row.recipeId}
                type="button"
                onClick={() => (window.location.hash = `#/recipe/${row.recipeId}`)}
                className={cx('rounded-full border px-2 py-1', row.best ? 'border-profit/50 text-profit' : 'border-line text-mist')}
              >
                {row.name} · <Gold copper={row.goldPerDay} signed />/day
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-line bg-panel p-3 shadow-card">
        <div className="mb-2 flex items-center justify-between text-xs text-mist">
          <span>Hourly mat basket vs {prefs.gross ? 'gross' : 'net'} sell · {Math.round(data.cutRate * 100)}% AH cut {prefs.gross ? 'shown in the tooltip only' : 'applied'}</span>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={showQty} onChange={(event) => setShowQty(event.target.checked)} />
            Listed quantity
          </label>
        </div>
        <div className="h-[320px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#1f2937" vertical={false} />
              <XAxis dataKey="label" minTickGap={48} tick={{ fill: '#94a3b8', fontSize: 11 }} />
              <YAxis yAxisId="price" tick={{ fill: '#94a3b8', fontSize: 11 }} tickFormatter={(value: number) => formatCopper(value)} width={78} />
              <YAxis yAxisId="qty" orientation="right" tick={{ fill: '#64748b', fontSize: 11 }} width={36} hide={!showQty} />
              <Tooltip content={<ChartTip gross={prefs.gross} cutRate={data.cutRate} />} />
              <Area yAxisId="price" type="monotone" dataKey="bandBase" stackId="spread" stroke="none" fill="transparent" legendType="none" />
              <Area yAxisId="price" type="monotone" dataKey="bandProfit" stackId="spread" stroke="none" fill="rgba(16,185,129,0.28)" legendType="none" />
              <Area yAxisId="price" type="monotone" dataKey="bandLoss" stackId="spread" stroke="none" fill="rgba(239,68,68,0.24)" legendType="none" />
              <Bar yAxisId="qty" dataKey="quantity" fill="rgba(148,163,184,0.18)" hide={!showQty} />
              <Line yAxisId="price" type="monotone" dataKey="matCost" name="Mat cost" stroke="#f5b942" dot={false} strokeWidth={1.7} />
              <Line yAxisId="price" type="monotone" dataKey="netSell" name={prefs.gross ? 'Gross sell' : 'Net sell'} stroke="#34d399" dot={false} strokeWidth={1.7} />
              {data.personalBasket != null && (
                <ReferenceLine yAxisId="price" y={data.personalBasket} stroke="#e2e8f0" strokeDasharray="4 4" ifOverflow="extendDomain" label={{ value: 'Your cost basis', fill: '#e2e8f0', fontSize: 11, position: 'insideTopRight' }} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        {data.personalBasket != null && (
          <p className="mt-1 text-[11px] text-mist">
            Dashed line is your ledger cost basis ({Math.round(data.personalCoverage * 100)}% of reagents have a purchase). Missing reagents still use the live market price.
          </p>
        )}
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <Heatmap
          title="Raw materials cost"
          cells={data.buyHeatmap}
          mode="buy"
          pinned={pinBuy}
          onPin={(cell) => setPinBuy((current) => (current?.dow === cell.dow && current.hour === cell.hour ? null : cell))}
        />
        <Heatmap
          title={prefs.gross ? 'Finished craft gross price' : 'Finished craft net price'}
          cells={data.sellHeatmap}
          mode="sell"
          pinned={pinSell}
          onPin={(cell) => setPinSell((current) => (current?.dow === cell.dow && current.hour === cell.hour ? null : cell))}
        />
      </div>

      <div className="rounded-xl border border-line bg-panel p-3 shadow-card">
        <div className="mb-3 flex flex-wrap items-center gap-4">
          <h3 className="text-sm font-semibold">Reagents & order book</h3>
          <label className="flex items-center gap-2 text-xs text-mist">
            Crafts
            <input
              type="range"
              min={1}
              max={100}
              value={qty}
              onChange={(event) => setQty(Number(event.target.value))}
            />
            <input
              type="number"
              min={1}
              max={100}
              value={qty}
              onChange={(event) => setQty(Math.max(1, Math.min(100, Number(event.target.value) || 1)))}
              className="num w-16 rounded border border-line bg-obsidian px-2 py-1 text-slate-100"
            />
          </label>
          {sim?.perCraft != null && (
            <span className="text-xs text-mist">
              Unit craft cost <Gold copper={sim.perCraft} />
              {sim.perCraftAtOne != null && qty > 1 && (
                <>
                  {' '}
                  vs <Gold copper={sim.perCraftAtOne} /> at 1
                </>
              )}
            </span>
          )}
          {sim?.spiked && <span className="text-xs text-loss">Buying this many clears the cheap stacks and lifts the unit cost.</span>}
          {sim?.shortfall && <span className="text-xs text-amber-200">The stored order book does not cover the full quantity. The tail is priced 15% above the last tier.</span>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wide text-mist">
              <tr className="border-b border-line">
                <th className="py-2 pr-3">Reagent</th>
                <th className="py-2 pr-3 text-right">Qty</th>
                <th className="py-2 pr-3 text-right">Unit</th>
                <th className="py-2 pr-3 text-right">Line</th>
                <th className="py-2 pr-3">Source</th>
                <th className="py-2 pr-3">Best buy</th>
                <th className="py-2">14d</th>
              </tr>
            </thead>
            <tbody>
              {data.reagents.map((reagent) => (
                <tr key={reagent.itemId} className="border-b border-line/70">
                  <td className="py-2 pr-3" style={{ color: QUALITY[reagent.quality] ?? '#e5e7eb' }}>
                    {reagent.name}
                  </td>
                  <td className="num py-2 pr-3 text-right">{reagent.quantity}</td>
                  <td className="py-2 pr-3 text-right"><Gold copper={reagent.unitCost} /></td>
                  <td className="py-2 pr-3 text-right"><Gold copper={reagent.lineCost == null ? null : reagent.lineCost * qty} /></td>
                  <td className="py-2 pr-3">
                    <select
                      className="rounded border border-line bg-obsidian px-1 py-1 text-xs"
                      value={reagent.useVendor}
                      onChange={(event) => setOverrides(writeVendorOverride(recipeId, reagent.itemId, event.target.value as VendorMode))}
                    >
                      <option value="auto">Auto · {reagent.costSource}</option>
                      <option value="vendor">Force vendor</option>
                      <option value="market">Force AH</option>
                    </select>
                  </td>
                  <td className="py-2 pr-3 text-xs text-emerald-200">{reagent.bestBuyLabel ?? (reagent.costSource === 'vendor' ? 'Vendor' : '—')}</td>
                  <td className="py-2"><Spark values={reagent.spark} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ChartTip({
  active,
  payload,
  gross,
  cutRate,
}: {
  active?: boolean;
  payload?: Array<{ payload: { label: string; matCost: number; grossSell: number; netSell: number; profit: number; quantity: number; lowConfidence: boolean } }>;
  gross: boolean;
  cutRate: number;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  const cut = Math.round(row.grossSell * cutRate);
  return (
    <div className="rounded-lg border border-line bg-[#0b0e14] px-3 py-2 text-xs shadow-card">
      <div className="mb-1 text-slate-200">{row.label}</div>
      <div>Mats <Gold copper={row.matCost} /></div>
      <div>Sell <Gold copper={gross ? row.grossSell : row.netSell} /> {gross ? 'gross' : 'net'}</div>
      <div>AH cut <Gold copper={cut} /></div>
      <div>Profit <Gold copper={row.profit} signed /></div>
      <div className="text-mist">
        Listed {row.quantity}
        {row.lowConfidence ? ' · low confidence' : ''}
      </div>
    </div>
  );
}
