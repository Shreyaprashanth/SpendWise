import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import { CategoryBreakdownChart, MonthlyComparisonChart } from '../components/Charts';
import type {
  AnalyticsSummary,
  BudgetItem,
  Category,
  NotificationItem,
  ReportResponse,
} from '../types';
import { currentMonth, formatDate, formatDateTime, formatINR } from '../utils/format';

export const BudgetsPage: React.FC = () => {
  const [month, setMonth] = useState(currentMonth());
  const [budgets, setBudgets] = useState<BudgetItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [category, setCategory] = useState('Overall');
  const [limitAmount, setLimitAmount] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [bList, cList] = await Promise.all([api.listBudgets(month), api.listCategories()]);
      setBudgets(bList);
      setCategories(cList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load budgets');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [month]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const val = Number(limitAmount);
    if (!val || val <= 0) {
      setError('Budget limit must be positive');
      return;
    }
    try {
      await api.upsertBudget({ category, month, limit_amount: val });
      setLimitAmount('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save budget');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Budgets</h1>
          <p className="text-sm text-slate-500">
            Budget Service (Port 8005) · Tracks limits and alerts Notification Service when exceeded
          </p>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
        />
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Set Monthly or Category Budget</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Scope / Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="Overall">Overall Monthly Budget</option>
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Monthly Limit (₹)</label>
            <input
              type="number"
              min="1"
              required
              value={limitAmount}
              onChange={(e) => setLimitAmount(e.target.value)}
              placeholder="15000"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap"
          >
            Save Budget Limit
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Budget Utilization ({month})</h2>
        {loading ? (
          <div className="h-24 rounded bg-slate-100 animate-pulse" />
        ) : budgets.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No budgets configured for {month}. Set an Overall or category budget above.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {budgets.map((b) => {
              const barPct = Math.min(100, b.utilization_percent);
              return (
                <div key={b.id} className="py-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">{b.category}</span>
                      <span className="text-xs text-slate-500">· {b.month}</span>
                      {b.is_exceeded ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600">
                          <AlertTriangle className="h-3.5 w-3.5" /> Limit Exceeded
                        </span>
                      ) : b.utilization_percent >= 85 ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700">
                          <AlertTriangle className="h-3.5 w-3.5" /> Near Limit
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" /> On Track
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-4 font-mono tabular-nums text-sm">
                      <span className="text-slate-700">
                        {formatINR(b.spent_amount)} / {formatINR(b.limit_amount)}
                      </span>
                      <span
                        className={`text-xs font-medium ${
                          b.remaining_amount < 0 ? 'text-red-600' : 'text-slate-600'
                        }`}
                      >
                        {b.remaining_amount >= 0
                          ? `${formatINR(b.remaining_amount)} left`
                          : `${formatINR(Math.abs(b.remaining_amount))} over`}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteBudget(b.id);
                          await loadData();
                        }}
                        className="p-1 text-slate-400 hover:text-red-600"
                        title="Delete budget"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <div className="h-2 w-full rounded bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        b.is_exceeded
                          ? 'bg-red-600'
                          : b.utilization_percent >= 85
                            ? 'bg-amber-500'
                            : 'bg-teal-600'
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export const AnalyticsPage: React.FC = () => {
  const [month, setMonth] = useState(currentMonth());
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .getAnalyticsSummary(month)
      .then(setSummary)
      .finally(() => setLoading(false));
  }, [month]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Analytics</h1>
          <p className="text-sm text-slate-500">
            Analytics Service (Port 8006) · Category reports & multi-month cash flow summaries
          </p>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono"
        />
      </div>

      {loading || !summary ? (
        <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Month Income ({month})</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-700">
                {formatINR(summary.month_income)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Month Expenses ({month})</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {formatINR(summary.month_expenses)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Monthly Net Cash Flow</p>
              <p
                className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
                  summary.month_income - summary.month_expenses >= 0
                    ? 'text-teal-700'
                    : 'text-red-600'
                }`}
              >
                {formatINR(summary.month_income - summary.month_expenses)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-slate-900 mb-4">Category Spending Report</h2>
              <CategoryBreakdownChart data={summary.category_breakdown} />
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="text-base font-semibold text-slate-900 mb-4">Monthly Summaries</h2>
              <MonthlyComparisonChart data={summary.monthly_trend} />
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export const NotificationsPage: React.FC = () => {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setItems(await api.listNotifications());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Notifications</h1>
          <p className="text-sm text-slate-500">
            Notification Service (Port 8007) · Real-time budget alerts & threshold warnings
          </p>
        </div>
        {items.some((n) => !n.is_read) && (
          <button
            type="button"
            onClick={async () => {
              await api.markAllNotificationsRead();
              await load();
            }}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Mark All Read
          </button>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        {loading ? (
          <div className="h-24 rounded bg-slate-100 animate-pulse" />
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-500">
            No notifications yet. Budget limit breaches or warnings appear here automatically.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((n) => (
              <div key={n.id} className="py-4 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <AlertTriangle
                      className={`h-4 w-4 shrink-0 ${
                        n.severity === 'critical' ? 'text-red-600' : 'text-amber-600'
                      }`}
                    />
                    <span className="font-semibold text-slate-900">{n.title}</span>
                    <span className="text-xs text-slate-500">
                      · {n.category} · {formatDateTime(n.created_at)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600 pl-6">{n.message}</p>
                </div>
                {!n.is_read ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.markNotificationRead(n.id);
                      await load();
                    }}
                    className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap shrink-0"
                  >
                    Mark read
                  </button>
                ) : (
                  <span className="text-xs text-slate-400 whitespace-nowrap shrink-0">Read</span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export const ReportsPage: React.FC = () => {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [report, setReport] = useState<ReportResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const loadReport = async (p: 'daily' | 'weekly' | 'monthly') => {
    setLoading(true);
    try {
      setReport(await api.getReport({ period: p }));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadReport(period);
  }, [period]);

  const handleExport = async () => {
    setExporting(true);
    try {
      await api.downloadReportCsv({ period });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Financial Reports</h1>
          <p className="text-sm text-slate-500">
            Report Service (Port 8008) · Daily, weekly, and monthly summaries with CSV export
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  period === p ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleExport}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
        </div>
      </div>

      {loading || !report ? (
        <div className="h-56 rounded-xl border border-slate-200 bg-white animate-pulse" />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Window</p>
              <p className="mt-2 text-sm font-mono font-semibold text-slate-900">
                {formatDate(report.start_date)} – {formatDate(report.end_date)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Total Income</p>
              <p className="mt-2 text-xl font-semibold font-mono tabular-nums text-emerald-700">
                {formatINR(report.total_income)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Total Expenses</p>
              <p className="mt-2 text-xl font-semibold font-mono tabular-nums text-slate-900">
                {formatINR(report.total_expenses)}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Net Period Savings</p>
              <p
                className={`mt-2 text-xl font-semibold font-mono tabular-nums ${
                  report.net_savings >= 0 ? 'text-teal-700' : 'text-red-600'
                }`}
              >
                {formatINR(report.net_savings)}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-semibold text-slate-900 mb-4">
              Itemized Expenses ({report.expenses.length})
            </h2>
            {report.expenses.length === 0 ? (
              <p className="text-sm text-slate-500 py-6 text-center">
                No expenses logged in this {period} window.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                      <th className="py-2 pr-4">Date</th>
                      <th className="py-2 pr-4">Category</th>
                      <th className="py-2 pr-4">Description</th>
                      <th className="py-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.expenses.map((e) => (
                      <tr key={e.id}>
                        <td className="py-2 pr-4 font-mono text-xs text-slate-600">{formatDate(e.date)}</td>
                        <td className="py-2 pr-4 font-medium text-slate-900">{e.category}</td>
                        <td className="py-2 pr-4 text-slate-600">{e.description || '—'}</td>
                        <td className="py-2 text-right font-mono tabular-nums text-slate-900">
                          {formatINR(e.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
