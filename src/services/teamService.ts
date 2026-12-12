import { OrganizationSettings, UserAccount, UserRole } from '../types/crm';
import { logActivity } from './activityService';
import { authService, ROLE_LABELS } from './authService';
import { createId, crmStore, nowIso } from './persistenceAdapter';

export const teamService = {
  listUsers(): UserAccount[] {
    return crmStore.getState().users;
  },

  createUser(input: {
    fullName: string;
    email: string;
    phone: string;
    role: UserRole;
    assignedEventIds: string[];
    workspaceIds?: string[];
    passwordHashOrPin: string;
  }): UserAccount {
    if (!input.passwordHashOrPin || input.passwordHashOrPin.length < 8) {
      throw new Error('Password must be at least 8 characters.');
    }
    const actor = authService.assertPermission('manage_team');
    const existing = this.listUsers().find(
      (u) => u.email.toLowerCase() === input.email.trim().toLowerCase()
    );
    if (existing) {
      throw new Error(`A team member with email ${input.email} already exists.`);
    }

    const now = nowIso();
    const user: UserAccount = {
      id: createId('usr'),
      fullName: input.fullName.trim(),
      email: input.email.trim().toLowerCase(),
      phone: input.phone.trim(),
      role: input.role,
      assignedEventIds: input.assignedEventIds,
      workspaceIds: input.workspaceIds || [],
      status: 'Active',
      passwordHashOrPin: input.passwordHashOrPin,
      lastActiveAt: now,
      createdAt: now,
    };

    crmStore.setState((prev) => ({
      ...prev,
      users: [...prev.users, user],
    }));

    logActivity({
      entityType: 'team',
      entityId: user.id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Team Member Added',
      details: `${user.fullName} added as ${ROLE_LABELS[user.role]}`,
    });

    return user;
  },

  updateUser(id: string, patch: Partial<Omit<UserAccount, 'id' | 'createdAt'>>): UserAccount {
    const actor = authService.assertPermission('manage_team');
    let updated: UserAccount | undefined;

    crmStore.setState((prev) => ({
      ...prev,
      users: prev.users.map((u) => {
        if (u.id !== id) return u;
        const clean = { ...patch };
        if (!clean.passwordHashOrPin) delete clean.passwordHashOrPin;
        updated = { ...u, ...clean };
        return updated;
      }),
    }));

    if (!updated) throw new Error('Team member not found.');

    logActivity({
      entityType: 'team',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Team Member Updated',
      details: `Updated ${updated.fullName} (${ROLE_LABELS[updated.role]} · ${updated.status})`,
    });

    return updated;
  },

  deleteUser(id: string): void {
    const actor = authService.assertPermission('manage_team');
    if (actor.id === id) {
      throw new Error('You cannot delete your own active Super Admin account.');
    }
    const target = this.listUsers().find((u) => u.id === id);
    if (!target) throw new Error('User not found.');

    crmStore.setState((prev) => ({
      ...prev,
      users: prev.users.filter((u) => u.id !== id),
    }));

    logActivity({
      entityType: 'team',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Team Member Removed',
      details: `Removed ${target.fullName}`,
    });
  },

  getSettings(): OrganizationSettings {
    return crmStore.getState().settings;
  },

  updateSettings(patch: Partial<OrganizationSettings>): OrganizationSettings {
    const actor = authService.assertPermission('manage_settings');
    let next!: OrganizationSettings;
    crmStore.setState((prev) => {
      next = { ...prev.settings, ...patch, updatedAt: nowIso() };
      return { ...prev, settings: next };
    });

    logActivity({
      entityType: 'team',
      entityId: 'settings',
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Organization Settings Updated',
      details: `Updated configuration for ${next.brandName}`,
    });

    return next;
  },
};
