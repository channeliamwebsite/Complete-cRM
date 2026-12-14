import React, { useMemo, useState } from 'react';
import { Eye, Mail, MessageSquare, Plus, Send } from 'lucide-react';
import { AUDIENCE_SEGMENTS, campaignService } from '../../services/campaignService';
import { formatDateTime } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { AudienceSegment, CampaignChannel } from '../../types/crm';
import { EmptyState, ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';

export function CampaignsPage({ selectedEventId }: { selectedEventId: string }) {
  const { campaigns, events, integrations } = useCrmStore();
  const { notify } = useToast();

  const [createOpen, setCreateOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const [formState, setFormState] = useState({
    name: '',
    channel: 'Email' as CampaignChannel,
    eventId: selectedEventId !== 'ALL' ? selectedEventId : events[0]?.id || '',
    segment: 'Registered Attendees' as AudienceSegment,
    subject: 'Important event update',
    messageBody:
      'Hello {{name}}, we look forward to welcoming you at {{event}}. Your registration reference is {{ticket_id}}.',
    scheduleMode: 'send_now' as 'send_now' | 'schedule' | 'draft',
    scheduledFor: '2026-12-15T10:00',
  });

  const scopedCampaigns = useMemo(
    () =>
      selectedEventId === 'ALL'
        ? campaigns
        : campaigns.filter((c) => c.eventId === selectedEventId),
    [campaigns, selectedEventId]
  );

  const resolvedRecipients = useMemo(
    () => campaignService.resolveAudience(formState.segment, formState.eventId),
    [formState.segment, formState.eventId]
  );

  const activeProvider = integrations.find(
    (i) => i.id === (formState.channel === 'Email' ? 'email' : 'whatsapp')
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = campaignService.createAndExecute(formState);
      notify(
        created.status === 'Sent' ? 'success' : 'info',
        created.status === 'Sent' ? 'Campaign Sent' : `Campaign ${created.status}`,
        `${created.name} targeted ${created.totalRecipients} recipient(s).`
      );
      setCreateOpen(false);
      setFormState({ ...formState, name: '' });
    } catch (err) {
      notify('error', 'Campaign Error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Email &amp; WhatsApp Campaigns
          </h2>
          <p className="text-xs text-slate-500">
            Segment audiences across events, preview merge tags, schedule dispatches, and monitor
            delivery analytics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
        >
          <Plus className="h-3.5 w-3.5" />
          Create Campaign
        </button>
      </div>

      {scopedCampaigns.length === 0 ? (
        <EmptyState
          title="No campaigns in this event scope"
          description="Create an Email or WhatsApp campaign targeting leads, pending registrants, or VIPs."
          actionLabel="Create Campaign"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {scopedCampaigns.map((cmp) => {
            const ev = events.find((e) => e.id === cmp.eventId);
            return (
              <div key={cmp.id} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                        {cmp.channel === 'Email' ? (
                          <Mail className="h-3.5 w-3.5 text-[#0F2544]" />
                        ) : (
                          <MessageSquare className="h-3.5 w-3.5 text-emerald-700" />
                        )}
                        {cmp.channel}
                      </span>
                      <span>·</span>
                      <span>{ev?.name || 'All Events'}</span>
                      <span>·</span>
                      <span>Segment: {cmp.segment}</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-900 font-display mt-1">
                      {cmp.name}
                    </h3>
                  </div>
                  <StatusLabel
                    tone={
                      cmp.status === 'Sent'
                        ? 'success'
                        : cmp.status === 'Queued' || cmp.status === 'Scheduled'
                          ? 'warning'
                          : 'neutral'
                    }
                    label={cmp.status}
                  />
                </div>

                <p className="text-xs text-slate-600 rounded bg-slate-50 border border-slate-100 p-3">
                  {cmp.messageBody}
                </p>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 border-t border-slate-100 pt-3 text-center tabular-nums">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{cmp.totalRecipients}</div>
                    <div className="text-[11px] text-slate-500">Recipients</div>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{cmp.sentCount}</div>
                    <div className="text-[11px] text-slate-500">Sent</div>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-emerald-700">{cmp.deliveredCount}</div>
                    <div className="text-[11px] text-slate-500">Delivered</div>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-red-600">{cmp.failedCount}</div>
                    <div className="text-[11px] text-slate-500">Failed</div>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{cmp.openedCount}</div>
                    <div className="text-[11px] text-slate-500">Opened</div>
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{cmp.clickedCount}</div>
                    <div className="text-[11px] text-slate-500">Clicked</div>
                  </div>
                </div>

                <div className="text-[11px] text-slate-400 flex justify-between">
                  <span>Created by {cmp.createdBy}</span>
                  <span className="tabular-nums">
                    {cmp.sentAt
                      ? `Executed ${formatDateTime(cmp.sentAt)}`
                      : cmp.scheduledFor
                        ? `Scheduled ${formatDateTime(cmp.scheduledFor)}`
                        : `Saved ${formatDateTime(cmp.createdAt)}`}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Campaign Modal */}
      <ModalDialog
        open={createOpen}
        title="Create Campaign"
        subtitle="Configure audience segment, channel, merge tags, and dispatch timing."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {activeProvider?.status !== 'connected' && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {formState.channel} provider is currently <strong>Not Connected</strong>. Sending now
              will queue messages in Communications as <strong>Pending Provider</strong> until
              credentials are verified in Integrations.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Campaign Name *</label>
              <input
                required
                value={formState.name}
                onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                placeholder="e.g. Kochi Summit Final Speaker Reminder"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Channel *</label>
              <select
                value={formState.channel}
                onChange={(e) =>
                  setFormState({ ...formState, channel: e.target.value as CampaignChannel })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="Email">Email Campaign</option>
                <option value="WhatsApp">WhatsApp Cloud Campaign</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Event</label>
              <select
                value={formState.eventId}
                onChange={(e) => setFormState({ ...formState, eventId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="ALL">All Events</option>
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Audience Segment ({resolvedRecipients.length} matched)
              </label>
              <select
                value={formState.segment}
                onChange={(e) =>
                  setFormState({ ...formState, segment: e.target.value as AudienceSegment })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {AUDIENCE_SEGMENTS.map((seg) => (
                  <option key={seg} value={seg}>
                    {seg}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {formState.channel === 'Email' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Subject *</label>
              <input
                required
                value={formState.subject}
                onChange={(e) => setFormState({ ...formState, subject: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-medium text-slate-700">Message Body *</label>
              <span className="text-[11px] text-slate-400 font-mono">
                Merge tags: {'{{name}}'} {'{{event}}'} {'{{ticket_id}}'}
              </span>
            </div>
            <textarea
              rows={4}
              required
              value={formState.messageBody}
              onChange={(e) => setFormState({ ...formState, messageBody: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Delivery Mode</label>
              <select
                value={formState.scheduleMode}
                onChange={(e) =>
                  setFormState({
                    ...formState,
                    scheduleMode: e.target.value as 'send_now' | 'schedule' | 'draft',
                  })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="send_now">Execute Immediately</option>
                <option value="schedule">Schedule for Later</option>
                <option value="draft">Save as Draft</option>
              </select>
            </div>
            {formState.scheduleMode === 'schedule' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Schedule Time</label>
                <input
                  type="datetime-local"
                  value={formState.scheduledFor}
                  onChange={(e) => setFormState({ ...formState, scheduledFor: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Eye className="h-3.5 w-3.5" />
              Preview Message
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
              >
                <Send className="h-3.5 w-3.5" />
                {formState.scheduleMode === 'send_now'
                  ? 'Launch Campaign'
                  : formState.scheduleMode === 'schedule'
                    ? 'Schedule'
                    : 'Save Draft'}
              </button>
            </div>
          </div>
        </form>
      </ModalDialog>

      {/* Preview Modal */}
      <ModalDialog
        open={previewOpen}
        title="Campaign Message Preview"
        subtitle={`${resolvedRecipients[0] ? `First recipient: ${resolvedRecipients[0].name}` : 'No recipients match this audience yet'}`}
        onClose={() => setPreviewOpen(false)}
        maxWidth="max-w-md"
      >
        <div className="space-y-3 text-xs">
          {formState.channel === 'Email' && (
            <div className="font-semibold text-slate-900 border-b border-slate-100 pb-2">
              Subject: {formState.subject}
            </div>
          )}
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-slate-800 whitespace-pre-wrap">
            {formState.messageBody
              .replace(/\{\{name\}\}/g, resolvedRecipients[0]?.name || '{{name}}')
              .replace(
                /\{\{event\}\}/g,
                events.find((e) => e.id === formState.eventId)?.name || '{{event}}'
              )
              .replace(/\{\{ticket_id\}\}/g, resolvedRecipients[0]?.registrationNumber || '{{ticket_id}}')}
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
