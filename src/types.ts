export type PageId =
  | 'dashboard'
  | 'expenses'
  | 'income'
  | 'categories'
  | 'budgets'
  | 'analytics'
  | 'notifications'
  | 'reports'
  | 'recurring'
  | 'savings'
  | 'backups'
  | 'monitoring';

export interface UserProfile {
  id: number;
  name: string;
  email: string;
  currency: string;
  monthly_income_goal: number;
  is_demo: boolean;
  created_at?: string;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: UserProfile;
}

export interface Expense {
  id: number;
  user_id: number;
  amount: number;
  category: string;
  date: string;
  description: string;
  payment_method: string;
  created_at: string;
  updated_at: string;
}

export interface Income {
  id: number;
  user_id: number;
  amount: number;
  source: string;
  date: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: number;
  user_id: number;
  name: string;
  color: string;
  is_default: number;
  created_at: string;
}

export interface BudgetItem {
  id: number;
  user_id: number;
  category: string;
  month: string;
  limit_amount: number;
  spent_amount: number;
  remaining_amount: number;
  utilization_percent: number;
  is_exceeded: boolean;
}

export interface NotificationItem {
  id: number;
  user_id: number;
  title: string;
  message: string;
  severity: 'warning' | 'critical' | 'info';
  category: string;
  month: string;
  is_read: boolean;
  created_at: string;
}

export interface AnalyticsSummary {
  month: string;
  total_income: number;
  total_expenses: number;
  available_balance: number;
  month_income: number;
  month_expenses: number;
  monthly_budget_limit: number;
  savings_current: number;
  savings_target: number;
  category_breakdown: Array<{ category: string; total: number; count: number }>;
  monthly_trend: Array<{ month: string; income: number; expenses: number }>;
  recent_transactions: Array<{
    id: number;
    amount: number;
    label: string;
    date: string;
    description: string;
    kind: 'expense' | 'income';
  }>;
}

export interface ReportResponse {
  period: string;
  start_date: string;
  end_date: string;
  total_income: number;
  total_expenses: number;
  net_savings: number;
  expenses: Expense[];
  incomes: Income[];
}

export interface RecurringExpense {
  id: number;
  user_id: number;
  amount: number;
  category: string;
  description: string;
  frequency: 'daily' | 'weekly' | 'monthly';
  next_run_date: string;
  last_processed_date: string | null;
  is_active: boolean;
  created_at: string;
}

export interface SavingsGoal {
  id: number;
  user_id: number;
  title: string;
  target_amount: number;
  current_amount: number;
  target_date: string;
  completion_percent: number;
  created_at: string;
  updated_at: string;
}

export interface BackupRecord {
  id: number;
  backup_name: string;
  backup_path: string;
  services_count: number;
  total_size_bytes: number;
  trigger_type: string;
  status: string;
  created_at: string;
}

export interface ServiceHealth {
  name: string;
  port: number;
  status: 'healthy' | 'unhealthy';
  response_time_ms: number;
  cpu_percent: number;
  memory_mb: number;
  high_resource_alert: boolean;
  description: string;
  db_file: string;
}

export interface MonitoringResponse {
  overall_status: 'healthy' | 'degraded' | 'critical';
  healthy_count: number;
  total_count: number;
  checked_at: string;
  services: ServiceHealth[];
  recent_history: Array<{
    id: number;
    service_name: string;
    port: number;
    status: string;
    response_time_ms: number;
    cpu_percent: number;
    memory_mb: number;
    checked_at: string;
  }>;
}
