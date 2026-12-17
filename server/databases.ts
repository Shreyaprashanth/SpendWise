import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export interface ServiceDefinition {
  name: string;
  port: number;
  dbFile: string;
  description: string;
}

export const SERVICE_REGISTRY: ServiceDefinition[] = [
  { name: 'user-service', port: 8001, dbFile: 'user_service.db', description: 'Registration, login, JWT profiles & password hashing' },
  { name: 'expense-service', port: 8002, dbFile: 'expense_service.db', description: 'Expense ledger CRUD and history queries' },
  { name: 'income-service', port: 8003, dbFile: 'income_service.db', description: 'Income streams CRUD and history queries' },
  { name: 'category-service', port: 8004, dbFile: 'category_service.db', description: 'Custom & default expense categories' },
  { name: 'budget-service', port: 8005, dbFile: 'budget_service.db', description: 'Monthly & category-wise budget limit tracking' },
  { name: 'analytics-service', port: 8006, dbFile: 'analytics_service.db', description: 'Aggregated balance, category & monthly summaries' },
  { name: 'notification-service', port: 8007, dbFile: 'notification_service.db', description: 'Budget alert generation & notification inbox' },
  { name: 'report-service', port: 8008, dbFile: 'report_service.db', description: 'Daily, weekly, monthly & CSV report exports' },
  { name: 'recurring-expense-service', port: 8009, dbFile: 'recurring_expense_service.db', description: 'Scheduled daily, weekly & monthly auto-expenses' },
  { name: 'savings-service', port: 8010, dbFile: 'savings_service.db', description: 'Savings goals & completion progress' },
  { name: 'backup-service', port: 8011, dbFile: 'backup_service.db', description: 'Automated & manual database backup management' },
  { name: 'monitoring-service', port: 8012, dbFile: 'monitoring_service.db', description: 'Service availability, latency & resource telemetry' },
];

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

function openDb(filename: string): Database.Database {
  const dbPath = path.resolve(DATA_DIR, filename);
  if (!dbPath.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid database path');
  }
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

export const dbs = {
  user: openDb('user_service.db'),
  expense: openDb('expense_service.db'),
  income: openDb('income_service.db'),
  category: openDb('category_service.db'),
  budget: openDb('budget_service.db'),
  analytics: openDb('analytics_service.db'),
  notification: openDb('notification_service.db'),
  report: openDb('report_service.db'),
  recurring: openDb('recurring_expense_service.db'),
  savings: openDb('savings_service.db'),
  backup: openDb('backup_service.db'),
  monitoring: openDb('monitoring_service.db'),
};

export function initDatabases(): void {
  dbs.user.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      monthly_income_goal REAL NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  dbs.expense.exec(`
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      category TEXT NOT NULL,
      date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      payment_method TEXT NOT NULL DEFAULT 'UPI',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, date);
  `);

  dbs.income.exec(`
    CREATE TABLE IF NOT EXISTS incomes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      source TEXT NOT NULL,
      date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_incomes_user_date ON incomes(user_id, date);
  `);

  dbs.category.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#0f766e',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, name)
    );
  `);

  dbs.budget.exec(`
    CREATE TABLE IF NOT EXISTS budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      category TEXT NOT NULL,
      month TEXT NOT NULL,
      limit_amount REAL NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, category, month)
    );
  `);

  dbs.analytics.exec(`
    CREATE TABLE IF NOT EXISTS analytics_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      month TEXT NOT NULL,
      total_income REAL NOT NULL,
      total_expenses REAL NOT NULL,
      balance REAL NOT NULL,
      generated_at TEXT NOT NULL
    );
  `);

  dbs.notification.exec(`
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning',
      category TEXT NOT NULL DEFAULT 'Budget',
      month TEXT NOT NULL DEFAULT '',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  dbs.report.exec(`
    CREATE TABLE IF NOT EXISTS report_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      format TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      record_count INTEGER NOT NULL,
      generated_at TEXT NOT NULL
    );
  `);

  dbs.recurring.exec(`
    CREATE TABLE IF NOT EXISTS recurring_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      amount REAL NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      frequency TEXT NOT NULL,
      next_run_date TEXT NOT NULL,
      last_processed_date TEXT DEFAULT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
  `);

  dbs.savings.exec(`
    CREATE TABLE IF NOT EXISTS savings_goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      target_amount REAL NOT NULL,
      current_amount REAL NOT NULL DEFAULT 0,
      target_date TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  dbs.backup.exec(`
    CREATE TABLE IF NOT EXISTS backup_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      backup_name TEXT NOT NULL,
      backup_path TEXT NOT NULL,
      services_count INTEGER NOT NULL,
      total_size_bytes INTEGER NOT NULL,
      trigger_type TEXT NOT NULL DEFAULT 'manual',
      status TEXT NOT NULL DEFAULT 'completed',
      created_at TEXT NOT NULL
    );
  `);

  dbs.monitoring.exec(`
    CREATE TABLE IF NOT EXISTS health_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service_name TEXT NOT NULL,
      port INTEGER NOT NULL,
      status TEXT NOT NULL,
      response_time_ms REAL NOT NULL,
      cpu_percent REAL NOT NULL,
      memory_mb REAL NOT NULL,
      checked_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_overrides (
      service_name TEXT PRIMARY KEY,
      simulated_down INTEGER NOT NULL DEFAULT 0,
      cpu_override REAL DEFAULT NULL,
      memory_override REAL DEFAULT NULL
    );
  `);
}
