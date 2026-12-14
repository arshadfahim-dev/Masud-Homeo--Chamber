import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const buildUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const buildAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

let clientInstance: SupabaseClient | null =
  buildUrl && buildAnonKey
    ? createClient(buildUrl, buildAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null;

export function getSupabaseClient(): SupabaseClient | null {
  return clientInstance;
}

export function isSupabaseClientReady(): boolean {
  return Boolean(clientInstance);
}

/**
 * Lazily initializes the browser Supabase client from public runtime config
 * if VITE_SUPABASE_* variables were not embedded at build time.
 * Only accepts public URL + anon key (never service_role).
 */
export function ensureSupabaseClient(url?: string, anonKey?: string): SupabaseClient | null {
  if (clientInstance) return clientInstance;
  const cleanUrl = (url || buildUrl).trim();
  const cleanAnon = (anonKey || buildAnonKey).trim();
  if (!cleanUrl || !cleanAnon) return null;

  clientInstance = createClient(cleanUrl, cleanAnon, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return clientInstance;
}
