import { useEffect, useState } from 'react';
import { Download, Mail, MessageSquare, RefreshCw } from 'lucide-react';
import { isTicketEligible, ticketService } from '../../services/ticketService';
import { backendGateway } from '../../services/backendGateway';
import { formatShortDate } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { ConfirmDialog, ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';

export function DigitalTicketModal({
  registrationId,
  onClose,
}: {
  registrationId: string | null;
  onClose: () => void;
}) {
  const { registrations, events, tickets } = useCrmStore();
  const { notify } = useToast();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [confirmRegen, setConfirmRegen] = useState(false);

  const reg = registrations.find((r) => r.id === registrationId);
  const event = events.find((e) => e.id === reg?.eventId);
  const ticket = tickets.find((t) => t.registrationId === registrationId && t.status !== 'Revoked');

  useEffect(() => {
    let active = true;
    if (!reg || !ticket) {
      setQrDataUrl('');
      return;
    }
    ticketService.renderQrDataUrl(ticket.qrToken, 260).then((url) => {
      if (active) setQrDataUrl(url);
    });
    return () => {
      active = false;
    };
  }, [reg?.id, reg?.registrationStatus, ticket?.qrToken]);

  if (!registrationId || !reg) return null;

  const handleDownloadPdf = async () => {
    try {
      await ticketService.downloadTicketPdf(reg.id);
      notify('success', 'PDF Ticket Downloaded', `${reg.registrationNumber}_Ticket.pdf saved.`);
    } catch (err) {
      notify('error', 'Download Failed', (err as Error).message);
    }
  };

  const handleIssue = async () => {
    try {
      await backendGateway.issueTicket(reg.id);
      notify('success', 'QR Ticket Issued', reg.registrationNumber);
    } catch (err) {
      notify('error', 'Ticket Not Issued', (err as Error).message);
    }
  };

  const handleDispatch = async (channel: 'Email' | 'WhatsApp') => {
    try {
      const msg = await backendGateway.sendTicket(reg.id, channel);
      notify(
        msg.status === 'Sent' || msg.status === 'Delivered' ? 'success' : msg.status === 'Failed' ? 'error' : 'info',
        msg.status === 'Sent' || msg.status === 'Delivered'
          ? `Ticket accepted by ${channel} provider`
          : msg.status === 'Failed'
            ? `${channel} send failed`
            : `Ticket queued for ${channel}`,
        msg.providerResponseNote
      );
    } catch (err) {
      notify('error', `${channel} Dispatch Failed`, (err as Error).message);
    }
  };

  const handleRegenerate = async () => {
    try {
      await backendGateway.regenerateTicket(reg.id);
      setConfirmRegen(false);
      notify('success', 'QR Ticket Regenerated', 'New QR issued. The previous QR no longer works.');
    } catch (err) {
      setConfirmRegen(false);
      notify('error', 'Regeneration Blocked', (err as Error).message);
    }
  };

  return (
    <>
      <ModalDialog
        open={Boolean(registrationId)}
        title="Digital Event Ticket"
        subtitle={`${reg.registrationNumber} · ${event?.name || 'ShePower Event'}`}
        onClose={onClose}
        maxWidth="max-w-lg"
      >
        {reg.registrationStatus !== 'Confirmed' ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Digital QR tickets are issued once the registration is <strong>Confirmed</strong>. Current
            status: <strong>{reg.registrationStatus}</strong>.
          </div>
        ) : (
          <div className="space-y-5">
            {/* Ticket Card */}
            <div className="rounded-lg border border-slate-200 overflow-hidden bg-white">
              <div className="bg-[#0F2544] px-5 py-4 text-white flex items-center justify-between border-b-2 border-[#B4235A]">
                <div>
                  <div className="font-display text-sm font-bold tracking-tight">SHEPOWER 360</div>
                  <div className="text-[11px] text-slate-300">Channeliam Official Event Pass</div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-xs font-semibold tabular-nums">
                    {reg.registrationNumber}
                  </div>
                  <div className="text-[11px] text-rose-200">{reg.category}</div>
                </div>
              </div>

              <div className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                <div className="sm:col-span-7 space-y-2.5">
                  <div>
                    <div className="text-[11px] text-slate-500">Event</div>
                    <div className="text-sm font-semibold text-slate-900">{event?.name}</div>
                    <div className="text-xs text-slate-600">
                      {formatShortDate(event?.startDate || '')} · {event?.startTime}
                    </div>
                    <div className="text-xs text-slate-500">
                      {event?.venue}, {event?.city}
                    </div>
                  </div>

                  <div className="border-t border-slate-100 pt-2.5">
                    <div className="text-[11px] text-slate-500">Attendee</div>
                    <div className="text-sm font-semibold text-slate-900">{reg.fullName}</div>
                    <div className="text-xs text-slate-600">
                      {[reg.designation, reg.company].filter(Boolean).join(' · ') || 'Registered Delegate'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <StatusLabel
                      tone={
                        ticket?.status === 'Used'
                          ? 'brand'
                          : ticket?.status === 'Active'
                            ? 'success'
                            : 'danger'
                      }
                      label={`Ticket: ${ticket?.status || 'Active'}`}
                    />
                    <StatusLabel
                      tone={reg.paymentStatus === 'Paid' || reg.paymentStatus === 'Complimentary' ? 'success' : 'warning'}
                      label={reg.paymentStatus}
                    />
                  </div>
                </div>

                <div className="sm:col-span-5 flex flex-col items-center justify-center border-t sm:border-t-0 sm:border-l border-slate-100 pt-4 sm:pt-0 sm:pl-4">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt={`QR ticket for ${reg.registrationNumber}`}
                      className="h-36 w-36 rounded border border-slate-200 p-1 bg-white"
                    />
                  ) : (
                    <div className="h-36 w-36 rounded border border-slate-200 bg-slate-50 flex flex-col items-center justify-center gap-2 p-2 text-center text-[11px] text-slate-500">
                      {ticket ? (
                        'Generating QR...'
                      ) : isTicketEligible(reg) ? (
                        <button
                          type="button"
                          onClick={() => void handleIssue()}
                          className="rounded bg-[#0F2544] px-2.5 py-1.5 text-[11px] font-medium text-white"
                        >
                          Issue QR Ticket
                        </button>
                      ) : (
                        `No ticket: registration ${reg.registrationStatus}, payment ${reg.paymentStatus}.`
                      )}
                    </div>
                  )}
                  <div className="mt-2 font-mono text-[11px] font-medium text-slate-700 tabular-nums">
                    {ticket?.qrToken}
                  </div>
                  <div className="text-[10px] text-slate-400">Opaque security token (zero PII)</div>
                </div>
              </div>
            </div>

            {/* Ticket Actions */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={handleDownloadPdf}
                className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0F2544] px-3 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
              >
                <Download className="h-3.5 w-3.5" />
                PDF Ticket
              </button>
              <button
                type="button"
                onClick={() => handleDispatch('Email')}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Mail className="h-3.5 w-3.5" />
                Send Email
              </button>
              <button
                type="button"
                onClick={() => handleDispatch('WhatsApp')}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                WhatsApp
              </button>
              <button
                type="button"
                disabled={reg.checkedIn}
                onClick={() => setConfirmRegen(true)}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Regenerate
              </button>
            </div>
          </div>
        )}
      </ModalDialog>

      <ConfirmDialog
        open={confirmRegen}
        title="Regenerate QR Ticket?"
        message="This immediately invalidates the previous QR code and issues a new security token. Any previously printed badge will stop scanning."
        confirmLabel="Regenerate QR"
        destructive
        onConfirm={handleRegenerate}
        onCancel={() => setConfirmRegen(false)}
      />
    </>
  );
}
