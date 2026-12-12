import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';
import { MessageDeliveryStatus, MessageRecord, TicketRecord } from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { formatShortDate } from './csvUtils';
import { createId, createSecureToken, crmStore, nowIso } from './persistenceAdapter';
import { isServerMode } from '../lib/backend';

/**
 * QR payload: "CQ1." + 128-bit random token. Contains no personal data and no
 * event code; the backend maps it to the ticket. (Older "SP360-..." tokens stay valid.)
 */
function generateOpaqueToken(): string {
  return `CQ1.${createSecureToken(16)}`;
}

/** A ticket may be issued only for a confirmed registration whose payment is settled. */
export function isTicketEligible(reg: { registrationStatus: string; paymentStatus: string; ticketPrice: number }): boolean {
  return (
    reg.registrationStatus === 'Confirmed' &&
    (reg.paymentStatus === 'Paid' || reg.paymentStatus === 'Complimentary' || reg.ticketPrice === 0)
  );
}

export const ticketService = {
  list(eventId?: string): TicketRecord[] {
    const all = crmStore.getState().tickets;
    if (!eventId || eventId === 'ALL') return all;
    return all.filter((t) => t.eventId === eventId);
  },

  getByRegistrationId(registrationId: string): TicketRecord | undefined {
    return crmStore.getState().tickets.find((t) => t.registrationId === registrationId);
  },

  getByQrToken(qrToken: string): TicketRecord | undefined {
    const clean = qrToken.trim();
    return crmStore.getState().tickets.find((t) => t.qrToken === clean);
  },

  ensureTicketForRegistration(registrationId: string, options?: { skipAuthCheck?: boolean }): TicketRecord {
    const state = crmStore.getState();
    const reg = state.registrations.find((r) => r.id === registrationId);
    if (!reg) throw new Error('Registration not found.');

    const existing = state.tickets.find((t) => t.registrationId === registrationId && t.status !== 'Revoked');
    if (existing) return existing;
    if (isServerMode()) {
      throw new Error('QR ticket has not been issued by the backend yet.');
    }
    if (!isTicketEligible(reg)) {
      throw new Error(
        `QR ticket not issued: registration is ${reg.registrationStatus} with payment ${reg.paymentStatus}. Confirm and settle payment first.`
      );
    }

    if (!options?.skipAuthCheck) {
      authService.assertPermission('manage_registrations');
    }

    const ticket: TicketRecord = {
      id: createId('tkt'),
      registrationId: reg.id,
      registrationNumber: reg.registrationNumber,
      eventId: reg.eventId,
      qrToken: generateOpaqueToken(),
      status: reg.checkedIn ? 'Used' : 'Active',
      issuedAt: nowIso(),
      regeneratedCount: 0,
    };

    crmStore.setState((prev) => ({
      ...prev,
      tickets: [ticket, ...prev.tickets],
      registrations: prev.registrations.map((r) =>
        r.id === reg.id ? { ...r, ticketId: ticket.id } : r
      ),
    }));

    return ticket;
  },

  regenerateTicket(registrationId: string): TicketRecord {
    const actor = authService.assertPermission('manage_registrations');
    const state = crmStore.getState();
    const reg = state.registrations.find((r) => r.id === registrationId);
    if (!reg) throw new Error('Registration not found.');
    if (reg.checkedIn) {
      throw new Error('Cannot regenerate a ticket that has already been checked in.');
    }

    const existing = state.tickets.find((t) => t.registrationId === registrationId);
    const nextToken = generateOpaqueToken();

    let nextTicket: TicketRecord;
    if (existing) {
      nextTicket = {
        ...existing,
        qrToken: nextToken,
        status: 'Active',
        issuedAt: nowIso(),
        regeneratedCount: existing.regeneratedCount + 1,
      };
      crmStore.setState((prev) => ({
        ...prev,
        tickets: prev.tickets.map((t) => (t.id === existing.id ? nextTicket : t)),
      }));
    } else {
      nextTicket = this.ensureTicketForRegistration(registrationId);
    }

    logActivity({
      entityType: 'ticket',
      entityId: nextTicket.id,
      eventId: reg.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'QR Ticket Regenerated',
      details: `Issued new QR token for ${reg.registrationNumber}; prior token invalidated`,
    });

    return nextTicket;
  },

  revokeTicket(ticketId: string): void {
    crmStore.setState((prev) => ({
      ...prev,
      tickets: prev.tickets.map((t) => (t.id === ticketId ? { ...t, status: 'Revoked' } : t)),
    }));
  },

  async renderQrDataUrl(qrToken: string, size = 240): Promise<string> {
    return QRCode.toDataURL(qrToken, {
      width: size,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F2544',
        light: '#FFFFFF',
      },
    });
  },

  async downloadTicketPdf(registrationId: string): Promise<void> {
    const state = crmStore.getState();
    const reg = state.registrations.find((r) => r.id === registrationId);
    if (!reg) throw new Error('Registration not found.');
    const event = state.events.find((e) => e.id === reg.eventId);
    const ticket = this.ensureTicketForRegistration(registrationId, { skipAuthCheck: true });
    const qrUrl = await this.renderQrDataUrl(ticket.qrToken, 360);

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a5' });
    // Navy header band
    doc.setFillColor(15, 37, 68);
    doc.rect(0, 0, 148, 34, 'F');
    doc.setFillColor(180, 35, 90);
    doc.rect(0, 34, 148, 2, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('SHEPOWER 360', 12, 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text('OFFICIAL DIGITAL EVENT PASS · CHANNELIAM', 12, 21);

    // Event title
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text(event?.name || 'ShePower Event', 12, 48);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(71, 85, 105);
    doc.text(`${formatShortDate(event?.startDate || '')} · ${event?.startTime || ''} – ${event?.endTime || ''}`, 12, 55);
    doc.text(`${event?.venue || ''}, ${event?.city || ''}`, 12, 61);

    // Attendee block
    doc.setDrawColor(226, 232, 240);
    doc.line(12, 68, 136, 68);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.setTextColor(15, 23, 42);
    doc.text(reg.fullName, 12, 78);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(71, 85, 105);
    doc.text([reg.designation, reg.company].filter(Boolean).join(' · ') || 'Registered Attendee', 12, 85);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(180, 35, 90);
    doc.text(`CATEGORY: ${reg.category.toUpperCase()}`, 12, 95);

    doc.setTextColor(15, 23, 42);
    doc.text(`PASS ID: ${reg.registrationNumber}`, 12, 102);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(`Ticket Type: ${reg.ticketType} · Payment: ${reg.paymentStatus}`, 12, 109);

    // QR Code centered
    doc.addImage(qrUrl, 'PNG', 44, 118, 60, 60);

    doc.setFont('courier', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 37, 68);
    doc.text(ticket.qrToken, 74, 185, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Present this QR code at the venue registration desk for instant verification.',
      74,
      194,
      { align: 'center' }
    );

    doc.save(`${reg.registrationNumber}_Ticket.pdf`);
  },

  dispatchTicket(registrationId: string, channel: 'Email' | 'WhatsApp'): MessageRecord {
    const actor = authService.assertPermission('manage_registrations');
    const state = crmStore.getState();
    const reg = state.registrations.find((r) => r.id === registrationId);
    if (!reg) throw new Error('Registration not found.');
    const event = state.events.find((e) => e.id === reg.eventId);
    const ticket = this.ensureTicketForRegistration(registrationId, { skipAuthCheck: true });

    const integration = state.integrations.find(
      (i) => i.id === (channel === 'Email' ? 'email' : 'whatsapp')
    );
    // Local preview has no provider connection: nothing is actually sent, so the
    // message is only queued. Delivery status comes from the provider in Supabase mode.
    void integration;
    const isConnected = false;
    const status: MessageDeliveryStatus = 'Pending Provider';
    const providerResponseNote = `Preview mode: ${channel} not sent. Configure the backend notification provider to deliver.`;

    const recipientAddress = channel === 'Email' ? reg.email : reg.whatsapp || reg.phone;
    const msg: MessageRecord = {
      id: createId('msg'),
      contactId: reg.contactId,
      registrationId: reg.id,
      eventId: reg.eventId,
      recipientName: reg.fullName,
      recipientAddress,
      channel,
      type: channel === 'Email' ? 'QR Ticket Delivery' : 'WhatsApp Notification',
      subject:
        channel === 'Email'
          ? `Your Digital Pass — ${event?.name || 'ShePower Event'} (${reg.registrationNumber})`
          : undefined,
      body: `Hello ${reg.fullName}, your pass (${reg.registrationNumber}) for ${event?.name || 'ShePower Event'} is ready. Ticket Token: ${ticket.qrToken}. Venue: ${event?.venue || ''}, ${event?.city || ''}.`,
      status,
      providerResponseNote,
      createdAt: nowIso(),
    };

    crmStore.setState((prev) => ({
      ...prev,
      messages: [msg, ...prev.messages],
      tickets: prev.tickets.map((t) =>
        t.id === ticket.id
          ? {
              ...t,
              ...(channel === 'Email'
                ? { lastSentEmailAt: msg.createdAt }
                : { lastSentWhatsAppAt: msg.createdAt }),
            }
          : t
      ),
    }));

    logActivity({
      entityType: 'ticket',
      entityId: ticket.id,
      eventId: reg.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: `Ticket ${channel} ${isConnected ? 'Sent' : 'Queued'}`,
      details: `${reg.registrationNumber} -> ${recipientAddress} (${status})`,
    });

    return msg;
  },
};
