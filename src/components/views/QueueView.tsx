import React, { useCallback, useEffect, useState } from 'react';
import { FollowUpDialog } from '@/src/components/patients/FollowUpDialog';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Skeleton } from '@/src/components/ui/skeleton';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { DashboardData, QueueStatus } from '@/src/types/clinic';

interface QueueViewProps {
  onOpenPatient: (patientId: string) => void;
  onOpenConsultation: (visitId: string) => void;
}

export function QueueView({ onOpenPatient, onOpenConsultation }: QueueViewProps) {
  const { apiFetch } = useAuth();
  const { t } = useI18n();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | QueueStatus>('all');
  const [followUpOpen, setFollowUpOpen] = useState(false);
  const [updatingVisitId, setUpdatingVisitId] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    try {
      const res = await apiFetch('/api/dashboard');
      if (res.ok) {
        setData(await parseJsonResponse<DashboardData>(res));
      }
    } catch {
      // Ignore transient error
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleStatusChange = async (visitId: string, queueStatus: QueueStatus) => {
    if (updatingVisitId) return;
    setUpdatingVisitId(visitId);
    try {
      const res = await apiFetch(`/api/visits/${visitId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ queueStatus }),
      });
      if (res.ok) await loadQueue();
    } finally {
      setUpdatingVisitId(null);
    }
  };

  const queueItems = (data?.queue ?? []).filter((q) =>
    filter === 'all' ? true : q.queue_status === filter
  );

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {t.nav.queue}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 font-mono-tabular mt-0.5">
            {data?.today || ''}
          </p>
        </div>

        <Button type="button" onClick={() => setFollowUpOpen(true)} className="self-start sm:self-auto">
          {t.dashboard.followUpBtn}
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <CardTitle className="text-base">
            {t.dashboard.queueTitle} ({queueItems.length})
          </CardTitle>

          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 self-start">
            {(['all', 'waiting', 'in_progress', 'done'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setFilter(status)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  filter === status
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {t.queue[status]}
              </button>
            ))}
          </div>
        </CardHeader>

        <CardContent className="p-0 divide-y divide-slate-200 dark:divide-slate-800">
          {loading ? (
            <div className="p-6 space-y-3">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : queueItems.length === 0 ? (
            <p className="p-8 text-sm text-center text-slate-500 dark:text-slate-400">
              {t.queue.emptyQueue}
            </p>
          ) : (
            queueItems.map((item) => (
              <div
                key={item.visit_id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onOpenPatient(item.patient_id)}
                  className="text-left min-w-0 group cursor-pointer"
                >
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-teal-700 dark:group-hover:text-teal-400 truncate">
                    <span className="font-mono-tabular text-slate-400 mr-2.5">#{item.token_number}</span>
                    <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2.5">
                      {item.registration_no}
                    </span>
                    {item.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {item.visit_type === 'new' ? t.queue.typeNew : t.queue.typeFollowUp} ·{' '}
                    <span className="font-mono-tabular">{item.mobile}</span>
                    {item.chief_complaint ? ` · ${item.chief_complaint}` : ''}
                  </p>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onOpenConsultation(item.visit_id)}
                  >
                    {t.dashboard.consultBtn}
                  </Button>
                  {item.queue_status === 'waiting' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={updatingVisitId === item.visit_id}
                      onClick={() => handleStatusChange(item.visit_id, 'in_progress')}
                    >
                      {t.queue.startBtn}
                    </Button>
                  )}
                  {item.queue_status === 'in_progress' && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={updatingVisitId === item.visit_id}
                      onClick={() => handleStatusChange(item.visit_id, 'done')}
                    >
                      {t.queue.doneBtn}
                    </Button>
                  )}
                  {item.queue_status === 'done' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={updatingVisitId === item.visit_id}
                      onClick={() => handleStatusChange(item.visit_id, 'waiting')}
                    >
                      {t.queue.reopenBtn}
                    </Button>
                  )}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <FollowUpDialog
        open={followUpOpen}
        onClose={() => setFollowUpOpen(false)}
        onQueued={() => {
          setFollowUpOpen(false);
          loadQueue();
        }}
      />
    </div>
  );
}
