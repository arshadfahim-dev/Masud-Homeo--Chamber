import React, { useCallback, useEffect, useState } from 'react';
import { CreditCard, FileEdit, Printer, Receipt, Search, X } from 'lucide-react';
import { NewPaymentDialog } from '@/src/components/payments/NewPaymentDialog';
import { ReceiptPrintModal } from '@/src/components/payments/ReceiptPrintModal';
import { PrescriptionPrintModal } from '@/src/components/prescriptions/PrescriptionPrintModal';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type {
  ChamberSettings,
  PatientRecord,
  PaymentListItem,
  PrescriptionListItem,
  PrescriptionRecord,
} from '@/src/types/clinic';

interface PrescriptionsViewProps {
  onOpenConsultation: (visitId: string) => void;
}

export function PrescriptionsView({ onOpenConsultation }: PrescriptionsViewProps) {
  const { user, apiFetch } = useAuth();
  const { t } = useI18n();
  const isDoctor = user?.role === 'doctor';
  const [query, setQuery] = useState('');
  const [list, setList] = useState<PrescriptionListItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Print modal bundle
  const [printBundle, setPrintBundle] = useState<{
    chamber: ChamberSettings;
    patient: PatientRecord;
    prescription: PrescriptionRecord;
    visitDate?: string;
  } | null>(null);

  // Receipt print bundle
  const [receiptBundle, setReceiptBundle] = useState<{
    chamber: ChamberSettings;
    payment: PaymentListItem;
  } | null>(null);

  // Quick Add Payment from Prescription list
  const [paymentTarget, setPaymentTarget] = useState<{
    patient: PatientRecord;
    visitId: string;
    defaults: { visitFee: number; followUpFee: number; medicineCharge: number };
  } | null>(null);

  // New Rx Patient Picker modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientResults, setPatientResults] = useState<PatientRecord[]>([]);
  const [creatingVisit, setCreatingVisit] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);

  const loadPrescriptions = useCallback(
    async (q: string) => {
      setLoading(true);
      try {
        const res = await apiFetch(`/api/prescriptions?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          const data = await parseJsonResponse<{ prescriptions?: PrescriptionListItem[] }>(res);
          setList(data.prescriptions ?? []);
        }
      } catch {
        // Keep current list on transient error
      } finally {
        setLoading(false);
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    const timer = setTimeout(() => loadPrescriptions(query), 160);
    return () => clearTimeout(timer);
  }, [loadPrescriptions, query]);

  useEffect(() => {
    if (!pickerOpen) return;
    setPickerError(null);
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/patients?q=${encodeURIComponent(patientQuery)}&limit=10`);
        if (res.ok && active) {
          const data = await parseJsonResponse<{ patients?: PatientRecord[] }>(res);
          setPatientResults(data.patients ?? []);
        }
      } catch {
        if (active) setPickerError('Could not search patients.');
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, patientQuery, pickerOpen]);

  const handleOpenPrint = async (rxId: string) => {
    try {
      const res = await apiFetch(`/api/prescriptions/${rxId}`);
      if (res.ok) {
        const data = await parseJsonResponse<{
          chamber: ChamberSettings;
          patient: PatientRecord;
          prescription: PrescriptionRecord;
          visit?: { visit_date?: string };
        }>(res);
        setPrintBundle({
          chamber: data.chamber,
          patient: data.patient,
          prescription: data.prescription,
          visitDate: data.visit?.visit_date,
        });
      }
    } catch {
      // Ignore transient print load error
    }
  };

  const handleOpenReceipt = async (paymentId: string) => {
    try {
      const res = await apiFetch(`/api/payments/${paymentId}`);
      if (res.ok) {
        const data = await parseJsonResponse<{ chamber: ChamberSettings; payment: PaymentListItem }>(res);
        setReceiptBundle({
          chamber: data.chamber,
          payment: data.payment,
        });
      }
    } catch {
      // Ignore transient receipt load error
    }
  };

  const handleOpenAddPayment = async (rx: PrescriptionListItem) => {
    try {
      const res = await apiFetch(`/api/visits/${rx.visit_id}/clinical`);
      if (res.ok) {
        const data = await parseJsonResponse<{
          patient: PatientRecord;
          visit?: { visit_type?: string };
          chamber?: { default_follow_up_fee?: number; default_visit_fee?: number; default_medicine_charge?: number };
        }>(res);
        setPaymentTarget({
          patient: data.patient,
          visitId: rx.visit_id,
          defaults: {
            visitFee:
              data.visit?.visit_type === 'follow_up'
                ? Number(data.chamber?.default_follow_up_fee ?? 300)
                : Number(data.chamber?.default_visit_fee ?? 500),
            followUpFee: Number(data.chamber?.default_follow_up_fee ?? 300),
            medicineCharge: Number(data.chamber?.default_medicine_charge ?? 200),
          },
        });
      }
    } catch {
      // Ignore transient load error
    }
  };

  const handlePickPatient = async (patientId: string) => {
    setCreatingVisit(true);
    setPickerError(null);
    try {
      const res = await apiFetch('/api/visits', {
        method: 'POST',
        body: JSON.stringify({ patientId, visitType: 'follow_up' }),
      });
      const data = await parseJsonResponse<{ error?: string; visit?: { id: string } }>(res);
      if (!res.ok || !data.visit) {
        setPickerError(data.error || 'Could not start consultation.');
        return;
      }
      setPickerOpen(false);
      onOpenConsultation(data.visit.id);
    } catch (err) {
      setPickerError(err instanceof Error ? err.message : 'Network error. Could not start consultation.');
    } finally {
      setCreatingVisit(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.clinical.prescriptionsTitle}
        </h1>
        {isDoctor && (
          <Button type="button" onClick={() => setPickerOpen(true)} className="self-start sm:self-auto">
            {t.clinical.newPrescriptionBtn}
          </Button>
        )}
      </div>

      <div className="relative max-w-md">
        <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.clinical.searchPrescriptions}
          className="pl-10"
        />
      </div>

      <Card className="overflow-hidden">
        <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800">
          {loading ? (
            <div className="p-6 space-y-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : list.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">{t.clinical.emptyPrescriptions}</p>
              {isDoctor && (
                <Button type="button" variant="outline" onClick={() => setPickerOpen(true)}>
                  {t.clinical.newPrescriptionBtn}
                </Button>
              )}
            </div>
          ) : (
            list.map((rx) => (
              <div
                key={rx.id}
                className="px-6 py-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                      {rx.prescription_no}
                    </span>
                    <span className="font-mono-tabular text-slate-500 dark:text-slate-400 mr-2">
                      {rx.registration_no}
                    </span>
                    {rx.patient_name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {rx.diagnosis || 'General Consultation'} ·{' '}
                    {rx.items.map((it) => `${it.remedy_name} ${it.potency}`).join(', ')}
                  </p>
                  <p className="text-xs text-slate-400 dark:text-slate-500 font-mono-tabular flex flex-wrap items-center gap-x-2">
                    <span>{rx.visit_date}</span>
                    {rx.next_follow_up_date && (
                      <span>· {t.patients.followUpDate}: {rx.next_follow_up_date}</span>
                    )}
                    {rx.payment_id ? (
                      <span
                        className={
                          (rx.due_amount ?? 0) > 0
                            ? 'text-amber-600 dark:text-amber-400 font-medium'
                            : 'text-teal-700 dark:text-teal-400 font-medium'
                        }
                      >
                        · {rx.receipt_no} · {t.patients.paid} {t.common.bdt} {(rx.paid_amount ?? 0).toLocaleString()}
                        {(rx.due_amount ?? 0) > 0
                          ? ` (${t.patients.due} ${t.common.bdt} ${(rx.due_amount ?? 0).toLocaleString()})`
                          : ''}
                      </span>
                    ) : (
                      <span className="text-slate-400">· {t.clinical.unpaidLabel}</span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenConsultation(rx.visit_id)}
                  >
                    <FileEdit className="h-3.5 w-3.5" />
                    <span>{t.dashboard.consultBtn}</span>
                  </Button>
                  {rx.payment_id ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleOpenReceipt(rx.payment_id!)}
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      <span>{t.clinical.printReceiptBtn}</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleOpenAddPayment(rx)}
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      <span>{t.clinical.payNowBtn}</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleOpenPrint(rx.id)}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>{t.clinical.printPdfBtn}</span>
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* Pick Patient Modal for New Prescription */}
      {pickerOpen && isDoctor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
            onClick={() => setPickerOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            className="relative z-10 w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg"
          >
            <div className="flex items-start justify-between gap-4 p-6 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.clinical.pickPatientForRxTitle}
                </h2>
                <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
                  {t.clinical.pickPatientForRxDesc}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <Input
                type="search"
                value={patientQuery}
                onChange={(e) => setPatientQuery(e.target.value)}
                placeholder={t.patients.searchPlaceholder}
              />
              {pickerError && (
                <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {pickerError}
                </div>
              )}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {patientResults.length === 0 ? (
                  <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {t.patients.emptyPatients}
                  </p>
                ) : (
                  patientResults.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={creatingVisit}
                      onClick={() => handlePickPatient(p.id)}
                      className="w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer flex items-center justify-between gap-3 disabled:opacity-50"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                            {p.registration_no}
                          </span>
                          {p.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          <span className="font-mono-tabular">{p.mobile}</span> · {p.chief_complaint || '—'}
                        </p>
                      </div>
                      <span className="text-xs font-medium text-teal-700 dark:text-teal-400 shrink-0">
                        {t.dashboard.consultBtn}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {printBundle && (
        <PrescriptionPrintModal
          open={Boolean(printBundle)}
          onClose={() => setPrintBundle(null)}
          chamber={printBundle.chamber}
          patient={printBundle.patient}
          prescription={printBundle.prescription}
          visitDate={printBundle.visitDate}
        />
      )}

      {receiptBundle && (
        <ReceiptPrintModal
          open={Boolean(receiptBundle)}
          onClose={() => setReceiptBundle(null)}
          chamber={receiptBundle.chamber}
          payment={receiptBundle.payment}
        />
      )}

      {paymentTarget && (
        <NewPaymentDialog
          open={Boolean(paymentTarget)}
          onClose={() => setPaymentTarget(null)}
          defaults={paymentTarget.defaults}
          initialPatient={paymentTarget.patient}
          initialVisitId={paymentTarget.visitId}
          onCreated={() => {
            setPaymentTarget(null);
            loadPrescriptions(query);
          }}
        />
      )}
    </div>
  );
}

