import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Bell, Plus } from 'lucide-react';
import { api } from '../api/client';
import { CategoryBreakdownChart, MonthlyComparisonChart } from '../components/Charts';
import type { AnalyticsSummary, Category, NotificationItem, PageId } from '../types';
import { currentMonth, formatDate, formatINR } from '../utils/format';

interface DashboardPageProps {
  onNavigate: (page: PageId) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const [month, setMonth] = useState(currentMonth());
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = async (targetMonth: string) => {
    setLoading(true);
    setError(null);
    try {
      const [sum, cats, notifs] = await Promise.all([
        api.getAnalyticsSummary(targetMonth),
        api.listCategories(),
        api.listNotifications(),
      ]);
      setSummary(sum);
      setCategories(cats);
      setNotifications(notifs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData(month);
  }, [month]);

  const colorMap = categories.reduce<Record<string, string>>((acc, c) => {
    acc[c.name] = c.color;
    return acc;
  }, {});

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-28 rounded-xl border border-slate-200 bg-white animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 rounded-xl border border-slate-200 bg-white animate-pulse" />
          <div className="h-72 rounded-xl border border-slate-200 bg-white animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-800">
        {error || 'Unable to load dashboard metrics.'}
      </div>
    );
  }

  const budgetPct =
    summary.monthly_budget_limit > 0
      ? Math.round((summary.month_expenses / summary.monthly_budget_limit) * 100)
      : 0;
  const savingsPct =
    summary.savings_target > 0
      ? Math.min(100, Math.round((summary.savings_current / summary.savings_target) * 100))
      : 0;
  const unreadNotifs = notifications.filter((n) => !n.is_read);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Financial Overview</h1>
          <p className="text-sm text-slate-500">
            Aggregated across Expense, Income, Budget, Savings, and Notification services
          </p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            aria-label="Filter dashboard month"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-800 focus:border-teal-700 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => onNavigate('expenses')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            Add Expense
          </button>
        </div>
      </div>

      {/* 5 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Income</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-700">
            {formatINR(summary.total_income)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {month}: {formatINR(summary.month_income)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Total Expenses</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatINR(summary.total_expenses)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            {month}: {formatINR(summary.month_expenses)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Available Balance</p>
          <p
            className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
              summary.available_balance >= 0 ? 'text-slate-900' : 'text-red-600'
            }`}
          >
            {formatINR(summary.available_balance)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">Net across all accounts</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Monthly Budget ({month})</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {summary.monthly_budget_limit > 0 ? formatINR(summary.monthly_budget_limit) : 'Not set'}
          </p>
          <p
            className={`mt-1.5 text-xs font-mono tabular-nums ${
              budgetPct > 100
                ? 'text-red-600 font-medium'
                : budgetPct >= 85
                  ? 'text-amber-700 font-medium'
                  : 'text-slate-500'
            }`}
          >
            {summary.monthly_budget_limit > 0
              ? `${budgetPct}% utilized`
              : 'Configure in Budgets'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-xs font-medium text-slate-500">Savings Progress</p>
          <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-teal-700">
            {savingsPct}%
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums truncate">
            {formatINR(summary.savings_current)} / {formatINR(summary.savings_target)}
          </p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Expense by Category</h2>
              <p className="text-xs text-slate-500">Spending distribution for {month}</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
            >
              View Analytics
            </button>
          </div>
          <CategoryBreakdownChart data={summary.category_breakdown} categoryColors={colorMap} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Monthly Spending vs Income</h2>
              <p className="text-xs text-slate-500">Recent 6-month cash flow</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
            >
              Export Reports
            </button>
          </div>
          <MonthlyComparisonChart data={summary.monthly_trend} />
        </div>
      </div>

      {/* Recent Transactions + Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-semibold text-slate-900">Recent Transactions</h2>
            <button
              type="button"
              onClick={() => onNavigate('expenses')}
              className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
            >
              All Expenses
            </button>
          </div>

          {summary.recent_transactions.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm text-slate-500">No transactions yet. Log your first expense or income.</p>
              <div className="mt-4 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigate('expenses')}
                  className="px-4 py-2 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800"
                >
                  Log First Expense
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('income')}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium hover:bg-slate-50"
                >
                  Add Income
                </button>
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-2.5 pr-4">Details</th>
                    <th className="py-2.5 pr-4">Date</th>
                    <th className="py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.recent_transactions.map((tx) => (
                    <tr key={`${tx.kind}-${tx.id}`} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-4">
                        <div className="flex items-center gap-2">
                          {tx.kind === 'income' ? (
                            <ArrowUpRight className="h-4 w-4 text-emerald-600 shrink-0" />
                          ) : (
                            <ArrowDownRight className="h-4 w-4 text-slate-500 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {tx.description || tx.label}
                            </p>
                            <p className="text-xs text-slate-500">
                              {tx.label} · {tx.kind === 'income' ? 'Income' : 'Expense'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 text-xs font-mono text-slate-500 whitespace-nowrap">
                        {formatDate(tx.date)}
                      </td>
                      <td
                        className={`py-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                          tx.kind === 'income' ? 'text-emerald-700' : 'text-slate-900'
                        }`}
                      >
                        {tx.kind === 'income' ? '+' : '-'}
                        {formatINR(tx.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-slate-600" />
              <h2 className="text-base font-semibold text-slate-900">
                Budget Notifications ({unreadNotifs.length} unread)
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
            >
              View All
            </button>
          </div>

          {notifications.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              All budgets are within limits. Alerts appear here automatically when spending exceeds thresholds.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {notifications.slice(0, 5).map((n) => (
                <div key={n.id} className="py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <AlertTriangle
                        className={`h-4 w-4 shrink-0 ${
                          n.severity === 'critical' ? 'text-red-600' : 'text-amber-600'
                        }`}
                      />
                      <span className="text-sm font-medium text-slate-900">{n.title}</span>
                    </div>
                    <span className="text-xs text-slate-400 whitespace-nowrap">
                      {n.is_read ? 'Read' : 'Unread'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600 pl-6">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
