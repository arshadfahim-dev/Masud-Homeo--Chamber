import React, { useCallback, useEffect, useState } from 'react';
import { Printer, Search, X } from 'lucide-react';
import { NewPaymentDialog } from '@/src/components/payments/NewPaymentDialog';
import { ReceiptPrintModal } from '@/src/components/payments/ReceiptPrintModal';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type {
  DuePatientItem,
  PaymentListItem,
  PaymentMethod,
  PaymentsOverviewData,
} from '@/src/types/clinic';

interface PaymentsViewProps {
  onOpenPatient: (patientId: string) => void;
}

export function PaymentsView({ onOpenPatient }: PaymentsViewProps) {
  const { apiFetch } = useAuth();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [data, setData] = useState<PaymentsOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'history' | 'dues'>('history');

  const [newPaymentOpen, setNewPaymentOpen] = useState(false);
  const [printPayment, setPrintPayment] = useState<PaymentListItem | null>(null);

  // Due collection modal state
  const [collectingTarget, setCollectingTarget] = useState<{
    paymentId: string;
    patientName: string;
    registrationNo: string;
    maxDue: number;
    collectAllForPatient: boolean;
  } | null>(null);
  const [collectAmount, setCollectAmount] = useState(0);
  const [collectMethod, setCollectMethod] = useState<PaymentMethod>('cash');
  const [collectNotes, setCollectNotes] = useState('');
  const [collectError, setCollectError] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);

  const loadPayments = useCallback(
    async (q: string) => {
      setLoading(true);
      try {
        const res = await apiFetch(`/api/payments?q=${encodeURIComponent(q)}`);
        if (res.ok) {
          setData(await parseJsonResponse<PaymentsOverviewData>(res));
        }
      } catch {
        // Ignore transient fetch error
      } finally {
        setLoading(false);
      }
    },
    [apiFetch]
  );

  useEffect(() => {
    const timer = setTimeout(() => loadPayments(query), 160);
    return () => clearTimeout(timer);
  }, [loadPayments, query]);

  const openCollectModal = (target: {
    paymentId: string;
    patientName: string;
    registrationNo: string;
    maxDue: number;
    collectAllForPatient: boolean;
  }) => {
    setCollectingTarget(target);
    setCollectAmount(target.maxDue);
    setCollectMethod('cash');
    setCollectNotes('');
    setCollectError(null);
  };

  const handleCollectDue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectingTarget) return;
    if (!Number.isFinite(collectAmount) || collectAmount <= 0 || collectAmount > collectingTarget.maxDue) {
      setCollectError(`Enter an amount between 1 and ${collectingTarget.maxDue}.`);
      return;
    }
    setCollectError(null);
    setCollecting(true);
    try {
      const res = await apiFetch(`/api/payments/${collectingTarget.paymentId}/collect-due`, {
        method: 'POST',
        body: JSON.stringify({
          amountPaid: Number(collectAmount),
          payment_method: collectMethod,
          notes: collectNotes,
          applyToAllPatientDues: collectingTarget.collectAllForPatient,
        }),
      });
      const result = await parseJsonResponse<{ error?: string; payment?: PaymentListItem }>(res);
      if (!res.ok) {
        setCollectError(result.error || 'Could not record due payment.');
        return;
      }
      setCollectingTarget(null);
      await loadPayments(query);
      if (result.payment) {
        setPrintPayment(result.payment);
      }
    } catch (err) {
      setCollectError(err instanceof Error ? err.message : 'Could not record due payment.');
    } finally {
      setCollecting(false);
    }
  };

  const methodLabel = (m: PaymentMethod) =>
    m === 'bkash' ? t.payments.bkash : m === 'nagad' ? t.payments.nagad : t.payments.cash;

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.payments.title}
        </h1>
        <Button type="button" onClick={() => setNewPaymentOpen(true)} className="self-start sm:self-auto">
          {t.payments.newPaymentBtn}
        </Button>
      </div>

      {/* 3-Metric Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.payments.todayIncome}</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono-tabular text-teal-700 dark:text-teal-400">
            {t.common.bdt} {(data?.summary.todayIncome ?? 0).toLocaleString()}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.payments.totalCollected}</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono-tabular">
            {t.common.bdt} {(data?.summary.totalCollected ?? 0).toLocaleString()}
          </p>
        </Card>
        <Card className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.payments.totalOutstandingDue}</p>
          <p
            className={`mt-1.5 text-2xl font-semibold font-mono-tabular ${
              (data?.summary.totalOutstandingDue ?? 0) > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {t.common.bdt} {(data?.summary.totalOutstandingDue ?? 0).toLocaleString()}
          </p>
        </Card>
      </section>

      {/* Filter & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 self-start">
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'history'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.payments.tabHistory} ({data?.payments.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('dues')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'dues'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.payments.tabDues} ({data?.summary.duesCount ?? 0})
          </button>
        </div>

        {activeTab === 'history' && (
          <div className="relative w-full sm:max-w-xs">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.payments.searchPlaceholder}
              className="pl-9"
            />
          </div>
        )}
      </div>

      {/* Table Content */}
      <Card className="overflow-hidden">
        <CardContent className="p-0 overflow-x-auto">
          {loading ? (
            <div className="p-6 space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : activeTab === 'history' ? (
            (data?.payments ?? []).length === 0 ? (
              <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {t.payments.emptyPayments}
              </p>
            ) : (
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">{t.payments.colReceipt}</th>
                    <th className="py-3 px-4">{t.payments.colPatient}</th>
                    <th className="py-3 px-4 whitespace-nowrap">{t.payments.colMethod}</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">{t.payments.colTotal}</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">{t.payments.colPaid}</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">{t.payments.colDue}</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">{t.payments.colActions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data?.payments.map((pay) => (
                    <tr key={pay.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono-tabular font-medium text-teal-700 dark:text-teal-400 block">
                          {pay.receipt_no}
                        </span>
                        <span className="text-xs font-mono-tabular text-slate-400">
                          {pay.created_at.slice(0, 10)}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onOpenPatient(pay.patient_id)}
                          className="text-left hover:text-teal-700 dark:hover:text-teal-400 cursor-pointer"
                        >
                          <span className="font-medium text-slate-900 dark:text-slate-100 block">
                            {pay.patient_name}
                          </span>
                          <span className="text-xs font-mono-tabular text-slate-500">
                            {pay.registration_no} · {pay.patient_mobile}
                          </span>
                        </button>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {methodLabel(pay.payment_method)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular whitespace-nowrap">
                        {t.common.bdt} {pay.total_amount.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular font-medium whitespace-nowrap">
                        {t.common.bdt} {pay.paid_amount.toLocaleString()}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono-tabular whitespace-nowrap ${
                          pay.due_amount > 0
                            ? 'text-amber-600 dark:text-amber-400 font-medium'
                            : 'text-slate-400'
                        }`}
                      >
                        {t.common.bdt} {pay.due_amount.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {pay.due_amount > 0 && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                openCollectModal({
                                  paymentId: pay.id,
                                  patientName: pay.patient_name,
                                  registrationNo: pay.registration_no,
                                  maxDue: pay.due_amount,
                                  collectAllForPatient: false,
                                })
                              }
                            >
                              {t.payments.collectDue}
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setPrintPayment(pay)}
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>{t.payments.printReceipt}</span>
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (data?.duesList ?? []).length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              {t.payments.emptyDues}
            </p>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {data?.duesList.map((d: DuePatientItem) => (
                <div
                  key={d.patient_id}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onOpenPatient(d.patient_id)}
                    className="text-left cursor-pointer group"
                  >
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400">
                      <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                        {d.registration_no}
                      </span>
                      {d.patient_name}
                    </p>
                    <p className="text-xs text-slate-500 font-mono-tabular mt-0.5">
                      {d.patient_mobile} · {d.last_payment_at.slice(0, 10)}
                    </p>
                  </button>

                  <div className="flex items-center gap-4 shrink-0">
                    <span className="text-base font-semibold font-mono-tabular text-amber-600 dark:text-amber-400">
                      {t.common.bdt} {d.total_due.toLocaleString()}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        openCollectModal({
                          paymentId: d.latest_due_payment_id,
                          patientName: d.patient_name,
                          registrationNo: d.registration_no,
                          maxDue: d.total_due,
                          collectAllForPatient: true,
                        })
                      }
                    >
                      {t.payments.collectDue}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {data && (
        <NewPaymentDialog
          open={newPaymentOpen}
          onClose={() => setNewPaymentOpen(false)}
          defaults={data.defaults}
          onCreated={(payment) => {
            setNewPaymentOpen(false);
            loadPayments(query);
            setPrintPayment(payment);
          }}
        />
      )}

      {collectingTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
            onClick={() => setCollectingTarget(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {t.payments.collectDueTitle}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {collectingTarget.registrationNo} · {collectingTarget.patientName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectingTarget(null)}
                className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCollectDue} className="space-y-4" noValidate>
              {collectError && (
                <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  {collectError}
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs">{t.payments.paidAmountLabel}</Label>
                <Input
                  type="number"
                  min={1}
                  max={collectingTarget.maxDue}
                  value={Number.isFinite(collectAmount) ? collectAmount : ''}
                  onChange={(e) => setCollectAmount(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                  className="font-mono-tabular"
                />
              </div>

              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {(['cash', 'bkash', 'nagad'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCollectMethod(m)}
                    className={`py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                      collectMethod === m
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {t.payments[m]}
                  </button>
                ))}
              </div>

              <div className="space-y-1">
                <Label className="text-xs">{t.patients.notesLabel}</Label>
                <Input value={collectNotes} onChange={(e) => setCollectNotes(e.target.value)} />
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setCollectingTarget(null)}>
                  {t.patients.cancel}
                </Button>
                <Button type="submit" disabled={collecting}>
                  {t.payments.saveDueBtn}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printPayment && data && (
        <ReceiptPrintModal
          open={Boolean(printPayment)}
          onClose={() => setPrintPayment(null)}
          chamber={data.chamber}
          payment={printPayment}
        />
      )}
    </div>
  );
}
