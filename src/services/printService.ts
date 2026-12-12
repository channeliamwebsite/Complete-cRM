import { BadgePaperSize, BadgePrintStatus, EventRecord, RegistrationRecord, TicketRecord } from '../types/crm';
import { badgeService } from './badgeService';

/**
 * PRINT STATION
 * =============
 * Browsers do not allow a web page to print silently. Two supported paths:
 *
 * 1. 'browser' (default, works everywhere): the badge PDF is loaded into a
 *    hidden iframe and the browser print dialog opens. Staff press Enter/Print.
 *    For true one-step printing at the desk, run Chrome/Edge in kiosk printing
 *    mode (`--kiosk --kiosk-printing`), which skips the dialog and uses the OS
 *    default printer. We cannot detect from the page whether paper came out,
 *    so these prints are recorded as 'Sent to Print Dialog'.
 *
 * 2. 'agent': the PDF is POSTed to the local print agent (print-agent/ in this
 *    repo) running on the desk laptop at http://127.0.0.1:<port>. The agent
 *    prints silently to the named printer and reports success/failure, so
 *    prints are recorded as 'Printed' or 'Failed'.
 *
 * Station settings are per device (localStorage), because each desk laptop has
 * its own printer.
 */

export interface PrintStationConfig {
  stationId: string;
  stationName: string;
  mode: 'browser' | 'agent';
  agentUrl: string;
  agentToken: string;
  printerName: string;
  paperSize: BadgePaperSize;
  autoPrintOnScan: boolean;
}

const KEY = 'channeliam_print_station_v1';

function randomStationId(): string {
  const b = new Uint8Array(4);
  crypto.getRandomValues(b);
  return `ST-${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export const printService = {
  getConfig(): PrintStationConfig {
    const defaults: PrintStationConfig = {
      stationId: randomStationId(),
      stationName: 'Registration Desk',
      mode: 'browser',
      agentUrl: 'http://127.0.0.1:9123',
      agentToken: '',
      printerName: '',
      paperSize: 'A6',
      autoPrintOnScan: true,
    };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return { ...defaults, ...(JSON.parse(raw) as Partial<PrintStationConfig>) };
    } catch {
      /* ignore */
    }
    localStorage.setItem(KEY, JSON.stringify(defaults));
    return defaults;
  },

  saveConfig(patch: Partial<PrintStationConfig>): PrintStationConfig {
    const next = { ...this.getConfig(), ...patch };
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  },

  /** Device identifier recorded on every check-in from this browser. */
  getDeviceId(): string {
    return this.getConfig().stationId;
  },

  async checkAgent(): Promise<{ ok: boolean; message: string; printers?: string[] }> {
    const cfg = this.getConfig();
    try {
      const res = await fetch(`${cfg.agentUrl.replace(/\/$/, '')}/health`, {
        headers: cfg.agentToken ? { 'X-Agent-Token': cfg.agentToken } : undefined,
      });
      if (!res.ok) return { ok: false, message: `Agent responded ${res.status}` };
      const body = (await res.json()) as { printers?: string[]; version?: string };
      return { ok: true, message: `Print agent reachable (v${body.version || '?'})`, printers: body.printers };
    } catch (err) {
      return { ok: false, message: `Print agent not reachable at ${cfg.agentUrl}: ${(err as Error).message}` };
    }
  },

  /**
   * Generates the category badge(s) and sends them to the station's printer.
   * Returns the status to record. Never throws for printer problems — returns 'Failed'.
   */
  async printBadges(
    registrations: RegistrationRecord[],
    opts?: { tickets?: TicketRecord[]; events?: EventRecord[]; paperSize?: BadgePaperSize }
  ): Promise<{ status: BadgePrintStatus; method: 'Browser Dialog' | 'Print Agent'; error?: string }> {
    const cfg = this.getConfig();
    const paper = opts?.paperSize || cfg.paperSize;
    const doc = await badgeService.buildBadgesPdf(registrations, paper, opts);
    const blob = doc.output('blob');

    if (cfg.mode === 'agent') {
      try {
        const res = await fetch(`${cfg.agentUrl.replace(/\/$/, '')}/print`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/pdf',
            'X-Printer-Name': cfg.printerName,
            ...(cfg.agentToken ? { 'X-Agent-Token': cfg.agentToken } : {}),
          },
          body: blob,
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          return { status: 'Failed', method: 'Print Agent', error: `Agent error ${res.status} ${text}`.trim() };
        }
        return { status: 'Printed', method: 'Print Agent' };
      } catch (err) {
        return { status: 'Failed', method: 'Print Agent', error: (err as Error).message };
      }
    }

    try {
      await printBlobViaIframe(blob);
      return { status: 'Sent to Print Dialog', method: 'Browser Dialog' };
    } catch (err) {
      return { status: 'Failed', method: 'Browser Dialog', error: (err as Error).message };
    }
  },

  /** Opens the badge PDF in a new tab for preview (no print accounting). */
  async previewBadge(registration: RegistrationRecord, opts?: { tickets?: TicketRecord[]; paperSize?: BadgePaperSize }) {
    const cfg = this.getConfig();
    const doc = await badgeService.buildBadgesPdf([registration], opts?.paperSize || cfg.paperSize, opts);
    const url = URL.createObjectURL(doc.output('blob'));
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  },
};

function printBlobViaIframe(blob: Blob): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.src = url;
    const cleanup = () => {
      setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(url);
      }, 60_000);
    };
    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        cleanup();
        resolve();
      } catch (err) {
        // Some browsers (Firefox/Safari PDF viewers) block scripted print in iframes: open a tab instead.
        window.open(url, '_blank', 'noopener');
        cleanup();
        reject(new Error(`Automatic print blocked by browser; badge opened in a new tab. ${(err as Error).message}`));
      }
    };
    document.body.appendChild(iframe);
  });
}
