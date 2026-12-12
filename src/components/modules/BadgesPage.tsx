import { useEffect, useMemo, useState } from 'react';
import { Download, Printer, Search } from 'lucide-react';
import { badgeService } from '../../services/badgeService';
import { formatDateTime } from '../../services/csvUtils';
import { REGISTRATION_CATEGORIES } from '../../services/registrationService';
import { ticketService } from '../../services/ticketService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { authService } from '../../services/authService';
import { backendGateway } from '../../services/backendGateway';
import { printService } from '../../services/printService';
import { BadgePaperSize, RegistrationCategory, RegistrationRecord } from '../../types/crm';
import { ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';

export function BadgesPage({ selectedEventId }: { selectedEventId: string }) {
  const { registrations, events, badgeTemplates, badgeLogs, tickets } = useCrmStore();
  const { notify } = useToast();

  const [activeCategory, setActiveCategory] = useState<RegistrationCategory>('Delegate');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [previewQrUrl, setPreviewQrUrl] = useState<string>('');
  const [paperSize, setPaperSize] = useState<BadgePaperSize>(() => printService.getConfig().paperSize);
  const printedRegIds = useMemo(
    () => new Set(badgeLogs.filter((l) => l.printStatus !== 'Failed').map((l) => l.registrationId)),
    [badgeLogs]
  );
  const [previewRegId, setPreviewRegId] = useState<string>('');

  const activeTemplate = useMemo(
    () =>
      badgeTemplates.find((t) => t.category === activeCategory) ||
      badgeService.getTemplateForCategory(activeCategory),
    [badgeTemplates, activeCategory]
  );

  const confirmedRegs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registrations.filter((r) => {
      if (r.registrationStatus !== 'Confirmed') return false;
      if (selectedEventId !== 'ALL' && r.eventId !== selectedEventId) return false;
      if (q) {
        return `${r.registrationNumber} ${r.fullName} ${r.company} ${r.category}`
          .toLowerCase()
          .includes(q);
      }
      return true;
    });
  }, [registrations, selectedEventId, search]);

  const previewReg =
    confirmedRegs.find((r) => r.id === previewRegId) ||
    confirmedRegs.find((r) => r.category === activeCategory) ||
    confirmedRegs[0];

  const previewEvent = events.find((e) => e.id === previewReg?.eventId) || events[0];

  useEffect(() => {
    let mounted = true;
    const token =
      (previewReg &&
        tickets.find((t) => t.registrationId === previewReg.id && t.status !== 'Revoked')?.qrToken) ||
      'SP360-SP27-PREVIEW';
    ticketService.renderQrDataUrl(token, 260).then((url) => {
      if (mounted) setPreviewQrUrl(url);
    });
    return () => {
      mounted = false;
    };
  }, [previewReg?.id, tickets]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleDownloadPdf = async (targetRegs = confirmedRegs.filter((r) => selectedIds.includes(r.id))) => {
    const finalRegs = targetRegs.length > 0 ? targetRegs : previewReg ? [previewReg] : [];
    if (finalRegs.length === 0) {
      notify('error', 'No Attendees Selected', 'Confirm an attendee registration first.');
      return;
    }
    try {
      await badgeService.generateBadgesPdf(finalRegs, paperSize);
      notify(
        'success',
        'Badges PDF Generated',
        `Exported ${finalRegs.length} badge(s) in ${paperSize} layout.`
      );
    } catch (err) {
      notify('error', 'Badge Export Failed', (err as Error).message);
    }
  };

  const [reprintPending, setReprintPending] = useState<RegistrationRecord[] | null>(null);
  const [reprintReason, setReprintReason] = useState('');
  const [printing, setPrinting] = useState(false);
  const canReprint = authService.hasPermission('reprint_badges');

  const selectedForPrint = () =>
    selectedIds.length > 0
      ? confirmedRegs.filter((r) => selectedIds.includes(r.id))
      : previewReg
        ? [previewReg]
        : [];

  const runPrint = async (regs: RegistrationRecord[], reason?: string) => {
    setPrinting(true);
    try {
      const station = printService.getConfig();
      const result = await printService.printBadges(regs, { paperSize });
      let recorded = 0;
      for (const r of regs) {
        try {
          await backendGateway.recordBadgePrint({
            registrationId: r.id,
            status: result.status,
            method: result.method,
            stationId: station.stationId,
            reprintReason: reason,
            failureReason: result.error,
          });
          recorded++;
        } catch (err) {
          notify('error', `Print not recorded for ${r.registrationNumber}`, (err as Error).message);
        }
      }
      if (result.status === 'Failed') {
        notify('error', 'Print Failed', result.error || 'Printer did not accept the job.');
      } else {
        notify(
          'success',
          result.status === 'Printed' ? 'Badges Printed' : 'Sent to Print Dialog',
          `${recorded} badge(s) ${result.status === 'Printed' ? 'printed by print agent' : 'sent to the browser print dialog'}.`
        );
      }
    } catch (err) {
      notify('error', 'Print Failed', (err as Error).message);
    } finally {
      setPrinting(false);
    }
  };

  const handlePrintBrowser = () => {
    const finalRegs = selectedForPrint();
    if (finalRegs.length === 0) {
      notify('error', 'Nothing to Print', 'Select at least one confirmed attendee.');
      return;
    }
    const already = finalRegs.filter((r) => printedRegIds.has(r.id));
    if (already.length > 0) {
      if (!canReprint) {
        notify(
          'error',
          'Already Printed',
          `${already.length} badge(s) were already printed. Ask a Registration Team member or Admin to authorise a reprint.`
        );
        return;
      }
      setReprintReason('');
      setReprintPending(finalRegs);
      return;
    }
    void runPrint(finalRegs);
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Badge Studio &amp; Lanyard Printing
          </h2>
          <p className="text-xs text-slate-500">
            Customize templates for all 8 attendee roles and generate individual or A4 4-up printable
            PDF badges.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Badge paper layout"
            value={paperSize}
            onChange={(e) => setPaperSize(e.target.value as BadgePaperSize)}
            className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800"
          >
            <option value="A6">A6 Lanyard (105 × 148mm)</option>
            <option value="4x6">Thermal 4 × 6 inch</option>
            <option value="CR80">Lanyard Card (89 × 127mm)</option>
            <option value="A4_4UP">A4 Sheet (4 Badges per page)</option>
          </select>
          <button
            type="button"
            onClick={handlePrintBrowser}
            disabled={printing}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Printer className="h-3.5 w-3.5" />
            {printing ? 'Printing…' : 'Print Badges'}
          </button>
          <button
            type="button"
            onClick={() => handleDownloadPdf()}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
          >
            <Download className="h-3.5 w-3.5" />
            Download PDF ({selectedIds.length > 0 ? selectedIds.length : previewReg ? 1 : 0})
          </button>
        </div>
      </div>

      <div className="no-print grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Template Designer */}
        <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 font-display">
            Template Designer
          </h3>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Badge Category
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              {REGISTRATION_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(cat)}
                  className={`rounded px-2.5 py-1.5 text-xs font-medium text-left border transition-colors ${
                    activeCategory === cat
                      ? 'border-[#0F2544] bg-[#0F2544] text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Header Navy</label>
              <input
                type="color"
                value={activeTemplate.headerBg}
                onChange={(e) =>
                  badgeService.updateTemplate(activeTemplate.id, { headerBg: e.target.value })
                }
                className="h-9 w-full rounded border border-slate-200 cursor-pointer"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Role Strip</label>
              <input
                type="color"
                value={activeTemplate.accentColor}
                onChange={(e) =>
                  badgeService.updateTemplate(activeTemplate.id, { accentColor: e.target.value })
                }
                className="h-9 w-full rounded border border-slate-200 cursor-pointer"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Category Banner Text</label>
            <input
              value={activeTemplate.labelText}
              onChange={(e) =>
                badgeService.updateTemplate(activeTemplate.id, { labelText: e.target.value })
              }
              className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold"
            />
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100 text-xs text-slate-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={activeTemplate.showCompany}
                onChange={(e) =>
                  badgeService.updateTemplate(activeTemplate.id, { showCompany: e.target.checked })
                }
              />
              Display Company Name
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={activeTemplate.showDesignation}
                onChange={(e) =>
                  badgeService.updateTemplate(activeTemplate.id, {
                    showDesignation: e.target.checked,
                  })
                }
              />
              Display Designation
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={activeTemplate.showEventLogo}
                onChange={(e) =>
                  badgeService.updateTemplate(activeTemplate.id, { showEventLogo: e.target.checked })
                }
              />
              Display Event Title &amp; Brand
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={activeTemplate.showLanyardHole}
                onChange={(e) =>
                  badgeService.updateTemplate(activeTemplate.id, {
                    showLanyardHole: e.target.checked,
                  })
                }
              />
              Show Lanyard Punch Guide
            </label>
          </div>
        </div>

        {/* Live Badge Preview */}
        <div className="lg:col-span-4 flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-100/70 p-6">
          <div className="w-[270px] rounded-md border border-slate-300 bg-white shadow-md overflow-hidden flex flex-col">
            {activeTemplate.showLanyardHole && (
              <div className="py-2 flex justify-center bg-white">
                <div className="h-2.5 w-12 rounded-full border border-slate-300 bg-slate-100" />
              </div>
            )}

            <div
              className="px-4 py-3 text-white"
              style={{ backgroundColor: activeTemplate.headerBg }}
            >
              <div className="font-display text-xs font-bold tracking-wide">SHEPOWER 360</div>
              {activeTemplate.showEventLogo && (
                <div className="text-[11px] text-white/80 truncate">
                  {previewEvent?.name || 'ShePower Summit 2027'}
                </div>
              )}
            </div>

            <div className="p-5 flex-1 flex flex-col items-center text-center justify-between space-y-4">
              <div className="space-y-1">
                <div className="font-display text-lg font-bold text-slate-900 leading-tight">
                  {previewReg?.fullName || 'Lakshmi Pillai'}
                </div>
                {activeTemplate.showDesignation && (
                  <div className="text-xs text-slate-600">
                    {previewReg?.designation || 'Founder & CEO'}
                  </div>
                )}
                {activeTemplate.showCompany && (
                  <div className="text-xs font-semibold text-slate-800">
                    {previewReg?.company || 'Kerala Botanicals Pvt Ltd'}
                  </div>
                )}
              </div>

              <div className="flex flex-col items-center">
                {previewQrUrl && (
                  <img
                    src={previewQrUrl}
                    alt="Badge QR Code"
                    className="h-32 w-32 border border-slate-200 p-1 bg-white"
                  />
                )}
                <div className="mt-1.5 font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
                  {previewReg?.registrationNumber || 'SP27-0001'}
                </div>
              </div>
            </div>

            <div
              className="py-2.5 text-center text-xs font-bold tracking-wider text-white"
              style={{ backgroundColor: activeTemplate.accentColor }}
            >
              {activeTemplate.labelText}
            </div>
          </div>
          <p className="mt-3 text-[11px] text-slate-500">
            Live {paperSize} Badge Preview · Scannable high-contrast QR
          </p>
        </div>

        {/* Attendee Batch Selector */}
        <div className="lg:col-span-4 rounded-lg border border-slate-200 bg-white flex flex-col overflow-hidden max-h-[520px]">
          <div className="p-4 border-b border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 font-display">
                Select Attendees
              </h3>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.length === confirmedRegs.length
                      ? []
                      : confirmedRegs.map((r) => r.id)
                  )
                }
                className="text-xs font-medium text-[#0F2544] hover:underline"
              >
                {selectedIds.length === confirmedRegs.length ? 'Clear all' : 'Select all'}
              </button>
            </div>
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search confirmed attendee..."
                className="w-full rounded border border-slate-200 pl-8 pr-2.5 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {confirmedRegs.map((r) => (
              <div
                key={r.id}
                className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs hover:bg-slate-50"
              >
                <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(r.id)}
                    onChange={() => toggleSelect(r.id)}
                  />
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{r.fullName}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {r.registrationNumber} · {r.category}
                    </div>
                  </div>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewRegId(r.id);
                    setActiveCategory(r.category);
                  }}
                  className="text-[11px] font-medium text-[#0F2544] hover:underline shrink-0"
                >
                  Preview
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Print-Only Sheet */}
      <div className="hidden print-only">
        <div className="grid grid-cols-2 gap-6">
          {(selectedIds.length > 0
            ? confirmedRegs.filter((r) => selectedIds.includes(r.id))
            : previewReg
              ? [previewReg]
              : []
          ).map((r) => {
            const tpl = badgeService.getTemplateForCategory(r.category);
            return (
              <div key={r.id} className="border border-slate-400 p-4 break-inside-avoid">
                <div className="font-bold text-sm" style={{ color: tpl.headerBg }}>
                  SHEPOWER 360 · {events.find((e) => e.id === r.eventId)?.name}
                </div>
                <div className="text-xl font-bold mt-3">{r.fullName}</div>
                <div className="text-xs text-slate-600">
                  {r.designation} · {r.company}
                </div>
                <div className="mt-4 font-mono text-xs">{r.registrationNumber}</div>
                <div
                  className="mt-3 py-1.5 text-center text-white text-xs font-bold"
                  style={{ backgroundColor: tpl.accentColor }}
                >
                  {tpl.labelText}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Print & Reprint Audit Log */}
      <div className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 font-display">
            Badge Print &amp; Reprint Log
          </h3>
          <span className="text-xs text-slate-500 tabular-nums">{badgeLogs.length} prints</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-2.5 font-medium">Reg ID</th>
                <th className="px-4 py-2.5 font-medium">Attendee</th>
                <th className="px-4 py-2.5 font-medium">Category</th>
                <th className="px-4 py-2.5 font-medium">Type</th>
                <th className="px-4 py-2.5 font-medium">Printed By</th>
                <th className="px-4 py-2.5 font-medium">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {badgeLogs.slice(0, 10).map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2.5 font-mono">{b.registrationNumber}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{b.attendeeName}</td>
                  <td className="px-4 py-2.5">{b.category}</td>
                  <td className="px-4 py-2.5">
                    <StatusLabel
                      tone={b.isReprint ? 'warning' : 'success'}
                      label={b.isReprint ? 'Reprint' : 'Initial Print'}
                    />
                  </td>
                  <td className="px-4 py-2.5 text-slate-600">{b.printedBy}</td>
                  <td className="px-4 py-2.5 text-slate-500 tabular-nums">
                    {formatDateTime(b.printedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <ModalDialog
        open={Boolean(reprintPending)}
        onClose={() => setReprintPending(null)}
        title="Authorise Badge Reprint"
      >
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reprintReason.trim() || !reprintPending) return;
            const regs = reprintPending;
            setReprintPending(null);
            void runPrint(regs, reprintReason.trim());
          }}
        >
          <p className="text-xs text-slate-600">
            {reprintPending?.filter((r) => printedRegIds.has(r.id)).length} of {reprintPending?.length} selected
            badge(s) were already printed. Reprints are logged against your account.
          </p>
          <input
            required
            autoFocus
            value={reprintReason}
            onChange={(e) => setReprintReason(e.target.value)}
            placeholder="Reason (e.g. misprint, lost badge, name correction)"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReprintPending(null)} className="rounded-md border border-slate-200 px-4 py-2 text-xs">
              Cancel
            </button>
            <button type="submit" className="rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white">
              Reprint
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
