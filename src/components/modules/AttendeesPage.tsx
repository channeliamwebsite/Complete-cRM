import { useMemo, useState } from 'react';
import { CheckCircle2, Download, QrCode, Search } from 'lucide-react';
import { backendGateway } from '../../services/backendGateway';
import { printService } from '../../services/printService';
import { authService } from '../../services/authService';
import { formatDateTime } from '../../services/csvUtils';
import { REGISTRATION_CATEGORIES, registrationService } from '../../services/registrationService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { DigitalTicketModal } from '../tickets/DigitalTicketModal';
import { EmptyState, PaginationBar, StatusLabel, useToast } from '../ui/CrmUi';

export function AttendeesPage({ selectedEventId }: { selectedEventId: string }) {
  const { registrations, events } = useCrmStore();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [checkInFilter, setCheckInFilter] = useState<'ALL' | 'CHECKED_IN' | 'PENDING'>('ALL');
  const [page, setPage] = useState(1);
  const [ticketRegId, setTicketRegId] = useState<string | null>(null);
  const pageSize = 10;

  const confirmedAttendees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registrations.filter((r) => {
      if (r.registrationStatus !== 'Confirmed') return false;
      if (selectedEventId !== 'ALL' && r.eventId !== selectedEventId) return false;
      if (categoryFilter !== 'ALL' && r.category !== categoryFilter) return false;
      if (checkInFilter === 'CHECKED_IN' && !r.checkedIn) return false;
      if (checkInFilter === 'PENDING' && r.checkedIn) return false;
      if (q) {
        const hay = `${r.registrationNumber} ${r.fullName} ${r.company} ${r.email} ${r.phone}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [registrations, selectedEventId, categoryFilter, checkInFilter, search]);

  const paged = confirmedAttendees.slice((page - 1) * pageSize, page * pageSize);

  const handleManualCheckIn = async (regId: string) => {
    try {
      const res = await backendGateway.manualCheckIn(regId, printService.getDeviceId());
      if (res.outcome === 'SUCCESS') {
        notify('success', 'Attendee Checked In', `${res.registration.fullName} marked present. Print the badge from the Scanner or Badge page.`);
      } else if (res.outcome === 'ALREADY_CHECKED_IN') {
        notify('info', 'Already Checked In', `Previously checked in at ${formatDateTime(res.previousCheckInAt)}`);
      } else {
        notify('error', 'Check-In Blocked', res.reason);
      }
    } catch (err) {
      notify('error', 'Check-In Failed', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">Confirmed Attendees</h2>
          <p className="text-xs text-slate-500">
            Verified event-day roster with live check-in status and digital pass lookup.
          </p>
        </div>
        <button
          type="button"
          onClick={() => registrationService.exportCsv(confirmedAttendees)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export Attendees CSV
        </button>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="sm:col-span-2 relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search confirmed attendees by name, Reg ID, company, or phone..."
            className="w-full rounded-md border border-slate-200 pl-9 pr-3 py-1.5 text-xs focus:border-[#0F2544] focus:outline-none"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => {
            setCategoryFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="ALL">All Categories</option>
          {REGISTRATION_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={checkInFilter}
          onChange={(e) => {
            setCheckInFilter(e.target.value as 'ALL' | 'CHECKED_IN' | 'PENDING');
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="ALL">All Check-In States</option>
          <option value="CHECKED_IN">Checked In</option>
          <option value="PENDING">Not Yet Arrived</option>
        </select>
      </div>

      {confirmedAttendees.length === 0 ? (
        <EmptyState
          title="No confirmed attendees found"
          description="Confirm pending registrations in the Registrations module to populate the event-day attendee roster."
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Pass ID</th>
                  <th className="px-4 py-3 font-medium">Attendee</th>
                  <th className="px-4 py-3 font-medium">Event</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Check-in Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-medium text-[#0F2544] tabular-nums">
                      {r.registrationNumber}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{r.fullName}</div>
                      <div className="text-[11px] text-slate-500">
                        {[r.designation, r.company].filter(Boolean).join(' · ') || r.email}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {events.find((e) => e.id === r.eventId)?.name || r.eventId}
                    </td>
                    <td className="px-4 py-3">
                      <StatusLabel tone="brand" label={r.category} />
                    </td>
                    <td className="px-4 py-3">
                      {r.checkedIn ? (
                        <div>
                          <StatusLabel tone="success" label="Checked In" />
                          <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">
                            {formatDateTime(r.checkedInAt || '')}
                          </div>
                        </div>
                      ) : (
                        <StatusLabel tone="neutral" label="Awaiting Arrival" />
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                      {authService.hasPermission('manage_registrations') && (
                        <button
                          type="button"
                          onClick={() => setTicketRegId(r.id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <QrCode className="h-3 w-3" />
                          Ticket
                        </button>
                      )}
                      {!r.checkedIn && authService.hasPermission('manual_check_in') && (
                        <button
                          type="button"
                          onClick={() => handleManualCheckIn(r.id)}
                          className="inline-flex items-center gap-1 rounded bg-[#0F2544] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#16325B]"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          Check In
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar
            totalItems={confirmedAttendees.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      )}

      <DigitalTicketModal registrationId={ticketRegId} onClose={() => setTicketRegId(null)} />
    </div>
  );
}
