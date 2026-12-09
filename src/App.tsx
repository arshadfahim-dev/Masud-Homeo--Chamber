import React, { useState } from 'react';
import { AuthScreen } from '@/src/components/auth/AuthScreen';
import { Sidebar } from '@/src/components/layout/Sidebar';
import { TopHeader } from '@/src/components/layout/TopHeader';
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
import { I18nProvider } from '@/src/context/I18nContext';
import { ThemeProvider } from '@/src/context/ThemeContext';
import type { NavRoute } from '@/src/types/clinic';

function ClinicAppShell() {
  const { user, loading } = useAuth();
  const [activeRoute, setActiveRoute] = useState<NavRoute>('home');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [activeVisitId, setActiveVisitId] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  if (!user) {
    return <AuthScreen />;
  }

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
