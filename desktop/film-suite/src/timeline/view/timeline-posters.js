// Poster frames for clip tiles and held stills, read through the same
// owner-checked routes Media uses. Bounded: at most 4 reads at once, cached per scope + ref for the session.
// Lane p6-cut (cut decision 13, CUT-098 / MED-045): a file of the artist's folders (ref file:<sha256>) has no
// studio job, so it asks the poster Media shows for that file (POST /media/thumb, ffmpeg poster at 10 %, disk
// cache) by the path its resolver stream URL already carries; takes keep the feed poster.
import { mediaThumbQuery } from "../../media/feed/normalize-media-item.js";
import { mediaThumbSrc } from "../../media/files/media-file-of.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { rest } from "../../shared/api/runtime.js";
import { contextProject } from "../../project/context/request-context.js";

const POSTER_LIMIT = 4
const POSTER_CACHE_MAX = 400
const cache = new Map() // key -> { url, img } | { failed: true }

function remember(key, value) {
  if (cache.size >= POSTER_CACHE_MAX) cache.delete(cache.keys().next().value)
  cache.set(key, value)
}

function decode(url) {
  return new Promise(resolve => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

/**
 * clips -> { images: Map(ref -> HTMLImageElement), urls: Map(ref -> data URL), version }.
 * Offline clips are never asked for.
 */
const STREAM = 'hermes-media://stream/'
/** The folder file's path from its resolver stream URL (encodeURIComponent of the path), or ''. */
function folderPath(clip) {
  if (!clip || clip.kind !== 'media' || typeof clip.streamUrl !== 'string' || !clip.streamUrl.startsWith(STREAM)) return ''
  try { return decodeURIComponent(clip.streamUrl.slice(STREAM.length)) } catch { return '' }
}

// Lane w22-cut (CUT-177; Resolve's viewer shows the linked original still): a still of the project's folders
// (ref file:<sha256>) has no stream URL, so it is read by ref at viewer size; the backend resolves the path.
const STILL_VIEW_PX = 1920
const FILE_REF = /^file:[0-9a-f]{64}$/
function folderStillRead(ref) {
  return async () => {
    const project = contextProject()
    if (!rest || !project || !project.project_id) throw new Error('unavailable')
    const payload = await rest('/media/thumb', { method: 'POST', body: { ref, project_ref: { project_id: project.project_id }, size: STILL_VIEW_PX, format: 'data_url' }, timeoutMs: 30_000 })
    const url = payload && typeof payload.data_url === 'string' ? payload.data_url : ''
    if (!/^data:image\//.test(url)) throw new Error('unavailable')
    return url
  }
}

/** The poster read of one wanted clip: a folder file through /media/thumb, a take or picture through the feed. */
function posterRead(ownerScope, w, signal) {
  if (w.path) return () => mediaThumbSrc(w.path).then(url => { if (!url) throw new Error('unavailable'); return url })
  if (w.kind === 'image' && w.media && FILE_REF.test(w.ref)) return folderStillRead(w.ref)
  const query = mediaThumbQuery(ownerScope, { id: w.ref, kind: w.kind, label: '' })
  return () => query.queryFn({ signal })
}

function useTimelinePosters(ownerScope, clips) {
  const [version, setVersion] = useState(0)
  const busy = useRef(new Set())
  // A timeline that closes or shows another project stops its reads that wait for a preview still being made, and
  // remembers no failure for them; a change of its clips alone lets the reads in flight finish, and a read that ends
  // after such a change still shows its poster (the newer run skipped it while it was busy).
  const readsStop = useRef(null)
  useEffect(() => {
    const readsGone = typeof AbortController === 'function' ? new AbortController() : null
    readsStop.current = readsGone
    return () => { if (readsGone) readsGone.abort() }
  }, [ownerScope])
  const wanted = clips.filter(c => c && c.ref && !c.offline).map(c => ({ ref: c.ref, kind: c.still ? 'image' : 'video', media: c.kind === 'media', path: folderPath(c) }))
  const keyList = [...new Set(wanted.map(w => w.ref))].join('|')
  useEffect(() => {
    if (!ownerScope) return undefined
    let live = true
    const signal = readsStop.current ? readsStop.current.signal : null
    const queue = [...new Map(wanted.map(w => [w.ref, w])).values()].filter(w => !cache.has(ownerScope + '|' + w.ref))
    let active = 0
    const pump = () => {
      while (live && active < POSTER_LIMIT && queue.length) {
        const w = queue.shift()
        const key = ownerScope + '|' + w.ref
        if (busy.current.has(key) || cache.has(key)) continue
        busy.current.add(key); active += 1
        Promise.resolve().then(posterRead(ownerScope, w, signal)).then(decodeAndKeep(key), () => { if (!(signal && signal.aborted)) remember(key, { failed: true }) })
          .finally(() => { busy.current.delete(key); active -= 1; setVersion(v => v + 1); if (live) pump() })
      }
    }
    const decodeAndKeep = key => async url => { const img = await decode(url); remember(key, img ? { url, img } : { failed: true }) }
    pump()
    return () => { live = false }
  }, [ownerScope, keyList])
  const images = new Map(), urls = new Map()
  if (ownerScope) for (const w of wanted) { const hit = cache.get(ownerScope + '|' + w.ref); if (hit && hit.img) { images.set(w.ref, hit.img); urls.set(w.ref, hit.url) } }
  return { images, urls, version }
}

export { useTimelinePosters }
