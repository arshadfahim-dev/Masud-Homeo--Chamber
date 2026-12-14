import React, { useState } from 'react';
import { Check, Copy, KeyRound } from 'lucide-react';
import { AuthScreen } from '@/src/components/auth/AuthScreen';
import { Sidebar } from '@/src/components/layout/Sidebar';
import { TopHeader } from '@/src/components/layout/TopHeader';
import { Button } from '@/src/components/ui/button';
import { Skeleton } from '@/src/components/ui/skeleton';
import { ConsultationView } from '@/src/components/views/ConsultationView';
import { DashboardView } from '@/src/components/views/DashboardView';
import { PatientProfileView } from '@/src/components/views/PatientProfileView';
import { PatientsView } from '@/src/components/views/PatientsView';
import { PaymentsView } from '@/src/components/views/PaymentsView';
import { PrescriptionsView } from '@/src/components/views/PrescriptionsView';
import { QueueView } from '@/src/components/views/QueueView';
import { ReportsView } from '@/src/components/views/ReportsView';
import { SettingsView } from '@/src/components/views/SettingsView';
import { ErrorBoundary } from '@/src/components/ErrorBoundary';
import { AuthProvider, useAuth } from '@/src/context/AuthContext';
import { I18nProvider, useI18n } from '@/src/context/I18nContext';
import { ThemeProvider } from '@/src/context/ThemeContext';
import type { NavRoute } from '@/src/types/clinic';

function ClinicAppShell() {
  const { user, loading, recoveryMode, pendingRecoveryKey, dismissRecoveryKey } = useAuth();
  const { t } = useI18n();
  const [activeRoute, setActiveRoute] = useState<NavRoute>('home');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [activeVisitId, setActiveVisitId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);

  if (loading) {
    return (
      <div className="min-h-screen bg-white dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="w-full max-w-md space-y-4">
          <Skeleton className="h-8 w-48 mx-auto" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (!user || recoveryMode) {
    return <AuthScreen />;
  }

  const handleCopyRecoveryKey = async () => {
    if (!pendingRecoveryKey) return;
    try {
      await navigator.clipboard.writeText(pendingRecoveryKey);
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const handleNavigate = (route: NavRoute) => {
    setSelectedPatientId(null);
    setActiveVisitId(null);
    setActiveRoute(route);
  };

  const handleOpenPatient = (patientId: string) => {
    setActiveVisitId(null);
    setSelectedPatientId(patientId);
    setActiveRoute('patients');
  };

  const handleOpenConsultation = (visitId: string) => {
    setActiveVisitId(visitId);
  };

  return (
    <div className="min-h-screen bg-slate-50/60 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <div className="no-print flex">
        <Sidebar
          activeRoute={activeRoute}
          onNavigate={handleNavigate}
          role={user.role}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />
      </div>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="no-print">
          <TopHeader
            activeRoute={activeRoute}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />
        </div>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 transition-opacity duration-150 print:p-0">
          {pendingRecoveryKey && (
            <div className="no-print mb-6 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <KeyRound className="h-5 w-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                    {t.auth.recoveryBannerTitle}
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300">
                    {t.auth.recoveryBannerDesc}{' '}
                    <code className="ml-1 px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 font-mono font-semibold text-amber-950 dark:text-amber-200 select-all">
                      {pendingRecoveryKey}
                    </code>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button type="button" variant="outline" size="sm" onClick={handleCopyRecoveryKey}>
                  {copiedKey ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiedKey ? t.auth.copiedKeyBtn : t.auth.copyKeyBtn}</span>
                </Button>
                <Button type="button" size="sm" onClick={dismissRecoveryKey}>
                  {t.auth.dismissBtn}
                </Button>
              </div>
            </div>
          )}

          {activeVisitId ? (
            <ConsultationView
              visitId={activeVisitId}
              onBack={() => setActiveVisitId(null)}
              onOpenPatient={handleOpenPatient}
            />
          ) : selectedPatientId ? (
            <PatientProfileView
              patientId={selectedPatientId}
              onBack={() => setSelectedPatientId(null)}
              onOpenConsultation={handleOpenConsultation}
            />
          ) : activeRoute === 'home' ? (
            <DashboardView
              onOpenPatient={handleOpenPatient}
              onOpenConsultation={handleOpenConsultation}
            />
          ) : activeRoute === 'patients' ? (
            <PatientsView onOpenPatient={handleOpenPatient} />
          ) : activeRoute === 'queue' ? (
            <QueueView
              onOpenPatient={handleOpenPatient}
              onOpenConsultation={handleOpenConsultation}
            />
          ) : activeRoute === 'prescriptions' ? (
            <PrescriptionsView onOpenConsultation={handleOpenConsultation} />
          ) : activeRoute === 'payments' ? (
            <PaymentsView onOpenPatient={handleOpenPatient} />
          ) : activeRoute === 'reports' ? (
            <ReportsView
              onOpenPatient={handleOpenPatient}
              onBackHome={() => handleNavigate('home')}
            />
          ) : (
            <SettingsView onBackHome={() => handleNavigate('home')} />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <I18nProvider>
          <AuthProvider>
            <ClinicAppShell />
          </AuthProvider>
        </I18nProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
