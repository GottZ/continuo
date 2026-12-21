'use strict'
// Fixed clock zone and locale for every gate check (lane w8-gate, item 3).
// Node side: requiring this sets TZ for this process (Node re-reads TZ on assignment) and for every child it
// starts (Python fixture computations, the script backend), so local-day math in a check (setHours, getDate)
// is the same on any machine. Browser side: CONTEXT goes into every newContext()/newPage() of the harnesses
// (mount.cjs, the page-live runner), so the page's Date, Intl and toLocale* answer the same zone and locale.
// The machine's own clock, zone and locale must never decide a check.
const TIMEZONE = 'Europe/Berlin'
const LOCALE = 'en-US'
process.env.TZ = TIMEZONE
// Same rule for the backend children (fixture computations): the test-session switch of comfy_endpoint.py, as
// tests/backend/conftest.py sets it. Without it every registry target validation reads the artist's Hermes config
// (an input no gate cache key covers) and, where Hermes' config reader cannot import, retries that import on every
// call (about 5000 per catalog, 5-10 s per fixture start); with it no child probes 8188/8000 either.
process.env.FILM_SUITE_COMFY_NO_PROBE = '1'
const CONTEXT = Object.freeze({ locale: LOCALE, timezoneId: TIMEZONE })
module.exports = { TIMEZONE, LOCALE, CONTEXT }
