import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BACKUP_DIR, DATA_DIR, SERVICE_REGISTRY, dbs } from './databases.ts';
import { hashPassword } from './auth.ts';

export const DEFAULT_CATEGORIES = [
  { name: 'Food', color: '#0f766e' },
  { name: 'Travel', color: '#0369a1' },
  { name: 'Shopping', color: '#7c3aed' },
  { name: 'Bills', color: '#d97706' },
  { name: 'Entertainment', color: '#db2777' },
];

export function seedDefaultCategories(userId: number): void {
  const now = new Date().toISOString();
  const stmt = dbs.category.prepare(
    `INSERT OR IGNORE INTO categories (user_id, name, color, is_default, created_at)
     VALUES (?, ?, ?, 1, ?)`
  );
  for (const cat of DEFAULT_CATEGORIES) {
    stmt.run(userId, cat.name, cat.color, now);
  }
}

export function currentMonthKey(dateStr?: string): string {
  if (dateStr && /^\d{4}-\d{2}/.test(dateStr)) {
    return dateStr.slice(0, 7);
  }
  return new Date().toISOString().slice(0, 7);
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function evaluateBudgetViolations(userId: number, month: string, category?: string): void {
  const budgets = dbs.budget
    .prepare(`SELECT * FROM budgets WHERE user_id = ? AND month = ?`)
    .all(userId, month) as Array<{
      id: number;
      category: string;
      month: string;
      limit_amount: number;
    }>;

  if (budgets.length === 0) return;

  const expenses = dbs.expense
    .prepare(`SELECT category, SUM(amount) as total FROM expenses WHERE user_id = ? AND substr(date, 1, 7) = ? GROUP BY category`)
    .all(userId, month) as Array<{ category: string; total: number }>;

  const totalSpent = expenses.reduce((sum, row) => sum + Number(row.total || 0), 0);
  const byCategory = new Map<string, number>();
  for (const row of expenses) {
    byCategory.set(row.category, Number(row.total || 0));
  }

  const now = new Date().toISOString();

  for (const b of budgets) {
    if (category && b.category !== 'Overall' && b.category !== category) continue;
    const spent = b.category === 'Overall' ? totalSpent : (byCategory.get(b.category) ?? 0);
    if (b.limit_amount <= 0) continue;

    const ratio = spent / b.limit_amount;
    if (ratio >= 1) {
      const title = `Budget Exceeded: ${b.category} (${month})`;
      const existing = dbs.notification
        .prepare(`SELECT id FROM notifications WHERE user_id = ? AND title = ? AND severity = 'critical'`)
        .get(userId, title);
      const message = `${b.category} spending reached ₹${spent.toLocaleString('en-IN')} against your ₹${b.limit_amount.toLocaleString('en-IN')} limit.`;
      if (!existing) {
        dbs.notification
          .prepare(
            `INSERT INTO notifications (user_id, title, message, severity, category, month, is_read, created_at)
             VALUES (?, ?, ?, 'critical', ?, ?, 0, ?)`
          )
          .run(userId, title, message, b.category, month, now);
      } else {
        dbs.notification
          .prepare(`UPDATE notifications SET message = ?, is_read = 0, created_at = ? WHERE id = ?`)
          .run(message, now, (existing as { id: number }).id);
      }
    } else if (ratio >= 0.85) {
      const title = `Budget Warning: ${b.category} (${month})`;
      const existing = dbs.notification
        .prepare(`SELECT id FROM notifications WHERE user_id = ? AND title = ? AND severity = 'warning'`)
        .get(userId, title);
      const pct = Math.round(ratio * 100);
      const message = `${b.category} spending is at ${pct}% (₹${spent.toLocaleString('en-IN')} of ₹${b.limit_amount.toLocaleString('en-IN')}).`;
      if (!existing) {
        dbs.notification
          .prepare(
            `INSERT INTO notifications (user_id, title, message, severity, category, month, is_read, created_at)
             VALUES (?, ?, ?, 'warning', ?, ?, 0, ?)`
          )
          .run(userId, title, message, b.category, month, now);
      }
    }
  }
}

export function advanceDate(dateStr: string, frequency: string): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return todayIsoDate();
  if (frequency === 'daily') {
    dt.setUTCDate(dt.getUTCDate() + 1);
  } else if (frequency === 'weekly') {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

export function processDueRecurringExpenses(userId: number): { processed: number; items: Array<{ id: number; description: string; amount: number; date: string }> } {
  const today = todayIsoDate();
  const dueItems = dbs.recurring
    .prepare(
      `SELECT * FROM recurring_expenses
       WHERE user_id = ? AND is_active = 1 AND next_run_date <= ?
         AND (last_processed_date IS NULL OR last_processed_date != ?)`
    )
    .all(userId, today, today) as Array<{
      id: number;
      user_id: number;
      amount: number;
      category: string;
      description: string;
      frequency: string;
      next_run_date: string;
      last_processed_date: string | null;
    }>;

  const processedItems: Array<{ id: number; description: string; amount: number; date: string }> = [];
  const now = new Date().toISOString();

  for (const item of dueItems) {
    const runDate = item.next_run_date;
    // Duplicate prevention: ensure we haven't already logged this exact recurring item for runDate
    const tagDesc = `${item.description} [Recurring #${item.id}]`;
    const dup = dbs.expense
      .prepare(`SELECT id FROM expenses WHERE user_id = ? AND date = ? AND description = ?`)
      .get(userId, runDate, tagDesc);

    if (!dup) {
      dbs.expense
        .prepare(
          `INSERT INTO expenses (user_id, amount, category, date, description, payment_method, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'Auto-Debit', ?, ?)`
        )
        .run(userId, item.amount, item.category, runDate, tagDesc, now, now);

      evaluateBudgetViolations(userId, currentMonthKey(runDate), item.category);
      processedItems.push({
        id: item.id,
        description: item.description,
        amount: item.amount,
        date: runDate,
      });
    }

    let nextDate = advanceDate(item.next_run_date, item.frequency);
    while (nextDate <= today) {
      nextDate = advanceDate(nextDate, item.frequency);
    }

    dbs.recurring
      .prepare(`UPDATE recurring_expenses SET next_run_date = ?, last_processed_date = ? WHERE id = ? AND user_id = ?`)
      .run(nextDate, today, item.id, userId);
  }

  return { processed: processedItems.length, items: processedItems };
}

export async function runDatabaseBackup(triggerType: 'manual' | 'scheduled' = 'manual'): Promise<{
  id: number;
  backup_name: string;
  services_count: number;
  total_size_bytes: number;
  trigger_type: string;
  status: string;
  created_at: string;
}> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupName = `spendwise-backup-${stamp}`;
  const targetFolder = path.resolve(BACKUP_DIR, backupName);
  if (!targetFolder.startsWith(BACKUP_DIR + path.sep)) {
    throw new Error('Unsafe backup path');
  }
  fs.mkdirSync(targetFolder, { recursive: true });

  let totalBytes = 0;
  let count = 0;

  for (const svc of SERVICE_REGISTRY) {
    const srcPath = path.resolve(DATA_DIR, svc.dbFile);
    const destPath = path.resolve(targetFolder, svc.dbFile);
    if (!srcPath.startsWith(DATA_DIR + path.sep) || !destPath.startsWith(targetFolder + path.sep)) {
      continue;
    }
    if (fs.existsSync(srcPath)) {
      fs.copyFileSync(srcPath, destPath);
      const stat = fs.statSync(destPath);
      totalBytes += stat.size;
      count += 1;
    }
  }

  const createdAt = new Date().toISOString();
  const info = dbs.backup
    .prepare(
      `INSERT INTO backup_records (backup_name, backup_path, services_count, total_size_bytes, trigger_type, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'completed', ?)`
    )
    .run(backupName, backupName, count, totalBytes, triggerType, createdAt);

  return {
    id: Number(info.lastInsertRowid),
    backup_name: backupName,
    services_count: count,
    total_size_bytes: totalBytes,
    trigger_type: triggerType,
    status: 'completed',
    created_at: createdAt,
  };
}

export function runHealthChecks(): {
  overall_status: 'healthy' | 'degraded' | 'critical';
  healthy_count: number;
  total_count: number;
  checked_at: string;
  services: Array<{
    name: string;
    port: number;
    status: 'healthy' | 'unhealthy';
    response_time_ms: number;
    cpu_percent: number;
    memory_mb: number;
    high_resource_alert: boolean;
    description: string;
    db_file: string;
  }>;
} {
  const checkedAt = new Date().toISOString();
  const overrides = dbs.monitoring
    .prepare(`SELECT * FROM service_overrides`)
    .all() as Array<{
      service_name: string;
      simulated_down: number;
      cpu_override: number | null;
      memory_override: number | null;
    }>;

  const overrideMap = new Map(overrides.map((o) => [o.service_name, o]));
  const dbMap: Record<string, typeof dbs.user> = {
    'user-service': dbs.user,
    'expense-service': dbs.expense,
    'income-service': dbs.income,
    'category-service': dbs.category,
    'budget-service': dbs.budget,
    'analytics-service': dbs.analytics,
    'notification-service': dbs.notification,
    'report-service': dbs.report,
    'recurring-expense-service': dbs.recurring,
    'savings-service': dbs.savings,
    'backup-service': dbs.backup,
    'monitoring-service': dbs.monitoring,
  };

  const memUsage = process.memoryUsage();
  const baseMemMb = Math.round((memUsage.rss / (1024 * 1024) / 12) * 10) / 10;
  const loadAvg = os.loadavg()[0] || 0.25;

  const results: Array<{
    name: string;
    port: number;
    status: 'healthy' | 'unhealthy';
    response_time_ms: number;
    cpu_percent: number;
    memory_mb: number;
    high_resource_alert: boolean;
    description: string;
    db_file: string;
  }> = [];

  let healthyCount = 0;

  for (const svc of SERVICE_REGISTRY) {
    const start = performance.now();
    let ok = true;
    try {
      const db = dbMap[svc.name];
      db.prepare('SELECT 1').get();
    } catch {
      ok = false;
    }
    const elapsedMs = Math.max(0.4, Math.round((performance.now() - start) * 100) / 100);
    const ov = overrideMap.get(svc.name);
    if (ov?.simulated_down) {
      ok = false;
    }

    const cpu = ov?.cpu_override ?? Math.min(95, Math.round((4 + loadAvg * 8 + (svc.port % 7) * 1.3) * 10) / 10);
    const mem = ov?.memory_override ?? Math.round((32 + baseMemMb + (svc.port % 5) * 4.2) * 10) / 10;
    const status = ok ? 'healthy' : 'unhealthy';
    if (ok) healthyCount += 1;

    dbs.monitoring
      .prepare(
        `INSERT INTO health_checks (service_name, port, status, response_time_ms, cpu_percent, memory_mb, checked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(svc.name, svc.port, status, elapsedMs, cpu, mem, checkedAt);

    results.push({
      name: svc.name,
      port: svc.port,
      status,
      response_time_ms: elapsedMs,
      cpu_percent: cpu,
      memory_mb: mem,
      high_resource_alert: cpu > 80 || mem > 400,
      description: svc.description,
      db_file: svc.dbFile,
    });
  }

  // Keep health check table bounded cleanly
  dbs.monitoring.exec(
    `DELETE FROM health_checks WHERE id NOT IN (SELECT id FROM health_checks ORDER BY id DESC LIMIT 240)`
  );

  const overall_status =
    healthyCount === SERVICE_REGISTRY.length
      ? 'healthy'
      : healthyCount >= 8
        ? 'degraded'
        : 'critical';

  return {
    overall_status,
    healthy_count: healthyCount,
    total_count: SERVICE_REGISTRY.length,
    checked_at: checkedAt,
    services: results,
  };
}

export function getOrCreateDemoUser(): { id: number; name: string; email: string; isDemo: boolean } {
  const demoEmail = 'demo@spendwise.in';
  let user = dbs.user
    .prepare(`SELECT id, name, email, is_demo FROM users WHERE email = ?`)
    .get(demoEmail) as { id: number; name: string; email: string; is_demo: number } | undefined;

  const now = new Date().toISOString();
  if (!user) {
    const hash = hashPassword('SpendWiseDemo#2026');
    const info = dbs.user
      .prepare(
        `INSERT INTO users (name, email, password_hash, currency, monthly_income_goal, is_demo, created_at)
         VALUES (?, ?, ?, 'INR', 125000, 1, ?)`
      )
      .run('Aarav Sharma (Demo)', demoEmail, hash, now);
    const userId = Number(info.lastInsertRowid);
    user = { id: userId, name: 'Aarav Sharma (Demo)', email: demoEmail, is_demo: 1 };
    seedDefaultCategories(userId);
  }

  // Populate demo records ONLY for this isolated demo user if they have no expenses yet
  const existingExp = dbs.expense
    .prepare(`SELECT COUNT(*) as cnt FROM expenses WHERE user_id = ?`)
    .get(user.id) as { cnt: number };

  if (existingExp.cnt === 0) {
    const month = currentMonthKey();
    const prevDate = new Date();
    prevDate.setUTCMonth(prevDate.getUTCMonth() - 1);
    const prevMonth = prevDate.toISOString().slice(0, 7);
    const prev2Date = new Date();
    prev2Date.setUTCMonth(prev2Date.getUTCMonth() - 2);
    const prev2Month = prev2Date.toISOString().slice(0, 7);

    const incomes = [
      { amount: 98000, source: 'Software Engineering Salary', date: `${month}-01`, desc: 'Monthly net salary credit' },
      { amount: 18500, source: 'Cloud Architecture Consulting', date: `${month}-08`, desc: 'AWS & Docker workshop' },
      { amount: 98000, source: 'Software Engineering Salary', date: `${prevMonth}-01`, desc: 'Monthly net salary credit' },
      { amount: 12000, source: 'Dividend & Interest', date: `${prevMonth}-14`, desc: 'Quarterly portfolio payout' },
      { amount: 95000, source: 'Software Engineering Salary', date: `${prev2Month}-01`, desc: 'Monthly net salary credit' },
    ];
    const insInc = dbs.income.prepare(
      `INSERT INTO incomes (user_id, amount, source, date, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const inc of incomes) {
      insInc.run(user.id, inc.amount, inc.source, inc.date, inc.desc, now, now);
    }

    const expenses = [
      { amount: 22000, category: 'Bills', date: `${month}-02`, desc: 'Apartment Rent & Maintenance', method: 'NetBanking' },
      { amount: 3450, category: 'Bills', date: `${month}-05`, desc: 'BESCOM Electricity & ACT Fiber', method: 'UPI' },
      { amount: 4820, category: 'Food', date: `${month}-06`, desc: 'BigBasket Groceries & Fresh Produce', method: 'UPI' },
      { amount: 2650, category: 'Travel', date: `${month}-09`, desc: 'Namma Metro Pass & Airport Cab', method: 'UPI' },
      { amount: 6400, category: 'Shopping', date: `${month}-11`, desc: 'Mechanical Keyboard & Desk Lamp', method: 'Credit Card' },
      { amount: 1980, category: 'Food', date: `${month}-13`, desc: 'Team Lunch at Third Wave Coffee', method: 'UPI' },
      { amount: 1499, category: 'Entertainment', date: `${month}-14`, desc: 'IMAX Tickets & Streaming Bundle', method: 'Credit Card' },
      { amount: 3200, category: 'Food', date: `${month}-15`, desc: 'Weekend Dinner & Bakery', method: 'UPI' },
      { amount: 22000, category: 'Bills', date: `${prevMonth}-02`, desc: 'Apartment Rent & Maintenance', method: 'NetBanking' },
      { amount: 7400, category: 'Food', date: `${prevMonth}-12`, desc: 'Monthly Groceries & Dining', method: 'UPI' },
      { amount: 8900, category: 'Travel', date: `${prevMonth}-19`, desc: 'Mysuru Weekend Road Trip Fuel', method: 'Credit Card' },
      { amount: 22000, category: 'Bills', date: `${prev2Month}-02`, desc: 'Apartment Rent & Maintenance', method: 'NetBanking' },
      { amount: 6200, category: 'Shopping', date: `${prev2Month}-16`, desc: 'Running Shoes', method: 'UPI' },
    ];
    const insExp = dbs.expense.prepare(
      `INSERT INTO expenses (user_id, amount, category, date, description, payment_method, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const exp of expenses) {
      insExp.run(user.id, exp.amount, exp.category, exp.date, exp.desc, exp.method, now, now);
    }

    const budgets = [
      { category: 'Overall', limit: 55000 },
      { category: 'Food', limit: 9000 },
      { category: 'Bills', limit: 26000 },
      { category: 'Shopping', limit: 5000 },
      { category: 'Travel', limit: 6000 },
    ];
    const insBud = dbs.budget.prepare(
      `INSERT OR IGNORE INTO budgets (user_id, category, month, limit_amount, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    );
    for (const b of budgets) {
      insBud.run(user.id, b.category, month, b.limit, now, now);
    }

    dbs.recurring
      .prepare(
        `INSERT INTO recurring_expenses (user_id, amount, category, description, frequency, next_run_date, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(user.id, 649, 'Entertainment', 'Spotify & OTT Subscription', 'monthly', todayIsoDate(), now);

    dbs.recurring
      .prepare(
        `INSERT INTO recurring_expenses (user_id, amount, category, description, frequency, next_run_date, is_active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(user.id, 1200, 'Bills', 'Cloud Lab Server Hosting', 'monthly', advanceDate(todayIsoDate(), 'monthly'), now);

    const goals = [
      { title: 'Emergency Fund (6 Months)', target: 300000, current: 195000, date: '2027-06-30' },
      { title: 'MacBook Pro Upgrade', target: 180000, current: 112000, date: '2027-03-15' },
      { title: 'Ladakh Bike Expedition', target: 75000, current: 54000, date: '2027-08-01' },
    ];
    const insGoal = dbs.savings.prepare(
      `INSERT INTO savings_goals (user_id, title, target_amount, current_amount, target_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const g of goals) {
      insGoal.run(user.id, g.title, g.target, g.current, g.date, now, now);
    }

    evaluateBudgetViolations(user.id, month);
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isDemo: true,
  };
}

export function csvEscape(value: unknown): string {
  let str = String(value ?? '');
  if (/^[=+\-@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
