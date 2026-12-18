import { jsPDF } from 'jspdf';
import { getCategoryConfig } from '../config/categories';
import {
  BadgePaperSize,
  BadgePrintLog,
  BadgePrintStatus,
  BadgeTemplateRecord,
  EventRecord,
  RegistrationCategory,
  RegistrationRecord,
  TicketRecord,
} from '../types/crm';
import { logActivity } from './activityService';
import {
  BadgeLogo,
  BadgeLogos,
  drawCropMarks,
  drawLanyardBadge,
  formatBadgeDates,
  formatBadgeEdition,
  getBadgeTheme,
} from './badgeDesign';
import { authService } from './authService';
import { createId, crmStore, nowIso } from './persistenceAdapter';
import { ticketService } from './ticketService';

/** Physical badge sizes in millimetres (portrait). */
export const BADGE_DIMENSIONS_MM: Record<Exclude<BadgePaperSize, 'A4_4UP'>, [number, number]> = {
  A6: [105, 148],
  '4x6': [101.6, 152.4],
  CR80: [89, 127],
};

export const BADGE_SIZE_LABELS: Record<BadgePaperSize, string> = {
  A6: 'A6 (105 × 148 mm)',
  '4x6': '4 × 6 in label',
  CR80: 'Lanyard card (89 × 127 mm)',
  A4_4UP: 'A4 sheet, 4 badges',
};

/**
 * Brand logos for the badge, served from public/brand/ (PNG or JPEG; jsPDF cannot embed SVG).
 * When a file is missing the badge falls back to typeset wordmarks.
 */
const BADGE_LOGO_FILES = { shepower: 'brand/shepower-logo-white.png', channeliam: 'brand/channeliam-logo.png' } as const;
let logosPromise: Promise<BadgeLogos> | null = null;

