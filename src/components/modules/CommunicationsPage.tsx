import { useMemo, useState } from 'react';
import { Mail, MessageSquare, Search } from 'lucide-react';
import { formatDateTime } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { MessageRecord } from '../../types/crm';
import { EmptyState, ModalDialog, PaginationBar, StatusLabel } from '../ui/CrmUi';

export function CommunicationsPage({ selectedEventId }: { selectedEventId: string }) {
  const { messages } = useCrmStore();
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const [selectedMsg, setSelectedMsg] = useState<MessageRecord | null>(null);
  const pageSize = 10;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return messages.filter((m) => {
      if (selectedEventId !== 'ALL' && m.eventId && m.eventId !== selectedEventId) return false;
      if (channelFilter !== 'ALL' && m.channel !== channelFilter) return false;
      if (statusFilter !== 'ALL' && m.status !== statusFilter) return false;
      if (q) {
        const hay = `${m.recipientName} ${m.recipientAddress} ${m.type} ${m.body}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [messages, selectedEventId, channelFilter, statusFilter, search]);

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 font-display">
          Communications &amp; Delivery Log
        </h2>
        <p className="text-xs text-slate-500">
          Centralized audit log of registration confirmations, QR ticket dispatches, WhatsApp alerts,
          and campaigns. Delivery is marked Confirmed only upon provider webhook verification.
        </p>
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
            placeholder="Search recipient, email, phone, or message..."
            className="w-full rounded-md border border-slate-200 pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          value={channelFilter}
          onChange={(e) => {
            setChannelFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs"
        >
          <option value="ALL">All Channels</option>
          <option value="Email">Email</option>
          <option value="WhatsApp">WhatsApp</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs"
        >
          <option value="ALL">All Delivery States</option>
          <option value="Delivered">Delivered</option>
          <option value="Sent">Sent</option>
          <option value="Pending Provider">Pending Provider</option>
          <option value="Queued">Queued</option>
          <option value="Failed">Failed</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No communication logs yet"
          description="Send a digital QR ticket or launch a campaign to populate this centralized message timeline."
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Channel</th>
                  <th className="px-4 py-3 font-medium">Recipient</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Delivery Status</th>
                  <th className="px-4 py-3 font-medium">Timestamp</th>
                  <th className="px-4 py-3 font-medium text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                        {m.channel === 'Email' ? (
                          <Mail className="h-3.5 w-3.5 text-[#0F2544]" />
                        ) : (
                          <MessageSquare className="h-3.5 w-3.5 text-emerald-700" />
                        )}
                        {m.channel}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{m.recipientName}</div>
                      <div className="text-[11px] text-slate-500">{m.recipientAddress}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{m.type}</td>
                    <td className="px-4 py-3">
                      <StatusLabel
                        tone={
                          m.status === 'Delivered'
                            ? 'success'
                            : m.status === 'Sent'
                              ? 'brand'
                              : m.status === 'Failed'
                                ? 'danger'
                                : 'warning'
                        }
                        label={m.status}
                      />
                    </td>
                    <td className="px-4 py-3 text-slate-500 tabular-nums whitespace-nowrap">
                      {formatDateTime(m.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedMsg(m)}
                        className="rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        View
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

      <ModalDialog
        open={Boolean(selectedMsg)}
        title={selectedMsg?.type || 'Message Payload'}
        subtitle={`${selectedMsg?.channel} -> ${selectedMsg?.recipientAddress}`}
        onClose={() => setSelectedMsg(null)}
        maxWidth="max-w-lg"
      >
        {selectedMsg && (
          <div className="space-y-3 text-xs">
            {selectedMsg.subject && (
              <div>
                <span className="text-slate-500">Subject: </span>
                <strong className="text-slate-900">{selectedMsg.subject}</strong>
              </div>
            )}
            <div className="rounded border border-slate-200 bg-slate-50 p-3.5 text-slate-800 whitespace-pre-wrap">
              {selectedMsg.body}
            </div>
            <div className="rounded border border-slate-200 p-3 space-y-1">
              <div>
                <span className="text-slate-500">Delivery State: </span>
                <strong>{selectedMsg.status}</strong>
              </div>
              <div className="text-slate-600">{selectedMsg.providerResponseNote}</div>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
