# Channeliam Print Agent

Optional helper for **automatic badge printing without a print dialog**.

Browsers cannot print silently on their own. Without this agent the CRM opens
the browser print dialog (recorded as *Sent to Print Dialog*). With it, the CRM
sends the badge PDF to this agent, which submits it to the OS spooler
(recorded as *Printed*, or *Failed* with the reason).

## Setup (per check-in laptop)

1. Install Node.js 18+.
2. Windows: install [SumatraPDF](https://www.sumatrapdfreader.org/) (or put `SumatraPDF.exe` next to `agent.js`).
   macOS/Linux: CUPS `lp` is used.
3. Start:
   ```powershell
   $env:PRINT_AGENT_TOKEN = "<random 32+ chars>"; node agent.js
   ```
4. In the CRM → QR Scanner → **Print Station**: mode *Print Agent*, URL `http://127.0.0.1:9123`,
   paste the same token, click **Test Agent**, choose the printer and paper size,
   enable **Auto-print on successful scan**.

The agent listens on `127.0.0.1` only and rejects requests without the token.
Set `PRINT_AGENT_ORIGINS=https://your-crm-domain` to restrict which site may use it.

## Alternative without the agent

Chrome kiosk printing prints to the default printer with no dialog:
`chrome.exe --kiosk-printing --app=https://your-crm-domain` (set the badge printer as the OS default).
The CRM still records *Sent to Print Dialog*, because the browser gives no confirmation.
