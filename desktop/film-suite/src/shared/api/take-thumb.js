// A take's small preview from the backend's thumbnail cache (POST /media/feed/thumb): a JPEG of a few KB, made once
// and kept on disk by the backend, instead of a clip frame made again or the whole picture sent here and shrunk.
// Answers '' when there is none (a backend without the route, a preview that could not be made); the caller then
// reads the take its own way, so a tile never shows less than before.

const TAKE_THUMB_ROUTE = '/media/feed/thumb'
// The Media grid's size (FILM_SUITE_THUMB_PX): the Image kept list asks the same one, so both share one kept preview.
const TAKE_THUMB_PX = 320
// The host's answer for a path no route serves ("404: {"detail":"Not Found"}"), never this route's own refusals
// ("404: {"error":{"code":"media_not_found"...}}" for an item of another scope).
const MISSING_ROUTE = /"detail"\s*:\s*"Not Found"|Invalid JSON/

// A backend that does not know the route (the window reloaded, the backend not yet restarted) is not asked again for
// a while: every tile would otherwise pay one refused request before its own read. Asked again after the pause, so a
// backend that comes back with the route is used without a window reload.
const MISSING_PAUSE_MS = 5 * 60_000
let missingUntil = 0

/** The data URL of the kept preview of one take (`studio:` clip or `imgjob_` picture) of a scope, or ''. */
async function takeThumb(call, ownerScope, itemId, size = TAKE_THUMB_PX) {
  if (Date.now() < missingUntil || typeof call !== 'function' || typeof ownerScope !== 'string' || typeof itemId !== 'string' || !ownerScope || !itemId) return ''
  try {
    const payload = await call(TAKE_THUMB_ROUTE, {
      method: 'POST',
      body: { schema: 'studio.media-feed/1', kind: 'media_feed_thumb', owner_scope: ownerScope, item_id: itemId, size },
      timeoutMs: 60_000
    })
    if (!payload || payload.error || typeof payload.data_base64 !== 'string' || !payload.data_base64) return ''
    return `data:${payload.mime_type || 'image/jpeg'};base64,${payload.data_base64}`
  } catch (error) {
    if (MISSING_ROUTE.test(String((error && error.message) || error))) missingUntil = Date.now() + MISSING_PAUSE_MS
    return ''
  }
}

export { TAKE_THUMB_PX, TAKE_THUMB_ROUTE, takeThumb };
