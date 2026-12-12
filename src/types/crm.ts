export type NavModuleId =
  | 'overview'
  | 'workspaces'
  | 'sponsors'
  | 'speakers'
  | 'events'
  | 'registrations'
  | 'leads'
  | 'contacts'
  | 'attendees'
  | 'scanner'
  | 'badges'
  | 'campaigns'
  | 'communications'
  | 'payments'
  | 'analytics'
  | 'integrations'
  | 'team'
  | 'settings';

export type UserRole =
  | 'SUPER_ADMIN'
  | 'ADMIN'
  | 'REGISTRATION_TEAM'
  | 'SCANNER_VOLUNTEER'
  | 'MARKETING_TEAM';

export interface UserAccount {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: UserRole;
  assignedEventIds: string[]; // empty means all if SUPER_ADMIN
  /** Workspaces this user may access. Ignored for SUPER_ADMIN (all workspaces). */
  workspaceIds: string[];
  status: 'Active' | 'Inactive';
  /** LOCAL PREVIEW MODE ONLY. Never set in Supabase mode — Supabase Auth owns credentials. */
  passwordHashOrPin?: string;
  lastActiveAt: string;
  createdAt: string;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  brandName: string;
  primaryColor: string;
  status: 'Active' | 'Archived';
  createdAt: string;
  updatedAt: string;
}

export type EventStatus = 'Draft' | 'Published' | 'Ongoing' | 'Completed' | 'Archived';

export interface TicketTier {
  id: string;
  name: string;
  category: RegistrationCategory;
  price: number;
  capacity: number;
  soldCount: number;
  description: string;
}

export interface EventRecord {
  id: string;
  workspaceId: string;
  code: string; // e.g., SP27
  name: string;
  edition: string;
  description: string;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  venue: string;
  city: string;
  bannerUrl: string;
  registrationOpenDate: string;
  registrationCloseDate: string;
  capacity: number;
  status: EventStatus;
  ticketTiers: TicketTier[];
  createdAt: string;
  updatedAt: string;
}

export type LeadSource =
  | 'Website'
  | 'Meta Ads'
  | 'Instagram'
  | 'Facebook'
  | 'LinkedIn'
  | 'WhatsApp'
  | 'Google Forms'
  | 'Manual Entry'
  | 'Referral'
  | 'Other';

export type LeadStatus =
  | 'New'
  | 'Contacted'
  | 'Interested'
  | 'Follow-up'
  | 'Converted'
  | 'Not Interested'
  | 'Lost';

export type LeadPriority = 'Low' | 'Medium' | 'High' | 'Urgent';

