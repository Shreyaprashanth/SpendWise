import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  type AuthenticatedRequest,
  hashPassword,
  requireAuth,
  signToken,
  verifyPassword,
} from './server/auth.ts';
import { BACKUP_DIR, SERVICE_REGISTRY, dbs, initDatabases } from './server/databases.ts';
import {
  csvEscape,
  currentMonthKey,
  evaluateBudgetViolations,
  getOrCreateDemoUser,
  processDueRecurringExpenses,
  runDatabaseBackup,
  runHealthChecks,
  seedDefaultCategories,
  todayIsoDate,
} from './server/services.ts';

initDatabases();

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(express.json({ limit: '1mb' }));

// Global health check for the API Gateway
app.get('/api/health', (_req, res) => {
  res.json({
    service: 'api-gateway',
    status: 'healthy',
    services_registered: SERVICE_REGISTRY.length,
    timestamp: new Date().toISOString(),
  });
});

// Individual microservice health endpoint mirror
app.get('/api/services/:name/health', (req, res) => {
  const name = req.params.name;
  const svc = SERVICE_REGISTRY.find((s) => s.name === name);
  if (!svc) {
    res.status(404).json({ detail: 'Microservice not found' });
    return;
  }
  const health = runHealthChecks();
  const item = health.services.find((s) => s.name === name);
  res.status(item?.status === 'healthy' ? 200 : 503).json(item);
});

// ============================================================
// 1. USER SERVICE (8001)
// ============================================================
app.post('/api/auth/register', (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!name || !email || password.length < 6) {
    res.status(400).json({ detail: 'Name, valid email, and password (min 6 chars) are required' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ detail: 'Invalid email format' });
    return;
  }

  const existing = dbs.user.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
  if (existing) {
    res.status(409).json({ detail: 'An account with this email already exists' });
    return;
  }

  const now = new Date().toISOString();
  const passwordHash = hashPassword(password);
  const info = dbs.user
    .prepare(
      `INSERT INTO users (name, email, password_hash, currency, monthly_income_goal, is_demo, created_at)
       VALUES (?, ?, ?, 'INR', 0, 0, ?)`
    )
    .run(name, email, passwordHash, now);

  const userId = Number(info.lastInsertRowid);
  seedDefaultCategories(userId);

  const authUser = { id: userId, email, name, isDemo: false };
  const token = signToken(authUser);

  res.status(201).json({
    access_token: token,
    token_type: 'bearer',
    user: { id: userId, name, email, currency: 'INR', monthly_income_goal: 0, is_demo: false },
  });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!email || !password) {
    res.status(400).json({ detail: 'Email and password are required' });
    return;
  }

  const user = dbs.user
    .prepare(`SELECT id, name, email, password_hash, currency, monthly_income_goal, is_demo FROM users WHERE email = ?`)
    .get(email) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        currency: string;
        monthly_income_goal: number;
        is_demo: number;
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ detail: 'Invalid email or password' });
    return;
  }

  const token = signToken({
    id: user.id,
    email: user.email,
    name: user.name,
    isDemo: Boolean(user.is_demo),
  });

  res.json({
    access_token: token,
    token_type: 'bearer',
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      currency: user.currency,
      monthly_income_goal: user.monthly_income_goal,
      is_demo: Boolean(user.is_demo),
    },
  });
});

app.post('/api/auth/demo', (_req, res) => {
  const demoUser = getOrCreateDemoUser();
  const token = signToken(demoUser);
  const full = dbs.user
    .prepare(`SELECT id, name, email, currency, monthly_income_goal, is_demo FROM users WHERE id = ?`)
    .get(demoUser.id) as {
      id: number;
      name: string;
      email: string;
      currency: string;
      monthly_income_goal: number;
      is_demo: number;
    };
  res.json({
    access_token: token,
    token_type: 'bearer',
    user: { ...full, is_demo: Boolean(full.is_demo) },
  });
});

app.get('/api/users/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = dbs.user
    .prepare(`SELECT id, name, email, currency, monthly_income_goal, is_demo, created_at FROM users WHERE id = ?`)
    .get(req.user!.id) as Record<string, unknown> | undefined;
  if (!user) {
    res.status(404).json({ detail: 'User not found' });
    return;
  }
  res.json({ ...user, is_demo: Boolean(user.is_demo) });
});

