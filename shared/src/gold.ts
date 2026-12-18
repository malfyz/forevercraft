export interface CopperParts {
  sign: -1 | 1;
  gold: number;
  silver: number;
  copper: number;
}

/** Split an integer copper amount into gold / silver / copper. 10000 copper = 1g. */
export function splitCopper(copper: number): CopperParts {
  const sign: -1 | 1 = copper < 0 ? -1 : 1;
  let rest = Math.abs(Math.round(copper));
  const gold = Math.floor(rest / 10_000);
  rest -= gold * 10_000;
  const silver = Math.floor(rest / 100);
  const coins = rest - silver * 100;
  return { sign, gold, silver, copper: coins };
}

/** Format copper as `14g 82s 50c`. Zero denominations are omitted; zero is `0c`. */
export function formatCopper(copper: number): string {
  const { sign, gold, silver, copper: coins } = splitCopper(copper);
  const parts: string[] = [];
  if (gold) parts.push(`${gold}g`);
  if (silver) parts.push(`${silver}s`);
  if (coins || parts.length === 0) parts.push(`${coins}c`);
  return (sign < 0 ? '-' : '') + parts.join(' ');
}

export function formatCopperSigned(copper: number): string {
  const text = formatCopper(copper);
  if (copper > 0) return `+${text}`;
  return text;
}

export function copperFromParts(gold: number, silver: number, copper: number): number {
  const g = Number.isFinite(gold) ? Math.round(gold) : 0;
  const s = Number.isFinite(silver) ? Math.round(silver) : 0;
  const c = Number.isFinite(copper) ? Math.round(copper) : 0;
  return g * 10_000 + s * 100 + c;
}

export function formatPercent(ratio: number | null | undefined, digits = 1): string {
  if (ratio == null || !Number.isFinite(ratio)) return '—';
  const pct = ratio * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(digits)}%`;
}

export function formatRoi(profit: number | null, cost: number | null): string {
  if (profit == null || cost == null || cost <= 0) return '—';
  return formatPercent(profit / cost);
}
