import React, { useState } from 'react';
import { CheckCircle2, Globe, PlugZap, Send, ShieldAlert, Unplug } from 'lucide-react';
import { integrationService } from '../../services/integrationService';
import { authService } from '../../services/authService';
import { backendGateway } from '../../services/backendGateway';
import { REGISTRATION_CATEGORIES } from '../../services/registrationService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { SUPABASE_FUNCTIONS_URL } from '../../lib/backend';
import { IntegrationConfigRecord, IntegrationProviderId, RegistrationCategory } from '../../types/crm';
import { ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';

const DATABASE_TABLES = [
  'staff_profiles',
  'workspaces',
  'contacts',
  'leads',
  'events',
  'registrations',
  'payments',
  'tickets',
  'attendance',
  'badge_templates',
  'badge_logs',
  'sponsors',
  'campaigns',
  'messages',
  'activities',
  'integrations',
];

export function IntegrationsPage() {
  const { integrations, events } = useCrmStore();
  const { notify } = useToast();
  const preview = authService.isPreviewMode();
  const [checking, setChecking] = useState(false);
  const fnBase = SUPABASE_FUNCTIONS_URL || '(set VITE_SUPABASE_URL to show function URLs)';

  const handleBackendCheck = async () => {
    setChecking(true);
    try {
      const res = await backendGateway.refreshIntegrationStatus();
      const ok = res.filter((r) => r.status === 'connected').length;
      notify(ok === res.length ? 'success' : 'info', 'Backend Check Complete', `${ok} of ${res.length} providers connected.`);
    } catch (err) {
      notify('error', 'Backend Check Failed', (err as Error).message);
    } finally {
      setChecking(false);
    }
  };

  const [editing, setEditing] = useState<IntegrationConfigRecord | null>(null);
  const [draftFields, setDraftFields] = useState<Record<string, string>>({});
  const [wpTestOpen, setWpTestOpen] = useState(false);
  const [wpPayload, setWpPayload] = useState({
    submissionType: 'registration' as 'registration' | 'lead',
    eventId: events[0]?.id || '',
    fullName: 'Devika Ramesh',
    email: 'devika@coastaltech.in',
    phone: '+91 98470 91234',
    company: 'CoastalTech Solutions',
    designation: 'Founder',
    city: 'Kochi',
    category: 'Delegate' as RegistrationCategory,
  });

  const openConfig = (item: IntegrationConfigRecord) => {
    setEditing(item);
    setDraftFields({ ...item.fields });
  };

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    try {
      const updated = integrationService.updateFields(editing.id, draftFields);
      setEditing(updated);
      notify('info', 'Credentials Saved', 'Run Verify Connection to activate this integration.');
    } catch (err) {
      notify('error', 'Save Failed', (err as Error).message);
    }
  };

  const handleVerify = (id: IntegrationProviderId) => {
    try {
      const res = integrationService.verifyConnection(id);
      if (editing?.id === id) setEditing(res.record);
      notify(res.success ? 'success' : 'error', res.success ? 'Connected' : 'Verification Failed', res.message);
    } catch (err) {
      notify('error', 'Error', (err as Error).message);
    }
  };

  const handleWpSimulate = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = integrationService.ingestWordPressWebhook(wpPayload);
      notify(res.duplicateSkipped ? 'info' : 'success', 'WordPress Webhook Processed', res.message);
      setWpTestOpen(false);
    } catch (err) {
      notify('error', 'Webhook Error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Integrations &amp; Architecture Readiness
          </h2>
          <p className="text-xs text-slate-500">
            Configure external connectors. Integrations remain marked Not Connected until credentials
            are saved and verified.
          </p>
        </div>
        {!preview && (
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleBackendCheck()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B] disabled:opacity-60"
          >
            <PlugZap className="h-3.5 w-3.5" />
            {checking ? 'Checking…' : 'Check Backend Status'}
          </button>
        )}
        {preview && (
        <button
          type="button"
          onClick={() => setWpTestOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Globe className="h-3.5 w-3.5 text-[#0F2544]" />
          Simulate Website Registration (preview)
        </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {integrations.map((item) => (
          <div
            key={item.id}
            className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between space-y-4"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 font-display">{item.name}</h3>
                <StatusLabel
                  tone={
                    item.status === 'connected'
                      ? 'success'
                      : item.status === 'configured_unverified'
                        ? 'warning'
                        : item.status === 'error'
                          ? 'danger'
                          : 'neutral'
                  }
                  label={
                    item.status === 'connected'
                      ? 'Connected'
                      : item.status === 'configured_unverified'
                        ? 'Unverified'
                        : item.status === 'error'
                          ? 'Error'
                          : 'Not Connected'
                  }
                />
              </div>
              <p className="text-xs text-slate-600">{item.subtitle}</p>
              {item.verificationMessage && (
                <div className="rounded bg-slate-50 border border-slate-100 p-2.5 text-[11px] text-slate-600 flex items-start gap-1.5">
                  {item.status === 'connected' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <span>{item.verificationMessage}</span>
                </div>
              )}
            </div>

            {!preview ? (
              <p className="border-t border-slate-100 pt-3 text-[11px] text-slate-500">
                Credentials are Cloud Functions secrets (see DEPLOYMENT.md). Status above is reported by the backend.
              </p>
            ) : (
            <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => openConfig(item)}
                className="rounded-md bg-[#0F2544] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#16325B]"
              >
                Configure
              </button>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleVerify(item.id)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <PlugZap className="h-3.5 w-3.5" />
                  Verify
                </button>
                {item.status === 'connected' && (
                  <button
                    type="button"
                    onClick={() => {
                      integrationService.disconnect(item.id);
                      notify('info', 'Disconnected', `${item.name} disconnected.`);
                    }}
                    className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:text-red-600"
                    title="Disconnect"
                  >
                    <Unplug className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            )}
          </div>
        ))}
      </div>

      {/* Website / payment endpoints */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-2 text-xs">
        <h3 className="text-sm font-semibold text-slate-900 font-display">Website &amp; Gateway Endpoints</h3>
        <p className="text-slate-600">Configure these URLs on the website and in the Razorpay / Meta / Resend dashboards.</p>
        <ul className="space-y-1 font-mono text-[11px] text-slate-700 break-all">
          <li>POST {fnBase}/website-registration — website form (HMAC header X-Channeliam-Signature)</li>
          <li>Razorpay endpoints — added in the payments phase (not deployed yet)</li>
          <li>GET/POST {fnBase}/whatsapp-webhook — Meta WhatsApp delivery status</li>
          <li>POST {fnBase}/resend-webhook — Resend delivery events</li>
        </ul>
      </section>

      {/* Backend Architecture Card */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 font-display">
          Supabase Backend Architecture
        </h3>
        <p className="text-xs text-slate-600">
          All database operations are isolated inside modular service files (
          <span className="font-mono">authService</span>,{' '}
          <span className="font-mono">eventService</span>,{' '}
          <span className="font-mono">leadService</span>,{' '}
          <span className="font-mono">contactService</span>,{' '}
          <span className="font-mono">registrationService</span>,{' '}
          <span className="font-mono">ticketService</span>,{' '}
          <span className="font-mono">attendanceService</span>,{' '}
          <span className="font-mono">badgeService</span>,{' '}
          <span className="font-mono">paymentService</span>,{' '}
          <span className="font-mono">campaignService</span>,{' '}
          <span className="font-mono">analyticsService</span>) backed by a single{' '}
          <span className="font-mono">CRMPersistenceAdapter</span>. Private secrets (Razorpay secret,
          WhatsApp token, Email API key) must stay in Supabase Edge Function secrets,
          never in client code.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          {DATABASE_TABLES.map((col) => (
            <span
              key={col}
              className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700"
            >
              /{col}
            </span>
          ))}
        </div>
      </section>

      {/* Configure Modal */}
      <ModalDialog
        open={Boolean(editing)}
        title={`Configure ${editing?.name || ''}`}
        subtitle="Save credentials and click Verify Connection to activate."
        onClose={() => setEditing(null)}
        maxWidth="max-w-lg"
      >
        {editing && (
          <form onSubmit={handleSaveConfig} className="space-y-3.5">
            {Object.entries(draftFields).map(([key, val]) => (
              <div key={key}>
                <label className="block text-xs font-medium text-slate-700 mb-1 font-mono">
                  {key}
                </label>
                <input
                  value={val}
                  onChange={(e) => setDraftFields({ ...draftFields, [key]: e.target.value })}
                  placeholder={`Enter ${key}`}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            ))}
            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => handleVerify(editing.id)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <PlugZap className="h-3.5 w-3.5" />
                Verify Now
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white"
                >
                  Save Credentials
                </button>
              </div>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* WordPress Webhook Test Modal */}
      <ModalDialog
        open={wpTestOpen}
        title="Simulate WordPress Website Submission"
        subtitle="Tests duplicate detection and direct ingestion into Leads or Registrations."
        onClose={() => setWpTestOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleWpSimulate} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payload Type</label>
              <select
                value={wpPayload.submissionType}
                onChange={(e) =>
                  setWpPayload({
                    ...wpPayload,
                    submissionType: e.target.value as 'registration' | 'lead',
                  })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="registration">Website Registration</option>
                <option value="lead">Website Inquiry Lead</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Event</label>
              <select
                value={wpPayload.eventId}
                onChange={(e) => setWpPayload({ ...wpPayload, eventId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                required
                value={wpPayload.fullName}
                onChange={(e) => setWpPayload({ ...wpPayload, fullName: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={wpPayload.email}
                onChange={(e) => setWpPayload({ ...wpPayload, email: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                required
                value={wpPayload.phone}
                onChange={(e) => setWpPayload({ ...wpPayload, phone: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={wpPayload.category}
                onChange={(e) =>
                  setWpPayload({ ...wpPayload, category: e.target.value as RegistrationCategory })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {REGISTRATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setWpTestOpen(false)}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white"
            >
              <Send className="h-3.5 w-3.5" />
              Send Test Webhook
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
