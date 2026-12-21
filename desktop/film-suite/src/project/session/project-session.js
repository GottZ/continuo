// Suite-level project decision: one owner for the whole Film Suite page
// (Image, Shoot, Music, Media). The chooser is the page's start screen
// (project/start), not a view inside the Shoot workbench. Guards moved here unchanged from the
// old ShootPane: restore race token, fail-closed load, dirty transition guard,
// active-work block.
import { SHOOT_CONTEXT_NO_PROJECT, SHOOT_CONTEXT_PROJECT, activeWorkBlocker, copyProjectSetup, currentShootState, failClosedShootSession, resolveShootSession, shootSessionStorage, writeShootSession } from "../context/project-state-keys.js";
import { shootDirtyTransitionGuard, shootDraftUnsaved } from "../dirty-guard.js";
import { nextContextEpoch } from "../epoch.js";
import { usePluginEvent, usePollInterval } from "../../shared/api/plugin-events.js";
import { rest } from "../../shared/api/runtime.js";
import { onProjectReopenFailed } from "../../shared/api/project-reopen.js";
import { $shootContext } from "../../shared/api/state.js";
import { pickPaths } from "../../shared/util/paths/is-url.js";
import { useEffect, useState } from "../../shared/util/react.js";
import { shootWorkState } from "../../shoot/workbench.js";
import { atom, useValue } from "@hermes/plugin-sdk";
import { requestPage } from "../../page/page-request.js";


// null until the artist decided (or a persisted project re-resolved).
const $projectDecision = atom(null)
// Start screen state. `open` is an explicit re-open while a decision exists;
// with no decision the start screen is always shown and cannot be left.
const CHOOSER_IDLE = { open: false, recent: [], error: '', busy: '', create: null, name: '', copy: false, draftLost: false }
const $projectChooser = atom(CHOOSER_IDLE)
// Lease id of the one mounted surface that renders the start screen.
const $projectDialogHost = atom(null)

const patchChooser = next => $projectChooser.set({ ...$projectChooser.get(), ...('error' in next ? { errorCode: '', hint: '', draftLost: false } : {}), ...next })

// Any explicit chooser decision (Continue / Open / Create / recent) bumps this
// token. The async persisted-project restore captures the token at dispatch
// and ignores its own late response if the user has decided in the meantime,
// so a slow /projects/open-recent can never undo an explicit choice.
let decisionToken = 0
// Openings the artist (or Hermes) started that have not answered yet. While one is pending it decides what the page
// shows, and openRecent has already written its project into the session.
let explicitOpenings = 0
// A refused Create can leave the very same decision in place. Retire work
// queued before the attempt even when no React render saw it in progress.
const $openingGeneration = atom(0)
function finishOpening() {
  explicitOpenings -= 1
  if (!explicitOpenings) $openingGeneration.set($openingGeneration.get() + 1)
}

function useProjectOpening(projectId) {
  const shown = useValue($shootContext)
  const epoch = shown?.contextEpoch
  const proof = shown?.subtitleBinding
  const generation = useValue($openingGeneration)
  const current = () => {
    const context = $shootContext.get()
    return !explicitOpenings && generation === $openingGeneration.get() &&
      context?.project?.project_id === projectId && context.contextEpoch === epoch && context.subtitleBinding === proof
  }
  // Retire this opening across observers, including held callbacks and future polls.
  const invalidate = () => {
    if (current()) $shootContext.set({ ...$shootContext.get(), subtitleBinding: null })
  }
  return { epoch, generation, current, binding: proof?.(), invalidate }
}
let initialized = false
let restoreStarted = false

function initProjectSession() {
  if (initialized) return
  initialized = true
  const saved = resolveShootSession(shootSessionStorage())
  // A persisted project id resolves to {kind:'project', project_id} with no
  // project object yet; it must NOT mount the workspace as no-project while
  // /projects/open-recent is still validating it. Stay undecided (dialog in
  // its restoring state) until the project is resolved; only No-Project or an
  // already resolved project becomes an initial decision.
  if (saved?.kind === SHOOT_CONTEXT_NO_PROJECT) {
    // Runs during the first render: only notify when the context changes.
    const shared = $shootContext.get()
    if (!shared || shared.kind !== SHOOT_CONTEXT_NO_PROJECT || shared.project) $shootContext.set(saved)
    $projectDecision.set({ ...saved, contextEpoch: nextContextEpoch() })
  } else if (saved?.kind === SHOOT_CONTEXT_PROJECT && saved.project) {
    $projectDecision.set({ ...saved, contextEpoch: nextContextEpoch() })
  } else if (saved?.kind === SHOOT_CONTEXT_PROJECT && rest) {
    patchChooser({ busy: 'restore' })
  }
}

