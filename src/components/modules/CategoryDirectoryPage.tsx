import { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { getCategoryConfig } from '../../config/categories';
import { registrationService } from '../../services/registrationService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { RegistrationCategory } from '../../types/crm';
import { EmptyState, StatusLabel } from '../ui/CrmUi';

/**
 * Sponsors / Speakers directory: registrations in the category plus matching
 * CRM contacts (people tagged Sponsors/Speakers who are not yet registered).
 */
export function CategoryDirectoryPage({
  category,
  selectedEventId,
}: {
  category: Extract<RegistrationCategory, 'Sponsor' | 'Speaker'>;
  selectedEventId: string;
}) {
  const { registrations, contacts, events } = useCrmStore();
  const cfg = getCategoryConfig(category);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const regs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registrations.filter((r) => {
      if (r.category !== category) return false;
      if (selectedEventId !== 'ALL' && r.eventId !== selectedEventId) return false;
      if (statusFilter !== 'ALL' && r.registrationStatus !== statusFilter) return false;
      if (q && !`${r.fullName} ${r.company} ${r.email} ${r.phone} ${r.registrationNumber}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [registrations, category, selectedEventId, statusFilter, search]);

  const registeredContactIds = new Set(registrations.map((r) => r.contactId).filter(Boolean));
  const prospects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter(
      (c) =>
        c.category === cfg.contactCategory &&
        !registeredContactIds.has(c.id) &&
        (!q || `${c.fullName} ${c.company} ${c.email}`.toLowerCase().includes(q))
    );
  }, [contacts, cfg.contactCategory, search, registrations]);

  const title = category === 'Sponsor' ? 'Sponsors' : 'Speakers';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">{title}</h2>
          <p className="text-xs text-slate-500">
            {regs.length} registered · {regs.filter((r) => r.checkedIn).length} checked in · badge colour{' '}
            <span className="font-medium" style={{ color: cfg.primary }}>
              {cfg.colorName}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => registrationService.exportCsv(regs)}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          <Download className="h-3.5 w-3.5" />
          Export CSV
        </button>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3 flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${title.toLowerCase()} by name, company, email…`}
            className="w-full rounded-md border border-slate-200 pl-9 pr-3 py-2 text-xs"
          />
        </div>
        <select
          aria-label="Registration status filter"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-md border border-slate-200 px-3 py-2 text-xs"
        >
          <option value="ALL">All statuses</option>
          <option value="Confirmed">Confirmed</option>
          <option value="Pending">Pending</option>
          <option value="Cancelled">Cancelled</option>
        </select>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        {regs.length === 0 ? (
          <EmptyState title={`No ${title.toLowerCase()} registered`} description={`Register ${title.toLowerCase()} from the Registrations page with category "${category}".`} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Company</th>
                <th className="px-4 py-3 font-medium">Event</th>
                <th className="px-4 py-3 font-medium">Contact</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Attendance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {regs.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">{r.fullName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{r.registrationNumber}</div>
                  </td>
                  <td className="px-4 py-3">
                    {r.company}
                    <div className="text-[11px] text-slate-500">{r.designation}</div>
                  </td>
                  <td className="px-4 py-3">{events.find((e) => e.id === r.eventId)?.name || '—'}</td>
                  <td className="px-4 py-3">
                    {r.email}
                    <div className="text-[11px] text-slate-500">{r.phone}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      tone={r.registrationStatus === 'Confirmed' ? 'success' : r.registrationStatus === 'Pending' ? 'warning' : 'neutral'}
                      label={r.registrationStatus}
                    />
                  </td>
                  <td className="px-4 py-3">
                    {r.checkedIn ? <StatusLabel tone="success" label="Checked In" /> : <span className="text-slate-400">Not yet</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {prospects.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900 font-display">
            {title} in Contacts, not yet registered ({prospects.length})
          </div>
          <div className="divide-y divide-slate-100">
            {prospects.slice(0, 50).map((c) => (
              <div key={c.id} className="px-4 py-2.5 text-xs flex justify-between gap-3">
                <span className="font-medium text-slate-900">{c.fullName}</span>
                <span className="text-slate-500 truncate">
                  {c.company} · {c.email || c.phone}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
