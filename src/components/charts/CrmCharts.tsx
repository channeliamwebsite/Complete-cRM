import { useState } from 'react';

export interface ChartDatum {
  label: string;
  count: number;
  subLabel?: string;
}

export function LineTrendChart({
  data,
  height = 190,
  strokeColor = '#0F2544',
}: {
  data: ChartDatum[];
  height?: number;
  strokeColor?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex h-[180px] items-center justify-center text-xs text-slate-400">
        No registration timeline data in selected scope.
      </div>
    );
  }

  const width = 520;
  const padL = 34;
  const padR = 16;
  const padT = 16;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = Math.max(1, ...data.map((d) => d.count));
  const stepX = data.length > 1 ? plotW / (data.length - 1) : 0;

  const points = data.map((d, i) => {
    const x = data.length === 1 ? padL + plotW / 2 : padL + i * stepX;
    const y = padT + plotH - (d.count / maxVal) * plotH;
    return { x, y, ...d };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;

  return (
    <div className="relative w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible">
        {[0, 0.5, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          const val = Math.round(maxVal * frac);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] tabular-nums">
                {val}
              </text>
            </g>
          );
        })}

        {points.length > 1 && <path d={areaPath} fill={strokeColor} fillOpacity={0.07} />}
        {points.length > 1 && (
          <path d={linePath} fill="none" stroke={strokeColor} strokeWidth={2.2} strokeLinejoin="round" />
        )}

        {points.map((p, idx) => (
          <g
            key={p.label}
            onMouseEnter={() => setHoverIdx(idx)}
            onMouseLeave={() => setHoverIdx(null)}
            className="cursor-pointer"
          >
            <circle
              cx={p.x}
              cy={p.y}
              r={hoverIdx === idx ? 5 : 3.5}
              fill={hoverIdx === idx ? '#B4235A' : strokeColor}
              stroke="#FFFFFF"
              strokeWidth={1.5}
            />
            {(idx === 0 || idx === points.length - 1 || points.length <= 6 || idx % 2 === 0) && (
              <text
                x={p.x}
                y={height - 8}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] tabular-nums"
              >
                {p.label.slice(5)}
              </text>
            )}
          </g>
        ))}
      </svg>

      {hoverIdx !== null && points[hoverIdx] && (
        <div className="mt-1 flex items-center justify-between text-xs text-slate-600 border-t border-slate-100 pt-1.5 tabular-nums">
          <span>Date: {points[hoverIdx].label}</span>
          <span className="font-semibold text-[#0F2544]">{points[hoverIdx].count} cumulative registrations</span>
        </div>
      )}
    </div>
  );
}

export function VerticalBarChart({
  data,
  height = 190,
  barColor = '#16325B',
}: {
  data: ChartDatum[];
  height?: number;
  barColor?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (data.length === 0) {
    return (
      <div className="flex h-[180px] items-center justify-center text-xs text-slate-400">
        No daily entries recorded yet.
      </div>
    );
  }

  const width = 520;
  const padL = 34;
  const padR = 14;
  const padT = 16;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(1, ...data.map((d) => d.count));
  const slotW = plotW / data.length;
  const barW = Math.min(34, Math.max(10, slotW * 0.62));

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto">
        {[0, 0.5, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          const val = Math.round(maxVal * frac);
          return (
            <g key={frac}>
              <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] tabular-nums">
                {val}
              </text>
            </g>
          );
        })}

        {data.map((d, idx) => {
          const h = (d.count / maxVal) * plotH;
          const x = padL + idx * slotW + (slotW - barW) / 2;
          const y = padT + plotH - h;
          return (
            <g
              key={d.label}
              onMouseEnter={() => setHoverIdx(idx)}
              onMouseLeave={() => setHoverIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={x}
                y={y}
                width={barW}
                height={Math.max(2, h)}
                rx={3}
                fill={hoverIdx === idx ? '#B4235A' : barColor}
              />
              <text
                x={x + barW / 2}
                y={height - 8}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] tabular-nums"
              >
                {d.label.length > 7 ? d.label.slice(5) : d.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hoverIdx !== null && data[hoverIdx] && (
        <div className="mt-1 flex items-center justify-between text-xs text-slate-600 border-t border-slate-100 pt-1.5 tabular-nums">
          <span>{data[hoverIdx].label}</span>
          <span className="font-semibold text-[#0F2544]">{data[hoverIdx].count} registrations</span>
        </div>
      )}
    </div>
  );
}

export function HorizontalDistributionList({
  data,
  accentColor = '#0F2544',
  unitLabel = '',
}: {
  data: ChartDatum[];
  accentColor?: string;
  unitLabel?: string;
}) {
  if (data.length === 0) {
    return <p className="py-8 text-center text-xs text-slate-400">No distribution data available.</p>;
  }
  const total = data.reduce((s, d) => s + d.count, 0) || 1;
  const max = Math.max(1, ...data.map((d) => d.count));

  return (
    <div className="space-y-3">
      {data.map((item) => {
        const pct = Math.round((item.count / total) * 100);
        const barPct = Math.round((item.count / max) * 100);
        return (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700 truncate pr-2">{item.label}</span>
              <span className="text-slate-600 tabular-nums shrink-0">
                <strong className="text-slate-900">{item.count}</strong>
                {unitLabel ? ` ${unitLabel}` : ''} · {pct}%
              </span>
            </div>
            <div className="h-2 w-full rounded bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded transition-all"
                style={{ width: `${barPct}%`, backgroundColor: accentColor }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
