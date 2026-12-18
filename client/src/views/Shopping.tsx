import { shoppingFromMaterials } from '@forevercraft/shared';
import { Copy, Download, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Gold } from '../components/Gold';
import { EmptyMarket, useSelectedMarket } from '../components/Shell';
import { useMaterials } from '../data';
import { PROFESSION_META } from '../lib';
import { readShop, readVendorOverrides, writeShop } from '../local';
import { usePrefs } from '../state';

export function Shopping() {
  const { prefs } = usePrefs();
  const { market, file, isLoading, isError, error } = useSelectedMarket();
  const materials = useMaterials(market?.key ?? null);
  const [copied, setCopied] = useState(false);
  const marketKey = market?.key ?? '';
  const [lines, setLines] = useState(() => readShop(marketKey));
  useEffect(() => {
    setLines(readShop(marketKey));
  }, [marketKey]);
  const data = useMemo(() => {
    if (!materials.data || !file) return null;
    const names = new Map(file.rows.map((row) => [row[0], row]));
    const queued = lines.map((line) => {
      const row = names.get(line.recipeId);
      return {
        recipeId: line.recipeId,
        name: row?.[1] ?? `Recipe ${line.recipeId}`,
        profession: row?.[2] ?? '',
        outputName: row?.[8] || row?.[1] || `Recipe ${line.recipeId}`,
        targetCraftQty: line.targetCraftQty,
      };
    });
    return shoppingFromMaterials(materials.data, queued, prefs.priceMode, prefs.lookback, readVendorOverrides());
  }, [materials.data, file, prefs.priceMode, prefs.lookback, lines]);
  const update = (next: typeof lines) => {
    if (!market) return;
    writeShop(market.key, next);
    setLines(next);
  };

  if (isLoading || materials.isLoading) return <p className="text-sm text-mist">Loading…</p>;
  if (!market || !file) return <EmptyMarket />;

  const copy = async () => {
    if (!data) return;
    await navigator.clipboard.writeText(data.auctionator);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const download = () => {
    if (!data) return;
    const blob = new Blob([data.csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'forevercraft-buy-list.csv';
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Shopping list</h1>
          <p className="text-xs text-mist">Shared reagents are combined. Target price is each mat's best buy-window average.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void copy().catch(() => alert('Clipboard unavailable. Select the string below instead.'))} className="inline-flex items-center gap-2 rounded-lg border border-gold/40 px-3 py-1.5 text-sm text-gold">
            <Copy size={14} /> {copied ? 'Copied' : 'Copy Auctionator'}
          </button>
          <button type="button" onClick={download} className="inline-flex items-center gap-2 rounded-lg border border-line px-3 py-1.5 text-sm">
            <Download size={14} /> CSV
          </button>
        </div>
      </div>
      {(isError || materials.isError) && <p className="text-sm text-loss">{((materials.error ?? error) as Error).message}</p>}
      <div className="rounded-xl border border-line bg-panel p-3">
        <h2 className="mb-2 text-sm font-semibold">Queued crafts</h2>
        {!data?.lines.length && <p className="text-sm text-mist">Nothing queued. Use + List on the screener.</p>}
        <div className="space-y-2">
          {data?.lines.map((line) => (
            <div key={line.id} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="text-xs font-bold" style={{ color: PROFESSION_META[line.profession]?.color }}>{PROFESSION_META[line.profession]?.short}</span>
              <span className="min-w-48">{line.name}</span>
              {line.outputName !== line.name && <span className="text-xs text-mist">{line.outputName}</span>}
              <input
                type="number"
                min={1}
                value={line.targetCraftQty}
                onChange={(event) => update(lines.map((row) => (row.recipeId === line.recipeId ? { ...row, targetCraftQty: Math.max(1, Number(event.target.value) || 1) } : row)))}
                className="num w-20 rounded border border-line bg-obsidian px-2 py-1"
              />
              <button type="button" className="ml-auto text-mist hover:text-loss" onClick={() => update(lines.filter((row) => row.recipeId !== line.recipeId))}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-panel">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wide text-mist">
            <tr className="border-b border-line">
              <th className="px-3 py-2">Reagent</th>
              <th className="px-3 py-2 text-right">Qty</th>
              <th className="px-3 py-2 text-right">Target max</th>
              <th className="px-3 py-2 text-right">Live</th>
              <th className="px-3 py-2">Signal</th>
              <th className="px-3 py-2">From</th>
            </tr>
          </thead>
          <tbody>
            {data?.reagents.map((row) => (
              <tr key={row.itemId} className="border-b border-line/70">
                <td className="px-3 py-2">{row.name}</td>
                <td className="num px-3 py-2 text-right">{row.totalQty}</td>
                <td className="px-3 py-2 text-right"><Gold copper={row.targetUnit} /></td>
                <td className="px-3 py-2 text-right"><Gold copper={row.liveUnit} /></td>
                <td className="px-3 py-2">
                  {row.buyNow ? <span className="rounded bg-profit/15 px-2 py-0.5 text-xs font-bold text-profit">BUY NOW</span> : <span className="text-xs text-mist">Wait</span>}
                </td>
                <td className="px-3 py-2 text-xs text-mist">{row.sources.map((source) => `${source.recipeName} ×${source.qty}`).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && (
        <div>
          <p className="mb-1 text-xs text-mist">Paste this into Auctionator in-game.</p>
          <textarea readOnly value={data.auctionator} className="num h-24 w-full rounded-lg border border-line bg-obsidian p-3 text-xs text-slate-200" />
        </div>
      )}
    </div>
  );
}