app.put('/api/users/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const name = String(req.body?.name || '').trim();
  const monthlyGoal = Number(req.body?.monthly_income_goal ?? 0);
  if (!name || Number.isNaN(monthlyGoal) || monthlyGoal < 0) {
    res.status(400).json({ detail: 'Valid name and non-negative income goal are required' });
    return;
  }
  dbs.user
    .prepare(`UPDATE users SET name = ?, monthly_income_goal = ? WHERE id = ?`)
    .run(name, monthlyGoal, req.user!.id);
  const updated = dbs.user
    .prepare(`SELECT id, name, email, currency, monthly_income_goal, is_demo, created_at FROM users WHERE id = ?`)
    .get(req.user!.id) as Record<string, unknown>;
  res.json({ ...updated, is_demo: Boolean(updated.is_demo) });
});

// ============================================================
// 2. EXPENSE SERVICE (8002)
// ============================================================
app.get('/api/expenses', requireAuth, (req: AuthenticatedRequest, res) => {
  const category = req.query.category ? String(req.query.category) : '';
  const month = req.query.month ? String(req.query.month) : '';
  const search = req.query.search ? String(req.query.search).trim() : '';

  let sql = `SELECT * FROM expenses WHERE user_id = ?`;
  const params: Array<string | number> = [req.user!.id];

  if (category && category !== 'All') {
    sql += ` AND category = ?`;
    params.push(category);
  }
  if (month) {
    sql += ` AND substr(date, 1, 7) = ?`;
    params.push(month);
  }
  if (search) {
    sql += ` AND (description LIKE ? OR category LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`);
  }
  sql += ` ORDER BY date DESC, id DESC`;

  const rows = dbs.expense.prepare(sql).all(...params);
  res.json(rows);
});

app.post('/api/expenses', requireAuth, (req: AuthenticatedRequest, res) => {
  const amount = Number(req.body?.amount);
  const category = String(req.body?.category || '').trim();
  const date = String(req.body?.date || todayIsoDate()).trim();
  const description = String(req.body?.description || '').trim();
  const paymentMethod = String(req.body?.payment_method || 'UPI').trim();

  if (!amount || Number.isNaN(amount) || amount <= 0) {
    res.status(400).json({ detail: 'Amount must be greater than zero' });
    return;
  }
  if (!category || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ detail: 'Valid category and YYYY-MM-DD date are required' });
    return;
  }

  const now = new Date().toISOString();
  const info = dbs.expense
    .prepare(
      `INSERT INTO expenses (user_id, amount, category, date, description, payment_method, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(req.user!.id, amount, category, date, description, paymentMethod, now, now);

  evaluateBudgetViolations(req.user!.id, currentMonthKey(date), category);

  const created = dbs.expense.prepare(`SELECT * FROM expenses WHERE id = ?`).get(info.lastInsertRowid);
  res.status(201).json(created);
});

app.put('/api/expenses/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = dbs.expense
    .prepare(`SELECT * FROM expenses WHERE id = ? AND user_id = ?`)
    .get(id, req.user!.id) as { id: number; date: string; category: string } | undefined;

  if (!existing) {
    res.status(404).json({ detail: 'Expense not found' });
    return;
  }

  const amount = Number(req.body?.amount);
  const category = String(req.body?.category || '').trim();
  const date = String(req.body?.date || '').trim();
  const description = String(req.body?.description || '').trim();
  const paymentMethod = String(req.body?.payment_method || 'UPI').trim();

  if (!amount || Number.isNaN(amount) || amount <= 0 || !category || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ detail: 'Valid amount, category, and date are required' });
    return;
  }

  const now = new Date().toISOString();
  dbs.expense
    .prepare(
      `UPDATE expenses SET amount = ?, category = ?, date = ?, description = ?, payment_method = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    )
    .run(amount, category, date, description, paymentMethod, now, id, req.user!.id);

  evaluateBudgetViolations(req.user!.id, currentMonthKey(date), category);

  const updated = dbs.expense.prepare(`SELECT * FROM expenses WHERE id = ?`).get(id);
  res.json(updated);
});

app.delete('/api/expenses/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const info = dbs.expense.prepare(`DELETE FROM expenses WHERE id = ? AND user_id = ?`).run(id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Expense not found' });
    return;
  }
  res.status(204).send();
});

