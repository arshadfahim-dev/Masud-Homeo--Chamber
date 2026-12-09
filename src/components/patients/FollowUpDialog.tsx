import React, { useEffect, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { useAuth } from '@/src/context/AuthContext';
import { useI18n } from '@/src/context/I18nContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { PatientRecord } from '@/src/types/clinic';

interface FollowUpDialogProps {
  open: boolean;
  onClose: () => void;
  onQueued: () => void;
}

export function FollowUpDialog({ open, onClose, onQueued }: FollowUpDialogProps) {
  const { apiFetch } = useAuth();
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PatientRecord[]>([]);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<PatientRecord | null>(null);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await apiFetch(`/api/patients?q=${encodeURIComponent(query)}&limit=8`);
        if (res.ok && active) {
          const data = await parseJsonResponse<{ patients?: PatientRecord[] }>(res);
          setResults(data.patients ?? []);
        }
      } catch {
        // Ignore transient search failure
      } finally {
        if (active) setSearching(false);
      }
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, open, query]);

  if (!open) return null;

  const handleConfirm = async () => {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/visits', {
        method: 'POST',
        body: JSON.stringify({
          patientId: selected.id,
          visitType: 'follow_up',
          notes,
        }),
      });
      const data = await parseJsonResponse<{ error?: string }>(res);
      if (!res.ok) {
        setError(data.error || 'Could not queue follow-up visit.');
        return;
      }
      setQuery('');
      setSelected(null);
      setNotes('');
      onQueued();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not queue follow-up visit.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="followup-title"
        className="relative z-10 w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-start justify-between gap-4 p-6 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 id="followup-title" className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {t.patients.followUpModalTitle}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              {t.patients.followUpModalDesc}
            </p>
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

        <div className="p-6 space-y-4">
          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="fu-search">{t.patients.selectPatientPrompt}</Label>
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                id="fu-search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.patients.searchPlaceholder}
                className="pl-9"
              />
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 max-h-56 overflow-y-auto">
            {searching ? (
              <p className="p-3 text-xs text-slate-500 dark:text-slate-400">{t.dashboard.searching}</p>
            ) : results.length === 0 ? (
              <p className="p-3 text-xs text-slate-500 dark:text-slate-400">{t.dashboard.noSearchResults}</p>
            ) : (
              results.map((p) => {
                const isSelected = selected?.id === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelected(p)}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-teal-50 dark:bg-teal-950/50'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        <span className="font-mono-tabular text-teal-700 dark:text-teal-400 mr-2">
                          {p.registration_no}
                        </span>
                        {p.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        <span className="font-mono-tabular">{p.mobile}</span> · {p.chief_complaint || '—'}
                      </p>
                    </div>
                    {isSelected && <Check className="h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="fu-notes">{t.patients.notesLabel}</Label>
            <Input
              id="fu-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Follow-up complaint or update..."
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t.patients.cancel}
            </Button>
            <Button type="button" disabled={!selected || submitting} onClick={handleConfirm}>
              {submitting ? t.patients.saving : t.dashboard.addToQueue}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
