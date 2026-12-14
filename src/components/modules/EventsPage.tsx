import React, { useState } from 'react';
import { Archive, CalendarDays, Edit3, MapPin, Plus, Users } from 'lucide-react';
import { eventService } from '../../services/eventService';
import { formatINR, formatShortDate } from '../../services/csvUtils';
import { EVENT_BANNERS } from '../../services/seedData';
import { REGISTRATION_CATEGORIES } from '../../services/registrationService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { workspaceScope } from '../../services/workspaceScope';
import { EventRecord, EventStatus, RegistrationCategory, TicketTier } from '../../types/crm';
import { ConfirmDialog, EmptyState, ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';
import { createId } from '../../services/persistenceAdapter';

export function EventsPage({
  selectedEventId,
  onSelectEventId,
  externalCreateTrigger,
  onClearExternalTrigger,
}: {
  selectedEventId: string;
  onSelectEventId: (id: string) => void;
  externalCreateTrigger?: boolean;
  onClearExternalTrigger?: () => void;
}) {
  const { events, registrations, leads, payments, tickets, attendance, workspaces } = useCrmStore();
  const defaultWorkspaceId =
    (workspaceScope.get() !== 'ALL' && workspaces.some((w) => w.id === workspaceScope.get())
      ? workspaceScope.get()
      : workspaces[0]?.id) || 'ws_shepower';
  const { notify } = useToast();

  const [showArchived, setShowArchived] = useState(false);
  const [editingEvent, setEditingEvent] = useState<EventRecord | null>(null);
  const [formOpen, setFormOpen] = useState(Boolean(externalCreateTrigger));
  const [archiveTarget, setArchiveTarget] = useState<EventRecord | null>(null);
  const [drillEventId, setDrillEventId] = useState<string | null>(
    selectedEventId !== 'ALL' ? selectedEventId : null
  );
  const [drillTab, setDrillTab] = useState<'registrations' | 'leads' | 'attendees' | 'payments' | 'tickets' | 'attendance'>('registrations');

  const [formState, setFormState] = useState({
    workspaceId: defaultWorkspaceId,
    name: '',
    code: 'SP27',
    edition: 'Annual Edition',
    description: '',
    startDate: '2027-04-10',
    endDate: '2027-04-10',
    startTime: '09:30',
    endTime: '17:30',
    venue: '',
    city: 'Kochi',
    bannerUrl: EVENT_BANNERS.summit,
    registrationOpenDate: '2026-12-15',
    registrationCloseDate: '2027-04-08',
    capacity: 300,
    status: 'Published' as EventStatus,
    ticketTiers: [
      {
        id: createId('tier'),
        name: 'Delegate Pass',
        category: 'Delegate' as RegistrationCategory,
        price: 2500,
        capacity: 250,
        soldCount: 0,
        description: 'Full event access',
      },
    ] as TicketTier[],
  });

  const openCreateModal = () => {
    setEditingEvent(null);
    setFormState({
      workspaceId: defaultWorkspaceId,
      name: '',
      code: '',
      edition: '2027 Edition',
      description: '',
      startDate: '2027-04-10',
      endDate: '2027-04-10',
      startTime: '09:30',
      endTime: '17:30',
      venue: '',
      city: 'Kochi',
      bannerUrl: EVENT_BANNERS.summit,
      registrationOpenDate: '2026-12-15',
      registrationCloseDate: '2027-04-08',
      capacity: 300,
      status: 'Published',
      ticketTiers: [
        {
          id: createId('tier'),
          name: 'Delegate Pass',
          category: 'Delegate',
          price: 2950,
          capacity: 250,
          soldCount: 0,
          description: 'Standard conference access',
        },
      ],
    });
    setFormOpen(true);
  };

  const openEditModal = (ev: EventRecord) => {
    setEditingEvent(ev);
    setFormState({
      workspaceId: ev.workspaceId || defaultWorkspaceId,
      name: ev.name,
      code: ev.code,
      edition: ev.edition,
      description: ev.description,
      startDate: ev.startDate,
      endDate: ev.endDate,
      startTime: ev.startTime,
      endTime: ev.endTime,
      venue: ev.venue,
      city: ev.city,
      bannerUrl: ev.bannerUrl,
      registrationOpenDate: ev.registrationOpenDate,
      registrationCloseDate: ev.registrationCloseDate,
      capacity: ev.capacity,
      status: ev.status,
      ticketTiers: ev.ticketTiers,
    });
    setFormOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^[A-Z0-9][A-Z0-9-]{0,14}[A-Z0-9]$/.test(formState.code)) {
      notify('error', 'Invalid Event Code', 'Use 2–16 capital letters, digits or hyphens, e.g. SP27-KOCHI.');
      return;
    }
    if (formState.endDate < formState.startDate) {
      notify('error', 'Invalid Dates', 'End date cannot be before start date.');
      return;
    }
    if (events.some((ev) => ev.code === formState.code && ev.id !== editingEvent?.id)) {
      notify('error', 'Duplicate Event Code', `Event code ${formState.code} is already used.`);
      return;
    }
    try {
      if (editingEvent) {
        eventService.update(editingEvent.id, formState);
        notify('success', 'Event Updated', `${formState.name} saved.`);
      } else {
        const created = eventService.create(formState);
        notify('success', 'Event Created', `${created.name} is now available in selector.`);
      }
      setFormOpen(false);
      onClearExternalTrigger?.();
    } catch (err) {
      notify('error', 'Save Failed', (err as Error).message);
    }
  };

  const visibleEvents = events.filter((e) => (showArchived ? true : e.status !== 'Archived'));
  const activeDrillEvent = events.find((e) => e.id === drillEventId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">Events &amp; Editions</h2>
          <p className="text-xs text-slate-500">
            Manage ShePower Summit editions, masterclasses, networking receptions, and ticket tiers.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowArchived((s) => !s)}
            className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {showArchived ? 'Hide Archived' : 'Show Archived'}
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
          >
            <Plus className="h-3.5 w-3.5" />
            Create Event
          </button>
        </div>
      </div>

      {visibleEvents.length === 0 ? (
        <EmptyState
          title="No events configured"
          description="Create your first ShePower or Channeliam event to begin accepting registrations and leads."
          actionLabel="Create Event"
          onAction={openCreateModal}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {visibleEvents.map((ev) => {
            const evRegs = registrations.filter((r) => r.eventId === ev.id);
            const evRevenue = payments
              .filter((p) => p.eventId === ev.id && p.status === 'Paid')
              .reduce((s, p) => s + p.amount, 0);
            const isSelected = selectedEventId === ev.id || drillEventId === ev.id;

            return (
              <div
                key={ev.id}
                className={`rounded-lg border bg-white overflow-hidden flex flex-col ${
                  isSelected ? 'border-[#0F2544]' : 'border-slate-200'
                }`}
              >
                <div className="relative h-44 bg-slate-100 overflow-hidden">
                  <img
                    src={ev.bannerUrl}
                    alt={ev.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = 'none';
                    }}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-2 text-white">
                    <div>
                      <div className="text-[11px] text-slate-200">
                        {ev.code} · {ev.edition}
                      </div>
                      <h3 className="font-display text-base font-semibold leading-snug">{ev.name}</h3>
                    </div>
                    <StatusLabel
                      tone={
                        ev.status === 'Published' || ev.status === 'Ongoing'
                          ? 'success'
                          : ev.status === 'Completed'
                            ? 'brand'
                            : 'neutral'
                      }
                      label={ev.status}
                    />
                  </div>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <p className="text-xs text-slate-600 line-clamp-2">{ev.description}</p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {formatShortDate(ev.startDate)} · {ev.startTime}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5" />
                        {ev.venue}, {ev.city}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 border-y border-slate-100 py-2.5 text-center tabular-nums">
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        {evRegs.length} / {ev.capacity}
                      </div>
                      <div className="text-[11px] text-slate-500">Registrations</div>
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-900">
                        {evRegs.filter((r) => r.checkedIn).length}
                      </div>
                      <div className="text-[11px] text-slate-500">Checked-In</div>
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#0F2544]">{formatINR(evRevenue)}</div>
                      <div className="text-[11px] text-slate-500">Revenue</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectEventId(ev.id);
                          setDrillEventId(ev.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-[#0F2544] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#16325B]"
                      >
                        <Users className="h-3.5 w-3.5" />
                        Inspect Event Data
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(ev)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </button>
                    </div>
                    {ev.status !== 'Archived' && (
                      <button
                        type="button"
                        onClick={() => setArchiveTarget(ev)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 hover:border-red-200"
                      >
                        <Archive className="h-3.5 w-3.5" />
                        Archive
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Per-Event Isolated Workspace Tabs */}
      {activeDrillEvent && (
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 font-display">
                {activeDrillEvent.name} — Event Workspace
              </h3>
              <p className="text-xs text-slate-500">
                Isolated registrations, leads, attendees, payments, QR tickets, and attendance logs for{' '}
                {activeDrillEvent.code}.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-md">
              {(
                [
                  ['registrations', 'Registrations'],
                  ['leads', 'Leads'],
                  ['attendees', 'Attendees'],
                  ['payments', 'Payments'],
                  ['tickets', 'QR Tickets'],
                  ['attendance', 'Attendance'],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setDrillTab(tabId)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                    drillTab === tabId
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            {drillTab === 'registrations' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Reg ID</th>
                    <th className="px-4 py-2.5 font-medium">Name</th>
                    <th className="px-4 py-2.5 font-medium">Category</th>
                    <th className="px-4 py-2.5 font-medium">Payment</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {registrations
                    .filter((r) => r.eventId === activeDrillEvent.id)
                    .map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-mono">{r.registrationNumber}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{r.fullName}</td>
                        <td className="px-4 py-2.5">{r.category}</td>
                        <td className="px-4 py-2.5">{r.paymentStatus}</td>
                        <td className="px-4 py-2.5">{r.registrationStatus}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {drillTab === 'leads' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Lead Name</th>
                    <th className="px-4 py-2.5 font-medium">Source</th>
                    <th className="px-4 py-2.5 font-medium">Company</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads
                    .filter((l) => l.interestedEventId === activeDrillEvent.id)
                    .map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{l.fullName}</td>
                        <td className="px-4 py-2.5">{l.source}</td>
                        <td className="px-4 py-2.5">{l.company}</td>
                        <td className="px-4 py-2.5">{l.status}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {drillTab === 'attendees' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Reg ID</th>
                    <th className="px-4 py-2.5 font-medium">Confirmed Attendee</th>
                    <th className="px-4 py-2.5 font-medium">Category</th>
                    <th className="px-4 py-2.5 font-medium">Check-In</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {registrations
                    .filter((r) => r.eventId === activeDrillEvent.id && r.registrationStatus === 'Confirmed')
                    .map((r) => (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-mono">{r.registrationNumber}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{r.fullName}</td>
                        <td className="px-4 py-2.5">{r.category}</td>
                        <td className="px-4 py-2.5">{r.checkedIn ? 'Checked In' : 'Pending Arrival'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {drillTab === 'payments' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Transaction</th>
                    <th className="px-4 py-2.5 font-medium">Attendee</th>
                    <th className="px-4 py-2.5 font-medium">Amount</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payments
                    .filter((p) => p.eventId === activeDrillEvent.id)
                    .map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-2.5 font-mono">{p.transactionId}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{p.attendeeName}</td>
                        <td className="px-4 py-2.5 tabular-nums">{formatINR(p.amount)}</td>
                        <td className="px-4 py-2.5">{p.status}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {drillTab === 'tickets' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Pass ID</th>
                    <th className="px-4 py-2.5 font-medium">QR Token</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tickets
                    .filter((t) => t.eventId === activeDrillEvent.id)
                    .map((t) => (
                      <tr key={t.id}>
                        <td className="px-4 py-2.5 font-mono">{t.registrationNumber}</td>
                        <td className="px-4 py-2.5 font-mono">{t.qrToken}</td>
                        <td className="px-4 py-2.5">{t.status}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
            {drillTab === 'attendance' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Reg ID</th>
                    <th className="px-4 py-2.5 font-medium">Attendee</th>
                    <th className="px-4 py-2.5 font-medium">Method</th>
                    <th className="px-4 py-2.5 font-medium">Checked-In By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {attendance
                    .filter((a) => a.eventId === activeDrillEvent.id)
                    .map((a) => (
                      <tr key={a.id}>
                        <td className="px-4 py-2.5 font-mono">{a.registrationNumber}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">{a.attendeeName}</td>
                        <td className="px-4 py-2.5">{a.method}</td>
                        <td className="px-4 py-2.5">{a.checkedInByName}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* Create / Edit Event Modal */}
      <ModalDialog
        open={formOpen}
        title={editingEvent ? `Edit Event — ${editingEvent.name}` : 'Create New Event'}
        subtitle="Configure edition details, schedule, venue, capacity, and ticket pricing."
        onClose={() => {
          setFormOpen(false);
          onClearExternalTrigger?.();
        }}
        maxWidth="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Event Name *</label>
              <input
                required
                value={formState.name}
                onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                placeholder="e.g. ShePower Summit 2027"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Workspace *</label>
              <select
                required
                value={formState.workspaceId}
                onChange={(e) => setFormState({ ...formState, workspaceId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              >
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Event Code *</label>
              <input
                required
                value={formState.code}
                onChange={(e) => setFormState({ ...formState, code: e.target.value.toUpperCase() })}
                placeholder="SP27"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Edition</label>
              <input
                value={formState.edition}
                onChange={(e) => setFormState({ ...formState, edition: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Capacity *</label>
              <input
                type="number"
                min={10}
                required
                value={formState.capacity}
                onChange={(e) => setFormState({ ...formState, capacity: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={formState.status}
                onChange={(e) => setFormState({ ...formState, status: e.target.value as EventStatus })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              >
                {(['Draft', 'Published', 'Ongoing', 'Completed', 'Archived'] as EventStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <textarea
              rows={2}
              value={formState.description}
              onChange={(e) => setFormState({ ...formState, description: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Date *</label>
              <input
                type="date"
                required
                value={formState.startDate}
                onChange={(e) => setFormState({ ...formState, startDate: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Date *</label>
              <input
                type="date"
                required
                value={formState.endDate}
                onChange={(e) => setFormState({ ...formState, endDate: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Start Time</label>
              <input
                type="time"
                value={formState.startTime}
                onChange={(e) => setFormState({ ...formState, startTime: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">End Time</label>
              <input
                type="time"
                value={formState.endTime}
                onChange={(e) => setFormState({ ...formState, endTime: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Venue *</label>
              <input
                required
                value={formState.venue}
                onChange={(e) => setFormState({ ...formState, venue: e.target.value })}
                placeholder="Grand Hyatt Bolgatty"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City *</label>
              <input
                required
                value={formState.city}
                onChange={(e) => setFormState({ ...formState, city: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reg Opens</label>
              <input
                type="date"
                value={formState.registrationOpenDate}
                onChange={(e) => setFormState({ ...formState, registrationOpenDate: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reg Closes</label>
              <input
                type="date"
                value={formState.registrationCloseDate}
                onChange={(e) => setFormState({ ...formState, registrationCloseDate: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Event Banner Preset</label>
              <select
                value={formState.bannerUrl}
                onChange={(e) => setFormState({ ...formState, bannerUrl: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                <option value={EVENT_BANNERS.summit}>Summit Auditorium</option>
                <option value={EVENT_BANNERS.masterclass}>Executive Masterclass</option>
                <option value={EVENT_BANNERS.networking}>Business Networking</option>
                <option value={EVENT_BANNERS.channeliam}>Channeliam Conference</option>
              </select>
            </div>
          </div>

          {/* Ticket Tiers */}
          <div className="border-t border-slate-200 pt-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Ticket Categories &amp; Pricing</span>
              <button
                type="button"
                onClick={() =>
                  setFormState({
                    ...formState,
                    ticketTiers: [
                      ...formState.ticketTiers,
                      {
                        id: createId('tier'),
                        name: 'VIP Pass',
                        category: 'VIP',
                        price: 5000,
                        capacity: 50,
                        soldCount: 0,
                        description: '',
                      },
                    ],
                  })
                }
                className="text-xs font-medium text-[#0F2544] hover:underline"
              >
                + Add Ticket Tier
              </button>
            </div>
            {formState.ticketTiers.map((tier, idx) => (
              <div key={tier.id} className="grid grid-cols-12 gap-2 items-center">
                <input
                  value={tier.name}
                  onChange={(e) => {
                    const next = [...formState.ticketTiers];
                    next[idx] = { ...tier, name: e.target.value };
                    setFormState({ ...formState, ticketTiers: next });
                  }}
                  placeholder="Tier name"
                  className="col-span-4 rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <select
                  value={tier.category}
                  onChange={(e) => {
                    const next = [...formState.ticketTiers];
                    next[idx] = { ...tier, category: e.target.value as RegistrationCategory };
                    setFormState({ ...formState, ticketTiers: next });
                  }}
                  className="col-span-3 rounded border border-slate-300 px-2 py-1.5 text-xs"
                >
                  {REGISTRATION_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={0}
                  value={tier.price}
                  onChange={(e) => {
                    const next = [...formState.ticketTiers];
                    next[idx] = { ...tier, price: Number(e.target.value) };
                    setFormState({ ...formState, ticketTiers: next });
                  }}
                  placeholder="INR"
                  className="col-span-2 rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
                />
                <input
                  type="number"
                  min={1}
                  value={tier.capacity}
                  onChange={(e) => {
                    const next = [...formState.ticketTiers];
                    next[idx] = { ...tier, capacity: Number(e.target.value) };
                    setFormState({ ...formState, ticketTiers: next });
                  }}
                  placeholder="Cap"
                  className="col-span-2 rounded border border-slate-300 px-2 py-1.5 text-xs tabular-nums"
                />
                <button
                  type="button"
                  disabled={formState.ticketTiers.length <= 1}
                  onClick={() => {
                    const next = formState.ticketTiers.filter((_, i) => i !== idx);
                    setFormState({ ...formState, ticketTiers: next });
                  }}
                  className="col-span-1 text-xs text-red-600 hover:underline disabled:opacity-30"
                >
                  Del
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                onClearExternalTrigger?.();
              }}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
            >
              {editingEvent ? 'Save Changes' : 'Create Event'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Archive Event?"
        message={`Archive "${archiveTarget?.name}"? Existing registrations, tickets, and payment records remain intact for reporting.`}
        confirmLabel="Archive Event"
        onConfirm={() => {
          if (archiveTarget) {
            eventService.archive(archiveTarget.id);
            notify('info', 'Event Archived', `${archiveTarget.name} moved to archive.`);
          }
          setArchiveTarget(null);
        }}
        onCancel={() => setArchiveTarget(null)}
      />
    </div>
  );
}