// ============================================================
// 3. INCOME SERVICE (8003)
// ============================================================
app.get('/api/income', requireAuth, (req: AuthenticatedRequest, res) => {
  const month = req.query.month ? String(req.query.month) : '';
  let sql = `SELECT * FROM incomes WHERE user_id = ?`;
  const params: Array<string | number> = [req.user!.id];
  if (month) {
    sql += ` AND substr(date, 1, 7) = ?`;
    params.push(month);
  }
  sql += ` ORDER BY date DESC, id DESC`;
  res.json(dbs.income.prepare(sql).all(...params));
});

app.post('/api/income', requireAuth, (req: AuthenticatedRequest, res) => {
  const amount = Number(req.body?.amount);
  const source = String(req.body?.source || '').trim();
  const date = String(req.body?.date || todayIsoDate()).trim();
  const description = String(req.body?.description || '').trim();

  if (!amount || Number.isNaN(amount) || amount <= 0 || !source || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ detail: 'Valid amount, source, and YYYY-MM-DD date are required' });
    return;
  }

  const now = new Date().toISOString();
  const info = dbs.income
    .prepare(
      `INSERT INTO incomes (user_id, amount, source, date, description, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(req.user!.id, amount, source, date, description, now, now);

  res.status(201).json(dbs.income.prepare(`SELECT * FROM incomes WHERE id = ?`).get(info.lastInsertRowid));
});

app.put('/api/income/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const existing = dbs.income.prepare(`SELECT id FROM incomes WHERE id = ? AND user_id = ?`).get(id, req.user!.id);
  if (!existing) {
    res.status(404).json({ detail: 'Income record not found' });
    return;
  }

  const amount = Number(req.body?.amount);
  const source = String(req.body?.source || '').trim();
  const date = String(req.body?.date || '').trim();
  const description = String(req.body?.description || '').trim();

  if (!amount || Number.isNaN(amount) || amount <= 0 || !source || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ detail: 'Valid amount, source, and date are required' });
    return;
  }

  const now = new Date().toISOString();
  dbs.income
    .prepare(`UPDATE incomes SET amount = ?, source = ?, date = ?, description = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
    .run(amount, source, date, description, now, id, req.user!.id);

  res.json(dbs.income.prepare(`SELECT * FROM incomes WHERE id = ?`).get(id));
});

app.delete('/api/income/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const info = dbs.income.prepare(`DELETE FROM incomes WHERE id = ? AND user_id = ?`).run(id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Income record not found' });
    return;
  }
  res.status(204).send();
});

// ============================================================
// 4. CATEGORY SERVICE (8004)
// ============================================================
app.get('/api/categories', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = dbs.category
    .prepare(`SELECT * FROM categories WHERE user_id = ? ORDER BY is_default DESC, name ASC`)
    .all(req.user!.id);
  if (rows.length === 0) {
    seedDefaultCategories(req.user!.id);
    res.json(
      dbs.category
        .prepare(`SELECT * FROM categories WHERE user_id = ? ORDER BY is_default DESC, name ASC`)
        .all(req.user!.id)
    );
    return;
  }
  res.json(rows);
});

app.post('/api/categories', requireAuth, (req: AuthenticatedRequest, res) => {
  const name = String(req.body?.name || '').trim();
  const color = String(req.body?.color || '#0f766e').trim();
  if (!name) {
    res.status(400).json({ detail: 'Category name is required' });
    return;
  }
  const dup = dbs.category
    .prepare(`SELECT id FROM categories WHERE user_id = ? AND lower(name) = lower(?)`)
    .get(req.user!.id, name);
  if (dup) {
    res.status(409).json({ detail: 'Category already exists' });
    return;
  }
  const now = new Date().toISOString();
  const info = dbs.category
    .prepare(`INSERT INTO categories (user_id, name, color, is_default, created_at) VALUES (?, ?, ?, 0, ?)`)
    .run(req.user!.id, name, color, now);
  res.status(201).json(dbs.category.prepare(`SELECT * FROM categories WHERE id = ?`).get(info.lastInsertRowid));
});

app.put('/api/categories/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const name = String(req.body?.name || '').trim();
  const color = String(req.body?.color || '#0f766e').trim();
  if (!name) {
    res.status(400).json({ detail: 'Category name is required' });
    return;
  }
  const existing = dbs.category.prepare(`SELECT * FROM categories WHERE id = ? AND user_id = ?`).get(id, req.user!.id) as { name: string } | undefined;
  if (!existing) {
    res.status(404).json({ detail: 'Category not found' });
    return;
  }
  dbs.category
    .prepare(`UPDATE categories SET name = ?, color = ? WHERE id = ? AND user_id = ?`)
    .run(name, color, id, req.user!.id);
  res.json(dbs.category.prepare(`SELECT * FROM categories WHERE id = ?`).get(id));
});

