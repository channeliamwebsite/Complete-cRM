import { AttendanceRecord, RegistrationRecord, TicketRecord } from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { createId, crmStore, nowIso } from './persistenceAdapter';

export type ScanVerificationResult =
  | {
      outcome: 'SUCCESS';
      registration: RegistrationRecord;
      ticket: TicketRecord;
      attendance: AttendanceRecord;
    }
  | {
      outcome: 'ALREADY_CHECKED_IN';
      registration: RegistrationRecord;
      ticket: TicketRecord;
      previousCheckInAt: string;
      previousCheckInBy: string;
    }
  | {
      outcome: 'INVALID_TICKET';
      reason: string;
      scannedToken: string;
    };

export const attendanceService = {
  list(eventId?: string): AttendanceRecord[] {
    const all = crmStore.getState().attendance;
    if (!eventId || eventId === 'ALL') return all;
    return all.filter((a) => a.eventId === eventId);
  },

  verifyAndCheckIn(
    qrInput: string,
    options?: {
      expectedEventId?: string;
      method?: AttendanceRecord['method'];
      deviceId?: string;
    }
  ): ScanVerificationResult {
    const staff = authService.assertPermission('use_scanner');
    const clean = qrInput.trim();
    const state = crmStore.getState();

    // Allow scanning either opaque qrToken OR manual entry of registrationNumber
    const ticket = state.tickets.find(
      (t) =>
        t.qrToken.toUpperCase() === clean.toUpperCase() ||
        t.registrationNumber.toUpperCase() === clean.toUpperCase()
    );

    // Typing a registration number (instead of scanning the QR token) is a manual check-in.
    if (ticket && ticket.qrToken.toUpperCase() !== clean.toUpperCase() && !authService.hasPermission('manual_check_in', staff)) {
      return {
        outcome: 'INVALID_TICKET',
        reason: 'Registration-number entry needs an authorised user. Scan the QR code instead.',
        scannedToken: clean,
      };
    }

    if (!ticket) {
      return {
        outcome: 'INVALID_TICKET',
        reason: 'Ticket identifier not found in system.',
        scannedToken: clean,
      };
    }

    if (ticket.status === 'Revoked') {
      return {
        outcome: 'INVALID_TICKET',
        reason: 'This QR ticket has been revoked or replaced by a newer pass.',
        scannedToken: clean,
      };
    }

    if (options?.expectedEventId && options.expectedEventId !== 'ALL' && ticket.eventId !== options.expectedEventId) {
      const ticketEvent = state.events.find((e) => e.id === ticket.eventId);
      return {
        outcome: 'INVALID_TICKET',
        reason: `Wrong event pass. Ticket belongs to ${ticketEvent?.name || 'another event'}.`,
        scannedToken: clean,
      };
    }

    const reg = state.registrations.find((r) => r.id === ticket.registrationId);
    if (!reg) {
      return {
        outcome: 'INVALID_TICKET',
        reason: 'Linked registration record could not be located.',
        scannedToken: clean,
      };
    }

    if (reg.registrationStatus !== 'Confirmed') {
      return {
        outcome: 'INVALID_TICKET',
        reason: `Registration status is "${reg.registrationStatus}". Only Confirmed passes may enter.`,
        scannedToken: clean,
      };
    }

    if (
      state.settings.requirePaymentForCheckIn &&
      reg.paymentStatus !== 'Paid' &&
      reg.paymentStatus !== 'Complimentary'
    ) {
      return {
        outcome: 'INVALID_TICKET',
        reason: `Payment status is "${reg.paymentStatus}". Clear payment at registration desk.`,
        scannedToken: clean,
      };
    }

    // Atomic duplicate check-in verification
    const existingAttendance = state.attendance.find(
      (a) => a.registrationId === reg.id || a.ticketId === ticket.id
    );
    if (reg.checkedIn || ticket.status === 'Used' || existingAttendance) {
      return {
        outcome: 'ALREADY_CHECKED_IN',
        registration: reg,
        ticket,
        previousCheckInAt: existingAttendance?.checkedInAt || reg.checkedInAt || nowIso(),
        previousCheckInBy: existingAttendance?.checkedInByName || reg.checkedInBy || 'Staff',
      };
    }

    const timestamp = nowIso();
    const record: AttendanceRecord = {
      id: createId('att'),
      ticketId: ticket.id,
      qrToken: ticket.qrToken,
      registrationId: reg.id,
      registrationNumber: reg.registrationNumber,
      eventId: reg.eventId,
      attendeeName: reg.fullName,
      category: reg.category,
      company: reg.company,
      checkedInAt: timestamp,
      checkedInByUserId: staff.id,
      checkedInByName: staff.fullName,
      method: options?.method || 'Camera QR',
      scannerDeviceId: options?.deviceId,
      badgePrintStatus: 'Not Printed',
    };

    const updatedReg: RegistrationRecord = {
      ...reg,
      checkedIn: true,
      checkedInAt: timestamp,
      checkedInBy: staff.fullName,
      updatedAt: timestamp,
    };

    const updatedTicket: TicketRecord = {
      ...ticket,
      status: 'Used',
    };

    crmStore.setState((prev) => ({
      ...prev,
      attendance: [record, ...prev.attendance],
      registrations: prev.registrations.map((r) => (r.id === reg.id ? updatedReg : r)),
      tickets: prev.tickets.map((t) => (t.id === ticket.id ? updatedTicket : t)),
    }));

    logActivity({
      entityType: 'registration',
      entityId: reg.id,
      eventId: reg.eventId,
      actorId: staff.id,
      actorName: staff.fullName,
      action: 'Attendee Checked In',
      details: `${reg.fullName} (${reg.registrationNumber}) checked in via ${record.method}`,
    });

    return {
      outcome: 'SUCCESS',
      registration: updatedReg,
      ticket: updatedTicket,
      attendance: record,
    };
  },

  manualCheckInByRegistrationId(registrationId: string, deviceId?: string): ScanVerificationResult {
    authService.assertPermission('manual_check_in');
    const ticket = crmStore.getState().tickets.find(
      (t) => t.registrationId === registrationId && t.status !== 'Revoked'
    );
    if (!ticket) {
      return {
        outcome: 'INVALID_TICKET',
        reason: 'No active QR ticket found for this registration. Confirm registration first.',
        scannedToken: registrationId,
      };
    }
    return this.verifyAndCheckIn(ticket.qrToken, { method: 'Manual Search', deviceId });
  },
};
