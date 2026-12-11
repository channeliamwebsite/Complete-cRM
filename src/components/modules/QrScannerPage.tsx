import React, { useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  ImageUp,
  Search,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { attendanceService, ScanVerificationResult } from '../../services/attendanceService';
import { authService } from '../../services/authService';
import { formatDateTime } from '../../services/csvUtils';
import { useCrmStore } from '../../hooks/useCrmStore';
import { StatusLabel, useToast } from '../ui/CrmUi';

export function QrScannerPage({ selectedEventId }: { selectedEventId: string }) {
  const { events, registrations, tickets, attendance } = useCrmStore();
  const { notify } = useToast();
  const currentStaff = authService.getCurrentUser();

  const [gateEventId, setGateEventId] = useState<string>(
    selectedEventId !== 'ALL' ? selectedEventId : events[0]?.id || 'ALL'
  );
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [attendeeSearch, setAttendeeSearch] = useState('');
  const [lastResult, setLastResult] = useState<ScanVerificationResult | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ token: string; time: number }>({ token: '', time: 0 });

  useEffect(() => {
    if (selectedEventId !== 'ALL') {
      setGateEventId(selectedEventId);
    }
  }, [selectedEventId]);

  useEffect(() => {
    if (navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          const cams = list.filter((d) => d.kind === 'videoinput');
          setDevices(cams);
          if (cams.length > 0 && !selectedDeviceId) {
            setSelectedDeviceId(cams[0].deviceId);
          }
        })
        .catch(() => {});
    }
    return () => {
      stopCamera();
    };
  }, []);

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const handleTokenScanned = (token: string, method: 'Camera QR' | 'Image QR' | 'Manual Search') => {
    const now = Date.now();
    if (
      method === 'Camera QR' &&
      lastScannedRef.current.token === token &&
      now - lastScannedRef.current.time < 2200
    ) {
      return;
    }
    lastScannedRef.current = { token, time: now };

    const result = attendanceService.verifyAndCheckIn(token, {
      expectedEventId: gateEventId,
      method,
    });
    setLastResult(result);

    if (result.outcome === 'SUCCESS') {
      notify('success', 'Check-In Verified', `${result.registration.fullName} checked in.`);
    } else if (result.outcome === 'ALREADY_CHECKED_IN') {
      notify('info', 'ALREADY CHECKED IN', `${result.registration.fullName} already entered.`);
    } else {
      notify('error', 'INVALID TICKET', result.reason);
    }
  };

  const startCamera = async () => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera API is unavailable in this browser context. Use manual check-in or QR image upload.');
      return;
    }
    try {
      stopCamera();
      const constraints: MediaStreamConstraints = {
        video: selectedDeviceId
          ? { deviceId: { exact: selectedDeviceId } }
          : { facingMode: { ideal: 'environment' } },
        audio: false,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      setCameraActive(true);

      // Refresh labeled camera list now that permission is granted
      const updatedDevices = await navigator.mediaDevices.enumerateDevices();
      setDevices(updatedDevices.filter((d) => d.kind === 'videoinput'));

      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          scanFrameLoop();
        }
      }, 60);
    } catch (err) {
      setCameraError(
        `Could not start camera (${(err as Error).message}). Verify camera permission or use manual search.`
      );
      setCameraActive(false);
    }
  };

  const scanFrameLoop = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const code = jsQR(imageData.data, imageData.width, imageData.height, {
          inversionAttempts: 'dontInvert',
        });
        if (code?.data) {
          handleTokenScanned(code.data, 'Camera QR');
        }
      }
    }
    rafRef.current = requestAnimationFrame(scanFrameLoop);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height);
      const code = jsQR(data.data, data.width, data.height);
      if (code?.data) {
        handleTokenScanned(code.data, 'Image QR');
      } else {
        setLastResult({
          outcome: 'INVALID_TICKET',
          reason: 'No readable QR code found in the uploaded image.',
          scannedToken: file.name,
        });
      }
    };
    img.src = URL.createObjectURL(file);
  };

  const confirmedCount = useMemo(
    () =>
      registrations.filter(
        (r) =>
          r.registrationStatus === 'Confirmed' &&
          (gateEventId === 'ALL' || r.eventId === gateEventId)
      ).length,
    [registrations, gateEventId]
  );

  const checkedInCount = useMemo(
    () =>
      registrations.filter(
        (r) =>
          r.registrationStatus === 'Confirmed' &&
          r.checkedIn &&
          (gateEventId === 'ALL' || r.eventId === gateEventId)
      ).length,
    [registrations, gateEventId]
  );

  const gateCheckInLogs = useMemo(
    () => attendance.filter((a) => gateEventId === 'ALL' || a.eventId === gateEventId),
    [attendance, gateEventId]
  );

  const manualCandidates = useMemo(() => {
    const q = attendeeSearch.trim().toLowerCase();
    return registrations
      .filter((r) => {
        if (r.registrationStatus !== 'Confirmed') return false;
        if (gateEventId !== 'ALL' && r.eventId !== gateEventId) return false;
        if (!q) return true;
        return `${r.registrationNumber} ${r.fullName} ${r.phone} ${r.company}`.toLowerCase().includes(q);
      })
      .slice(0, 6);
  }, [registrations, gateEventId, attendeeSearch]);

  const sampleActiveTicket = tickets.find(
    (t) => t.status === 'Active' && (gateEventId === 'ALL' || t.eventId === gateEventId)
  );
  const sampleUsedTicket = tickets.find(
    (t) => t.status === 'Used' && (gateEventId === 'ALL' || t.eventId === gateEventId)
  );

  return (
    <div className="space-y-5">
      {/* Top Gate Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 font-display">
            Live QR Gate Scanner &amp; Check-In
          </h2>
          <p className="text-xs text-slate-500">
            Staff Operator: <strong className="text-slate-800">{currentStaff?.fullName}</strong> ·
            Supports mobile camera, webcam &amp; USB scanners
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Scanner Event Gate"
            value={gateEventId}
            onChange={(e) => {
              setGateEventId(e.target.value);
              setLastResult(null);
            }}
            className="rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-900"
          >
            <option value="ALL">All Active Events</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                Gate: {ev.name}
              </option>
            ))}
          </select>

          <div className="rounded-md border border-slate-200 bg-[#0F2544] text-white px-4 py-2 text-right tabular-nums">
            <div className="text-[10px] text-slate-300">LIVE ATTENDANCE</div>
            <div className="font-mono text-sm font-bold">
              {checkedInCount} / {confirmedCount} Checked In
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
                  {devices.length === 0 ? (
                    <option value="">Default Rear / Webcam</option>
                  ) : (
                    devices.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))
                  )}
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
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-48 w-48 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(15,23,42,0.35)]" />
                  </div>
                </>
              ) : (
                <div className="text-center px-6 text-slate-400 space-y-2">
                  <Camera className="h-8 w-8 mx-auto text-slate-500" />
                  <p className="text-xs">
                    Tap <strong>Start Camera</strong> to scan attendee QR passes on mobile, webcam,
                    or USB scanner.
                  </p>
                </div>
              )}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {cameraError && (
              <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {cameraError}
              </div>
            )}

            {/* Token / USB Scanner Input + QR Image Upload */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!manualInput.trim()) return;
                  handleTokenScanned(manualInput, 'Manual Search');
                  setManualInput('');
                }}
                className="sm:col-span-8 flex gap-2"
              >
                <input
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  placeholder="Scan USB QR or enter Ticket Token / Reg ID..."
                  className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-xs font-mono"
                />
                <button
                  type="submit"
                  className="rounded-md bg-[#0F2544] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#16325B]"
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

            {/* Instant Verification Test Shortcuts */}
            <div className="border-t border-slate-100 pt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span>Simulate scan:</span>
              {sampleActiveTicket && (
                <button
                  type="button"
                  onClick={() => handleTokenScanned(sampleActiveTicket.qrToken, 'Camera QR')}
                  className="rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50 font-mono"
                >
                  Valid ({sampleActiveTicket.registrationNumber})
                </button>
              )}
              {sampleUsedTicket && (
                <button
                  type="button"
                  onClick={() => handleTokenScanned(sampleUsedTicket.qrToken, 'Camera QR')}
                  className="rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50 font-mono"
                >
                  Duplicate ({sampleUsedTicket.registrationNumber})
                </button>
              )}
              <button
                type="button"
                onClick={() => handleTokenScanned('SP360-INVALID-0000', 'Camera QR')}
                className="rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50 font-mono"
              >
                Invalid QR
              </button>
            </div>
          </div>
        </div>

        {/* Scan Result & Manual Attendee Search Column */}
        <div className="lg:col-span-6 space-y-4">
          {/* Scan Outcome Display */}
          {lastResult ? (
            lastResult.outcome === 'SUCCESS' ? (
              <div className="rounded-lg border-2 border-emerald-500 bg-emerald-50 p-5 space-y-3">
                <div className="flex items-center gap-2.5 text-emerald-800">
                  <CheckCircle2 className="h-6 w-6 shrink-0" />
                  <div>
                    <div className="font-display text-base font-bold">CHECK-IN APPROVED</div>
                    <div className="text-xs">Attendee verified and marked present</div>
                  </div>
                </div>
                <div className="rounded-md bg-white border border-emerald-200 p-4 grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500">Attendee Name</span>
                    <div className="font-semibold text-slate-900 text-sm mt-0.5">
                      {lastResult.registration.fullName}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Registration ID</span>
                    <div className="font-mono font-semibold text-[#0F2544] text-sm mt-0.5 tabular-nums">
                      {lastResult.registration.registrationNumber}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Category</span>
                    <div className="font-semibold text-slate-900 mt-0.5">
                      {lastResult.registration.category}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Company</span>
                    <div className="font-medium text-slate-800 mt-0.5">
                      {lastResult.registration.company || '—'}
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">QR Status</span>
                    <div className="mt-0.5">
                      <StatusLabel tone="success" label="Verified & Consumed" />
                    </div>
                  </div>
                  <div>
                    <span className="text-slate-500">Check-In Timestamp</span>
                    <div className="font-mono text-slate-800 mt-0.5 tabular-nums">
                      {formatDateTime(lastResult.attendance.checkedInAt)}
                    </div>
                  </div>
                </div>
              </div>
            ) : lastResult.outcome === 'ALREADY_CHECKED_IN' ? (
              <div className="rounded-lg border-2 border-amber-500 bg-amber-50 p-5 space-y-3">
                <div className="flex items-center gap-2.5 text-amber-900">
                  <AlertTriangle className="h-6 w-6 shrink-0" />
                  <div>
                    <div className="font-display text-base font-bold">ALREADY CHECKED IN</div>
                    <div className="text-xs">Duplicate entry blocked — pass already used</div>
                  </div>
                </div>
                <div className="rounded-md bg-white border border-amber-200 p-4 text-xs space-y-1.5">
                  <div className="font-semibold text-slate-900 text-sm">
                    {lastResult.registration.fullName} ({lastResult.registration.registrationNumber})
                  </div>
                  <div className="text-slate-600">
                    Category: <strong>{lastResult.registration.category}</strong> ·{' '}
                    {lastResult.registration.company || 'Independent'}
                  </div>
                  <div className="text-amber-900 font-medium pt-1 tabular-nums">
                    Previous Check-In: {formatDateTime(lastResult.previousCheckInAt)} by{' '}
                    {lastResult.previousCheckInBy}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border-2 border-red-500 bg-red-50 p-5 space-y-2">
                <div className="flex items-center gap-2.5 text-red-800">
                  <XCircle className="h-6 w-6 shrink-0" />
                  <div>
                    <div className="font-display text-base font-bold">INVALID TICKET</div>
                    <div className="text-xs">{lastResult.reason}</div>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-red-700">
                  Scanned payload: {lastResult.scannedToken}
                </div>
              </div>
            )
          ) : (
            <div className="rounded-lg border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
              Ready to scan. Scan an attendee QR code or verify a Registration ID below.
            </div>
          )}

          {/* Manual Attendee Search & Check-in */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 font-display">
                Manual Attendee Search
              </h3>
              <span className="text-[11px] text-slate-500">Confirmed passes only</span>
            </div>
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={attendeeSearch}
                onChange={(e) => setAttendeeSearch(e.target.value)}
                placeholder="Search attendee name, phone, company, or Reg ID..."
                className="w-full rounded-md border border-slate-200 pl-9 pr-3 py-2 text-xs"
              />
            </div>

            <div className="divide-y divide-slate-100">
              {manualCandidates.map((r) => (
                <div key={r.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">
                      {r.fullName}{' '}
                      <span className="font-mono text-slate-500 ml-1">{r.registrationNumber}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {r.category} · {r.company || r.phone}
                    </div>
                  </div>
                  {r.checkedIn ? (
                    <StatusLabel tone="success" label="Checked In" />
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleTokenScanned(r.registrationNumber, 'Manual Search')}
                      className="inline-flex items-center gap-1 rounded bg-[#0F2544] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#16325B] shrink-0"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      Check In
                    </button>
                  )}
                </div>
              ))}
              {manualCandidates.length === 0 && (
                <p className="py-4 text-center text-xs text-slate-400">
                  No confirmed attendees match your query.
                </p>
              )}
            </div>
          </div>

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
                      {log.attendeeName}{' '}
                      <span className="font-mono text-slate-500 ml-1">{log.registrationNumber}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {log.category} · {log.method} · By {log.checkedInByName}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                    {formatDateTime(log.checkedInAt)}
                  </div>
                </div>
              ))}
              {gateCheckInLogs.length === 0 && (
                <p className="py-6 text-center text-xs text-slate-400">
                  No attendees checked in yet for this gate.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
