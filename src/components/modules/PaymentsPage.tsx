import { backendGateway } from '../../services/backendGateway';
import React, { useMemo, useState } from 'react';
import { Download, Plus, RotateCcw, Search, ShieldCheck } from 'lucide-react';
import { paymentService } from '../../services/paymentService';
import { formatINR, formatShortDate } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { PaymentMethod, PaymentRecord, PaymentStatus } from '../../types/crm';
import {
  ConfirmDialog,
  EmptyState,
  ModalDialog,
  PaginationBar,
  StatusLabel,
  useToast,
} from '../ui/CrmUi';

export function PaymentsPage({ selectedEventId }: { selectedEventId: string }) {
  const { payments, registrations, events } = useCrmStore();
  const { notify } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const [recordOpen, setRecordOpen] = useState(false);
  const [refundTarget, setRefundTarget] = useState<PaymentRecord | null>(null);

  const [formState, setFormState] = useState({
    registrationId: registrations[0]?.id || '',
    amount: 2950,
    method: 'Razorpay UPI' as PaymentMethod,
    gatewayReference: '',
    status: 'Paid' as PaymentStatus,
    notes: '',
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (selectedEventId !== 'ALL' && p.eventId !== selectedEventId) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (q) {
        const hay = `${p.transactionId} ${p.registrationNumber} ${p.attendeeName} ${p.gatewayReference}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [payments, selectedEventId, statusFilter, search]);

  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);

  const totalCollected = filtered
    .filter((p) => p.status === 'Paid')
    .reduce((s, p) => s + p.amount, 0);
  const totalRefunded = filtered
    .filter((p) => p.status === 'Refunded')
    .reduce((s, p) => s + p.amount, 0);
  const failedCount = filtered.filter((p) => p.status === 'Failed').length;

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.registrationId) {
      notify('error', 'Registration Required', 'Choose the registration this payment belongs to.');
      return;
    }
    if (!(formState.amount >= 0)) {
      notify('error', 'Invalid Amount', 'Amount must be zero or more.');
      return;
    }
    try {
      const rec = await backendGateway.recordManualPayment(formState);
      notify(
        'success',
        'Payment Recorded',
        `${rec.transactionId} (${formatINR(rec.amount)}) saved for ${rec.registrationNumber}.`
      );
      setRecordOpen(false);
    } catch (err) {
      notify('error', 'Failed to Record Payment', (err as Error).message);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Payments &amp; Revenue Ledger
          </h2>
          <p className="text-xs text-slate-500">
            Track Razorpay checkouts, UPI/bank transfers, complimentary passes, and refunds with
            backend verification status.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => paymentService.exportCsv(filtered)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export Transactions
          </button>
          <button
            type="button"
            onClick={() => {
              const firstPending = registrations.find((r) => r.paymentStatus !== 'Paid') || registrations[0];
              setFormState({
                registrationId: firstPending?.id || '',
                amount: firstPending?.ticketPrice ?? 2950,
                method: 'Razorpay UPI',
                gatewayReference: '',
                status: 'Paid',
                notes: '',
              });
              setRecordOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
          >
            <Plus className="h-3.5 w-3.5" />
            Record Payment / Comp
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Verified Paid Revenue</div>
          <div className="mt-1 font-display text-xl font-bold text-[#0F2544] tabular-nums">
            {formatINR(totalCollected)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Refunded Volume</div>
          <div className="mt-1 font-display text-xl font-bold text-slate-900 tabular-nums">
            {formatINR(totalRefunded)}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Failed / Retry Needed</div>
          <div className="mt-1 font-display text-xl font-bold text-red-600 tabular-nums">
            {failedCount} transactions
          </div>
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
            placeholder="Search transaction ID, registration ID, attendee, or gateway reference..."
            className="w-full rounded-md border border-slate-200 pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setPage(1);
          }}
          className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs"
        >
          <option value="ALL">All Payment Statuses</option>
          {(['Paid', 'Pending', 'Failed', 'Complimentary', 'Refunded'] as PaymentStatus[]).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No payment transactions found"
          description="Record a manual payment or verify incoming Razorpay checkouts."
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Transaction ID</th>
                  <th className="px-4 py-3 font-medium">Reg ID &amp; Attendee</th>
                  <th className="px-4 py-3 font-medium">Event</th>
                  <th className="px-4 py-3 font-medium text-right">Amount</th>
                  <th className="px-4 py-3 font-medium">Method &amp; Ref</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paged.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono text-slate-800 tabular-nums whitespace-nowrap">
                      <div>{p.transactionId}</div>
                      <div className="text-[10px] text-slate-400">{formatShortDate(p.paymentDate)}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{p.attendeeName}</div>
                      <div className="font-mono text-[11px] text-slate-500">{p.registrationNumber}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {events.find((e) => e.id === p.eventId)?.name || p.eventId}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {formatINR(p.amount)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-slate-800">{p.method}</div>
                      <div className="font-mono text-[11px] text-slate-400 flex items-center gap-1">
                        {p.verifiedByBackend && <ShieldCheck className="h-3 w-3 text-emerald-600" />}
                        {p.gatewayReference}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <StatusLabel
                        tone={
                          p.status === 'Paid' || p.status === 'Complimentary'
                            ? 'success'
                            : p.status === 'Failed' || p.status === 'Refunded'
                              ? 'danger'
                              : 'warning'
                        }
                        label={p.status}
                      />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {p.status === 'Paid' && (
                        <button
                          type="button"
                          onClick={() => setRefundTarget(p)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Refund
                        </button>
                      )}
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

      {/* Record Payment Modal */}
      <ModalDialog
        open={recordOpen}
        title="Record Payment or Complimentary Pass"
        subtitle="Automatically confirms registration and issues a QR ticket when marked Paid or Complimentary."
        onClose={() => setRecordOpen(false)}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Registration *</label>
            <select
              required
              value={formState.registrationId}
              onChange={(e) => {
                const reg = registrations.find((r) => r.id === e.target.value);
                setFormState({
                  ...formState,
                  registrationId: e.target.value,
                  amount: reg?.ticketPrice ?? formState.amount,
                });
              }}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
            >
              {registrations.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.registrationNumber} — {r.fullName} ({r.paymentStatus})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Amount (INR) *</label>
              <input
                type="number"
                min={0}
                required
                value={formState.amount}
                onChange={(e) => setFormState({ ...formState, amount: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
              <select
                value={formState.method}
                onChange={(e) =>
                  setFormState({ ...formState, method: e.target.value as PaymentMethod })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="Razorpay UPI">Razorpay UPI</option>
                <option value="Razorpay Card">Razorpay Card</option>
                <option value="Razorpay Netbanking">Razorpay Netbanking</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cash">Cash</option>
                <option value="Complimentary">Complimentary</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={formState.status}
                onChange={(e) =>
                  setFormState({ ...formState, status: e.target.value as PaymentStatus })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="Paid">Paid</option>
                <option value="Complimentary">Complimentary</option>
                <option value="Pending">Pending</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Gateway Reference</label>
              <input
                value={formState.gatewayReference}
                onChange={(e) => setFormState({ ...formState, gatewayReference: e.target.value })}
                placeholder="pay_PRz... / UTR number"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setRecordOpen(false)}
              className="rounded-md border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white"
            >
              Save Payment
            </button>
          </div>
        </form>
      </ModalDialog>

      <ConfirmDialog
        open={Boolean(refundTarget)}
        title="Process Refund?"
        message={`Mark ${refundTarget?.transactionId} (${formatINR(refundTarget?.amount || 0)}) as Refunded? This will also cancel the registration and revoke its QR ticket.`}
        confirmLabel="Confirm Refund"
        destructive
        onConfirm={async () => {
          const target = refundTarget;
          setRefundTarget(null);
          if (!target) return;
          try {
            await backendGateway.refundPayment(target.id, 'Refunded via Finance Ledger');
            notify('info', 'Refund Recorded', `${target.transactionId} marked Refunded. Issue the money back in the Razorpay dashboard if not already done.`);
          } catch (err) {
            notify('error', 'Refund Failed', (err as Error).message);
          }
        }}
        onCancel={() => setRefundTarget(null)}
      />
    </div>
  );
}
