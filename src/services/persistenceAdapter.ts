import { CRMDatabaseState } from '../types/crm';
import { createInitialSeedState } from './seedData';

const STORAGE_KEY = 'shepower360_crm_db_v1';

/**
 * Modular Data Adapter Contract.
 * Swap `LocalReactiveStore` with a `FirestoreDataAdapter` when connecting Firebase manually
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
          return parsed;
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

export const crmStore: CRMPersistenceAdapter = new LocalReactiveStore();

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36).slice(-4);
  return `${prefix}_${ts}${rand}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function todayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}
