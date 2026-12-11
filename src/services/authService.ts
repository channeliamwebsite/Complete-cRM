import { NavModuleId, UserAccount, UserRole } from '../types/crm';
import { crmStore, nowIso } from './persistenceAdapter';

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
  | 'manage_settings';

export const ROLE_LABELS: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Admin',
  REGISTRATION_TEAM: 'Registration Team',
  SCANNER_VOLUNTEER: 'Scanner / Volunteer',
  MARKETING_TEAM: 'Marketing Team',
};

export const ROLE_PERMISSIONS: Record<UserRole, CRMPermission[]> = {
  SUPER_ADMIN: [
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

export const authService = {
  getCurrentUser(): UserAccount | null {
    try {
      const stored = localStorage.getItem(AUTH_SESSION_KEY);
      if (stored === 'SIGNED_OUT') {
        return null;
      }
      const users = crmStore.getState().users;
      if (stored) {
        const found = users.find((u) => u.id === stored && u.status === 'Active');
        if (found) return found;
      }
      // Default to first active Super Admin on fresh preview load
      const fallback = users.find((u) => u.role === 'SUPER_ADMIN' && u.status === 'Active') || users[0] || null;
      if (fallback) {
        localStorage.setItem(AUTH_SESSION_KEY, fallback.id);
      }
      return fallback;
    } catch {
      return crmStore.getState().users[0] || null;
    }
  },

  login(email: string, passwordOrPin: string): { success: boolean; user?: UserAccount; error?: string } {
    const normalized = email.trim().toLowerCase();
    const user = crmStore.getState().users.find(
      (u) => u.email.toLowerCase() === normalized
    );
    if (!user) {
      return { success: false, error: 'No team account found for that email address.' };
    }
    if (user.status !== 'Active') {
      return { success: false, error: 'This account is inactive. Contact a Super Admin.' };
    }
    if (user.passwordHashOrPin !== passwordOrPin) {
      return { success: false, error: 'Invalid password or access PIN.' };
    }

    localStorage.setItem(AUTH_SESSION_KEY, user.id);
    crmStore.setState((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === user.id ? { ...u, lastActiveAt: nowIso() } : u)),
    }));
    return { success: true, user };
  },

  switchSessionUser(userId: string): { success: boolean; user?: UserAccount; error?: string } {
    const user = crmStore.getState().users.find((u) => u.id === userId && u.status === 'Active');
    if (!user) {
      return { success: false, error: 'Target user account is unavailable or inactive.' };
    }
    localStorage.setItem(AUTH_SESSION_KEY, user.id);
    crmStore.setState((prev) => ({
      ...prev,
      users: prev.users.map((u) => (u.id === user.id ? { ...u, lastActiveAt: nowIso() } : u)),
    }));
    return { success: true, user };
  },

  logout(): void {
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
