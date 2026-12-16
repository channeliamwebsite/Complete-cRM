import { RealtimeChannel } from '@supabase/supabase-js';
import { fromDb, getSupabase, toDb } from '../lib/backend';
import { CRMDatabaseState, UserAccount } from '../types/crm';
import { CRMPersistenceAdapter } from './persistenceAdapter';

type CollectionKey = Exclude<keyof CRMDatabaseState, 'settings'>;

/** State key → Postgres table. */
const TABLES: Record<CollectionKey, string> = {
  workspaces: 'workspaces',
  users: 'staff_profiles',
  events: 'events',
  leads: 'leads',
  contacts: 'contacts',
  registrations: 'registrations',
  tickets: 'tickets',
  attendance: 'attendance',
  badgeTemplates: 'badge_templates',
  badgeLogs: 'badge_logs',
  payments: 'payments',
  campaigns: 'campaigns',
  messages: 'messages',
  activities: 'activities',
  integrations: 'integrations',
};

/**
 * Tables the browser may write directly (RLS enforces role + workspace).
 * Everything else changes only through RPCs / Edge Functions (backendGateway).
 */
const CLIENT_WRITABLE: CollectionKey[] = ['events', 'leads', 'contacts', 'registrations', 'campaigns', 'badgeTemplates', 'workspaces', 'activities'];

/** Registration columns staff may edit directly (column-level grant in the RLS migration). */
const REGISTRATION_EDITABLE = new Set(['full_name', 'email', 'phone', 'whatsapp', 'company', 'designation', 'city', 'state', 'category', 'source']);

/** Server-maintained / generated columns never sent from the client. */
const NEVER_SENT = new Set(['created_at', 'updated_at', 'email_norm', 'phone_norm']);

const PAGE = 1000; // PostgREST max rows per request

/** Initial-load progress, so pages can show loading and error states instead of an empty screen. */
export interface LoadStatus {
  loading: boolean;
  /** Table → error message for tables that failed to load. */
  errors: Record<string, string>;
  /** Last change the database refused (the table is reloaded so the screen shows what is stored). */
  writeError: string;
}

/**
 * Mirrors Supabase tables into the in-memory state shape the UI already uses
 * (initial paged load + Realtime changes) and turns local state changes into
 * row inserts/updates/deletes. Pages and services keep calling
 * crmStore.getState()/setState() unchanged.
 */
export class SupabaseMirrorStore implements CRMPersistenceAdapter {
  private state: CRMDatabaseState;
  private listeners = new Set<() => void>();
  private channel: RealtimeChannel | null = null;
  private readyKeys = new Set<string>();
  private user: UserAccount | null = null;
  private generation = 0;
  private pendingKeys = new Set<string>();
  private loadErrors: Record<string, string> = {};
  private status: LoadStatus = { loading: false, errors: {}, writeError: '' };
  private writeError = '';

  constructor(private readonly emptyState: () => CRMDatabaseState) {
    this.state = emptyState();
  }