app.delete('/api/categories/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const info = dbs.category.prepare(`DELETE FROM categories WHERE id = ? AND user_id = ?`).run(id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Category not found' });
    return;
  }
  res.status(204).send();
});

// ============================================================
// 5. BUDGET SERVICE (8005)
// ============================================================
app.get('/api/budgets', requireAuth, (req: AuthenticatedRequest, res) => {
  const month = String(req.query.month || currentMonthKey());
  const budgets = dbs.budget
    .prepare(`SELECT * FROM budgets WHERE user_id = ? AND month = ? ORDER BY CASE WHEN category = 'Overall' THEN 0 ELSE 1 END, category ASC`)
    .all(req.user!.id, month) as Array<{
      id: number;
      user_id: number;
      category: string;
      month: string;
      limit_amount: number;
      created_at: string;
      updated_at: string;
    }>;

  const expenses = dbs.expense
    .prepare(`SELECT category, SUM(amount) as total FROM expenses WHERE user_id = ? AND substr(date, 1, 7) = ? GROUP BY category`)
    .all(req.user!.id, month) as Array<{ category: string; total: number }>;

  const totalSpent = expenses.reduce((sum, e) => sum + Number(e.total || 0), 0);
  const byCategory = new Map(expenses.map((e) => [e.category, Number(e.total || 0)]));

  const enriched = budgets.map((b) => {
    const spent = b.category === 'Overall' ? totalSpent : (byCategory.get(b.category) ?? 0);
    const remaining = b.limit_amount - spent;
    const utilization = b.limit_amount > 0 ? Math.round((spent / b.limit_amount) * 1000) / 10 : 0;
    return {
      ...b,
      spent_amount: spent,
      remaining_amount: remaining,
      utilization_percent: utilization,
      is_exceeded: spent > b.limit_amount,
    };
  });

  res.json(enriched);
});

