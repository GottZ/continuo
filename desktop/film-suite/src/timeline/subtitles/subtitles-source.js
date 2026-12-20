// The Cut's subtitle track ST1 (lane w23-subs, CUT-173 / CUT-011): the ONE adapter to /projects/subtitles/* (routes/
// projects/subtitles_1.py). The hand and Hermes use the same routes (continuo_subtitles_*): read, apply (edit verbs
// against expected_revision), transcribe (+ status), export, frame (the rasteriser's PNG of one cue state, the picture
// the burn-in lays over the film). A Hermes edit reaches the open Cut through subtitles.changed.
import { rest } from "../../shared/api/runtime.js";
import { usePluginEvent, usePollInterval } from "../../shared/api/plugin-events.js";
import { useProjectOpening } from "../../project/session/project-session.js";
import { musicProjectRef } from "../../project/context/project-state-keys.js";
import { putFrameJob } from "../../page/frame/frame-jobs.js";
import { ID } from "../../shared/util/constants.js";
import { useLayoutEffect, useMemo, useState } from "../../shared/util/react.js";
import { useQuery } from "@hermes/plugin-sdk";

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const WAIT_MS = 20_000
const POLL_MS = 4_000
const SAFETY_MS = 30_000

/** The read answer as the page uses it: null when the route is missing or refused (no ST1 row then). */
function normalizeSubtitles(payload) {
  if (!isObj(payload) || payload.ok !== true || !isObj(payload.track) || !Array.isArray(payload.cues)) return null
  const cues = payload.cues.filter(c => isObj(c) && typeof c.id === 'string' && Number.isInteger(c.start) && Number.isInteger(c.end) && c.end > c.start)
    .map(c => ({ id: c.id, start: c.start, end: c.end, text: String(c.text || ''), lines: Array.isArray(c.lines) ? c.lines.map(String) : [String(c.text || '')],
      words: Array.isArray(c.words) ? c.words.filter(isObj) : [], qc: Array.isArray(c.qc) ? c.qc.map(String) : [], edited: c.edited === true, by: c.by === 'hermes' ? 'hermes' : c.by === 'artist' ? 'artist' : 'transcription' }))
    .sort((a, b) => a.start - b.start)
  return {
    revision: Number.isInteger(payload.revision) ? payload.revision : 0, timelineId: String(payload.timeline_id || ''),
    track: payload.track, cues, states: Array.isArray(payload.states) ? payload.states.filter(isObj) : [],
    rate: isObj(payload.rate) ? payload.rate : null,
    // ST1 is shown once the cut has a subtitle track (Resolve: Add Subtitle Track; a transcription creates it).
    present: cues.length > 0
  }
}

// ST1 reads, edits and transcription starts carry this opening's precondition. A refused proof
// cannot be repaired by polling the same ID, even when revisions still match.
function bindingChanged(out) {
  const changed = 'subtitle_binding_changed'
  if (out?.reason_code === changed || out?.error?.code === changed || out?.code === changed) return true
  // Host HTTP errors are thrown as "<status>: <json body>".
  const match = /^\d{3}:\s*([\s\S]*)$/.exec(out?.message || '')
  if (!match) return false
  try {
    const body = JSON.parse(match[1])
    return body?.reason_code === changed || body?.error?.code === changed
  } catch { return false }
}

function refusalText(out, fallback) {
  if (isObj(out) && typeof out.message === 'string' && out.message) return out.message
  if (isObj(out) && isObj(out.error) && typeof out.error.message === 'string') return out.error.message
  return fallback
}

/** The state shown at `frame` (the track's states cover every cue; Social = one per spoken word), or null. */
function stateAt(data, frame) {
  if (!data || !data.track || data.track.enabled === false) return null
  return data.states.find(s => s.start <= frame && frame < s.end) || null
}

/**
 * The cut's subtitles: { data, apply(ops, label), transcribe(options), busy, note, say }. `apply` sends the verbs
 * against the read revision; a stale write (subtitles_conflict) reads again and says so, nothing is lost silently.
 */
