import React from 'react';
import {
  BarChart3,
  Clock,
  CreditCard,
  FileText,
  Home,
  Leaf,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { useI18n } from '@/src/context/I18nContext';
import type { NavRoute, StaffRole } from '@/src/types/clinic';

interface SidebarProps {
  activeRoute: NavRoute;
  onNavigate: (route: NavRoute) => void;
  role: StaffRole;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

interface NavItem {
  id: NavRoute;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  doctorOnly?: boolean;
}

export function Sidebar({
  activeRoute,
  onNavigate,
  role,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const { t } = useI18n();

  const mainItems: NavItem[] = [
    { id: 'home', label: t.nav.home, shortLabel: t.nav.home, icon: Home },
    { id: 'patients', label: t.nav.patients, shortLabel: t.nav.patients, icon: Users },
    { id: 'queue', label: t.nav.queue, shortLabel: t.nav.queueShort, icon: Clock },
    { id: 'prescriptions', label: t.nav.prescriptions, shortLabel: t.nav.prescriptionsShort, icon: FileText },
    { id: 'payments', label: t.nav.payments, shortLabel: t.nav.payments, icon: CreditCard },
    { id: 'reports', label: t.nav.reports, shortLabel: t.nav.reports, icon: BarChart3, doctorOnly: true },
  ];

  const visibleMain = mainItems.filter((item) => !item.doctorOnly || role === 'doctor');
  const showSettings = role === 'doctor';

  const handleSelect = (route: NavRoute) => {
    onNavigate(route);
    onCloseMobile();
  };

  return (
    <>
      {/* Desktop Slim Icon Sidebar (only 6 items + Settings at bottom) */}
      <aside
        aria-label="Primary Navigation"
        className="hidden lg:flex flex-col items-center justify-between w-[88px] shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-4 select-none"
      >
        <div className="flex flex-col items-center gap-6 w-full">
          {/* Chamber Brand Emblem */}
          <button
            type="button"
            onClick={() => handleSelect('home')}
            title={t.app.chamberName}
            className="h-10 w-10 rounded-xl bg-teal-600 text-white flex items-center justify-center hover:bg-teal-700 transition-colors cursor-pointer"
          >
            <Leaf className="h-5 w-5" />
          </button>

          {/* 6 Main Nav Icon Items */}
          <nav className="flex flex-col items-center gap-1.5 w-full px-2">
            {visibleMain.map((item) => {
              const Icon = item.icon;
              const isActive = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  title={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    'w-full py-2.5 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600',
                    isActive
                      ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 font-medium'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                  )}
                >
                  <Icon className="h-5 w-5 shrink-0" />
                  <span className="text-[11px] leading-none truncate max-w-full">
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Settings pinned at bottom (Doctor only) */}
        {showSettings ? (
          <div className="w-full px-2">
            <button
              type="button"
              onClick={() => handleSelect('settings')}
              title={t.nav.settings}
              aria-current={activeRoute === 'settings' ? 'page' : undefined}
              className={cn(
                'w-full py-2.5 px-1 rounded-xl flex flex-col items-center justify-center gap-1 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600',
                activeRoute === 'settings'
                  ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 font-medium'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
              )}
            >
              <Settings className="h-5 w-5 shrink-0" />
              <span className="text-[11px] leading-none truncate max-w-full">
                {t.nav.settings}
              </span>
            </button>
          </div>
        ) : (
          <div className="h-4" />
        )}
      </aside>

      {/* Mobile / Tablet Slide-over Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside
            aria-label="Mobile Navigation"
            className="relative z-10 w-64 max-w-[80vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between p-4"
          >
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="h-8 w-8 rounded-lg bg-teal-600 text-white flex items-center justify-center">
                    <Leaf className="h-4 w-4" />
                  </div>
                  <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                    {t.app.chamberName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onCloseMobile}
                  aria-label="Close menu"
                  className="h-9 w-9 rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <nav className="flex flex-col gap-1">
                {visibleMain.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeRoute === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleSelect(item.id)}
                      className={cn(
                        'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer whitespace-nowrap',
                        isActive
                          ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 font-medium'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            {showSettings && (
              <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => handleSelect('settings')}
                  className={cn(
                    'w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors cursor-pointer whitespace-nowrap',
                    activeRoute === 'settings'
                      ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300 font-medium'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  )}
                >
                  <Settings className="h-4 w-4 shrink-0" />
                  <span>{t.nav.settings}</span>
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </>
  );
}