app.post('/api/budgets', requireAuth, (req: AuthenticatedRequest, res) => {
  const category = String(req.body?.category || 'Overall').trim();
  const month = String(req.body?.month || currentMonthKey()).trim();
  const limitAmount = Number(req.body?.limit_amount);

  if (!category || !/^\d{4}-\d{2}$/.test(month) || !limitAmount || Number.isNaN(limitAmount) || limitAmount <= 0) {
    res.status(400).json({ detail: 'Valid category, YYYY-MM month, and positive limit_amount are required' });
    return;
  }

  const now = new Date().toISOString();
  const existing = dbs.budget
    .prepare(`SELECT id FROM budgets WHERE user_id = ? AND category = ? AND month = ?`)
    .get(req.user!.id, category, month) as { id: number } | undefined;

  if (existing) {
    dbs.budget
      .prepare(`UPDATE budgets SET limit_amount = ?, updated_at = ? WHERE id = ?`)
      .run(limitAmount, now, existing.id);
  } else {
    dbs.budget
      .prepare(
        `INSERT INTO budgets (user_id, category, month, limit_amount, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(req.user!.id, category, month, limitAmount, now, now);
  }

  evaluateBudgetViolations(req.user!.id, month, category);

  const row = dbs.budget
    .prepare(`SELECT * FROM budgets WHERE user_id = ? AND category = ? AND month = ?`)
    .get(req.user!.id, category, month);
  res.status(201).json(row);
});

app.delete('/api/budgets/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const info = dbs.budget.prepare(`DELETE FROM budgets WHERE id = ? AND user_id = ?`).run(id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Budget not found' });
    return;
  }
  res.status(204).send();
});

// ============================================================
// 6. ANALYTICS SERVICE (8006)
// ============================================================
app.get('/api/analytics/summary', requireAuth, (req: AuthenticatedRequest, res) => {
  const month = req.query.month ? String(req.query.month) : currentMonthKey();

  const totalIncomeRow = dbs.income
    .prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM incomes WHERE user_id = ?`)
    .get(req.user!.id) as { total: number };
  const totalExpenseRow = dbs.expense
    .prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE user_id = ?`)
    .get(req.user!.id) as { total: number };

  const monthIncomeRow = dbs.income
    .prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM incomes WHERE user_id = ? AND substr(date, 1, 7) = ?`)
    .get(req.user!.id, month) as { total: number };
  const monthExpenseRow = dbs.expense
    .prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM expenses WHERE user_id = ? AND substr(date, 1, 7) = ?`)
    .get(req.user!.id, month) as { total: number };

  const byCategory = dbs.expense
    .prepare(
      `SELECT category, SUM(amount) as total, COUNT(*) as count
       FROM expenses
       WHERE user_id = ? AND substr(date, 1, 7) = ?
       GROUP BY category
       ORDER BY total DESC`
    )
    .all(req.user!.id, month) as Array<{ category: string; total: number; count: number }>;

  const monthlyExpenses = dbs.expense
    .prepare(
      `SELECT substr(date, 1, 7) as month, SUM(amount) as expenses
       FROM expenses
       WHERE user_id = ?
       GROUP BY substr(date, 1, 7)
       ORDER BY month ASC
       LIMIT 12`
    )
    .all(req.user!.id) as Array<{ month: string; expenses: number }>;

  const monthlyIncomes = dbs.income
    .prepare(
      `SELECT substr(date, 1, 7) as month, SUM(amount) as income
       FROM incomes
       WHERE user_id = ?
       GROUP BY substr(date, 1, 7)
       ORDER BY month ASC
       LIMIT 12`
    )
    .all(req.user!.id) as Array<{ month: string; income: number }>;

  const monthSet = new Set<string>([
    ...monthlyExpenses.map((m) => m.month),
    ...monthlyIncomes.map((m) => m.month),
  ]);
  const expMap = new Map(monthlyExpenses.map((m) => [m.month, Number(m.expenses)]));
  const incMap = new Map(monthlyIncomes.map((m) => [m.month, Number(m.income)]));

  const monthlyTrend = Array.from(monthSet)
    .sort()
    .map((m) => ({
      month: m,
      income: incMap.get(m) ?? 0,
      expenses: expMap.get(m) ?? 0,
    }));

  const overallBudget = dbs.budget
    .prepare(`SELECT limit_amount FROM budgets WHERE user_id = ? AND month = ? AND category = 'Overall'`)
    .get(req.user!.id, month) as { limit_amount: number } | undefined;

  const savingsAgg = dbs.savings
    .prepare(`SELECT COALESCE(SUM(current_amount), 0) as saved, COALESCE(SUM(target_amount), 0) as target FROM savings_goals WHERE user_id = ?`)
    .get(req.user!.id) as { saved: number; target: number };

  const recentExpenses = dbs.expense
    .prepare(`SELECT id, amount, category as label, date, description, 'expense' as kind FROM expenses WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 6`)
    .all(req.user!.id) as Array<Record<string, unknown>>;
  const recentIncomes = dbs.income
    .prepare(`SELECT id, amount, source as label, date, description, 'income' as kind FROM incomes WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 4`)
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const recentTransactions = [...recentExpenses, ...recentIncomes]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .slice(0, 8);

  const totalIncome = Number(totalIncomeRow.total || 0);
  const totalExpenses = Number(totalExpenseRow.total || 0);

  res.json({
    month,
    total_income: totalIncome,
    total_expenses: totalExpenses,
    available_balance: totalIncome - totalExpenses,
    month_income: Number(monthIncomeRow.total || 0),
    month_expenses: Number(monthExpenseRow.total || 0),
    monthly_budget_limit: overallBudget ? Number(overallBudget.limit_amount) : 0,
    savings_current: Number(savingsAgg.saved || 0),
    savings_target: Number(savingsAgg.target || 0),
    category_breakdown: byCategory,
    monthly_trend: monthlyTrend,
    recent_transactions: recentTransactions,
  });
});

// ============================================================
// 7. NOTIFICATION SERVICE (8007)
// ============================================================
app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = dbs.notification
    .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC`)
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json(rows.map((r) => ({ ...r, is_read: Boolean(r.is_read) })));
});

