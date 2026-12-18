import { DAYS, formatHourLabel, medianNumbers, type HeatCellDto } from '@forevercraft/shared';
import { formatCopper } from '@forevercraft/shared';
import { useMemo, useState } from 'react';
import { cx } from '../lib';

function mix(a: string, b: string, t: number): string {
  const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [ar, ag, ab] = parse(a);
  const [br, bg, bb] = parse(b);
  const channel = (from: number, to: number) => Math.round(from + (to - from) * t).toString(16).padStart(2, '0');
  return `#${channel(ar, br)}${channel(ag, bg)}${channel(ab, bb)}`;
}

function axisHour(hour: number): string {
  const suffix = hour >= 12 ? 'pm' : 'am';
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h}${suffix}`;
}

function cellColor(t: number, invert: boolean): string {
  const x = invert ? 1 - t : t;
  if (x < 0.5) return mix('#059669', '#1f2937', x / 0.5);
  return mix('#1f2937', '#dc2626', (x - 0.5) / 0.5);
}

export function Heatmap({
  title,
  cells,
  mode,
  pinned,
  onPin,
}: {
  title: string;
  cells: HeatCellDto[];
  mode: 'buy' | 'sell';
  pinned: { dow: number; hour: number } | null;
  onPin: (cell: HeatCellDto) => void;
}) {
  const [hover, setHover] = useState<HeatCellDto | null>(null);
  const stats = useMemo(() => {
    const values = cells.map((cell) => cell.avg).filter((value): value is number => value != null);
    return { min: values.length ? Math.min(...values) : 0, max: values.length ? Math.max(...values) : 1, median: medianNumbers(values) };
  }, [cells]);
  const active = hover;
  const delta =
    active?.avg != null && stats.median
      ? ((active.avg - stats.median) / stats.median) * 100
      : null;
  return (
    <div className="rounded-xl border border-line bg-panel p-3 shadow-card">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
        <p className="text-[11px] text-mist">{mode === 'buy' ? 'Green = cheap mats' : 'Green = expensive crafts'}</p>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[720px]">
          <div className="mb-1 grid grid-cols-[52px_repeat(24,minmax(0,1fr))] gap-px text-[10px] text-mist">
            <span />
            {Array.from({ length: 24 }, (_, hour) => (
              <span key={hour} className="text-center">
                {hour % 3 === 0 ? axisHour(hour) : ''}
              </span>
            ))}
          </div>
          {DAYS.map((day, dow) => (
            <div key={day} className="mb-px grid grid-cols-[52px_repeat(24,minmax(0,1fr))] gap-px">
              <span className="pr-2 text-right text-[11px] leading-5 text-mist">{day}</span>
              {cells
                .filter((cell) => cell.dow === dow)
                .map((cell) => {
                  const span = stats.max - stats.min || 1;
                  const t = cell.avg == null ? 0 : (cell.avg - stats.min) / span;
                  const selected = pinned?.dow === cell.dow && pinned.hour === cell.hour;
                  return (
                    <button
                      key={cell.hour}
                      type="button"
                      onMouseEnter={() => setHover(cell)}
                      onMouseLeave={() => setHover((current) => (current === cell ? null : current))}
                      onClick={() => cell.avg != null && onPin(cell)}
                      className={cx('h-5 rounded-[2px] border', selected ? 'border-gold' : 'border-transparent', cell.avg == null && 'cursor-default border-dashed border-line/80')}
                      style={{ background: cell.avg == null ? 'transparent' : cellColor(t, mode === 'sell') }}
                      aria-label={`${day} ${formatHourLabel(cell.hour)}`}
                    />
                  );
                })}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-2 min-h-5 text-xs text-mist">
        {active?.avg != null ? (
          <>
            <span className="text-slate-200">
              {DAYS[active.dow]} {formatHourLabel(active.hour)}
            </span>
            {' · '}
            <span className="num text-slate-100">{formatCopper(Math.round(active.avg))}</span>
            {delta != null && (
              <>
                {' · '}
                <span className={(mode === 'sell' ? delta > 0 : delta < 0) ? 'text-profit' : 'text-loss'}>
                  {delta > 0 ? '+' : ''}
                  {delta.toFixed(1)}% vs median
                </span>
              </>
            )}
            {' · '}
            supply <span className="num text-slate-200">{Math.round(active.avgQuantity)}</span>
          </>
        ) : (
          'Hover a cell for the average price and supply. Click to pin a custom buy or sell hour.'
        )}
      </p>
    </div>
  );
}