// Lane w24-models item 3: an open answer may name a module that could not come up (modules.image: {state, code,
// message}); the project opens regardless (Resolve opens a project with offline media) and that module shows its
// own state on its page. The names ride on the committed context.
const withModules = (next, payload) => payload && payload.modules && typeof payload.modules === 'object' ? { ...next, modules: payload.modules } : next

function commitDecision(next, binding) {
  if (!next) return
  decisionToken += 1
  const committed = { ...next, contextEpoch: next.contextEpoch || nextContextEpoch() }
  // Keep the proof out of serializable project/session state. Renames spread the same
  // accessor; recovery and metadata refresh must never replace it behind the artist.
  const subtitleBinding = typeof binding === 'string' && /^[0-9a-f]{64}$/.test(binding) ? () => binding : null
  $shootContext.set(subtitleBinding ? { ...committed, subtitleBinding } : committed)
  $projectDecision.set(committed)
  $projectChooser.set({ ...CHOOSER_IDLE, recent: $projectChooser.get().recent })
}

// These are the finite codes returned by the project and Image/Film doors. Each text states the fact in one short
// line (VISION "Never" 1: no instruction sentence on the surface). The remedy is the action Start already offers
// beside the note (Open folder…, New project…, the Sample film tile), never a sentence.
const SAMPLE_INTERRUPTED = 'Sample creation was interrupted'
const BACKEND_SILENT = "Continuo's backend is not answering"
const OPEN_ERRORS = {
  invalid_project: 'Project request not valid',
  project_not_found: 'Project folder not found',
  project_manifest_missing: 'Project file missing from its folder',
  project_incomplete: SAMPLE_INTERRUPTED,
  project_exists: 'A project already exists in this folder',
  project_not_empty: 'The project folder is not empty',
  project_conflict: 'The project changed in another window',
  project_scope_mismatch: 'The project belongs to a different context',
  project_unavailable: 'The project is unavailable',
  project_io_failed: 'The project files could not be accessed',
  project_busy: 'The project is busy in another window',
  image_film_unavailable: 'Image and Film state is unavailable',
  image_key_unavailable: 'The Image state key is unavailable',
  image_state_unavailable: 'Image state is unavailable',
  image_state_not_private: 'Image state files lost their private access rights (copied home folder)',
  image_dependency_missing: 'An Image dependency is not installed',
  image_context_not_owned: 'This image belongs to another project',
  'binding-target-required': 'An Image binding is missing',
  'binding-id-invalid': 'An Image binding is invalid',
  'film-reference-id-invalid': 'The Film reference is invalid',
  'binding-missing': 'The Image binding was not found',
  caller_identity_unavailable: 'The caller identity is unavailable',
  caller_identity_invalid: 'The caller identity is invalid',
  image_catalog_unavailable: 'The Image catalog is unavailable',
  image_catalog_state_unavailable: 'The Image catalog state is unavailable',
  image_catalog_identity_changed: 'The Image catalog changed while opening',
  image_catalog_limit_exceeded: 'The Image catalog is too large',
  image_catalog_response_too_large: 'The Image catalog response is too large'
}
const UPDATE_HINT = 'After a Continuo update, Hermes and the desktop app may need a restart'
function openError(payload, creating = false) {
  const code = payload?.error?.code
  if (typeof code === 'string' && Object.hasOwn(OPEN_ERRORS, code)) return { error: OPEN_ERRORS[code] }
  // Validation responses can include submitted paths. Only show a short machine code.
  const errorCode = typeof code === 'string' && /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,119}$/.test(code) ? code : ''
  if (creating) return {
    error: 'The project may already exist — you can check the selected folder',
    errorCode, hint: UPDATE_HINT
  }
  if (payload === null) return { error: BACKEND_SILENT, hint: UPDATE_HINT }
  return { error: 'The project could not be opened.', errorCode: errorCode || 'unknown', hint: UPDATE_HINT }
}

// A rejected validation request did get an answer. Never display the exception text.
function rejectedOpen(reason) {
  if (reason?.error?.code) return reason
  const message = typeof reason === 'string' ? reason : reason?.message
  const response = typeof message === 'string' && /^\d{3}:\s*([\s\S]*)$/.exec(message)
  if (response) {
    try { return { error: JSON.parse(response[1])?.error } } catch { return {} }
  }
  return reason?.status === 422 || (typeof message === 'string' && /\b422\b|validation/i.test(message)) ? {} : null
}

