"use client";

import { useState } from "react";

/** Small charts for the dashboard, one colour each, with no chart library. */

export function RankedBars({
  items,
  color = "#6366f1",
  formatValue = (v: number) => String(v)
}: {
  items: { label: string; value: number }[];
  color?: string;
  formatValue?: (v: number) => string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value));

  if (items.length === 0) {
    return <p className="text-xs text-slate-400 py-6 text-center">No data yet.</p>;
  }

  return (
    <ul className="space-y-2.5">
      {items.map((item) => {
        const widthPct = item.value === 0 ? 0 : Math.max(3, (item.value / max) * 100);
        return (
          <li key={item.label}>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="font-medium text-slate-700 truncate">{item.label}</span>
              <span className="text-slate-500 tabular-nums ml-2 shrink-0">{formatValue(item.value)}</span>
            </div>
            <div className="h-[10px] rounded-full bg-slate-100 overflow-hidden" title={`${item.label}: ${formatValue(item.value)}`}>
              <div
                className="h-full rounded-full transition-all duration-500 hover:brightness-110"
                style={{ width: `${widthPct}%`, backgroundColor: color }}
              />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** A round top for the axis, in quarters or halves that are whole numbers. */
function axisTicks(max: number): number[] {
  if (max <= 4) return Array.from({ length: Math.max(1, max) + 1 }, (_, i) => i);
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough)!);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

/** One series over time. Hovering or tapping a bar names it; the same numbers are in a table below. */
export function ColumnChart({ columns, unit, columnName }: { columns: Array<{ key: string; short: string; full: string; value: number }>; unit: string; columnName: string }) {
  const [active, setActive] = useState<number | null>(null);
  const ticks = axisTicks(Math.max(0, ...columns.map((c) => c.value)));
  const top = ticks[ticks.length - 1]!;
  const labelEvery = Math.ceil(columns.length / 6);
  const hovered = active === null ? undefined : columns[active];
  const amount = (n: number) => `${n.toLocaleString("en-IN")} ${unit}${n === 1 ? "" : "s"}`;

  return (
    <div>
      <div aria-hidden className="flex gap-2 text-[11px] text-slate-500 tabular-nums">
        <div className="relative h-44 w-7 shrink-0">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2" style={{ bottom: `${(t / top) * 100}%` }}>
              {t.toLocaleString("en-IN")}
            </span>
          ))}
        </div>
        <div className="flex-1 min-w-0">
          <div className="relative h-44" onMouseLeave={() => setActive(null)}>
            {ticks.map((t) => (
              <div key={t} className={`absolute inset-x-0 border-t ${t === 0 ? "border-slate-300" : "border-slate-100"}`} style={{ bottom: `${(t / top) * 100}%` }} />
            ))}
            <div className="relative flex h-full">
              {columns.map((c, i) => (
                <div key={c.key} className="flex-1 min-w-0 px-px flex items-end justify-center" onMouseEnter={() => setActive(i)} onClick={() => setActive(i)}>
                  <div className={`w-full max-w-[24px] rounded-t transition-colors ${active === i ? "bg-brand-400" : "bg-brand-600"}`} style={{ height: `${(c.value / top) * 100}%` }} />
                </div>
              ))}
            </div>
            {hovered && (
              <div
                className="absolute z-10 bottom-full mb-1 pointer-events-none whitespace-nowrap rounded-lg bg-slate-900 text-white px-2.5 py-1.5 text-xs shadow-popover"
                // Slides from left-aligned to right-aligned so it never leaves the chart.
                style={{ left: `${((active! + 0.5) / columns.length) * 100}%`, transform: `translateX(-${((active! + 0.5) / columns.length) * 100}%)` }}
              >
                <span className="font-semibold">{amount(hovered.value)}</span> <span className="text-slate-300">{hovered.full}</span>
              </div>
            )}
          </div>
          <div className="flex mt-1.5 h-4">
            {columns.map((c, i) => (
              <div key={c.key} className="flex-1 min-w-0 flex justify-center">
                {/* Counted from the end, so the latest is always named. */}
                {(columns.length - 1 - i) % labelEvery === 0 && <span className="whitespace-nowrap">{c.short}</span>}
              </div>
            ))}
          </div>
        </div>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-xs link w-fit py-1">See the numbers</summary>
        <div className="max-h-64 overflow-y-auto mt-2">
          <table className="w-full max-w-sm">
            <thead>
              <tr className="text-xs text-slate-500 text-left">
                <th scope="col" className="font-medium py-1">{columnName}</th>
                <th scope="col" className="font-medium py-1 text-right">{unit.charAt(0).toUpperCase() + unit.slice(1)}s</th>
              </tr>
            </thead>
            <tbody>
              {[...columns].reverse().map((c) => (
                <tr key={c.key} className="border-t border-slate-100">
                  <th scope="row" className="text-left font-normal text-slate-700 py-1.5">{c.full}</th>
                  <td className="text-right tabular-nums text-slate-900">{c.value.toLocaleString("en-IN")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
