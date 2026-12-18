import { splitCopper } from '@forevercraft/shared';
import { cx } from '../lib';

export function Gold({
  copper,
  signed = false,
  className,
}: {
  copper: number | null | undefined;
  signed?: boolean;
  className?: string;
}) {
  if (copper == null || !Number.isFinite(copper)) return <span className="num text-mist">—</span>;
  const { sign, gold, silver, copper: coins } = splitCopper(copper);
  const tone = signed ? (copper > 0 ? 'text-profit' : copper < 0 ? 'text-loss' : 'text-slate-100') : 'text-slate-100';
  return (
    <span className={cx('num whitespace-nowrap', tone, className)}>
      {sign < 0 ? '-' : signed && copper > 0 ? '+' : ''}
      {gold > 0 && (
        <>
          {gold}
          <span className="text-gold">g</span>{' '}
        </>
      )}
      {(silver > 0 || gold > 0) && (silver > 0 || coins > 0 || gold === 0) && silver > 0 && (
        <>
          {silver}
          <span className="text-amber-200/80">s</span>{' '}
        </>
      )}
      {(coins > 0 || (gold === 0 && silver === 0)) && (
        <>
          {coins}
          <span className="text-orange-300/70">c</span>
        </>
      )}
    </span>
  );
}

export function Pct({ value, className }: { value: number | null | undefined; className?: string }) {
  if (value == null || !Number.isFinite(value)) return <span className="num text-mist">—</span>;
  const pct = value * 100;
  return (
    <span className={cx('num', pct > 0 ? 'text-profit' : pct < 0 ? 'text-loss' : 'text-slate-200', className)}>
      {pct > 0 ? '+' : ''}
      {pct.toFixed(1)}%
    </span>
  );
}
