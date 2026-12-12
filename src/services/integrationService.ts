import {
  IntegrationConfigRecord,
  IntegrationProviderId,
  LeadSource,
  RegistrationCategory,
} from '../types/crm';
import { logActivity } from './activityService';
import { isServerMode } from '../lib/backend';
import { authService } from './authService';
import { leadService } from './leadService';
import { crmStore, nowIso } from './persistenceAdapter';
import { registrationService } from './registrationService';

/**
 * In Supabase mode provider credentials are Edge Function secrets and integration status is
 * written only by the staff-api check. Browser-side edits would be silently dropped (and would put
 * credentials in the database), so they are refused with an explanation instead.
 */
function assertPreviewOnly(action: string): void {
  if (isServerMode()) {
    throw new Error(
      `${action} is not done from the browser in production. Set provider credentials as Supabase Edge Function secrets (see DEPLOYMENT.md), then use "Check backend status".`
    );
  }
}

export const integrationService = {
  list(): IntegrationConfigRecord[] {
    return crmStore.getState().integrations;
  },

  updateFields(id: IntegrationProviderId, fields: Record<string, string>): IntegrationConfigRecord {
    assertPreviewOnly('Saving credentials');
    const actor = authService.assertPermission('manage_integrations');
    let updated: IntegrationConfigRecord | undefined;

    const hasAnyValue = Object.values(fields).some((v) => String(v || '').trim().length > 0);

    crmStore.setState((prev) => ({
      ...prev,
      integrations: prev.integrations.map((item) => {
        if (item.id !== id) return item;
        updated = {
          ...item,
          fields: { ...item.fields, ...fields },
          status: hasAnyValue ? 'configured_unverified' : 'not_connected',
          verificationMessage: hasAnyValue
            ? 'Configuration saved. Run verification test before marking connected.'
            : 'Credentials cleared. Integration disconnected.',
          updatedAt: nowIso(),
        };
        return updated;
      }),
    }));

    if (!updated) throw new Error('Integration not found.');

    logActivity({
      entityType: 'integration',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Integration Configured',
      details: `Updated settings for ${updated.name}`,
    });

    return updated;
  },

  verifyConnection(id: IntegrationProviderId): { success: boolean; record: IntegrationConfigRecord; message: string } {
    assertPreviewOnly('Verifying a connection');
    const actor = authService.assertPermission('manage_integrations');
    const current = this.list().find((i) => i.id === id);
    if (!current) throw new Error('Integration not found.');

    const f = current.fields;
    let valid = false;
    let message = '';

    switch (id) {
      case 'wordpress':
        valid = Boolean(f.siteUrl?.startsWith('http') && (f.webhookSecret?.length || 0) >= 8);
        message = valid
          ? 'WordPress REST endpoint & webhook secret validated.'
          : 'Provide a valid https:// siteUrl and a webhook secret (min 8 chars).';
        break;
      case 'supabase':
        valid = Boolean(f.projectUrl?.startsWith('https://') && f.projectUrl.includes('.supabase.co'));
        message = valid
          ? 'Supabase project URL format verified.'
          : 'Provide the https://<ref>.supabase.co project URL.';
        break;
      case 'google_sheets':
        valid = Boolean((f.spreadsheetId?.length || 0) >= 10 && f.worksheetName);
        message = valid
          ? 'Spreadsheet ID & worksheet mapping validated.'
          : 'Enter a valid Google Spreadsheet ID and worksheet name.';
        break;
      case 'email':
        valid = Boolean(f.fromEmail?.includes('@') && (f.apiKeyRef?.length || 0) >= 6);
        message = valid
          ? `Email adapter (${f.provider}) verified for sender ${f.fromEmail}.`
          : 'Valid sender email and server-side API key reference are required.';
        break;
      case 'whatsapp':
        valid = Boolean(f.phoneNumberId && f.businessAccountId && f.accessTokenRef);
        message = valid
          ? 'WhatsApp Cloud API business ID & phone number ID verified.'
          : 'Phone Number ID, Business Account ID, and Token reference are required.';
        break;
      case 'razorpay':
        valid = Boolean(f.keyId?.startsWith('rzp_') && f.serverSecretConfigured === 'true');
        message = valid
          ? `Razorpay (${f.mode}) Key ID verified with backend webhook signature ready.`
          : 'Razorpay Key ID must start with "rzp_" and server-side secret must be confirmed.';
        break;
    }

    let nextRecord: IntegrationConfigRecord = current;
    crmStore.setState((prev) => ({
      ...prev,
      integrations: prev.integrations.map((item) => {
        if (item.id !== id) return item;
        nextRecord = {
          ...item,
          // A format check is not a connection test. Only the backend
          // (checkIntegrations function) may report 'connected'.
          status: valid ? 'configured_unverified' : 'error',
          lastVerifiedAt: item.lastVerifiedAt,
          verificationMessage: valid
            ? `Format check passed (${message}) — not a live connection. Live checks run from the Supabase backend.`
            : message,
          updatedAt: nowIso(),
        };
        return nextRecord;
      }),
    }));

    logActivity({
      entityType: 'integration',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: valid ? 'Integration Verified' : 'Integration Verification Failed',
      details: `${current.name}: ${message}`,
    });

    return { success: valid, record: nextRecord, message };
  },

  disconnect(id: IntegrationProviderId): IntegrationConfigRecord {
    assertPreviewOnly('Disconnecting an integration');
    const actor = authService.assertPermission('manage_integrations');
    let updated: IntegrationConfigRecord | undefined;

    crmStore.setState((prev) => ({
      ...prev,
      integrations: prev.integrations.map((item) => {
        if (item.id !== id) return item;
        updated = {
          ...item,
          status: 'not_connected',
          verificationMessage: 'Disconnected by administrator.',
          updatedAt: nowIso(),
        };
        return updated;
      }),
    }));

    if (!updated) throw new Error('Integration not found.');

    logActivity({
      entityType: 'integration',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Integration Disconnected',
      details: `Disconnected ${updated.name}`,
    });

    return updated;
  },

  /**
   * Simulates receiving a WordPress form webhook submission and routes it through
   * the same duplicate detection and CRM creation logic.
   */
  ingestWordPressWebhook(payload: {
    submissionType: 'registration' | 'lead';
    eventId: string;
    fullName: string;
    email: string;
    phone: string;
    company: string;
    designation: string;
    city: string;
    category: RegistrationCategory;
    source?: LeadSource;
  }): { createdType: string; id: string; duplicateSkipped: boolean; message: string } {
    if (isServerMode()) {
      throw new Error('The WordPress simulator is preview-only. In production the website posts signed requests to the website-registration Edge Function.');
    }
    authService.assertPermission('manage_integrations');
    if (payload.submissionType === 'lead') {
      const dup = leadService.findDuplicate(payload.email, payload.phone);
      if (dup) {
        return {
          createdType: 'lead',
          id: dup.id,
          duplicateSkipped: true,
          message: `Duplicate lead detected (${dup.fullName}). Existing record retained.`,
        };
      }
      const actor = authService.getCurrentUser()!;
      const lead = leadService.create({
        fullName: payload.fullName,
        email: payload.email,
        phone: payload.phone,
        whatsapp: payload.phone,
        company: payload.company,
        designation: payload.designation,
        location: payload.city,
        industry: '',
        source: payload.source || 'Website',
        interestedEventId: payload.eventId,
        category: 'Entrepreneurs',
        assignedToUserId: actor.id,
        status: 'New',
        priority: 'Medium',
        followUpDate: '',
        notes: 'Captured via WordPress Website Webhook',
      });
      return {
        createdType: 'lead',
        id: lead.id,
        duplicateSkipped: false,
        message: `WordPress lead ingested: ${lead.fullName}`,
      };
    }

    const dupReg = registrationService.findDuplicateInEvent(payload.eventId, payload.email, payload.phone);
    if (dupReg) {
      return {
        createdType: 'registration',
        id: dupReg.id,
        duplicateSkipped: true,
        message: `Duplicate registration skipped (${dupReg.registrationNumber}).`,
      };
    }

    const event = crmStore.getState().events.find((e) => e.id === payload.eventId);
    const tier = event?.ticketTiers.find((t) => t.category === payload.category) || event?.ticketTiers[0];
    const reg = registrationService.create(
      {
        eventId: payload.eventId,
        fullName: payload.fullName,
        email: payload.email,
        phone: payload.phone,
        whatsapp: payload.phone,
        company: payload.company,
        designation: payload.designation,
        city: payload.city,
        state: '',
        category: payload.category,
        ticketType: tier?.name || 'Delegate Pass',
        ticketPrice: tier?.price ?? 2950,
        source: 'Website',
        paymentStatus: tier?.price === 0 ? 'Complimentary' : 'Pending',
        registrationStatus: tier?.price === 0 ? 'Confirmed' : 'Pending',
      },
      { skipAuthCheck: true }
    );

    return {
      createdType: 'registration',
      id: reg.id,
      duplicateSkipped: false,
      message: `WordPress registration ingested as ${reg.registrationNumber}`,
    };
  },
};
