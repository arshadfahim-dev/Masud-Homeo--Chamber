import React from 'react';
import { createPortal } from 'react-dom';
import { Leaf, Printer, X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { useI18n } from '@/src/context/I18nContext';
import type { ChamberSettings, PaymentListItem } from '@/src/types/clinic';

interface ReceiptPrintModalProps {
  open: boolean;
  onClose: () => void;
  chamber: ChamberSettings;
  payment: PaymentListItem;
}

export function ReceiptPrintModal({
  open,
  onClose,
  chamber,
  payment,
}: ReceiptPrintModalProps) {
  const { t } = useI18n();

  if (!open) return null;

  const methodLabel =
    payment.payment_method === 'bkash'
      ? t.payments.bkash
      : payment.payment_method === 'nagad'
      ? t.payments.nagad
      : t.payments.cash;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-2 sm:p-6 bg-slate-950/50 backdrop-blur-[1px] overflow-y-auto print:static print:p-0 print:bg-white">
      <div className="relative w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl my-auto print:border-none print:shadow-none print:max-w-none print:rounded-none">
        <div className="no-print flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.payments.receiptPreviewTitle}
          </h2>
          <div className="flex items-center gap-2">
            <Button type="button" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              <span>{t.payments.printNowBtn}</span>
            </Button>
            <Button type="button" variant="outline" size="icon" onClick={onClose} aria-label="Close">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div id="print-sheet" className="bg-white text-slate-900 p-6 sm:p-8 space-y-6 text-sm">
          {/* Chamber Letterhead */}
          <div className="flex items-start justify-between gap-4 pb-4 border-b-2 border-teal-700">
            <div className="flex items-start gap-3">
              {chamber.logo_url ? (
                <img
                  src={chamber.logo_url}
                  alt={chamber.chamber_name}
                  referrerPolicy="no-referrer"
                  className="h-12 w-12 object-contain rounded-lg border border-slate-200"
                />
              ) : (
                <div className="h-10 w-10 rounded-lg bg-teal-50 text-teal-700 border border-teal-200 flex items-center justify-center shrink-0">
                  <Leaf className="h-5 w-5" />
                </div>
              )}
              <div>
                <h1 className="text-lg font-bold text-slate-900">{chamber.chamber_name}</h1>
                <p className="text-xs text-slate-600">{chamber.chamber_address}</p>
                <p className="text-xs text-slate-600 font-mono-tabular">{chamber.chamber_phone}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs font-semibold uppercase tracking-wide text-teal-800">Money Receipt</p>
              <p className="text-base font-bold font-mono-tabular text-slate-900 mt-0.5">
                {payment.receipt_no}
              </p>
              <p className="text-xs text-slate-500 font-mono-tabular">{payment.created_at.slice(0, 10)}</p>
            </div>
          </div>

          {/* Patient Metadata */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 px-4 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <div>
              <span className="text-slate-500 block">Reg No</span>
              <span className="font-mono-tabular font-semibold text-slate-900">{payment.registration_no}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Patient Name</span>
              <span className="font-semibold text-slate-900">{payment.patient_name}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Mobile</span>
              <span className="font-mono-tabular text-slate-900">{payment.patient_mobile}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Method</span>
              <span className="font-semibold text-slate-900">{methodLabel}</span>
            </div>
          </div>

          {/* Itemized Fee Table */}
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-300 text-xs text-slate-500">
                <th className="py-2">Particulars</th>
                <th className="py-2 text-right">Amount (BDT)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              <tr>
                <td className="py-2.5 text-slate-800">Consultation / Visit Fee</td>
                <td className="py-2.5 text-right font-mono-tabular">৳ {payment.visit_fee.toLocaleString()}</td>
              </tr>
              <tr>
                <td className="py-2.5 text-slate-800">Homeopathic Medicine Charge</td>
                <td className="py-2.5 text-right font-mono-tabular">৳ {payment.medicine_charge.toLocaleString()}</td>
              </tr>
              {payment.discount > 0 && (
                <tr>
                  <td className="py-2.5 text-slate-600">Discount</td>
                  <td className="py-2.5 text-right font-mono-tabular text-slate-600">
                    - ৳ {payment.discount.toLocaleString()}
                  </td>
                </tr>
              )}
              <tr className="font-semibold">
                <td className="py-2.5 text-slate-900">Net Total</td>
                <td className="py-2.5 text-right font-mono-tabular">৳ {payment.total_amount.toLocaleString()}</td>
              </tr>
              <tr className="font-semibold text-teal-800">
                <td className="py-2.5">Paid Amount ({methodLabel})</td>
                <td className="py-2.5 text-right font-mono-tabular">৳ {payment.paid_amount.toLocaleString()}</td>
              </tr>
              <tr>
                <td className="py-2.5 font-medium text-slate-700">Due Balance</td>
                <td className="py-2.5 text-right font-mono-tabular font-semibold">
                  ৳ {payment.due_amount.toLocaleString()}
                </td>
              </tr>
            </tbody>
          </table>

          {payment.notes && (
            <p className="text-xs text-slate-600">
              <span className="font-medium">Note:</span> {payment.notes}
            </p>
          )}

          {/* Footer Signature */}
          <div className="pt-10 flex items-end justify-between text-xs text-slate-500">
            <span>{chamber.doctor_name}</span>
            <div className="text-center">
              <div className="w-40 border-t border-slate-400 pt-1.5 font-medium text-slate-800">
                {t.payments.receivedBy}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