async function loadLogo(path: string): Promise<BadgeLogo | undefined> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}${path}`);
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !/image\/(png|jpe?g)/i.test(type)) return undefined;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    return { dataUrl, format: /png/i.test(type) ? 'PNG' : 'JPEG', width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return undefined;
  }
}

function loadBadgeLogos(): Promise<BadgeLogos> {
  // Only a complete set is cached, so a logo added later (or a failed fetch) is picked up on the next badge.
  const pending =
    logosPromise ||
    Promise.all([loadLogo(BADGE_LOGO_FILES.shepower), loadLogo(BADGE_LOGO_FILES.channeliam)]).then(
      ([shepower, channeliam]) => ({ shepower, channeliam })
    );
  logosPromise = pending;
  void pending.then((l) => {
    if (!l.shepower || !l.channeliam) logosPromise = null;
  });
  return pending;
}

export const badgeService = {
  listTemplates(): BadgeTemplateRecord[] {
    return crmStore.getState().badgeTemplates;
  },

  /** Category → template lookup. This is what makes badge selection automatic. */
  getTemplateForCategory(category: RegistrationCategory): BadgeTemplateRecord {
    const found = crmStore.getState().badgeTemplates.find((t) => t.category === category);
    const cfg = getCategoryConfig(category);
    return (
      found || {
        id: `bt_${category.toLowerCase()}`,
        category,
        headerBg: cfg.primary,
        accentColor: cfg.accent,
        textColor: cfg.onColor,
        labelText: cfg.label,
        showCompany: true,
        showDesignation: true,
        showEventLogo: true,
        showLanyardHole: true,
        paperSize: 'A6',
        updatedAt: nowIso(),
      }
    );
  },

  updateTemplate(id: string, patch: Partial<BadgeTemplateRecord>): BadgeTemplateRecord {
    const actor = authService.assertPermission('manage_badges');
    let updated: BadgeTemplateRecord | undefined;
    const exists = crmStore.getState().badgeTemplates.some((bt) => bt.id === id);
    crmStore.setState((prev) => {
      if (!exists && patch.category) {
        updated = { ...this.getTemplateForCategory(patch.category), ...patch, id, updatedAt: nowIso() };
        return { ...prev, badgeTemplates: [...prev.badgeTemplates, updated] };
      }
      return {
        ...prev,
        badgeTemplates: prev.badgeTemplates.map((bt) => {
          if (bt.id !== id) return bt;
          updated = { ...bt, ...patch, updatedAt: nowIso() };
          return updated;
        }),
      };
    });
    if (!updated) throw new Error('Badge template not found.');
    logActivity({
      entityType: 'event',
      entityId: id,
      actorId: actor.id,
      actorName: actor.fullName,
      action: 'Badge Template Updated',
      details: `Updated ${updated.category} badge template`,
    });
    return updated;
  },

  listPrintLogs(eventId?: string): BadgePrintLog[] {
    const logs = crmStore.getState().badgeLogs;
    if (!eventId || eventId === 'ALL') return logs;
    return logs.filter((l) => l.eventId === eventId);
  },

  /** True when a non-failed print already exists for this registration. */
  hasBeenPrinted(registrationId: string): boolean {
    return crmStore
      .getState()
      .badgeLogs.some((b) => b.registrationId === registrationId && b.printStatus !== 'Failed');
  },

  /**
   * Records a badge print attempt (LOCAL PREVIEW; Supabase mode uses the
   * recordBadgePrint Cloud Function with the same rules).
   *  - First print: any user who can scan or manage badges.
   *  - Further prints: only with a reason, by a user holding 'reprint_badges'.
   */
  recordBadgePrint(params: {
    registrationId: string;
    status: BadgePrintStatus;
    method: NonNullable<BadgePrintLog['printMethod']>;
    stationId: string;
    reprintReason?: string;
    failureReason?: string;
  }): BadgePrintLog {
    const actor = authService.getCurrentUser();
    if (!actor) throw new Error('Authentication required.');
    if (!authService.hasPermission('use_scanner', actor) && !authService.hasPermission('manage_badges', actor)) {
      throw new Error('Access denied: your role cannot print badges.');
    }
    const reg = crmStore.getState().registrations.find((r) => r.id === params.registrationId);
    if (!reg) throw new Error('Registration not found.');

    const prior = this.hasBeenPrinted(reg.id);
    const isReprint = prior && params.status !== 'Failed';
    if (isReprint) {
      if (!authService.hasPermission('reprint_badges', actor)) {
        throw new Error('Badge already printed. A Registration Team member or Admin must authorise a reprint.');
      }
      if (!params.reprintReason?.trim()) {
        throw new Error('Badge already printed. Enter a reason to reprint.');
      }
    }

    const entry: BadgePrintLog = {
      id: createId('bl'),
      registrationId: reg.id,
      registrationNumber: reg.registrationNumber,
      attendeeName: reg.fullName,
      eventId: reg.eventId,
      category: reg.category,
      printedBy: actor.fullName,
      printedAt: nowIso(),
      isReprint,
      printStatus: params.status,
      printMethod: params.method,
      reprintReason: params.reprintReason?.trim() || undefined,
      stationId: params.stationId,
      failureReason: params.failureReason,
    };

    crmStore.setState((prev) => ({
      ...prev,
      badgeLogs: [entry, ...prev.badgeLogs],
      attendance: prev.attendance.map((a) =>
        a.registrationId === reg.id ? { ...a, badgePrintStatus: params.status } : a
      ),
    }));

    logActivity({
      entityType: 'registration',
      entityId: reg.id,
      eventId: reg.eventId,
      actorId: actor.id,
      actorName: actor.fullName,
      action: isReprint ? 'Badge Reprinted' : 'Badge Printed',
      details: `${reg.registrationNumber} · ${params.status} via ${params.method}${
        isReprint ? ` · reason: ${params.reprintReason}` : ''
      }`,
    });

    return entry;
  },

  /**
   * Builds a print-ready badge PDF. The category template (colours, label) is
   * chosen automatically from each registration's category.
   * `ticketsByRegistration` lets callers pass server-issued tickets; otherwise
   * the local store is used.
   */
  async buildBadgesPdf(
    registrations: RegistrationRecord[],
    paperSize: BadgePaperSize,
    opts?: { tickets?: TicketRecord[]; events?: EventRecord[]; bleedMm?: number }
  ): Promise<jsPDF> {
    if (registrations.length === 0) throw new Error('Select at least one confirmed attendee.');
    const state = crmStore.getState();
    const events = opts?.events || state.events;
    const tickets = opts?.tickets || state.tickets;
    const brand = state.settings.brandName || 'ShePower';

    const logos = await loadBadgeLogos();

    const drawSingleBadge = async (doc: jsPDF, reg: RegistrationRecord, x: number, y: number, w: number, h: number) => {
      const tpl = this.getTemplateForCategory(reg.category);
      const event = events.find((e) => e.id === reg.eventId);
      const ticket = tickets.find((t) => t.registrationId === reg.id && t.status !== 'Revoked');
      const isShePower = /shepower/i.test(`${event?.name || ''} ${brand}`);
      const location = [event?.venue, event?.city].filter(Boolean).join(', ');
      drawLanyardBadge(
        doc,
        {
          fullName: reg.fullName,
          registrationNumber: reg.registrationNumber,
          categoryLabel: tpl.labelText || reg.category,
          title: event?.name || (isShePower ? 'ShePower Summit 2027' : brand),
          edition: formatBadgeEdition(event?.edition, isShePower ? '5th Edition' : ''),
          dateText: event ? formatBadgeDates(event.startDate, event.endDate) : '',
          locationText: location,
          // Same opaque signed token as the ticket/WhatsApp QR; only the pixel size is higher for print.
          qrDataUrl: ticket ? await ticketService.renderQrDataUrl(ticket.qrToken, 1024) : undefined,
        },
        getBadgeTheme(reg.category, tpl),
        logos,
        x,
        y,
        w,
        h,
        { bleedMm: opts?.bleedMm }
      );
    };

    if (paperSize === 'A4_4UP') {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const coords = [
        [8, 10],
        [107, 10],
        [8, 150],
        [107, 150],
      ];
      for (let i = 0; i < registrations.length; i++) {
        if (i > 0 && i % 4 === 0) doc.addPage();
        const [cx, cy] = coords[i % 4];
        await drawSingleBadge(doc, registrations[i], cx, cy, 95, 134);
      }
      return doc;
    }

    const [tw, th] = BADGE_DIMENSIONS_MM[paperSize];
    // Print-shop output: 3 mm bleed plus room for crop marks around the trim box.
    const bleed = opts?.bleedMm || 0;
    const margin = bleed > 0 ? bleed + 5 : 0;
    const pw = tw + 2 * margin;
    const ph = th + 2 * margin;
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [pw, ph] });
    for (let i = 0; i < registrations.length; i++) {
      if (i > 0) doc.addPage([pw, ph], 'portrait');
      await drawSingleBadge(doc, registrations[i], margin, margin, tw, th);
      if (bleed > 0) drawCropMarks(doc, margin, margin, tw, th, bleed);
    }
    return doc;
  },

  /** Download badges as a PDF (no print accounting — callers record prints explicitly). */
  async generateBadgesPdf(
    registrations: RegistrationRecord[],
    paperSize: BadgePaperSize,
    opts?: { bleedMm?: number }
  ): Promise<void> {
    authService.assertPermission('manage_badges');
    const bleed = paperSize === 'A4_4UP' ? 0 : opts?.bleedMm || 0;
    const doc = await this.buildBadgesPdf(registrations, paperSize, { bleedMm: bleed });
    doc.save(`badges_${paperSize}${bleed ? '_bleed' : ''}_${registrations.length}.pdf`);
  },
};
