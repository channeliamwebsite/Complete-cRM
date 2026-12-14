import React, { useState } from 'react';
import { Download, RotateCcw, Save, Trash2 } from 'lucide-react';
import { crmStore } from '../../services/persistenceAdapter';
import { authService } from '../../services/authService';
import { teamService } from '../../services/teamService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { ConfirmDialog, useToast } from '../ui/CrmUi';

export function SettingsPage() {
  const { settings } = useCrmStore();
  const { notify } = useToast();

  const [formState, setFormState] = useState(settings);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      teamService.updateSettings(formState);
      notify('success', 'Settings Saved', 'Organization & registration preferences updated.');
    } catch (err) {
      notify('error', 'Save Failed', (err as Error).message);
    }
  };

  const handleExportJson = () => {
    const json = crmStore.exportSnapshotJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shepower360_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('success', 'Backup Downloaded', 'Full JSON workspace snapshot exported.');
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 font-display">Workspace Settings</h2>
        <p className="text-xs text-slate-500">
          Configure Channeliam / ShePower 360 organization metadata, check-in validation rules, and
          data management.
        </p>
      </div>

      <form onSubmit={handleSave} className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Organization Name
            </label>
            <input
              required
              value={formState.organizationName}
              onChange={(e) => setFormState({ ...formState, organizationName: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Platform Brand</label>
            <input
              required
              value={formState.brandName}
              onChange={(e) => setFormState({ ...formState, brandName: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Support Email</label>
            <input
              type="email"
              value={formState.supportEmail}
              onChange={(e) => setFormState({ ...formState, supportEmail: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Support Phone</label>
            <input
              value={formState.supportPhone}
              onChange={(e) => setFormState({ ...formState, supportPhone: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Default Reg ID Prefix
            </label>
            <input
              value={formState.registrationIdPrefix}
              onChange={(e) =>
                setFormState({ ...formState, registrationIdPrefix: e.target.value.toUpperCase() })
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-2.5 text-xs text-slate-700">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={formState.requirePaymentForCheckIn}
              onChange={(e) =>
                setFormState({ ...formState, requirePaymentForCheckIn: e.target.checked })
              }
            />
            Require Paid or Complimentary payment status before QR scanner approves entry
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={formState.allowDuplicateEmailsAcrossEvents}
              onChange={(e) =>
                setFormState({
                  ...formState,
                  allowDuplicateEmailsAcrossEvents: e.target.checked,
                })
              }
            />
            Allow the same contact email to register across multiple distinct events
          </label>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
          >
            <Save className="h-3.5 w-3.5" />
            Save Settings
          </button>
        </div>
      </form>

      {/* Data Backup & Reset */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 font-display">
            {authService.isPreviewMode() ? 'Local Preview Data & Backup' : 'Data Export'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {authService.isPreviewMode()
              ? 'Export the preview state, restore development preview records, or clear them.'
              : 'Download the records you can see as JSON. Use Supabase backups to restore the database.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON Snapshot
          </button>
          {authService.isPreviewMode() && (<>
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Preview Data
          </button>
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-100"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All Records (Blank Slate)
          </button>
          </>)}
        </div>
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="Reset Preview Dataset?"
        message="This restores the default ShePower Summit 2027, Masterclass, Networking, and Channeliam preview records."
        confirmLabel="Reset Data"
        onConfirm={() => {
          crmStore.resetToPreviewData();
          setConfirmReset(false);
          notify('success', 'Preview Data Restored', 'Default sample records loaded.');
        }}
        onCancel={() => setConfirmReset(false)}
      />

      <ConfirmDialog
        open={confirmClear}
        title="Clear All CRM Records?"
        message="This removes all events, leads, contacts, registrations, payments, and tickets from local storage while preserving team accounts and badge templates."
        confirmLabel="Clear Everything"
        destructive
        onConfirm={() => {
          crmStore.clearToEmptyDatabase();
          setConfirmClear(false);
          notify('info', 'Workspace Cleared', 'All transactional collections are now empty.');
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </div>
  );
}
