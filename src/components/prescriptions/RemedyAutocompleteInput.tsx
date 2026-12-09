import React, { useEffect, useState } from 'react';
import { Input } from '@/src/components/ui/input';
import { useAuth } from '@/src/context/AuthContext';
import { parseJsonResponse } from '@/src/lib/http';
import type { RemedyRecord } from '@/src/types/clinic';

interface RemedyAutocompleteInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function RemedyAutocompleteInput({
  value,
  onChange,
  placeholder,
}: RemedyAutocompleteInputProps) {
  const { apiFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [suggestions, setSuggestions] = useState<RemedyRecord[]>([]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(`/api/remedies?q=${encodeURIComponent(value.trim())}`);
        if (res.ok && active) {
          const data = await parseJsonResponse<{ remedies?: RemedyRecord[] }>(res);
          setSuggestions(data.remedies ?? []);
        }
      } catch {
        // Ignore transient autocomplete error
      }
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [apiFetch, open, value]);

  return (
    <div className="relative">
      <Input
        type="text"
        value={value}
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        autoComplete="off"
      />
      {open && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-11 z-40 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {suggestions.map((rem) => (
            <button
              key={rem.id}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onChange(rem.name);
                setOpen(false);
              }}
              className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors cursor-pointer flex items-center justify-between gap-2"
            >
              <span className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                {rem.name}
              </span>
              <span className="text-xs text-slate-400 dark:text-slate-500 shrink-0">
                {rem.common_name || rem.category}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