app.patch('/api/notifications/:id/read', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const info = dbs.notification
    .prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?`)
    .run(id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Notification not found' });
    return;
  }
  res.json({ id, is_read: true });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
  dbs.notification.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.user!.id);
  res.json({ status: 'ok' });
});

// ============================================================
// 8. REPORT SERVICE (8008)
// ============================================================
function getReportRange(period: string): { start: string; end: string } {
  const end = new Date();
  const start = new Date(end);
  if (period === 'daily') {
    // today only
  } else if (period === 'weekly') {
    start.setUTCDate(start.getUTCDate() - 6);
  } else {
    start.setUTCDate(1);
  }
  return {
    start: start.toISOString().slice(0, 10),
    end: end.toISOString().slice(0, 10),
  };
}

app.get('/api/reports', requireAuth, (req: AuthenticatedRequest, res) => {
  const period = String(req.query.period || 'monthly');
  const range = getReportRange(period);
  const startDate = req.query.start_date ? String(req.query.start_date) : range.start;
  const endDate = req.query.end_date ? String(req.query.end_date) : range.end;

  const expenses = dbs.expense
    .prepare(`SELECT id, date, category, description, payment_method, amount FROM expenses WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date DESC`)
    .all(req.user!.id, startDate, endDate) as Array<{
      id: number;
      date: string;
      category: string;
      description: string;
      payment_method: string;
      amount: number;
    }>;

  const incomes = dbs.income
    .prepare(`SELECT id, date, source, description, amount FROM incomes WHERE user_id = ? AND date >= ? AND date <= ? ORDER BY date DESC`)
    .all(req.user!.id, startDate, endDate) as Array<{
      id: number;
      date: string;
      source: string;
      description: string;
      amount: number;
    }>;

  const totalExpenses = expenses.reduce((s, e) => s + Number(e.amount), 0);
  const totalIncome = incomes.reduce((s, i) => s + Number(i.amount), 0);

  dbs.report
    .prepare(
      `INSERT INTO report_logs (user_id, period, format, start_date, end_date, record_count, generated_at)
       VALUES (?, ?, 'json', ?, ?, ?, ?)`
    )
    .run(req.user!.id, period, startDate, endDate, expenses.length + incomes.length, new Date().toISOString());

  res.json({
    period,
    start_date: startDate,
    end_date: endDate,
    total_income: totalIncome,
    total_expenses: totalExpenses,
    net_savings: totalIncome - totalExpenses,
    expenses,
    incomes,
  });
});

app.get('/api/reports/export', requireAuth, (req: AuthenticatedRequest, res) => {
  const period = String(req.query.period || 'monthly');
  const range = getReportRange(period);
  const startDate = req.query.start_date ? String(req.query.start_date) : range.start;
  const endDate = req.query.end_date ? String(req.query.end_date) : range.end;

  const expenses = dbs.expense
    .prepare(`SELECT date, 'Expense' as type, category as category_or_source, description, payment_method as method, amount FROM expenses WHERE user_id = ? AND date >= ? AND date <= ?`)
    .all(req.user!.id, startDate, endDate) as Array<Record<string, unknown>>;

  const incomes = dbs.income
    .prepare(`SELECT date, 'Income' as type, source as category_or_source, description, 'Credit' as method, amount FROM incomes WHERE user_id = ? AND date >= ? AND date <= ?`)
    .all(req.user!.id, startDate, endDate) as Array<Record<string, unknown>>;

  const rows = [...expenses, ...incomes].sort((a, b) => String(b.date).localeCompare(String(a.date)));

  dbs.report
    .prepare(
      `INSERT INTO report_logs (user_id, period, format, start_date, end_date, record_count, generated_at)
       VALUES (?, ?, 'csv', ?, ?, ?, ?)`
    )
    .run(req.user!.id, period, startDate, endDate, rows.length, new Date().toISOString());

  const header = ['Date', 'Type', 'Category / Source', 'Description', 'Method', 'Amount (INR)'];
  const lines = [
    header.join(','),
    ...rows.map((r) =>
      [r.date, r.type, r.category_or_source, r.description, r.method, r.amount]
        .map(csvEscape)
        .join(',')
    ),
  ];

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="spendwise-${period}-report.csv"`);
  res.send(lines.join('\n'));
});

// ============================================================
// 9. RECURRING EXPENSE SERVICE (8009)
// ============================================================
app.get('/api/recurring', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = dbs.recurring
    .prepare(`SELECT * FROM recurring_expenses WHERE user_id = ? ORDER BY next_run_date ASC, id DESC`)
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json(rows.map((r) => ({ ...r, is_active: Boolean(r.is_active) })));
});

