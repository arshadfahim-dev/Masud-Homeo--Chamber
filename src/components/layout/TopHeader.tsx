import React from 'react';
import { LogOut, Menu, Moon, Sun } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { useTheme } from '@/src/context/ThemeContext';
import type { NavRoute } from '@/src/types/clinic';

interface TopHeaderProps {
  activeRoute: NavRoute;
  onOpenMobileMenu: () => void;
}

export function TopHeader({ activeRoute, onOpenMobileMenu }: TopHeaderProps) {
  const { user, logout } = useAuth();
  const { lang, setLang, t } = useI18n();
  const { theme, toggleTheme } = useTheme();

  const routeTitles: Record<NavRoute, string> = {
    home: t.nav.home,
    patients: t.nav.patients,
    queue: t.nav.queue,
    prescriptions: t.nav.prescriptions,
    payments: t.nav.payments,
    reports: t.nav.reports,
    settings: t.nav.settings,
  };

  const roleLabel = user?.role === 'doctor' ? t.roles.doctor : t.roles.receptionist;

  return (
    <header className="h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 lg:px-8 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label={t.nav.menu}
          className="lg:hidden h-9 w-9 rounded-lg flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Menu className="h-5 w-5" />
        </button>
        <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
          {routeTitles[activeRoute]}
        </h2>
      </div>

      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        {/* Clean inline user identity without pill enclosures */}
        {user && (
          <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 pr-2 border-r border-slate-200 dark:border-slate-800">
            <span className="font-medium text-slate-700 dark:text-slate-200 truncate max-w-[180px]">
              {user.fullName}
            </span>
            <span aria-hidden="true">·</span>
            <span>{roleLabel}</span>
          </div>
        )}

        {/* Language Segmented Switch */}
        <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              lang === 'en'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => setLang('bn')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap font-bengali ${
              lang === 'bn'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            বাংলা
          </button>
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? t.common.lightMode : t.common.darkMode}
          className="h-9 w-9"
        >
          {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={logout}
          className="h-9 px-3 gap-1.5"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t.nav.signOut}</span>
        </Button>
      </div>
    </header>
  );
}
