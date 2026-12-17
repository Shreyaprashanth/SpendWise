import React from 'react';
import { formatINR } from '../utils/format';

const PALETTE = ['#0f766e', '#0369a1', '#7c3aed', '#d97706', '#db2777', '#475569', '#059669'];

interface CategoryChartProps {
  data: Array<{ category: string; total: number; count: number }>;
  categoryColors?: Record<string, string>;
}

export const CategoryBreakdownChart: React.FC<CategoryChartProps> = ({ data, categoryColors }) => {
  const total = data.reduce((sum, item) => sum + item.total, 0);

  if (data.length === 0 || total === 0) {
    return (
      <div className="py-12 text-center text-sm text-slate-500">
        No expense entries recorded for this period yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex h-3 w-full overflow-hidden rounded bg-slate-100">
        {data.map((item, idx) => {
          const pct = (item.total / total) * 100;
          const color = categoryColors?.[item.category] || PALETTE[idx % PALETTE.length];
          return (
            <div
              key={item.category}
              style={{ width: `${pct}%`, backgroundColor: color }}
              title={`${item.category}: ${formatINR(item.total)} (${pct.toFixed(1)}%)`}
            />
          );
        })}
      </div>

      <div className="divide-y divide-slate-100">
        {data.map((item, idx) => {
          const pct = (item.total / total) * 100;
          const color = categoryColors?.[item.category] || PALETTE[idx % PALETTE.length];
          return (
            <div key={item.category} className="flex items-center justify-between py-2.5 text-sm">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-xs"
                  style={{ backgroundColor: color }}
                  aria-hidden="true"
                />
                <span className="font-medium text-slate-800 truncate">{item.category}</span>
                <span className="text-xs text-slate-400">
                  · {item.count} {item.count === 1 ? 'entry' : 'entries'}
                </span>
              </div>
              <div className="flex items-center gap-4 shrink-0 font-mono tabular-nums">
                <span className="text-xs text-slate-500 w-12 text-right">{pct.toFixed(1)}%</span>
                <span className="font-medium text-slate-900 w-28 text-right">{formatINR(item.total)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface MonthlyChartProps {
  data: Array<{ month: string; income: number; expenses: number }>;
}

export const MonthlyComparisonChart: React.FC<MonthlyChartProps> = ({ data }) => {
  if (data.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-slate-500">
        Add income or expense records to view monthly trends.
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => [d.income, d.expenses])
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end gap-5 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" aria-hidden="true" />
          Income
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-slate-800" aria-hidden="true" />
          Expenses
        </span>
      </div>

      <div className="grid gap-3 pt-2" style={{ gridTemplateColumns: `repeat(${Math.min(data.length, 6)}, minmax(0, 1fr))` }}>
        {data.slice(-6).map((item) => {
          const incPct = Math.max(2, Math.round((item.income / maxVal) * 100));
          const expPct = Math.max(2, Math.round((item.expenses / maxVal) * 100));
          return (
            <div key={item.month} className="flex flex-col items-center">
              <div className="flex h-40 w-full items-end justify-center gap-1.5 border-b border-slate-200 pb-2 px-1">
                <div
                  className="w-5 bg-emerald-600 rounded-t-xs transition-all"
                  style={{ height: `${item.income === 0 ? 2 : incPct}%` }}
                  title={`Income (${item.month}): ${formatINR(item.income)}`}
                />
                <div
                  className="w-5 bg-slate-800 rounded-t-xs transition-all"
                  style={{ height: `${item.expenses === 0 ? 2 : expPct}%` }}
                  title={`Expenses (${item.month}): ${formatINR(item.expenses)}`}
                />
              </div>
              <span className="mt-2 font-mono text-xs text-slate-600 tabular-nums">{item.month}</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {formatINR(item.expenses)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
