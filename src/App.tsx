import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Bell,
  Database,
  FileSpreadsheet,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  PiggyBank,
  Receipt,
  Repeat,
  Sliders,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { api, setAuthToken } from './api/client';
import { AuthPage } from './pages/AuthPage';
import { DashboardPage } from './pages/DashboardPage';
import { CategoriesPage, ExpensesPage, IncomePage } from './pages/TransactionsPages';
import { AnalyticsPage, BudgetsPage, NotificationsPage, ReportsPage } from './pages/PlanningPages';
import { BackupsPage, MonitoringPage, RecurringPage, SavingsPage } from './pages/AutomationPages';
import type { PageId, UserProfile } from './types';

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'Overview' | 'Ledger' | 'Planning' | 'Operations';
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'Overview' },
  { id: 'expenses', label: 'Expenses', icon: Receipt, group: 'Ledger' },
  { id: 'income', label: 'Income', icon: Wallet, group: 'Ledger' },
  { id: 'categories', label: 'Categories', icon: FolderKanban, group: 'Ledger' },
  { id: 'budgets', label: 'Budgets', icon: Sliders, group: 'Planning' },
  { id: 'analytics', label: 'Analytics', icon: BarChart3, group: 'Planning' },
  { id: 'notifications', label: 'Notifications', icon: Bell, group: 'Planning' },
  { id: 'reports', label: 'Reports', icon: FileSpreadsheet, group: 'Planning' },
  { id: 'recurring', label: 'Recurring Expenses', icon: Repeat, group: 'Operations' },
  { id: 'savings', label: 'Savings Goals', icon: PiggyBank, group: 'Operations' },
  { id: 'backups', label: 'Backup Status', icon: Database, group: 'Operations' },
  { id: 'monitoring', label: 'System Health', icon: Activity, group: 'Operations' },
];

export default function App() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileGoal, setProfileGoal] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  if (!user) {
    return (
      <AuthPage
        onAuthenticated={(authenticatedUser) => {
          setUser(authenticatedUser);
          setActivePage('dashboard');
        }}
      />
    );
  }

  const currentNav = NAV_ITEMS.find((item) => item.id === activePage) || NAV_ITEMS[0];

  const handleSignOut = () => {
    setAuthToken(null);
    setUser(null);
  };

  const openProfile = () => {
    setProfileName(user.name);
    setProfileGoal(String(user.monthly_income_goal || 0));
    setProfileModalOpen(true);
  };

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await api.updateProfile({
        name: profileName,
        monthly_income_goal: Number(profileGoal || 0),
      });
      setUser(updated);
      setProfileModalOpen(false);
    } finally {
      setSavingProfile(false);
    }
  };

  const navigate = (page: PageId) => {
    setActivePage(page);
    setMobileMenuOpen(false);
  };

  const groups: Array<NavItem['group']> = ['Overview', 'Ledger', 'Planning', 'Operations'];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-slate-200 bg-white">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => navigate('dashboard')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
          >
            SpendWise
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {groups.map((group) => (
            <div key={group}>
              <p className="px-3 mb-2 text-xs font-medium text-slate-400">{group}</p>
              <div className="space-y-0.5">
                {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                  const Icon = item.icon;
                  const active = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-4 border-t border-slate-200">
          <button
            type="button"
            onClick={openProfile}
            className="w-full flex items-center gap-3 rounded-lg p-2 text-left hover:bg-slate-100 transition-colors"
          >
            <div className="h-8 w-8 rounded-full bg-teal-700 text-white flex items-center justify-center text-xs font-semibold shrink-0">
              {user.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-slate-900 truncate">{user.name}</p>
              <p className="text-xs text-slate-500 truncate">{user.email}</p>
            </div>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[80vw] bg-white h-full flex flex-col border-r border-slate-200 z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="text-lg font-bold text-slate-900">SpendWise</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
              {groups.map((group) => (
                <div key={group}>
                  <p className="px-3 mb-1.5 text-xs font-medium text-slate-400">{group}</p>
                  <div className="space-y-0.5">
                    {NAV_ITEMS.filter((item) => item.group === group).map((item) => {
                      const Icon = item.icon;
                      const active = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => navigate(item.id)}
                          className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium ${
                            active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 truncate">
              <span className="font-medium text-slate-900">SpendWise</span>
              <span aria-hidden="true">/</span>
              <span className="truncate">{currentNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={openProfile}
              className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <User className="h-3.5 w-3.5" />
              Profile
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        {user.is_demo && (
          <div className="bg-amber-50 border-b border-amber-200 px-6 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>
              Demo Mode Active — Viewing isolated sample Indian Rupee (₹) records. Sign out and create an account for a clean personal ledger.
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="font-medium underline hover:text-amber-950 whitespace-nowrap"
            >
              Exit Demo Mode
            </button>
          </div>
        )}

        <main className="flex-1 p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activePage === 'dashboard' && <DashboardPage onNavigate={navigate} />}
          {activePage === 'expenses' && <ExpensesPage />}
          {activePage === 'income' && <IncomePage />}
          {activePage === 'categories' && <CategoriesPage />}
          {activePage === 'budgets' && <BudgetsPage />}
          {activePage === 'analytics' && <AnalyticsPage />}
          {activePage === 'notifications' && <NotificationsPage />}
          {activePage === 'reports' && <ReportsPage />}
          {activePage === 'recurring' && <RecurringPage />}
          {activePage === 'savings' && <SavingsPage />}
          {activePage === 'backups' && <BackupsPage />}
          {activePage === 'monitoring' && <MonitoringPage />}
        </main>
      </div>

      {/* User Profile Modal */}
      {profileModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-semibold text-slate-900">User Profile</h2>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-900"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={saveProfile} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Email</label>
                <input
                  type="text"
                  disabled
                  value={user.email}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Monthly Income Target (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  value={profileGoal}
                  onChange={(e) => setProfileGoal(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  {savingProfile ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
