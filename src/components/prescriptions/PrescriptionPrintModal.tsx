import React from 'react';
import { createPortal } from 'react-dom';
import { Leaf, Printer, X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { useI18n } from '@/src/context/I18nContext';
import type { ChamberSettings, PatientRecord, PrescriptionRecord } from '@/src/types/clinic';

interface PrescriptionPrintModalProps {
  open: boolean;
  onClose: () => void;
  chamber: ChamberSettings;
  patient: PatientRecord;
  prescription: PrescriptionRecord;
  visitDate?: string;
}

export function PrescriptionPrintModal({
  open,
  onClose,
  chamber,
  patient,
  prescription,
  visitDate,
}: PrescriptionPrintModalProps) {
  const { t } = useI18n();

  if (!open) return null;

  const displayDate = visitDate || prescription.created_at.slice(0, 10);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center p-2 sm:p-6 bg-slate-950/50 backdrop-blur-[1px] overflow-y-auto print:static print:p-0 print:bg-white">
      <div className="relative w-full max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl my-auto print:border-none print:shadow-none print:max-w-none print:rounded-none">
        {/* Modal Toolbar (hidden when printing) */}
        <div className="no-print flex items-center justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t.clinical.printPreviewTitle}
          </h2>
          <div className="flex items-center gap-2">
            <Button type="button" onClick={() => window.print()}>
              <Printer className="h-4 w-4" />
              <span>{t.clinical.printNowBtn}</span>
            </Button>
            <Button type="button" variant="outline" size="icon" onClick={onClose} aria-label={t.clinical.closePreview}>
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Printable A4 Letterhead Sheet */}
        <div
          id="print-sheet"
          className="bg-white text-slate-900 p-6 sm:p-10 space-y-6 text-sm"
        >
          {/* Chamber Letterhead */}
          <div className="flex items-start justify-between gap-6 pb-5 border-b-2 border-teal-700">
            <div className="flex items-start gap-3.5">
              {chamber.logo_url ? (
                <img
                  src={chamber.logo_url}
                  alt={chamber.chamber_name}
                  referrerPolicy="no-referrer"
                  className="h-14 w-14 object-contain rounded-lg border border-slate-200"
                />
              ) : (
                <div className="h-12 w-12 rounded-lg bg-teal-50 text-teal-700 border border-teal-200 flex items-center justify-center shrink-0">
                  <Leaf className="h-6 w-6" />
                </div>
              )}
              <div>
                <h1 className="text-xl font-bold text-slate-900 tracking-tight">
                  {chamber.chamber_name}
                </h1>
                <p className="text-sm font-medium text-teal-800 font-bengali">
                  {chamber.chamber_name_bn}
                </p>
                <p className="text-xs text-slate-600 mt-1">{chamber.chamber_address}</p>
                <p className="text-xs text-slate-600 font-mono-tabular">{chamber.chamber_phone}</p>
              </div>
            </div>

            <div className="text-right">
              <p className="text-base font-bold text-slate-900">{chamber.doctor_name}</p>
              <p className="text-xs font-medium text-slate-700 font-bengali">{chamber.doctor_name_bn}</p>
              <p className="text-xs text-slate-600 mt-1">{chamber.qualifications}</p>
              <p className="text-[11px] text-slate-500">{chamber.registration_body}</p>
            </div>
          </div>

          {/* Patient Metadata Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-3 px-4 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <div>
              <span className="text-slate-500 block">Reg No / Rx No</span>
              <span className="font-mono-tabular font-semibold text-slate-900">
                {patient.registration_no} · {prescription.prescription_no}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Patient Name</span>
              <span className="font-semibold text-slate-900">{patient.name}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Age / Gender</span>
              <span className="font-mono-tabular text-slate-900 capitalize">
                {patient.age} yrs · {patient.gender}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Date / Mobile</span>
              <span className="font-mono-tabular text-slate-900">
                {displayDate} · {patient.mobile}
              </span>
            </div>
          </div>

          {/* Diagnosis */}
          {prescription.diagnosis && (
            <div>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Diagnosis
              </p>
              <p className="mt-1 text-sm font-medium text-slate-900">{prescription.diagnosis}</p>
            </div>
          )}

          {/* Rx Medicine List */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center gap-2">
              <span className="text-2xl font-serif font-bold text-teal-800 leading-none">℞</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Homeopathic Medicines
              </span>
            </div>

            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-300 text-xs text-slate-500">
                  <th className="py-2 pr-3 w-8">#</th>
                  <th className="py-2 pr-3">Remedy</th>
                  <th className="py-2 pr-3">Potency</th>
                  <th className="py-2 pr-3">Dose</th>
                  <th className="py-2 pr-3">Instructions</th>
                  <th className="py-2 text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {prescription.items.map((item, idx) => (
                  <tr key={item.id || idx}>
                    <td className="py-2.5 pr-3 font-mono-tabular text-slate-500">{idx + 1}.</td>
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">{item.remedy_name}</td>
                    <td className="py-2.5 pr-3 font-mono-tabular font-medium text-teal-800">
                      {item.potency}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">{item.dose || '—'}</td>
                    <td className="py-2.5 pr-3 text-slate-700">{item.instructions || '—'}</td>
                    <td className="py-2.5 text-right font-mono-tabular text-slate-700">
                      {item.duration || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Advice & Next Follow-up */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200">
            <div className="sm:col-span-2">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Advice & Regimen
              </p>
              <p className="mt-1 text-sm text-slate-700 whitespace-pre-line">
                {prescription.advice || 'Follow standard homeopathic dietary precautions.'}
              </p>
            </div>
            <div className="sm:text-right">
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
                Next Follow-up
              </p>
              <p className="mt-1 text-sm font-mono-tabular font-semibold text-teal-800">
                {prescription.next_follow_up_date || 'As needed'}
              </p>
            </div>
          </div>

          {/* Signature Footer */}
          <div className="pt-12 flex items-end justify-between text-xs text-slate-500">
            <span>Printed from {chamber.chamber_name}</span>
            <div className="text-center">
              <div className="w-48 border-t border-slate-400 pt-1.5 font-medium text-slate-800">
                {chamber.doctor_name}
              </div>
              <span>{t.clinical.signatureLabel}</span>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
