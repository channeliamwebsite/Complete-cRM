import { PaymentMethod, PaymentRecord, PaymentStatus } from '../types/crm';
import { logActivity } from './activityService';
import { authService } from './authService';
import { exportRowsToCsv } from './csvUtils';
import { createId, crmStore, nowIso, todayDateStr } from './persistenceAdapter';
import { ticketService } from './ticketService';

export const paymentService = {
  list(eventId?: string): PaymentRecord[] {
    const all = crmStore.getState().payments;
    if (!eventId || eventId === 'ALL') return all;
    return all.filter((p) => p.eventId === eventId);
  },

  recordManualPayment(params: {
    registrationId: string;
    amount: number;
    method: PaymentMethod;
    gatewayReference: string;
    status: PaymentStatus;
    notes?: string;
  }): PaymentRecord {
    const actor = authService.assertPermission('manage_payments');
    const state = crmStore.getState();
    const reg = state.registrations.find((r) => r.id === params.registrationId);
    if (!reg) throw new Error('Registration not found.');

    const record: PaymentRecord = {
      id: createId('pay'),
      transactionId: createId('TXN').toUpperCase(),
      registrationId: reg.id,
      registrationNumber: reg.registrationNumber,
      attendeeName: reg.fullName,
      eventId: reg.eventId,
      amount: params.amount,
      currency: 'INR',
      method: params.method,
      paymentDate: todayDateStr(),
      status: params.status,
      gatewayReference: params.gatewayReference || `MAN-${Date.now().toString(36).toUpperCase()}`,
      // Manually recorded payments are staff-attested, not gateway-verified.
      verifiedByBackend: false,
      notes: params.notes,
      createdAt: nowIso(),
    };

    const shouldConfirm = params.status === 'Paid' || params.status === 'Complimentary';

    crmStore.setState((prev) => ({
      ...prev,
      payments: [record, ...prev.payments],
      registrations: prev.registrations.map((r) =>
        r.id === reg.id
          ? {
              ...r,
              paymentStatus: params.status,
              registrationStatus: shouldConfirm ? 'Confirmed' : r.registrationStatus,
              updatedAt: nowIso(),
            }
          : r
      ),
    }));

    if (shouldConfirm) {
      ticketService.ensureTicketForRegistration(reg.id, { skipAuthCheck: true });
    }

    logActivity({
      entityType: 'payment',
      entityId: record.id,
      eventId: reg.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Payment Recorded',
      details: `${record.transactionId} (${record.status}) for ${reg.registrationNumber}`,
    });

    return record;
  },

  markRefunded(paymentId: string, reason: string): PaymentRecord {
    const actor = authService.assertPermission('manage_payments');
    let updated: PaymentRecord | undefined;

    crmStore.setState((prev) => {
      const target = prev.payments.find((p) => p.id === paymentId);
      if (!target) return prev;
      updated = {
        ...target,
        status: 'Refunded',
        notes: reason || 'Refund processed by finance admin',
      };
      return {
        ...prev,
        payments: prev.payments.map((p) => (p.id === paymentId ? updated! : p)),
        registrations: prev.registrations.map((r) =>
          r.id === target.registrationId
            ? { ...r, paymentStatus: 'Refunded', registrationStatus: 'Cancelled', updatedAt: nowIso() }
            : r
        ),
        tickets: prev.tickets.map((t) =>
          t.registrationId === target.registrationId ? { ...t, status: 'Revoked' } : t
        ),
      };
    });

    if (!updated) throw new Error('Payment record not found.');

    logActivity({
      entityType: 'payment',
      entityId: paymentId,
      eventId: updated.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Payment Refunded',
      details: `Refunded ${updated.transactionId} (${updated.registrationNumber})`,
    });

    return updated;
  },

  // Razorpay signature verification happens ONLY in Cloud Functions
  // (functions/src/payments.ts). The browser never decides that a payment succeeded.

  exportCsv(paymentsToExport?: PaymentRecord[]): void {
    const state = crmStore.getState();
    const list = paymentsToExport ?? state.payments;
    exportRowsToCsv(
      `shepower360_payments_${todayDateStr()}.csv`,
      [
        'Transaction ID',
        'Registration ID',
        'Attendee',
        'Event',
        'Amount (INR)',
        'Method',
        'Payment Date',
        'Status',
        'Gateway Reference',
        'Backend Verified',
      ],
      list.map((p) => [
        p.transactionId,
        p.registrationNumber,
        p.attendeeName,
        state.events.find((e) => e.id === p.eventId)?.name || p.eventId,
        p.amount,
        p.method,
        p.paymentDate,
        p.status,
        p.gatewayReference,
        p.verifiedByBackend ? 'Yes' : 'No',
      ])
    );
  },
};
