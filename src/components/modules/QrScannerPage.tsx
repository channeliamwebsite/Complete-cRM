import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Eye,
  ImageUp,
  Printer,
  Search,
  Settings2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { getCategoryConfig } from '../../config/categories';
import { authService } from '../../services/authService';
import { backendGateway, CheckInResult } from '../../services/backendGateway';
import { BADGE_SIZE_LABELS } from '../../services/badgeService';
import { formatDateTime } from '../../services/csvUtils';
import { printService, PrintStationConfig } from '../../services/printService';
import { useCrmStore } from '../../hooks/useCrmStore';
import { BadgePaperSize, BadgePrintStatus, RegistrationRecord, TicketRecord } from '../../types/crm';
import { ModalDialog, StatusLabel, useToast } from '../ui/CrmUi';

type PrintState =
  | { phase: 'idle' }
  | { phase: 'printing' }
  | { phase: 'done'; status: BadgePrintStatus; message: string }
  | { phase: 'skipped'; message: string };

const SCAN_INTERVAL_MS = 120;
const MAX_DECODE_WIDTH = 720;

export function QrScannerPage({ selectedEventId }: { selectedEventId: string }) {
  const { events, registrations, tickets, attendance } = useCrmStore();
  const { notify } = useToast();
  const currentStaff = authService.getCurrentUser();
  const preview = authService.isPreviewMode();
  const canManualCheckIn = authService.hasPermission('manual_check_in');
  const canReprint = authService.hasPermission('reprint_badges');

  const activeEvents = events.filter((e) => e.status !== 'Archived');
  const [gateEventId, setGateEventId] = useState<string>(
    selectedEventId !== 'ALL' ? selectedEventId : activeEvents[0]?.id || ''
  );
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(''); // '' = rear camera via facingMode
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [attendeeSearch, setAttendeeSearch] = useState('');
  const [lastResult, setLastResult] = useState<CheckInResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [printState, setPrintState] = useState<PrintState>({ phase: 'idle' });
  const [station, setStation] = useState<PrintStationConfig>(() => printService.getConfig());
  const [stationOpen, setStationOpen] = useState(false);
  const [agentCheck, setAgentCheck] = useState('');
  const [reprintOpen, setReprintOpen] = useState(false);
  const [reprintReason, setReprintReason] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);
  const lastScannedRef = useRef<{ token: string; time: number }>({ token: '', time: 0 });

  useEffect(() => {
    if (selectedEventId !== 'ALL') setGateEventId(selectedEventId);
  }, [selectedEventId]);

  useEffect(() => {
    if (!gateEventId && activeEvents[0]) setGateEventId(activeEvents[0].id);
  }, [activeEvents.length]);

  const stopCamera = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((list) => setDevices(list.filter((d) => d.kind === 'videoinput')))
      .catch(() => {});
    return () => stopCamera();
  }, [stopCamera]);

  // ------------------------------------------------------------ badge printing
  const printBadgeFor = async (
    registration: RegistrationRecord,
    ticket: TicketRecord | undefined,
    reason?: string
  ) => {
    setPrintState({ phase: 'printing' });
    try {
      const result = await printService.printBadges([registration], {
        tickets: ticket ? [ticket] : undefined,
        events,
      });
      await backendGateway.recordBadgePrint({
        registrationId: registration.id,
        status: result.status,
        method: result.method,
        stationId: station.stationId,
        reprintReason: reason,
        failureReason: result.error,
      });
      const message =
        result.status === 'Printed'
          ? 'Badge printed by print agent.'
          : result.status === 'Sent to Print Dialog'
            ? 'Badge sent to print dialog. Confirm on screen if prompted.'
            : `Print failed: ${result.error || 'unknown error'}`;
      setPrintState({ phase: 'done', status: result.status, message });
      if (result.status === 'Failed') notify('error', 'Badge Print Failed', result.error);
    } catch (err) {
      setPrintState({ phase: 'done', status: 'Failed', message: (err as Error).message });
      notify('error', 'Badge Print Error', (err as Error).message);
    }
  };

  // ------------------------------------------------------------------- scans
  const handleTokenScanned = async (token: string, method: 'Camera QR' | 'Image QR' | 'Manual Search') => {
    const clean = token.trim();
    if (!clean) return;
    if (!gateEventId) {
      notify('error', 'Select Event', 'Choose the event gate before scanning.');
      return;
    }
    const now = Date.now();
    if (method === 'Camera QR' && lastScannedRef.current.token === clean && now - lastScannedRef.current.time < 3000) {
      return; // same code still in front of the camera
    }
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    lastScannedRef.current = { token: clean, time: now };
    setVerifying(true);
    setPrintState({ phase: 'idle' });

    try {
      const result = await backendGateway.checkIn({
        token: clean,
        eventId: gateEventId,
        method,
        deviceId: station.stationId,
      });
      setLastResult(result);

      if (result.outcome === 'SUCCESS') {
        notify('success', 'Check-In Verified', `${result.registration.fullName} · ${result.registration.category}`);
        if (station.autoPrintOnScan && !result.badgeAlreadyPrinted) {
          await printBadgeFor(result.registration, result.ticket);
        } else if (result.badgeAlreadyPrinted) {
          setPrintState({ phase: 'skipped', message: 'Badge already printed earlier — use authorised reprint if needed.' });
        } else {
          setPrintState({ phase: 'skipped', message: 'Auto-print is off for this station.' });
        }
      } else if (result.outcome === 'ALREADY_CHECKED_IN') {
        notify('info', 'ALREADY CHECKED IN', `${result.registration.fullName} entered at ${formatDateTime(result.previousCheckInAt)}.`);
        setPrintState({
          phase: 'skipped',
          message: result.badgeAlreadyPrinted ? 'Badge already printed.' : 'No badge printed yet for this attendee.',
        });
      } else {
        notify('error', 'INVALID TICKET', result.reason);
      }
    } catch (err) {
      const message = (err as Error).message;
      setLastResult({ outcome: 'INVALID_TICKET', reason: message, scannedToken: clean });
      notify('error', 'Verification Failed', message);
    } finally {
      inFlightRef.current = false;
      setVerifying(false);
    }
  };

  // Camera loop runs across renders: always call the latest handler (current gate/station).
  const scanHandlerRef = useRef(handleTokenScanned);
  scanHandlerRef.current = handleTokenScanned;

  // ------------------------------------------------------------------ camera
  const scanFrameLoop = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA && !inFlightRef.current) {
      const scale = Math.min(1, MAX_DECODE_WIDTH / (video.videoWidth || MAX_DECODE_WIDTH));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx && canvas.width > 0) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: 'dontInvert' });
        if (code?.data) void scanHandlerRef.current(code.data, 'Camera QR');
      }
    }
    timerRef.current = window.setTimeout(scanFrameLoop, SCAN_INTERVAL_MS);
  };

  const startCamera = async () => {
    setCameraError('');
    if (!window.isSecureContext) {
      setCameraError('Camera needs HTTPS (or localhost). Open the CRM over https:// on this device.');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser. Use a USB scanner, image upload or manual search.');
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: selectedDeviceId
          ? { deviceId: { exact: selectedDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      const updated = await navigator.mediaDevices.enumerateDevices();
      setDevices(updated.filter((d) => d.kind === 'videoinput'));
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          scanFrameLoop();
        }
      }, 60);
    } catch (err) {
      const name = (err as Error).name;
      setCameraError(
        name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access in the browser site settings and try again.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'Selected camera not found. Choose another camera.'
            : `Could not start camera (${(err as Error).message}).`
      );
      setCameraActive(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      URL.revokeObjectURL(url);
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height);
      const code = jsQR(data.data, data.width, data.height);
      if (code?.data) {
        void handleTokenScanned(code.data, 'Image QR');
      } else {
        setLastResult({ outcome: 'INVALID_TICKET', reason: 'No readable QR code found in the image.', scannedToken: file.name });
      }
    };
    img.src = url;
  };

  // ------------------------------------------------------------------- stats
  const gateRegs = useMemo(
    () => registrations.filter((r) => r.registrationStatus === 'Confirmed' && r.eventId === gateEventId),
    [registrations, gateEventId]
  );
  const checkedInCount = gateRegs.filter((r) => r.checkedIn).length;
  const gateCheckInLogs = useMemo(() => attendance.filter((a) => a.eventId === gateEventId), [attendance, gateEventId]);

  const manualCandidates = useMemo(() => {
    const q = attendeeSearch.trim().toLowerCase();
    if (!q) return [];
    return gateRegs
      .filter((r) => `${r.registrationNumber} ${r.fullName} ${r.phone} ${r.email} ${r.company}`.toLowerCase().includes(q))
      .slice(0, 8);
  }, [gateRegs, attendeeSearch]);

  const sampleActiveTicket = tickets.find((t) => t.status === 'Active' && t.eventId === gateEventId);
  const sampleUsedTicket = tickets.find((t) => t.status === 'Used' && t.eventId === gateEventId);

  const resultReg = lastResult && lastResult.outcome !== 'INVALID_TICKET' ? lastResult.registration : null;
  const resultTicket = lastResult && lastResult.outcome !== 'INVALID_TICKET' ? lastResult.ticket : undefined;
  const catCfg = resultReg ? getCategoryConfig(resultReg.category) : null;

  const saveStation = (patch: Partial<PrintStationConfig>) => setStation(printService.saveConfig(patch));

  return (
    <div className="space-y-5">
      {/* Top Gate Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">Live QR Gate Scanner &amp; Check-In</h2>
          <p className="text-xs text-slate-500">
            Operator: <strong className="text-slate-800">{currentStaff?.fullName}</strong> · Station{' '}
            <span className="font-mono">{station.stationName} ({station.stationId})</span> · Auto badge print{' '}
            <strong>{station.autoPrintOnScan ? 'ON' : 'OFF'}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Scanner Event Gate"
            value={gateEventId}
            onChange={(e) => {
              setGateEventId(e.target.value);
              setLastResult(null);
              setPrintState({ phase: 'idle' });
            }}
            className="rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900"
          >
            {activeEvents.length === 0 && <option value="">No active events</option>}
            {activeEvents.map((ev) => (
              <option key={ev.id} value={ev.id}>
                Gate: {ev.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setStationOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Settings2 className="h-3.5 w-3.5" />
            Print Station
          </button>
          <div className="rounded-md border border-slate-200 bg-[#0F2544] text-white px-4 py-2 text-right tabular-nums">
            <div className="text-[10px] text-slate-300">LIVE ATTENDANCE</div>
            <div className="font-mono text-sm font-bold">
              {checkedInCount} / {gateRegs.length} Checked In
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Camera & Manual Scan Column */}
        <div className="lg:col-span-6 space-y-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                <Camera className="h-4 w-4 text-slate-500 shrink-0" />
                <select
                  aria-label="Select camera device"
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700"
                >
                  <option value="">Default (rear camera / webcam)</option>
                  {devices
                    .filter((d) => d.deviceId)
                    .map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                </select>
              </div>

              {!cameraActive ? (
                <button
                  type="button"
                  onClick={startCamera}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0F2544] px-4 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
                >
                  <Camera className="h-4 w-4" />
                  Start Camera
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopCamera}
                  className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700"
                >
                  <CameraOff className="h-4 w-4" />
                  Stop Camera
                </button>
              )}
            </div>

            <div className="relative aspect-[4/3] w-full rounded-lg border border-slate-200 bg-slate-950 overflow-hidden flex items-center justify-center">
              {cameraActive ? (
                <>
                  <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-48 w-48 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
                  </div>
                  {verifying && (
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded bg-white/90 px-3 py-1 text-xs font-medium text-slate-900">
                      Verifying…
                    </div>
                  )}
                </>
              ) : (
                <div className="text-center px-6 text-slate-400 space-y-2">
                  <Camera className="h-8 w-8 mx-auto text-slate-500" />
                  <p className="text-xs">
                    Tap <strong>Start Camera</strong> to scan with a phone camera or webcam. USB/handheld scanners type
                    into the box below.
                  </p>
                </div>
              )}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {cameraError && (
              <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{cameraError}</div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = manualInput;
                  setManualInput('');
                  void handleTokenScanned(v, 'Manual Search');
                }}
                className="sm:col-span-8 flex gap-2"
              >
                <input
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="USB scanner input or ticket token…"
                  autoComplete="off"
                  className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
                />
                <button
                  type="submit"
                  disabled={verifying}
                  className="rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B] disabled:opacity-60"
                >
                  Verify
                </button>
              </form>
              <label className="sm:col-span-4 inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer">
                <ImageUp className="h-3.5 w-3.5" />
                Scan QR Image
                <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
              </label>
            </div>

            {preview && (
              <div className="border-t border-slate-100 pt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                <span>Preview test scans:</span>
                {sampleActiveTicket && (
                  <button
                    type="button"
                    onClick={() => void handleTokenScanned(sampleActiveTicket.qrToken, 'Camera QR')}
                    className="rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50 font-mono"
                  >
                    Valid ({sampleActiveTicket.registrationNumber})
                  </button>
                )}
                {sampleUsedTicket && (
                  <button
                    type="button"
                    onClick={() => void handleTokenScanned(sampleUsedTicket.qrToken, 'Camera QR')}
                    className="rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50 font-mono"
                  >
                    Duplicate ({sampleUsedTicket.registrationNumber})
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleTokenScanned('CQ1.INVALID-TEST-TOKEN', 'Camera QR')}
                  className="rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50 font-mono"
                >
                  Invalid QR
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Scan Result & Manual Attendee Search Column */}
        <div className="lg:col-span-6 space-y-4">
          {lastResult ? (
            lastResult.outcome === 'INVALID_TICKET' ? (
              <div className="rounded-lg border-2 border-red-500 bg-red-50 p-5 space-y-2">
                <div className="flex items-center gap-2.5 text-red-800">
                  <XCircle className="h-6 w-6 shrink-0" />
                  <div>
                    <div className="font-display text-base font-bold">INVALID TICKET</div>
                    <div className="text-xs">{lastResult.reason}</div>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-red-700 break-all">Scanned: {lastResult.scannedToken}</div>
              </div>
            ) : (
              <div
                className={`rounded-lg border-2 p-5 space-y-3 ${
                  lastResult.outcome === 'SUCCESS' ? 'border-emerald-500 bg-emerald-50' : 'border-amber-500 bg-amber-50'
                }`}
              >
                <div className={`flex items-center gap-2.5 ${lastResult.outcome === 'SUCCESS' ? 'text-emerald-800' : 'text-amber-900'}`}>
                  {lastResult.outcome === 'SUCCESS' ? (
                    <CheckCircle2 className="h-6 w-6 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-6 w-6 shrink-0" />
                  )}
                  <div className="flex-1">
                    <div className="font-display text-base font-bold">
                      {lastResult.outcome === 'SUCCESS' ? 'CHECK-IN APPROVED' : 'ALREADY CHECKED IN'}
                    </div>
                    <div className="text-xs">
                      {lastResult.outcome === 'SUCCESS'
                        ? 'Attendee verified and marked present'
                        : `Previous check-in ${formatDateTime(lastResult.previousCheckInAt)} by ${lastResult.previousCheckInBy}`}
                    </div>
                  </div>
                  {catCfg && (
                    <span
                      className="rounded px-3 py-1.5 text-xs font-bold tracking-wide"
                      style={{ backgroundColor: catCfg.primary, color: catCfg.onColor }}
                    >
                      {catCfg.label}
                    </span>
                  )}
                </div>
                {resultReg && (
                  <div className="rounded-md bg-white border border-slate-200 p-4 grid grid-cols-2 gap-3 text-xs">
                    <Field label="Attendee Name" value={resultReg.fullName} strong />
                    <Field label="Registration ID" value={resultReg.registrationNumber} mono />
                    <Field label="Company" value={resultReg.company || '—'} />
                    <Field label="Category" value={`${resultReg.category} (${catCfg?.colorName} badge)`} />
                    <Field label="Payment Status" value={resultReg.paymentStatus} />
                    <div>
                      <span className="text-slate-500">Check-In Status</span>
                      <div className="mt-0.5">
                        <StatusLabel
                          tone={lastResult.outcome === 'SUCCESS' ? 'success' : 'warning'}
                          label={
                            lastResult.outcome === 'SUCCESS'
                              ? `Checked in ${formatDateTime(lastResult.attendance.checkedInAt)}`
                              : 'Duplicate scan blocked'
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Badge print status */}
                <div className="rounded-md bg-white border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 text-slate-700">
                    <Printer className="h-4 w-4 text-slate-500" />
                    {printState.phase === 'printing' && <span>Generating {resultReg?.category} badge and printing…</span>}
                    {printState.phase === 'done' && (
                      <span className={printState.status === 'Failed' ? 'text-red-700' : 'text-emerald-800'}>{printState.message}</span>
                    )}
                    {printState.phase === 'skipped' && <span>{printState.message}</span>}
                    {printState.phase === 'idle' && <span>Badge not printed.</span>}
                  </div>
                  {resultReg && (
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => void printService.previewBadge(resultReg, { tickets: resultTicket ? [resultTicket] : undefined })}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview
                      </button>
                      {lastResult.badgeAlreadyPrinted ||
                      (printState.phase === 'done' && printState.status !== 'Failed') ? (
                        canReprint && (
                          <button
                            type="button"
                            onClick={() => {
                              setReprintReason('');
                              setReprintOpen(true);
                            }}
                            className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-amber-700"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            Authorised Reprint
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          disabled={printState.phase === 'printing'}
                          onClick={() => void printBadgeFor(resultReg, resultTicket)}
                          className="inline-flex items-center gap-1 rounded bg-[#0F2544] px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-[#16325B] disabled:opacity-60"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          Print Badge
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )
          ) : (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              Ready to scan. The attendee's category badge prints automatically after a successful check-in.
            </div>
          )}

          {/* Manual Attendee Search & Check-in */}
          {canManualCheckIn && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 font-display">Manual Check-In (authorised)</h3>
                <span className="text-[11px] text-slate-500">For attendees without their QR</span>
              </div>
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={attendeeSearch}
                  onChange={(e) => setAttendeeSearch(e.target.value)}
                  placeholder="Search name, phone, email, company, or Reg ID…"
                  className="w-full rounded-md border border-slate-200 pl-9 pr-3 py-2 text-xs"
                />
              </div>
              <div className="divide-y divide-slate-100">
                {manualCandidates.map((r) => (
                  <div key={r.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">
                        {r.fullName} <span className="font-mono text-slate-500 ml-1">{r.registrationNumber}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {r.category} · {r.company || r.phone} · {r.paymentStatus}
                      </div>
                    </div>
                    {r.checkedIn ? (
                      <StatusLabel tone="success" label="Checked In" />
                    ) : (
                      <button
                        type="button"
                        disabled={verifying}
                        onClick={async () => {
                          if (inFlightRef.current) return;
                          inFlightRef.current = true;
                          setVerifying(true);
                          setPrintState({ phase: 'idle' });
                          try {
                            const res = await backendGateway.manualCheckIn(r.id, station.stationId);
                            setLastResult(res);
                            if (res.outcome === 'SUCCESS') {
                              notify('success', 'Manual Check-In', `${res.registration.fullName} checked in.`);
                              if (station.autoPrintOnScan && !res.badgeAlreadyPrinted) {
                                await printBadgeFor(res.registration, res.ticket);
                              }
                            } else if (res.outcome === 'INVALID_TICKET') {
                              notify('error', 'Check-In Refused', res.reason);
                            }
                          } catch (err) {
                            notify('error', 'Check-In Failed', (err as Error).message);
                          } finally {
                            inFlightRef.current = false;
                            setVerifying(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded bg-[#0F2544] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#16325B] shrink-0 disabled:opacity-60"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        Check In
                      </button>
                    )}
                  </div>
                ))}
                {attendeeSearch.trim() && manualCandidates.length === 0 && (
                  <p className="py-4 text-center text-xs text-slate-400">No confirmed attendees match your query.</p>
                )}
              </div>
            </div>
          )}

          {/* Check-In History */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 font-display">Check-In History</h3>
              <span className="text-xs text-slate-500 tabular-nums">{gateCheckInLogs.length} scans</span>
            </div>
            <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
              {gateCheckInLogs.map((log) => (
                <div key={log.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {log.attendeeName} <span className="font-mono text-slate-500 ml-1">{log.registrationNumber}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {log.category} · {log.method} · By {log.checkedInByName}
                      {log.scannerDeviceId ? ` · ${log.scannerDeviceId}` : ''} · Badge: {log.badgePrintStatus || 'Not Printed'}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">{formatDateTime(log.checkedInAt)}</div>
                </div>
              ))}
              {gateCheckInLogs.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-400">No attendees checked in yet for this gate.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Print station configuration */}
      <ModalDialog
        open={stationOpen}
        onClose={() => setStationOpen(false)}
        title="Print Station Settings"
        subtitle="Saved on this device only. Each registration-desk laptop has its own printer."
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Station name</span>
              <input
                value={station.stationName}
                onChange={(e) => saveStation({ stationName: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="font-medium text-slate-700">Badge size</span>
              <select
                value={station.paperSize}
                onChange={(e) => saveStation({ paperSize: e.target.value as BadgePaperSize })}
                className="w-full rounded-md border border-slate-300 px-3 py-2"
              >
                {(['A6', '4x6', 'CR80', 'A4_4UP'] as BadgePaperSize[]).map((p) => (
                  <option key={p} value={p}>
                    {BADGE_SIZE_LABELS[p]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={station.autoPrintOnScan}
              onChange={(e) => saveStation({ autoPrintOnScan: e.target.checked })}
            />
            <span className="text-slate-700">Print badge automatically after a successful scan</span>
          </label>

          <fieldset className="space-y-2 rounded-md border border-slate-200 p-3">
            <legend className="px-1 font-medium text-slate-700">Printing method</legend>
            <label className="flex items-start gap-2">
              <input type="radio" checked={station.mode === 'browser'} onChange={() => saveStation({ mode: 'browser' })} />
              <span>
                <strong>Browser print dialog</strong> — works in any browser; staff confirm the dialog. For one-step printing
                launch Chrome with <code className="font-mono">--kiosk-printing</code> (prints to the default printer
                without a dialog).
              </span>
            </label>
            <label className="flex items-start gap-2">
              <input type="radio" checked={station.mode === 'agent'} onChange={() => saveStation({ mode: 'agent' })} />
              <span>
                <strong>Local print agent</strong> — silent printing to a named printer with success/failure reporting.
                Requires <code className="font-mono">print-agent</code> running on this laptop.
              </span>
            </label>
            {station.mode === 'agent' && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Agent URL</span>
                  <input
                    value={station.agentUrl}
                    onChange={(e) => saveStation({ agentUrl: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-slate-700">Agent token</span>
                  <input
                    type="password"
                    value={station.agentToken}
                    onChange={(e) => saveStation({ agentToken: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono"
                  />
                </label>
                <label className="space-y-1 col-span-2">
                  <span className="font-medium text-slate-700">Printer name (blank = system default)</span>
                  <input
                    value={station.printerName}
                    onChange={(e) => saveStation({ printerName: e.target.value })}
                    list="agent-printers"
                    className="w-full rounded-md border border-slate-300 px-3 py-2"
                  />
                </label>
                <div className="col-span-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await printService.checkAgent();
                      setAgentCheck(r.message + (r.printers?.length ? ` · Printers: ${r.printers.join(', ')}` : ''));
                    }}
                    className="rounded-md border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Test agent connection
                  </button>
                  <span className="text-slate-600">{agentCheck}</span>
                </div>
              </div>
            )}
          </fieldset>
          <p className="text-[11px] text-slate-500">
            Station ID <span className="font-mono">{station.stationId}</span> is recorded on every check-in and print from this device.
          </p>
        </div>
      </ModalDialog>

      {/* Authorised reprint */}
      <ModalDialog open={reprintOpen} onClose={() => setReprintOpen(false)} title="Authorised Badge Reprint">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!resultReg || !reprintReason.trim()) return;
            setReprintOpen(false);
            void printBadgeFor(resultReg, resultTicket, reprintReason.trim());
          }}
        >
          <p className="text-xs text-slate-600">
            Reprinting {resultReg?.fullName}'s badge is logged against your account with the reason below.
          </p>
          <input
            required
            autoFocus
            value={reprintReason}
            onChange={(e) => setReprintReason(e.target.value)}
            placeholder="Reason (misprint, lost badge, name correction…)"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReprintOpen(false)} className="rounded-md border border-slate-200 px-4 py-2 text-xs">
              Cancel
            </button>
            <button type="submit" className="rounded-md bg-amber-600 px-4 py-2 text-xs font-medium text-white">
              Reprint Badge
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

function Field({ label, value, mono, strong }: { label: string; value: string; mono?: boolean; strong?: boolean }) {
  return (
    <div>
      <span className="text-slate-500">{label}</span>
      <div
        className={`mt-0.5 ${mono ? 'font-mono tabular-nums text-[#0F2544] font-semibold text-sm' : ''} ${
          strong ? 'font-semibold text-slate-900 text-sm' : 'text-slate-800'
        }`}
      >
        {value}
      </div>
    </div>
  );
}
