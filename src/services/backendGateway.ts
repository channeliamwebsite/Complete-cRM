import { fromDb, getSupabase, isServerMode } from '../lib/backend';
import {
  AttendanceRecord,
  BadgePrintLog,
  BadgePrintStatus,
  MessageRecord,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  RegistrationRecord,
  TicketRecord,
  UserAccount,
  UserRole,
  WorkspaceRecord,
} from '../types/crm';
import { attendanceService, ScanVerificationResult } from './attendanceService';
import { authService } from './authService';
import { badgeService } from './badgeService';
import { paymentService } from './paymentService';
import { RegistrationCreateInput, registrationService } from './registrationService';
import { teamService } from './teamService';
import { serverStore } from './persistenceAdapter';
import { ticketService } from './ticketService';

/**
 * Every operation that must be trusted (ticket issue, check-in, payment,
 * badge print accounting, staff accounts) goes through this gateway.
 *
 *  - Supabase mode: a PostgreSQL RPC (SECURITY DEFINER; re-checks auth, role and
 *    workspace and writes atomically) or, where provider secrets are needed,
 *    the staff-api Edge Function.
 *  - Local preview mode: delegates to the in-browser services (demo only).
 *
 * UI code must call the gateway, never write these tables directly.
 */

async function rpc<TRes>(fn: string, args: Record<string, unknown>): Promise<TRes> {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw new Error(error.message || `Backend operation ${fn} failed.`);
  return fromDb<TRes>(data);
}

/** Edge Function staff-api (service-role work: Auth admin, provider checks). */
async function staffApi<TRes>(action: string, data: Record<string, unknown>): Promise<TRes> {
  const { data: res, error } = await getSupabase().functions.invoke('staff-api', { body: { action, data } });
  if (error) {
    let message = error.message;
    try {
      const body = await (error as { context?: Response }).context?.json();
      if (body?.error) message = body.error;
    } catch {
      /* keep generic message */
    }
    throw new Error(message || `Backend operation ${action} failed.`);
  }
  return fromDb<TRes>(res);
}

export type CheckInResult = ScanVerificationResult & {
  /** Present on SUCCESS / ALREADY_CHECKED_IN: whether a badge was already printed. */
  badgeAlreadyPrinted?: boolean;
};

export type RegistrationInput = RegistrationCreateInput;

export interface WorkspaceDeletionCounts {
  events: number;
  registrations: number;
  attendees: number;
  payments: number;
  tickets: number;
  users: number;
  contacts: number;
  leads: number;
  sponsors: number;
  campaigns: number;
  messages: number;
  badgeLogs: number;
  groupBookings: number;
  activities: number;
}

export interface WorkspaceDeletionCheck {
  workspace: WorkspaceRecord;
  counts: WorkspaceDeletionCounts;
  blockers: string[];
  canDelete: boolean;
}

export interface WorkspaceDeletionResult {
  deleted: boolean;
  blockers?: string[];
  counts?: WorkspaceDeletionCounts;
}

function requireServer(what: string): void {
  if (!isServerMode()) throw new Error(`${what} requires the Supabase backend.`);
}