function failProjectLoad(payload = null, quiet = false, creating = false) {
  decisionToken += 1
  failClosedShootSession(shootSessionStorage())
  patchChooser({ ...(quiet ? { error: '', errorCode: '' } : openError(payload, creating)), busy: '' })
  $projectDecision.set(null)
  $shootContext.set({ kind: SHOOT_CONTEXT_NO_PROJECT, project: null })
}

// PRJ-061: right after a Hermes restart the first read fails ("Gateway starting (deadline)") and Start showed only
// Loose work until it was opened again. A failed read (or an answer without a list) now reads again with backoff
// (1, 2, 4, 8 s, then every 8 s, for at most ~2 min) and stops at the first list. One loop at a time: a call while
// a loop waits reads now; a call during a read reads once more after it. The last good list stays on a failure instead of turning empty.
const RECENT_RETRY_MS = [1000, 2000, 4000, 8000]
const RECENT_RETRY_MAX = 18
let recentTimer = null
let recentAttempt = 0
let recentReading = false
let recentAgain = false

function loadRecent() {
  if (!rest) return
  if (recentTimer) { clearTimeout(recentTimer); recentTimer = null }
  if (recentReading) { recentAgain = true; return }
  recentReading = true
  recentAgain = false
  Promise.resolve(rest('/projects/recent', { method: 'GET', timeoutMs: 30_000 }))
    .then(payload => {
      if (!Array.isArray(payload?.projects)) throw new Error('recent list missing')
      recentAttempt = 0
      patchChooser({ recent: payload.projects })
    })
    .catch(() => {
      if (recentAttempt >= RECENT_RETRY_MAX) { recentAttempt = 0; return }
      const wait = RECENT_RETRY_MS[Math.min(recentAttempt, RECENT_RETRY_MS.length - 1)]
      recentAttempt += 1
      recentTimer = setTimeout(() => { recentTimer = null; loadRecent() }, wait)
    })
    .finally(() => {
      recentReading = false
      // A read asked for while this one ran (a tile just created) reads once more, so it never shows a stale list.
      if (recentAgain && !recentTimer) { recentAgain = false; loadRecent() }
    })
}

// Opening the project the page shows again, after its backend started again, answered that the project is gone from
// its folder (project-reopen.js; a passing failure keeps the page): the page leaves it as a failed restore does, and
// Start names the reason beside the ways to open it again. Not while an opening the artist started is pending (that
// opening decides, and a late answer about the project shown before it must not clear the session it wrote), and not
// for a project the page no longer shows. A timing draft cannot be saved into a project that is gone: Start says that
// its unsaved changes were not kept. Returns whether the page left the project.
onProjectReopenFailed((projectId, epoch, payload) => {
  const shown = $shootContext.get()
  if (explicitOpenings || !shown || !shown.project || shown.project.project_id !== projectId || (shown.contextEpoch || 0) !== epoch) return false
  const draftLost = shootDraftUnsaved()
  failProjectLoad(payload)
  if (draftLost) patchChooser({ draftLost: true })
  loadRecent()
  return true
})

function startRestore() {
  if (restoreStarted) return
  restoreStarted = true
  const storage = shootSessionStorage()
  const saved = resolveShootSession(storage)
  if (saved?.kind === SHOOT_CONTEXT_PROJECT && !saved.project && rest) {
    const restoreToken = decisionToken
    rest('/projects/open-recent', { method: 'POST', body: { project_id: saved.project_id, bind_subtitles: true }, timeoutMs: 30_000 })
      .then(payload => {
        // Ignore a late restore if the user already made an explicit chooser
        // decision while this was in flight.
        if (decisionToken !== restoreToken) return
        const next = resolveShootSession(storage, payload)
        if (!next || !next.project) failProjectLoad(payload, ['project_not_found', 'project_manifest_missing', 'project_unavailable'].includes(payload?.error?.code))
        else commitDecision(withModules({ ...next, contextEpoch: nextContextEpoch() }, payload), payload.subtitle_binding)
      })
      .catch(reason => {
        if (decisionToken === restoreToken) failProjectLoad(rejectedOpen(reason))
      })
  }
  if (!$projectDecision.get()) loadRecent()
}

