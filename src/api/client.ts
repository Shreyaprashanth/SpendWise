import type {
  AnalyticsSummary,
  AuthResponse,
  BackupRecord,
  BudgetItem,
  Category,
  Expense,
  Income,
  MonitoringResponse,
  NotificationItem,
  RecurringExpense,
  ReportResponse,
  SavingsGoal,
  UserProfile,
} from '../types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') || '/api';

// Keep JWT strictly in memory (never localStorage or sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { detail?: string };
      if (data?.detail) message = data.detail;
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const api = {
  // User Service (8001)
  register: (payload: { name: string; email: string; password: string }) =>
    request<AuthResponse>('/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
  login: (payload: { email: string; password: string }) =>
    request<AuthResponse>('/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  enterDemoMode: () => request<AuthResponse>('/auth/demo', { method: 'POST' }),
  getProfile: () => request<UserProfile>('/users/me'),
  updateProfile: (payload: { name: string; monthly_income_goal: number }) =>
    request<UserProfile>('/users/me', { method: 'PUT', body: JSON.stringify(payload) }),

  // Expense Service (8002)
  listExpenses: (params?: { category?: string; month?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'All') qs.set('category', params.category);
    if (params?.month) qs.set('month', params.month);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<Expense[]>(`/expenses${suffix}`);
  },
  createExpense: (payload: {
    amount: number;
    category: string;
    date: string;
    description: string;
    payment_method: string;
  }) => request<Expense>('/expenses', { method: 'POST', body: JSON.stringify(payload) }),
  updateExpense: (
    id: number,
    payload: {
      amount: number;
      category: string;
      date: string;
      description: string;
      payment_method: string;
    }
  ) => request<Expense>(`/expenses/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteExpense: (id: number) => request<void>(`/expenses/${id}`, { method: 'DELETE' }),

  // Income Service (8003)
  listIncome: (month?: string) =>
    request<Income[]>(month ? `/income?month=${encodeURIComponent(month)}` : '/income'),
  createIncome: (payload: { amount: number; source: string; date: string; description: string }) =>
    request<Income>('/income', { method: 'POST', body: JSON.stringify(payload) }),
  updateIncome: (
    id: number,
    payload: { amount: number; source: string; date: string; description: string }
  ) => request<Income>(`/income/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteIncome: (id: number) => request<void>(`/income/${id}`, { method: 'DELETE' }),

  // Category Service (8004)
  listCategories: () => request<Category[]>('/categories'),
  createCategory: (payload: { name: string; color: string }) =>
    request<Category>('/categories', { method: 'POST', body: JSON.stringify(payload) }),
  updateCategory: (id: number, payload: { name: string; color: string }) =>
    request<Category>(`/categories/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteCategory: (id: number) => request<void>(`/categories/${id}`, { method: 'DELETE' }),

  // Budget Service (8005)
  listBudgets: (month: string) => request<BudgetItem[]>(`/budgets?month=${encodeURIComponent(month)}`),
  upsertBudget: (payload: { category: string; month: string; limit_amount: number }) =>
    request<BudgetItem>('/budgets', { method: 'POST', body: JSON.stringify(payload) }),
  deleteBudget: (id: number) => request<void>(`/budgets/${id}`, { method: 'DELETE' }),

  // Analytics Service (8006)
  getAnalyticsSummary: (month: string) =>
    request<AnalyticsSummary>(`/analytics/summary?month=${encodeURIComponent(month)}`),

  // Notification Service (8007)
  listNotifications: () => request<NotificationItem[]>('/notifications'),
  markNotificationRead: (id: number) =>
    request<{ id: number; is_read: boolean }>(`/notifications/${id}/read`, { method: 'PATCH' }),
  markAllNotificationsRead: () =>
    request<{ status: string }>('/notifications/read-all', { method: 'POST' }),

  // Report Service (8008)
  getReport: (params: { period: string; start_date?: string; end_date?: string }) => {
    const qs = new URLSearchParams({ period: params.period });
    if (params.start_date) qs.set('start_date', params.start_date);
    if (params.end_date) qs.set('end_date', params.end_date);
    return request<ReportResponse>(`/reports?${qs.toString()}`);
  },
  downloadReportCsv: async (params: { period: string; start_date?: string; end_date?: string }) => {
    const qs = new URLSearchParams({ period: params.period });
    if (params.start_date) qs.set('start_date', params.start_date);
    if (params.end_date) qs.set('end_date', params.end_date);
    const headers = new Headers();
    if (memoryToken) headers.set('Authorization', `Bearer ${memoryToken}`);
    const res = await fetch(`${API_BASE}/reports/export?${qs.toString()}`, { headers });
    if (!res.ok) throw new Error('Failed to export CSV report');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `spendwise-${params.period}-report.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },

  // Recurring Expense Service (8009)
  listRecurring: () => request<RecurringExpense[]>('/recurring'),
  createRecurring: (payload: {
    amount: number;
    category: string;
    description: string;
    frequency: 'daily' | 'weekly' | 'monthly';
    next_run_date: string;
  }) => request<RecurringExpense>('/recurring', { method: 'POST', body: JSON.stringify(payload) }),
  processRecurring: () =>
    request<{ processed: number; items: Array<{ id: number; description: string; amount: number; date: string }> }>(
      '/recurring/process',
      { method: 'POST' }
    ),
  toggleRecurring: (id: number) =>
    request<{ id: number; is_active: boolean }>(`/recurring/${id}/toggle`, { method: 'PATCH' }),
  deleteRecurring: (id: number) => request<void>(`/recurring/${id}`, { method: 'DELETE' }),

  // Savings Service (8010)
  listSavings: () => request<SavingsGoal[]>('/savings'),
  createSavings: (payload: {
    title: string;
    target_amount: number;
    current_amount: number;
    target_date: string;
  }) => request<SavingsGoal>('/savings', { method: 'POST', body: JSON.stringify(payload) }),
  contributeSavings: (id: number, amount: number) =>
    request<SavingsGoal>(`/savings/${id}/contribute`, {
      method: 'PATCH',
      body: JSON.stringify({ amount }),
    }),
  deleteSavings: (id: number) => request<void>(`/savings/${id}`, { method: 'DELETE' }),

  // Backup Service (8011)
  listBackups: () =>
    request<{ backup_interval_minutes: number; backup_directory: string; records: BackupRecord[] }>('/backups'),
  runBackup: () => request<BackupRecord>('/backups/run', { method: 'POST', body: JSON.stringify({ trigger_type: 'manual' }) }),
  listBackupFiles: (id: number) =>
    request<{ files: Array<{ name: string; size_bytes: number }> }>(`/backups/${id}/files`),

  // Monitoring Service (8012)
  getMonitoringHealth: () => request<MonitoringResponse>('/monitoring/health'),
  simulateServiceState: (payload: {
    service_name: string;
    simulated_down: boolean;
    cpu_override?: number | null;
  }) => request<MonitoringResponse>('/monitoring/simulate', { method: 'POST', body: JSON.stringify(payload) }),
  resetMonitoringOverrides: () => request<MonitoringResponse>('/monitoring/reset', { method: 'POST' }),
};