export interface LeadNote {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

export interface LeadRecord {
  id: string;
  workspaceId?: string;
  fullName: string;
  email: string;
  phone: string;
  whatsapp: string;
  company: string;
  designation: string;
  location: string;
  industry: string;
  source: LeadSource;
  interestedEventId: string;
  category: ContactCategory;
  assignedToUserId: string;
  status: LeadStatus;
  priority: LeadPriority;
  followUpDate: string;
  notes: string;
  internalNotes: LeadNote[];
  convertedContactId?: string;
  convertedRegistrationId?: string;
  createdAt: string;
  updatedAt: string;
}

export type ContactCategory =
  | 'Entrepreneurs'
  | 'Business Owners'
  | 'Homemakers'
  | 'Students'
  | 'Speakers'
  | 'Sponsors'
  | 'Media'
  | 'Partners'
  | 'VIPs';

export interface ContactRecord {
  id: string;
  workspaceId?: string;
  fullName: string;
  email: string;
  phone: string;
  whatsapp: string;
  company: string;
  designation: string;
  location: string;
  industry: string;
  category: ContactCategory;
  tags: string[];
  previousEventIds: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type RegistrationCategory =
  | 'Delegate'
  | 'Media'
  | 'Student'
  | 'Speaker'
  | 'VIP'
  | 'Sponsor'
  | 'Organiser'
  | 'Volunteer'
  | 'Partner';

export type RegistrationStatus = 'Pending' | 'Confirmed' | 'Cancelled' | 'Rejected';

export type PaymentStatus = 'Paid' | 'Pending' | 'Failed' | 'Complimentary' | 'Refunded';

export interface RegistrationRecord {
  id: string;
  workspaceId?: string;
  registrationNumber: string; // e.g., SP27-0001
  eventId: string;
  contactId?: string;
  sourceSubmissionId?: string;
  fullName: string;
  email: string;
  phone: string;
  whatsapp: string;
  company: string;
  designation: string;
  city: string;
  state: string;
  category: RegistrationCategory;
  ticketType: string;
  ticketPrice: number;
  source: LeadSource;
  registrationDate: string;
  paymentStatus: PaymentStatus;
  registrationStatus: RegistrationStatus;
  ticketId?: string;
  checkedIn: boolean;
  checkedInAt?: string;
  checkedInBy?: string;
  createdAt: string;
  updatedAt: string;
}

export type TicketStatus = 'Active' | 'Used' | 'Revoked';

export interface TicketRecord {
  id: string;
  workspaceId?: string;
  registrationId: string;
  registrationNumber: string;
  eventId: string;
  /** Opaque, secure ticket identifier encoded in QR. Never contains PII. */
  qrToken: string;
  status: TicketStatus;
  issuedAt: string;
  regeneratedCount: number;
  lastSentEmailAt?: string;
  lastSentWhatsAppAt?: string;
}

export interface AttendanceRecord {
  id: string;
  workspaceId?: string;
  ticketId: string;
  qrToken: string;
  registrationId: string;
  registrationNumber: string;
  eventId: string;
  attendeeName: string;
  category: RegistrationCategory;
  company: string;
  checkedInAt: string;
  checkedInByUserId: string;
  checkedInByName: string;
  method: 'Camera QR' | 'Image QR' | 'Manual Search';
  /** Identifier of the scanning device / station (per-browser, stored locally). */
  scannerDeviceId?: string;
  badgePrintStatus?: BadgePrintStatus;
}

/**
 * Browser printing cannot confirm that paper came out of the printer, so
 * 'Sent to Print Dialog' is distinct from 'Printed' (confirmed by the local print agent).
 */
export type BadgePrintStatus = 'Not Printed' | 'Sent to Print Dialog' | 'Printed' | 'Failed';

export type BadgePaperSize = 'A6' | '4x6' | 'CR80' | 'A4_4UP';

export interface BadgeTemplateRecord {
  id: string;
  category: RegistrationCategory;
  headerBg: string;
  accentColor: string;
  textColor?: string;
  labelText: string;
  showCompany: boolean;
  showDesignation: boolean;
  showEventLogo: boolean;
  showLanyardHole: boolean;
  paperSize: BadgePaperSize;
  updatedAt: string;
}

export interface BadgePrintLog {
  id: string;
  workspaceId?: string;
  registrationId: string;
  registrationNumber: string;
  attendeeName: string;
  eventId: string;
  category: RegistrationCategory;
  printedBy: string;
  printedAt: string;
  isReprint: boolean;
  printStatus?: BadgePrintStatus;
  printMethod?: 'Browser Dialog' | 'Print Agent' | 'PDF Download';
  reprintReason?: string;
  stationId?: string;
  failureReason?: string;
}

export type PaymentMethod = 'Razorpay UPI' | 'Razorpay Card' | 'Razorpay Netbanking' | 'Razorpay Other' | 'Bank Transfer' | 'Cash' | 'Complimentary';

export interface PaymentRecord {
  id: string;
  workspaceId?: string;
  transactionId: string;
  registrationId: string;
  registrationNumber: string;
  attendeeName: string;
  eventId: string;
  amount: number;
  currency: 'INR';
  method: PaymentMethod;
  paymentDate: string;
  status: PaymentStatus;
  gatewayReference: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  verifiedByBackend: boolean;
  notes?: string;
  createdAt: string;
}

export type CampaignChannel = 'Email' | 'WhatsApp';

export type AudienceSegment =
  | 'All Contacts'
  | 'New Leads'
  | 'Registered Attendees'
  | 'Pending Registrations'
  | 'Previous ShePower Attendees'
  | 'Speakers'
  | 'Sponsors'
  | 'VIPs'
  | 'Not Yet Registered';

export type CampaignStatus = 'Draft' | 'Scheduled' | 'Queued' | 'Sent' | 'Partial';

export interface CampaignRecord {
  id: string;
  workspaceId?: string;
  name: string;
  channel: CampaignChannel;
  eventId: string;
  segment: AudienceSegment;
  filterCategory?: RegistrationCategory | ContactCategory | 'All';
  subject?: string;
  messageBody: string;
  status: CampaignStatus;
  scheduledFor?: string;
  sentAt?: string;
  totalRecipients: number;
  sentCount: number;
  deliveredCount: number;
  failedCount: number;
  openedCount: number;
  clickedCount: number;
  createdBy: string;
  createdAt: string;
}

export type MessageType =
  | 'Registration Confirmation'
  | 'QR Ticket Delivery'
  | 'WhatsApp Notification'
  | 'Campaign Message'
  | 'Follow-up Message'
  | 'Payment Notification';

export type MessageDeliveryStatus =
  | 'Pending Provider'
  | 'Queued'
  | 'Sent'
  | 'Delivered'
  | 'Failed';

export interface MessageRecord {
  id: string;
  workspaceId?: string;
  contactId?: string;
  registrationId?: string;
  leadId?: string;
  eventId?: string;
  campaignId?: string;
  recipientName: string;
  recipientAddress: string; // email or whatsapp number
  channel: CampaignChannel;
  type: MessageType;
  subject?: string;
  body: string;
  status: MessageDeliveryStatus;
  providerMessageId?: string;
  providerResponseNote: string;
  createdAt: string;
}

export interface ActivityRecord {
  id: string;
  workspaceId?: string;
  entityType: 'event' | 'lead' | 'contact' | 'registration' | 'ticket' | 'payment' | 'campaign' | 'team' | 'integration';
  entityId: string;
  eventId?: string;
  actorId: string;
  actorName: string;
  action: string;
  details: string;
  createdAt: string;
}

export type IntegrationProviderId =
  | 'wordpress'
  | 'supabase'
  | 'google_sheets'
  | 'email'
  | 'whatsapp'
  | 'razorpay';

export type IntegrationConnectionStatus = 'not_connected' | 'configured_unverified' | 'connected' | 'error';

export interface IntegrationConfigRecord {
  id: IntegrationProviderId;
  name: string;
  subtitle: string;
  status: IntegrationConnectionStatus;
  lastVerifiedAt?: string;
  verificationMessage?: string;
  fields: Record<string, string>;
  updatedAt: string;
}

export interface OrganizationSettings {
  organizationName: string;
  brandName: string;
  supportEmail: string;
  supportPhone: string;
  currency: 'INR';
  timezone: string;
  registrationIdPrefix: string;
  allowDuplicateEmailsAcrossEvents: boolean;
  requirePaymentForCheckIn: boolean;
  updatedAt: string;
}

export interface CRMDatabaseState {
  workspaces: WorkspaceRecord[];
  users: UserAccount[];
  events: EventRecord[];
  leads: LeadRecord[];
  contacts: ContactRecord[];
  registrations: RegistrationRecord[];
  tickets: TicketRecord[];
  attendance: AttendanceRecord[];
  badgeTemplates: BadgeTemplateRecord[];
  badgeLogs: BadgePrintLog[];
  payments: PaymentRecord[];
  campaigns: CampaignRecord[];
  messages: MessageRecord[];
  activities: ActivityRecord[];
  integrations: IntegrationConfigRecord[];
  settings: OrganizationSettings;
}