  /** Start live sync for a signed-in staff user. RLS limits rows to the user's workspaces. */
  start(user: UserAccount): void {
    this.stop();
    this.user = user;
    const gen = ++this.generation;
    const sb = getSupabase();
    const keys = (Object.keys(TABLES) as CollectionKey[]).filter((k) => k !== 'integrations' || user.role === 'SUPER_ADMIN');

    this.channel = sb.channel(`crm-${user.id}`);
    for (const key of keys) {
      this.channel.on('postgres_changes', { event: '*', schema: 'public', table: TABLES[key] }, (payload) => {
        if (gen !== this.generation) return;
        const rows = this.state[key] as unknown as { id: string }[];
        if (payload.eventType === 'DELETE') {
          const id = (payload.old as { id?: string }).id;
          this.state = { ...this.state, [key]: rows.filter((r) => r.id !== id) } as CRMDatabaseState;
        } else {
          const row = fromDb<{ id: string }>(payload.new);
          const exists = rows.some((r) => r.id === row.id);
          this.state = {
            ...this.state,
            [key]: exists ? rows.map((r) => (r.id === row.id ? row : r)) : [row, ...rows],
          } as CRMDatabaseState;
        }
        this.emit();
      });
    }
    this.channel.on('postgres_changes', { event: '*', schema: 'public', table: 'org_settings' }, (payload) => {
      if (gen !== this.generation || payload.eventType === 'DELETE') return;
      this.state = { ...this.state, settings: { ...this.state.settings, ...fromDb<object>(payload.new) } };
      this.emit();
    });
    this.channel.subscribe();

    this.pendingKeys = new Set(keys);
    this.loadErrors = {};
    this.updateStatus();
    keys.forEach((key) => void this.load(key, gen));
    void sb
      .from('org_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          console.error('[supabase] settings load failed:', error.message);
          if (gen === this.generation) {
            this.loadErrors = { ...this.loadErrors, org_settings: error.message };
            this.updateStatus();
            this.emit();
          }
        }
        if (data && gen === this.generation) {
          this.state = { ...this.state, settings: { ...this.state.settings, ...fromDb<object>(data) } };
          this.emit();
        }
      });
  }

  private async load(key: CollectionKey, gen: number): Promise<void> {
    const sb = getSupabase();
    const rows: unknown[] = [];
    for (let from = 0; ; from += PAGE) {
      let data: unknown[] | null = null;
      let message = '';
      try {
        const res = await sb.from(TABLES[key]).select('*').range(from, from + PAGE - 1);
        data = res.data;
        message = res.error?.message || '';
      } catch (e) {
        message = e instanceof Error ? e.message : 'Network error';
      }
      if (message || !data) {
        console.error(`[supabase] ${key} load failed:`, message);
        if (gen !== this.generation) return;
        this.pendingKeys.delete(key);
        this.loadErrors = { ...this.loadErrors, [TABLES[key]]: message || 'No data returned' };
        this.updateStatus();
        this.emit();
        return;
      }
      rows.push(...data.map((r) => fromDb(r)));
      if (data.length < PAGE) break;
    }
    if (gen !== this.generation) return;
    this.pendingKeys.delete(key);
    this.updateStatus();
    let value = rows;
    if (key === 'badgeTemplates' && rows.length === 0) value = this.emptyState().badgeTemplates; // built-in colours
    this.state = { ...this.state, [key]: value } as CRMDatabaseState;
    this.readyKeys.add(key);
    this.emit();
  }

  stop(): void {
    this.generation++;
    if (this.channel) void getSupabase().removeChannel(this.channel);
    this.channel = null;
    this.readyKeys.clear();
    this.pendingKeys.clear();
    this.loadErrors = {};
    this.updateStatus();
    this.user = null;
    this.state = this.emptyState();
    this.emit();
  }

  private updateStatus(): void {
    this.status = { loading: this.pendingKeys.size > 0, errors: this.loadErrors, writeError: this.writeError };
  }

  /** Stable object between changes (safe for useSyncExternalStore-style reads). */
  getLoadStatus(): LoadStatus {
    return this.status;
  }

  dismissWriteError(): void {
    this.writeError = '';
    this.updateStatus();
    this.emit();
  }

  /** Re-read one table after a server-side change (e.g. an RPC that deleted a row). */
  reload(key: CollectionKey): Promise<void> {
    return this.user ? this.load(key, this.generation) : Promise.resolve();
  }

  /** Reload everything for the signed-in user (after a failed load). */
  retry(): void {
    if (this.user) this.start(this.user);
  }

  isReady(): boolean {
    return this.readyKeys.has('events') && this.readyKeys.has('registrations');
  }

  getState(): CRMDatabaseState {
    return this.state;
  }

  setState(updater: (prev: CRMDatabaseState) => CRMDatabaseState): CRMDatabaseState {
    const prev = this.state;
    const next = updater(prev);
    this.state = next; // optimistic; Realtime reconciles
    this.persistDiff(prev, next);
    this.emit();
    return next;
  }

  private persistDiff(prev: CRMDatabaseState, next: CRMDatabaseState): void {
    if (!this.user) return;
    const sb = getSupabase();
    const gen = this.generation;
    // A refused write is shown to the user and the table is reloaded, so the screen never keeps an unsaved change.
    const report = (what: string, key?: CollectionKey) => ({ error }: { error: { message: string } | null }) => {
      if (!error || gen !== this.generation) return;
      console.error(`[supabase] ${what} rejected:`, error.message);
      this.writeError = `Not saved: ${error.message}`;
      this.updateStatus();
      this.emit();
      if (key) void this.load(key, gen);
    };

    if (prev.settings !== next.settings) {
      const changed = diff(toDb(prev.settings), toDb(next.settings));
      if (Object.keys(changed).length) void sb.from('org_settings').update(changed).eq('id', 1).then(report('settings update'));
    }

    (Object.keys(TABLES) as CollectionKey[]).forEach((key) => {
      const before = prev[key] as unknown as { id: string }[];
      const after = next[key] as unknown as { id: string }[];
      if (before === after) return;
      if (!CLIENT_WRITABLE.includes(key)) {
        console.warn(`[supabase] ignored client-side change to server-owned table "${TABLES[key]}"`);
        void this.load(key, this.generation); // drop the unsaved local change; show what the database holds
        return;
      }
      const table = TABLES[key];
      const beforeById = new Map(before.map((r) => [r.id, r]));
      const afterIds = new Set(after.map((r) => r.id));

      for (const row of after) {
        const old = beforeById.get(row.id);
        if (old === row) continue;
        if (!old) {
          if (key === 'registrations') continue; // created only via admin_create_registration RPC
          const insert = strip(toDb(this.withWorkspace(key, row, next)));
          void sb.from(table).insert(insert).then(report(`insert ${table}/${row.id}`, key));
          continue;
        }
        let changed = diff(toDb(old), toDb(row));
        if (key === 'registrations') {
          changed = Object.fromEntries(Object.entries(changed).filter(([c]) => REGISTRATION_EDITABLE.has(c)));
        }
        if (Object.keys(changed).length) void sb.from(table).update(changed).eq('id', row.id).then(report(`update ${table}/${row.id}`, key));
      }
      for (const row of before) {
        if (!afterIds.has(row.id) && key !== 'registrations' && key !== 'activities') {
          void sb.from(table).delete().eq('id', row.id).then(report(`delete ${table}/${row.id}`, key));
        }
      }
    });
  }

  /** Rows without an event need an explicit workspace (active selection, else the user's first). */
  private withWorkspace(key: CollectionKey, row: { id: string }, state: CRMDatabaseState): object {
    const r = row as { id: string; workspaceId?: string; eventId?: string; interestedEventId?: string };
    if (key === 'badgeTemplates' || key === 'workspaces' || r.workspaceId) return r;
    const evId = r.eventId || r.interestedEventId;
    const ev = evId ? state.events.find((e) => e.id === evId) : undefined;
    let active: string | null = null;
    try {
      active = localStorage.getItem('channeliam_active_workspace');
    } catch {
      /* ignore */
    }
    const fallback = active && active !== 'ALL' ? active : this.user?.workspaceIds[0] || state.workspaces[0]?.id;
    return { ...r, workspaceId: ev?.workspaceId || fallback };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    this.listeners.forEach((l) => l());
  }

  resetToPreviewData(): CRMDatabaseState {
    throw new Error('Preview data cannot be loaded into the live database.');
  }

  clearToEmptyDatabase(): CRMDatabaseState {
    throw new Error('Clearing the live database from the browser is disabled. Use Supabase backups.');
  }

  exportSnapshotJson(): string {
    return JSON.stringify(this.state, null, 2);
  }
}

function strip(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== undefined && !NEVER_SENT.has(k)));
}

function diff(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b)) {
    if (NEVER_SENT.has(k) || k === 'id' || v === undefined) continue;
    if (JSON.stringify(a[k]) !== JSON.stringify(v)) out[k] = v;
  }
  return out;
}
