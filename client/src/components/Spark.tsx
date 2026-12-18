export function Spark({ values, className }: { values: number[]; className?: string }) {
  if (!values.length) return <span className="text-mist">—</span>;
  const width = 84;
  const height = 26;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = values.length === 1 ? 0 : width / (values.length - 1);
  const points = values
    .map((value, index) => {
      const x = index * step;
      const y = height - 2 - ((value - min) / span) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const rising = values[values.length - 1] >= values[0];
  return (
    <svg width={width} height={height} className={className} aria-hidden>
      <polyline fill="none" stroke={rising ? '#34d399' : '#f87171'} strokeWidth="1.4" points={points} />
    </svg>
  );
}
