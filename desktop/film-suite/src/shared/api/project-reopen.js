// A Continuo backend that started again (Hermes restarted its gateway, the plugin reloaded) holds no open project
// until one is opened again, and it never opens one by itself for a page call. A page that stayed open then got
// "not open" on every project call (project_not_open, image_film_unavailable, project_unavailable): Generate,
// Import, the keyframe picture, a running picture's status. Every page call goes through this one wrapper: when a
// call for the project the page shows is refused that way, the project is opened again the way the page opens it
// (/projects/open-recent), and a call that a second send cannot do twice (sentAgain) is sent once more, unchanged,
// so its operation_id and the backend's own idempotency hold. Any other call gets its refusal; the next one finds
// the project open. One opening serves every call refused at the same time; a call is sent again at most once; a
// call for another project, or after the page closed or switched the project, is answered as it came.
// Opening again is for a backend that started again and nothing else:
// - When the project opened for a call and that same call still does not get through (it is refused again in any
//   way, times out or fails with a 5xx), opening does not fix that route or cannot show that it does
//   (project_unavailable is also the backend's answer for, say, damaged media marks): that route with its not-open
//   codes is answered as it comes until the page opens the project itself, so a poll never opens the project again and
//   again. Every other route is still recovered, also at a later restart. A call that only found an opening made for
//   another call (it was sent before that opening ended) marks nothing: a second restart in between explains its
//   refusal as well.
// - When the project opens but its Image state does not (modules.image unavailable, for example a stored job no
//   longer reads), opening again cannot help either; the project stays open for Video, Audio and Cut.
// - Only an answer that the project file is gone (DEFINITIVE) takes the page to Start, as a failed restore does. From
//   /projects/open-recent that is project_manifest_missing: the folder is there, its project.json is not. A folder that
//   is gone as a whole answers project_unavailable there, as an offline folder does. Anything else (no answer, a 5xx,
//   project_busy, project_unavailable, a project that is not in the recent list) keeps the page and its unsaved work
//   where they are, answers the refused call as it came and allows a later opening, after a wait that doubles each
//   time, at most REOPEN_WAIT_MAX_MS.