function useSubtitles(project, timelineId, visible) {
  const projectRef = musicProjectRef(project)
  const projectId = project && project.project_id ? project.project_id : ''
  const opening = useProjectOpening(projectId)
  const bound = () => Boolean(opening.binding && opening.current())
  const [dismissedEpoch, setDismissedEpoch] = useState(null)
  const reopen = visible && projectRef && opening.current() && !opening.binding && dismissedEpoch !== opening.epoch
  const identity = [projectId, opening.epoch, opening.generation, timelineId || '']
  const every = usePollInterval(POLL_MS, SAFETY_MS, { visible })
  const query = useQuery({
    queryKey: [ID, 'film-suite', 'subtitles', ...identity],
    queryFn: async () => {
      if (!bound() || !projectRef) return null
      try {
        const out = await rest('/projects/subtitles/read', { method: 'POST', body: { project_ref: projectRef, subtitle_binding: opening.binding, ...(timelineId ? { timeline_id: timelineId } : {}) }, timeoutMs: 30_000 }, bound)
        if (bindingChanged(out)) opening.invalidate()
        return bound() ? normalizeSubtitles(out) : null
      } catch (error) {
        if (!bindingChanged(error)) throw error
        opening.invalidate()
        return null
      }
    },
    enabled: Boolean(rest && projectRef && visible && bound()),
    retry: false,
    // Like the timeline document: the event is the fast path, a slow poll the safety net (a Hermes call in another
    // process, e.g. a cron or a second gateway, sends no event to this window).
    refetchInterval: visible && every != null ? every : false
  })
  usePluginEvent('subtitles.changed', payload => { if (bound() && (!payload || !payload.project_id || payload.project_id === projectId)) void query.refetch() })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState(null)
  // A new scope retires the old queue, including callbacks held across a project switch.
  const scope = JSON.stringify([...identity, query.data?.timelineId || ''])
  const lane = useMemo(() => ({ active: false, tail: null, confirmed: null, styleFrom: null }), [scope])
  useLayoutEffect(() => {
    lane.active = true
    setBusy(false)
    setNote(null)
    return () => { lane.active = false }
  }, [lane])
  // Refetches may still carry the snapshot from before our last successful transaction.
  const data = query.data && lane.confirmed?.revision > query.data.revision ? lane.confirmed : query.data || null
  const current = () => lane.active && bound()
  const apply = async (ops, label) => {
    if (!current() || !data || !projectRef || (timelineId && timelineId !== data.timelineId)) return null
    const previous = lane.tail
    setBusy(true)
    const send = async () => {
      // A refused or uncertain predecessor cancels its dependants. Never retry a write.
      if (previous && !await previous) return null
      if (!current()) return null
      // Only a style patch may follow an uninterrupted run of our own style patches.
      // Cue edits keep their original precondition, even if a newer read has arrived.
      const style = ops.length === 1 && ops[0].op === 'set_track' && isObj(ops[0].style) && Object.keys(ops[0]).length === 2
      const follow = style && lane.styleFrom !== null && lane.styleFrom <= data.revision && lane.confirmed.revision > data.revision
      const expected = follow ? lane.confirmed.revision : data.revision
      const target = timelineId || data.timelineId
      try {
        const out = await rest('/projects/subtitles/apply', { method: 'POST', body: { project_ref: projectRef, subtitle_binding: opening.binding, expected_revision: expected, ops, ...(target ? { timeline_id: target } : {}) }, timeoutMs: 30_000 }, current)
        if (bindingChanged(out)) { opening.invalidate(); return null }
        if (!current()) return null
        const next = normalizeSubtitles(out)
        if (!next || next.revision !== expected + 1 || next.timelineId !== data.timelineId) {
          const conflict = isObj(out) && out.reason_code === 'subtitles_conflict'
          setNote({ kind: 'error', text: `${label}: ${conflict ? 'not changed, the subtitles changed meanwhile (shown as they are now)' : refusalText(out, 'save not confirmed')}` })
          void query.refetch()
          return null
        }
        if (!style || lane.confirmed?.revision !== expected || lane.styleFrom === null) lane.styleFrom = style ? expected : null
        lane.confirmed = next
        setNote({ kind: 'info', text: label })
        void query.refetch()
        return { next, results: Array.isArray(out.results) ? out.results : [] }
      } catch (error) {
        if (bindingChanged(error)) { opening.invalidate(); return null }
        if (current()) {
          setNote({ kind: 'error', text: `${label}: ${(error && error.message) || 'save not confirmed'}` })
          void query.refetch()
        }
        return null
      }
    }
    const pending = lane.tail = send()
    try { return await pending } finally {
      if (lane.active && lane.tail === pending) { lane.tail = null; setBusy(false) }
    }
  }
  // Create subtitles from audio: one job (local recognizer), shown in the Jobs list while it runs, then read again.
  const transcribe = async ({ source = 'dialogue', preset = null, range = null } = {}) => {
    if (!current() || !projectRef) return null
    setBusy(true)
    const key = 'local-subtitles-' + Date.now().toString(36)
    const startedAt = Date.now()
    const report = (state, extra = {}) => putFrameJob({ key, module: 'timeline', jobId: key, state, label: 'Subtitles from audio', startedAt, finishedAt: state === 'running' ? null : Date.now(), error: null, progress: null, cancel: null, ...extra })
    // Finish the Jobs entry even after a switch. Only its owning Cut may react.
    const failed = out => {
      const changed = bindingChanged(out)
      const text = changed ? 'Subtitles are unavailable until you reopen the project.' : refusalText(out, 'The transcription failed.')
      report('failed', { error: text })
      if (current()) {
        if (changed) opening.invalidate()
        else setNote({ kind: 'error', text: `Subtitles from audio: ${text}` })
      }
      return null
    }
    report('running')
    try {
      let out = await rest('/projects/subtitles/transcribe', { method: 'POST', body: { project_ref: projectRef, subtitle_binding: opening.binding, source, wait_ms: WAIT_MS, ...(preset ? { preset } : {}), ...(range ? { range } : {}), ...(timelineId ? { timeline_id: timelineId } : {}) }, timeoutMs: WAIT_MS + 30_000 }, current)
      while (isObj(out) && !bindingChanged(out) && out.state === 'running' && typeof out.job_id === 'string') {
        report('running', { progress: typeof out.progress === 'number' ? out.progress : null })
        out = await rest('/projects/subtitles/transcribe/status', { method: 'POST', body: { job_id: out.job_id, wait_ms: WAIT_MS }, timeoutMs: WAIT_MS + 30_000 })
      }
      if (!isObj(out) || bindingChanged(out) || out.state !== 'done') return failed(out)
      report('done')
      if (!current()) return null
      const r = out.result || {}
      setNote({ kind: 'info', text: `Subtitles from audio · ${r.cues} ${r.cues === 1 ? 'line' : 'lines'} · ${r.words} words${r.kept_edited ? ` · ${r.kept_edited} edited kept` : ''}` })
      await query.refetch()
      return r
    } catch (error) {
      return failed(error)
    } finally { if (current()) setBusy(false) }
  }
  const dismiss = () => {
    if (reopen) setDismissedEpoch(opening.epoch)
    else setNote(null)
  }
  const canWrite = Boolean(projectRef && bound())
  return { data: opening.binding ? data : null, scope, apply, transcribe, busy: canWrite && busy, canWrite,
    note: reopen ? { kind: 'info', text: 'Subtitles are unavailable until you reopen the project.' } : note,
    say: text => setNote(text ? { kind: 'info', text } : null), dismiss, refetch: () => void query.refetch() }
}

