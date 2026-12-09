import React, { useCallback, useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, CalendarPlus, FileEdit, Pencil, Printer, Trash2 } from 'lucide-react';
import { ReceiptPrintModal } from '@/src/components/payments/ReceiptPrintModal';
import { PrescriptionPrintModal } from '@/src/components/prescriptions/PrescriptionPrintModal';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { ChamberSettings, PatientProfileData, PaymentListItem, PrescriptionRecord } from '@/src/types/clinic';

const editSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required').max(120),
  age: z.number({ message: 'Valid age (0–130) is required' }).int('Whole number required').min(0).max(130),
  gender: z.enum(['male', 'female', 'other']),
  mobile: z.string().trim().min(6, 'Valid mobile number is required').max(25),
  address: z.string().trim().max(250),
  occupation: z.string().trim().max(120),
  chief_complaint: z.string().trim().max(500),
});

type EditValues = z.infer<typeof editSchema>;

interface PatientProfileViewProps {
  patientId: string;
  onBack: () => void;
  onVisitAdded?: () => void;
  onOpenConsultation: (visitId: string) => void;
}

export function PatientProfileView({ patientId, onBack, onVisitAdded, onOpenConsultation }: PatientProfileViewProps) {
  const { user, apiFetch } = useAuth();
  const isDoctor = user?.role === 'doctor';
  const { t } = useI18n();
  const [profile, setProfile] = useState<PatientProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'visits' | 'prescriptions' | 'payments'>('visits');
  const [isEditing, setIsEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [addingVisit, setAddingVisit] = useState(false);
  const [visitBanner, setVisitBanner] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [printBundle, setPrintBundle] = useState<{
    chamber: ChamberSettings;
    prescription: PrescriptionRecord;
  } | null>(null);
  const [printReceiptBundle, setPrintReceiptBundle] = useState<{
    chamber: ChamberSettings;
    payment: PaymentListItem;
  } | null>(null);

  const editForm = useForm<EditValues>({
    resolver: zodResolver(editSchema),
  });

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/patients/${encodeURIComponent(patientId)}`);
      const data = await parseJsonResponse<PatientProfileData & { error?: string }>(res);
      if (!res.ok) {
        setError(data.error || 'Could not load patient profile.');
        return;
      }
      setProfile(data);
      editForm.reset({
        name: data.patient.name,
        age: data.patient.age,
        gender: data.patient.gender,
        mobile: data.patient.mobile,
        address: data.patient.address,
        occupation: data.patient.occupation,
        chief_complaint: data.patient.chief_complaint,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load patient profile.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, editForm, patientId]);

  useEffect(() => {
    loadProfile();
  }, [loadProfile]);

  const handleAddTodayVisit = async () => {
    if (!profile) return;
    setAddingVisit(true);
    setVisitBanner(null);
    setActionError(null);
    try {
      const res = await apiFetch('/api/visits', {
        method: 'POST',
        body: JSON.stringify({ patientId: profile.patient.id, visitType: 'follow_up' }),
      });
      const data = await parseJsonResponse<{ error?: string; visit?: { token_number: number } }>(res);
      if (!res.ok) {
        setActionError(data.error || 'Could not add visit.');
        return;
      }
      if (data.visit) {
        setVisitBanner(`Added to today's queue (Token #${data.visit.token_number})`);
      }
      await loadProfile();
      onVisitAdded?.();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not add visit.');
    } finally {
      setAddingVisit(false);
    }
  };

  const handleSaveEdit = async (values: EditValues) => {
    if (!profile) return;
    setEditError(null);
    try {
      const res = await apiFetch(`/api/patients/${profile.patient.id}`, {
        method: 'PATCH',
        body: JSON.stringify(values),
      });
      const data = await parseJsonResponse<{ error?: string }>(res);
      if (!res.ok) {
        setEditError(data.error || 'Could not update patient info.');
        return;
      }
      setIsEditing(false);
      await loadProfile();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Could not update patient info.');
    }
  };

  const handleConfirmArchive = async () => {
    if (!profile) return;
    setActionError(null);
    try {
      const res = await apiFetch(`/api/patients/${profile.patient.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await parseJsonResponse<{ error?: string }>(res);
        setActionError(data.error || 'Could not archive patient.');
        return;
      }
      onBack();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not archive patient.');
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-36 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="max-w-5xl mx-auto space-y-4">
        <Button type="button" variant="outline" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          <span>{t.patients.backToPatients}</span>
        </Button>
        <Card className="p-6">
          <p className="text-sm text-red-600 dark:text-red-400">{error || 'Patient not found.'}</p>
        </Card>
      </div>
    );
  }

  const { patient, visits, prescriptions, payments, summary } = profile;
  const genderLabel =
    patient.gender === 'male' ? t.patients.male : patient.gender === 'female' ? t.patients.female : t.patients.other;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Top Action Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Button type="button" variant="ghost" size="sm" onClick={onBack} className="self-start">
          <ArrowLeft className="h-4 w-4" />
          <span>{t.patients.backToPatients}</span>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setIsEditing((v) => !v)}>
            <Pencil className="h-3.5 w-3.5" />
            <span>{t.patients.editProfileBtn}</span>
          </Button>
          {isDoctor && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmArchive((v) => !v)}
              className="text-red-600 dark:text-red-400 hover:text-red-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t.patients.archiveBtn}</span>
            </Button>
          )}
          <Button type="button" onClick={handleAddTodayVisit} disabled={addingVisit}>
            <CalendarPlus className="h-4 w-4" />
            <span>{t.patients.addTodayVisitBtn}</span>
          </Button>
        </div>
      </div>

      {actionError && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm text-red-700 dark:text-red-300">
          {actionError}
        </div>
      )}

      {visitBanner && (
        <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/50 px-4 py-2.5 text-sm text-teal-800 dark:text-teal-200">
          {visitBanner}
        </div>
      )}

      {confirmArchive && (
        <Card className="p-5 border-red-200 dark:border-red-900/70">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {t.patients.confirmArchiveTitle}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {t.patients.confirmArchiveDesc}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirmArchive(false)}>
                {t.patients.cancel}
              </Button>
              <Button type="button" variant="destructive" size="sm" onClick={handleConfirmArchive}>
                {t.patients.confirmArchiveBtn}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Personal Information Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="font-mono-tabular text-sm font-semibold text-teal-700 dark:text-teal-400">
              {patient.registration_no}
            </span>
            <CardTitle className="text-xl">{patient.name}</CardTitle>
          </div>
          <CardDescription>
            {patient.age} yrs · {genderLabel} · <span className="font-mono-tabular">{patient.mobile}</span>
            {patient.occupation ? ` · ${patient.occupation}` : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {isEditing ? (
            <form onSubmit={editForm.handleSubmit(handleSaveEdit)} className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800" noValidate>
              {editError && (
                <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {editError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label>{t.patients.nameLabel}</Label>
                  <Input {...editForm.register('name')} />
                  {editForm.formState.errors.name && (
                    <p className="text-xs text-red-600 dark:text-red-400">{editForm.formState.errors.name.message}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label>{t.patients.ageLabel}</Label>
                  <Input type="number" min={0} max={130} {...editForm.register('age', { valueAsNumber: true })} />
                  {editForm.formState.errors.age && (
                    <p className="text-xs text-red-600 dark:text-red-400">{editForm.formState.errors.age.message}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label>{t.patients.genderLabel}</Label>
                  <select
                    {...editForm.register('gender')}
                    className="flex h-10 w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    <option value="male">{t.patients.male}</option>
                    <option value="female">{t.patients.female}</option>
                    <option value="other">{t.patients.other}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label>{t.patients.mobileLabel}</Label>
                  <Input {...editForm.register('mobile')} />
                  {editForm.formState.errors.mobile && (
                    <p className="text-xs text-red-600 dark:text-red-400">{editForm.formState.errors.mobile.message}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label>{t.patients.occupationLabel}</Label>
                  <Input {...editForm.register('occupation')} />
                </div>
                <div className="space-y-1">
                  <Label>{t.patients.addressLabel}</Label>
                  <Input {...editForm.register('address')} />
                </div>
              </div>
              <div className="space-y-1">
                <Label>{t.patients.complaintLabel}</Label>
                <Input {...editForm.register('chief_complaint')} />
              </div>
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm" disabled={editForm.formState.isSubmitting}>
                  {t.patients.saveChangesBtn}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => { setEditError(null); setIsEditing(false); }}>
                  {t.patients.cancel}
                </Button>
              </div>
            </form>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.patients.addressLabel}</p>
                <p className="mt-0.5 text-slate-900 dark:text-slate-100">{patient.address || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">{t.patients.complaintLabel}</p>
                <p className="mt-0.5 text-slate-900 dark:text-slate-100">{patient.chief_complaint || '—'}</p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.patients.totalVisits}</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono-tabular">{summary.totalVisits}</p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.patients.totalPaid}</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono-tabular">
            {t.common.bdt} {summary.totalPaid.toLocaleString()}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.patients.totalDue}</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono-tabular ${
              summary.totalDue > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {t.common.bdt} {summary.totalDue.toLocaleString()}
          </p>
        </Card>
      </section>

      {/* Segmented History Tabs */}
      <div className="space-y-4">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {(
            [
              ['visits', `${t.patients.tabVisits} (${visits.length})`],
              ['prescriptions', `${t.patients.tabPrescriptions} (${prescriptions.length})`],
              ['payments', `${t.patients.tabPayments} (${payments.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {activeTab === 'visits' && (
          <Card>
            <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800">
              {visits.length === 0 ? (
                <p className="p-6 text-sm text-slate-500 dark:text-slate-400">{t.patients.noVisits}</p>
              ) : (
                visits.map((v) => (
                  <div key={v.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        <span className="font-mono-tabular">{v.visit_date}</span> ·{' '}
                        {v.visit_type === 'new' ? t.queue.typeNew : t.queue.typeFollowUp}
                      </p>
                      {v.notes && <p className="text-xs text-slate-500 dark:text-slate-400">{v.notes}</p>}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {t.queue.token} #{v.token_number} ·{' '}
                        <span className="capitalize">
                          {v.queue_status === 'in_progress'
                            ? t.queue.in_progress
                            : v.queue_status === 'done'
                            ? t.queue.done
                            : t.queue.waiting}
                        </span>
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenConsultation(v.id)}
                      >
                        <FileEdit className="h-3.5 w-3.5" />
                        <span>{t.dashboard.consultBtn}</span>
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}

        {activeTab === 'prescriptions' && (
          <div className="space-y-4">
            {prescriptions.length === 0 ? (
              <Card className="p-6">
                <p className="text-sm text-slate-500 dark:text-slate-400">{t.patients.noPrescriptions}</p>
              </Card>
            ) : (
              prescriptions.map((rx) => (
                <Card key={rx.id}>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <CardTitle className="text-base">
                        <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                          {rx.prescription_no}
                        </span>
                        {rx.diagnosis || 'General Consultation'}
                      </CardTitle>
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                        {rx.created_at.slice(0, 10)}
                        {rx.next_follow_up_date ? ` · ${t.patients.followUpDate}: ${rx.next_follow_up_date}` : ''}
                      </span>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                      {rx.items.map((item) => (
                        <div key={item.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-sm">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {item.remedy_name}{' '}
                            <span className="font-mono-tabular text-teal-700 dark:text-teal-400">{item.potency}</span>
                          </span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {[item.dose, item.instructions, item.duration].filter(Boolean).join(' · ')}
                          </span>
                        </div>
                      ))}
                    </div>
                    {rx.advice && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                        {rx.advice}
                      </p>
                    )}
                    <div className="flex items-center gap-2 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenConsultation(rx.visit_id)}
                      >
                        <FileEdit className="h-3.5 w-3.5" />
                        <span>{t.dashboard.consultBtn}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            const res = await apiFetch(`/api/prescriptions/${rx.id}`);
                            if (res.ok) {
                              const d = await parseJsonResponse<{ chamber: ChamberSettings; prescription: PrescriptionRecord }>(res);
                              setPrintBundle({ chamber: d.chamber, prescription: d.prescription });
                            }
                          } catch {
                            setActionError('Could not load printable prescription.');
                          }
                        }}
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>{t.clinical.printPdfBtn}</span>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        )}

        {activeTab === 'payments' && (
          <Card>
            <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800">
              {payments.length === 0 ? (
                <p className="p-6 text-sm text-slate-500 dark:text-slate-400">{t.patients.noPayments}</p>
              ) : (
                payments.map((pay) => (
                  <div key={pay.id} className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                          {pay.receipt_no}
                        </span>
                        <span className="uppercase text-xs text-slate-500 dark:text-slate-400">
                          {pay.payment_method}
                        </span>{' '}
                        · <span className="font-mono-tabular text-xs text-slate-500">{pay.created_at.slice(0, 10)}</span>
                      </p>
                      {pay.notes && <p className="text-xs text-slate-500 dark:text-slate-400">{pay.notes}</p>}
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-sm font-mono-tabular text-right">
                        <span className="text-slate-900 dark:text-slate-100 font-medium">
                          {t.patients.paid}: {t.common.bdt} {pay.paid_amount.toLocaleString()}
                        </span>
                        {pay.due_amount > 0 && (
                          <span className="ml-3 text-amber-600 dark:text-amber-400">
                            {t.patients.due}: {t.common.bdt} {pay.due_amount.toLocaleString()}
                          </span>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            const res = await apiFetch(`/api/payments/${pay.id}`);
                            if (res.ok) {
                              const d = await parseJsonResponse<{ chamber: ChamberSettings; payment: PaymentListItem }>(res);
                              setPrintReceiptBundle({ chamber: d.chamber, payment: d.payment });
                            }
                          } catch {
                            setActionError('Could not load printable receipt.');
                          }
                        }}
                      >
                        <Printer className="h-3.5 w-3.5" />
                        <span>{t.payments.printReceipt}</span>
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {printBundle && (
        <PrescriptionPrintModal
          open={Boolean(printBundle)}
          onClose={() => setPrintBundle(null)}
          chamber={printBundle.chamber}
          patient={patient}
          prescription={printBundle.prescription}
        />
      )}

      {printReceiptBundle && (
        <ReceiptPrintModal
          open={Boolean(printReceiptBundle)}
          onClose={() => setPrintReceiptBundle(null)}
          chamber={printReceiptBundle.chamber}
          payment={printReceiptBundle.payment}
        />
      )}
    </div>
  );
}
