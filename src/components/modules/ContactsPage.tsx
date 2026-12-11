import React, { useMemo, useState } from 'react';
import { Download, Edit3, Plus, Search, Trash2, Upload } from 'lucide-react';
import { CONTACT_CATEGORIES, contactService } from '../../services/contactService';
import { formatDateTime } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { ContactCategory, ContactRecord } from '../../types/crm';
import {
  ConfirmDialog,
  EmptyState,
  ModalDialog,
  PaginationBar,
  SlideDrawer,
  StatusLabel,
  useToast,
} from '../ui/CrmUi';

export function ContactsPage({
  externalCreateTrigger,
  onClearExternalTrigger,
}: {
  externalCreateTrigger?: boolean;
  onClearExternalTrigger?: () => void;
}) {
  const { contacts, events } = useCrmStore();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [formOpen, setFormOpen] = useState(Boolean(externalCreateTrigger));
  const [editingContact, setEditingContact] = useState<ContactRecord | null>(null);
  const [drawerContactId, setDrawerContactId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ContactRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [csvInput, setCsvInput] = useState('');

  const [formState, setFormState] = useState({
    fullName: '',
    email: '',
    phone: '',
    whatsapp: '',
    company: '',
    designation: '',
    location: '',
    industry: '',
    category: 'Entrepreneurs' as ContactCategory,
    tagsText: '',
    notes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (categoryFilter !== 'ALL' && c.category !== categoryFilter) return false;
      if (q) {
        const hay = `${c.fullName} ${c.email} ${c.phone} ${c.company} ${c.location} ${c.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [contacts, categoryFilter, search]);

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);
  const history = drawerContactId ? contactService.getContactHistory(drawerContactId) : null;

  const openCreate = () => {
    setEditingContact(null);
    setFormState({
      fullName: '',
      email: '',
      phone: '',
      whatsapp: '',
      company: '',
      designation: '',
      location: '',
      industry: '',
      category: 'Entrepreneurs',
      tagsText: '',
      notes: '',
    });
    setFormOpen(true);
  };

  const openEdit = (c: ContactRecord) => {
    setEditingContact(c);
    setFormState({
      fullName: c.fullName,
      email: c.email,
      phone: c.phone,
      whatsapp: c.whatsapp,
      company: c.company,
      designation: c.designation,
      location: c.location,
      industry: c.industry,
      category: c.category,
      tagsText: c.tags.join(', '),
      notes: c.notes,
    });
    setFormOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const tags = formState.tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    try {
      if (editingContact) {
        contactService.update(editingContact.id, {
          ...formState,
          tags,
        });
        notify('success', 'Contact Updated', `${formState.fullName} updated.`);
      } else {
        contactService.create({
          fullName: formState.fullName,
          email: formState.email,
          phone: formState.phone,
          whatsapp: formState.whatsapp || formState.phone,
          company: formState.company,
          designation: formState.designation,
          location: formState.location,
          industry: formState.industry,
          category: formState.category,
          tags,
          previousEventIds: [],
          notes: formState.notes,
        });
        notify('success', 'Contact Created', `${formState.fullName} added to database.`);
      }
      setFormOpen(false);
      onClearExternalTrigger?.();
    } catch (err) {
      notify('error', 'Duplicate / Save Error', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">Centralized Contacts</h2>
          <p className="text-xs text-slate-500">
            Unified directory of entrepreneurs, speakers, sponsors, media, and VIP stakeholders.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            onClick={() => contactService.exportCsv(filtered)}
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
            Add Contact
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="sm:col-span-2 relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search contacts by name, company, tag, email, or city..."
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
          <option value="ALL">All Contact Categories</option>
          {CONTACT_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No contacts found"
          description="Add a contact or import a CSV sheet to build your central database."
          actionLabel="Add Contact"
          onAction={openCreate}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Contact</th>
                  <th className="px-4 py-3 font-medium">Company &amp; Role</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium">Location</th>
                  <th className="px-4 py-3 font-medium">Tags</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => setDrawerContactId(c.id)}
                        className="font-semibold text-[#0F2544] hover:underline text-left"
                      >
                        {c.fullName}
                      </button>
                      <div className="text-[11px] text-slate-500">
                        {c.email} · {c.phone}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">{c.company || '—'}</div>
                      <div className="text-[11px] text-slate-500">{c.designation || c.industry}</div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusLabel tone="brand" label={c.category} />
                    </td>
                    <td className="px-4 py-3 text-slate-600">{c.location || '—'}</td>
                    <td className="px-4 py-3 text-[11px] text-slate-500">
                      {c.tags.length > 0 ? c.tags.join(' · ') : '—'}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                      <button
                        type="button"
                        onClick={() => setDrawerContactId(c.id)}
                        className="rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        History
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        className="rounded p-1.5 text-slate-600 hover:bg-slate-100 align-middle"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(c)}
                        className="rounded p-1.5 text-red-600 hover:bg-red-50 align-middle"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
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

      {/* Contact History Drawer */}
      <SlideDrawer
        open={Boolean(history)}
        title={history?.contact.fullName || ''}
        subtitle={`${history?.contact.category || ''} · ${history?.contact.company || ''}`}
        onClose={() => setDrawerContactId(null)}
      >
        {history && (
          <div className="space-y-6 text-xs">
            <div className="grid grid-cols-2 gap-3 border-b border-slate-200 pb-4">
              <div>
                <span className="text-slate-500">Email</span>
                <div className="font-medium text-slate-900 mt-0.5">{history.contact.email}</div>
              </div>
              <div>
                <span className="text-slate-500">Phone / WhatsApp</span>
                <div className="font-medium text-slate-900 mt-0.5">{history.contact.phone}</div>
              </div>
              <div>
                <span className="text-slate-500">Location</span>
                <div className="font-medium text-slate-900 mt-0.5">{history.contact.location || '—'}</div>
              </div>
              <div>
                <span className="text-slate-500">Industry</span>
                <div className="font-medium text-slate-900 mt-0.5">{history.contact.industry || '—'}</div>
              </div>
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-2">
                Event Registrations ({history.registrations.length})
              </h4>
              {history.registrations.length === 0 ? (
                <p className="text-slate-400">No registrations yet.</p>
              ) : (
                <div className="space-y-2">
                  {history.registrations.map((r) => (
                    <div key={r.id} className="rounded border border-slate-200 p-3 flex justify-between">
                      <div>
                        <div className="font-medium text-slate-900">
                          {events.find((e) => e.id === r.eventId)?.name || r.eventId}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {r.registrationNumber} · {r.category}
                        </div>
                      </div>
                      <StatusLabel
                        tone={r.registrationStatus === 'Confirmed' ? 'success' : 'warning'}
                        label={r.registrationStatus}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="font-semibold text-slate-900 mb-2">
                Communication History ({history.messages.length})
              </h4>
              {history.messages.length === 0 ? (
                <p className="text-slate-400">No messages recorded for this contact.</p>
              ) : (
                <div className="space-y-2">
                  {history.messages.map((m) => (
                    <div key={m.id} className="rounded border border-slate-200 p-3">
                      <div className="flex justify-between text-[11px] text-slate-500 mb-1">
                        <span>
                          {m.channel} · {m.type}
                        </span>
                        <span className="tabular-nums">{formatDateTime(m.createdAt)}</span>
                      </div>
                      <p className="text-slate-800">{m.body}</p>
                      <div className="mt-1 text-[11px] text-slate-500">Status: {m.status}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </SlideDrawer>

      {/* Create / Edit Contact Modal */}
      <ModalDialog
        open={formOpen}
        title={editingContact ? `Edit Contact — ${editingContact.fullName}` : 'Add New Contact'}
        subtitle="Duplicate email or phone records are prevented automatically."
        onClose={() => {
          setFormOpen(false);
          onClearExternalTrigger?.();
        }}
      >
        <form onSubmit={handleSave} className="space-y-3.5">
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
              <select
                value={formState.category}
                onChange={(e) =>
                  setFormState({ ...formState, category: e.target.value as ContactCategory })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                {CONTACT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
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

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Tags (comma separated)
            </label>
            <input
              value={formState.tagsText}
              onChange={(e) => setFormState({ ...formState, tagsText: e.target.value })}
              placeholder="Keynote, Investor, D2C"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            />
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
              className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white"
            >
              {editingContact ? 'Update Contact' : 'Save Contact'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* CSV Import */}
      <ModalDialog
        open={importOpen}
        title="Import Contacts (CSV)"
        subtitle="Existing contacts matched by email or phone will be merged cleanly."
        onClose={() => setImportOpen(false)}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const res = contactService.importCsv(csvInput);
            notify(
              'success',
              'Contacts Imported',
              `Added ${res.imported} · Merged ${res.merged} · Skipped ${res.skipped}`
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
              const f = e.target.files?.[0];
              if (!f) return;
              const r = new FileReader();
              r.onload = () => setCsvInput(String(r.result || ''));
              r.readAsText(f);
            }}
            className="text-xs"
          />
          <textarea
            rows={6}
            required
            value={csvInput}
            onChange={(e) => setCsvInput(e.target.value)}
            placeholder={`Full Name,Email,Phone,Company,Category,Tags\nSaritha Menon,saritha@venture.in,+919847099887,VentureScale,Speakers,Keynote;SaaS`}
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
              Import Contacts
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Contact?"
        message={`Remove ${deleteTarget?.fullName} from the central contacts database?`}
        confirmLabel="Delete Contact"
        destructive
        onConfirm={() => {
          if (deleteTarget) {
            contactService.delete(deleteTarget.id);
            notify('info', 'Contact Deleted', `${deleteTarget.fullName} removed.`);
          }
          setDeleteTarget(null);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
