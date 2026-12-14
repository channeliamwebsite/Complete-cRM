import { buildDefaultBadgeTemplates } from '../config/categories';
import { buildDefaultIntegrations, buildNeutralSettings } from '../config/integrationDefaults';
import { BACKEND_MODE } from '../lib/backend';
import { CRMDatabaseState } from '../types/crm';
import { SupabaseMirrorStore } from './supabaseStore';
import { createDefaultWorkspaces, createInitialSeedState } from './seedData';

const STORAGE_KEY = 'shepower360_crm_db_v1';

/**
 * Modular Data Adapter Contract.
 * `LocalReactiveStore` (preview) and `SupabaseMirrorStore` (production) share this contract,
 * without altering any UI components.
 */
export interface CRMPersistenceAdapter {
  getState(): CRMDatabaseState;
  setState(updater: (prev: CRMDatabaseState) => CRMDatabaseState): CRMDatabaseState;
  subscribe(listener: () => void): () => void;
  resetToPreviewData(): CRMDatabaseState;
  clearToEmptyDatabase(): CRMDatabaseState;
  exportSnapshotJson(): string;
}

class LocalReactiveStore implements CRMPersistenceAdapter {
  private state: CRMDatabaseState;
  private listeners = new Set<() => void>();

  constructor() {
    this.state = this.loadFromStorage();
  }

  private loadFromStorage(): CRMDatabaseState {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CRMDatabaseState;
        if (parsed && Array.isArray(parsed.events) && Array.isArray(parsed.users)) {
          return migrateLocalState(parsed);
        }
      }
    } catch {
      // Fall back to initial preview dataset if storage is unreadable
    }
    const seed = createInitialSeedState();
    this.saveToStorage(seed);
    return seed;
  }

  private saveToStorage(next: CRMDatabaseState): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors in restricted frames
    }
  }

  getState(): CRMDatabaseState {
    return this.state;
  }

  setState(updater: (prev: CRMDatabaseState) => CRMDatabaseState): CRMDatabaseState {
    this.state = updater(this.state);
    this.saveToStorage(this.state);
    this.listeners.forEach((fn) => fn());
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  resetToPreviewData(): CRMDatabaseState {
    const seed = createInitialSeedState();
    this.state = seed;
    this.saveToStorage(seed);
    this.listeners.forEach((fn) => fn());
    return seed;
  }

  clearToEmptyDatabase(): CRMDatabaseState {
    const seed = createInitialSeedState();
    const emptyState: CRMDatabaseState = {
      ...seed,
      workspaces: seed.workspaces,
      events: [],
      leads: [],
      contacts: [],
      registrations: [],
      tickets: [],
      attendance: [],
      badgeLogs: [],
      payments: [],
      campaigns: [],
      messages: [],
      activities: [],
    };
    this.state = emptyState;
    this.saveToStorage(emptyState);
    this.listeners.forEach((fn) => fn());
    return emptyState;
  }

  exportSnapshotJson(): string {
    return JSON.stringify(this.state, null, 2);
  }
}

/** Upgrade preview data saved by older builds (adds workspaces, Student category templates). */
function migrateLocalState(s: CRMDatabaseState): CRMDatabaseState {
  const now = new Date().toISOString();
  const workspaces = Array.isArray(s.workspaces) && s.workspaces.length ? s.workspaces : createDefaultWorkspaces(now);
  const defaults = buildDefaultBadgeTemplates(now);
  const templates = Array.isArray(s.badgeTemplates) ? s.badgeTemplates : [];
  const mergedTemplates = defaults.map((d) => templates.find((t) => t.category === d.category) || d);
  return {
    ...s,
    workspaces,
    badgeTemplates: mergedTemplates,
    users: s.users.map((u) => ({ ...u, workspaceIds: u.workspaceIds || (u.role === 'SUPER_ADMIN' ? [] : ['ws_shepower']) })),
    events: s.events.map((e) => ({ ...e, workspaceId: e.workspaceId || (/channeliam/i.test(e.name) ? 'ws_channeliam' : 'ws_shepower') })),
    // Firebase integration card replaced by Supabase.
    integrations: (s.integrations || []).map((i) =>
      (i.id as string) === 'firebase' ? createInitialSeedState().integrations.find((x) => x.id === 'supabase') || i : i
    ),
  };
}

/** Empty production state: configuration defaults only, no demo records. */
export function createEmptyState(): CRMDatabaseState {
  const now = new Date().toISOString();
  return {
    workspaces: [], // loaded from public.workspaces; never invented in the browser
    users: [],
    events: [],
    leads: [],
    contacts: [],
    registrations: [],
    tickets: [],
    attendance: [],
    badgeTemplates: buildDefaultBadgeTemplates(now),
    badgeLogs: [],
    payments: [],
    campaigns: [],
    messages: [],
    activities: [],
    integrations: buildDefaultIntegrations(now).map((i) => ({
      ...i,
      status: 'not_connected',
      fields: {},
      lastVerifiedAt: undefined,
      verificationMessage: 'Status is reported by the backend. Run "Check backend status".',
    })),
    settings: buildNeutralSettings(now), // replaced by public.org_settings once loaded
  };
}

export const serverStore: SupabaseMirrorStore | null =
  BACKEND_MODE === 'supabase' ? new SupabaseMirrorStore(createEmptyState) : null;

// Written so a production build drops the preview store and its demo records entirely.
// import.meta.env.DEV is the literal false in a production build, so the preview store and its demo records are dropped.
export const crmStore: CRMPersistenceAdapter =
  import.meta.env.DEV && BACKEND_MODE === 'local' ? new LocalReactiveStore() : serverStore!;

/** Cryptographically random id (Web Crypto). Server-issued ids are used for trusted records. */
export function createId(prefix: string): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 12);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

/** URL-safe random token with 128 bits of entropy. */
export function createSecureToken(bytesLen = 16): string {
  const bytes = new Uint8Array(bytesLen);
  crypto.getRandomValues(bytes);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}