/** The PNG (data URL) of one cue state, as the burn-in draws it; cached per revision. */
const frameCache = new Map()
async function subtitleFrame(project, timelineId, revision, cue, active, scope) {
  const key = `${scope}/${timelineId}/${revision}/${cue}/${active === null || active === undefined ? '-' : active}`
  if (frameCache.has(key)) return frameCache.get(key)
  const promise = rest('/projects/subtitles/frame', { method: 'POST', body: { project_ref: musicProjectRef(project), cue, ...(Number.isInteger(active) ? { active } : {}), ...(timelineId ? { timeline_id: timelineId } : {}) }, timeoutMs: 30_000 })
    .then(out => (isObj(out) && out.ok === true && typeof out.png_base64 === 'string' ? { url: 'data:image/png;base64,' + out.png_base64, key: String(out.key || '') } : null), () => null)
  frameCache.set(key, promise)
  if (frameCache.size > 400) frameCache.delete(frameCache.keys().next().value)
  return promise
}

/** Write SRT or WebVTT of the cut (the same writer Deliver's packages use). */
async function exportSubtitles(project, timelineId, format) {
  const out = await rest('/projects/subtitles/export', { method: 'POST', body: { project_ref: musicProjectRef(project), format, ...(timelineId ? { timeline_id: timelineId } : {}) }, timeoutMs: 30_000 })
  if (!isObj(out) || out.ok !== true) throw new Error(refusalText(out, 'The file could not be written.'))
  return out
}

export { exportSubtitles, normalizeSubtitles, stateAt, subtitleFrame, useSubtitles }
