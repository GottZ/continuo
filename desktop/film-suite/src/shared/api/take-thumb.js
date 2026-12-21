// A take's small preview from the backend's thumbnail cache (POST /media/feed/thumb): a JPEG of a few KB, made once
// and kept on disk by the backend, instead of a clip frame made again or the whole picture sent here and shrunk.
// A preview the backend is still making answers "pending" (202 thumb_pending): its job waits for a worker, so the
// page asks again and never reads the take another way meanwhile, which would decode the same take a second time.
// The take's own read is for a backend without the route and for a preview the backend refused or could not make, so
// a tile never shows less than before.

const TAKE_THUMB_ROUTE = '/media/feed/thumb'
// The Media grid's size (FILM_SUITE_THUMB_PX): the Image kept list asks the same one, so both share one kept preview.
const TAKE_THUMB_PX = 320
// The host's answer for a path no route serves ("404: {"detail":"Not Found"}"), never this route's own refusals
// ("404: {"error":{"code":"media_not_found"...}}" for an item of another scope).
const MISSING_ROUTE = /"detail"\s*:\s*"Not Found"|Invalid JSON/
// "Still being made", also when a host hands the answer over as a thrown error. A host timeout says nothing more about
// the job: it may still be queued, so it is asked again like "pending" (the route itself answers within seconds).
// Hermes Desktop words its deadline "Timed out connecting to Hermes backend after 60000ms" (also behind the IPC
// bridge's "Error invoking remote method ..." prefix), the Webapp "Request timed out after 60000ms: <path>". An
// older Webapp (Hermes before commit 230ed822d3f) ends it with the browser's AbortError; the page hands the host no
// signal of its own, so that abort is the host's deadline too. A lost or refused connection is no deadline: the
// take's own read.
const THUMB_PENDING = /"code"\s*:\s*"thumb_pending"|\btimed out (?:connecting to hermes backend )?after\b/i
const hostDeadline = error => Boolean(error && error.name === 'AbortError')
// A guard against a backend that never finishes, not a wait limit: a job always ends (each drawing has its own time
// limit) and a long backlog drains, so a tile asks as long as it is shown. Past this it shows the item as unavailable,
// still without a second read of the take.
const THUMB_PENDING_MAX_MS = 15 * 60_000
const ASK_AGAIN_MS = { min: 50, standard: 500, max: 5_000 }

// A backend that does not know the route (the window reloaded, the backend not yet restarted) is not asked again for
// a while: every tile would otherwise pay one refused request before its own read. Asked again after the pause, so a
// backend that comes back with the route is used without a window reload.
const MISSING_PAUSE_MS = 5 * 60_000
let missingUntil = 0

const unwanted = signal => Boolean(signal && signal.aborted)

/** Wait ms, or less when the signal aborts meanwhile. */
function pauseOrStop(ms, signal) {
  if (unwanted(signal)) return Promise.resolve()
  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer)
      if (signal && typeof signal.removeEventListener === 'function') signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (signal && typeof signal.addEventListener === 'function') signal.addEventListener('abort', done, { once: true })
  })
}

const askAgainIn = value => (Number.isFinite(value) ? Math.min(ASK_AGAIN_MS.max, Math.max(ASK_AGAIN_MS.min, value)) : ASK_AGAIN_MS.standard)

/**
 * The kept preview of one take (`studio:` clip or `imgjob_` picture) of a scope: its data URL; '' when the page reads
 * the take its own way (no such route, or the backend refused or could not make this preview); null when nothing more
 * is to be read (the signal aborted, or the backend still had the job pending after THUMB_PENDING_MAX_MS).
 */
async function takeThumb(call, ownerScope, itemId, size = TAKE_THUMB_PX, signal = null) {
  if (Date.now() < missingUntil || typeof call !== 'function' || typeof ownerScope !== 'string' || typeof itemId !== 'string' || !ownerScope || !itemId) return ''
  const until = Date.now() + THUMB_PENDING_MAX_MS
  for (;;) {
    if (unwanted(signal)) return null
    let wait = null
    try {
      const payload = await call(TAKE_THUMB_ROUTE, {
        method: 'POST',
        body: { schema: 'studio.media-feed/1', kind: 'media_feed_thumb', owner_scope: ownerScope, item_id: itemId, size },
        timeoutMs: 60_000
      })
      if (payload && !payload.error && typeof payload.data_base64 === 'string' && payload.data_base64) {
        return `data:${payload.mime_type || 'image/jpeg'};base64,${payload.data_base64}`
      }
      if (!(payload && payload.error && payload.error.code === 'thumb_pending')) return ''
      wait = payload.retry_after_ms
    } catch (error) {
      const text = String((error && error.message) || error)
      if (MISSING_ROUTE.test(text)) {
        missingUntil = Date.now() + MISSING_PAUSE_MS
        return ''
      }
      if (!THUMB_PENDING.test(text) && !hostDeadline(error)) return ''
    }
    if (Date.now() >= until) return null
    await pauseOrStop(askAgainIn(wait), signal)
  }
}

/**
 * A take's thumbnail: the kept preview, else what `read()` answers (the take's own read). The signal is checked after
 * the preview request and before `read()`, so a tile that went away or a list that moved on never starts the take's
 * own read. Rejects when the caller stopped wanting it or the backend's job was still pending.
 */
async function takeThumbOr(call, ownerScope, itemId, size, read, signal = null) {
  const kept = await takeThumb(call, ownerScope, itemId, size, signal)
  if (kept) return kept
  if (unwanted(signal)) throw new Error('The thumbnail is no longer wanted.')
  if (kept === null) throw new Error('The preview is still being made.')
  return read()
}

export { TAKE_THUMB_PX, TAKE_THUMB_ROUTE, takeThumb, takeThumbOr };
