import React, { useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CalendarClock,
  Target,
  BarChart3,
  Settings,
  LogOut,
  Menu,
  X,
  Clock,
  AlertTriangle,
  Sparkles,
  WifiOff,
  UserCog,
  HeartPulse,
  ShieldCheck,
} from 'lucide-react';
import type { Profile } from '../../types/database';
import { formatMonthLabel, getRecentMonthKeys } from '../../lib/ist';
import { PWAInstallButton } from '../pwa/PWAControls';

export type RouteKey =
  | 'dashboard'
  | 'today'
  | 'leads'
  | 'followups'
  | 'stale'
  | 'meetings'
  | 'targets'
  | 'health'
  | 'analytics'
  | 'users'
  | 'security'
  | 'catalog'
  | 'offline';

interface NavItem {
  key: RouteKey;
  label: string;
  icon: React.FC<{ className?: string }>;
  roles: Array<Profile['role']>;
}

export const AppShell: React.FC<{
  profile: Profile;
  activeRoute: RouteKey;
  onNavigate: (route: RouteKey) => void;
  selectedMonth: string;
  onMonthChange: (m: string) => void;
  unsyncedCount: number;
  onLogout: () => void;
  children: React.ReactNode;
}> = ({
  profile,
  activeRoute,
  onNavigate,
  selectedMonth,
  onMonthChange,
  unsyncedCount,
  onLogout,
  children,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const monthOptions = getRecentMonthKeys(6);
  const isAgent = profile.role === 'agent';

  const allNavItems: NavItem[] = [
    { key: 'today', label: 'Today', icon: Sparkles, roles: ['agent'] },
    { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, roles: ['master_admin', 'do', 'agent'] },
    { key: 'leads', label: 'Leads', icon: Users, roles: ['master_admin', 'do', 'agent'] },
    { key: 'followups', label: isAgent ? 'Follow-ups' : 'Follow-up Assistant', icon: Clock, roles: ['master_admin', 'do', 'agent'] },
    { key: 'stale', label: 'Stale Leads', icon: AlertTriangle, roles: ['master_admin', 'do', 'agent'] },
    { key: 'meetings', label: 'Meetings', icon: CalendarClock, roles: ['master_admin', 'do', 'agent'] },
    { key: 'targets', label: isAgent ? 'Targets' : 'Targets & Pace', icon: Target, roles: ['master_admin', 'do', 'agent'] },
    { key: 'health', label: 'Team Health', icon: HeartPulse, roles: ['master_admin', 'do'] },
    { key: 'analytics', label: 'Analytics', icon: BarChart3, roles: ['master_admin', 'do'] },
    { key: 'users', label: profile.role === 'master_admin' ? 'DOs & Agents' : 'My Team', icon: UserCog, roles: ['master_admin', 'do'] },
    { key: 'security', label: 'Security Log', icon: ShieldCheck, roles: ['master_admin', 'do'] },
    { key: 'catalog', label: 'Stages & Catalog', icon: Settings, roles: ['master_admin'] },
    {
      key: 'offline',
      label: `Offline Queue${unsyncedCount > 0 ? ` (${unsyncedCount})` : ''}`,
      icon: WifiOff,
      roles: ['agent', 'do', 'master_admin'],
    },
  ];
  const navItems: NavItem[] = allNavItems.filter((item) => item.roles.includes(profile.role));

  const mobileTabs: NavItem[] = isAgent
    ? [
        { key: 'today', label: 'Today', icon: Sparkles, roles: ['agent'] },
        { key: 'leads', label: 'Leads', icon: Users, roles: ['agent'] },
        { key: 'meetings', label: 'Meetings', icon: CalendarClock, roles: ['agent'] },
        { key: 'targets', label: 'Targets', icon: Target, roles: ['agent'] },
      ]
    : [
        { key: 'dashboard', label: 'Home', icon: LayoutDashboard, roles: ['master_admin', 'do'] },
        { key: 'leads', label: 'Leads', icon: Users, roles: ['master_admin', 'do'] },
        { key: 'meetings', label: 'Meetings', icon: CalendarClock, roles: ['master_admin', 'do'] },
        { key: 'targets', label: 'Targets', icon: Target, roles: ['master_admin', 'do'] },
      ];

  const roleLabel =
    profile.role === 'master_admin' ? 'Master Admin' : profile.role === 'do' ? 'Development Officer' : 'Field Agent';

  const navigate = (route: RouteKey) => {
    onNavigate(route);
    setDrawerOpen(false);
  };

  return (
    <div className="min-h-screen w-full flex bg-[#F8FAFC]">
      {/* Desktop Deep Navy Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0F172A] text-slate-200 z-40">
        <div className="flex items-center gap-3 px-5 h-14 border-b border-slate-800">
          <img src="/icon.svg" alt="LeadTrack" className="h-7 w-7 rounded-md shrink-0" />
          <span className="text-base font-bold tracking-tight text-white whitespace-nowrap">LeadTrack</span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeRoute === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate(item.key)}
                className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4">
          <div className="text-sm font-semibold text-white truncate">{profile.full_name}</div>
          <div className="text-xs text-slate-400 truncate mt-0.5">{roleLabel}</div>
          <button
            type="button"
            onClick={onLogout}
            className="mt-3 w-full flex items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile slide-over drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setDrawerOpen(false)} />
          <div className="relative z-10 w-72 max-w-[82vw] flex flex-col bg-[#0F172A] text-slate-200 h-full shadow-2xl">
            <div className="flex items-center justify-between px-4 h-14 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <img src="/icon.svg" alt="LeadTrack" className="h-7 w-7 rounded-md" />
                <span className="text-base font-bold text-white">LeadTrack</span>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-300 hover:text-white"
                aria-label="Close navigation menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeRoute === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => navigate(item.key)}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-3 text-sm font-medium cursor-pointer ${
                      active ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-slate-800 p-4 space-y-2.5">
              <div>
                <div className="text-sm font-semibold text-white truncate">{profile.full_name}</div>
                <div className="text-xs text-slate-400">{roleLabel}</div>
              </div>
              <div className="sm:hidden">
                <PWAInstallButton />
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Compact sticky top header (<= 56px) */}
        <header className="sticky top-0 z-30 h-14 border-b border-slate-200 bg-white/95 backdrop-blur-sm px-3 sm:px-6 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-sm sm:text-base font-bold text-[#0F172A] truncate">
              {navItems.find((n) => n.key === activeRoute)?.label || 'LeadTrack'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Select IST Month"
              value={selectedMonth}
              onChange={(e) => onMonthChange(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 min-h-[36px] max-w-[140px] sm:max-w-none focus:border-emerald-600 focus:outline-none"
            >
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
            </select>

            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
          </div>
        </header>

        <main className="flex-1 px-3 sm:px-6 py-4 sm:py-6 pb-20 lg:pb-8 max-w-[1440px] w-full mx-auto min-w-0">
          {children}
        </main>
      </div>

      {/* Fixed Mobile Bottom Thumb-Zone Navigation (5 slots, compact height <= 64px) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 grid grid-cols-5 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe"
      >
        {mobileTabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeRoute === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => navigate(tab.key)}
              className={`flex flex-col items-center justify-center min-h-[52px] px-1 text-[10px] font-medium transition-colors ${
                active ? 'text-emerald-700' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span className="mt-0.5 truncate max-w-full">{tab.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          className="flex flex-col items-center justify-center min-h-[52px] px-1 text-[10px] font-medium text-slate-500 hover:text-slate-900"
        >
          <Menu className="h-5 w-5" />
          <span className="mt-0.5">More</span>
        </button>
      </nav>
    </div>
  );
};
