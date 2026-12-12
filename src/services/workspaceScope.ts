import { CRMDatabaseState, UserAccount } from '../types/crm';
import { authService } from './authService';
import { crmStore } from './persistenceAdapter';

/**
 * Active workspace selection (per browser) and the filter that applies
 * workspace isolation to everything the UI reads.
 *
 * This is a UX filter. The security boundary is server-side: in Supabase mode
 * Supabase Row Level Security only ever returns rows from the user's assigned workspaces
 * (see supabase/migrations/*_rls.sql), so this filter cannot be used
 * to see more than the backend allows.
 */
const KEY = 'channeliam_active_workspace';
const listeners = new Set<() => void>();
let active: string = (() => {
  try {
    return localStorage.getItem(KEY) || 'ALL';
  } catch {
    return 'ALL';
  }
})();

export const workspaceScope = {
  get(): string {
    return active;
  },
  set(id: string) {
    active = id;
    try {
      localStorage.setItem(KEY, id);
    } catch {
      /* ignore */
    }
    listeners.forEach((l) => l());
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};

export function allowedWorkspaceIds(state: CRMDatabaseState, user: UserAccount | null): string[] {
  if (!user) return [];
  if (user.role === 'SUPER_ADMIN') return state.workspaces.map((w) => w.id);
  return user.workspaceIds || [];
}

export function scopeStateToWorkspace(
  state: CRMDatabaseState,
  user: UserAccount | null,
  activeWorkspaceId: string
): CRMDatabaseState {
  if (!user) return state; // login screen needs users list in preview mode
  const allowed = new Set(allowedWorkspaceIds(state, user));
  const wsVisible = (ws?: string) =>
    (!ws ? allowed.has('ws_shepower') : allowed.has(ws)) &&
    (activeWorkspaceId === 'ALL' || (ws || 'ws_shepower') === activeWorkspaceId);

  const events = state.events.filter((e) => wsVisible(e.workspaceId));
  const eventIds = new Set(events.map((e) => e.id));
  const byEvent = <T extends { eventId?: string; workspaceId?: string }>(rows: T[]) =>
    rows.filter((r) => (r.eventId ? eventIds.has(r.eventId) : wsVisible(r.workspaceId)));

  return {
    ...state,
    workspaces: state.workspaces.filter((w) => allowed.has(w.id)),
    events,
    registrations: byEvent(state.registrations),
    tickets: byEvent(state.tickets),
    attendance: byEvent(state.attendance),
    badgeLogs: byEvent(state.badgeLogs),
    payments: byEvent(state.payments),
    campaigns: byEvent(state.campaigns),
    messages: byEvent(state.messages),
    activities: byEvent(state.activities),
    leads: state.leads.filter((l) =>
      l.interestedEventId && state.events.some((e) => e.id === l.interestedEventId)
        ? eventIds.has(l.interestedEventId)
        : wsVisible(l.workspaceId)
    ),
    contacts: state.contacts.filter((c) => wsVisible(c.workspaceId)),
  };
}

/** Store snapshot scoped to the current user + active workspace (for services such as analytics). */
export function getScopedState(): CRMDatabaseState {
  return scopeStateToWorkspace(crmStore.getState(), authService.getCurrentUser(), workspaceScope.get());
}
