import {
  ContactCategory,
  LeadSource,
  PaymentStatus,
  RegistrationCategory,
  RegistrationRecord,
  RegistrationStatus,
} from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { exportRowsToCsv, normalizeEmail, normalizePhone, parseCsvText } from './csvUtils';
import { createId, crmStore, nowIso, todayDateStr } from './persistenceAdapter';
import { isTicketEligible, ticketService } from './ticketService';
import { isServerMode } from '../lib/backend';
import { getCategoryConfig, isRegistrationCategory, REGISTRATION_CATEGORIES } from '../config/categories';

export { REGISTRATION_CATEGORIES };

function mapRegCatToContactCat(cat: RegistrationCategory): ContactCategory {
  return getCategoryConfig(cat).contactCategory;
}

function generateRegistrationNumber(eventId: string): string {
  const state = crmStore.getState();
  const event = state.events.find((e) => e.id === eventId);
  const prefix = event?.code || state.settings.registrationIdPrefix || 'SP';
  const existingNums = state.registrations
    .filter((r) => r.eventId === eventId)
    .map((r) => {
      const part = r.registrationNumber.split('-').pop() || '0';
      return parseInt(part, 10) || 0;
    });
  const nextSeq = (existingNums.length > 0 ? Math.max(...existingNums) : 0) + 1;
  return `${prefix}-${String(nextSeq).padStart(4, '0')}`;
}

export interface RegistrationCreateInput {
  eventId: string;
  contactId?: string;
  fullName: string;
  email: string;
  phone: string;
  whatsapp?: string;
  company: string;
  designation: string;
  city: string;
  state: string;
  category: RegistrationCategory;
  ticketType: string;
  ticketPrice: number;
  source?: LeadSource;
  paymentStatus: PaymentStatus;
  registrationStatus: RegistrationStatus;
}

