import { isServerMode } from '../lib/backend';
import {
  ContactCategory,
  ContactRecord,
  LeadNote,
  LeadPriority,
  LeadRecord,
  LeadSource,
  LeadStatus,
  RegistrationCategory,
  RegistrationRecord,
} from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { CONTACT_CATEGORIES, contactService } from './contactService';
import { exportRowsToCsv, normalizeEmail, normalizePhone, parseCsvText } from './csvUtils';
import { createId, crmStore, nowIso } from './persistenceAdapter';
import { registrationService } from './registrationService';

export const LEAD_SOURCES: LeadSource[] = [
  'Website',
  'Meta Ads',
  'Instagram',
  'Facebook',
  'LinkedIn',
  'WhatsApp',
  'Google Forms',
  'Manual Entry',
  'Referral',
  'Other',
];

export const LEAD_STATUSES: LeadStatus[] = [
  'New',
  'Contacted',
  'Interested',
  'Follow-up',
  'Converted',
  'Not Interested',
  'Lost',
];

export const LEAD_PRIORITIES: LeadPriority[] = ['Low', 'Medium', 'High', 'Urgent'];

export const leadService = {
  list(): LeadRecord[] {
    return crmStore.getState().leads;
  },

  getById(id: string): LeadRecord | undefined {
    return crmStore.getState().leads.find((l) => l.id === id);
  },

  findDuplicate(email: string, phone: string, excludeId?: string): LeadRecord | undefined {
    const normEmail = normalizeEmail(email);
    const normPhone = normalizePhone(phone);
    return crmStore.getState().leads.find((l) => {
      if (excludeId && l.id === excludeId) return false;
      const emailMatch = normEmail && normalizeEmail(l.email) === normEmail;
      const phoneMatch = normPhone.length >= 8 && normalizePhone(l.phone) === normPhone;
      return Boolean(emailMatch || phoneMatch);
    });
  },

  create(
    input: Omit<LeadRecord, 'id' | 'createdAt' | 'updatedAt' | 'internalNotes'>,
    options?: { allowDuplicate?: boolean }
  ): LeadRecord {
    const actor = authService.assertPermission('manage_leads');
    const dup = this.findDuplicate(input.email, input.phone);
    if (dup && !options?.allowDuplicate) {
      throw new Error(`Duplicate lead detected: ${dup.fullName} (${dup.email || dup.phone}) is already in pipeline.`);
    }

    const now = nowIso();
    const lead: LeadRecord = {
      ...input,
      id: createId('lead'),
      internalNotes: [],
      createdAt: now,
      updatedAt: now,
    };

    crmStore.setState((prev) => ({
      ...prev,
      leads: [lead, ...prev.leads],
    }));

    logActivity({
      entityType: 'lead',
      entityId: lead.id,
      eventId: lead.interestedEventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Lead Created',
      details: `${lead.fullName} captured via ${lead.source}`,
    });

    return lead;
  },

  update(id: string, patch: Partial<Omit<LeadRecord, 'id' | 'createdAt'>>): LeadRecord {
    const actor = authService.assertPermission('manage_leads');
    let updated: LeadRecord | undefined;

    crmStore.setState((prev) => ({
      ...prev,
      leads: prev.leads.map((l) => {
        if (l.id !== id) return l;
        updated = { ...l, ...patch, updatedAt: nowIso() };
        return updated;
      }),
    }));

    if (!updated) throw new Error('Lead not found.');

    logActivity({
      entityType: 'lead',
      entityId: id,
      eventId: updated.interestedEventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Lead Updated',
      details: `${updated.fullName} status: ${updated.status}`,
    });

    return updated;
  },

  addNote(leadId: string, content: string): LeadRecord {
    const actor = authService.assertPermission('manage_leads');
    const existing = this.getById(leadId);
    if (!existing) throw new Error('Lead not found.');

    const note: LeadNote = {
      id: createId('ln'),
      authorId: actor.id,
      authorName: actor.fullName,
      content: content.trim(),
      createdAt: nowIso(),
    };

    const updated = this.update(leadId, {
      internalNotes: [note, ...existing.internalNotes],
    });
    return updated;
  },

  delete(id: string): void {
    const actor = authService.assertPermission('manage_leads');
    const existing = this.getById(id);
    if (!existing) throw new Error('Lead not found.');

    crmStore.setState((prev) => ({
      ...prev,
      leads: prev.leads.filter((l) => l.id !== id),
    }));

    logActivity({
      entityType: 'lead',
      entityId: id,
      eventId: existing.interestedEventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Lead Deleted',
      details: `Removed lead ${existing.fullName}`,
    });
  },

  convertToContact(leadId: string): ContactRecord {
    const actor = authService.assertPermission('manage_leads');
    const lead = this.getById(leadId);
    if (!lead) throw new Error('Lead not found.');

    const contact = contactService.create(
      {
        fullName: lead.fullName,
        email: lead.email,
        phone: lead.phone,
        whatsapp: lead.whatsapp || lead.phone,
        company: lead.company,
        designation: lead.designation,
        location: lead.location,
        industry: lead.industry,
        category: lead.category,
        tags: [lead.source],
        previousEventIds: [],
        notes: lead.notes,
      },
      { mergeIfDuplicate: true }
    );

    this.update(leadId, {
      status: 'Converted',
      convertedContactId: contact.id,
    });

    logActivity({
      entityType: 'lead',
      entityId: leadId,
      eventId: lead.interestedEventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Lead Converted to Contact',
      details: `${lead.fullName} converted to Contact ${contact.id}`,
    });

    return contact;
  },

  async convertToRegistration(
    leadId: string,
    params: {
      eventId: string;
      category: RegistrationCategory;
      ticketType: string;
      ticketPrice: number;
      markPaid: boolean;
    }
  ): Promise<RegistrationRecord> {
    const actor = authService.assertPermission('manage_leads');
    const lead = this.getById(leadId);
    if (!lead) throw new Error('Lead not found.');

    // Supabase mode: the registration RPC finds or creates the contact by email, so do not
    // create one here as well (it would duplicate the contact).
    const contact = isServerMode() ? null : this.convertToContact(leadId);
    const [cityPart, ...stateParts] = (lead.location || '').split(',').map((s) => s.trim());

    const { backendGateway } = await import('./backendGateway');
    const reg = await backendGateway.createRegistration({
      eventId: params.eventId,
      contactId: contact?.id,
      fullName: lead.fullName,
      email: lead.email,
      phone: lead.phone,
      whatsapp: lead.whatsapp || lead.phone,
      company: lead.company,
      designation: lead.designation,
      city: cityPart || '',
      state: stateParts.join(', ') || '',
      category: params.category,
      ticketType: params.ticketType,
      ticketPrice: params.ticketPrice,
      source: lead.source,
      paymentStatus: params.ticketPrice === 0 ? 'Complimentary' : params.markPaid ? 'Paid' : 'Pending',
      registrationStatus: params.markPaid || params.ticketPrice === 0 ? 'Confirmed' : 'Pending',
    });

    this.update(leadId, {
      status: 'Converted',
      convertedContactId: contact?.id ?? reg.contactId,
      convertedRegistrationId: reg.id,
    });

    logActivity({
      entityType: 'lead',
      entityId: leadId,
      eventId: params.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Lead Converted to Registration',
      details: `${lead.fullName} registered as ${reg.registrationNumber}`,
    });

    return reg;
  },

  importCsv(csvText: string, defaultEventId: string): { imported: number; skippedDuplicates: number; invalid: number } {
    const actor = authService.assertPermission('manage_leads');
    const { rows } = parseCsvText(csvText);
    let imported = 0;
    let skippedDuplicates = 0;
    let invalid = 0;

    for (const row of rows) {
      const fullName = row['Full Name'] || row['fullName'] || row['Name'] || '';
      const email = row['Email'] || row['email'] || '';
      const phone = row['Phone'] || row['phone'] || '';
      if (!fullName || (!email && !phone)) {
        invalid++;
        continue;
      }
      if (this.findDuplicate(email, phone)) {
        skippedDuplicates++;
        continue;
      }

      const sourceRaw = row['Lead Source'] || row['Source'] || 'Other';
      const source = LEAD_SOURCES.includes(sourceRaw as LeadSource) ? (sourceRaw as LeadSource) : 'Other';
      const catRaw = row['Category'] || 'Entrepreneurs';
      const category = CONTACT_CATEGORIES.includes(catRaw as ContactCategory)
        ? (catRaw as ContactCategory)
        : 'Entrepreneurs';
      const statusRaw = row['Status'] || 'New';
      const status = LEAD_STATUSES.includes(statusRaw as LeadStatus) ? (statusRaw as LeadStatus) : 'New';
      const priorityRaw = row['Priority'] || 'Medium';
      const priority = LEAD_PRIORITIES.includes(priorityRaw as LeadPriority) ? (priorityRaw as LeadPriority) : 'Medium';

      this.create(
        {
          fullName,
          email,
          phone,
          whatsapp: row['WhatsApp'] || phone,
          company: row['Company'] || '',
          designation: row['Designation'] || '',
          location: row['Location'] || '',
          industry: row['Industry'] || '',
          source,
          interestedEventId: defaultEventId,
          category,
          assignedToUserId: actor.id,
          status,
          priority,
          followUpDate: row['Follow-up Date'] || '',
          notes: row['Notes'] || '',
        },
        { allowDuplicate: true }
      );
      imported++;
    }

    return { imported, skippedDuplicates, invalid };
  },

  exportCsv(leadsToExport?: LeadRecord[]): void {
    const state = crmStore.getState();
    const list = leadsToExport ?? state.leads;
    exportRowsToCsv(
      `shepower360_leads_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        'Full Name',
        'Email',
        'Phone',
        'WhatsApp',
        'Company',
        'Designation',
        'Location',
        'Industry',
        'Lead Source',
        'Interested Event',
        'Category',
        'Status',
        'Priority',
        'Follow-up Date',
        'Notes',
        'Created Date',
      ],
      list.map((l) => [
        l.fullName,
        l.email,
        l.phone,
        l.whatsapp,
        l.company,
        l.designation,
        l.location,
        l.industry,
        l.source,
        state.events.find((e) => e.id === l.interestedEventId)?.name || l.interestedEventId,
        l.category,
        l.status,
        l.priority,
        l.followUpDate,
        l.notes,
        l.createdAt.slice(0, 10),
      ])
    );
  },
};
