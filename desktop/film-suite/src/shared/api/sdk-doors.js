// The Hermes SDK's OS and folder doors (ctx.os, ctx.files), held in a leaf module: shared/util and the thumbnails
// import it without pulling in the page (runtime.js imports the whole page; importing it from a leaf made an import
// cycle). runtime.js register() hands the doors over through setSdkDoors.
let os = null
// ctx.rest, for leaf modules that must not import runtime.js (it imports the whole page).
let restDoor = null
const leafRest = (path, opts) => (restDoor ? restDoor(path, opts) : Promise.reject(new Error('Not available in this version')))
// The host's folder door (ctx.files): folders the artist granted Continuo through the app's own picker.
let files = null
// The granted folders as last read ({ id, name, path }); refreshed on register and after every grant.
let grants = []

const slashes = value => String(value || '').replace(/^file:\/\//i, '').replace(/\\/g, '/').replace(/\/+$/, '')
const caseless = value => (/^[a-z]:\//i.test(value) ? value.toLowerCase() : value)

// MED-102 (w41-safe): the backend cannot read the host's grants, so every fresh read of them is reported
// (PUT /projects/folder-grants); a folder taken back in Hermes Settings > Plugins is then read by no route, in any
// project, until it is granted again. Only a list the host answered is reported (a failed read reports nothing);
// an older backend (404) is not asked again this session.
let reported = null
let reportOff = false
function reportGrants(list) {
  if (reportOff || !restDoor) return
  const granted = list.map(row => (row && typeof row.path === 'string' ? row.path : '')).filter(Boolean)
  const key = JSON.stringify(granted)
  if (key === reported) return
  reported = key
  void Promise.resolve(restDoor('/projects/folder-grants', { method: 'PUT', body: { granted }, timeoutMs: 10_000 })).catch(error => {
    reported = null
    if (/\b404\b|Not Found|Invalid JSON/.test(String((error && error.message) || error))) reportOff = true
  })
}

function refreshGrants() {
  if (!files || typeof files.folders !== 'function') return Promise.resolve(grants)
  return Promise.resolve(files.folders()).then(list => { grants = Array.isArray(list) ? list : []; reportGrants(grants); return grants }).catch(() => grants)
}

// The host's Settings page has no event for a revoke: the list is read again when the page comes back into view
// and every 15 s while it is shown (one small read; the report goes out only when the list changed).
let watching = false
function watchGrants() {
  // A host without a page (no event listeners) is not watched: there is no view to come back into.
  if (watching || typeof document === 'undefined' || typeof window === 'undefined') return
  if (typeof window.addEventListener !== 'function' || typeof document.addEventListener !== 'function') return
  watching = true
  const again = () => { if (document.visibilityState !== 'hidden') void refreshGrants() }
  window.addEventListener('focus', again)
  document.addEventListener('visibilitychange', again)
  setInterval(again, 15_000)
}

/** One file through the host's open dialog (ctx.os.pickOpenPath); '' on cancel or when the host has no dialog. */
function pickOpenFile({ filters, defaultPath, title } = {}) {
  if (!os || typeof os.pickOpenPath !== 'function') return Promise.resolve('')
  const options = { ...(filters ? { filters } : {}), ...(defaultPath ? { defaultPath } : {}), ...(title ? { title } : {}) }
  return Promise.resolve(os.pickOpenPath(options)).then(path => (typeof path === 'string' ? path : '')).catch(() => '')
}

/** Whether the host can ask for a folder (ctx.files.requestFolder). */
const canRequestFolder = () => Boolean(files && typeof files.requestFolder === 'function')

/** A folder through the app's own folder picker; the folder becomes a grant the artist sees (and can revoke) in
 *  Settings › Plugins. Resolves its path, or '' on cancel, refusal or an older host. */
async function requestFolder() {
  if (!canRequestFolder()) return ''
  try {
    const result = await files.requestFolder()
    if (!result || !result.ok || !result.folder || typeof result.folder.path !== 'string') return ''
    grants = [...grants.filter(row => row.id !== result.folder.id), result.folder]
    void refreshGrants()
    return result.folder.path
  } catch {
    return ''
  }
}

/** The granted folder that holds `path` and the path inside it, or null. */
function grantFor(path) {
  const target = slashes(path)
  const key = caseless(target)
  let best = null
  for (const row of grants) {
    const root = slashes(row && row.path)
    if (!root) continue
    const rootKey = caseless(root)
    if (!key.startsWith(rootKey + '/')) continue
    if (!best || root.length > best.root.length) best = { id: row.id, root, rel: target.slice(root.length + 1) }
  }
  return best
}

const SOUND_MIME = { wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg' }

/** A local file as a data: URL through ctx.files.readDataUrl (16 MiB at most), only inside a granted folder;
 *  '' otherwise. The host types pictures only, so a sound gets its type from its extension here. */
async function readGrantedDataUrl(path) {
  if (!files || typeof files.readDataUrl !== 'function' || !path) return ''
  // A grant made or revoked in Settings since the last read: read the list once more before giving up.
  const grant = grantFor(path) || (await refreshGrants(), grantFor(path))
  if (!grant) return ''
  try {
    const result = await files.readDataUrl(grant.id, grant.rel)
    const url = result && result.ok && typeof result.url === 'string' ? result.url : ''
    const ext = String(grant.rel).split('.').pop().toLowerCase()
    return url.startsWith('data:application/octet-stream;') && SOUND_MIME[ext] ? url.replace('data:application/octet-stream;', `data:${SOUND_MIME[ext]};`) : url
  } catch {
    return ''
  }
}


// The host's answers that mean "no access to this folder" (plugin-files.ts), as against a file that is not there.
const NO_ACCESS = /^(not-granted|folder-missing|folder-changed|protected|outside-folder)$/

/** Whether the host can move a file to the OS trash (ctx.files.trash; older hosts have no trash and no stat). */
const canTrash = () => Boolean(files && typeof files.trash === 'function' && typeof files.stat === 'function' && typeof files.readText === 'function')

/** Whether `path` is the file the backend measured, inside a granted folder: same size and the same modification time
 *  to the millisecond (the folder itself is proven the backend's by sameFolderCheck). Resolves { ok, grant } or
 *  { ok: false, code }. */
async function trashCheck(path, bytes, mtimeMs) {
  if (!canTrash()) return { ok: false, code: 'no_trash' }
  const grant = grantFor(path) || (await refreshGrants(), grantFor(path))
  if (!grant) return { ok: false, code: 'no_access' }
  const st = await Promise.resolve(files.stat(grant.id, grant.rel)).catch(() => null)
  if (!st || !st.ok) return { ok: false, code: st && NO_ACCESS.test(String(st.error)) ? 'no_access' : 'other_machine' }
  if (!st.exists || st.isDirectory || Number(st.size) !== Number(bytes) || !(Math.abs(Number(st.mtimeMs) - Number(mtimeMs)) <= 2)) return { ok: false, code: 'other_machine' }
  return { ok: true, grant }
}

/** Whether this page sees the backend's folder: the backend wrote a short-lived check file with a random text beside
 *  the take; reading the same text back through the grant proves the same folder on the same computer (a copy of the
 *  project elsewhere, even with equal sizes and times, has no such file). Resolves { ok } or { ok: false, code }. */
async function sameFolderCheck(probe) {
  if (!probe || typeof probe.path !== 'string' || typeof probe.nonce !== 'string') return { ok: false, code: 'other_machine' }
  if (!files || typeof files.readText !== 'function') return { ok: false, code: 'no_trash' }
  const readVia = grant => Promise.resolve(files.readText(grant.id, grant.rel)).catch(() => null)
  let grant = grantFor(probe.path) || (await refreshGrants(), grantFor(probe.path))
  if (!grant) return { ok: false, code: 'no_access' }
  let read = await readVia(grant)
  // A grant taken back in Settings since the last read: read the list again before deciding.
  if (read && !read.ok && NO_ACCESS.test(String(read.error))) {
    await refreshGrants()
    grant = grantFor(probe.path)
    read = grant ? await readVia(grant) : null
    if (!read || (!read.ok && NO_ACCESS.test(String(read.error)))) return { ok: false, code: 'no_access' }
  }
  return read && read.ok && read.text === probe.nonce ? { ok: true } : { ok: false, code: 'other_machine' }
}

/** Move one checked file to the OS trash; { ok } or { ok: false, error, message } (the host never deletes instead). */
async function trashGranted(grant) {
  try {
    const result = await files.trash(grant.id, grant.rel)
    return result && result.ok ? { ok: true } : { ok: false, error: (result && result.error) || 'io-error', message: (result && result.message) || '' }
  } catch (error) {
    return { ok: false, error: 'io-error', message: String((error && error.message) || error) }
  }
}

/** Whether the host's SDK can show a file in the OS file manager (ctx.os.revealPath, w39-p2-tester item 3). */
const canRevealPath = () => Boolean(os && typeof os.revealPath === 'function')

function setSdkDoors(ctx) {
  os = (ctx && ctx.os) || null
  restDoor = ctx && typeof ctx.rest === 'function' ? (...a) => ctx.rest(...a) : null
  files = (ctx && ctx.files) || null
  reported = null
  void refreshGrants()
  if (files && typeof files.folders === 'function') watchGrants()
}

export { canRequestFolder, canRevealPath, canTrash, grantFor, leafRest, os, pickOpenFile, readGrantedDataUrl, refreshGrants, requestFolder, sameFolderCheck, setSdkDoors, trashCheck, trashGranted };
