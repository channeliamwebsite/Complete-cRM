import { jsPDF } from 'jspdf';
import { PaymentStatus, RegistrationCategory, RegistrationStatus } from '../types/crm';
import { exportRowsToCsv, formatINR } from './csvUtils';
import { todayDateStr } from './persistenceAdapter';
import { getScopedState } from './workspaceScope';

export interface DashboardSummary {
  totalRegistrations: number;
  confirmedAttendees: number;
  pendingRegistrations: number;
  totalLeads: number;
  totalRevenue: number;
  checkedInAttendees: number;
  noShowCount: number;
  checkInRate: number;
  conversionRate: number;
}

export interface LabelCountItem {
  label: string;
  count: number;
  value?: number;
}

export const analyticsService = {
  getOverviewMetrics(eventId?: string): DashboardSummary {
    const state = getScopedState();
    const regs =
      eventId && eventId !== 'ALL'
        ? state.registrations.filter((r) => r.eventId === eventId)
        : state.registrations;
    const leads =
      eventId && eventId !== 'ALL'
        ? state.leads.filter((l) => l.interestedEventId === eventId)
        : state.leads;
    const payments =
      eventId && eventId !== 'ALL'
        ? state.payments.filter((p) => p.eventId === eventId)
        : state.payments;

    const totalRegistrations = regs.length;
    const confirmedAttendees = regs.filter((r) => r.registrationStatus === 'Confirmed').length;
    const pendingRegistrations = regs.filter((r) => r.registrationStatus === 'Pending').length;
    const checkedInAttendees = regs.filter((r) => r.checkedIn).length;
    const totalRevenue = payments
      .filter((p) => p.status === 'Paid')
      .reduce((sum, p) => sum + p.amount, 0);
    const noShowCount = Math.max(0, confirmedAttendees - checkedInAttendees);
    const checkInRate = confirmedAttendees > 0 ? Math.round((checkedInAttendees / confirmedAttendees) * 100) : 0;
    const convertedLeads = leads.filter((l) => l.status === 'Converted').length;
    const conversionRate = leads.length > 0 ? Math.round((convertedLeads / leads.length) * 100) : 0;

    return {
      totalRegistrations,
      confirmedAttendees,
      pendingRegistrations,
      totalLeads: leads.length,
      totalRevenue,
      checkedInAttendees,
      noShowCount,
      checkInRate,
      conversionRate,
    };
  },

  getFilteredReportData(filters: {
    eventId?: string;
    dateFrom?: string;
    dateTo?: string;
    category?: RegistrationCategory | 'ALL';
    paymentStatus?: PaymentStatus | 'ALL';
    registrationStatus?: RegistrationStatus | 'ALL';
  }) {
    const state = getScopedState();
    const regs = state.registrations.filter((r) => {
      if (filters.eventId && filters.eventId !== 'ALL' && r.eventId !== filters.eventId) return false;
      if (filters.dateFrom && r.registrationDate < filters.dateFrom) return false;
      if (filters.dateTo && r.registrationDate > filters.dateTo) return false;
      if (filters.category && filters.category !== 'ALL' && r.category !== filters.category) return false;
      if (filters.paymentStatus && filters.paymentStatus !== 'ALL' && r.paymentStatus !== filters.paymentStatus)
        return false;
      if (
        filters.registrationStatus &&
        filters.registrationStatus !== 'ALL' &&
        r.registrationStatus !== filters.registrationStatus
      )
        return false;
      return true;
    });

    const dailyMap = new Map<string, number>();
    const sourceMap = new Map<string, number>();
    const categoryMap = new Map<string, number>();
    const cityMap = new Map<string, number>();
    const payMap = new Map<string, { count: number; amount: number }>();

    for (const r of regs) {
      dailyMap.set(r.registrationDate, (dailyMap.get(r.registrationDate) || 0) + 1);
      sourceMap.set(r.source, (sourceMap.get(r.source) || 0) + 1);
      categoryMap.set(r.category, (categoryMap.get(r.category) || 0) + 1);
      const cityLabel = r.city || 'Unspecified';
      cityMap.set(cityLabel, (cityMap.get(cityLabel) || 0) + 1);
      const currPay = payMap.get(r.paymentStatus) || { count: 0, amount: 0 };
      payMap.set(r.paymentStatus, {
        count: currPay.count + 1,
        amount: currPay.amount + (r.paymentStatus === 'Paid' ? r.ticketPrice : 0),
      });
    }

    const dailySorted = Array.from(dailyMap.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([label, count]) => ({ label, count }));

    let running = 0;
    const growthSeries = dailySorted.map((d) => {
      running += d.count;
      return { label: d.label, count: running };
    });

    const byEvent = state.events.map((ev) => {
      const evRegs = regs.filter((r) => r.eventId === ev.id);
      const rev = evRegs
        .filter((r) => r.paymentStatus === 'Paid')
        .reduce((s, r) => s + r.ticketPrice, 0);
      return {
        eventId: ev.id,
        eventName: ev.name,
        total: evRegs.length,
        confirmed: evRegs.filter((r) => r.registrationStatus === 'Confirmed').length,
        checkedIn: evRegs.filter((r) => r.checkedIn).length,
        revenue: rev,
      };
    });

    const leads =
      filters.eventId && filters.eventId !== 'ALL'
        ? state.leads.filter((l) => l.interestedEventId === filters.eventId)
        : state.leads;
    const leadStatusMap = new Map<string, number>();
    for (const l of leads) {
      leadStatusMap.set(l.status, (leadStatusMap.get(l.status) || 0) + 1);
    }

    const confirmed = regs.filter((r) => r.registrationStatus === 'Confirmed');
    const checkedIn = confirmed.filter((r) => r.checkedIn);
    const noShows = confirmed.filter((r) => !r.checkedIn);
    const attendanceByCategory = Array.from(
      confirmed.reduce((m, r) => {
        const cur = m.get(r.category) || { registered: 0, checkedIn: 0 };
        cur.registered++;
        if (r.checkedIn) cur.checkedIn++;
        m.set(r.category, cur);
        return m;
      }, new Map<string, { registered: number; checkedIn: number }>())
    )
      .map(([label, v]) => ({
        label,
        registered: v.registered,
        checkedIn: v.checkedIn,
        pending: v.registered - v.checkedIn,
        percent: v.registered ? Math.round((v.checkedIn / v.registered) * 100) : 0,
      }))
      .sort((x, y) => y.registered - x.registered);

    return {
      registrations: regs,
      attendanceByCategory,
      dailySeries: dailySorted,
      growthSeries,
      bySource: Array.from(sourceMap.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count),
      byCategory: Array.from(categoryMap.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count),
      byCity: Array.from(cityMap.entries())
        .map(([label, count]) => ({ label, count }))
        .sort((a, b) => b.count - a.count),
      byPaymentStatus: Array.from(payMap.entries()).map(([label, obj]) => ({
        label,
        count: obj.count,
        value: obj.amount,
      })),
      byEvent,
      leadFunnel: Array.from(leadStatusMap.entries()).map(([label, count]) => ({ label, count })),
      attendanceStats: {
        confirmedCount: confirmed.length,
        checkedInCount: checkedIn.length,
        noShowCount: noShows.length,
        noShowAttendees: noShows,
      },
    };
  },

  exportReportCsv(eventId?: string): void {
    const data = this.getFilteredReportData({ eventId });
    const state = getScopedState();
    exportRowsToCsv(
      `shepower360_analytics_report_${todayDateStr()}.csv`,
      [
        'Registration ID',
        'Event',
        'Attendee',
        'Category',
        'City',
        'Source',
        'Payment Status',
        'Registration Status',
        'Amount (INR)',
        'Checked In',
      ],
      data.registrations.map((r) => [
        r.registrationNumber,
        state.events.find((e) => e.id === r.eventId)?.name || r.eventId,
        r.fullName,
        r.category,
        r.city,
        r.source,
        r.paymentStatus,
        r.registrationStatus,
        r.ticketPrice,
        r.checkedIn ? 'Checked In' : 'Not Checked In',
      ])
    );
  },

  exportReportPdf(eventId?: string): void {
    const summary = this.getOverviewMetrics(eventId);
    const report = this.getFilteredReportData({ eventId });
    const state = getScopedState();
    const eventTitle =
      eventId && eventId !== 'ALL'
        ? state.events.find((e) => e.id === eventId)?.name || 'Selected Event'
        : 'All ShePower & Channeliam Events';

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    doc.setFillColor(15, 37, 68);
    doc.rect(0, 0, 210, 28, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.text('SHEPOWER 360 — EXECUTIVE ANALYTICS REPORT', 14, 13);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(`Scope: ${eventTitle} · Generated ${todayDateStr()}`, 14, 21);

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Key Performance Summary', 14, 40);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    const kpiLines = [
      `Total Registrations: ${summary.totalRegistrations}   |   Confirmed Attendees: ${summary.confirmedAttendees}   |   Pending: ${summary.pendingRegistrations}`,
      `Checked-In Attendees: ${summary.checkedInAttendees} (${summary.checkInRate}%)   |   No-Shows: ${summary.noShowCount}`,
      `Total Leads: ${summary.totalLeads} (Conversion Rate: ${summary.conversionRate}%)   |   Collected Revenue: ${formatINR(summary.totalRevenue)}`,
    ];
    kpiLines.forEach((line, idx) => doc.text(line, 14, 48 + idx * 7));

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Registrations by Category', 14, 78);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    report.byCategory.forEach((c, idx) => {
      doc.text(`${c.label}: ${c.count}`, 14, 86 + idx * 6);
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Registrations by City', 110, 78);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    report.byCity.slice(0, 8).forEach((c, idx) => {
      doc.text(`${c.label}: ${c.count}`, 110, 86 + idx * 6);
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Event Performance Breakdown', 14, 142);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    report.byEvent.forEach((ev, idx) => {
      doc.text(
        `${ev.eventName}: ${ev.total} reg · ${ev.confirmed} confirmed · ${ev.checkedIn} checked-in · ${formatINR(ev.revenue)}`,
        14,
        150 + idx * 7
      );
    });

    doc.save(`shepower360_report_${todayDateStr()}.pdf`);
  },
};
