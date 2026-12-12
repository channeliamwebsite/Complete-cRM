import React, { useState } from 'react';
import { Building2, Edit3, Plus } from 'lucide-react';
import { useRawCrmStore } from '../../hooks/useCrmStore';
import { authService } from '../../services/authService';
import { logActivity } from '../../services/activityService';
import { crmStore, nowIso } from '../../services/persistenceAdapter';
import { scopeStateToWorkspace, workspaceScope } from '../../services/workspaceScope';
import { WorkspaceRecord } from '../../types/crm';
import { ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';

/** Super Admin: manage brands/workspaces. Data isolation is keyed on workspaceId. */
export function WorkspacesPage() {
  // Counts per workspace must ignore the active-workspace filter (still limited to the user's own workspaces).
  const { workspaces, events, registrations, users } = scopeStateToWorkspace(useRawCrmStore(), authService.getCurrentUser(), 'ALL');
  const { notify } = useToast();
  const [editing, setEditing] = useState<WorkspaceRecord | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ id: '', name: '', brandName: '', primaryColor: '#0F2544', status: 'Active' as WorkspaceRecord['status'] });

  const openCreate = () => {
    setEditing(null);
    setForm({ id: '', name: '', brandName: '', primaryColor: '#0F2544', status: 'Active' });
    setOpen(true);
  };
  const openEdit = (w: WorkspaceRecord) => {
    setEditing(w);
    setForm({ id: w.id, name: w.name, brandName: w.brandName, primaryColor: w.primaryColor, status: w.status });
    setOpen(true);
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const actor = authService.assertPermission('manage_workspaces');
      const name = form.name.trim();
      if (name.length < 2) throw new Error('Workspace name is required.');
      const id = editing?.id || `ws_${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}`;
      if (!editing && workspaces.some((w) => w.id === id)) throw new Error('A workspace with that name already exists.');
      const now = nowIso();
      const record: WorkspaceRecord = {
        id,
        name,
        brandName: form.brandName.trim() || name,
        primaryColor: form.primaryColor,
        status: form.status,
        createdAt: editing?.createdAt || now,
        updatedAt: now,
      };
      crmStore.setState((prev) => ({
        ...prev,
        workspaces: editing ? prev.workspaces.map((w) => (w.id === id ? record : w)) : [...prev.workspaces, record],
      }));
      logActivity({
        entityType: 'team',
        entityId: id,
        actorId: actor.id,
        actorName: actor.fullName,
        action: editing ? 'Workspace Updated' : 'Workspace Created',
        details: record.name,
      });
      notify('success', editing ? 'Workspace Updated' : 'Workspace Created', record.name);
      setOpen(false);
    } catch (err) {
      notify('error', 'Workspace Error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">Workspaces</h2>
          <p className="text-xs text-slate-500">
            Each brand's events, registrations, contacts and attendance are isolated by workspace. Staff only see
            workspaces assigned to them in Team Management.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
        >
          <Plus className="h-3.5 w-3.5" />
          New Workspace
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {workspaces.map((w) => {
          const wsEvents = events.filter((e) => (e.workspaceId || 'ws_shepower') === w.id);
          const evIds = new Set(wsEvents.map((e) => e.id));
          const regCount = registrations.filter((r) => evIds.has(r.eventId)).length;
          const staff = users.filter((u) => u.role !== 'SUPER_ADMIN' && (u.workspaceIds || []).includes(w.id)).length;
          return (
            <div key={w.id} className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="h-8 w-8 rounded flex items-center justify-center text-white" style={{ backgroundColor: w.primaryColor }}>
                    <Building2 className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900 font-display">{w.name}</div>
                    <div className="font-mono text-[10px] text-slate-500">{w.id}</div>
                  </div>
                </div>
                <StatusLabel tone={w.status === 'Active' ? 'success' : 'neutral'} label={w.status} />
              </div>
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded bg-slate-50 py-2">
                  <div className="font-semibold text-slate-900">{wsEvents.length}</div>
                  <div className="text-[10px] text-slate-500">Events</div>
                </div>
                <div className="rounded bg-slate-50 py-2">
                  <div className="font-semibold text-slate-900">{regCount}</div>
                  <div className="text-[10px] text-slate-500">Registrations</div>
                </div>
                <div className="rounded bg-slate-50 py-2">
                  <div className="font-semibold text-slate-900">{staff}</div>
                  <div className="text-[10px] text-slate-500">Staff</div>
                </div>
              </div>
              <div className="flex justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    workspaceScope.set(w.id);
                    notify('info', 'Workspace Selected', `Showing ${w.name} data.`);
                  }}
                  className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Open
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(w)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <ModalDialog open={open} onClose={() => setOpen(false)} title={editing ? 'Edit Workspace' : 'New Workspace'}>
        <form onSubmit={save} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Name *</span>
            <input
              required
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2"
            />
          </label>
          <label className="block space-y-1">
            <span className="font-medium text-slate-700">Brand name (shown on badges)</span>
            <input
              value={form.brandName}
              onChange={(e) => setForm({ ...form, brandName: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Brand colour</span>
              <input
                type="color"
                value={form.primaryColor}
                onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
                className="h-9 w-full rounded border border-slate-200"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Status</span>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as WorkspaceRecord['status'] })}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              >
                <option value="Active">Active</option>
                <option value="Archived">Archived</option>
              </select>
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-slate-200 px-4 py-2">
              Cancel
            </button>
            <button type="submit" className="rounded-md bg-[#0F2544] px-4 py-2 font-medium text-white">
              Save
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
