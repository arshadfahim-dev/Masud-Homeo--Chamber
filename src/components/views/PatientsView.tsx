import React, { useCallback, useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import { NewPatientDialog } from '@/src/components/patients/NewPatientDialog';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { PatientRecord } from '@/src/types/clinic';

interface PatientsViewProps {
  onOpenPatient: (patientId: string) => void;
}

export function PatientsView({ onOpenPatient }: PatientsViewProps) {
  const { apiFetch } = useAuth();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [patients, setPatients] = useState<PatientRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [newPatientOpen, setNewPatientOpen] = useState(false);

  const loadPatients = useCallback(
    async (searchTerm: string) => {
      setLoading(true);
      try {
        const res = await apiFetch(`/api/patients?q=${encodeURIComponent(searchTerm)}&limit=100`);
        if (res.ok) {
          const data = await parseJsonResponse<{ patients?: PatientRecord[] }>(res);
          setPatients(data.patients ?? []);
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
    const timer = setTimeout(() => {
      loadPatients(query);
    }, 160);
    return () => clearTimeout(timer);
  }, [loadPatients, query]);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.patients.title}
        </h1>
        <Button type="button" onClick={() => setNewPatientOpen(true)} className="self-start sm:self-auto">
          {t.dashboard.newPatientBtn}
        </Button>
      </div>

      <div className="relative max-w-md">
        <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.patients.searchPlaceholder}
          className="pl-10"
        />
      </div>

      <Card className="overflow-hidden">
        <CardContent className="p-0 overflow-x-auto">
          {loading ? (
            <div className="p-6 space-y-3">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : patients.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">{t.patients.emptyPatients}</p>
              <Button type="button" variant="outline" onClick={() => setNewPatientOpen(true)}>
                {t.dashboard.newPatientBtn}
              </Button>
            </div>
          ) : (
            <table className="w-full text-sm text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4 whitespace-nowrap">{t.patients.colRegNo}</th>
                  <th className="py-3 px-4">{t.patients.colName}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.patients.colAgeGender}</th>
                  <th className="py-3 px-4 whitespace-nowrap">{t.patients.colMobile}</th>
                  <th className="py-3 px-4 hidden md:table-cell">{t.patients.colComplaint}</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">{t.patients.colVisits}</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">{t.patients.colDue}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {patients.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => onOpenPatient(p.id)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono-tabular font-medium text-teal-700 dark:text-teal-400 whitespace-nowrap">
                      {p.registration_no}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {p.name}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap font-mono-tabular">
                      {p.age} · {p.gender === 'male' ? t.patients.male : p.gender === 'female' ? t.patients.female : t.patients.other}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {p.mobile}
                    </td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400 hidden md:table-cell max-w-xs truncate">
                      {p.chief_complaint || '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-slate-700 dark:text-slate-300">
                      {p.visit_count ?? 0}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono-tabular whitespace-nowrap ${
                        (p.total_due ?? 0) > 0
                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {t.common.bdt} {(p.total_due ?? 0).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <NewPatientDialog
        open={newPatientOpen}
        onClose={() => setNewPatientOpen(false)}
        onCreated={(patient) => {
          setNewPatientOpen(false);
          onOpenPatient(patient.id);
        }}
      />
    </div>
  );
}