export const registrationService = {
  list(eventId?: string): RegistrationRecord[] {
    const all = crmStore.getState().registrations;
    if (!eventId || eventId === 'ALL') return all;
    return all.filter((r) => r.eventId === eventId);
  },

  getById(id: string): RegistrationRecord | undefined {
    return crmStore.getState().registrations.find((r) => r.id === id);
  },

  findDuplicateInEvent(eventId: string, email: string, phone: string, excludeId?: string): RegistrationRecord | undefined {
    const normEmail = normalizeEmail(email);
    const normPhone = normalizePhone(phone);
    return crmStore.getState().registrations.find((r) => {
      if (r.eventId !== eventId) return false;
      if (excludeId && r.id === excludeId) return false;
      if (r.registrationStatus === 'Cancelled' || r.registrationStatus === 'Rejected') return false;
      const emailMatch = normEmail && normalizeEmail(r.email) === normEmail;
      const phoneMatch = normPhone.length >= 8 && normalizePhone(r.phone) === normPhone;
      return Boolean(emailMatch || phoneMatch);
    });
  },

  create(
    input: RegistrationCreateInput,
    options?: { skipAuthCheck?: boolean; allowDuplicate?: boolean }
  ): RegistrationRecord {
    const actor = options?.skipAuthCheck
      ? { id: 'system_webhook', fullName: 'WordPress Webhook' }
      : authService.assertPermission('manage_registrations');

    if (!options?.allowDuplicate) {
      const dup = this.findDuplicateInEvent(input.eventId, input.email, input.phone);
      if (dup) {
        throw new Error(
          `${dup.fullName} is already registered for this event (${dup.registrationNumber}).`
        );
      }
    }

    const now = nowIso();
    const registrationNumber = generateRegistrationNumber(input.eventId);

    // Ensure contact record exists without duplicating
    let contactId = input.contactId;
    if (!contactId) {
      const existingContact = crmStore.getState().contacts.find(
        (c) =>
          (input.email && normalizeEmail(c.email) === normalizeEmail(input.email)) ||
          (input.phone && normalizePhone(c.phone) === normalizePhone(input.phone))
      );
      if (existingContact) {
        contactId = existingContact.id;
      } else {
        contactId = createId('cnt');
        crmStore.setState((prev) => ({
          ...prev,
          contacts: [
            {
              id: contactId!,
              fullName: input.fullName,
              email: input.email,
              phone: input.phone,
              whatsapp: input.whatsapp || input.phone,
              company: input.company,
              designation: input.designation,
              location: [input.city, input.state].filter(Boolean).join(', '),
              industry: '',
              category: mapRegCatToContactCat(input.category),
              tags: [input.category],
              previousEventIds: [],
              notes: '',
              createdAt: now,
              updatedAt: now,
            },
            ...prev.contacts,
          ],
        }));
      }
    }

    const reg: RegistrationRecord = {
      id: createId('reg'),
      registrationNumber,
      eventId: input.eventId,
      contactId,
      fullName: input.fullName,
      email: input.email,
      phone: input.phone,
      whatsapp: input.whatsapp || input.phone,
      company: input.company,
      designation: input.designation,
      city: input.city,
      state: input.state,
      category: input.category,
      ticketType: input.ticketType,
      ticketPrice: input.ticketPrice,
      source: input.source || 'Manual Entry',
      registrationDate: todayDateStr(),
      paymentStatus: input.paymentStatus,
      registrationStatus: input.registrationStatus,
      checkedIn: false,
      createdAt: now,
      updatedAt: now,
    };

    crmStore.setState((prev) => ({
      ...prev,
      registrations: [reg, ...prev.registrations],
      payments:
        input.ticketPrice > 0 || input.paymentStatus === 'Paid'
          ? [
              {
                id: createId('pay'),
                transactionId: createId('TXN').toUpperCase(),
                registrationId: reg.id,
                registrationNumber: reg.registrationNumber,
                attendeeName: reg.fullName,
                eventId: reg.eventId,
                amount: input.ticketPrice,
                currency: 'INR',
                method: input.paymentStatus === 'Complimentary' ? 'Complimentary' : 'Bank Transfer',
                paymentDate: todayDateStr(),
                status: input.paymentStatus,
                gatewayReference:
                  input.paymentStatus === 'Paid' ? `manual_${createId('ref')}` : 'Pending checkout',
                // Staff-entered payments are not gateway-verified.
                verifiedByBackend: false,
                notes: input.paymentStatus === 'Paid' ? 'Recorded manually by staff' : undefined,
                createdAt: now,
              },
              ...prev.payments,
            ]
          : prev.payments,
    }));

    let finalReg = reg;
    if (isTicketEligible(reg)) {
      const ticket = ticketService.ensureTicketForRegistration(reg.id, { skipAuthCheck: true });
      finalReg = { ...reg, ticketId: ticket.id };
    }

    logActivity({
      entityType: 'registration',
      entityId: reg.id,
      eventId: reg.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Registration Created',
      details: `${reg.fullName} (${reg.registrationNumber}) registered as ${reg.category}`,
    });

    return finalReg;
  },

  update(id: string, patch: Partial<Omit<RegistrationRecord, 'id' | 'registrationNumber' | 'createdAt'>>): RegistrationRecord {
    const actor = authService.assertPermission('manage_registrations');
    const existing = this.getById(id);
    if (!existing) throw new Error('Registration not found.');

    let updated: RegistrationRecord | undefined;
    crmStore.setState((prev) => ({
      ...prev,
      registrations: prev.registrations.map((r) => {
        if (r.id !== id) return r;
        updated = { ...r, ...patch, updatedAt: nowIso() };
        return updated;
      }),
    }));

    if (!updated) throw new Error('Registration not found.');

    if (!isServerMode() && isTicketEligible(updated) && !updated.ticketId) {
      const ticket = ticketService.ensureTicketForRegistration(updated.id, { skipAuthCheck: true });
      updated = { ...updated, ticketId: ticket.id };
    }

    logActivity({
      entityType: 'registration',
      entityId: id,
      eventId: updated.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Registration Updated',
      details: `Updated ${updated.registrationNumber} (${updated.registrationStatus} · ${updated.paymentStatus})`,
    });

    return updated;
  },

  approve(id: string): RegistrationRecord {
    authService.assertPermission('approve_registrations');
    const existing = this.getById(id);
    if (!existing) throw new Error('Registration not found.');
    // Approval never marks a payment as Paid: money must be recorded in Payments
    // (or confirmed by the Razorpay webhook). Free tickets become Complimentary.
    const nextPayment: PaymentStatus =
      existing.ticketPrice === 0 ? 'Complimentary' : existing.paymentStatus;

    const updated = this.update(id, {
      registrationStatus: 'Confirmed',
      paymentStatus: nextPayment,
    });

    // Also update matching pending payment record if present
    crmStore.setState((prev) => ({
      ...prev,
      payments: prev.payments.map((p) =>
        p.registrationId === id && p.status === 'Pending'
          ? { ...p, status: nextPayment, verifiedByBackend: true }
          : p
      ),
    }));

    const fresh = this.getById(id) || updated;
    if (isTicketEligible(fresh)) {
      ticketService.ensureTicketForRegistration(id, { skipAuthCheck: true });
    }
    return this.getById(id) || updated;
  },

  reject(id: string): RegistrationRecord {
    authService.assertPermission('approve_registrations');
    const reg = this.update(id, { registrationStatus: 'Rejected' });
    if (reg.ticketId) {
      ticketService.revokeTicket(reg.ticketId);
    }
    return reg;
  },

  cancel(id: string): RegistrationRecord {
    authService.assertPermission('manage_registrations');
    const reg = this.update(id, { registrationStatus: 'Cancelled' });
    if (reg.ticketId) {
      ticketService.revokeTicket(reg.ticketId);
    }
    return reg;
  },

  delete(id: string): void {
    const actor = authService.assertPermission('manage_registrations');
    const existing = this.getById(id);
    if (!existing) throw new Error('Registration not found.');

    crmStore.setState((prev) => ({
      ...prev,
      registrations: prev.registrations.filter((r) => r.id !== id),
      tickets: prev.tickets.filter((t) => t.registrationId !== id),
    }));

    logActivity({
      entityType: 'registration',
      entityId: id,
      eventId: existing.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Registration Deleted',
      details: `Deleted ${existing.registrationNumber} (${existing.fullName})`,
    });
  },

  /** Validates CSV rows into registration inputs (shared by local and backend import). */
  parseImportCsv(csvText: string, eventId: string): { inputs: RegistrationCreateInput[]; skippedDuplicates: number; invalid: number } {
    const { rows } = parseCsvText(csvText);
    const event = crmStore.getState().events.find((e) => e.id === eventId);
    const defaultTier = event?.ticketTiers[0];
    const inputs: RegistrationCreateInput[] = [];
    let skippedDuplicates = 0;
    let invalid = 0;
    const seen = new Set<string>();
    for (const row of rows) {
      const fullName = (row['Full Name'] || row['fullName'] || row['Name'] || '').trim();
      const email = (row['Email'] || row['email'] || '').trim();
      const phone = (row['Phone'] || row['phone'] || '').trim();
      if (!fullName || (!email && !phone) || (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
        invalid++;
        continue;
      }
      const key = normalizeEmail(email) || normalizePhone(phone);
      if (seen.has(key) || this.findDuplicateInEvent(eventId, email, phone)) {
        skippedDuplicates++;
        continue;
      }
      seen.add(key);
      const catRaw = (row['Category'] || 'Delegate').trim();
      const category: RegistrationCategory = isRegistrationCategory(catRaw) ? catRaw : 'Delegate';
      const price = Number(row['Amount'] || row['Price'] || defaultTier?.price || 0) || 0;
      const allowedPay: PaymentStatus[] = ['Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded'];
      const allowedReg: RegistrationStatus[] = ['Pending', 'Confirmed', 'Cancelled', 'Rejected'];
      const payRaw = row['Payment Status'] as PaymentStatus;
      const regRaw = row['Registration Status'] as RegistrationStatus;
      inputs.push({
        eventId,
        fullName,
        email,
        phone,
        whatsapp: row['WhatsApp'] || phone,
        company: row['Company'] || '',
        designation: row['Designation'] || '',
        city: row['City'] || '',
        state: row['State'] || '',
        category,
        ticketType: row['Ticket Type'] || defaultTier?.name || 'Delegate Pass',
        ticketPrice: price,
        source: 'Manual Entry',
        paymentStatus: allowedPay.includes(payRaw) ? payRaw : price === 0 ? 'Complimentary' : 'Pending',
        registrationStatus: allowedReg.includes(regRaw) ? regRaw : 'Pending',
      });
    }
    return { inputs, skippedDuplicates, invalid };
  },

  importCsv(csvText: string, eventId: string): { imported: number; skippedDuplicates: number; invalid: number } {
    authService.assertPermission('manage_registrations');
    const parsed = this.parseImportCsv(csvText, eventId);
    parsed.inputs.forEach((input) => this.create(input, { allowDuplicate: true }));
    return { imported: parsed.inputs.length, skippedDuplicates: parsed.skippedDuplicates, invalid: parsed.invalid };
  },

  exportCsv(regsToExport?: RegistrationRecord[]): void {
    const state = crmStore.getState();
    const list = regsToExport ?? state.registrations;
    exportRowsToCsv(
      `shepower360_registrations_${todayDateStr()}.csv`,
      [
        'Registration ID',
        'Event',
        'Full Name',
        'Email',
        'Phone',
        'WhatsApp',
        'Company',
        'Designation',
        'City',
        'State',
        'Category',
        'Ticket Type',
        'Amount (INR)',
        'Payment Status',
        'Registration Status',
        'Checked In',
        'Registration Date',
      ],
      list.map((r) => [
        r.registrationNumber,
        state.events.find((e) => e.id === r.eventId)?.name || r.eventId,
        r.fullName,
        r.email,
        r.phone,
        r.whatsapp,
        r.company,
        r.designation,
        r.city,
        r.state,
        r.category,
        r.ticketType,
        r.ticketPrice,
        r.paymentStatus,
        r.registrationStatus,
        r.checkedIn ? 'Yes' : 'No',
        r.registrationDate,
      ])
    );
  },
};
