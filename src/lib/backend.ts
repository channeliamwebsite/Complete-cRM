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

const requestedMode = (env.VITE_BACKEND_MODE as string | undefined) || 'local';
const supabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);

/**
 * 'supabase' — production: Supabase Auth + Postgres (RLS) + RPCs + Edge Functions.
 * 'local'    — offline preview: data in this browser's localStorage, seeded with demo records.
 */
export const BACKEND_MODE: 'supabase' | 'local' =
  requestedMode === 'supabase' && supabaseConfigured ? 'supabase' : 'local';

export const BACKEND_MISCONFIGURED = requestedMode === 'supabase' && !supabaseConfigured;

/** True when trusted operations run on the server (Supabase), false in local preview. */
export const isServerMode = () => BACKEND_MODE === 'supabase';

export const SUPABASE_FUNCTIONS_URL = SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, '')}/functions/v1` : '';

let client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (!isServerMode()) {
    throw new Error('Supabase is not configured. Set VITE_BACKEND_MODE=supabase, VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.');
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
