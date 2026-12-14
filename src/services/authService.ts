import { RealtimeChannel } from '@supabase/supabase-js';
import { BACKEND_CONFIG_ERROR, fromDb, getSupabase, isServerMode } from '../lib/backend';
import { NavModuleId, UserAccount, UserRole } from '../types/crm';
import { crmStore, nowIso, serverStore } from './persistenceAdapter';

const AUTH_SESSION_KEY = 'shepower360_active_user_id';

export type CRMPermission =
  | 'view_overview'
  | 'manage_events'
  | 'manage_registrations'
  | 'approve_registrations'
  | 'manage_leads'
  | 'manage_contacts'
  | 'view_attendees'
  | 'use_scanner'
  | 'manage_badges'
  | 'manage_campaigns'
  | 'view_communications'
  | 'manage_payments'
  | 'view_analytics'
  | 'manage_integrations'
  | 'manage_team'
  | 'manage_settings'
  | 'manage_workspaces'
  | 'manual_check_in'
  | 'reprint_badges';

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  REGISTRATION_TEAM: 'Registration Team',
  SCANNER_VOLUNTEER: 'Scanner / Volunteer',
  MARKETING_TEAM: 'Marketing Team',
};

export const ROLE_PERMISSIONS: Record<UserRole, CRMPermission[]> = {
  SUPER_ADMIN: [
    'manage_workspaces',
    'manual_check_in',
    'reprint_badges',
    'view_overview',
    'manage_events',
    'manage_registrations',
    'approve_registrations',
    'manage_leads',
    'manage_contacts',
    'view_attendees',
    'use_scanner',
    'manage_badges',
    'manage_campaigns',
    'view_communications',
    'manage_payments',
    'view_analytics',
    'manage_integrations',
    'manage_team',
    'manage_settings',
  ],
  ADMIN: [
    'manual_check_in',
    'reprint_badges',
    'view_overview',
    'manage_events',
    'manage_registrations',
    'approve_registrations',
    'manage_leads',
    'manage_contacts',
    'view_attendees',
    'use_scanner',
    'manage_badges',
    'manage_campaigns',
    'view_communications',
    'manage_payments',
    'view_analytics',
  ],
  REGISTRATION_TEAM: [
    'manual_check_in',
    'reprint_badges',
    'view_overview',
    'manage_registrations',
    'approve_registrations',
    'manage_contacts',
    'view_attendees',
    'use_scanner',
    'manage_badges',
    'view_communications',
  ],
  SCANNER_VOLUNTEER: [
    'view_attendees',
    'use_scanner',
  ],
  MARKETING_TEAM: [
    'view_overview',
    'manage_leads',
    'manage_contacts',
    'manage_campaigns',
    'view_communications',
    'view_analytics',
  ],
};

export const MODULE_REQUIRED_PERMISSION: Record<NavModuleId, CRMPermission> = {
  overview: 'view_overview',
  workspaces: 'manage_workspaces',
  sponsors: 'manage_contacts',
  speakers: 'manage_contacts',
  events: 'manage_events',
  registrations: 'manage_registrations',
  leads: 'manage_leads',
  contacts: 'manage_contacts',
  attendees: 'view_attendees',
  scanner: 'use_scanner',
  badges: 'manage_badges',
  campaigns: 'manage_campaigns',
  communications: 'view_communications',
  payments: 'manage_payments',
  analytics: 'view_analytics',
  integrations: 'manage_integrations',
  team: 'manage_team',
  settings: 'manage_settings',
};

/** Signed-in staff user (Supabase mode). Local mode reads the session from localStorage. */
let serverUser: UserAccount | null = null;
let serverAuthResolved = false;
let authInitialised = false;
/** Set when the user arrived from an invite / password-recovery link and must choose a password. */
let passwordSetupRequired = false;
let profileChannel: RealtimeChannel | null = null;
const authListeners = new Set<(u: UserAccount | null) => void>();
/** Why a signed-in Auth account could not open the CRM (shown on the sign-in screen). */
let profileError = '';

function emitAuth() {
  authListeners.forEach((fn) => fn(serverUser));
}

/** Fields whose change must re-apply access (role, workspaces, deactivation). */
const accessKey = (u: { id: string; role: string; status: string; workspaceIds?: string[]; assignedEventIds?: string[] }) =>
  [u.id, u.role, u.status, (u.workspaceIds || []).join(','), (u.assignedEventIds || []).join(',')].join('|');

