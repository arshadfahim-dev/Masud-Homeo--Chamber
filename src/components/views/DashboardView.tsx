import React, { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { CalendarClock, ChevronDown, ChevronUp, Search, UserPlus } from 'lucide-react';
import { FollowUpDialog } from '@/src/components/patients/FollowUpDialog';
import { NewPatientDialog } from '@/src/components/patients/NewPatientDialog';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { DashboardData, PatientRecord, QueueStatus, StaffMember } from '@/src/types/clinic';

const receptionistSchema = z.object({
  fullName: z.string().trim().min(2, 'Name is required'),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(8, 'Minimum 8 characters'),
});

type ReceptionistFormValues = z.infer<typeof receptionistSchema>;

interface DashboardViewProps {
  onOpenPatient: (patientId: string) => void;
  onOpenConsultation: (visitId: string) => void;
}

export function DashboardView({ onOpenPatient, onOpenConsultation }: DashboardViewProps) {
  const { user, apiFetch } = useAuth();
  const { lang, t } = useI18n();
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [queueFilter, setQueueFilter] = useState<'all' | QueueStatus>('all');

  // Global live search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PatientRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  // Modals
  const [newPatientOpen, setNewPatientOpen] = useState(false);
  const [followUpOpen, setFollowUpOpen] = useState(false);

  // Doctor-only receptionist management
  const [showStaffPanel, setShowStaffPanel] = useState(false);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [staffError, setStaffError] = useState<string | null>(null);
  const staffForm = useForm<ReceptionistFormValues>({
    resolver: zodResolver(receptionistSchema),
    defaultValues: { fullName: '', email: '', password: '' },
  });

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiFetch('/api/dashboard');
      if (res.ok) {
        setDashboard(await parseJsonResponse<DashboardData>(res));
      }
      if (user?.role === 'doctor') {
        const staffRes = await apiFetch('/api/auth/staff');
        if (staffRes.ok) {
          const staffData = await parseJsonResponse<{ staff?: StaffMember[] }>(staffRes);
          setStaffList(staffData.staff ?? []);
        }
      }
    } catch {
      // Ignore transient load error
    } finally {
      setLoading(false);
    }
  }, [apiFetch, user?.role]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // Live debounced global search
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiFetch(`/api/patients?q=${encodeURIComponent(trimmed)}&limit=8`);
        if (res.ok && active) {
          const data = await parseJsonResponse<{ patients?: PatientRecord[] }>(res);
          setSearchResults(data.patients ?? []);
        }
      } catch {
        // Ignore transient search failure
      } finally {
        if (active) setSearching(false);
      }
    }, 160);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, searchQuery]);

  const [updatingVisitId, setUpdatingVisitId] = useState<string | null>(null);

  const handleQueueStatus = async (visitId: string, queueStatus: QueueStatus) => {
    if (updatingVisitId) return;
    setUpdatingVisitId(visitId);
    try {
      const res = await apiFetch(`/api/visits/${visitId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ queueStatus }),
      });
      if (res.ok) {
        await loadDashboard();
      }
    } finally {
      setUpdatingVisitId(null);
    }
  };

  const handleQueueReminder = async (patientId: string) => {
    try {
      const res = await apiFetch('/api/visits', {
        method: 'POST',
        body: JSON.stringify({ patientId, visitType: 'follow_up' }),
      });
      if (res.ok) {
        await loadDashboard();
      }
    } catch {
      // Ignore network error
    }
  };

  const onCreateReceptionist = async (values: ReceptionistFormValues) => {
    setStaffError(null);
    try {
      const res = await apiFetch('/api/auth/staff', {
        method: 'POST',
        body: JSON.stringify({ ...values, role: 'receptionist' }),
      });
      const data = await parseJsonResponse<{ error?: string }>(res);
      if (!res.ok) {
        setStaffError(data.error || 'Could not create receptionist.');
        return;
      }
      staffForm.reset();
      await loadDashboard();
    } catch (err) {
      setStaffError(err instanceof Error ? err.message : 'Could not create receptionist.');
    }
  };

  const toggleStaffActive = async (member: StaffMember) => {
    try {
      const res = await apiFetch(`/api/auth/staff/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: member.is_active !== 1 }),
      });
      if (res.ok) await loadDashboard();
    } catch {
      // Ignore network error
    }
  };

  const removeStaffMember = async (member: StaffMember) => {
    setStaffError(null);
    try {
      const res = await apiFetch(`/api/auth/staff/${member.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await parseJsonResponse<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setStaffError(data.error || 'Could not remove assistant.');
        return;
      }
      await loadDashboard();
    } catch (err) {
      setStaffError(err instanceof Error ? err.message : 'Could not remove assistant.');
    }
  };

  const todayFormatted = new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-GB', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date());

  const chamberName =
    lang === 'bn'
      ? dashboard?.chamber?.chamber_name_bn || t.app.chamberName
      : dashboard?.chamber?.chamber_name || t.app.chamberName;

  const filteredQueue = (dashboard?.queue ?? []).filter((item) =>
    queueFilter === 'all' ? true : item.queue_status === queueFilter
  );

  const receptionists = staffList.filter((s) => s.role === 'receptionist');

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      {/* Header + Primary Actions */}
      <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {chamberName}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            {todayFormatted} · {user?.fullName}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button type="button" variant="outline" onClick={() => setFollowUpOpen(true)}>
            {t.dashboard.followUpBtn}
          </Button>
          <Button type="button" onClick={() => setNewPatientOpen(true)}>
            {t.dashboard.newPatientBtn}
          </Button>
        </div>
      </section>

      {/* Big Global Live Search Bar */}
      <section className="relative">
        <div className="relative">
          <Search className="h-5 w-5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
            placeholder={t.dashboard.searchPlaceholder}
            aria-label={t.dashboard.searchPlaceholder}
            className="w-full h-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-12 pr-4 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 dark:focus-visible:ring-teal-400 transition-colors"
          />
        </div>

        {searchFocused && searchQuery.trim().length > 0 && (
          <div className="absolute left-0 right-0 top-14 z-30 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-80 overflow-y-auto">
            {searching ? (
              <p className="p-4 text-sm text-slate-500 dark:text-slate-400">{t.dashboard.searching}</p>
            ) : searchResults.length === 0 ? (
              <p className="p-4 text-sm text-slate-500 dark:text-slate-400">{t.dashboard.noSearchResults}</p>
            ) : (
              searchResults.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onOpenPatient(p.id);
                  }}
                  className="w-full text-left px-4 py-3 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2.5">
                        {p.registration_no}
                      </span>
                      {p.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      <span className="font-mono-tabular">{p.mobile}</span> · {p.chief_complaint || '—'}
                    </p>
                  </div>
                  <span className="text-xs font-medium text-teal-700 dark:text-teal-400 shrink-0">
                    {t.dashboard.openProfile}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </section>

      {/* Today's 4 Stats */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {loading ? (
          <>
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </>
        ) : (
          <>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.statTotalToday}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular">
                {dashboard?.stats.totalToday ?? 0}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.statNewToday}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular">
                {dashboard?.stats.newToday ?? 0}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.statFollowUpToday}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular">
                {dashboard?.stats.followUpToday ?? 0}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.dashboard.statTodayIncome}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular text-teal-700 dark:text-teal-400">
                {t.common.bdt} {(dashboard?.stats.todayIncome ?? 0).toLocaleString()}
              </p>
            </Card>
          </>
        )}
      </section>

      {/* Main Split: Today's Queue & Follow-up Reminders */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <CardTitle className="text-base">{t.dashboard.queueTitle}</CardTitle>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
              {(['all', 'waiting', 'in_progress', 'done'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setQueueFilter(status)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    queueFilter === status
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.queue[status]}
                </button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800">
            {loading ? (
              <div className="p-6 space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
            ) : filteredQueue.length === 0 ? (
              <p className="p-6 text-sm text-slate-500 dark:text-slate-400">{t.queue.emptyQueue}</p>
            ) : (
              filteredQueue.map((item) => (
                <div
                  key={item.visit_id}
                  className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onOpenPatient(item.patient_id)}
                    className="text-left min-w-0 group cursor-pointer"
                  >
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 transition-colors truncate">
                      <span className="font-mono-tabular text-slate-400 mr-2">#{item.token_number}</span>
                      <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                        {item.registration_no}
                      </span>
                      {item.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {item.visit_type === 'new' ? t.queue.typeNew : t.queue.typeFollowUp} ·{' '}
                      <span className="font-mono-tabular">{item.mobile}</span>
                      {item.chief_complaint ? ` · ${item.chief_complaint}` : ''}
                    </p>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onOpenConsultation(item.visit_id)}
                    >
                      {t.dashboard.consultBtn}
                    </Button>
                    {item.queue_status === 'waiting' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={updatingVisitId === item.visit_id}
                        onClick={() => handleQueueStatus(item.visit_id, 'in_progress')}
                      >
                        {t.queue.startBtn}
                      </Button>
                    )}
                    {item.queue_status === 'in_progress' && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={updatingVisitId === item.visit_id}
                        onClick={() => handleQueueStatus(item.visit_id, 'done')}
                      >
                        {t.queue.doneBtn}
                      </Button>
                    )}
                    {item.queue_status === 'done' && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={updatingVisitId === item.visit_id}
                        onClick={() => handleQueueStatus(item.visit_id, 'waiting')}
                      >
                        {t.queue.reopenBtn}
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Right Column: Follow-up Reminders + Optional Staff Panel */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                <span>{t.dashboard.remindersTitle}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800">
              {loading ? (
                <div className="p-6 space-y-3">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : (dashboard?.followUpReminders ?? []).length === 0 ? (
                <p className="p-6 text-sm text-slate-500 dark:text-slate-400">{t.dashboard.noReminders}</p>
              ) : (
                dashboard?.followUpReminders.map((rem) => (
                  <div key={rem.prescription_id} className="px-6 py-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenPatient(rem.patient_id)}
                        className="text-left min-w-0 cursor-pointer group"
                      >
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 truncate">
                          <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-1.5">
                            {rem.registration_no}
                          </span>
                          {rem.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {rem.diagnosis || 'Follow-up'} · <span className="font-mono-tabular">{rem.next_follow_up_date}</span>
                        </p>
                      </button>
                    </div>
                    <div>
                      {rem.already_queued_today ? (
                        <span className="text-xs text-teal-700 dark:text-teal-400 font-medium">
                          {t.dashboard.queued}
                        </span>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleQueueReminder(rem.patient_id)}
                        >
                          {t.dashboard.addToQueue}
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {user?.role === 'doctor' && (
            <Card>
              <CardHeader className="pb-3">
                <button
                  type="button"
                  onClick={() => setShowStaffPanel((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div>
                    <CardTitle className="text-sm">{t.dashboard.staffAccessTitle}</CardTitle>
                    <CardDescription className="text-xs mt-0.5">
                      {receptionists.length}/1 {t.roles.receptionist}
                    </CardDescription>
                  </div>
                  {showStaffPanel ? (
                    <ChevronUp className="h-4 w-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  )}
                </button>
              </CardHeader>
              {showStaffPanel && (
                <CardContent className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                  {staffError && <p className="text-xs text-red-600 dark:text-red-400">{staffError}</p>}

                  {receptionists.length === 0 ? (
                    <form onSubmit={staffForm.handleSubmit(onCreateReceptionist)} className="space-y-2.5" noValidate>
                      <div className="space-y-1">
                        <Label className="text-xs">{t.auth.receptionistNameLabel}</Label>
                        <Input placeholder="Sadia Rahman" {...staffForm.register('fullName')} />
                        {staffForm.formState.errors.fullName && (
                          <p className="text-xs text-red-600 dark:text-red-400">{staffForm.formState.errors.fullName.message}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{t.auth.receptionistEmailLabel}</Label>
                        <Input type="email" placeholder="assistant@chamber.com" {...staffForm.register('email')} />
                        {staffForm.formState.errors.email && (
                          <p className="text-xs text-red-600 dark:text-red-400">{staffForm.formState.errors.email.message}</p>
                        )}
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{t.auth.receptionistPasswordLabel}</Label>
                        <Input type="password" placeholder="••••••••" {...staffForm.register('password')} />
                        {staffForm.formState.errors.password && (
                          <p className="text-xs text-red-600 dark:text-red-400">{staffForm.formState.errors.password.message}</p>
                        )}
                      </div>
                      <Button type="submit" size="sm" variant="outline" className="w-full">
                        <UserPlus className="h-3.5 w-3.5" />
                        <span>{t.home.addReceptionistBtn}</span>
                      </Button>
                    </form>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-500 dark:text-slate-400">{t.home.assistantSlotFilled}</p>
                      <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 pt-2">
                        {receptionists.map((m) => (
                          <div key={m.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                {m.full_name} ·{' '}
                                <span className={m.is_active === 1 ? 'text-teal-600 dark:text-teal-400' : 'text-amber-600'}>
                                  {m.is_active === 1 ? t.home.staffActive : t.home.staffInactive}
                                </span>
                              </p>
                              <p className="text-slate-500 truncate">{m.email}</p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <Button type="button" variant="ghost" size="sm" onClick={() => toggleStaffActive(m)}>
                                {m.is_active === 1 ? t.home.deactivate : t.home.activate}
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-red-600 hover:text-red-700"
                                onClick={() => removeStaffMember(m)}
                              >
                                {t.home.removeAssistant}
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </CardContent>
              )}
            </Card>
          )}
        </div>
      </section>

      <NewPatientDialog
        open={newPatientOpen}
        onClose={() => setNewPatientOpen(false)}
        onCreated={(patient) => {
          setNewPatientOpen(false);
          onOpenPatient(patient.id);
        }}
      />

      <FollowUpDialog
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        onQueued={() => {
          setFollowUpOpen(false);
          loadDashboard();
        }}
      />
    </div>
  );
}
