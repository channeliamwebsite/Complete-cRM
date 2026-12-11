import { ContactCategory, ContactRecord } from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { exportRowsToCsv, normalizeEmail, normalizePhone, parseCsvText } from './csvUtils';
import { createId, crmStore, nowIso } from './persistenceAdapter';

export const CONTACT_CATEGORIES: ContactCategory[] = [
  'Entrepreneurs',
  'Business Owners',
  'Homemakers',
  'Students',
  'Speakers',
  'Sponsors',
  'Media',
  'Partners',
  'VIPs',
];

export const contactService = {
  list(): ContactRecord[] {
    return crmStore.getState().contacts;
  },

  getById(id: string): ContactRecord | undefined {
    return crmStore.getState().contacts.find((c) => c.id === id);
  },

  findDuplicate(email: string, phone: string, excludeId?: string): ContactRecord | undefined {
    const normEmail = normalizeEmail(email);
    const normPhone = normalizePhone(phone);
    return crmStore.getState().contacts.find((c) => {
      if (excludeId && c.id === excludeId) return false;
      const emailMatch = normEmail && normalizeEmail(c.email) === normEmail;
      const phoneMatch = normPhone.length >= 8 && normalizePhone(c.phone) === normPhone;
      return Boolean(emailMatch || phoneMatch);
    });
  },

  create(
    input: Omit<ContactRecord, 'id' | 'createdAt' | 'updatedAt'>,
    options?: { skipDuplicateCheck?: boolean; mergeIfDuplicate?: boolean }
  ): ContactRecord {
    const actor = authService.assertPermission('manage_contacts');
    const dup = this.findDuplicate(input.email, input.phone);
    if (dup) {
      if (options?.mergeIfDuplicate) {
        return this.update(dup.id, {
          ...input,
          tags: Array.from(new Set([...dup.tags, ...(input.tags || [])])),
          previousEventIds: Array.from(new Set([...dup.previousEventIds, ...(input.previousEventIds || [])])),
        });
      }
      if (!options?.skipDuplicateCheck) {
        throw new Error(`Duplicate contact detected for ${dup.fullName} (${dup.email} / ${dup.phone}).`);
      }
    }

    const now = nowIso();
    const contact: ContactRecord = {
      ...input,
      id: createId('cnt'),
      tags: input.tags || [],
      previousEventIds: input.previousEventIds || [],
      createdAt: now,
      updatedAt: now,
    };

    crmStore.setState((prev) => ({
      ...prev,
      contacts: [contact, ...prev.contacts],
    }));

    logActivity({
      entityType: 'contact',
      entityId: contact.id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Contact Created',
      details: `${contact.fullName} (${contact.category}) added to central database`,
    });

    return contact;
  },

  update(id: string, patch: Partial<Omit<ContactRecord, 'id' | 'createdAt'>>): ContactRecord {
    const actor = authService.assertPermission('manage_contacts');
    const existing = this.getById(id);
    if (!existing) throw new Error('Contact not found.');

    const nextEmail = patch.email ?? existing.email;
    const nextPhone = patch.phone ?? existing.phone;
    const dup = this.findDuplicate(nextEmail, nextPhone, id);
    if (dup) {
      throw new Error(`Another contact (${dup.fullName}) already uses this email or phone.`);
    }

    let updated: ContactRecord | undefined;
    crmStore.setState((prev) => ({
      ...prev,
      contacts: prev.contacts.map((c) => {
        if (c.id !== id) return c;
        updated = { ...c, ...patch, updatedAt: nowIso() };
        return updated;
      }),
    }));

    if (!updated) throw new Error('Contact not found.');

    logActivity({
      entityType: 'contact',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Contact Updated',
      details: `Updated profile for ${updated.fullName}`,
    });

    return updated;
  },

  delete(id: string): void {
    const actor = authService.assertPermission('manage_contacts');
    const existing = this.getById(id);
    if (!existing) throw new Error('Contact not found.');

    crmStore.setState((prev) => ({
      ...prev,
      contacts: prev.contacts.filter((c) => c.id !== id),
    }));

    logActivity({
      entityType: 'contact',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Contact Deleted',
      details: `Removed ${existing.fullName} from contacts`,
    });
  },

  getContactHistory(contactId: string) {
    const state = crmStore.getState();
    const contact = state.contacts.find((c) => c.id === contactId);
    if (!contact) return null;
    const normEmail = normalizeEmail(contact.email);
    const registrations = state.registrations.filter(
      (r) => r.contactId === contactId || normalizeEmail(r.email) === normEmail
    );
    const messages = state.messages.filter(
      (m) => m.contactId === contactId || normalizeEmail(m.recipientAddress) === normEmail
    );
    const activities = state.activities.filter(
      (a) => a.entityId === contactId || registrations.some((r) => r.id === a.entityId)
    );
    return { contact, registrations, messages, activities };
  },

  importCsv(csvText: string): { imported: number; merged: number; skipped: number } {
    authService.assertPermission('manage_contacts');
    const { rows } = parseCsvText(csvText);
    let imported = 0;
    let merged = 0;
    let skipped = 0;

    for (const row of rows) {
      const fullName = row['Full Name'] || row['fullName'] || row['Name'] || row['name'] || '';
      const email = row['Email'] || row['email'] || '';
      const phone = row['Phone'] || row['phone'] || '';
      if (!fullName || (!email && !phone)) {
        skipped++;
        continue;
      }
      const existing = this.findDuplicate(email, phone);
      const rawCat = row['Category'] || row['category'] || 'Entrepreneurs';
      const category = CONTACT_CATEGORIES.includes(rawCat as ContactCategory)
        ? (rawCat as ContactCategory)
        : 'Entrepreneurs';
      const tags = (row['Tags'] || row['tags'] || '')
        .split(';')
        .map((t) => t.trim())
        .filter(Boolean);

      if (existing) {
        this.update(existing.id, {
          company: row['Company'] || existing.company,
          designation: row['Designation'] || existing.designation,
          location: row['Location'] || existing.location,
          industry: row['Industry'] || existing.industry,
          tags: Array.from(new Set([...existing.tags, ...tags])),
        });
        merged++;
      } else {
        this.create(
          {
            fullName,
            email,
            phone,
            whatsapp: row['WhatsApp'] || row['whatsapp'] || phone,
            company: row['Company'] || row['company'] || '',
            designation: row['Designation'] || row['designation'] || '',
            location: row['Location'] || row['location'] || '',
            industry: row['Industry'] || row['industry'] || '',
            category,
            tags,
            previousEventIds: [],
            notes: row['Notes'] || row['notes'] || '',
          },
          { skipDuplicateCheck: true }
        );
        imported++;
      }
    }
    return { imported, merged, skipped };
  },

  exportCsv(contactsToExport?: ContactRecord[]): void {
    const list = contactsToExport ?? this.list();
    exportRowsToCsv(
      `shepower360_contacts_${new Date().toISOString().slice(0, 10)}.csv`,
      ['Full Name', 'Email', 'Phone', 'WhatsApp', 'Company', 'Designation', 'Location', 'Industry', 'Category', 'Tags', 'Notes'],
      list.map((c) => [
        c.fullName,
        c.email,
        c.phone,
        c.whatsapp,
        c.company,
        c.designation,
        c.location,
        c.industry,
        c.category,
        c.tags.join('; '),
        c.notes,
      ])
    );
  },
};
