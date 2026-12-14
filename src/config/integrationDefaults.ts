import { IntegrationConfigRecord, OrganizationSettings } from '../types/crm';

/**
 * Integration cards: configuration metadata (names, descriptions, field labels), all "not_connected".
 * Real status comes only from the database (written by the staff-api backend check).
 */
export function buildDefaultIntegrations(now: string): IntegrationConfigRecord[] {
  return [
    {
      id: 'wordpress',
      name: 'WordPress Website Connector',
      subtitle: 'Ingest website registrations & lead forms via REST webhook with duplicate detection.',
      status: 'not_connected',
      verificationMessage: 'Enter webhook secret & site URL, then verify endpoint.',
      fields: {
        siteUrl: '',
        webhookSecret: '',
        defaultEventId: 'evt_summit_2027',
        autoConfirmFreePasses: 'false',
      },
      updatedAt: now,
    },
    {
      id: 'supabase',
      name: 'Supabase (Auth, Postgres & Edge Functions)',
      subtitle: 'Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to replace local preview persistence.',
      status: 'not_connected',
      verificationMessage: 'Not connected. Local preview mode.',
      fields: {
        projectUrl: '',
      },
      updatedAt: now,
    },
    {
      id: 'google_sheets',
      name: 'Google Sheets Sync',
      subtitle: 'Optional live spreadsheet export for leads and confirmed event registrations.',
      status: 'not_connected',
      verificationMessage: 'Provide Spreadsheet ID and Service Account email to enable sync.',
      fields: {
        spreadsheetId: '',
        worksheetName: 'ShePower_Registrations',
        syncInterval: 'Hourly',
      },
      updatedAt: now,
    },
    {
      id: 'email',
      name: 'Transactional & Campaign Email',
      subtitle: 'SMTP / Resend / SendGrid adapter for confirmations, QR tickets, and newsletters.',
      status: 'not_connected',
      verificationMessage: 'Provider credentials not configured. Outbound emails remain queued.',
      fields: {
        provider: 'Resend',
        fromName: 'ShePower 360 by Channeliam',
        fromEmail: '',
        apiKeyRef: '',
      },
      updatedAt: now,
    },
    {
      id: 'whatsapp',
      name: 'WhatsApp Cloud API',
      subtitle: 'Meta Business messaging for QR ticket delivery, reminders, and campaigns.',
      status: 'not_connected',
      verificationMessage: 'Meta Cloud API token & Phone Number ID required.',
      fields: {
        phoneNumberId: '',
        businessAccountId: '',
        webhookVerifyToken: '',
        accessTokenRef: '',
      },
      updatedAt: now,
    },
    {
      id: 'razorpay',
      name: 'Razorpay Payment Gateway',
      subtitle: 'Checkout processing with server-side HMAC signature verification and webhooks.',
      status: 'not_connected',
      verificationMessage: 'Add Razorpay Key ID & configure server-side secret in environment.',
      fields: {
        keyId: '',
        mode: 'Test',
        webhookEndpoint: '/api/webhooks/razorpay',
        serverSecretConfigured: 'false',
      },
      updatedAt: now,
    },
  ];
}

/**
 * Neutral settings shown until public.org_settings loads. No invented organisation contact details.
 */
export function buildNeutralSettings(now: string): OrganizationSettings {
  return {
    organizationName: '',
    brandName: 'ShePower 360',
    supportEmail: '',
    supportPhone: '',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    registrationIdPrefix: '',
    allowDuplicateEmailsAcrossEvents: true,
    requirePaymentForCheckIn: true,
    updatedAt: now,
  };
}
