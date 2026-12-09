import React, { useEffect, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { PatientRecord, PaymentListItem, PaymentMethod } from '@/src/types/clinic';

interface NewPaymentDialogProps {
  open: boolean;
  onClose: () => void;
  defaults: {
    visitFee: number;
    followUpFee: number;
    medicineCharge: number;
  };
  initialPatient?: PatientRecord | null;
  initialVisitId?: string | null;
  onCreated: (payment: PaymentListItem) => void;
}

export function NewPaymentDialog({
  open,
  onClose,
  defaults,
  initialPatient,
  initialVisitId,
  onCreated,
}: NewPaymentDialogProps) {
  const { apiFetch } = useAuth();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PatientRecord[]>([]);
  const [selected, setSelected] = useState<PatientRecord | null>(initialPatient ?? null);

  const [visitFee, setVisitFee] = useState<number>(defaults.visitFee);
  const [medicineCharge, setMedicineCharge] = useState<number>(defaults.medicineCharge);
  const [discount, setDiscount] = useState<number>(0);
  const [paidAmount, setPaidAmount] = useState<number>(defaults.visitFee + defaults.medicineCharge);
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelected(initialPatient ?? null);
    setVisitFee(defaults.visitFee);
    setMedicineCharge(defaults.medicineCharge);
    setDiscount(0);
    setPaidAmount(defaults.visitFee + defaults.medicineCharge);
    setPaidManuallyEdited(false);
    setMethod('cash');
    setNotes('');
    setError(null);
  }, [defaults.medicineCharge, defaults.visitFee, initialPatient, open]);

  useEffect(() => {
    if (!open || initialPatient) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/patients?q=${encodeURIComponent(query)}&limit=6`);
        if (res.ok && active) {
          const d = await parseJsonResponse<{ patients?: PatientRecord[] }>(res);
          setResults(d.patients ?? []);
        }
      } catch {
        // Ignore transient search error
      }
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, initialPatient, open, query]);

  const safeNum = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0);
  const totalPayable = Math.max(0, safeNum(visitFee) + safeNum(medicineCharge) - safeNum(discount));

  useEffect(() => {
    if (!paidManuallyEdited) {
      setPaidAmount(totalPayable);
    }
  }, [paidManuallyEdited, totalPayable]);

  if (!open) return null;

  const dueRemaining = Math.max(0, totalPayable - Math.min(safeNum(paidAmount), totalPayable));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) {
      setError('Please select a patient.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/payments', {
        method: 'POST',
        body: JSON.stringify({
          patientId: selected.id,
          visitId: initialVisitId ?? null,
          visit_fee: Number(visitFee || 0),
          medicine_charge: Number(medicineCharge || 0),
          discount: Number(discount || 0),
          paid_amount: Number(paidAmount || 0),
          payment_method: method,
          notes,
        }),
      });
      const data = await parseJsonResponse<{ error?: string; payment?: PaymentListItem }>(res);
      if (!res.ok || !data.payment) {
        setError(data.error || 'Could not record payment.');
        return;
      }
      onCreated(data.payment);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]" onClick={onClose} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        className="relative z-10 w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-4 p-6 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.payments.modalTitle}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{t.payments.modalDesc}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4" noValidate>
          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {!initialPatient && (
            <div className="space-y-2">
              <Label>{t.patients.selectPatientPrompt}</Label>
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t.patients.searchPlaceholder}
                  className="pl-9"
                />
              </div>
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-40 overflow-y-auto">
                {results.map((p) => {
                  const isSel = selected?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setSelected(p)}
                      className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-sm cursor-pointer ${
                        isSel ? 'bg-teal-50 dark:bg-teal-950/50' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <span className="truncate">
                        <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                          {p.registration_no}
                        </span>
                        {p.name}
                      </span>
                      {isSel && <Check className="h-4 w-4 text-teal-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {selected && (
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
              {selected.registration_no} · {selected.name} · <span className="font-mono-tabular">{selected.mobile}</span>
            </p>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">{t.payments.visitFeeLabel}</Label>
              <Input
                type="number"
                min={0}
                value={Number.isFinite(visitFee) ? visitFee : ''}
                onChange={(e) => setVisitFee(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                className="font-mono-tabular"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t.payments.medicineChargeLabel}</Label>
              <Input
                type="number"
                min={0}
                value={Number.isFinite(medicineCharge) ? medicineCharge : ''}
                onChange={(e) => setMedicineCharge(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                className="font-mono-tabular"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t.payments.discountLabel}</Label>
              <Input
                type="number"
                min={0}
                value={Number.isFinite(discount) ? discount : ''}
                onChange={(e) => setDiscount(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                className="font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 items-end pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.payments.totalPayableLabel}</p>
              <p className="text-lg font-semibold font-mono-tabular text-slate-900 dark:text-slate-100 mt-1">
                {t.common.bdt} {totalPayable.toLocaleString()}
              </p>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">{t.payments.paidAmountLabel}</Label>
              <Input
                type="number"
                min={0}
                max={totalPayable}
                value={Number.isFinite(paidAmount) ? paidAmount : ''}
                onChange={(e) => {
                  setPaidManuallyEdited(true);
                  setPaidAmount(e.target.value === '' ? Number.NaN : Number(e.target.value));
                }}
                className="font-mono-tabular"
              />
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.payments.dueRemainingLabel}</p>
              <p
                className={`text-lg font-semibold font-mono-tabular mt-1 ${
                  dueRemaining > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {t.common.bdt} {dueRemaining.toLocaleString()}
              </p>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">{t.payments.methodLabel}</Label>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(['cash', 'bkash', 'nagad'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMethod(m)}
                  className={`py-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    method === m
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {t.payments[m]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <Label className="text-xs">{t.patients.notesLabel}</Label>
            <Input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Consultation + 14 days medicine..."
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t.patients.cancel}
            </Button>
            <Button type="submit" disabled={submitting || !selected}>
              {submitting ? t.patients.saving : t.payments.savePaymentBtn}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
