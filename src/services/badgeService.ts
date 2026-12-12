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
import { authService } from './authService';
import { createId, crmStore, nowIso } from './persistenceAdapter';
import { ticketService } from './ticketService';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [15, 37, 68];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r || 0, g || 0, b || 0];
}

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
    opts?: { tickets?: TicketRecord[]; events?: EventRecord[] }
  ): Promise<jsPDF> {
    if (registrations.length === 0) throw new Error('Select at least one confirmed attendee.');
    const state = crmStore.getState();
    const events = opts?.events || state.events;
    const tickets = opts?.tickets || state.tickets;
    const brand = state.settings.brandName || 'ShePower';

    const drawSingleBadge = async (doc: jsPDF, reg: RegistrationRecord, x: number, y: number, w: number, h: number) => {
      const tpl = this.getTemplateForCategory(reg.category);
      const event = events.find((e) => e.id === reg.eventId);
      const ticket = tickets.find((t) => t.registrationId === reg.id && t.status !== 'Revoked');
      const small = w < 70;

      const [hr, hg, hb] = hexToRgb(tpl.headerBg);
      const [ar, ag, ab] = hexToRgb(tpl.accentColor);
      const [tr, tg, tb] = hexToRgb(tpl.textColor || '#FFFFFF');

      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(255, 255, 255);
      doc.rect(x, y, w, h, 'FD');

      if (tpl.showLanyardHole) {
        doc.setDrawColor(148, 163, 184);
        doc.roundedRect(x + w / 2 - 7, y + 3, 14, 3, 1.5, 1.5, 'S');
      }

      // Header band: brand + event
      const headerTop = y + 8;
      const headerH = h * (small ? 0.18 : 0.2);
      doc.setFillColor(hr, hg, hb);
      doc.rect(x, headerTop, w, headerH, 'F');
      doc.setTextColor(tr, tg, tb);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(small ? 8 : w > 95 ? 12 : 10);
      doc.text(brand.toUpperCase(), x + 5, headerTop + headerH * 0.42);
      if (tpl.showEventLogo) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(small ? 6 : w > 95 ? 8.5 : 7.5);
        doc.text((event?.name || 'Event').slice(0, small ? 30 : 40), x + 5, headerTop + headerH * 0.78);
      }

      // Attendee
      const bodyTop = headerTop + headerH + (small ? 6 : 10);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(small ? 11 : w > 95 ? 17 : 14);
      const nameLines = doc.splitTextToSize(reg.fullName, w - 10).slice(0, 2);
      doc.text(nameLines, x + 5, bodyTop);
      let cursorY = bodyTop + nameLines.length * (small ? 4.5 : 6.5);
      if (tpl.showDesignation && reg.designation) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(small ? 7 : 9.5);
        doc.setTextColor(71, 85, 105);
        doc.text(reg.designation.slice(0, 40), x + 5, cursorY);
        cursorY += small ? 3.5 : 5;
      }
      if (tpl.showCompany && reg.company) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(small ? 7.5 : 10);
        doc.setTextColor(30, 41, 59);
        doc.text(reg.company.slice(0, 40), x + 5, cursorY);
      }

      // QR (opaque token only) + registration id
      const footerH = small ? 9 : 13;
      const qrSize = Math.min(w * 0.42, h * 0.3);
      const qrX = x + (w - qrSize) / 2;
      const qrY = y + h - footerH - qrSize - (small ? 5 : 7);
      if (ticket) {
        const qrDataUrl = await ticketService.renderQrDataUrl(ticket.qrToken, 360);
        doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
      }
      doc.setFont('courier', 'bold');
      doc.setFontSize(small ? 6.5 : 8);
      doc.setTextColor(71, 85, 105);
      doc.text(reg.registrationNumber, x + w / 2, qrY + qrSize + (small ? 3 : 4.5), { align: 'center' });

      // Category footer bar (colour = category)
      doc.setFillColor(ar, ag, ab);
      doc.rect(x, y + h - footerH, w, footerH, 'F');
      doc.setTextColor(tr, tg, tb);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(small ? 9 : w > 95 ? 13 : 11);
      doc.text(tpl.labelText, x + w / 2, y + h - footerH / 2 + (small ? 1.2 : 1.8), { align: 'center' });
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

    const [pw, ph] = BADGE_DIMENSIONS_MM[paperSize];
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [pw, ph] });
    for (let i = 0; i < registrations.length; i++) {
      if (i > 0) doc.addPage([pw, ph], 'portrait');
      await drawSingleBadge(doc, registrations[i], 0, 0, pw, ph);
    }
    return doc;
  },

  /** Download badges as a PDF (no print accounting — callers record prints explicitly). */
  async generateBadgesPdf(registrations: RegistrationRecord[], paperSize: BadgePaperSize): Promise<void> {
    authService.assertPermission('manage_badges');
    const doc = await this.buildBadgesPdf(registrations, paperSize);
    doc.save(`badges_${paperSize}_${registrations.length}.pdf`);
  },
};