app.post('/api/recurring', requireAuth, (req: AuthenticatedRequest, res) => {
  const amount = Number(req.body?.amount);
  const category = String(req.body?.category || '').trim();
  const description = String(req.body?.description || '').trim();
  const frequency = String(req.body?.frequency || 'monthly').trim().toLowerCase();
  const nextRunDate = String(req.body?.next_run_date || todayIsoDate()).trim();

  if (!amount || Number.isNaN(amount) || amount <= 0 || !category || !description) {
    res.status(400).json({ detail: 'Valid amount, category, and description are required' });
    return;
  }
  if (!['daily', 'weekly', 'monthly'].includes(frequency)) {
    res.status(400).json({ detail: 'Frequency must be daily, weekly, or monthly' });
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextRunDate)) {
    res.status(400).json({ detail: 'next_run_date must be YYYY-MM-DD' });
    return;
  }

  const now = new Date().toISOString();
  const info = dbs.recurring
    .prepare(
      `INSERT INTO recurring_expenses (user_id, amount, category, description, frequency, next_run_date, is_active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(req.user!.id, amount, category, description, frequency, nextRunDate, now);

  const created = dbs.recurring.prepare(`SELECT * FROM recurring_expenses WHERE id = ?`).get(info.lastInsertRowid) as Record<string, unknown>;
  res.status(201).json({ ...created, is_active: Boolean(created.is_active) });
});

app.post('/api/recurring/process', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = processDueRecurringExpenses(req.user!.id);
  res.json(result);
});

app.patch('/api/recurring/:id/toggle', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const row = dbs.recurring
    .prepare(`SELECT * FROM recurring_expenses WHERE id = ? AND user_id = ?`)
    .get(id, req.user!.id) as { is_active: number } | undefined;
  if (!row) {
    res.status(404).json({ detail: 'Recurring expense not found' });
    return;
  }
  const nextActive = row.is_active ? 0 : 1;
  dbs.recurring.prepare(`UPDATE recurring_expenses SET is_active = ? WHERE id = ?`).run(nextActive, id);
  res.json({ id, is_active: Boolean(nextActive) });
});

app.delete('/api/recurring/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const info = dbs.recurring.prepare(`DELETE FROM recurring_expenses WHERE id = ? AND user_id = ?`).run(id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Recurring expense not found' });
    return;
  }
  res.status(204).send();
});

// ============================================================
// 10. SAVINGS SERVICE (8010)
// ============================================================
app.get('/api/savings', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = dbs.savings
    .prepare(`SELECT * FROM savings_goals WHERE user_id = ? ORDER BY id DESC`)
    .all(req.user!.id) as Array<{
      id: number;
      title: string;
      target_amount: number;
      current_amount: number;
      target_date: string;
      created_at: string;
      updated_at: string;
    }>;

  res.json(
    rows.map((g) => ({
      ...g,
      completion_percent: g.target_amount > 0 ? Math.min(100, Math.round((g.current_amount / g.target_amount) * 1000) / 10) : 0,
    }))
  );
});

app.post('/api/savings', requireAuth, (req: AuthenticatedRequest, res) => {
  const title = String(req.body?.title || '').trim();
  const targetAmount = Number(req.body?.target_amount);
  const currentAmount = Number(req.body?.current_amount ?? 0);
  const targetDate = String(req.body?.target_date || '').trim();

  if (!title || !targetAmount || Number.isNaN(targetAmount) || targetAmount <= 0 || Number.isNaN(currentAmount) || currentAmount < 0) {
    res.status(400).json({ detail: 'Valid title, positive target_amount, and non-negative current_amount are required' });
    return;
  }

  const now = new Date().toISOString();
  const info = dbs.savings
    .prepare(
      `INSERT INTO savings_goals (user_id, title, target_amount, current_amount, target_date, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(req.user!.id, title, targetAmount, currentAmount, targetDate, now, now);

  const g = dbs.savings.prepare(`SELECT * FROM savings_goals WHERE id = ?`).get(info.lastInsertRowid) as {
    target_amount: number;
    current_amount: number;
  };
  res.status(201).json({
    ...g,
    completion_percent: g.target_amount > 0 ? Math.min(100, Math.round((g.current_amount / g.target_amount) * 1000) / 10) : 0,
  });
});

app.patch('/api/savings/:id/contribute', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const addAmount = Number(req.body?.amount);
  if (!addAmount || Number.isNaN(addAmount) || addAmount <= 0) {
    res.status(400).json({ detail: 'Contribution amount must be positive' });
    return;
  }
  const existing = dbs.savings
    .prepare(`SELECT * FROM savings_goals WHERE id = ? AND user_id = ?`)
    .get(id, req.user!.id) as { current_amount: number; target_amount: number } | undefined;
  if (!existing) {
    res.status(404).json({ detail: 'Savings goal not found' });
    return;
  }

  const nextAmount = existing.current_amount + addAmount;
  const now = new Date().toISOString();
  dbs.savings
    .prepare(`UPDATE savings_goals SET current_amount = ?, updated_at = ? WHERE id = ?`)
    .run(nextAmount, now, id);

  const updated = dbs.savings.prepare(`SELECT * FROM savings_goals WHERE id = ?`).get(id) as {
    target_amount: number;
    current_amount: number;
  };
  res.json({
    ...updated,
    completion_percent: updated.target_amount > 0 ? Math.min(100, Math.round((updated.current_amount / updated.target_amount) * 1000) / 10) : 0,
  });
});

