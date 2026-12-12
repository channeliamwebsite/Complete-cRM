import React, { useMemo, useState } from 'react';
import {
  Check,
  Download,
  Edit3,
  Plus,
  QrCode,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  REGISTRATION_CATEGORIES,
  registrationService,
} from '../../services/registrationService';
import { LEAD_SOURCES } from '../../services/leadService';
import { formatINR } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import {
  LeadSource,
  PaymentStatus,
  RegistrationCategory,
  RegistrationRecord,
  RegistrationStatus,
} from '../../types/crm';
import { DigitalTicketModal } from '../tickets/DigitalTicketModal';
import { backendGateway } from '../../services/backendGateway';
import { authService } from '../../services/authService';
import {
  ConfirmDialog,
  EmptyState,
  ModalDialog,
  PaginationBar,
  StatusLabel,
  useToast,
} from '../ui/CrmUi';

export function RegistrationsPage({
  selectedEventId,
  externalCreateTrigger,
  onClearExternalTrigger,
}: {
  selectedEventId: string;
  externalCreateTrigger?: boolean;
  onClearExternalTrigger?: () => void;
}) {
  const { registrations, events } = useCrmStore();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [paymentFilter, setPaymentFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [formOpen, setFormOpen] = useState(Boolean(externalCreateTrigger));
  const [editingReg, setEditingReg] = useState<RegistrationRecord | null>(null);
  const [ticketRegId, setTicketRegId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RegistrationRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [csvInput, setCsvInput] = useState('');

  const defaultEvent = events[0];
  const [formState, setFormState] = useState({
    eventId: selectedEventId !== 'ALL' ? selectedEventId : defaultEvent?.id || '',
    fullName: '',
    email: '',
    phone: '',
    whatsapp: '',
    company: '',
    designation: '',
    city: 'Kochi',
    state: 'Kerala',
    category: 'Delegate' as RegistrationCategory,
    ticketType: defaultEvent?.ticketTiers[0]?.name || 'Delegate Full Access',
    ticketPrice: defaultEvent?.ticketTiers[0]?.price ?? 2950,
    source: 'Manual Entry' as LeadSource,
    paymentStatus: 'Paid' as PaymentStatus,
    registrationStatus: 'Confirmed' as RegistrationStatus,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registrations.filter((r) => {
      if (selectedEventId !== 'ALL' && r.eventId !== selectedEventId) return false;
      if (categoryFilter !== 'ALL' && r.category !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && r.registrationStatus !== statusFilter) return false;
      if (paymentFilter !== 'ALL' && r.paymentStatus !== paymentFilter) return false;
      if (q) {
        const hay = `${r.registrationNumber} ${r.fullName} ${r.email} ${r.phone} ${r.company} ${r.city}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [registrations, selectedEventId, categoryFilter, statusFilter, paymentFilter, search]);

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const openCreate = () => {
    const evId = selectedEventId !== 'ALL' ? selectedEventId : events[0]?.id || '';
    const ev = events.find((e) => e.id === evId);
    const tier = ev?.ticketTiers[0];
    setEditingReg(null);
    setFormState({
      eventId: evId,
      fullName: '',
      email: '',
      phone: '',
      whatsapp: '',
      company: '',
      designation: '',
      city: '',
      state: '',
      category: tier?.category || 'Delegate',
      ticketType: tier?.name || 'Delegate Pass',
      ticketPrice: tier?.price ?? 2500,
      source: 'Manual Entry',
      paymentStatus: tier?.price === 0 ? 'Complimentary' : 'Paid',
      registrationStatus: 'Confirmed',
    });
    setFormOpen(true);
  };

  const openEdit = (reg: RegistrationRecord) => {
    setEditingReg(reg);
    setFormState({
      eventId: reg.eventId,
      fullName: reg.fullName,
      email: reg.email,
      phone: reg.phone,
      whatsapp: reg.whatsapp,
      company: reg.company,
      designation: reg.designation,
      city: reg.city,
      state: reg.state,
      category: reg.category,
      ticketType: reg.ticketType,
      ticketPrice: reg.ticketPrice,
      source: reg.source,
      paymentStatus: reg.paymentStatus,
      registrationStatus: reg.registrationStatus,
    });
    setFormOpen(true);
  };

  const [saving, setSaving] = useState(false);
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      if (editingReg) {
        // Payment and confirmation status are changed only via Payments / Approve
        // in production so the backend can verify and issue tickets.
        const { paymentStatus, registrationStatus, ...profile } = formState;
        registrationService.update(
          editingReg.id,
          authService.isPreviewMode() ? formState : profile
        );
        void paymentStatus;
        void registrationStatus;
        notify('success', 'Registration Updated', `${editingReg.registrationNumber} saved.`);
      } else {
        const created = await backendGateway.createRegistration(formState);
        notify(
          'success',
          'Registration Created',
          `${created.registrationNumber} issued for ${created.fullName}.`
        );
      }
      setFormOpen(false);
      onClearExternalTrigger?.();
    } catch (err) {
      notify('error', 'Registration Error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEventId = selectedEventId !== 'ALL' ? selectedEventId : events[0]?.id;
    if (!targetEventId) {
      notify('error', 'No Event Selected', 'Create an event before importing registrations.');
      return;
    }
    try {
      const res = await backendGateway.importRegistrations(csvInput, targetEventId);
      notify(
        res.failed ? 'info' : 'success',
        'CSV Import Complete',
        `Imported ${res.imported} · Skipped ${res.skippedDuplicates} duplicates · ${res.invalid} invalid rows${res.failed ? ` · ${res.failed} rejected by server` : ''}.`
      );
      setImportOpen(false);
      setCsvInput('');
    } catch (err) {
      notify('error', 'Import Failed', (err as Error).message);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setCsvInput(String(reader.result || ''));
    reader.readAsText(file);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Registration Management
          </h2>
          <p className="text-xs text-slate-500">
            Manage delegate passes, approvals, payment statuses, and unique event QR tickets.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Bulk Import CSV
          </button>
          <button
            type="button"
            onClick={() => registrationService.exportCsv(filtered)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Registration
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search ID, attendee name, email, phone, company..."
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
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="ALL">All Registration Statuses</option>
          {(['Pending', 'Confirmed', 'Cancelled', 'Rejected'] as RegistrationStatus[]).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={paymentFilter}
          onChange={(e) => {
            setPaymentFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="ALL">All Payment Statuses</option>
          {(['Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded'] as PaymentStatus[]).map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      {filtered.length === 0 ? (
        <EmptyState
          title="No matching registrations"
          description="Adjust your filters or add a manual registration to issue a pass."
          actionLabel="Add Registration"
          onAction={openCreate}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Reg ID</th>
                  <th className="px-4 py-3 font-medium">Attendee</th>
                  <th className="px-4 py-3 font-medium">Event</th>
                  <th className="px-4 py-3 font-medium">Category &amp; Tier</th>
                  <th className="px-4 py-3 font-medium">Payment</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Check-in</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.map((r) => {
                  const ev = events.find((e) => e.id === r.eventId);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-medium text-[#0F2544] tabular-nums whitespace-nowrap">
                        {r.registrationNumber}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{r.fullName}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.email} · {r.phone}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {[r.company, r.city].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {ev?.name || r.eventId}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{r.category}</div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {r.ticketType} · {formatINR(r.ticketPrice)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          tone={
                            r.paymentStatus === 'Paid' || r.paymentStatus === 'Complimentary'
                              ? 'success'
                              : r.paymentStatus === 'Failed' || r.paymentStatus === 'Refunded'
                                ? 'danger'
                                : 'warning'
                          }
                          label={r.paymentStatus}
                        />
                      </td>
                      <td className="px-4 py-3">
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
                      <td className="px-4 py-3 whitespace-nowrap">
                        {r.checkedIn ? (
                          <StatusLabel tone="success" label="Checked In" />
                        ) : (
                          <span className="text-slate-400">Not Checked In</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {r.registrationStatus === 'Pending' && (
                            <button
                              type="button"
                              title="Approve & Issue QR"
                              onClick={async () => {
                                try {
                                  const updated = await backendGateway.approveRegistration(r.id);
                                  notify(
                                    'success',
                                    'Registration Confirmed',
                                    updated.ticketId
                                      ? `QR ticket issued for ${r.registrationNumber}`
                                      : `${r.registrationNumber} confirmed. QR ticket will issue once payment is recorded.`
                                  );
                                } catch (err) {
                                  notify('error', 'Approval Failed', (err as Error).message);
                                }
                              }}
                              className="rounded p-1.5 text-emerald-700 hover:bg-emerald-50"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {r.registrationStatus === 'Confirmed' && (
                            <button
                              type="button"
                              title="View Digital Ticket & QR"
                              onClick={() => setTicketRegId(r.id)}
                              className="rounded p-1.5 text-[#0F2544] hover:bg-slate-100"
                            >
                              <QrCode className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Edit Registration"
                            onClick={() => openEdit(r)}
                            className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {r.registrationStatus !== 'Cancelled' && (
                            <button
                              type="button"
                              title="Cancel Registration"
                              onClick={async () => {
                                try {
                                  await backendGateway.cancelRegistration(r.id);
                                  notify('info', 'Registration Cancelled', `${r.registrationNumber} cancelled.`);
                                } catch (err) {
                                  notify('error', 'Cancel Failed', (err as Error).message);
                                }
                              }}
                              className="rounded p-1.5 text-amber-700 hover:bg-amber-50"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Delete Record"
                            onClick={() => setDeleteTarget(r)}
                            className="rounded p-1.5 text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <PaginationBar
            totalItems={filtered.length}
            page={page}
            pageSize={pageSize}
            onPageChange={setPage}
          />
        </div>
      )}

      {/* Create / Edit Modal */}
      <ModalDialog
        open={formOpen}
        title={editingReg ? `Edit ${editingReg.registrationNumber}` : 'New Event Registration'}
        subtitle="Confirmed registrations automatically generate a unique event-specific QR ticket."
        onClose={() => {
          setFormOpen(false);
          onClearExternalTrigger?.();
        }}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Event *</label>
              <select
                required
                value={formState.eventId}
                onChange={(e) => {
                  const ev = events.find((item) => item.id === e.target.value);
                  const tier = ev?.ticketTiers[0];
                  setFormState({
                    ...formState,
                    eventId: e.target.value,
                    ticketType: tier?.name || formState.ticketType,
                    ticketPrice: tier?.price ?? formState.ticketPrice,
                    category: tier?.category || formState.category,
                  });
                }}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name} ({ev.code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                required
                value={formState.fullName}
                onChange={(e) => setFormState({ ...formState, fullName: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
              <input
                type="email"
                required
                value={formState.email}
                onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone *</label>
              <input
                required
                value={formState.phone}
                onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp</label>
              <input
                value={formState.whatsapp}
                onChange={(e) => setFormState({ ...formState, whatsapp: e.target.value })}
                placeholder="Same as phone"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company</label>
              <input
                value={formState.company}
                onChange={(e) => setFormState({ ...formState, company: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Designation</label>
              <input
                value={formState.designation}
                onChange={(e) => setFormState({ ...formState, designation: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
              <input
                value={formState.city}
                onChange={(e) => setFormState({ ...formState, city: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">State</label>
              <input
                value={formState.state}
                onChange={(e) => setFormState({ ...formState, state: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={formState.category}
                onChange={(e) =>
                  setFormState({ ...formState, category: e.target.value as RegistrationCategory })
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {REGISTRATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Ticket Type</label>
              <input
                value={formState.ticketType}
                onChange={(e) => setFormState({ ...formState, ticketType: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Fee (INR)</label>
              <input
                type="number"
                min={0}
                value={formState.ticketPrice}
                onChange={(e) => setFormState({ ...formState, ticketPrice: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Source</label>
              <select
                value={formState.source}
                onChange={(e) => setFormState({ ...formState, source: e.target.value as LeadSource })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {LEAD_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payment Status</label>
              <select
                value={formState.paymentStatus}
                onChange={(e) =>
                  setFormState({ ...formState, paymentStatus: e.target.value as PaymentStatus })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {(['Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded'] as PaymentStatus[]).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Registration Status
              </label>
              <select
                value={formState.registrationStatus}
                onChange={(e) =>
                  setFormState({
                    ...formState,
                    registrationStatus: e.target.value as RegistrationStatus,
                  })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {(['Pending', 'Confirmed', 'Cancelled', 'Rejected'] as RegistrationStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                onClearExternalTrigger?.();
              }}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
            >
              {editingReg ? 'Save Changes' : 'Create Registration'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Bulk CSV Import Modal */}
      <ModalDialog
        open={importOpen}
        title="Bulk Import Registrations (CSV)"
        subtitle="Columns: Full Name, Email, Phone, Company, Designation, City, State, Category, Ticket Type, Amount"
        onClose={() => setImportOpen(false)}
      >
        <form onSubmit={handleBulkImport} className="space-y-4">
          <input type="file" accept=".csv,text/csv" onChange={handleFileUpload} className="text-xs" />
          <textarea
            rows={7}
            required
            value={csvInput}
            onChange={(e) => setCsvInput(e.target.value)}
            placeholder={`Full Name,Email,Phone,Company,City,Category,Amount\nMaya Nair,maya@founder.in,+919847011223,FounderLabs,Kochi,Delegate,2950`}
            className="w-full rounded-md border border-slate-300 p-3 text-xs font-mono"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white"
            >
              Import Rows
            </button>
          </div>
        </form>
      </ModalDialog>

      <DigitalTicketModal registrationId={ticketRegId} onClose={() => setTicketRegId(null)} />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Registration?"
        message={`Permanently delete ${deleteTarget?.registrationNumber} (${deleteTarget?.fullName}) and revoke any linked QR ticket?`}
        confirmLabel="Delete Registration"
        destructive
        onConfirm={async () => {
          const target = deleteTarget;
          setDeleteTarget(null);
          if (!target) return;
          try {
            await backendGateway.deleteRegistration(target.id);
            notify('info', 'Registration Deleted', `${target.registrationNumber} removed.`);
          } catch (err) {
            notify('error', 'Delete Failed', (err as Error).message);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
