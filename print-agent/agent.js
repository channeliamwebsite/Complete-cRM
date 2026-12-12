/**
 * Channeliam Event CRM — local badge print agent.
 *
 * Runs on the check-in laptop next to the badge printer. The CRM page POSTs a
 * badge PDF to http://127.0.0.1:9123/print and this agent hands it to the OS
 * print spooler without a dialog. Node built-ins only.
 *
 *   PRINT_AGENT_TOKEN=some-long-random-string node agent.js
 *
 * Env:
 *   PRINT_AGENT_PORT     default 9123
 *   PRINT_AGENT_TOKEN    required shared secret (paste the same value in the CRM Print Station settings)
 *   PRINT_AGENT_ORIGINS  comma list of allowed CRM origins (default: any https origin + localhost)
 *   DEFAULT_PRINTER      printer used when the request does not name one
 *   SUMATRA_PATH         Windows only: path to SumatraPDF.exe (default: looks next to agent / Program Files)
 *
 * "Printed" in the CRM means the OS spooler accepted the job; physical output
 * (paper jam, out of cards) must still be watched by the station volunteer.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const VERSION = '1.0.0';
const PORT = Number(process.env.PRINT_AGENT_PORT || 9123);
const TOKEN = process.env.PRINT_AGENT_TOKEN || '';
const ORIGINS = (process.env.PRINT_AGENT_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const MAX_BYTES = 10 * 1024 * 1024;

if (TOKEN.length < 16) {
  console.error('Set PRINT_AGENT_TOKEN to a random string of at least 16 characters.');
  process.exit(1);
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function originAllowed(origin) {
  if (!origin) return true;
  if (ORIGINS.length) return ORIGINS.includes(origin);
  return origin.startsWith('https://') || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && originAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Agent-Token, X-Printer-Name');
    // Chrome Private Network Access preflight (https page → localhost)
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 60000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).toString().trim()));
      else resolve(stdout.toString());
    });
  });
}

function findSumatra() {
  const candidates = [
    process.env.SUMATRA_PATH,
    path.join(__dirname, 'SumatraPDF.exe'),
    'C:\\Program Files\\SumatraPDF\\SumatraPDF.exe',
    path.join(process.env.LOCALAPPDATA || '', 'SumatraPDF', 'SumatraPDF.exe'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p));
}

async function listPrinters() {
  try {
    if (process.platform === 'win32') {
      const out = await run('powershell.exe', ['-NoProfile', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name']);
      return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    }
    const out = await run('lpstat', ['-e']);
    return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

async function printPdf(file, printer) {
  if (process.platform === 'win32') {
    const sumatra = findSumatra();
    if (!sumatra) throw new Error('SumatraPDF.exe not found. Install it or set SUMATRA_PATH.');
    const args = printer ? ['-print-to', printer] : ['-print-to-default'];
    args.push('-print-settings', 'noscale', '-silent', file);
    await run(sumatra, args);
    return;
  }
  const args = printer ? ['-d', printer, file] : [file];
  await run('lp', args);
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.writeHead(204).end();
  if (req.headers.origin && !originAllowed(req.headers.origin)) return send(res, 403, { error: 'origin not allowed' });
  if (!safeEqual(req.headers['x-agent-token'] || '', TOKEN)) return send(res, 401, { error: 'bad token' });

  if (req.method === 'GET' && req.url === '/health') {
    return send(res, 200, { ok: true, version: VERSION, platform: process.platform, printers: await listPrinters() });
  }

  if (req.method === 'POST' && req.url === '/print') {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BYTES) req.destroy();
      else chunks.push(c);
    });
    req.on('end', async () => {
      const pdf = Buffer.concat(chunks);
      if (pdf.subarray(0, 5).toString() !== '%PDF-') return send(res, 400, { error: 'body must be a PDF' });
      const printer = String(req.headers['x-printer-name'] || process.env.DEFAULT_PRINTER || '').trim();
      const file = path.join(os.tmpdir(), `badge-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.pdf`);
      try {
        fs.writeFileSync(file, pdf);
        await printPdf(file, printer);
        console.log(new Date().toISOString(), 'printed', printer || '(default)', `${pdf.length} bytes`);
        send(res, 200, { ok: true, printer: printer || 'default' });
      } catch (err) {
        console.error(new Date().toISOString(), 'print failed:', err.message);
        send(res, 500, { error: err.message });
      } finally {
        fs.rm(file, { force: true }, () => undefined);
      }
    });
    return;
  }
  send(res, 404, { error: 'not found' });
});

// Bind to loopback only: never reachable from the venue network.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Channeliam print agent v${VERSION} listening on http://127.0.0.1:${PORT}`);
});