export const backendGateway = {
  mode(): 'supabase' | 'local' {
    return isServerMode() ? 'supabase' : 'local';
  },

  // ---------------------------------------------------------------- check-in
  async checkIn(params: {
    token: string;
    eventId: string;
    method: AttendanceRecord['method'];
    deviceId: string;
  }): Promise<CheckInResult> {
    if (isServerMode()) {
      return rpc('check_in_ticket', { p_token: params.token, p_event_id: params.eventId, p_method: params.method, p_device_id: params.deviceId });
    }
    const res = attendanceService.verifyAndCheckIn(params.token, {
      expectedEventId: params.eventId,
      method: params.method,
      deviceId: params.deviceId,
    });
    return withBadgeFlag(res);
  },

  async manualCheckIn(registrationId: string, deviceId: string): Promise<CheckInResult> {
    if (isServerMode()) {
      return rpc('manual_check_in', { p_registration_id: registrationId, p_device_id: deviceId });
    }
    authService.assertPermission('manual_check_in');
    return withBadgeFlag(attendanceService.manualCheckInByRegistrationId(registrationId, deviceId));
  },

  // ------------------------------------------------------------- badge print
  async recordBadgePrint(params: {
    registrationId: string;
    status: BadgePrintStatus;
    method: NonNullable<BadgePrintLog['printMethod']>;
    stationId: string;
    reprintReason?: string;
    failureReason?: string;
  }): Promise<BadgePrintLog> {
    if (isServerMode()) {
      return rpc('record_badge_print', {
        p_registration_id: params.registrationId,
        p_status: params.status,
        p_method: params.method,
        p_station_id: params.stationId,
        p_reprint_reason: params.reprintReason ?? null,
        p_failure_reason: params.failureReason ?? null,
      });
    }
    return badgeService.recordBadgePrint(params);
  },

  // ------------------------------------------------------------------ tickets
  async issueTicket(registrationId: string): Promise<TicketRecord> {
    if (isServerMode()) return rpc('issue_ticket', { p_registration_id: registrationId });
    return ticketService.ensureTicketForRegistration(registrationId);
  },

  async regenerateTicket(registrationId: string): Promise<TicketRecord> {
    if (isServerMode()) return rpc('regenerate_ticket', { p_registration_id: registrationId });
    return ticketService.regenerateTicket(registrationId);
  },

  async sendTicket(registrationId: string, channel: 'Email' | 'WhatsApp'): Promise<MessageRecord> {
    if (isServerMode()) return rpc('send_ticket', { p_registration_id: registrationId, p_channel: channel });
    return ticketService.dispatchTicket(registrationId, channel);
  },

  // ------------------------------------------------------------ registrations
  async createRegistration(input: RegistrationInput): Promise<RegistrationRecord> {
    if (isServerMode()) return rpc('admin_create_registration', { p: input });
    return registrationService.create(input);
  },

  async importRegistrations(csvText: string, eventId: string): Promise<{ imported: number; skippedDuplicates: number; invalid: number; failed: number }> {
    if (!isServerMode()) return { ...registrationService.importCsv(csvText, eventId), failed: 0 };
    authService.assertPermission('manage_registrations');
    const parsed = registrationService.parseImportCsv(csvText, eventId);
    let imported = 0;
    let failed = 0;
    for (const input of parsed.inputs) {
      try {
        await rpc('admin_create_registration', { p: input });
        imported++;
      } catch {
        failed++;
      }
    }
    return { imported, skippedDuplicates: parsed.skippedDuplicates, invalid: parsed.invalid, failed };
  },

  async approveRegistration(id: string): Promise<RegistrationRecord> {
    if (isServerMode()) return rpc('set_registration_status', { p_registration_id: id, p_action: 'approve' });
    return registrationService.approve(id);
  },

  async rejectRegistration(id: string): Promise<RegistrationRecord> {
    if (isServerMode()) return rpc('set_registration_status', { p_registration_id: id, p_action: 'reject' });
    return registrationService.reject(id);
  },

  async cancelRegistration(id: string): Promise<RegistrationRecord> {
    if (isServerMode()) return rpc('set_registration_status', { p_registration_id: id, p_action: 'cancel' });
    return registrationService.cancel(id);
  },

  async deleteRegistration(id: string): Promise<void> {
    if (isServerMode()) {
      await rpc('set_registration_status', { p_registration_id: id, p_action: 'delete' });
      return;
    }
    registrationService.delete(id);
  },

  // ----------------------------------------------------------------- payments
  async recordManualPayment(params: {
    registrationId: string;
    amount: number;
    method: PaymentMethod;
    gatewayReference: string;
    status: PaymentStatus;
    notes?: string;
  }): Promise<PaymentRecord> {
    if (isServerMode()) return rpc('record_manual_payment', { p: params });
    return paymentService.recordManualPayment(params);
  },

  async refundPayment(paymentId: string, reason: string): Promise<PaymentRecord> {
    if (isServerMode()) return rpc('mark_payment_refunded', { p_payment_id: paymentId, p_reason: reason });
    return paymentService.markRefunded(paymentId, reason);
  },

  // --------------------------------------------------------------- team/users
  async saveStaffUser(params: {
    id?: string;
    fullName: string;
    email: string;
    phone: string;
    role: UserRole;
    assignedEventIds: string[];
    workspaceIds: string[];
    status: 'Active' | 'Inactive';
    passwordHashOrPin?: string;
  }): Promise<UserAccount> {
    if (isServerMode()) {
      // staff-api creates the Supabase Auth account and emails an invite to set the password.
      const { passwordHashOrPin: _ignored, ...rest } = params;
      return staffApi('upsertStaffUser', rest);
    }
    if (params.id) {
      const { id, ...patch } = params;
      return teamService.updateUser(id, patch);
    }
    return teamService.createUser({ ...params, passwordHashOrPin: params.passwordHashOrPin || '' });
  },

  async deleteStaffUser(id: string): Promise<void> {
    if (isServerMode()) {
      await staffApi('deleteStaffUser', { userId: id });
      return;
    }
    teamService.deleteUser(id);
  },

  // ------------------------------------------------------------- workspaces (Super Admin)
  /** Counts of everything that depends on a workspace, and why it cannot be deleted (if so). */
  async workspaceDeletionCheck(workspaceId: string): Promise<WorkspaceDeletionCheck> {
    requireServer('Workspace deletion');
    return rpc('workspace_deletion_check', { p_workspace_id: workspaceId });
  },

  /** Deletes an empty workspace. Refusals come back as { deleted: false, blockers } and are audit-logged. */
  async deleteWorkspace(workspaceId: string, confirmName: string): Promise<WorkspaceDeletionResult> {
    requireServer('Workspace deletion');
    const res = await rpc<WorkspaceDeletionResult>('delete_workspace', { p_workspace_id: workspaceId, p_confirm_name: confirmName });
    if (res.deleted) await serverStore?.reload('workspaces');
    return res;
  },

  async archiveWorkspace(workspaceId: string): Promise<WorkspaceRecord> {
    requireServer('Workspace archiving');
    const res = await rpc<WorkspaceRecord>('archive_workspace', { p_workspace_id: workspaceId });
    await serverStore?.reload('workspaces');
    return res;
  },

  // ------------------------------------------------------------- integrations
  /** Asks the backend which provider secrets are configured and performs live API checks. */
  async refreshIntegrationStatus(): Promise<{ id: string; status: string; message: string }[]> {
    if (!isServerMode()) {
      throw new Error('Integration checks require the Supabase backend. In preview mode nothing is connected.');
    }
    return staffApi('checkIntegrations', {});
  },
};

function withBadgeFlag(res: ScanVerificationResult): CheckInResult {
  if (res.outcome === 'INVALID_TICKET') return res;
  const printed = badgeService
    .listPrintLogs()
    .some((l) => l.registrationId === res.registration.id && l.printStatus !== 'Failed');
  return { ...res, badgeAlreadyPrinted: printed };
}