// Lane w22-cut (PRJ-062; Resolve / Premiere re-check offline media on access): a tile Recent called missing is read
// again before anything refuses it. Answers the fresh entry of that project (null when Recent cannot be read).
async function recheckRecent(projectId) {
  if (!rest || !projectId) return null
  try {
    const payload = await rest('/projects/recent', { method: 'GET', timeoutMs: 30_000 })
    if (!Array.isArray(payload?.projects)) return null
    patchChooser({ recent: payload.projects })
    return payload.projects.find(p => p && p.project_id === projectId) || null
  } catch {
    return null
  }
}

async function openRecent(project) {
  const projectId = project && typeof project.project_id === 'string' ? project.project_id.trim() : ''
  if (!projectId || !rest) return
  const storage = shootSessionStorage()
  // Explicit choice: supersede any in-flight persisted-project restore before
  // we mutate the session, so a late restore response can't override this.
  decisionToken += 1
  writeShootSession(storage, { kind: SHOOT_CONTEXT_PROJECT, project_id: projectId })
  patchChooser({ busy: 'open', error: '' })
  try {
    // Counted only here, where `finally` takes it back: a session write that throws above must not leave it counted.
    explicitOpenings += 1
    const payload = await rest('/projects/open-recent', { method: 'POST', body: { project_id: projectId, bind_subtitles: true }, timeoutMs: 30_000 })
    const next = resolveShootSession(storage, payload)
    if (!next || !next.project) {
      failProjectLoad(payload)
      return
    }
    commitDecision(withModules({ ...next, contextEpoch: nextContextEpoch() }, payload), payload.subtitle_binding)
    // w23-first (BCK-216; Resolve opens a new sample on its Edit page): the backend names the page a project opens on
    // only for the first open of a new Sample film (landing "timeline"); the tile and Hermes' open_project both come
    // here, so both land on Cut. Every other open keeps the window's last page.
    if (payload && payload.landing === 'timeline') requestPage('timeline')
  } catch (reason) {
    failProjectLoad(rejectedOpen(reason))
  } finally {
    finishOpening()
  }
}

async function openDirectory(create = false) {
  const [picked] = await pickPaths({ directories: true, title: create ? 'New project' : 'Open project folder' })
  if (!picked || !rest) return
  const storage = shootSessionStorage()
  // Explicit choice: supersede any in-flight persisted-project restore.
  decisionToken += 1
  if (create) {
    patchChooser({ create: { directory: picked }, name: '', copy: false, error: '', busy: '' })
    return
  }
  patchChooser({ busy: 'open', error: '' })
  explicitOpenings += 1
  try {
    const payload = await rest('/projects/open', {
      method: 'POST',
      body: { directory: picked, bind_subtitles: true },
      timeoutMs: 30_000
    })
    const projectId = payload?.project?.project_id
    if (!projectId) {
      failProjectLoad(payload)
      return
    }
    writeShootSession(storage, { kind: SHOOT_CONTEXT_PROJECT, project_id: projectId })
    const next = resolveShootSession(storage, {
      ...payload,
      project: { ...payload.project, directory: picked }
    })
    if (!next || !next.project) {
      failProjectLoad()
      return
    }
    commitDecision({ ...next, contextEpoch: nextContextEpoch() }, payload.subtitle_binding)
  } catch (reason) {
    failProjectLoad(rejectedOpen(reason))
  } finally {
    finishOpening()
  }
}

let creatingProject = false
function cancelCreateProject() {
  if (creatingProject) return
  patchChooser({ create: null, name: '', copy: false, error: '' })
}

function setProjectName(name) { patchChooser({ name: String(name || ''), ...($projectChooser.get().error === 'No project name.' ? { error: '' } : {}) }) }
function setCopyCurrentSetup(copy) { patchChooser({ copy: Boolean(copy) }) }

