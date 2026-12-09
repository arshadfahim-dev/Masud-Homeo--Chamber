import React, { useCallback, useEffect, useState } from 'react';
import { Download, Lock } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { useTheme } from '@/src/context/ThemeContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { ReportRange, ReportsOverviewData } from '@/src/types/clinic';

interface ReportsViewProps {
  onOpenPatient: (patientId: string) => void;
  onBackHome: () => void;
}

export function ReportsView({ onOpenPatient, onBackHome }: ReportsViewProps) {
  const { user, apiFetch } = useAuth();
  const { t } = useI18n();
  const { theme } = useTheme();
  const [range, setRange] = useState<ReportRange>('daily');
  const [data, setData] = useState<ReportsOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(
    async (selectedRange: ReportRange) => {
      if (user?.role !== 'doctor') return;
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch(`/api/reports/overview?range=${selectedRange}`);
        const body = await parseJsonResponse<ReportsOverviewData & { error?: string }>(res);
        if (!res.ok) {
          setError(body.error || 'Could not load clinic reports.');
          return;
        }
        setData(body);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load clinic reports.');
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, user?.role]
  );

  useEffect(() => {
    loadReports(range);
  }, [loadReports, range]);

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

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await apiFetch(`/api/reports/export.csv?range=${range}`);
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `chamber-report-${range}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          {t.reports.title}
        </h1>

        <Button type="button" onClick={handleExportCsv} disabled={exporting} className="self-start sm:self-auto">
          <Download className="h-4 w-4" />
          <span>{exporting ? t.reports.exporting : t.reports.exportCsvBtn}</span>
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Period Filter */}
      <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        {(['daily', 'monthly', 'yearly'] as const).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setRange(r)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              range === r
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.reports[r]}
          </button>
        ))}
      </div>

      {/* Summary KPIs */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {loading ? (
          <>
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
            <Skeleton className="h-24 rounded-xl" />
          </>
        ) : (
          <>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.reports.activePatients}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular">
                {data?.summary.totalPatients ?? 0}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.reports.periodVisits}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular">
                {data?.summary.rangeVisits ?? 0}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.reports.periodIncome}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular text-teal-700 dark:text-teal-400">
                {t.common.bdt} {(data?.summary.rangeIncome ?? 0).toLocaleString()}
              </p>
            </Card>
            <Card className="p-5">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{t.reports.outstandingDues}</p>
              <p
                className={`mt-2 text-2xl sm:text-3xl font-semibold font-mono-tabular ${
                  (data?.summary.totalOutstandingDue ?? 0) > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {t.common.bdt} {(data?.summary.totalOutstandingDue ?? 0).toLocaleString()}
              </p>
            </Card>
          </>
        )}
      </section>

      {/* Income & Patient Visits Chart */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t.reports.incomeChartTitle}</CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <Skeleton className="h-72 w-full rounded-lg" />
          ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.series ?? []} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.4} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="income"
                    orientation="left"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="patients"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: '8px',
                      border: theme === 'dark' ? '1px solid #334155' : '1px solid #e2e8f0',
                      backgroundColor: theme === 'dark' ? '#0f172a' : '#ffffff',
                      color: theme === 'dark' ? '#f1f5f9' : '#0f172a',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    yAxisId="income"
                    dataKey="income"
                    name={`Income (${t.common.bdt})`}
                    fill="#0d9488"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={32}
                  />
                  <Bar
                    yAxisId="patients"
                    dataKey="patients"
                    name="Visits"
                    fill="#94a3b8"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bottom Split: Most Prescribed Remedies & Outstanding Dues */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="text-base">{t.reports.topRemediesTitle}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-6 space-y-2">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : (data?.topRemedies ?? []).length === 0 ? (
              <p className="p-6 text-sm text-slate-500 dark:text-slate-400">{t.reports.noRemediesData}</p>
            ) : (
              <table className="w-full text-sm text-left border-collapse">
                <thead>
                  <tr className="border-y border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-6">{t.reports.remedyCol}</th>
                    <th className="py-2.5 px-4 text-right">{t.reports.rxCountCol}</th>
                    <th className="py-2.5 px-6 text-right">{t.reports.patientsCol}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data?.topRemedies.map((rem) => (
                    <tr key={rem.remedy_name}>
                      <td className="py-2.5 px-6 font-medium text-slate-900 dark:text-slate-100">
                        {rem.remedy_name}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-teal-700 dark:text-teal-400 font-medium">
                        {rem.count}
                      </td>
                      <td className="py-2.5 px-6 text-right font-mono-tabular text-slate-500 dark:text-slate-400">
                        {rem.unique_patients}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="text-base">{t.reports.duesTitle}</CardTitle>
          </CardHeader>
          <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800">
            {loading ? (
              <div className="p-6 space-y-2">
                <Skeleton className="h-9 w-full" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : (data?.outstandingDues ?? []).length === 0 ? (
              <p className="p-6 text-sm text-slate-500 dark:text-slate-400">{t.reports.noDuesData}</p>
            ) : (
              data?.outstandingDues.map((due) => (
                <button
                  key={due.patient_id}
                  type="button"
                  onClick={() => onOpenPatient(due.patient_id)}
                  className="w-full text-left px-6 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                        {due.registration_no}
                      </span>
                      {due.patient_name}
                    </p>
                    <p className="text-xs font-mono-tabular text-slate-500 truncate">
                      {due.patient_mobile} · {due.last_payment_at.slice(0, 10)}
                    </p>
                  </div>
                  <span className="text-sm font-semibold font-mono-tabular text-amber-600 dark:text-amber-400 shrink-0">
                    {t.common.bdt} {due.total_due.toLocaleString()}
                  </span>
                </button>
              ))
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
