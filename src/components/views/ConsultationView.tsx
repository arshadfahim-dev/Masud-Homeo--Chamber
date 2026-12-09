import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Plus, Printer, Receipt, Trash2 } from 'lucide-react';
import { ReceiptPrintModal } from '@/src/components/payments/ReceiptPrintModal';
import { PrescriptionPrintModal } from '@/src/components/prescriptions/PrescriptionPrintModal';
import { RemedyAutocompleteInput } from '@/src/components/prescriptions/RemedyAutocompleteInput';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { ClinicalVisitBundle, PaymentListItem, PaymentMethod, PrescriptionRecord } from '@/src/types/clinic';

const POTENCY_OPTIONS = ['Q', '3X', '6X', '6C', '12C', '30C', '200C', '1M', '10M', '50M', 'CM'];

function makeItemId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `rx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

interface RxDraftItem {
  uid: string;
  remedy_name: string;
  potency: string;
  dose: string;
  instructions: string;
  duration: string;
}

interface ConsultationViewProps {
  visitId: string;
  onBack: () => void;
  onOpenPatient?: (patientId: string) => void;
}

export function ConsultationView({ visitId, onBack, onOpenPatient }: ConsultationViewProps) {
  const { user, apiFetch } = useAuth();
  const { t } = useI18n();
  const isDoctor = user?.role === 'doctor';
  const [bundle, setBundle] = useState<ClinicalVisitBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);

  // Case History State
  const [chiefComplaints, setChiefComplaints] = useState('');
  const [presentIllness, setPresentIllness] = useState('');
  const [mentalSymptoms, setMentalSymptoms] = useState('');
  const [appetite, setAppetite] = useState('');
  const [thirst, setThirst] = useState('');
  const [sweat, setSweat] = useState('');
  const [sleep, setSleep] = useState('');
  const [thermalReaction, setThermalReaction] = useState('');
  const [bowelBladder, setBowelBladder] = useState('');
  const [pastHistory, setPastHistory] = useState('');
  const [familyHistory, setFamilyHistory] = useState('');
  const [diagnosis, setDiagnosis] = useState('');

  // Prescription State
  const [items, setItems] = useState<RxDraftItem[]>([
    { uid: makeItemId(), remedy_name: '', potency: '30C', dose: '4 globules', instructions: 'Twice daily before meals', duration: '14 days' },
  ]);
  const [advice, setAdvice] = useState('');
  const [nextFollowUpDate, setNextFollowUpDate] = useState('');
  const [markDone, setMarkDone] = useState(true);

  // Visit Payment State (integrated with prescription)
  const [includePayment, setIncludePayment] = useState(true);
  const [visitFee, setVisitFee] = useState<number>(500);
  const [medicineCharge, setMedicineCharge] = useState<number>(200);
  const [discount, setDiscount] = useState<number>(0);
  const [paidAmount, setPaidAmount] = useState<number>(700);
  const [paidManuallyEdited, setPaidManuallyEdited] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [paymentNotes, setPaymentNotes] = useState('');

  const loadBundle = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await apiFetch(`/api/visits/${visitId}/clinical`);
      const data = await parseJsonResponse<ClinicalVisitBundle & { error?: string }>(res);
      if (!res.ok) {
        setError(data.error || 'Could not load consultation.');
        return;
      }
      setBundle(data);

      const ch = data.caseHistory;
      setChiefComplaints(ch?.chief_complaints || data.patient.chief_complaint || '');
      setPresentIllness(ch?.present_illness || '');
      setMentalSymptoms(ch?.mental_symptoms || '');
      setAppetite(ch?.appetite || '');
      setThirst(ch?.thirst || '');
      setSweat(ch?.sweat || '');
      setSleep(ch?.sleep || '');
      setThermalReaction(ch?.thermal_reaction || '');
      setBowelBladder(ch?.bowel_bladder || '');
      setPastHistory(ch?.past_history || '');
      setFamilyHistory(ch?.family_history || '');
      setDiagnosis(ch?.diagnosis || data.prescription?.diagnosis || '');

      if (data.prescription) {
        setAdvice(data.prescription.advice || '');
        setNextFollowUpDate(data.prescription.next_follow_up_date || '');
        if (data.prescription.items.length > 0) {
          setItems(
            data.prescription.items.map((it) => ({
              uid: it.id || makeItemId(),
              remedy_name: it.remedy_name,
              potency: it.potency,
              dose: it.dose,
              instructions: it.instructions,
              duration: it.duration,
            }))
          );
        } else {
          setItems([
            { uid: makeItemId(), remedy_name: '', potency: '30C', dose: '4 globules', instructions: 'Twice daily before meals', duration: '14 days' },
          ]);
        }
      } else {
        setAdvice('');
        setNextFollowUpDate('');
        setItems([
          { uid: makeItemId(), remedy_name: '', potency: '30C', dose: '4 globules', instructions: 'Twice daily before meals', duration: '14 days' },
        ]);
      }

      if (data.payment) {
        setIncludePayment(true);
        setVisitFee(Number(data.payment.visit_fee));
        setMedicineCharge(Number(data.payment.medicine_charge));
        setDiscount(Number(data.payment.discount));
        setPaidAmount(Number(data.payment.paid_amount));
        setPaidManuallyEdited(true);
        setPaymentMethod(data.payment.payment_method);
        setPaymentNotes(data.payment.notes || '');
      } else {
        const defaultFee =
          data.visit.visit_type === 'follow_up'
            ? Number(data.chamber?.default_follow_up_fee ?? 300)
            : Number(data.chamber?.default_visit_fee ?? 500);
        const defaultMed = Number(data.chamber?.default_medicine_charge ?? 200);
        setIncludePayment(true);
        setVisitFee(defaultFee);
        setMedicineCharge(defaultMed);
        setDiscount(0);
        setPaidAmount(defaultFee + defaultMed);
        setPaidManuallyEdited(false);
        setPaymentMethod('cash');
        setPaymentNotes('');
      }
    } catch {
      setError('Network error. Could not load consultation.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, visitId]);

  useEffect(() => {
    loadBundle();
  }, [loadBundle]);

  const safeNum = (v: number) => (Number.isFinite(v) ? Math.max(0, v) : 0);
  const totalPayable = Math.max(0, safeNum(visitFee) + safeNum(medicineCharge) - safeNum(discount));
  const dueRemaining = Math.max(0, totalPayable - Math.min(safeNum(paidAmount), totalPayable));

  useEffect(() => {
    if (!paidManuallyEdited) {
      setPaidAmount(totalPayable);
    }
  }, [paidManuallyEdited, totalPayable]);

  const updateItem = (idx: number, patch: Partial<RxDraftItem>) => {
    setItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  };

  const addItem = () => {
    setItems((prev) => [
      ...prev,
      { uid: makeItemId(), remedy_name: '', potency: '30C', dose: '4 globules', instructions: 'Once daily', duration: '14 days' },
    ]);
  };

  const removeItem = (idx: number) => {
    setItems((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx)));
  };

  const saveVisitPayment = async (): Promise<PaymentListItem | null> => {
    const payRes = await apiFetch(`/api/visits/${visitId}/payment`, {
      method: 'PUT',
      body: JSON.stringify({
        visit_fee: safeNum(visitFee),
        medicine_charge: safeNum(medicineCharge),
        discount: safeNum(discount),
        paid_amount: safeNum(paidAmount),
        payment_method: paymentMethod,
        notes: paymentNotes,
      }),
    });
    const payData = await parseJsonResponse<{ error?: string; payment: PaymentListItem }>(payRes);
    if (!payRes.ok) {
      throw new Error(payData.error || 'Could not save visit payment.');
    }
    return payData.payment;
  };

  const handleSavePaymentOnly = async () => {
    setError(null);
    setSavedMsg(null);
    setSavingPayment(true);
    try {
      const savedPay = await saveVisitPayment();
      if (savedPay) {
        setBundle((prev) => (prev ? { ...prev, payment: savedPay } : prev));
        setSavedMsg(t.clinical.paymentSavedNotice);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save visit payment.');
    } finally {
      setSavingPayment(false);
    }
  };

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isDoctor) {
      await handleSavePaymentOnly();
      return;
    }

    setError(null);
    setSavedMsg(null);

    const validItems = items.filter((it) => it.remedy_name.trim().length > 0);
    if (validItems.length === 0) {
      setError('Please enter at least one homeopathic remedy in the prescription.');
      return;
    }

    setSaving(true);
    try {
      const chRes = await apiFetch(`/api/visits/${visitId}/case-history`, {
        method: 'PUT',
        body: JSON.stringify({
          chief_complaints: chiefComplaints,
          present_illness: presentIllness,
          mental_symptoms: mentalSymptoms,
          appetite,
          thirst,
          sweat,
          sleep,
          thermal_reaction: thermalReaction,
          bowel_bladder: bowelBladder,
          past_history: pastHistory,
          family_history: familyHistory,
          diagnosis,
        }),
      });
      const chData = await parseJsonResponse<{ error?: string; caseHistory?: ClinicalVisitBundle['caseHistory'] }>(chRes);
      if (!chRes.ok) {
        setError(chData.error || 'Could not save case history.');
        return;
      }

      const rxRes = await apiFetch(`/api/visits/${visitId}/prescription`, {
        method: 'POST',
        body: JSON.stringify({
          diagnosis,
          advice,
          next_follow_up_date: nextFollowUpDate || null,
          markDone,
          items: validItems.map(({ remedy_name, potency, dose, instructions, duration }) => ({
            remedy_name,
            potency,
            dose,
            instructions,
            duration,
          })),
        }),
      });
      const rxData = await parseJsonResponse<{ error?: string; prescription: PrescriptionRecord }>(rxRes);
      if (!rxRes.ok) {
        setError(rxData.error || 'Could not save prescription.');
        return;
      }

      let savedPay: PaymentListItem | null | undefined = undefined;
      if (includePayment) {
        savedPay = await saveVisitPayment();
      }

      setBundle((prev) =>
        prev
          ? {
              ...prev,
              caseHistory: chData.caseHistory ?? prev.caseHistory,
              prescription: rxData.prescription,
              payment: savedPay !== undefined ? savedPay : prev.payment,
              visit: markDone ? { ...prev.visit, queue_status: 'done' } : prev.visit,
            }
          : prev
      );
      setSavedMsg(includePayment ? `${t.clinical.savedNotice} (${t.clinical.paymentSavedNotice})` : t.clinical.savedNotice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error. Could not save consultation.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-72 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="max-w-5xl mx-auto space-y-4">
        <Button type="button" variant="outline" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" />
          <span>{t.clinical.backLabel}</span>
        </Button>
        <Card className="p-6">
          <p className="text-sm text-red-600 dark:text-red-400">{error || 'Consultation not found.'}</p>
        </Card>
      </div>
    );
  }

  const { patient, visit, prescription, payment, chamber } = bundle;

  return (
    <form onSubmit={handleSaveAll} className="max-w-5xl mx-auto space-y-6">
      {/* Top Patient & Action Strip */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <Button type="button" variant="ghost" size="sm" onClick={onBack} className="mt-0.5 shrink-0">
            <ArrowLeft className="h-4 w-4" />
            <span>{t.clinical.backLabel}</span>
          </Button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-mono-tabular text-sm font-semibold text-teal-700 dark:text-teal-400">
                {patient.registration_no}
              </span>
              {onOpenPatient ? (
                <button
                  type="button"
                  onClick={() => onOpenPatient(patient.id)}
                  className="text-lg font-semibold text-slate-900 dark:text-slate-100 hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer text-left"
                >
                  {patient.name}
                </button>
              ) : (
                <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{patient.name}</h1>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
              {patient.age} yrs · {t.patients[patient.gender]} · {patient.mobile} · Visit {visit.visit_date}
              {prescription ? ` · ${prescription.prescription_no}` : ''}
              {payment ? ` · ${payment.receipt_no}` : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {prescription && (
            <Button type="button" variant="outline" onClick={() => setPrintOpen(true)}>
              <Printer className="h-4 w-4" />
              <span>{t.clinical.printPdfBtn}</span>
            </Button>
          )}
          {payment && (
            <Button type="button" variant="outline" onClick={() => setReceiptOpen(true)}>
              <Receipt className="h-4 w-4" />
              <span>{t.clinical.printReceiptBtn}</span>
            </Button>
          )}
          {isDoctor && (
            <Button type="submit" disabled={saving}>
              {saving ? t.clinical.savingAll : t.clinical.saveAllBtn}
            </Button>
          )}
        </div>
      </div>

      {!isDoctor && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-sm text-amber-800 dark:text-amber-200">
          {t.clinical.doctorOnlyClinicalNotice}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {savedMsg && (
        <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/50 px-4 py-2.5 text-sm text-teal-800 dark:text-teal-200 flex flex-wrap items-center justify-between gap-3">
          <span>{savedMsg}</span>
          <div className="flex items-center gap-2">
            {prescription && (
              <Button type="button" variant="outline" size="sm" onClick={() => setPrintOpen(true)}>
                <Printer className="h-3.5 w-3.5" />
                <span>{t.clinical.printPdfBtn}</span>
              </Button>
            )}
            {payment && (
              <Button type="button" variant="outline" size="sm" onClick={() => setReceiptOpen(true)}>
                <Receipt className="h-3.5 w-3.5" />
                <span>{t.clinical.printReceiptBtn}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Section A: Homeopathic Case History */}
      <Card className={!isDoctor ? 'opacity-80' : ''}>
        <CardHeader>
          <CardTitle className="text-base">{t.clinical.caseSectionTitle}</CardTitle>
          <CardDescription>{t.clinical.caseSectionDesc}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <fieldset disabled={!isDoctor} className="space-y-5 disabled:opacity-90">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="ch-complaints">{t.clinical.chiefComplaints}</Label>
                <textarea
                  id="ch-complaints"
                  rows={3}
                  value={chiefComplaints}
                  onChange={(e) => setChiefComplaints(e.target.value)}
                  className="flex w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ch-mental">{t.clinical.mentalSymptoms}</Label>
                <textarea
                  id="ch-mental"
                  rows={3}
                  value={mentalSymptoms}
                  onChange={(e) => setMentalSymptoms(e.target.value)}
                  placeholder="Irritability, anxiety, grief, fears, desire for company..."
                  className="flex w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ch-present">{t.clinical.presentIllness}</Label>
              <Input
                id="ch-present"
                value={presentIllness}
                onChange={(e) => setPresentIllness(e.target.value)}
                placeholder="Onset, modalities (better/worse), concomitants..."
              />
            </div>

            {/* Physical Generals Grid */}
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t.clinical.physicalGeneralsTitle}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="pg-appetite" className="text-xs">{t.clinical.appetite}</Label>
                  <Input id="pg-appetite" value={appetite} onChange={(e) => setAppetite(e.target.value)} placeholder="Cravings / aversions" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pg-thirst" className="text-xs">{t.clinical.thirst}</Label>
                  <Input id="pg-thirst" value={thirst} onChange={(e) => setThirst(e.target.value)} placeholder="Small sips / thirsty / thirstless" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pg-sweat" className="text-xs">{t.clinical.sweat}</Label>
                  <Input id="pg-sweat" value={sweat} onChange={(e) => setSweat(e.target.value)} placeholder="Profuse / scanty / location" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pg-sleep" className="text-xs">{t.clinical.sleep}</Label>
                  <Input id="pg-sleep" value={sleep} onChange={(e) => setSleep(e.target.value)} placeholder="Sound / disturbed / position" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pg-thermal" className="text-xs">{t.clinical.thermalReaction}</Label>
                  <Input id="pg-thermal" value={thermalReaction} onChange={(e) => setThermalReaction(e.target.value)} placeholder="Chilly / Hot / Ambithermal" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pg-bowel" className="text-xs">{t.clinical.bowelBladder}</Label>
                  <Input id="pg-bowel" value={bowelBladder} onChange={(e) => setBowelBladder(e.target.value)} placeholder="Regular / constipated" />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="space-y-1.5">
                <Label htmlFor="ch-past">{t.clinical.pastHistory}</Label>
                <Input id="ch-past" value={pastHistory} onChange={(e) => setPastHistory(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ch-family">{t.clinical.familyHistory}</Label>
                <Input id="ch-family" value={familyHistory} onChange={(e) => setFamilyHistory(e.target.value)} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ch-diagnosis">{t.clinical.diagnosis}</Label>
              <Input
                id="ch-diagnosis"
                value={diagnosis}
                onChange={(e) => setDiagnosis(e.target.value)}
                placeholder="e.g. Chronic Migraine with Dyspepsia"
              />
            </div>
          </fieldset>
        </CardContent>
      </Card>

      {/* Section B: Homeopathic Prescription */}
      <Card className={!isDoctor ? 'opacity-80' : ''}>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base">{t.clinical.rxSectionTitle}</CardTitle>
            <CardDescription>{t.clinical.rxSectionDesc}</CardDescription>
          </div>
          {isDoctor && (
            <Button type="button" variant="outline" size="sm" onClick={addItem}>
              <Plus className="h-4 w-4" />
              <span>{t.clinical.addMedicineBtn}</span>
            </Button>
          )}
        </CardHeader>

        <CardContent className="space-y-4">
          <fieldset disabled={!isDoctor} className="space-y-4 disabled:opacity-90">
            <div className="space-y-3">
              {items.map((item, idx) => (
                <div
                  key={item.uid}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end pb-3 border-b border-slate-200 dark:border-slate-800 last:border-b-0"
                >
                  <div className="md:col-span-4 space-y-1">
                    <Label className="text-xs">
                      {idx + 1}. {t.clinical.remedyName}
                    </Label>
                    <RemedyAutocompleteInput
                      value={item.remedy_name}
                      onChange={(val) => updateItem(idx, { remedy_name: val })}
                      placeholder={t.clinical.remedyPlaceholder}
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs">{t.clinical.potency}</Label>
                    <select
                      value={item.potency}
                      onChange={(e) => updateItem(idx, { potency: e.target.value })}
                      className="flex h-10 w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono-tabular text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                    >
                      {!POTENCY_OPTIONS.includes(item.potency) && item.potency && (
                        <option value={item.potency}>{item.potency}</option>
                      )}
                      {POTENCY_OPTIONS.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs">{t.clinical.dose}</Label>
                    <Input
                      value={item.dose}
                      onChange={(e) => updateItem(idx, { dose: e.target.value })}
                      placeholder={t.clinical.dosePlaceholder}
                    />
                  </div>

                  <div className="md:col-span-2 space-y-1">
                    <Label className="text-xs">{t.clinical.instructions}</Label>
                    <Input
                      value={item.instructions}
                      onChange={(e) => updateItem(idx, { instructions: e.target.value })}
                      placeholder={t.clinical.instructionsPlaceholder}
                    />
                  </div>

                  <div className="md:col-span-2 flex items-end gap-1.5">
                    <div className="flex-1 space-y-1">
                      <Label className="text-xs">{t.clinical.duration}</Label>
                      <Input
                        value={item.duration}
                        onChange={(e) => updateItem(idx, { duration: e.target.value })}
                        placeholder={t.clinical.durationPlaceholder}
                      />
                    </div>
                    {isDoctor && items.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => removeItem(idx)}
                        aria-label={t.clinical.removeMedicine}
                        className="text-slate-400 hover:text-red-600 shrink-0"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div className="md:col-span-2 space-y-1.5">
                <Label htmlFor="rx-advice">{t.clinical.adviceLabel}</Label>
                <Input
                  id="rx-advice"
                  value={advice}
                  onChange={(e) => setAdvice(e.target.value)}
                  placeholder={t.clinical.advicePlaceholder}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rx-followup">{t.clinical.nextFollowUpLabel}</Label>
                <Input
                  id="rx-followup"
                  type="date"
                  value={nextFollowUpDate}
                  onChange={(e) => setNextFollowUpDate(e.target.value)}
                  className="font-mono-tabular"
                />
              </div>
            </div>

            {isDoctor && (
              <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={markDone}
                  onChange={(e) => setMarkDone(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                />
                <span>{t.clinical.markDoneLabel}</span>
              </label>
            )}
          </fieldset>
        </CardContent>
      </Card>

      {/* Section C: Visit Payment & Money Receipt (integrated with Prescription) */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <span>{t.clinical.paymentSectionTitle}</span>
              {payment && (
                <span className="font-mono-tabular text-xs font-medium text-teal-700 dark:text-teal-400">
                  ({payment.receipt_no})
                </span>
              )}
            </CardTitle>
            <CardDescription>{t.clinical.paymentSectionDesc}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {payment && (
              <Button type="button" variant="outline" size="sm" onClick={() => setReceiptOpen(true)}>
                <Receipt className="h-3.5 w-3.5" />
                <span>{t.clinical.printReceiptBtn}</span>
              </Button>
            )}
            <Button
              type="button"
              variant={isDoctor ? 'outline' : 'default'}
              size="sm"
              disabled={savingPayment}
              onClick={handleSavePaymentOnly}
            >
              {savingPayment ? t.clinical.savingPayment : t.clinical.savePaymentOnlyBtn}
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {isDoctor && (
            <label className="flex items-center gap-2.5 text-sm text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includePayment}
                onChange={(e) => setIncludePayment(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
              />
              <span>{t.clinical.recordPaymentToggle}</span>
            </label>
          )}

          {(includePayment || !isDoctor) && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="rx-pay-visit" className="text-xs">{t.payments.visitFeeLabel}</Label>
                  <Input
                    id="rx-pay-visit"
                    type="number"
                    min={0}
                    className="font-mono-tabular"
                    value={Number.isFinite(visitFee) ? visitFee : ''}
                    onChange={(e) => setVisitFee(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rx-pay-med" className="text-xs">{t.payments.medicineChargeLabel}</Label>
                  <Input
                    id="rx-pay-med"
                    type="number"
                    min={0}
                    className="font-mono-tabular"
                    value={Number.isFinite(medicineCharge) ? medicineCharge : ''}
                    onChange={(e) => setMedicineCharge(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rx-pay-disc" className="text-xs">{t.payments.discountLabel}</Label>
                  <Input
                    id="rx-pay-disc"
                    type="number"
                    min={0}
                    className="font-mono-tabular"
                    value={Number.isFinite(discount) ? discount : ''}
                    onChange={(e) => setDiscount(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rx-pay-paid" className="text-xs">{t.payments.paidAmountLabel}</Label>
                  <Input
                    id="rx-pay-paid"
                    type="number"
                    min={0}
                    max={totalPayable}
                    className="font-mono-tabular"
                    value={Number.isFinite(paidAmount) ? paidAmount : ''}
                    onChange={(e) => {
                      setPaidManuallyEdited(true);
                      setPaidAmount(e.target.value === '' ? Number.NaN : Number(e.target.value));
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t.payments.methodLabel}</Label>
                  <div className="grid grid-cols-3 gap-2">
                    {(['cash', 'bkash', 'nagad'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setPaymentMethod(m)}
                        className={`h-10 rounded-lg border text-sm font-medium transition-colors cursor-pointer ${
                          paymentMethod === m
                            ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {m === 'cash' ? t.payments.cash : m === 'bkash' ? t.payments.bkash : t.payments.nagad}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="rx-pay-notes" className="text-xs">{t.patients.notesLabel}</Label>
                  <Input
                    id="rx-pay-notes"
                    value={paymentNotes}
                    onChange={(e) => setPaymentNotes(e.target.value)}
                    placeholder="Optional billing note..."
                  />
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-4 text-sm">
                <div>
                  <span className="text-slate-500 dark:text-slate-400 mr-2">{t.payments.totalPayableLabel}:</span>
                  <span className="font-mono-tabular font-semibold text-slate-900 dark:text-slate-100">
                    {t.common.bdt} {totalPayable.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 mr-2">{t.patients.paid}:</span>
                  <span className="font-mono-tabular font-semibold text-teal-700 dark:text-teal-400">
                    {t.common.bdt} {Math.min(safeNum(paidAmount), totalPayable).toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 dark:text-slate-400 mr-2">{t.payments.dueRemainingLabel}:</span>
                  <span
                    className={`font-mono-tabular font-semibold ${
                      dueRemaining > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-teal-700 dark:text-teal-400'
                    }`}
                  >
                    {t.common.bdt} {dueRemaining.toLocaleString()}
                  </span>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {prescription && (
        <PrescriptionPrintModal
          open={printOpen}
          onClose={() => setPrintOpen(false)}
          chamber={chamber}
          patient={patient}
          prescription={prescription}
          visitDate={visit.visit_date}
        />
      )}

      {payment && (
        <ReceiptPrintModal
          open={receiptOpen}
          onClose={() => setReceiptOpen(false)}
          chamber={chamber}
          payment={payment}
        />
      )}
    </form>
  );
}