async function createProject(form) {
  let state = $projectChooser.get()
  if (creatingProject || !state.create || state.create.checking || state.create.sent) return
  // A rendered form owns one attempt. Replace its identity before yielding so a
  // late submit cannot act on a newly picked folder, even one with the same path.
  if (form) {
    if (form !== state.create) return
    const checking = { ...form, checking: true }
    patchChooser({ create: checking })
    const blocked = await refuseWhileBusy(checking)
    state = $projectChooser.get()
    if (state.create !== checking) return
    if (blocked) {
      patchChooser({ create: { directory: form.directory } })
      return
    }
  }
  const directory = state.create && state.create.directory
  const name = state.name.trim()
  if (!directory || !rest) return
  if (!name) {
    patchChooser({ create: { directory }, error: 'No project name.' })
    return
  }
  const storage = shootSessionStorage()
  creatingProject = true
  explicitOpenings += 1
  try {
    patchChooser({ create: { directory, sent: true }, error: '' })
    const payload = await rest('/projects/create', {
      method: 'POST',
      body: {
        directory,
        bind_subtitles: true,
        name,
        copy_state: state.copy ? copyProjectSetup(currentShootState()) : null
      },
      timeoutMs: 30_000
    })
    if (payload?.error) {
      patchChooser(openError(payload, true))
      return
    }
    const projectId = payload?.project?.project_id
    if (!projectId) {
      failProjectLoad(payload, false, true)
      return
    }
    writeShootSession(storage, { kind: SHOOT_CONTEXT_PROJECT, project_id: projectId })
    const next = resolveShootSession(storage, {
      ...payload,
      project: { ...payload.project, directory }
    })
    if (!next || !next.project) {
      failProjectLoad(payload, false, true)
      return
    }
    commitDecision({ ...next, contextEpoch: nextContextEpoch(), created: true }, payload.subtitle_binding)
  } catch (reason) {
    patchChooser(openError(rejectedOpen(reason), true))
  } finally {
    creatingProject = false
    finishOpening()
  }
}

function chooseNoProject() {
  writeShootSession(shootSessionStorage(), { kind: SHOOT_CONTEXT_NO_PROJECT })
  commitDecision({ kind: SHOOT_CONTEXT_NO_PROJECT, project: null, contextEpoch: nextContextEpoch() })
}

function openProjectChooser() {
  patchChooser({ open: true, error: '', create: null, name: '', copy: false })
  loadRecent()
}

// Esc / "Back to <project>". Only a decided page may leave the start screen.
function closeProjectChooser() {
  if (!$projectDecision.get()) return false
  patchChooser({ open: false, create: null, name: '', copy: false, error: '' })
  return true
}

// Lane w11-shell M-23: changing projects is locked only while Shoot work runs (a submit, a job we
// still hear about, the queue draining) or the 400 ms state save is pending. A failed or conflicting
// save is not running work: it kept the chip locked forever after a rejected take (bench U-152,
// pending []), and Start on Cut did nothing. The save banner stays on Shoot with its Retry/Reload.
function projectSwitchBlocked(work = shootWorkState) {
  return Boolean(work && (work.savePending || activeWorkBlocker(work)))
}

// The bar's lock as React state. shootWorkState is a plain object Shoot rewrites on each of its renders;
// the end of a save does not re-render the bar, so while locked the rule is re-read (250 ms) until it frees.
function useProjectSwitchBlocked() {
  const [blocked, setBlocked] = useState(() => projectSwitchBlocked())
  const now = projectSwitchBlocked()
  if (now !== blocked) setBlocked(now)
  useEffect(() => {
    if (!blocked) return undefined
    const timer = setInterval(() => { const next = projectSwitchBlocked(); if (!next) setBlocked(false) }, 250)
    return () => clearInterval(timer)
  }, [blocked])
  return blocked
}

// The start screen of a decided page: active Shoot work that started after it
// opened still blocks the switch (same rule as the header button).
// A pending 400 ms state save is waited out (up to 3 s), not refused.
async function waitOutPendingSave() {
  for (let i = 0; i < 30 && shootWorkState.savePending && !shootWorkState.saveIssue; i++) await new Promise(r => setTimeout(r, 100))
}
async function refuseWhileBusy(form = null) {
  if (!$projectDecision.get()) return false
  await waitOutPendingSave()
  if (form && $projectChooser.get().create !== form) return true
  if (!projectSwitchBlocked()) return false
  patchChooser({ error: 'Finish active work before changing projects.' })
  return true
}

// Unconditional context commit. requestShootContextChange consults the Music
// dirty-transition guard first; a resolved discard/save-then-switch
// continuation calls this directly with the already-approved action.
// 'open-project' shows the start screen; identity and session change only
// when the artist picks something in it.
function commitShootContextChange(action) {
  if (action === 'no-project') {
    chooseNoProject()
    return
  }
  openProjectChooser()
}

// Returns 'blocked' (active Shoot work), 'pending' (a dirty timing draft asks
// first) or 'done'.
// The bar's Start / project gesture follows the same rule as the start screen: a pending state save is waited
// out (up to 3 s), never silently refused. Maintainer review: since the Media column wakes the Video workbench on Image
// (p5d-med item 2), its first save was pending when Start was clicked right after a project opened, and the click did nothing.
async function requestShootContextChangeWhenSaved(action) {
  await waitOutPendingSave()
  return requestShootContextChange(action)
}

