import React, { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { PatientRecord } from '@/src/types/clinic';

const newPatientSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required').max(120),
  age: z.number({ message: 'Valid age (0–130) is required' }).int('Age must be a whole number').min(0, 'Age must be 0 or more').max(130, 'Age must be 130 or less'),
  gender: z.enum(['male', 'female', 'other']),
  mobile: z.string().trim().min(6, 'Valid mobile number required').max(25),
  address: z.string().trim().max(250),
  occupation: z.string().trim().max(120),
  chief_complaint: z.string().trim().max(500),
});

type NewPatientValues = z.infer<typeof newPatientSchema>;

interface NewPatientDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (patient: PatientRecord) => void;
}

export function NewPatientDialog({ open, onClose, onCreated }: NewPatientDialogProps) {
  const { apiFetch } = useAuth();
  const { t } = useI18n();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<NewPatientValues>({
    resolver: zodResolver(newPatientSchema),
    defaultValues: {
      name: '',
      age: 30,
      gender: 'male',
      mobile: '',
      address: '',
      occupation: '',
      chief_complaint: '',
    },
  });

  if (!open) return null;

  const handleClose = () => {
    setServerError(null);
    onClose();
  };

  const onSubmit = async (values: NewPatientValues) => {
    setServerError(null);
    try {
      const res = await apiFetch('/api/patients', {
        method: 'POST',
        body: JSON.stringify({ ...values, addToQueue: true }),
      });
      const data = await parseJsonResponse<{ error?: string; patient?: PatientRecord }>(res);
      if (!res.ok || !data.patient) {
        setServerError(data.error || 'Could not register patient.');
        return;
      }
      form.reset();
      onCreated(data.patient);
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Could not register patient.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
        onClick={handleClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-patient-title"
        className="relative z-10 w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-4 p-6 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="new-patient-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.patients.newModalTitle}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {t.patients.newModalDesc}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            className="h-8 w-8 rounded-lg flex items-center justify-center text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={form.handleSubmit(onSubmit)} className="p-6 space-y-4" noValidate>
          {serverError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              {serverError}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="np-name">{t.patients.nameLabel} *</Label>
            <Input id="np-name" placeholder="e.g. Abdul Karim" {...form.register('name')} />
            {form.formState.errors.name && (
              <p className="text-xs text-red-600 dark:text-red-400">{form.formState.errors.name.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="np-age">{t.patients.ageLabel} *</Label>
              <Input id="np-age" type="number" min={0} max={130} {...form.register('age', { valueAsNumber: true })} />
              {form.formState.errors.age && (
                <p className="text-xs text-red-600 dark:text-red-400">{form.formState.errors.age.message}</p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="np-gender">{t.patients.genderLabel} *</Label>
              <select
                id="np-gender"
                {...form.register('gender')}
                className="flex h-10 w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                <option value="male">{t.patients.male}</option>
                <option value="female">{t.patients.female}</option>
                <option value="other">{t.patients.other}</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="np-mobile">{t.patients.mobileLabel} *</Label>
              <Input id="np-mobile" placeholder="017XXXXXXXX" {...form.register('mobile')} />
              {form.formState.errors.mobile && (
                <p className="text-xs text-red-600 dark:text-red-400">{form.formState.errors.mobile.message}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="np-occupation">{t.patients.occupationLabel}</Label>
              <Input id="np-occupation" placeholder="Teacher / Business" {...form.register('occupation')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="np-address">{t.patients.addressLabel}</Label>
              <Input id="np-address" placeholder="Dhanmondi, Dhaka" {...form.register('address')} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="np-complaint">{t.patients.complaintLabel}</Label>
            <textarea
              id="np-complaint"
              rows={3}
              placeholder="Describe primary symptoms and duration..."
              {...form.register('chief_complaint')}
              className="flex w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={handleClose}>
              {t.patients.cancel}
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting ? t.patients.saving : t.patients.saveAndQueueBtn}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