app.delete('/api/savings/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = Number(req.params.id);
  const info = dbs.savings.prepare(`DELETE FROM savings_goals WHERE id = ? AND user_id = ?`).run(id, req.user!.id);
  if (info.changes === 0) {
    res.status(404).json({ detail: 'Savings goal not found' });
    return;
  }
  res.status(204).send();
});

// ============================================================
// 11. BACKUP SERVICE (8011)
// ============================================================
app.get('/api/backups', requireAuth, (_req, res) => {
  const records = dbs.backup.prepare(`SELECT * FROM backup_records ORDER BY id DESC LIMIT 50`).all();
  res.json({
    backup_interval_minutes: Number(process.env.BACKUP_INTERVAL_MINUTES || 60),
    backup_directory: 'data/backups',
    records,
  });
});

app.post('/api/backups/run', requireAuth, async (req, res) => {
  const triggerType = req.body?.trigger_type === 'scheduled' ? 'scheduled' : 'manual';
  const record = await runDatabaseBackup(triggerType);
  res.status(201).json(record);
});

app.get('/api/backups/:id/files', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const rec = dbs.backup.prepare(`SELECT * FROM backup_records WHERE id = ?`).get(id) as { backup_path: string } | undefined;
  if (!rec) {
    res.status(404).json({ detail: 'Backup record not found' });
    return;
  }
  const folder = path.resolve(BACKUP_DIR, rec.backup_path);
  if (!folder.startsWith(BACKUP_DIR + path.sep) || !fs.existsSync(folder)) {
    res.json({ files: [] });
    return;
  }
  const files = fs.readdirSync(folder).map((file) => {
    const stat = fs.statSync(path.resolve(folder, file));
    return { name: file, size_bytes: stat.size };
  });
  res.json({ files });
});

// ============================================================
// 12. MONITORING SERVICE (8012)
// ============================================================
app.get('/api/monitoring/health', requireAuth, (_req, res) => {
  const report = runHealthChecks();
  const history = dbs.monitoring
    .prepare(`SELECT * FROM health_checks ORDER BY id DESC LIMIT 36`)
    .all();
  res.json({ ...report, recent_history: history });
});

app.post('/api/monitoring/simulate', requireAuth, (req, res) => {
  const serviceName = String(req.body?.service_name || '').trim();
  const simulatedDown = Boolean(req.body?.simulated_down);
  const cpuOverride = req.body?.cpu_override != null ? Number(req.body.cpu_override) : null;

  const exists = SERVICE_REGISTRY.some((s) => s.name === serviceName);
  if (!exists) {
    res.status(400).json({ detail: 'Unknown service name' });
    return;
  }

  dbs.monitoring
    .prepare(
      `INSERT INTO service_overrides (service_name, simulated_down, cpu_override)
       VALUES (?, ?, ?)
       ON CONFLICT(service_name) DO UPDATE SET simulated_down = excluded.simulated_down, cpu_override = excluded.cpu_override`
    )
    .run(serviceName, simulatedDown ? 1 : 0, cpuOverride);

  res.json(runHealthChecks());
});

app.post('/api/monitoring/reset', requireAuth, (_req, res) => {
  dbs.monitoring.exec(`DELETE FROM service_overrides`);
  res.json(runHealthChecks());
});

// Automatic scheduled backup check every 60 seconds if overdue
const BACKUP_INTERVAL_MS = Math.max(1, Number(process.env.BACKUP_INTERVAL_MINUTES || 60)) * 60 * 1000;
setInterval(() => {
  const last = dbs.backup.prepare(`SELECT created_at FROM backup_records ORDER BY id DESC LIMIT 1`).get() as { created_at: string } | undefined;
  const elapsed = last ? Date.now() - new Date(last.created_at).getTime() : Infinity;
  if (elapsed >= BACKUP_INTERVAL_MS) {
    void runDatabaseBackup('scheduled');
  }
}, 60_000).unref();

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SpendWise API Gateway & Frontend running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
