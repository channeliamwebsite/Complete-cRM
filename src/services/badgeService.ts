import { jsPDF } from 'jspdf';
import { BadgePaperSize, BadgePrintLog, BadgeTemplateRecord, RegistrationCategory, RegistrationRecord } from '../types/crm';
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
  return [r || 15, g || 37, b || 68];
}

export const badgeService = {
  listTemplates(): BadgeTemplateRecord[] {
    return crmStore.getState().badgeTemplates;
  },

  getTemplateForCategory(category: RegistrationCategory): BadgeTemplateRecord {
    const found = crmStore.getState().badgeTemplates.find((t) => t.category === category);
    return (
      found || {
        id: 'bt_default',
        category,
        headerBg: '#0F2544',
        accentColor: '#B4235A',
        labelText: category.toUpperCase(),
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
    crmStore.setState((prev) => ({
      ...prev,
      badgeTemplates: prev.badgeTemplates.map((bt) => {
        if (bt.id !== id) return bt;
        updated = { ...bt, ...patch, updatedAt: nowIso() };
        return updated;
      }),
    }));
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

  recordBadgePrint(reg: RegistrationRecord): BadgePrintLog {
    const actor = authService.assertPermission('manage_badges');
    const prior = crmStore.getState().badgeLogs.some((b) => b.registrationId === reg.id);
    const entry: BadgePrintLog = {
      id: createId('bl'),
      registrationId: reg.id,
      registrationNumber: reg.registrationNumber,
      attendeeName: reg.fullName,
      eventId: reg.eventId,
      category: reg.category,
      printedBy: actor.fullName,
      printedAt: nowIso(),
      isReprint: prior,
    };

    crmStore.setState((prev) => ({
      ...prev,
      badgeLogs: [entry, ...prev.badgeLogs],
    }));

    return entry;
  },

  async generateBadgesPdf(registrations: RegistrationRecord[], paperSize: BadgePaperSize): Promise<void> {
    if (registrations.length === 0) throw new Error('Select at least one confirmed attendee.');
    authService.assertPermission('manage_badges');

    const state = crmStore.getState();

    const drawSingleBadge = async (
      doc: jsPDF,
      reg: RegistrationRecord,
      x: number,
      y: number,
      w: number,
      h: number
    ) => {
      const tpl = this.getTemplateForCategory(reg.category);
      const event = state.events.find((e) => e.id === reg.eventId);
      const ticket = ticketService.ensureTicketForRegistration(reg.id, { skipAuthCheck: true });
      const qrDataUrl = await ticketService.renderQrDataUrl(ticket.qrToken, 360);

      const [hr, hg, hb] = hexToRgb(tpl.headerBg);
      const [ar, ag, ab] = hexToRgb(tpl.accentColor);

      // Outer card border
      doc.setDrawColor(203, 213, 225);
      doc.setFillColor(255, 255, 255);
      doc.rect(x, y, w, h, 'FD');

      // Lanyard slot indicator
      if (tpl.showLanyardHole) {
        doc.setDrawColor(148, 163, 184);
        doc.roundedRect(x + w / 2 - 7, y + 3.5, 14, 3, 1.5, 1.5, 'S');
      }

      // Header band
      const headerH = h * 0.22;
      doc.setFillColor(hr, hg, hb);
      doc.rect(x, y + 8, w, headerH, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(w > 95 ? 11 : 9.5);
      doc.text('SHEPOWER 360', x + 6, y + 8 + headerH * 0.44);

      if (tpl.showEventLogo) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(w > 95 ? 8 : 7);
        doc.text((event?.name || 'ShePower Summit').slice(0, 34), x + 6, y + 8 + headerH * 0.78);
      }

      // Attendee Name
      const bodyTop = y + 8 + headerH + 10;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(w > 95 ? 15 : 12.5);
      const nameLines = doc.splitTextToSize(reg.fullName, w - 12);
      doc.text(nameLines.slice(0, 2), x + 6, bodyTop);

      let cursorY = bodyTop + nameLines.slice(0, 2).length * 6;
      if (tpl.showDesignation && reg.designation) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(w > 95 ? 9.5 : 8);
        doc.setTextColor(71, 85, 105);
        doc.text(reg.designation.slice(0, 36), x + 6, cursorY);
        cursorY += 5;
      }
      if (tpl.showCompany && reg.company) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(w > 95 ? 9.5 : 8.5);
        doc.setTextColor(30, 41, 59);
        doc.text(reg.company.slice(0, 36), x + 6, cursorY);
      }

      // Large scannable QR code
      const qrSize = Math.min(w * 0.44, h * 0.34);
      const qrX = x + (w - qrSize) / 2;
      const qrY = y + h - 18 - qrSize - 5;
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

      doc.setFont('courier', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(reg.registrationNumber, x + w / 2, qrY + qrSize + 4.5, { align: 'center' });

      // Category footer bar
      doc.setFillColor(ar, ag, ab);
      doc.rect(x, y + h - 13, w, 13, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(w > 95 ? 11 : 9.5);
      doc.text(tpl.labelText, x + w / 2, y + h - 4.8, { align: 'center' });

      this.recordBadgePrint(reg);
    };

    if (paperSize === 'A4_4UP') {
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      // 2x2 grid of 95x134mm badges on A4 (210x297mm)
      const cellW = 95;
      const cellH = 134;
      const coords = [
        [8, 10],
        [107, 10],
        [8, 150],
        [107, 150],
      ];
      for (let i = 0; i < registrations.length; i++) {
        if (i > 0 && i % 4 === 0) doc.addPage();
        const [cx, cy] = coords[i % 4];
        await drawSingleBadge(doc, registrations[i], cx, cy, cellW, cellH);
      }
      doc.save(`shepower_badges_A4_4up_${registrations.length}.pdf`);
      return;
    }

    const dims: Record<Exclude<BadgePaperSize, 'A4_4UP'>, [number, number]> = {
      A6: [105, 148],
      '4x6': [101.6, 152.4],
      CR80: [89, 127],
    };
    const [pw, ph] = dims[paperSize];
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [pw, ph] });

    for (let i = 0; i < registrations.length; i++) {
      if (i > 0) doc.addPage([pw, ph], 'portrait');
      await drawSingleBadge(doc, registrations[i], 0, 0, pw, ph);
    }

    doc.save(`shepower_badges_${paperSize}_${registrations.length}.pdf`);
  },
};