let profileChannelUid: string | null = null;

function watchProfile(uid: string | null) {
  if (profileChannelUid === uid) return;
  const sb = getSupabase();
  if (profileChannel) void sb.removeChannel(profileChannel);
  profileChannel = null;
  profileChannelUid = uid;
  if (!uid) return;
  // Role / workspace / deactivation changes apply immediately. last_active_at updates are ignored.
  profileChannel = sb
    .channel(`profile-${uid}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'staff_profiles', filter: `id=eq.${uid}` }, (payload) => {
      const next = payload.eventType === 'DELETE' ? null : fromDb<UserAccount>(payload.new);
      if (!next || !serverUser || accessKey(next) !== accessKey(serverUser)) void resolveProfile(uid);
    })
    .subscribe();
}

/** Loads the staff profile (role, workspaces); an account without an Active profile is treated as signed out. */
async function resolveProfile(uid: string | null): Promise<void> {
  const sb = getSupabase();
  if (!uid) {
    watchProfile(null);
    serverUser = null;
    serverAuthResolved = true;
    serverStore?.stop();
    emitAuth();
    return;
  }
  const { data, error } = await sb.from('staff_profiles').select('*').eq('id', uid).maybeSingle();
  if (error) console.error('[auth] staff profile unavailable:', error.message);
  const profile = data ? fromDb<UserAccount>(data) : null;
  profileError = error
    ? `Signed in, but your staff profile could not be loaded (${error.message}). Contact a Super Admin.`
    : !profile
      ? 'Signed in, but no staff profile exists for this account. Contact a Super Admin.'
      : profile.status !== 'Active'
        ? 'This account is inactive. Contact a Super Admin.'
        : '';
  const previous = serverUser;
  if (!profile || profile.status !== 'Active') {
    watchProfile(null);
    serverUser = null;
    serverStore?.stop();
    void sb.auth.signOut(); // do not leave a session that cannot use the CRM
  } else {
    serverUser = { ...profile, workspaceIds: profile.workspaceIds || [], assignedEventIds: profile.assignedEventIds || [] };
    if (!previous || accessKey(previous) !== accessKey(serverUser)) serverStore?.start(serverUser);
    if (previous?.id !== uid) {
      void sb.from('staff_profiles').update({ last_active_at: new Date().toISOString() }).eq('id', uid); // once per sign-in
    }
    watchProfile(uid);
  }
  serverAuthResolved = true;
  emitAuth();
}

export const authService = {
  /** True when running against the local preview store (demo data, preview credentials). */
  isPreviewMode(): boolean {
    return !isServerMode();
  },

  /** Subscribe to authentication changes (resolved staff profile, or null). */
  onAuthChange(listener: (user: UserAccount | null) => void): () => void {
    authListeners.add(listener);
    if (isServerMode()) {
      if (serverAuthResolved) listener(serverUser);
    } else {
      listener(this.getCurrentUser());
    }
    return () => {
      authListeners.delete(listener);
    };
  },

  initServerAuth(): void {
    if (!isServerMode() || BACKEND_CONFIG_ERROR || authInitialised) return;
    authInitialised = true;
    // Read before the client consumes the URL tokens.
    passwordSetupRequired = /type=(invite|recovery)/.test(window.location.hash + window.location.search);
    const sb = getSupabase();
    let lastUid: string | null | undefined;
    sb.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        passwordSetupRequired = true;
        emitAuth();
      }
      const uid = session?.user.id ?? null;
      if (uid === lastUid && serverAuthResolved) return; // token refresh
      lastUid = uid;
      // Defer: Supabase recommends not awaiting other calls inside this callback.
      setTimeout(() => void resolveProfile(uid), 0);
    });
  },

  getCurrentUser(): UserAccount | null {
    if (isServerMode()) return serverUser;
    try {
      const stored = localStorage.getItem(AUTH_SESSION_KEY);
      if (!stored || stored === 'SIGNED_OUT') return null;
      return crmStore.getState().users.find((u) => u.id === stored && u.status === 'Active') || null;
    } catch {
      return null;
    }
  },

  async login(email: string, passwordOrPin: string): Promise<{ success: boolean; user?: UserAccount; error?: string }> {
    const normalized = email.trim().toLowerCase();
    if (!normalized || !passwordOrPin) {
      return { success: false, error: 'Enter your email and password.' };
    }

    if (isServerMode()) {
      const { error } = await getSupabase().auth.signInWithPassword({ email: normalized, password: passwordOrPin });
      if (!error) return { success: true };
      if (error.status === 429) return { success: false, error: 'Too many attempts. Try again later or reset your password.' };
      return { success: false, error: 'Invalid email or password.' };
    }

    const user = crmStore.getState().users.find((u) => u.email.toLowerCase() === normalized);
    if (!user || user.passwordHashOrPin !== passwordOrPin) {
      return { success: false, error: 'Invalid email or password.' };
    }
    if (user.status !== 'Active') {
      return { success: false, error: 'This account is inactive. Contact a Super Admin.' };
    }
    localStorage.setItem(AUTH_SESSION_KEY, user.id);
    crmStore.setState((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === user.id ? { ...u, lastActiveAt: nowIso() } : u)),
    }));
    return { success: true, user };
  },

  async sendPasswordReset(email: string): Promise<void> {
    if (!isServerMode()) throw new Error('Password reset is only available when Supabase Auth is configured.');
    const { error } = await getSupabase().auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: window.location.origin,
    });
    if (error) throw new Error(error.message);
  },

  /** After a recovery / invite link: set the new password for the signed-in account. */
  async updatePassword(password: string): Promise<void> {
    if (password.length < 8) throw new Error('Password must be at least 8 characters.');
    const { error } = await getSupabase().auth.updateUser({ password });
    if (error) throw new Error(error.message);
    passwordSetupRequired = false;
    history.replaceState(null, '', window.location.pathname);
    emitAuth();
  },

  /** Last reason a signed-in account was refused (empty when none). */
  getProfileError(): string {
    return profileError;
  },

  isPasswordSetupRequired(): boolean {
    return isServerMode() && passwordSetupRequired;
  },

  /** LOCAL PREVIEW ONLY: switch between demo accounts to test role permissions. */
  switchSessionUser(userId: string): { success: boolean; user?: UserAccount; error?: string } {
    if (isServerMode()) {
      return { success: false, error: 'Role switching is disabled in production. Sign in as the other user.' };
    }
    const user = crmStore.getState().users.find((u) => u.id === userId && u.status === 'Active');
    if (!user) {
      return { success: false, error: 'Target user account is unavailable or inactive.' };
    }
    localStorage.setItem(AUTH_SESSION_KEY, user.id);
    return { success: true, user };
  },

  async logout(): Promise<void> {
    if (isServerMode()) {
      await getSupabase().auth.signOut();
      return;
    }
    localStorage.setItem(AUTH_SESSION_KEY, 'SIGNED_OUT');
  },

  hasPermission(permission: CRMPermission, user?: UserAccount | null): boolean {
    const active = user ?? this.getCurrentUser();
    if (!active || active.status !== 'Active') return false;
    return ROLE_PERMISSIONS[active.role].includes(permission);
  },

  canAccessModule(moduleId: NavModuleId, user?: UserAccount | null): boolean {
    const perm = MODULE_REQUIRED_PERMISSION[moduleId];
    return this.hasPermission(perm, user);
  },

  /** Workspaces the user may see. Super Admin: all. */
  canAccessWorkspace(workspaceId: string | undefined, user?: UserAccount | null): boolean {
    const active = user ?? this.getCurrentUser();
    if (!active) return false;
    if (active.role === 'SUPER_ADMIN') return true;
    if (!workspaceId) return false;
    return active.workspaceIds.includes(workspaceId);
  },

  getDefaultModuleForUser(user?: UserAccount | null): NavModuleId {
    const active = user ?? this.getCurrentUser();
    if (!active) return 'overview';
    if (active.role === 'SCANNER_VOLUNTEER') return 'scanner';
    if (this.canAccessModule('overview', active)) return 'overview';
    return 'attendees';
  },

  assertPermission(permission: CRMPermission): UserAccount {
    const user = this.getCurrentUser();
    if (!user) {
      throw new Error('Authentication required.');
    }
    if (!this.hasPermission(permission, user)) {
      throw new Error(`Access denied: ${ROLE_LABELS[user.role]} cannot perform this action.`);
    }
    return user;
  },
};
