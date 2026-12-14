import { createClient, SupabaseClient } from '@supabase/supabase-js';

/**
 * Backend selection. Only PUBLIC values come from Vite env (see .env.example):
 * the Supabase URL and the publishable (anon) key. Row Level Security and
 * SECURITY DEFINER RPCs enforce access; provider secrets live in Edge Function
 * secrets and never reach the browser.
 */
const env = import.meta.env;
const SUPABASE_URL = env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_KEY = (env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY) as string | undefined;

const requestedMode = (env.VITE_BACKEND_MODE as string | undefined) || '';
const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);

/**
 * 'supabase' — the only data source: Supabase Auth + Postgres (RLS) + RPCs + Edge Functions.
 * 'local'    — browser-only UI preview with demo records. Only in the Vite dev server, and only when
 *              VITE_BACKEND_MODE=local is set explicitly. A production build never runs on demo data.
 */
export const BACKEND_MODE: 'supabase' | 'local' = env.DEV && requestedMode === 'local' ? 'local' : 'supabase';

/**
 * Set when the build has no Supabase configuration. The app then shows a configuration error instead of
 * any data (it never falls back to demo records).
 */
export const BACKEND_CONFIG_ERROR: string =
  BACKEND_MODE === 'supabase' && !supabaseConfigured
    ? 'This build has no Supabase configuration. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY ' +
      '(and VITE_BACKEND_MODE=supabase) in the hosting environment, then rebuild and redeploy.'
    : requestedMode && requestedMode !== 'supabase' && requestedMode !== 'local'
      ? `Unknown VITE_BACKEND_MODE "${requestedMode}". Use "supabase".`
      : '';

/** @deprecated kept for existing imports; use BACKEND_CONFIG_ERROR. */
export const BACKEND_MISCONFIGURED = Boolean(BACKEND_CONFIG_ERROR);

/** True when trusted operations run on the server (Supabase), false in local preview. */
export const isServerMode = () => BACKEND_MODE === 'supabase';

export const SUPABASE_FUNCTIONS_URL = SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1` : '';

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!isServerMode() || BACKEND_CONFIG_ERROR) {
    throw new Error(BACKEND_CONFIG_ERROR || 'Supabase is disabled in local preview mode.');
  }
  if (!client) {
    client = createClient(SUPABASE_URL!, SUPABASE_KEY!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }
  return client;
}

// ------------------------------------------------------------ field mapping
// Postgres uses snake_case; the CRM types use camelCase. One converter for both directions.
const toCamelKey = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const toSnakeKey = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

function convert(value: unknown, keyFn: (k: string) => string, deep: boolean): unknown {
  if (Array.isArray(value)) return value.map((v) => convert(v, keyFn, deep));
  if (value && typeof value === 'object' && value.constructor === Object) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[keyFn(k)] = deep ? convert(v, keyFn, deep) : v;
    }
    return out;
  }
  return value;
}

/** Row/RPC result → app shape. JSON columns (ticket_tiers, internal_notes, fields) are already camelCase. */
export const fromDb = <T>(row: unknown): T => {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return convert(row, toCamelKey, true) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row as Record<string, unknown>)) {
    const keepJson = k === 'ticket_tiers' || k === 'internal_notes' || k === 'fields';
    out[toCamelKey(k)] = keepJson ? v : convert(v, toCamelKey, true);
  }
  return out as T;
};

/** App shape → row (top-level keys only; JSON column contents are stored as-is). */
export const toDb = (row: object): Record<string, unknown> => convert(row, toSnakeKey, false) as Record<string, unknown>;
