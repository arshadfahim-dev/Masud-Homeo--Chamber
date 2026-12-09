import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Download, Leaf, Lock, Trash2, Upload, UserPlus } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { AuditLogEntry, ChamberSettings, StaffMember } from '@/src/types/clinic';

const settingsFormSchema = z.object({
  chamber_name: z.string().trim().min(2, 'Chamber name is required').max(150),
  chamber_name_bn: z.string().trim().max(150),
  doctor_name: z.string().trim().min(2, 'Doctor name is required').max(150),
  doctor_name_bn: z.string().trim().max(150),
  qualifications: z.string().trim().max(250),
  registration_body: z.string().trim().max(250),
  chamber_address: z.string().trim().max(300),
  chamber_phone: z.string().trim().max(60),
  logo_url: z.string(),
  default_visit_fee: z.number({ message: 'Valid fee required' }).min(0).max(100000),
  default_follow_up_fee: z.number({ message: 'Valid fee required' }).min(0).max(100000),
  default_medicine_charge: z.number({ message: 'Valid charge required' }).min(0).max(100000),
});

type SettingsFormValues = z.infer<typeof settingsFormSchema>;

interface SettingsViewProps {
  onBackHome: () => void;
}

export function SettingsView({ onBackHome }: SettingsViewProps) {
  const { user, apiFetch, refreshStatus } = useAuth();
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [assistantName, setAssistantName] = useState('');
  const [assistantEmail, setAssistantEmail] = useState('');
  const [assistantPassword, setAssistantPassword] = useState('');
  const [assistantError, setAssistantError] = useState<string | null>(null);
  const [assistantBusy, setAssistantBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [passwordMsg, setPasswordMsg] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const form = useForm<SettingsFormValues>({
    resolver: zodResolver(settingsFormSchema),
    defaultValues: {
      chamber_name: '',
      chamber_name_bn: '',
      doctor_name: '',
      doctor_name_bn: '',
      qualifications: '',
      registration_body: '',
      chamber_address: '',
      chamber_phone: '',
      logo_url: '',
      default_visit_fee: 500,
      default_follow_up_fee: 300,
      default_medicine_charge: 200,
    },
  });

  const logoPreview = form.watch('logo_url');

  const loadSettings = useCallback(async () => {
    if (user?.role !== 'doctor') return;
    setLoading(true);
    try {
      const res = await apiFetch('/api/settings');
      if (res.ok) {
        const data = await parseJsonResponse<{ settings: ChamberSettings; auditLogs: AuditLogEntry[] }>(res);
        const s = data.settings;
        form.reset({
          chamber_name: s.chamber_name,
          chamber_name_bn: s.chamber_name_bn,
          doctor_name: s.doctor_name,
          doctor_name_bn: s.doctor_name_bn,
          qualifications: s.qualifications,
          registration_body: s.registration_body,
          chamber_address: s.chamber_address,
          chamber_phone: s.chamber_phone,
          logo_url: s.logo_url || '',
          default_visit_fee: Number(s.default_visit_fee),
          default_follow_up_fee: Number(s.default_follow_up_fee),
          default_medicine_charge: Number(s.default_medicine_charge),
        });
        setAuditLogs(data.auditLogs ?? []);
      }
      const staffRes = await apiFetch('/api/auth/staff');
      if (staffRes.ok) {
        const staffData = await parseJsonResponse<{ staff?: StaffMember[] }>(staffRes);
        setStaffList(staffData.staff ?? []);
      }
    } catch {
      setErrorMsg('Could not load chamber settings.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, form, user?.role]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  if (user?.role !== 'doctor') {
    return (
      <div className="max-w-lg mx-auto py-16">
        <Card>
          <CardHeader className="items-center text-center">
            <div className="h-11 w-11 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center mb-2">
              <Lock className="h-5 w-5" />
            </div>
            <CardTitle>{t.placeholders.restrictedTitle}</CardTitle>
            <CardDescription>{t.placeholders.restrictedDesc}</CardDescription>
          </CardHeader>
          <CardContent className="flex justify-center">
            <Button type="button" onClick={onBackHome}>
              {t.placeholders.backHome}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErrorMsg('Please select a PNG, JPG, or WebP image.');
      return;
    }
    if (file.size > 400 * 1024) {
      setErrorMsg('Logo file must be under 400KB.');
      return;
    }
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        form.setValue('logo_url', reader.result, { shouldDirty: true });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const onSave = async (values: SettingsFormValues) => {
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(values),
      });
      const data = await parseJsonResponse<{ error?: string }>(res);
      if (!res.ok) {
        setErrorMsg(data.error || 'Could not update chamber settings.');
        return;
      }
      setSavedMsg(t.settings.savedNotice);
      await refreshStatus();
      await loadSettings();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update chamber settings.');
    }
  };

  const handleBackupDownload = async () => {
    setDownloadingBackup(true);
    try {
      const res = await apiFetch('/api/settings/backup');
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `masud-homeo-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      await loadSettings();
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleCreateAssistant = async (e: React.FormEvent) => {
    e.preventDefault();
    setAssistantError(null);
    setAssistantBusy(true);
    try {
      const res = await apiFetch('/api/auth/staff', {
        method: 'POST',
        body: JSON.stringify({
          fullName: assistantName,
          email: assistantEmail,
          password: assistantPassword,
          role: 'receptionist',
        }),
      });
      const data = await parseJsonResponse<{ error?: string }>(res);
      if (!res.ok) {
        setAssistantError(data.error || 'Could not create assistant account.');
        return;
      }
      setAssistantName('');
      setAssistantEmail('');
      setAssistantPassword('');
      await refreshStatus();
      await loadSettings();
    } catch (err) {
      setAssistantError(err instanceof Error ? err.message : 'Could not create assistant account.');
    } finally {
      setAssistantBusy(false);
    }
  };

  const handleToggleAssistant = async (member: StaffMember) => {
    setAssistantError(null);
    try {
      const res = await apiFetch(`/api/auth/staff/${member.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: member.is_active !== 1 }),
      });
      if (res.ok) {
        await loadSettings();
      }
    } catch (err) {
      setAssistantError(err instanceof Error ? err.message : 'Could not update assistant status.');
    }
  };

  const handleRemoveAssistant = async (member: StaffMember) => {
    setAssistantError(null);
    try {
      const res = await apiFetch(`/api/auth/staff/${member.id}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const d = await parseJsonResponse<{ error?: string }>(res).catch(() => ({ error: undefined }));
        setAssistantError(d.error || 'Could not remove assistant.');
        return;
      }
      await refreshStatus();
      await loadSettings();
    } catch (err) {
      setAssistantError(err instanceof Error ? err.message : 'Could not remove assistant.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordMsg(null);
    setPasswordBusy(true);
    try {
      const res = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await parseJsonResponse<{ error?: string }>(res);
      if (!res.ok) {
        setPasswordError(data.error || 'Could not update password.');
        return;
      }
      setCurrentPassword('');
      setNewPassword('');
      setPasswordMsg(t.settings.passwordUpdatedNotice);
      await loadSettings();
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Could not update password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const assistants = staffList.filter((s) => s.role === 'receptionist');

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <form onSubmit={form.handleSubmit(onSave)} className="space-y-6" noValidate>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.settings.title}
          </h1>
          <Button type="submit" disabled={form.formState.isSubmitting} className="self-start sm:self-auto">
            {form.formState.isSubmitting ? t.settings.saving : t.settings.saveBtn}
          </Button>
        </div>

        {errorMsg && (
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {savedMsg && (
          <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/50 px-4 py-2.5 text-sm text-teal-800 dark:text-teal-200">
            {savedMsg}
          </div>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t.settings.chamberSectionTitle}</CardTitle>
            <CardDescription>{t.settings.chamberSectionDesc}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Logo Upload */}
            <div className="flex flex-wrap items-center gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              {logoPreview ? (
                <img
                  src={logoPreview}
                  alt="Chamber logo"
                  referrerPolicy="no-referrer"
                  className="h-14 w-14 rounded-lg object-contain border border-slate-200 dark:border-slate-700 bg-white"
                />
              ) : (
                <div className="h-14 w-14 rounded-lg bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-400 border border-slate-200 dark:border-slate-800 flex items-center justify-center">
                  <Leaf className="h-6 w-6" />
                </div>
              )}

              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{t.settings.logoTitle}</p>
                <div className="flex items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoFileChange}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{t.settings.uploadLogoBtn}</span>
                  </Button>
                  {logoPreview && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => form.setValue('logo_url', '')}
                    >
                      {t.settings.removeLogoBtn}
                    </Button>
                  )}
                </div>
                <p className="text-xs text-slate-400 dark:text-slate-500">{t.settings.logoHint}</p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="st-chamber-en">{t.settings.chamberNameEn}</Label>
                <Input id="st-chamber-en" {...form.register('chamber_name')} />
                {form.formState.errors.chamber_name && (
                  <p className="text-xs text-red-600">{form.formState.errors.chamber_name.message}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="st-chamber-bn">{t.settings.chamberNameBn}</Label>
                <Input id="st-chamber-bn" className="font-bengali" {...form.register('chamber_name_bn')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="st-doc-en">{t.settings.doctorNameEn}</Label>
                <Input id="st-doc-en" {...form.register('doctor_name')} />
                {form.formState.errors.doctor_name && (
                  <p className="text-xs text-red-600">{form.formState.errors.doctor_name.message}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="st-doc-bn">{t.settings.doctorNameBn}</Label>
                <Input id="st-doc-bn" className="font-bengali" {...form.register('doctor_name_bn')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="st-qual">{t.settings.qualifications}</Label>
                <Input id="st-qual" {...form.register('qualifications')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="st-reg">{t.settings.registrationBody}</Label>
                <Input id="st-reg" {...form.register('registration_body')} />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="st-address">{t.settings.address}</Label>
                <Input id="st-address" {...form.register('chamber_address')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="st-phone">{t.settings.phone}</Label>
                <Input id="st-phone" className="font-mono-tabular" {...form.register('chamber_phone')} />
              </div>
            </div>

            {/* Default Fees */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                {t.settings.feesSectionTitle}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <Label htmlFor="fee-visit" className="text-xs">{t.settings.defaultVisitFee}</Label>
                  <Input
                    id="fee-visit"
                    type="number"
                    min={0}
                    className="font-mono-tabular"
                    {...form.register('default_visit_fee', { valueAsNumber: true })}
                  />
                  {form.formState.errors.default_visit_fee && (
                    <p className="text-xs text-red-600">{form.formState.errors.default_visit_fee.message}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fee-fu" className="text-xs">{t.settings.defaultFollowUpFee}</Label>
                  <Input
                    id="fee-fu"
                    type="number"
                    min={0}
                    className="font-mono-tabular"
                    {...form.register('default_follow_up_fee', { valueAsNumber: true })}
                  />
                  {form.formState.errors.default_follow_up_fee && (
                    <p className="text-xs text-red-600">{form.formState.errors.default_follow_up_fee.message}</p>
                  )}
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fee-med" className="text-xs">{t.settings.defaultMedicineCharge}</Label>
                  <Input
                    id="fee-med"
                    type="number"
                    min={0}
                    className="font-mono-tabular"
                    {...form.register('default_medicine_charge', { valueAsNumber: true })}
                  />
                  {form.formState.errors.default_medicine_charge && (
                    <p className="text-xs text-red-600">{form.formState.errors.default_medicine_charge.message}</p>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* Assistant Access Management (1 Doctor + 1 Assistant) */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t.home.receptionistSectionTitle}</CardTitle>
          <CardDescription>{t.home.receptionistSectionDesc}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {assistantError && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2 text-xs text-red-700 dark:text-red-300">
              {assistantError}
            </div>
          )}

          {assistants.length === 0 ? (
            <form onSubmit={handleCreateAssistant} className="space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.home.noReceptionistYet}</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="set-asst-name" className="text-xs">{t.auth.receptionistNameLabel}</Label>
                  <Input
                    id="set-asst-name"
                    value={assistantName}
                    onChange={(e) => setAssistantName(e.target.value)}
                    placeholder="Sadia Rahman"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="set-asst-email" className="text-xs">{t.auth.receptionistEmailLabel}</Label>
                  <Input
                    id="set-asst-email"
                    type="email"
                    value={assistantEmail}
                    onChange={(e) => setAssistantEmail(e.target.value)}
                    placeholder="assistant@chamber.com"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="set-asst-pass" className="text-xs">{t.auth.receptionistPasswordLabel}</Label>
                  <Input
                    id="set-asst-pass"
                    type="password"
                    value={assistantPassword}
                    onChange={(e) => setAssistantPassword(e.target.value)}
                    placeholder="Min 8 characters"
                    required
                  />
                </div>
              </div>
              <Button type="submit" variant="outline" size="sm" disabled={assistantBusy}>
                <UserPlus className="h-4 w-4" />
                <span>{assistantBusy ? t.home.creatingStaff : t.home.addReceptionistBtn}</span>
              </Button>
            </form>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
              {assistants.map((m) => (
                <div key={m.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {m.full_name}{' '}
                      <span
                        className={`ml-2 text-xs font-medium ${
                          m.is_active === 1 ? 'text-teal-700 dark:text-teal-400' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        · {m.is_active === 1 ? t.home.staffActive : t.home.staffInactive}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{m.email}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button type="button" variant="outline" size="sm" onClick={() => handleToggleAssistant(m)}>
                      {m.is_active === 1 ? t.home.deactivate : t.home.activate}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleRemoveAssistant(m)}
                      className="text-red-600 dark:text-red-400 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t.home.removeAssistant}</span>
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Account Password Update */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t.settings.passwordCardTitle}</CardTitle>
          <CardDescription>{t.settings.passwordCardDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleChangePassword} className="space-y-4">
            {passwordError && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2 text-xs text-red-700 dark:text-red-300">
                {passwordError}
              </div>
            )}
            {passwordMsg && (
              <div className="rounded-lg border border-teal-200 dark:border-teal-900 bg-teal-50 dark:bg-teal-950/50 px-4 py-2 text-xs text-teal-800 dark:text-teal-200">
                {passwordMsg}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label htmlFor="st-cur-pass" className="text-xs">{t.settings.currentPasswordLabel}</Label>
                <Input
                  id="st-cur-pass"
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="st-new-pass" className="text-xs">{t.settings.newPasswordLabel}</Label>
                <Input
                  id="st-new-pass"
                  type="password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
            </div>
            <Button type="submit" variant="outline" size="sm" disabled={passwordBusy}>
              {passwordBusy ? t.settings.updatingPassword : t.settings.updatePasswordBtn}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* One-Click Backup & Recent Audit Trail */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t.settings.backupTitle}</CardTitle>
            <CardDescription>{t.settings.backupDesc}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              type="button"
              variant="outline"
              onClick={handleBackupDownload}
              disabled={downloadingBackup}
            >
              <Download className="h-4 w-4" />
              <span>{downloadingBackup ? t.settings.downloading : t.settings.backupBtn}</span>
            </Button>
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="text-base">{t.settings.auditTitle}</CardTitle>
          </CardHeader>
          <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800 max-h-72 overflow-y-auto">
            {auditLogs.length === 0 ? (
              <p className="p-6 text-xs text-slate-500 dark:text-slate-400">No recent activity.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="px-6 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {log.action} · <span className="text-slate-500">{log.table_name}</span>
                    </p>
                    <p className="text-slate-400 truncate">{log.actor_email || 'system'}</p>
                  </div>
                  <span className="font-mono-tabular text-slate-400 shrink-0">
                    {log.created_at.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
