import React, { useState } from 'react';
import { Edit3, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { authService, ROLE_LABELS, ROLE_PERMISSIONS } from '../../services/authService';
import { backendGateway } from '../../services/backendGateway';
import { formatDateTime } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { UserAccount, UserRole } from '../../types/crm';
import { ConfirmDialog, ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';

const ALL_ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'REGISTRATION_TEAM',
  'SCANNER_VOLUNTEER',
  'MARKETING_TEAM',
];

export function TeamPage() {
  const { users, events, workspaces } = useCrmStore();
  const preview = authService.isPreviewMode();
  const [saving, setSaving] = useState(false);
  const { notify } = useToast();

  const [formOpen, setFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserAccount | null>(null);

  const [formState, setFormState] = useState({
    fullName: '',
    email: '',
    phone: '',
    role: 'REGISTRATION_TEAM' as UserRole,
    assignedEventIds: [] as string[],
    workspaceIds: [] as string[],
    status: 'Active' as 'Active' | 'Inactive',
    passwordHashOrPin: '',
  });

  const openCreate = () => {
    setEditingUser(null);
    setFormState({
      fullName: '',
      email: '',
      phone: '',
      role: 'REGISTRATION_TEAM',
      assignedEventIds: [],
      workspaceIds: workspaces.slice(0, 1).map((w) => w.id),
      status: 'Active',
      passwordHashOrPin: '',
    });
    setFormOpen(true);
  };

  const openEdit = (u: UserAccount) => {
    setEditingUser(u);
    setFormState({
      fullName: u.fullName,
      email: u.email,
      phone: u.phone,
      role: u.role,
      assignedEventIds: u.assignedEventIds,
      workspaceIds: u.workspaceIds || [],
      status: u.status,
      passwordHashOrPin: u.passwordHashOrPin || '',
    });
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(formState.email.trim())) {
      notify('error', 'Invalid Email', 'Enter a valid work email address.');
      return;
    }
    if (formState.role !== 'SUPER_ADMIN' && formState.workspaceIds.length === 0) {
      notify('error', 'Workspace Required', 'Assign at least one workspace.');
      return;
    }
    if (preview && !editingUser && formState.passwordHashOrPin.length < 8) {
      notify('error', 'Weak Password', 'Preview passwords must be at least 8 characters.');
      return;
    }
    setSaving(true);
    try {
      await backendGateway.saveStaffUser({ ...formState, id: editingUser?.id });
      notify(
        'success',
        editingUser ? 'Team Member Updated' : 'Team Member Added',
        editingUser
          ? `${formState.fullName} saved.`
          : preview
            ? `${formState.fullName} can now sign in.`
            : `Account created. A password-setup email was sent to ${formState.email}.`
      );
      setFormOpen(false);
    } catch (err) {
      notify('error', 'Team Error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Team Management &amp; Access Control
          </h2>
          <p className="text-xs text-slate-500">
            Manage individual login credentials, event assignments, and role-based permissions.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Team Member
        </button>
      </div>

      {/* Team Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Member</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Assigned Events</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Last Active</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{u.fullName}</div>
                    <div className="text-[11px] text-slate-500">
                      {u.email} · {u.phone}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel tone="brand" label={ROLE_LABELS[u.role]} />
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {u.role === 'SUPER_ADMIN' || u.assignedEventIds.length === 0
                      ? 'All Events'
                      : u.assignedEventIds
                          .map((id) => events.find((e) => e.id === id)?.code || id)
                          .join(', ')}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      tone={u.status === 'Active' ? 'success' : 'neutral'}
                      label={u.status}
                    />
                  </td>
                  <td className="px-4 py-3 text-slate-500 tabular-nums">
                    {formatDateTime(u.lastActiveAt)}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                    <button
                      type="button"
                      onClick={() => openEdit(u)}
                      className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(u)}
                      className="rounded p-1.5 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Role Permissions Matrix */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-[#0F2544]" />
          <h3 className="text-sm font-semibold text-slate-900 font-display">
            RBAC Permissions Matrix (Enforced in UI &amp; Service Layer)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Role</th>
                <th className="px-4 py-2.5 font-medium">Capabilities Granted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ALL_ROLES.map((role) => (
                <tr key={role}>
                  <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                    {ROLE_LABELS[role]}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {ROLE_PERMISSIONS[role].map((p) => p.replace(/_/g, ' ')).join(' · ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit User Modal */}
      <ModalDialog
        open={formOpen}
        title={editingUser ? `Edit Member — ${editingUser.fullName}` : 'Add Team Member'}
        subtitle="Assign role permissions and individual sign-in credentials."
        onClose={() => setFormOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                required
                value={formState.fullName}
                onChange={(e) => setFormState({ ...formState, fullName: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Email *</label>
              <input
                type="email"
                required
                value={formState.email}
                onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                value={formState.phone}
                onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role *</label>
              <select
                value={formState.role}
                onChange={(e) => setFormState({ ...formState, role: e.target.value as UserRole })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {ALL_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={formState.status}
                onChange={(e) =>
                  setFormState({ ...formState, status: e.target.value as 'Active' | 'Inactive' })
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          {preview ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Preview Password (min 8 chars) {editingUser ? '' : '*'}
              </label>
              <input
                type="password"
                required={!editingUser}
                value={formState.passwordHashOrPin}
                onChange={(e) => setFormState({ ...formState, passwordHashOrPin: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
          ) : (
            <p className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-600">
              Passwords are never set here. New members receive an email invite to set their own password.
            </p>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Workspaces {formState.role === 'SUPER_ADMIN' ? '(Super Admin sees all)' : '*'}
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {workspaces.map((w) => {
                const checked = formState.workspaceIds.includes(w.id);
                return (
                  <label key={w.id} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setFormState({
                          ...formState,
                          workspaceIds: checked
                            ? formState.workspaceIds.filter((x) => x !== w.id)
                            : [...formState.workspaceIds, w.id],
                        })
                      }
                    />
                    <span className="truncate">{w.name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Assigned Events (leave empty for all events)
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {events.map((ev) => {
                const checked = formState.assignedEventIds.includes(ev.id);
                return (
                  <label key={ev.id} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        const next = checked
                          ? formState.assignedEventIds.filter((x) => x !== ev.id)
                          : [...formState.assignedEventIds, ev.id];
                        setFormState({ ...formState, assignedEventIds: next });
                      }}
                    />
                    <span className="truncate">{ev.name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white disabled:opacity-60"
            >
              {editingUser ? 'Save Changes' : 'Create Account'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove Team Member?"
        message={`Delete login access for ${deleteTarget?.fullName}?`}
        confirmLabel="Remove Member"
        destructive
        onConfirm={async () => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (!target) return;
          try {
            await backendGateway.deleteStaffUser(target.id);
            notify('info', 'Member Removed', `${target.fullName} deleted.`);
          } catch (err) {
            notify('error', 'Action Blocked', (err as Error).message);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
