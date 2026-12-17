import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Play,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  BackupRecord,
  Category,
  MonitoringResponse,
  RecurringExpense,
  SavingsGoal,
} from '../types';
import { formatBytes, formatDate, formatDateTime, formatINR, todayDate } from '../utils/format';

export const RecurringPage: React.FC = () => {
  const [items, setItems] = useState<RecurringExpense[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Bills');
  const [description, setDescription] = useState('');
  const [frequency, setFrequency] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [nextRunDate, setNextRunDate] = useState(todayDate());
  const [loading, setLoading] = useState(true);
  const [processMsg, setProcessMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const [rec, cats] = await Promise.all([api.listRecurring(), api.listCategories()]);
      setItems(rec);
      setCategories(cats);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load recurring schedules');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createRecurring({
        amount: Number(amount),
        category,
        description,
        frequency,
        next_run_date: nextRunDate,
      });
      setAmount('');
      setDescription('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create recurring expense');
    }
  };

  const handleProcessDue = async () => {
    setProcessMsg(null);
    try {
      const res = await api.processRecurring();
      setProcessMsg(
        res.processed > 0
          ? `Processed ${res.processed} due recurring expense(s) into Expense Service.`
          : 'No due recurring expenses pending today (duplicate processing prevented).'
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Processing failed');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Recurring Expenses</h1>
          <p className="text-sm text-slate-500">
            Recurring Expense Service (Port 8009) · Automated daily, weekly & monthly schedules
          </p>
        </div>
        <button
          type="button"
          onClick={handleProcessDue}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 whitespace-nowrap"
        >
          <Play className="h-4 w-4" />
          Process Due Expenses
        </button>
      </div>

      {processMsg && (
        <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
          {processMsg}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <form onSubmit={handleCreate} className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Add Recurring Schedule</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Amount (₹)</label>
            <input
              type="number"
              min="1"
              step="0.01"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="999"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Frequency</label>
            <select
              value={frequency}
              onChange={(e) => setFrequency(e.target.value as 'daily' | 'weekly' | 'monthly')}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Next Run Date</label>
            <input
              type="date"
              required
              value={nextRunDate}
              onChange={(e) => setNextRunDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Internet, Rent, Gym"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" /> Save Schedule
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Scheduled Items</h2>
        {loading ? (
          <div className="h-24 rounded bg-slate-100 animate-pulse" />
        ) : items.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-500">No recurring expenses configured.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4">Description</th>
                  <th className="py-2.5 pr-4">Category</th>
                  <th className="py-2.5 pr-4">Frequency</th>
                  <th className="py-2.5 pr-4">Next Run</th>
                  <th className="py-2.5 pr-4">Last Processed</th>
                  <th className="py-2.5 pr-4 text-right">Amount</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 pr-4 font-medium text-slate-900">{item.description}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{item.category}</td>
                    <td className="py-2.5 pr-4 capitalize text-slate-600">{item.frequency}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{formatDate(item.next_run_date)}</td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-500">
                      {item.last_processed_date ? formatDate(item.last_processed_date) : 'Never'}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono tabular-nums font-medium text-slate-900">
                      {formatINR(item.amount)}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.toggleRecurring(item.id);
                          await load();
                        }}
                        className="text-xs font-medium text-teal-700 hover:underline"
                      >
                        {item.is_active ? 'Pause' : 'Resume'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.deleteRecurring(item.id);
                          await load();
                        }}
                        className="p-1 text-slate-400 hover:text-red-600"
                        title="Delete schedule"
                      >
                        <Trash2 className="h-4 w-4 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export const SavingsPage: React.FC = () => {
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [title, setTitle] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [currentAmount, setCurrentAmount] = useState('');
  const [targetDate, setTargetDate] = useState('');
  const [contribMap, setContribMap] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setGoals(await api.listSavings());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createSavings({
        title,
        target_amount: Number(targetAmount),
        current_amount: Number(currentAmount || 0),
        target_date: targetDate,
      });
      setTitle('');
      setTargetAmount('');
      setCurrentAmount('');
      setTargetDate('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create savings goal');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Savings Goals</h1>
        <p className="text-sm text-slate-500">
          Savings Service (Port 8010) · Set target amounts and track milestone completion
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <form onSubmit={handleCreate} className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Create Savings Goal</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Goal Name</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Emergency Fund, Home Downpayment"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Target Amount (₹)</label>
            <input
              type="number"
              min="1"
              required
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              placeholder="200000"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Initial Saved (₹)</label>
            <input
              type="number"
              min="0"
              value={currentAmount}
              onChange={(e) => setCurrentAmount(e.target.value)}
              placeholder="25000"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Target Date</label>
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" /> Create Goal
          </button>
        </div>
      </form>

      {loading ? (
        <div className="h-32 rounded-xl border border-slate-200 bg-white animate-pulse" />
      ) : goals.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          No savings goals yet. Create your first financial milestone above.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {goals.map((g) => (
            <div key={g.id} className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">{g.title}</h3>
                  <p className="text-xs text-slate-500">
                    {g.target_date ? `Target: ${formatDate(g.target_date)}` : 'Flexible timeline'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteSavings(g.id);
                    await load();
                  }}
                  className="p-1 text-slate-400 hover:text-red-600"
                  title="Delete goal"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div>
                <div className="flex justify-between text-sm font-mono tabular-nums mb-1.5">
                  <span className="font-semibold text-teal-700">{formatINR(g.current_amount)}</span>
                  <span className="text-slate-600">
                    {g.completion_percent}% of {formatINR(g.target_amount)}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all"
                    style={{ width: `${Math.min(100, g.completion_percent)}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                <input
                  type="number"
                  min="1"
                  placeholder="Add ₹"
                  value={contribMap[g.id] || ''}
                  onChange={(e) => setContribMap({ ...contribMap, [g.id]: e.target.value })}
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const val = Number(contribMap[g.id]);
                    if (!val || val <= 0) return;
                    await api.contributeSavings(g.id, val);
                    setContribMap({ ...contribMap, [g.id]: '' });
                    await load();
                  }}
                  className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                >
                  Add Contribution
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const BackupsPage: React.FC = () => {
  const [records, setRecords] = useState<BackupRecord[]>([]);
  const [intervalMin, setIntervalMin] = useState(60);
  const [running, setRunning] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<{ id: number; files: Array<{ name: string; size_bytes: number }> } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.listBackups();
      setRecords(res.records);
      setIntervalMin(res.backup_interval_minutes);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleRunBackup = async () => {
    setRunning(true);
    try {
      await api.runBackup();
      await load();
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Backup Status</h1>
          <p className="text-sm text-slate-500">
            Backup Service (Port 8011) · Scheduled snapshots every {intervalMin} minutes across all 12 SQLite DBs
          </p>
        </div>
        <button
          type="button"
          onClick={handleRunBackup}
          disabled={running}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 whitespace-nowrap disabled:opacity-50"
        >
          <Database className="h-4 w-4" />
          {running ? 'Backing Up...' : 'Run Backup Now'}
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <h2 className="text-base font-semibold text-slate-900 mb-4">Backup History</h2>
        {loading ? (
          <div className="h-24 rounded bg-slate-100 animate-pulse" />
        ) : records.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No manual or scheduled backups triggered yet. Click "Run Backup Now" to snapshot all 12 service databases.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                  <th className="py-2.5 pr-4">Snapshot Name</th>
                  <th className="py-2.5 pr-4">Trigger</th>
                  <th className="py-2.5 pr-4">Services</th>
                  <th className="py-2.5 pr-4">Total Size</th>
                  <th className="py-2.5 pr-4">Created</th>
                  <th className="py-2.5 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-900">{rec.backup_name}</td>
                    <td className="py-2.5 pr-4 capitalize text-slate-600">{rec.trigger_type}</td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-700">{rec.services_count} DBs</td>
                    <td className="py-2.5 pr-4 font-mono tabular-nums text-slate-700">
                      {formatBytes(rec.total_size_bytes)}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-xs text-slate-500">
                      {formatDateTime(rec.created_at)}
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          const data = await api.listBackupFiles(rec.id);
                          setSelectedFiles({ id: rec.id, files: data.files });
                        }}
                        className="text-xs font-medium text-teal-700 hover:underline whitespace-nowrap"
                      >
                        View Files
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedFiles && (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Snapshot #{selectedFiles.id} Archived Database Files
            </h3>
            <button
              type="button"
              onClick={() => setSelectedFiles(null)}
              className="text-xs text-slate-500 hover:text-slate-900"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {selectedFiles.files.map((f) => (
              <div
                key={f.name}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono"
              >
                <span className="text-slate-800 truncate">{f.name}</span>
                <span className="text-slate-500 shrink-0 ml-2">{formatBytes(f.size_bytes)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const MonitoringPage: React.FC = () => {
  const [data, setData] = useState<MonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.getMonitoringHealth());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">System Health Monitoring</h1>
          <p className="text-sm text-slate-500">
            Monitoring Service (Port 8012) · Live readiness, resource load & failure detection across 12 services
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              setData(await api.resetMonitoringOverrides());
            }}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            Restore All Services
          </button>
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Run Health Sweep
          </button>
        </div>
      </div>

      {loading || !data ? (
        <div className="h-64 rounded-xl border border-slate-200 bg-white animate-pulse" />
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Overall System Status</p>
              <div className="mt-2 flex items-center gap-2">
                {data.overall_status === 'healthy' ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-red-600" />
                )}
                <span className="text-xl font-semibold capitalize text-slate-900">
                  {data.overall_status}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Service Availability</p>
              <p className="mt-2 text-xl font-semibold font-mono tabular-nums text-slate-900">
                {data.healthy_count} / {data.total_count} Online
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-xs text-slate-500">Last Sweep</p>
              <p className="mt-2 text-sm font-mono font-medium text-slate-900">
                {formatDateTime(data.checked_at)}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-slate-900">12 Microservices Inventory</h2>
              <span className="text-xs text-slate-500">
                Use Simulate Fault / High CPU to test Kubernetes-style alert detection
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-medium text-slate-500">
                    <th className="py-2.5 pr-4">Service</th>
                    <th className="py-2.5 pr-4">Port</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4 text-right">Latency</th>
                    <th className="py-2.5 pr-4 text-right">CPU %</th>
                    <th className="py-2.5 pr-4 text-right">Memory</th>
                    <th className="py-2.5 text-right">DevOps Probe Test</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.services.map((svc) => (
                    <tr key={svc.name} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-4">
                        <p className="font-mono text-xs font-semibold text-slate-900">{svc.name}</p>
                        <p className="text-xs text-slate-500">{svc.db_file}</p>
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-xs text-slate-600">{svc.port}</td>
                      <td className="py-2.5 pr-4">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                            svc.status === 'healthy' ? 'text-emerald-700' : 'text-red-600'
                          }`}
                        >
                          {svc.status === 'healthy' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {svc.status === 'healthy' ? 'Healthy' : 'Unhealthy'}
                        </span>
                        {svc.high_resource_alert && (
                          <span className="ml-2 text-xs font-medium text-amber-700">
                            · High Load
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-xs text-slate-700">
                        {svc.response_time_ms} ms
                      </td>
                      <td
                        className={`py-2.5 pr-4 text-right font-mono tabular-nums text-xs ${
                          svc.cpu_percent > 80 ? 'text-amber-700 font-semibold' : 'text-slate-700'
                        }`}
                      >
                        {svc.cpu_percent}%
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-xs text-slate-700">
                        {svc.memory_mb} MB
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={async () => {
                            setData(
                              await api.simulateServiceState({
                                service_name: svc.name,
                                simulated_down: svc.status === 'healthy',
                              })
                            );
                          }}
                          className="text-xs font-medium text-slate-700 hover:text-slate-900 underline"
                        >
                          {svc.status === 'healthy' ? 'Simulate Down' : 'Recover'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            setData(
                              await api.simulateServiceState({
                                service_name: svc.name,
                                simulated_down: false,
                                cpu_override: svc.cpu_percent > 80 ? null : 91.4,
                              })
                            );
                          }}
                          className="text-xs font-medium text-amber-700 hover:underline"
                        >
                          {svc.cpu_percent > 80 ? 'Normal CPU' : 'Spike CPU'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center gap-2 mb-4">
              <Activity className="h-4 w-4 text-slate-600" />
              <h2 className="text-base font-semibold text-slate-900">Recent Health Check History</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-left font-medium text-slate-500">
                    <th className="py-2 pr-4">Checked At</th>
                    <th className="py-2 pr-4">Service</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4 text-right">Latency</th>
                    <th className="py-2 text-right">CPU</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {data.recent_history.slice(0, 12).map((h) => (
                    <tr key={h.id}>
                      <td className="py-2 pr-4 text-slate-500">{formatDateTime(h.checked_at)}</td>
                      <td className="py-2 pr-4 text-slate-900">{h.service_name}</td>
                      <td className={`py-2 pr-4 ${h.status === 'healthy' ? 'text-emerald-700' : 'text-red-600'}`}>
                        {h.status}
                      </td>
                      <td className="py-2 pr-4 text-right tabular-nums text-slate-700">{h.response_time_ms} ms</td>
                      <td className="py-2 text-right tabular-nums text-slate-700">{h.cpu_percent}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
