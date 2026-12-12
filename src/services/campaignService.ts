import { isServerMode } from '../lib/backend';
import {
  AudienceSegment,
  CampaignChannel,
  CampaignRecord,
  MessageDeliveryStatus,
  MessageRecord,
} from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { normalizeEmail } from './csvUtils';
import { createId, crmStore, nowIso } from './persistenceAdapter';

export const AUDIENCE_SEGMENTS: AudienceSegment[] = [
  'All Contacts',
  'New Leads',
  'Registered Attendees',
  'Pending Registrations',
  'Previous ShePower Attendees',
  'Speakers',
  'Sponsors',
  'VIPs',
  'Not Yet Registered',
];

export interface ResolvedRecipient {
  name: string;
  email: string;
  phone: string;
  contactId?: string;
  registrationId?: string;
  leadId?: string;
  registrationNumber?: string;
}

export const campaignService = {
  list(eventId?: string): CampaignRecord[] {
    const all = crmStore.getState().campaigns;
    if (!eventId || eventId === 'ALL') return all;
    return all.filter((c) => c.eventId === eventId);
  },

  listMessages(): MessageRecord[] {
    return crmStore.getState().messages;
  },

  resolveAudience(segment: AudienceSegment, eventId: string): ResolvedRecipient[] {
    const state = crmStore.getState();
    const regsForEvent =
      eventId && eventId !== 'ALL'
        ? state.registrations.filter((r) => r.eventId === eventId)
        : state.registrations;

    const mapReg = (r: (typeof state.registrations)[number]): ResolvedRecipient => ({
      name: r.fullName,
      email: r.email,
      phone: r.whatsapp || r.phone,
      contactId: r.contactId,
      registrationId: r.id,
      registrationNumber: r.registrationNumber,
    });

    switch (segment) {
      case 'New Leads':
        return state.leads
          .filter((l) => l.status === 'New' && (eventId === 'ALL' || l.interestedEventId === eventId))
          .map((l) => ({
            name: l.fullName,
            email: l.email,
            phone: l.whatsapp || l.phone,
            leadId: l.id,
          }));
      case 'Registered Attendees':
        return regsForEvent.filter((r) => r.registrationStatus === 'Confirmed').map(mapReg);
      case 'Pending Registrations':
        return regsForEvent.filter((r) => r.registrationStatus === 'Pending').map(mapReg);
      case 'Previous ShePower Attendees':
        return state.contacts
          .filter((c) => c.previousEventIds.length > 0)
          .map((c) => ({
            name: c.fullName,
            email: c.email,
            phone: c.whatsapp || c.phone,
            contactId: c.id,
          }));
      case 'Speakers':
        return regsForEvent.filter((r) => r.category === 'Speaker').map(mapReg);
      case 'Sponsors':
        return regsForEvent.filter((r) => r.category === 'Sponsor').map(mapReg);
      case 'VIPs':
        return regsForEvent.filter((r) => r.category === 'VIP').map(mapReg);
      case 'Not Yet Registered': {
        const regEmails = new Set(regsForEvent.map((r) => normalizeEmail(r.email)));
        return state.contacts
          .filter((c) => !regEmails.has(normalizeEmail(c.email)))
          .map((c) => ({
            name: c.fullName,
            email: c.email,
            phone: c.whatsapp || c.phone,
            contactId: c.id,
          }));
      }
      case 'All Contacts':
      default:
        return state.contacts.map((c) => ({
          name: c.fullName,
          email: c.email,
          phone: c.whatsapp || c.phone,
          contactId: c.id,
        }));
    }
  },

  createAndExecute(input: {
    name: string;
    channel: CampaignChannel;
    eventId: string;
    segment: AudienceSegment;
    subject?: string;
    messageBody: string;
    scheduleMode: 'send_now' | 'schedule' | 'draft';
    scheduledFor?: string;
  }): CampaignRecord {
    const actor = authService.assertPermission('manage_campaigns');
    const state = crmStore.getState();
    const recipients = this.resolveAudience(input.segment, input.eventId);
    const event = state.events.find((e) => e.id === input.eventId);

    const integration = state.integrations.find(
      (i) => i.id === (input.channel === 'Email' ? 'email' : 'whatsapp')
    );
    // The browser never sends messages. Local preview only queues them; in
    // Supabase mode the processCampaign Cloud Function sends and records
    // provider-confirmed status.
    void integration;
    const providerConnected = false;

    const now = nowIso();
    const campaignId = createId('cmp');

    if (input.scheduleMode !== 'send_now') {
      const cmp: CampaignRecord = {
        id: campaignId,
        name: input.name,
        channel: input.channel,
        eventId: input.eventId,
        segment: input.segment,
        subject: input.subject,
        messageBody: input.messageBody,
        status: input.scheduleMode === 'schedule' ? 'Scheduled' : 'Draft',
        scheduledFor: input.scheduledFor,
        totalRecipients: recipients.length,
        sentCount: 0,
        deliveredCount: 0,
        failedCount: 0,
        openedCount: 0,
        clickedCount: 0,
        createdBy: actor.fullName,
        createdAt: now,
      };
      crmStore.setState((prev) => ({
        ...prev,
        campaigns: [cmp, ...prev.campaigns],
      }));
      return cmp;
    }

    if (isServerMode()) {
      const queued: CampaignRecord = {
        id: campaignId,
        name: input.name,
        channel: input.channel,
        eventId: input.eventId,
        segment: input.segment,
        subject: input.subject,
        messageBody: input.messageBody,
        status: 'Queued',
        totalRecipients: recipients.length,
        sentCount: 0,
        deliveredCount: 0,
        failedCount: 0,
        openedCount: 0,
        clickedCount: 0,
        createdBy: actor.fullName,
        createdAt: now,
      };
      crmStore.setState((prev) => ({ ...prev, campaigns: [queued, ...prev.campaigns] }));
      return queued;
    }

    const msgStatus: MessageDeliveryStatus = providerConnected ? 'Sent' : 'Pending Provider';
    const createdMessages: MessageRecord[] = [];
    let validCount = 0;
    let failedCount = 0;

    for (const r of recipients) {
      const address = input.channel === 'Email' ? r.email : r.phone;
      if (!address) {
        failedCount++;
        continue;
      }
      validCount++;
      const renderedBody = input.messageBody
        .replace(/\{\{name\}\}/g, r.name)
        .replace(/\{\{event\}\}/g, event?.name || 'ShePower Summit')
        .replace(/\{\{ticket_id\}\}/g, r.registrationNumber || 'PENDING');

      createdMessages.push({
        id: createId('msg'),
        contactId: r.contactId,
        registrationId: r.registrationId,
        leadId: r.leadId,
        eventId: input.eventId,
        campaignId,
        recipientName: r.name,
        recipientAddress: address,
        channel: input.channel,
        type: 'Campaign Message',
        subject: input.subject,
        body: renderedBody,
        status: msgStatus,
        providerResponseNote: providerConnected
          ? `Dispatched via ${integration?.name}`
          : `${input.channel} provider unverified — queued in outbox until connected.`,
        createdAt: now,
      });
    }

    const campaign: CampaignRecord = {
      id: campaignId,
      name: input.name,
      channel: input.channel,
      eventId: input.eventId,
      segment: input.segment,
      subject: input.subject,
      messageBody: input.messageBody,
      status: providerConnected ? 'Sent' : 'Queued',
      sentAt: now,
      totalRecipients: recipients.length,
      sentCount: providerConnected ? validCount : 0,
      deliveredCount: 0, // Never assume delivered until provider webhook confirms
      failedCount,
      openedCount: 0,
      clickedCount: 0,
      createdBy: actor.fullName,
      createdAt: now,
    };

    crmStore.setState((prev) => ({
      ...prev,
      campaigns: [campaign, ...prev.campaigns],
      messages: [...createdMessages, ...prev.messages],
    }));

    logActivity({
      entityType: 'campaign',
      entityId: campaign.id,
      eventId: input.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: providerConnected ? 'Campaign Dispatched' : 'Campaign Queued',
      details: `${campaign.name} (${recipients.length} recipients via ${campaign.channel})`,
    });

    return campaign;
  },
};
