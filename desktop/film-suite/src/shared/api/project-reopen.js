// A Continuo backend that started again (Hermes restarted its gateway, the plugin reloaded) holds no open project
// until one is opened again, and it never opens one by itself for a page call. A page that stayed open then got
// "not open" on every project call (project_not_open, image_film_unavailable, project_unavailable): Generate,
// Import, the keyframe picture, a running picture's status. Every page call goes through this one wrapper: when a
// call for the project the page shows is refused that way, the project is opened again the way the page opens it
// (/projects/open-recent) and the refused call is sent once more, unchanged, so its operation_id and the backend's own
// idempotency hold. One opening serves every call refused at the same time; a call is sent again at most once; a
// call for another project, or after the page closed or switched the project, is answered as it came. When the project
// opens but its Image state does not (modules.image unavailable, for example a stored job no longer reads), opening
// again cannot help: the refusal is answered as it came, and the project stays open for Video, Audio and Cut.

const NOT_OPEN = new Set(['project_not_open', 'image_film_unavailable', 'project_unavailable'])
const PROJECT_ID = /^prj_[0-9a-f]{32}$/
const OWNER_PREFIX = 'film_owner:'
// The opening routes themselves are never sent again from here.
const OPENING_PATH = /^\/projects\/(?:open|open-recent|create)(?:[?#]|$)/
// After an opening, the calls refused in the same moment are sent again without opening once more; a later refusal
// (the backend started again) opens again. Bounds the openings to one per this many milliseconds.
const REOPEN_SETTLE_MS = 10_000

let failedHandler = null

/** The project session's answer to an opening that failed (it shows the reason on Start). */
function onProjectReopenFailed(handler) {
  failedHandler = typeof handler === 'function' ? handler : null
}

const projectOfScope = value => (typeof value === 'string' && value.startsWith(OWNER_PREFIX) ? value.slice(OWNER_PREFIX.length) : null)

/** The one project a call names (owner_scope, project_id, project_ref, or the same in its query), else null. */
function requestedProject(path, options) {
  const body = options && options.body && typeof options.body === 'object' && !Array.isArray(options.body) ? options.body : {}
  const named = [projectOfScope(body.owner_scope), body.project_id, body.project_ref && body.project_ref.project_id]
  const query = String(path || '').split('?')[1]
  if (query) {
    const params = new URLSearchParams(query.split('#')[0])
    named.push(projectOfScope(params.get('scope')), projectOfScope(params.get('owner_scope')), params.get('project_id'))
  }
  const ids = named.filter(id => typeof id === 'string' && PROJECT_ID.test(id))
  return ids.length && ids.every(id => id === ids[0]) ? ids[0] : null
}

/** The error code of an answer: a resolved `{error: {code}}`, or the host's thrown "<status>: <json body>". */
function answerCode(outcome) {
  if ('value' in outcome) {
    const error = outcome.value && typeof outcome.value === 'object' ? outcome.value.error : null
    return error && typeof error.code === 'string' ? error.code : ''
  }
  const match = /^(\d{3}):\s*([\s\S]*)$/.exec(String((outcome.error && outcome.error.message) || ''))
  if (!match) return ''
  try {
    const body = JSON.parse(match[2])
    return body && body.error && typeof body.error.code === 'string' ? body.error.code : ''
  } catch {
    return ''
  }
}

const deliver = outcome => ('value' in outcome ? outcome.value : Promise.reject(outcome.error))

/** The status of a thrown host error ("<status>: ..."), else 0. */
const thrownStatus = error => Number((/^(\d{3}):/.exec(String((error && error.message) || '')) || [])[1]) || 0

const imageDown = payload => Boolean(payload && payload.modules && payload.modules.image && payload.modules.image.state === 'unavailable')

/**
 * `raw`: the host's ctx.rest. `shown()`: `{ projectId, epoch, imageDown }` of the project the page shows, else null;
 * `imageDown`: the project's open answer said its Image state could not come up.
 * Answers a rest function with the same contract as `raw`.
 */
function withProjectReopen(raw, shown) {
  const opening = new Map() // project|epoch -> Promise<boolean>
  const openedAt = new Map() // project|epoch -> time of the last opening that answered the project
  const failed = new Set() // project|epoch whose opening answered a refusal: not tried again in that epoch

  function reopen(projectId, epoch) {
    const key = `${projectId}|${epoch}`
    if (opening.has(key)) return opening.get(key)
    if (failed.has(key)) return Promise.resolve(false)
    if (Date.now() - (openedAt.get(key) || -Infinity) < REOPEN_SETTLE_MS) return Promise.resolve(true)
    const run = Promise.resolve()
      .then(() => raw('/projects/open-recent', { method: 'POST', body: { project_id: projectId }, timeoutMs: 30_000 }))
      .then(payload => {
        if (payload && payload.project && payload.project.project_id === projectId) {
          if (imageDown(payload)) {
            failed.add(key)  // the project is open; its Image state is what fails, and no opening changes that
            return false
          }
          openedAt.set(key, Date.now())
          return true
        }
        failed.add(key)
        if (failedHandler) failedHandler(projectId, epoch, payload || null)
        return false
      }, error => {
        failed.add(key)
        const status = thrownStatus(error)
        if (failedHandler) failedHandler(projectId, epoch, status ? { error: { code: `http_${status}` } } : null)
        return false
      })
      .finally(() => opening.delete(key))
    opening.set(key, run)
    return run
  }

  const sameProject = (before, projectId) => {
    const now = shown()
    return Boolean(now && now.projectId === projectId && now.epoch === before.epoch)
  }

  return async function rest(path, options) {
    const projectId = OPENING_PATH.test(String(path || '')) ? null : requestedProject(path, options)
    const before = projectId ? shown() : null
    if (!before || before.projectId !== projectId || before.imageDown) return raw(path, options)
    let first
    try {
      first = { value: await raw(path, options) }
    } catch (error) {
      first = { error }
    }
    if (!NOT_OPEN.has(answerCode(first)) || !sameProject(before, projectId)) return deliver(first)
    const opened = await reopen(projectId, before.epoch)
    if (!opened || !sameProject(before, projectId)) return deliver(first)
    return raw(path, options)
  }
}

export { onProjectReopenFailed, requestedProject, withProjectReopen };