const NOT_OPEN = new Set(['project_not_open', 'image_film_unavailable', 'project_unavailable'])
// project_not_found is not among them: /projects/open-recent answers it when the id is not in the recent list (12
// entries, also an empty or a quarantined list), which says nothing about the project's folder.
const DEFINITIVE = new Set(['project_manifest_missing', 'project_folder_missing', 'project_scope_mismatch'])
const PROJECT_ID = /^prj_[0-9a-f]{32}$/
const OWNER_PREFIX = 'film_owner:'
// The opening routes themselves are never sent again from here.
const OPENING_PATH = /^\/projects\/(?:open|open-recent|create)(?:[?#]|$)/
// A call that is not sent again (it carries no proof of its own) opens the project at most once in REOPEN_SETTLE_MS.
// A passing failure waits this long before the next opening, twice as long after each further one, at most
// REOPEN_WAIT_MAX_MS.
const REOPEN_SETTLE_MS = 10_000
const REOPEN_WAIT_MAX_MS = 300_000
const NOT_OPENED = Object.freeze({ opened: false, fresh: false })

// What is sent a second time after the opening, decided here only. A second send must not do anything twice:
// - a read or a poll: a GET, or a POST to a route that only reads. Continuo reads by POST when the request carries a
//   body (an owner scope, a project reference); its read routes end in one of these words, and none of them changes
//   the project (a poll such as .../status or /jobs/list may bring a finished result home, once).
// - a call with its own idempotency id: operation_id (Image) or client_request_id (Video's line); the backend answers
//   a repeated id with the first answer instead of running it again.
// - a write against a stated revision (expected_revision): a second write of that revision is refused as a conflict.
// Everything else (adding footage, stems to Media, queueing an export, dismissing jobs, ...) gets the original refusal.
const READ_ROUTE = /\/(?:read|status|list|feed|poster|revisions|peaks|picture|contexts|catalog|thumb|thumbs|probe|health|capabilities)$/
const IDEMPOTENCY_IDS = ['operation_id', 'client_request_id']

let failedHandler = null

/**
 * The project session's answer to an opening that found the project gone: it returns true when the page left the
 * project (Start shows the reason), anything else when it did not (an opening the artist started decides instead).
 */
function onProjectReopenFailed(handler) {
  failedHandler = typeof handler === 'function' ? handler : null
}

// One opening answers every call waiting for it: a handler that throws must not become their answer.
function pageLeft(projectId, epoch, payload) {
  try {
    return Boolean(failedHandler) && failedHandler(projectId, epoch, payload) === true
  } catch {
    return false
  }
}

const projectOfScope = value => (typeof value === 'string' && value.startsWith(OWNER_PREFIX) ? value.slice(OWNER_PREFIX.length) : null)
const bodyOf = options => (options && options.body && typeof options.body === 'object' && !Array.isArray(options.body) ? options.body : {})
const projectOfPart = part => (part && typeof part === 'object' ? part.project_id : null)
const routeOf = path => String(path || '').split(/[?#]/)[0]

/**
 * The one project a call names (owner_scope, project_id, project_ref, target_scope as Add to film names it, or the
 * same in its query), else null; a call that names two projects names none.
 */
function requestedProject(path, options) {
  const body = bodyOf(options)
  const named = [projectOfScope(body.owner_scope), body.project_id, projectOfPart(body.project_ref), projectOfPart(body.target_scope)]
  const query = String(path || '').split('?')[1]
  if (query) {
    const params = new URLSearchParams(query.split('#')[0])
    named.push(projectOfScope(params.get('scope')), projectOfScope(params.get('owner_scope')), params.get('project_id'))
  }
  const ids = named.filter(id => typeof id === 'string' && PROJECT_ID.test(id))
  return ids.length && ids.every(id => id === ids[0]) ? ids[0] : null
}

/** True when a second send of this call cannot do anything twice (see READ_ROUTE above). */
function sentAgain(path, options) {
  const body = bodyOf(options)
  const method = String((options && options.method) || (options && options.body !== undefined ? 'POST' : 'GET')).toUpperCase()
  if (method === 'GET' || (method === 'POST' && READ_ROUTE.test(routeOf(path)))) return true
  return IDEMPOTENCY_IDS.some(key => typeof body[key] === 'string' && body[key] !== '') || Number.isInteger(body.expected_revision)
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

const settled = promise => Promise.resolve(promise).then(value => ({ value }), error => ({ error }))
const deliver = outcome => ('value' in outcome ? outcome.value : Promise.reject(outcome.error))
// The call got through: an answer that is no refusal (a thrown answer, a timeout or a 5xx is not one).
const answered = outcome => 'value' in outcome && answerCode(outcome) === ''

const imageDown = payload => Boolean(payload && payload.modules && payload.modules.image && payload.modules.image.state === 'unavailable')

/** The project a page context shows: `{ projectId, epoch, imageDown }`, else null (no context, loose work). */
function shownProjectOf(context) {
  const projectId = context && context.kind === 'project' && context.project ? context.project.project_id : null
  return typeof projectId === 'string' && projectId ? { projectId, epoch: context.contextEpoch || 0, imageDown: imageDown(context) } : null
}

/**
 * `raw`: the host's ctx.rest. `shown()`: `{ projectId, epoch, imageDown }` of the project the page shows, else null;
 * `imageDown`: the project's open answer said its Image state could not come up. `now`: the clock (tests).
 * Answers a rest function with the same contract as `raw`.
 */
function withProjectReopen(raw, shown, now = Date.now) {
  const projects = new Map() // project|epoch -> what the openings of that project found

  function stateOf(projectId, epoch) {
    const key = `${projectId}|${epoch}`
    if (!projects.has(key)) {
      // opened: openings that succeeded; stops: route|code pairs an opening did not fix; gone: the page left the project.
      projects.set(key, { opening: null, opened: 0, openedAt: -Infinity, imageDown: false, gone: false, stops: new Set(), waitUntil: -Infinity, passing: 0 })
    }
    return projects.get(key)
  }

  // `sentAfter`: the openings that had succeeded when the call was sent; `again`: the call goes again after one.
  // Answers `{ opened, fresh }`; fresh: this call waited for the opening itself.
  function reopen(state, projectId, epoch, sentAfter, again) {
    // An opening succeeded after this call was sent: its refusal is older than that opening, which serves it too.
    if (state.opened > sentAfter) return Promise.resolve({ opened: true, fresh: false })
    if (state.opening) return state.opening
    if (now() < state.waitUntil) return Promise.resolve(NOT_OPENED)
    // Sent after the last opening and refused all the same: the backend may have started again. A call that goes
    // again proves itself (the stop rule below); any other one opens at most once in REOPEN_SETTLE_MS.
    if (!again && now() - state.openedAt < REOPEN_SETTLE_MS) return Promise.resolve(NOT_OPENED)
    state.opening = settled(Promise.resolve().then(() => raw('/projects/open-recent', { method: 'POST', body: { project_id: projectId, bind_subtitles: true }, timeoutMs: 30_000 })))
      .then(outcome => {
        const payload = 'value' in outcome ? outcome.value : null
        if (payload && payload.project && payload.project.project_id === projectId) {
          state.opened += 1
          state.openedAt = now()
          state.passing = 0
          state.imageDown = imageDown(payload)  // the project is open; its Image state is what fails, and no opening changes that
          return state.imageDown ? NOT_OPENED : { opened: true, fresh: true }
        }
        const code = answerCode(outcome)
        if (DEFINITIVE.has(code) && pageLeft(projectId, epoch, payload || { error: { code } })) {
          state.gone = true
          return NOT_OPENED
        }
        state.passing += 1
        state.waitUntil = now() + Math.min(REOPEN_SETTLE_MS * 2 ** (state.passing - 1), REOPEN_WAIT_MAX_MS)
        return NOT_OPENED
      })
      .finally(() => { state.opening = null })
    return state.opening
  }

  const sameProject = (before, projectId) => {
    const current = shown()
    return Boolean(current && current.projectId === projectId && current.epoch === before.epoch)
  }

  // An explicit opening can change the folder behind an ID before its new epoch is visible.
  // The caller's local guard never travels to the host.
  return async function rest(path, options, canRecover = null) {
    const projectId = OPENING_PATH.test(String(path || '')) ? null : requestedProject(path, options)
    const before = projectId ? shown() : null
    if (!before || before.projectId !== projectId || before.imageDown) return raw(path, options)
    const state = stateOf(projectId, before.epoch)
    const sentAfter = state.opened
    const first = await settled(raw(path, options))
    const code = answerCode(first)
    if (!NOT_OPEN.has(code) || !sameProject(before, projectId) || (canRecover && !canRecover())) return deliver(first)
    const stop = `${routeOf(path)}|${code}`
    if (state.gone || state.imageDown || state.stops.has(stop)) return deliver(first)
    const again = sentAgain(path, options)
    const opening = await reopen(state, projectId, before.epoch, sentAfter, again)
    if (!opening.opened || !again || !sameProject(before, projectId) || (canRecover && !canRecover())) return deliver(first)
    const second = await settled(raw(path, options))
    // The project opened for this very call and the call still does not get through: opening does not fix this route,
    // or nothing shows that it does. Its not-open codes open nothing more, else every poll would open the project again.
    // After an opening made for another call, a second restart can explain the refusal: nothing is marked.
    if (opening.fresh && !answered(second)) {
      state.stops.add(stop)
      const secondCode = answerCode(second)
      if (NOT_OPEN.has(secondCode)) state.stops.add(`${routeOf(path)}|${secondCode}`)
    }
    return deliver(second)
  }
}

export { onProjectReopenFailed, requestedProject, sentAgain, shownProjectOf, withProjectReopen };
