import React, { useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  Download,
  Kanban,
  List,
  Plus,
  Search,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import { CONTACT_CATEGORIES } from '../../services/contactService';
import {
  LEAD_PRIORITIES,
  LEAD_SOURCES,
  LEAD_STATUSES,
  leadService,
} from '../../services/leadService';
import { REGISTRATION_CATEGORIES } from '../../services/registrationService';
import { formatDateTime, formatShortDate } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import {
  ContactCategory,
  LeadPriority,
  LeadRecord,
  LeadSource,
  LeadStatus,
  RegistrationCategory,
} from '../../types/crm';
import {
  ConfirmDialog,
  EmptyState,
  ModalDialog,
  PaginationBar,
  SlideDrawer,
  StatusLabel,
  useToast,
} from '../ui/CrmUi';

export function LeadsPage({
  selectedEventId,
  externalCreateTrigger,
  onClearExternalTrigger,
}: {
  selectedEventId: string;
  externalCreateTrigger?: boolean;
  onClearExternalTrigger?: () => void;
}) {
  const { leads, events, users } = useCrmStore();
  const { notify } = useToast();

  const [viewMode, setViewMode] = useState<'table' | 'kanban'>('table');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [formOpen, setFormOpen] = useState(Boolean(externalCreateTrigger));
  const [editingLead, setEditingLead] = useState<LeadRecord | null>(null);
  const [drawerLeadId, setDrawerLeadId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LeadRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [csvInput, setCsvInput] = useState('');
  const [convertRegLead, setConvertRegLead] = useState<LeadRecord | null>(null);
  const [convertConfig, setConvertConfig] = useState({
    eventId: events[0]?.id || '',
    category: 'Delegate' as RegistrationCategory,
    ticketType: events[0]?.ticketTiers[0]?.name || 'Delegate Full Access',
    ticketPrice: events[0]?.ticketTiers[0]?.price ?? 2950,
    markPaid: true,
  });

  const [formState, setFormState] = useState({
    fullName: '',
    email: '',
    phone: '',
    whatsapp: '',
    company: '',
    designation: '',
    location: '',
    industry: '',
    source: 'Website' as LeadSource,
    interestedEventId: selectedEventId !== 'ALL' ? selectedEventId : events[0]?.id || '',
    category: 'Entrepreneurs' as ContactCategory,
    assignedToUserId: users[0]?.id || '',
    status: 'New' as LeadStatus,
    priority: 'Medium' as LeadPriority,
    followUpDate: '',
    notes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (selectedEventId !== 'ALL' && l.interestedEventId !== selectedEventId) return false;
      if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
      if (sourceFilter !== 'ALL' && l.source !== sourceFilter) return false;
      if (q) {
        const hay = `${l.fullName} ${l.email} ${l.phone} ${l.company} ${l.location}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [leads, selectedEventId, statusFilter, sourceFilter, search]);

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);
  const activeDrawerLead = leads.find((l) => l.id === drawerLeadId);

  const duplicateWarning = useMemo(() => {
    if (!formOpen || (!formState.email && !formState.phone)) return null;
    return leadService.findDuplicate(formState.email, formState.phone, editingLead?.id);
  }, [formOpen, formState.email, formState.phone, editingLead?.id]);

  const openCreate = () => {
    setEditingLead(null);
    setFormState({
      fullName: '',
      email: '',
      phone: '',
      whatsapp: '',
      company: '',
      designation: '',
      location: '',
      industry: '',
      source: 'Website',
      interestedEventId: selectedEventId !== 'ALL' ? selectedEventId : events[0]?.id || '',
      category: 'Entrepreneurs',
      assignedToUserId: users[0]?.id || '',
      status: 'New',
      priority: 'Medium',
      followUpDate: '',
      notes: '',
    });
    setFormOpen(true);
  };

  const openEdit = (lead: LeadRecord) => {
    setEditingLead(lead);
    setFormState({
      fullName: lead.fullName,
      email: lead.email,
      phone: lead.phone,
      whatsapp: lead.whatsapp,
      company: lead.company,
      designation: lead.designation,
      location: lead.location,
      industry: lead.industry,
      source: lead.source,
      interestedEventId: lead.interestedEventId,
      category: lead.category,
      assignedToUserId: lead.assignedToUserId,
      status: lead.status,
      priority: lead.priority,
      followUpDate: lead.followUpDate,
      notes: lead.notes,
    });
    setFormOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingLead) {
        leadService.update(editingLead.id, formState);
        notify('success', 'Lead Updated', `${formState.fullName} updated.`);
      } else {
        leadService.create(formState);
        notify('success', 'Lead Added', `${formState.fullName} added to pipeline.`);
      }
      setFormOpen(false);
      onClearExternalTrigger?.();
    } catch (err) {
      notify('error', 'Duplicate / Validation Error', (err as Error).message);
    }
  };

  const handleAddNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDrawerLead || !noteDraft.trim()) return;
    try {
      leadService.addNote(activeDrawerLead.id, noteDraft);
      setNoteDraft('');
      notify('success', 'Note Added', 'Internal follow-up note recorded.');
    } catch (err) {
      notify('error', 'Failed', (err as Error).message);
    }
  };

  const handleConvertReg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertRegLead) return;
    try {
      const reg = await leadService.convertToRegistration(convertRegLead.id, convertConfig);
      notify('success', 'Lead Converted', `Created registration ${reg.registrationNumber}.`);
      setConvertRegLead(null);
    } catch (err) {
      notify('error', 'Conversion Failed', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">Lead CRM &amp; Pipeline</h2>
          <p className="text-xs text-slate-500">
            Track inquiries across Meta Ads, Website, LinkedIn, and referrals with duplicate detection.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-md border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                viewMode === 'table' ? 'bg-[#0F2544] text-white' : 'text-slate-600'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Table
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                viewMode === 'kanban' ? 'bg-[#0F2544] text-white' : 'text-slate-600'
              }`}
            >
              <Kanban className="h-3.5 w-3.5" />
              Kanban
            </button>
          </div>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => leadService.exportCsv(filtered)}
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
            Add Lead
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search lead name, email, phone, company, city..."
            className="w-full rounded-md border border-slate-200 pl-9 pr-3 py-1.5 text-xs focus:border-[#0F2544] focus:outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="ALL">All Statuses</option>
          {LEAD_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={sourceFilter}
          onChange={(e) => {
            setSourceFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
        >
          <option value="ALL">All Sources</option>
          {LEAD_SOURCES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No leads match your filters"
          description="Capture a new lead manually or import leads from Meta/Google Forms CSV."
          actionLabel="Add Lead"
          onAction={openCreate}
        />
      ) : viewMode === 'table' ? (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Lead</th>
                  <th className="px-4 py-3 font-medium">Source &amp; Event</th>
                  <th className="px-4 py-3 font-medium">Owner</th>
                  <th className="px-4 py-3 font-medium">Priority</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Follow-Up</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.map((l) => {
                  const ev = events.find((e) => e.id === l.interestedEventId);
                  const owner = users.find((u) => u.id === l.assignedToUserId);
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setDrawerLeadId(l.id)}
                          className="font-semibold text-[#0F2544] hover:underline text-left"
                        >
                          {l.fullName}
                        </button>
                        <div className="text-[11px] text-slate-500">
                          {l.email} · {l.phone}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {[l.designation, l.company].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{l.source}</div>
                        <div className="text-[11px] text-slate-500">{ev?.name || '—'}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">{owner?.fullName || 'Unassigned'}</td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          tone={
                            l.priority === 'Urgent' || l.priority === 'High'
                              ? 'danger'
                              : l.priority === 'Medium'
                                ? 'warning'
                                : 'neutral'
                          }
                          label={l.priority}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Change status for ${l.fullName}`}
                          value={l.status}
                          onChange={(e) => {
                            leadService.update(l.id, { status: e.target.value as LeadStatus });
                            notify('info', 'Lead Status Updated', `${l.fullName} -> ${e.target.value}`);
                          }}
                          className="rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                        >
                          {LEAD_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-slate-600 tabular-nums whitespace-nowrap">
                        {l.followUpDate ? formatShortDate(l.followUpDate) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => setDrawerLeadId(l.id)}
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Timeline
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(l)}
                          className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(l)}
                          className="rounded p-1 text-red-600 hover:bg-red-50 align-middle"
                          title="Delete Lead"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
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
      ) : (
        /* Kanban View */
        <div className="flex gap-4 overflow-x-auto pb-3">
          {LEAD_STATUSES.map((colStatus) => {
            const colLeads = filtered.filter((l) => l.status === colStatus);
            return (
              <div
                key={colStatus}
                className="w-72 shrink-0 rounded-lg border border-slate-200 bg-slate-50/80 flex flex-col max-h-[640px]"
              >
                <div className="px-3.5 py-2.5 border-b border-slate-200 bg-white rounded-t-lg flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">{colStatus}</span>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">{colLeads.length}</span>
                </div>
                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                  {colLeads.map((l) => (
                    <div
                      key={l.id}
                      className="rounded-md border border-slate-200 bg-white p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setDrawerLeadId(l.id)}
                          className="text-xs font-semibold text-[#0F2544] hover:underline text-left"
                        >
                          {l.fullName}
                        </button>
                        <StatusLabel
                          tone={l.priority === 'High' || l.priority === 'Urgent' ? 'danger' : 'neutral'}
                          label={l.priority}
                        />
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {l.company || l.location || l.email}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {l.source} · {l.followUpDate ? `Due ${l.followUpDate}` : 'No reminder'}
                      </div>
                      <select
                        value={l.status}
                        onChange={(e) => {
                          leadService.update(l.id, { status: e.target.value as LeadStatus });
                        }}
                        className="w-full rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700"
                      >
                        {LEAD_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            Move to: {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                  {colLeads.length === 0 && (
                    <div className="py-6 text-center text-[11px] text-slate-400">No leads</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Lead Detail Slide Drawer */}
      <SlideDrawer
        open={Boolean(activeDrawerLead)}
        title={activeDrawerLead?.fullName || ''}
        subtitle={`${activeDrawerLead?.company || ''} · ${activeDrawerLead?.source || ''}`}
        onClose={() => setDrawerLeadId(null)}
      >
        {activeDrawerLead && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 text-xs border-b border-slate-200 pb-4">
              <div>
                <span className="text-slate-500">Email</span>
                <div className="font-medium text-slate-900 mt-0.5">{activeDrawerLead.email}</div>
              </div>
              <div>
                <span className="text-slate-500">Phone / WhatsApp</span>
                <div className="font-medium text-slate-900 mt-0.5">{activeDrawerLead.phone}</div>
              </div>
              <div>
                <span className="text-slate-500">Location &amp; Industry</span>
                <div className="font-medium text-slate-900 mt-0.5">
                  {[activeDrawerLead.location, activeDrawerLead.industry].filter(Boolean).join(' · ') || '—'}
                </div>
              </div>
              <div>
                <span className="text-slate-500">Follow-up Reminder</span>
                <div className="font-medium text-slate-900 mt-0.5">
                  {activeDrawerLead.followUpDate || 'Not set'}
                </div>
              </div>
            </div>

            {/* Conversion Actions */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  try {
                    leadService.convertToContact(activeDrawerLead.id);
                    notify('success', 'Converted to Contact', `${activeDrawerLead.fullName} saved in Contacts.`);
                  } catch (err) {
                    notify('error', 'Conversion Error', (err as Error).message);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                <UserCheck className="h-3.5 w-3.5 text-[#0F2544]" />
                Convert to Contact
              </button>
              <button
                type="button"
                onClick={() => {
                  const ev = events.find((e) => e.id === activeDrawerLead.interestedEventId) || events[0];
                  setConvertConfig({
                    eventId: ev?.id || '',
                    category: 'Delegate',
                    ticketType: ev?.ticketTiers[0]?.name || 'Delegate Full Access',
                    ticketPrice: ev?.ticketTiers[0]?.price ?? 2950,
                    markPaid: true,
                  });
                  setConvertRegLead(activeDrawerLead);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
              >
                <ArrowRightCircle className="h-3.5 w-3.5" />
                Convert to Registration
              </button>
            </div>

            {/* Add Internal Note */}
            <form onSubmit={handleAddNote} className="space-y-2 border-t border-slate-200 pt-4">
              <label className="block text-xs font-semibold text-slate-800">
                Add Internal Note / Call Log
              </label>
              <textarea
                rows={2}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Log call summary, pricing discussed, or next follow-up..."
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Save Note
              </button>
            </form>

            {/* Timeline */}
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <h4 className="text-xs font-semibold text-slate-800">Lead Activity &amp; Notes Timeline</h4>
              {activeDrawerLead.notes && (
                <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                  <div className="text-[11px] text-slate-500 mb-1">Initial Lead Summary</div>
                  {activeDrawerLead.notes}
                </div>
              )}
              {activeDrawerLead.internalNotes.map((n) => (
                <div key={n.id} className="rounded border border-slate-200 bg-white p-3 text-xs">
                  <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                    <span className="font-medium text-slate-700">{n.authorName}</span>
                    <span className="tabular-nums">{formatDateTime(n.createdAt)}</span>
                  </div>
                  <p className="text-slate-800">{n.content}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </SlideDrawer>

      {/* Add / Edit Lead Modal */}
      <ModalDialog
        open={formOpen}
        title={editingLead ? `Edit Lead — ${editingLead.fullName}` : 'Add New Lead'}
        subtitle="Automatic duplicate detection checks email and phone numbers."
        onClose={() => {
          setFormOpen(false);
          onClearExternalTrigger?.();
        }}
      >
        <form onSubmit={handleSave} className="space-y-3.5">
          {duplicateWarning && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Duplicate detected: <strong>{duplicateWarning.fullName}</strong> ({duplicateWarning.email} ·{' '}
              {duplicateWarning.phone}) already exists in leads.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                required
                value={formState.fullName}
                onChange={(e) => setFormState({ ...formState, fullName: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
              <input
                value={formState.location}
                onChange={(e) => setFormState({ ...formState, location: e.target.value })}
                placeholder="City, State"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
              <input
                value={formState.industry}
                onChange={(e) => setFormState({ ...formState, industry: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lead Source</label>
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
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Interested Event</label>
              <select
                value={formState.interestedEventId}
                onChange={(e) => setFormState({ ...formState, interestedEventId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Lead Category</label>
              <select
                value={formState.category}
                onChange={(e) =>
                  setFormState({ ...formState, category: e.target.value as ContactCategory })
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {CONTACT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Assigned To</label>
              <select
                value={formState.assignedToUserId}
                onChange={(e) => setFormState({ ...formState, assignedToUserId: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={formState.status}
                onChange={(e) => setFormState({ ...formState, status: e.target.value as LeadStatus })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {LEAD_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
              <select
                value={formState.priority}
                onChange={(e) =>
                  setFormState({ ...formState, priority: e.target.value as LeadPriority })
                }
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              >
                {LEAD_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Follow-Up Date</label>
              <input
                type="date"
                value={formState.followUpDate}
                onChange={(e) => setFormState({ ...formState, followUpDate: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
            <textarea
              rows={2}
              value={formState.notes}
              onChange={(e) => setFormState({ ...formState, notes: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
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
              {editingLead ? 'Update Lead' : 'Save Lead'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Convert Lead to Registration Modal */}
      <ModalDialog
        open={Boolean(convertRegLead)}
        title={`Convert Lead to Registration — ${convertRegLead?.fullName || ''}`}
        onClose={() => setConvertRegLead(null)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleConvertReg} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Target Event</label>
            <select
              value={convertConfig.eventId}
              onChange={(e) => {
                const ev = events.find((item) => item.id === e.target.value);
                const tier = ev?.ticketTiers[0];
                setConvertConfig({
                  ...convertConfig,
                  eventId: e.target.value,
                  ticketType: tier?.name || 'Delegate Pass',
                  ticketPrice: tier?.price ?? 2500,
                });
              }}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
              <select
                value={convertConfig.category}
                onChange={(e) =>
                  setConvertConfig({ ...convertConfig, category: e.target.value as RegistrationCategory })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {REGISTRATION_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Ticket Price (INR)</label>
              <input
                type="number"
                min={0}
                value={convertConfig.ticketPrice}
                onChange={(e) =>
                  setConvertConfig({ ...convertConfig, ticketPrice: Number(e.target.value) })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={convertConfig.markPaid}
              onChange={(e) => setConvertConfig({ ...convertConfig, markPaid: e.target.checked })}
            />
            Confirm registration immediately and issue QR Ticket
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setConvertRegLead(null)}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white"
            >
              Convert &amp; Register
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* CSV Import Modal */}
      <ModalDialog
        open={importOpen}
        title="Bulk Import Leads (CSV)"
        subtitle="Automatically skips duplicate email or phone records."
        onClose={() => setImportOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const targetEventId = selectedEventId !== 'ALL' ? selectedEventId : events[0]?.id || '';
            const res = leadService.importCsv(csvInput, targetEventId);
            notify(
              'success',
              'Leads Imported',
              `Added ${res.imported} · Skipped ${res.skippedDuplicates} duplicates · ${res.invalid} invalid`
            );
            setImportOpen(false);
            setCsvInput('');
          }}
          className="space-y-3"
        >
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const r = new FileReader();
              r.onload = () => setCsvInput(String(r.result || ''));
              r.readAsText(file);
            }}
            className="text-xs"
          />
          <textarea
            rows={6}
            required
            value={csvInput}
            onChange={(e) => setCsvInput(e.target.value)}
            placeholder={`Full Name,Email,Phone,Company,Location,Lead Source\n<full name>,<email>,<phone>,<company>,<location>,<lead source>`}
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
              Import Leads
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Lead?"
        message={`Remove ${deleteTarget?.fullName} from your lead pipeline?`}
        confirmLabel="Delete Lead"
        destructive
        onConfirm={() => {
          if (deleteTarget) {
            leadService.delete(deleteTarget.id);
            notify('info', 'Lead Deleted', `${deleteTarget.fullName} removed.`);
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
