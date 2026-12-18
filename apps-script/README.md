# A-Dubz v1 Google Apps Script Backend

Dedicated single-file backend targeting **A-Dubz v1 State** (`1eXUHLFbrAFtcICceOZ0rAM4ZThxOW-ewAs7UgM5ABNs`), completely isolated from WEBZ v2 / v3.

## Script Properties
- `ADUBZ_PORTAL_AUTH_TOKEN` — Shared app token matching `js/config.js`
- `ADUBZ_EMPLOYER_BEARER_TOKEN` — 24h eFactoryPro Bearer token (set via Web App auth prompt / Settings)

## Trigger
Run `installTriggers()` once to create the `scheduledStatusSync` (every 1 minute) trigger.
