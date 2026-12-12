import { useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { analyticsService } from '../../services/analyticsService';
import { formatINR } from '../../services/csvUtils';
import { REGISTRATION_CATEGORIES } from '../../services/registrationService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { PaymentStatus, RegistrationCategory, RegistrationStatus } from '../../types/crm';
import { HorizontalDistributionList, LineTrendChart, VerticalBarChart } from '../charts/CrmCharts';
import { useToast } from '../ui/CrmUi';

export function AnalyticsPage({ selectedEventId }: { selectedEventId: string }) {
  const { events, campaigns } = useCrmStore();
  const { notify } = useToast();

  const [eventFilter, setEventFilter] = useState(selectedEventId);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [category, setCategory] = useState<RegistrationCategory | 'ALL'>('ALL');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus | 'ALL'>('ALL');
  const [registrationStatus, setRegistrationStatus] = useState<RegistrationStatus | 'ALL'>('ALL');

  const effectiveEvent = selectedEventId !== 'ALL' ? selectedEventId : eventFilter;
  const summary = analyticsService.getOverviewMetrics(effectiveEvent);
  const report = analyticsService.getFilteredReportData({
    eventId: effectiveEvent,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    category,
    paymentStatus,
    registrationStatus,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Analytics &amp; Executive Reports
          </h2>
          <p className="text-xs text-slate-500">
            Real-time event breakdowns, city &amp; source attribution, attendance, no-shows, and lead
            conversion.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              analyticsService.exportReportCsv(effectiveEvent);
              notify('success', 'CSV Exported', 'Analytics registration report downloaded.');
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => {
              analyticsService.exportReportPdf(effectiveEvent);
              notify('success', 'PDF Exported', 'Executive summary PDF downloaded.');
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
          >
            <FileText className="h-3.5 w-3.5" />
            Export PDF Report
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Event</label>
          <select
            value={effectiveEvent}
            onChange={(e) => setEventFilter(e.target.value)}
            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Events</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">From Date</label>
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">To Date</label>
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Category</label>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as RegistrationCategory | 'ALL')}
            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Categories</option>
            {REGISTRATION_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Payment</label>
          <select
            value={paymentStatus}
            onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus | 'ALL')}
            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Payments</option>
            {(['Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded'] as PaymentStatus[]).map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Reg Status</label>
          <select
            value={registrationStatus}
            onChange={(e) => setRegistrationStatus(e.target.value as RegistrationStatus | 'ALL')}
            className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs"
          >
            <option value="ALL">All Statuses</option>
            {(['Confirmed', 'Pending', 'Cancelled', 'Rejected'] as RegistrationStatus[]).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Report 1 & 2: Trends */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-3">
            Registration Growth Curve
          </h3>
          <LineTrendChart data={report.growthSeries} />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-3">
            Daily Registration Volume
          </h3>
          <VerticalBarChart data={report.dailySeries} />
        </div>
      </div>

      {/* Report 3, 4, 5, 10 */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-5">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">
            Registration by Category
          </h3>
          <HorizontalDistributionList data={report.byCategory} accentColor="#B4235A" />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">
            Registration by City
          </h3>
          <HorizontalDistributionList data={report.byCity} accentColor="#0F2544" />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">
            Registration by Source
          </h3>
          <HorizontalDistributionList data={report.bySource} accentColor="#0F766E" />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900 font-display mb-4">
            Lead Conversion Pipeline ({summary.conversionRate}%)
          </h3>
          <HorizontalDistributionList data={report.leadFunnel} accentColor="#1E40AF" />
        </div>
      </div>

      {/* Registration by Event & Payment Reports */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-slate-900 font-display">
            Event Performance, Attendance &amp; Revenue Report
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Event</th>
                <th className="px-4 py-3 font-medium text-right">Registrations</th>
                <th className="px-4 py-3 font-medium text-right">Confirmed</th>
                <th className="px-4 py-3 font-medium text-right">Checked-In</th>
                <th className="px-4 py-3 font-medium text-right">No-Shows</th>
                <th className="px-4 py-3 font-medium text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {report.byEvent.map((row) => (
                <tr key={row.eventId}>
                  <td className="px-4 py-3 font-medium text-slate-900">{row.eventName}</td>
                  <td className="px-4 py-3 text-right">{row.total}</td>
                  <td className="px-4 py-3 text-right">{row.confirmed}</td>
                  <td className="px-4 py-3 text-right text-emerald-700 font-medium">
                    {row.checkedIn}
                  </td>
                  <td className="px-4 py-3 text-right text-amber-700">
                    {Math.max(0, row.confirmed - row.checkedIn)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-[#0F2544]">
                    {formatINR(row.revenue)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* No-Show & Campaign Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 font-display">
              No-Show Attendees ({report.attendanceStats.noShowCount})
            </h3>
            <span className="text-xs text-slate-500">Confirmed but not checked in</span>
          </div>
          <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
            {report.attendanceStats.noShowAttendees.map((r) => (
              <div key={r.id} className="px-5 py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-medium text-slate-900">{r.fullName}</span>
                  <span className="text-slate-500 ml-2 font-mono">{r.registrationNumber}</span>
                </div>
                <span className="text-slate-500">{r.category} · {r.city}</span>
              </div>
            ))}
            {report.attendanceStats.noShowAttendees.length === 0 && (
              <p className="py-6 text-center text-xs text-slate-400">Zero no-shows in filtered set.</p>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 font-display">
              Campaign Performance Report
            </h3>
            <span className="text-xs text-slate-500">{campaigns.length} campaigns</span>
          </div>
          <div className="divide-y divide-slate-100">
            {campaigns.map((c) => (
              <div key={c.id} className="px-5 py-3 flex items-center justify-between text-xs">
                <div>
                  <div className="font-medium text-slate-900">{c.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {c.channel} · {c.segment}
                  </div>
                </div>
                <div className="text-right tabular-nums">
                  <div className="font-semibold text-slate-900">
                    {c.deliveredCount}/{c.totalRecipients} delivered
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {c.openedCount} opened · {c.clickedCount} clicked
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
