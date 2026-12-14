import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Request } from 'express';

const CLINIC_TIMEZONE = process.env.CLINIC_TIMEZONE?.trim() || 'Asia/Dhaka';
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cachedAdminClient: SupabaseClient | null = null;
let cachedConfigKey = '';

function resolveSupabaseConfig(): { url: string; serviceRoleKey: string; anonKey: string } {
  const url = (
    process.env.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    ''
  ).trim();
  const serviceRoleKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    ''
  ).trim();
  const anonKey = (
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    ''
  ).trim();
  return { url, serviceRoleKey, anonKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, serviceRoleKey } = resolveSupabaseConfig();
  return Boolean(url && serviceRoleKey);
}

export function getMissingSupabaseServerVars(): string[] {
  const { url, serviceRoleKey, anonKey } = resolveSupabaseConfig();
  const missing: string[] = [];
  if (!url) missing.push('SUPABASE_URL');
  if (!serviceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!anonKey) missing.push('SUPABASE_ANON_KEY');
  return missing;
}

/**
 * Returns only safe public Supabase config (URL + public anon key) for browser hydration.
 * Never returns SUPABASE_SERVICE_ROLE_KEY.
 */
export function getPublicSupabaseConfig(): { url: string; anonKey: string } | null {
  const { url, anonKey } = resolveSupabaseConfig();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

/**
 * Creates a fresh, non-persisting Supabase client for one-off server-side signInWithPassword calls
 * so session state never leaks onto the admin client.
 */
export function createEphemeralSupabaseAuthClient(): SupabaseClient {
  const { url, anonKey, serviceRoleKey } = resolveSupabaseConfig();
  const key = anonKey || serviceRoleKey;
  if (!url || !key) {
    throw new Error('Supabase URL and key are required for authentication.');
  }
  return createClient(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

/**
 * Returns a server-only Supabase admin client authenticated with SUPABASE_SERVICE_ROLE_KEY.
 * NEVER import this module in frontend (src/) code.
 */
export function getSupabaseAdmin(): SupabaseClient {
  const { url, serviceRoleKey } = resolveSupabaseConfig();
  if (!url || !serviceRoleKey) {
    throw new Error(
      'Supabase server configuration is incomplete. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in server environment variables.'
    );
  }

  const nextKey = `${url}::${serviceRoleKey.length}`;
  if (cachedAdminClient && cachedConfigKey === nextKey) {
    return cachedAdminClient;
  }

  cachedAdminClient = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  cachedConfigKey = nextKey;
  return cachedAdminClient;
}

export function getClinicTodayDate(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: CLINIC_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function shiftDateDays(yyyyMmDd: string, deltaDays: number): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d) + deltaDays * 86400000;
  return new Date(utc).toISOString().slice(0, 10);
}

/**
 * Converts a clinic local date (YYYY-MM-DD in Asia/Dhaka, UTC+06:00) into UTC ISO bounds.
 */
export function getClinicDayUtcBounds(yyyyMmDd: string): { startIso: string; endExclusiveIso: string } {
  const start = new Date(`${yyyyMmDd}T00:00:00+06:00`);
  const end = new Date(start.getTime() + 86400000);
  return {
    startIso: start.toISOString(),
    endExclusiveIso: end.toISOString(),
  };
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : req.ip || '';
  return (raw || '').trim().slice(0, 64);
}

export function isUuid(value: string | undefined | null): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function roundMoney(amount: number): number {
  return Math.round(Number(amount || 0) * 100) / 100;
}

/**
 * Strips PostgREST filter syntax characters (commas, parens, asterisks, quotes)
 * from user search terms before interpolating into `.or(...)` / `.ilike(...)`.
 */
export function sanitizeSearchTerm(raw: string): string {
  return raw
    .replace(/[,()*%\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

/**
 * Fetches all rows from a PostgREST query builder using `.range()` pagination
 * so reports/exports/summaries never silently truncate at 1,000 rows.
 */
export async function fetchAllPaginated<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000
): Promise<T[]> {
  const all: T[] = [];
  let offset = 0;

  while (true) {
    const { data, error } = await fetchPage(offset, offset + pageSize - 1);
    if (error) {
      throw new Error(error.message);
    }
    const batch = data ?? [];
    all.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
    offset += pageSize;
  }

  return all;
}