function requestShootContextChange(action) {
  if (projectSwitchBlocked()) return 'blocked'
  // Dirty guard: a dirty timing draft blocks identity/session mutation until
  // the pending dirty decision resolves. Direct No-Project carries its exact
  // target; open-project stays targetless until the chooser selects one.
  if (shootDirtyTransitionGuard) {
    const dirtyPending =
      action === 'no-project'
        ? shootDirtyTransitionGuard('no-project', { kind: SHOOT_CONTEXT_NO_PROJECT })
        : shootDirtyTransitionGuard('open-project')
    if (dirtyPending) return 'pending'
  }
  commitShootContextChange(action)
  return 'done'
}

// Lane p6-name (Project decisions 9 + 10): a rename changes only the display name. The open project, the bar's name,
// the Start tiles and the project menu follow at once, whether the hand (Project settings) or Hermes
// (continuo_project_rename -> project.changed) renamed it. The context key is the project id: nothing remounts.
const PROJECT_NAME_POLL_MS = 10_000
function applyProjectName(projectId, name) {
  const clean = String(name || '').trim()
  if (!projectId || !clean) return
  // Each holder of the open project on its own (the decision and the shared Shoot context can be set apart).
  const d = $projectDecision.get()
  if (d && d.project && d.project.project_id === projectId && d.project.name !== clean) $projectDecision.set({ ...d, project: { ...d.project, name: clean } })
  const sc = $shootContext.get()
  if (sc && sc.project && sc.project.project_id === projectId && sc.project.name !== clean) $shootContext.set({ ...sc, project: { ...sc.project, name: clean } })
  const recent = $projectChooser.get().recent
  if (Array.isArray(recent) && recent.some(p => p && p.project_id === projectId && p.name !== clean)) patchChooser({ recent: recent.map(p => (p && p.project_id === projectId ? { ...p, name: clean } : p)) })
}

function useProjectSession() {
  useState(() => { initProjectSession(); return true })
  const decision = useValue($projectDecision)
  const chooser = useValue($projectChooser)
  useEffect(() => { startRestore() }, [])
  usePluginEvent('project.changed', payload => applyProjectName(payload.project_id, payload.name))
  // Safety net (events are hints, the routes the truth): a rename made where no event reaches this window (another
  // Hermes process) shows within one slow poll of GET /projects/recent.
  const openId = decision && decision.project ? decision.project.project_id : ''
  const every = usePollInterval(PROJECT_NAME_POLL_MS, PROJECT_NAME_POLL_MS)
  useEffect(() => {
    if (!openId || !rest || every == null) return undefined
    let live = true
    const read = () => Promise.resolve(rest('/projects/recent', { method: 'GET', timeoutMs: 30_000 }))
      .then(out => { const p = live && Array.isArray(out && out.projects) ? out.projects.find(x => x && x.project_id === openId) : null; if (p) applyProjectName(openId, p.name) })
      .catch(() => {})
    const t = setInterval(read, every)
    return () => { live = false; clearInterval(t) }
  }, [openId, every])
  return { decision, chooser }
}

// One start screen for the whole suite: the Film Suite page claims it
// (priority); otherwise the first mounted host renders it; when it leaves,
// the next mounted host takes over.
function useProjectDialogHost(enabled = true, priority = false) {
  const [id] = useState(() => 'chooser_' + Math.random().toString(36).slice(2))
  const host = useValue($projectDialogHost)
  useEffect(() => {
    if (!enabled) return undefined
    if (priority || !$projectDialogHost.get()) $projectDialogHost.set(id)
    return () => {
      if ($projectDialogHost.get() === id) $projectDialogHost.set(null)
    }
  }, [id, enabled])
  useEffect(() => {
    if (enabled && !$projectDialogHost.get()) $projectDialogHost.set(id)
  }, [host, id, enabled])
  return Boolean(enabled) && host === id
}

export { BACKEND_SILENT, SAMPLE_INTERRUPTED, applyProjectName, loadRecent, $projectChooser, $projectDecision, $projectDialogHost, cancelCreateProject, projectSwitchBlocked, refuseWhileBusy, requestShootContextChangeWhenSaved, useProjectSwitchBlocked, chooseNoProject, closeProjectChooser, commitShootContextChange, createProject, openDirectory, openProjectChooser, openRecent, recheckRecent, requestShootContextChange, setCopyCurrentSetup, setProjectName, useProjectDialogHost, useProjectOpening, useProjectSession };