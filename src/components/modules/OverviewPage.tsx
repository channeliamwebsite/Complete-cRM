import { useState } from 'react';
import { getCategoryConfig } from '../../config/categories';
import type { RegistrationCategory } from '../../types/crm';
import {
  CalendarPlus,
  CheckCircle2,
  Clock,
  IndianRupee,
  QrCode,
  ScanLine,
  Target,
  UserPlus,
  Users,
} from 'lucide-react';
import { analyticsService } from '../../services/analyticsService';
import { authService } from '../../services/authService';
import { formatDateTime, formatINR, formatShortDate } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { NavModuleId } from '../../types/crm';
import { HorizontalDistributionList, LineTrendChart, VerticalBarChart } from '../charts/CrmCharts';
import { DigitalTicketModal } from '../tickets/DigitalTicketModal';
import { StatusLabel } from '../ui/CrmUi';

export function OverviewPage({
  selectedEventId,
  onNavigate,
  onOpenQuickAction,
}: {
  selectedEventId: string;
  onNavigate: (module: NavModuleId) => void;
  onOpenQuickAction: (action: 'add_lead' | 'add_contact' | 'create_event' | 'add_registration') => void;
}) {
  const { events, registrations, leads, activities } = useCrmStore();
  const [ticketModalRegId, setTicketModalRegId] = useState<string | null>(null);

  const summary = analyticsService.getOverviewMetrics(selectedEventId);
  const report = analyticsService.getFilteredReportData({ eventId: selectedEventId });

  const scopedRegs =
    selectedEventId === 'ALL'
      ? registrations
      : registrations.filter((r) => r.eventId === selectedEventId);
  const scopedLeads =
    selectedEventId === 'ALL'
      ? leads
      : leads.filter((l) => l.interestedEventId === selectedEventId);
  const upcomingEvents = events.filter((e) => e.status === 'Published' || e.status === 'Ongoing');

  const kpis = [
    {
      label: 'Total Registrations',
      value: summary.totalRegistrations.toLocaleString('en-IN'),
      meta: `${summary.pendingRegistrations} pending approval`,
      icon: Users,
    },
    {
      label: 'Confirmed Attendees',
      value: summary.confirmedAttendees.toLocaleString('en-IN'),
      meta: `${summary.noShowCount} awaiting check-in`,
      icon: CheckCircle2,
    },
    {
      label: 'Pending Registrations',
      value: summary.pendingRegistrations.toLocaleString('en-IN'),
      meta: 'Awaiting payment or review',
      icon: Clock,
    },
    {
      label: 'Total Leads',
      value: summary.totalLeads.toLocaleString('en-IN'),
      meta: `${summary.conversionRate}% lead conversion`,
      icon: Target,
    },
    {
      label: 'Total Revenue',
      value: formatINR(summary.totalRevenue),
      meta: 'Verified paid transactions',
      icon: IndianRupee,
    },
    {
      label: 'Checked-in Attendees',
      value: summary.checkedInAttendees.toLocaleString('en-IN'),
      meta: `${summary.checkInRate}% arrival rate`,
      icon: QrCode,
    },
  ];

  const attendanceChartData = [
    { label: 'Confirmed', count: summary.confirmedAttendees },
    { label: 'Checked In', count: summary.checkedInAttendees },
    { label: 'No-Show / Pending', count: summary.noShowCount },
  ];

  const funnelStages = [
    { label: 'Leads Captured', count: scopedLeads.length },
    {
      label: 'Interested / Follow-up',
      count: scopedLeads.filter((l) => ['Interested', 'Follow-up', 'Converted'].includes(l.status)).length,
    },
    { label: 'Registrations Created', count: summary.totalRegistrations },
    { label: 'Confirmed Passes', count: summary.confirmedAttendees },
    { label: 'Checked-In On Site', count: summary.checkedInAttendees },
  ];

  const firstConfirmedReg = scopedRegs.find((r) => r.registrationStatus === 'Confirmed');

  return (
    <div className="space-y-6">
      {/* Quick Actions Bar */}
      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 font-display">Quick Actions</h2>
            <p className="text-xs text-slate-500">
              {selectedEventId === 'ALL'
                ? 'Showing live aggregated metrics across all ShePower & Channeliam events'
                : `Filtered to ${events.find((e) => e.id === selectedEventId)?.name || 'selected event'}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {authService.hasPermission('manage_leads') && (
              <button
                type="button"
                onClick={() => onOpenQuickAction('add_lead')}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Target className="h-3.5 w-3.5 text-[#0F2544]" />
                Add Lead
              </button>
            )}
            {authService.hasPermission('manage_contacts') && (
              <button
                type="button"
                onClick={() => onOpenQuickAction('add_contact')}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5 text-[#0F2544]" />
                Add Contact
              </button>
            )}
            {authService.hasPermission('manage_events') && (
              <button
                type="button"
                onClick={() => onOpenQuickAction('create_event')}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <CalendarPlus className="h-3.5 w-3.5 text-[#0F2544]" />
                Create Event
              </button>
            )}
            {authService.hasPermission('manage_registrations') && (
              <button
                type="button"
                onClick={() => onOpenQuickAction('add_registration')}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#16325B] whitespace-nowrap"
              >
                <Users className="h-3.5 w-3.5" />
                Add Registration
              </button>
            )}
            {firstConfirmedReg && authService.hasPermission('manage_registrations') && (
              <button
                type="button"
                onClick={() => setTicketModalRegId(firstConfirmedReg.id)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <QrCode className="h-3.5 w-3.5 text-[#B4235A]" />
                Generate QR Code
              </button>
            )}
            {authService.hasPermission('use_scanner') && (
              <button
                type="button"
                onClick={() => onNavigate('scanner')}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#B4235A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#9B1C4C] whitespace-nowrap"
              >
                <ScanLine className="h-3.5 w-3.5" />
                Open Scanner
              </button>
            )}
          </div>
        </div>
      </section>

      {/* 6 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between text-slate-500">
                <span className="text-xs font-medium truncate">{kpi.label}</span>
                <Icon className="h-4 w-4 text-[#0F2544] shrink-0" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold text-slate-900 tabular-nums">
                {kpi.value}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 truncate">{kpi.meta}</div>
            </div>
          );
        })}
      </section>

      {/* Primary Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 font-display">
              Registration Growth Over Time
            </h3>
            <span className="text-xs text-slate-500 tabular-nums">
              {report.growthSeries.length} active days
            </span>
          </div>
          <LineTrendChart data={report.growthSeries} />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-900 font-display">Daily Registrations</h3>
            <span className="text-xs text-slate-500 tabular-nums">
              {summary.totalRegistrations} total entries
            </span>
          </div>
          <VerticalBarChart data={report.dailySeries} />
        </div>
      </section>

      {/* Distribution & Conversion Row */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 font-display">Category-wise Attendance</h3>
          <span className="text-[11px] text-slate-500">Confirmed registrations only</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-2 font-medium">Category</th>
                <th className="px-5 py-2 font-medium text-right">Registered</th>
                <th className="px-5 py-2 font-medium text-right">Checked In</th>
                <th className="px-5 py-2 font-medium text-right">Pending Arrival</th>
                <th className="px-5 py-2 font-medium">Attendance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {report.attendanceByCategory.map((row) => {
                const cfg = getCategoryConfig(row.label as RegistrationCategory);
                return (
                  <tr key={row.label}>
                    <td className="px-5 py-2">
                      <span className="inline-flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: cfg.primary }} />
                        {row.label}
                      </span>
                    </td>
                    <td className="px-5 py-2 text-right">{row.registered}</td>
                    <td className="px-5 py-2 text-right">{row.checkedIn}</td>
                    <td className="px-5 py-2 text-right">{row.pending}</td>
                    <td className="px-5 py-2">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-28 rounded bg-slate-100">
                          <div className="h-1.5 rounded" style={{ width: `${row.percent}%`, backgroundColor: cfg.primary }} />
                        </div>
                        <span>{row.percent}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {report.attendanceByCategory.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center text-slate-400">
                    No confirmed registrations yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">
            Registration Sources
          </h3>
          <HorizontalDistributionList data={report.bySource} accentColor="#0F2544" />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">
            Attendee Categories
          </h3>
          <HorizontalDistributionList data={report.byCategory} accentColor="#B4235A" />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">Payment Status</h3>
          <HorizontalDistributionList data={report.byPaymentStatus} accentColor="#0F766E" />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">
            Attendance &amp; Funnel
          </h3>
          <HorizontalDistributionList data={attendanceChartData} accentColor="#1E40AF" />
          <div className="mt-5 pt-4 border-t border-slate-100 space-y-2">
            <div className="text-xs font-semibold text-slate-700">Conversion Funnel</div>
            {funnelStages.map((st) => (
              <div key={st.label} className="flex items-center justify-between text-xs text-slate-600">
                <span>{st.label}</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">{st.count}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Operational Lists Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Recent Registrations */}
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <h3 className="text-sm font-semibold text-slate-900 font-display">Recent Registrations</h3>
            <button
              type="button"
              onClick={() => onNavigate('registrations')}
              className="text-xs font-medium text-[#0F2544] hover:underline"
            >
              View all
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-2.5 font-medium">ID</th>
                  <th className="px-4 py-2.5 font-medium">Attendee</th>
                  <th className="px-4 py-2.5 font-medium">Category</th>
                  <th className="px-4 py-2.5 font-medium">Payment</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {scopedRegs.slice(0, 6).map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {r.registrationNumber}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">{r.fullName}</div>
                      <div className="text-[11px] text-slate-500">{r.company || r.city}</div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{r.category}</td>
                    <td className="px-4 py-2.5">
                      <StatusLabel
                        tone={
                          r.paymentStatus === 'Paid' || r.paymentStatus === 'Complimentary'
                            ? 'success'
                            : r.paymentStatus === 'Failed'
                              ? 'danger'
                              : 'warning'
                        }
                        label={r.paymentStatus}
                      />
                    </td>
                    <td className="px-4 py-2.5">
                      <StatusLabel
                        tone={
                          r.registrationStatus === 'Confirmed'
                            ? 'brand'
                            : r.registrationStatus === 'Pending'
                              ? 'warning'
                              : 'danger'
                        }
                        label={r.registrationStatus}
                      />
                    </td>
                  </tr>
                ))}
                {scopedRegs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                      No registrations recorded in this scope yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Upcoming Events + Recent Leads */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900 font-display">Upcoming Events</h3>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-medium text-[#0F2544] hover:underline"
              >
                Manage events
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {upcomingEvents.slice(0, 3).map((ev) => {
                const count = registrations.filter((r) => r.eventId === ev.id).length;
                return (
                  <div key={ev.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">{ev.name}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {formatShortDate(ev.startDate)} · {ev.city}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-xs font-semibold text-[#0F2544]">
                        {count} / {ev.capacity}
                      </div>
                      <div className="text-[11px] text-slate-400">registered</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h3 className="text-sm font-semibold text-slate-900 font-display">Recent Leads</h3>
              <button
                type="button"
                onClick={() => onNavigate('leads')}
                className="text-xs font-medium text-[#0F2544] hover:underline"
              >
                Open pipeline
              </button>
            </div>
            <div className="divide-y divide-slate-100">
              {scopedLeads.slice(0, 4).map((lead) => (
                <div key={lead.id} className="px-5 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">{lead.fullName}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {lead.source} · {lead.company || lead.location}
                    </div>
                  </div>
                  <StatusLabel
                    tone={
                      lead.status === 'Converted'
                        ? 'success'
                        : lead.status === 'New'
                          ? 'brand'
                          : 'neutral'
                    }
                    label={lead.status}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Recent Activity Log */}
      <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900 font-display">Recent CRM Activity</h3>
        </div>
        <div className="divide-y divide-slate-100">
          {activities.slice(0, 6).map((act) => (
            <div key={act.id} className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <span className="font-semibold text-slate-900">{act.action}</span>
                <span className="text-slate-400 mx-1.5">·</span>
                <span className="text-slate-600">{act.details}</span>
              </div>
              <div className="text-[11px] text-slate-400 tabular-nums shrink-0">
                {act.actorName} · {formatDateTime(act.createdAt)}
              </div>
            </div>
          ))}
        </div>
      </section>

      <DigitalTicketModal registrationId={ticketModalRegId} onClose={() => setTicketModalRegId(null)} />
    </div>
  );
}
