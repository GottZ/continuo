// The artist's edit session on the timeline document (BUILD-SPEC §3, T2a).
// - showPreview(ops): the bundled twin of the backend algebra (../ops/timeline-ops.js) computes
//   the edit locally on a copy; pointer moves never write (R-commit).
// - commit(ops, label): exactly one POST /projects/timeline/apply {by: 'artist'} per gesture.
// - undo()/redo(): through the revision history the agent sees too. Undo = the kept revision
//   before the top of the logical history written back as a new revision labelled "Undo <what>"
//   (the same two routes an agent uses); redo writes the undone revision back. Undo crosses
//   authors (it also undoes Hermes) and names him. A new edit clears the redo list, and a later
//   undo never brings back what was undone before it (the history is a stack, not the file list).
// Writes run one after another (a queue): a second key nudge waits for the first and is
// computed on the document the first produced. When a gesture's write is refused because the
// cut changed meanwhile (Hermes wrote between the read and the write: timeline_conflict), the
// session re-reads the cut ONCE and applies the same gesture on the new revision (the function
// form is called on the new state, a list is checked again with previewOps). Only when that
// second try fails too, or the gesture no longer applies (Hermes deleted the clip), does it drop
// the preview and say so; nothing is written then and nothing is dropped silently (lane w8-agent).
// Fenced per project (w22-safe, CUT-179): every queued write belongs to the project generation it
// was queued in. A project change (or unmount) starts a new generation and a new queue: a write
// already sent finishes on its own project (its closure holds that project) but never updates the
// new project's document, history, preview or note; a write not sent yet is never sent, and the
// next session says how many were dropped ("Not sent: N Cut edits (project changed)").
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { applyOps, clampOp, defaultState, OPS, TimelineError, wordedLabel } from "../ops/timeline-ops.js";
import { rest } from "../../shared/api/runtime.js";
import { musicProjectRef } from "../../project/context/project-state-keys.js";
import { applyTimelineOps, readTimeline, restoreTimelineState, writeTimelineState } from "./timeline-source.js";
import { modChord } from "../../shared/util/constants.js";

const CONFLICT_TEXT = 'The cut changed meanwhile (Hermes edited it). Your edit was not applied.'
const STALE_TEXT = 'The cut could not be read after the last edit. Your edit was not applied.'
// The backend keeps 100 revisions (dashboard/timeline/document.py KEEP_REVISIONS); C17 asks for 50.
const KEEP_DEPTH = 100
// The verbs the artist's gestures send: every one is an agent verb (R-parity, checks/timeline-ops.cjs).
const EDIT_VERBS = Object.freeze(Object.keys(OPS))

// The visible note says what happened ("Undone: Lock V1"), never an offer ("Undo Lock V1" reads
// as a button). The revision label written to the document keeps the "Undo ..." / "Redo ..." form.
// Edits a closed project's session had not sent: the next session (also a remount) names them once.
const unsentCarry = { count: 0 }
// w29-fix2 (CUT-184; Premiere's Automate to Sequence and Resolve keep the report of an edit on screen until the next action):
// an info note stays NOTE_HOLD_MS (an edit replaces it sooner), and the last note of a project is kept outside the
// component, so a Cut that mounts again (page switch, project re-read) shows it for the rest of its time.
const NOTE_HOLD_MS = 12000
const noteCarry = new Map() // projectId -> { note, until }
const unsentText = n => `Not sent: ${n} Cut edit${n === 1 ? '' : 's'} (project changed)`

const doneNote = label => String(label).replace(/^Undo\s+/, 'Undone: ').replace(/^Redo\s+/, 'Redone: ')

const undoLabel = (label, by) => {
  // w39-words: a label stored before the phrase table ("Hermes: trim, split") reads in the editor's words.
  const what = wordedLabel(String(label || '')).replace(/^Hermes:\s*/i, '').replace(/^(Undo|Redo)\s+/, '') || 'the last edit'
  return `Undo ${by === 'hermes' ? 'Hermes: ' : ''}${what}`.slice(0, 120)
}

/** Local preview of ops on a document state: { state, results } or { error } (never throws). */
function previewOps(state, ops) {
  try { return applyOps(state, ops) } catch (caught) {
    if (caught instanceof TimelineError) return { error: { code: caught.code, message: caught.message } }
    return { error: { code: 'failed', message: String((caught && caught.message) || caught) } }
  }
}

/** The legal delta of a trim/roll/slip on `state` (clamp first), or null when refused. */
function clampEdit(state, op) {
  try { return clampOp(state, op) } catch { return null }
}

function useTimelineEditSession(project, doc, refetch) {
  const [preview, setPreview] = useState(null) // { state, committed?: revision }
  const [busy, setBusy] = useState(false)
  const [note, setNoteState] = useState(() => { const c = project && noteCarry.get(project.project_id); return c && c.until > Date.now() ? c.note : null }) // { kind: 'conflict' | 'error' | 'info', text }
  const noteProject = useRef(project && project.project_id)
  noteProject.current = project && project.project_id
  const setNote = next => setNoteState(prev => {
    const value = typeof next === 'function' ? next(prev) : next
    const id = noteProject.current
    if (id) { if (value) noteCarry.set(id, { note: value, until: Date.now() + NOTE_HOLD_MS }); else noteCarry.delete(id) }
    return value
  })
  // stack: the logical history as revision numbers (top = what is on screen); redo: undone tops.
  // A revision this session did not write (Hermes, another window) starts a new history there.
  const hist = useRef({ stack: [], redo: [], own: new Set(), labels: new Map() })
  // The latest known document (the read, or what our own last write produced) and the write queue.
  const cur = useRef({ revision: 0, state: null })
  const queue = useRef(Promise.resolve())
  const pending = useRef(0)
  // The project generation and the writes of this generation not sent yet (CUT-179).
  const gen = useRef(0)
  const unsent = useRef(new Set())
  const projectId = project && project.project_id
  useEffect(() => {
    hist.current = { stack: [], redo: [], own: new Set(), labels: new Map() }; cur.current = { revision: 0, state: null }
    queue.current = Promise.resolve(); pending.current = 0; setBusy(false); setPreview(null)
    const dropped = unsentCarry.count
    unsentCarry.count = 0
    const carried = projectId && noteCarry.get(projectId)
    setNote(dropped ? { kind: 'error', text: unsentText(dropped) } : carried && carried.until > Date.now() ? carried.note : null)
    return () => {
      // The project changes or the Cut closes: nothing queued here may be sent any more.
      gen.current += 1
      unsentCarry.count += unsent.current.size
      unsent.current = new Set()
    }
  }, [projectId])
  useEffect(() => {
    if (!doc) return
    const h = hist.current
    h.labels.set(doc.revision, { label: doc.label, by: doc.by })
    // No document yet: the first edit creates it from the empty default (expected revision 0, like the route).
    if (doc.revision >= cur.current.revision || cur.current.stale) cur.current = { revision: doc.revision, state: doc.exists ? doc.state : defaultState() }
    if (!h.own.has(doc.revision) && h.stack[h.stack.length - 1] !== doc.revision) { h.stack = [doc.revision]; h.redo = [] }
    setPreview(p => (p && p.committed !== undefined && doc.revision >= p.committed ? null : p))
  }, [doc])

  const base = doc && doc.exists ? doc.state : null
  // A plain confirmation ("Undo Trim Take 1 end −3 f") fades after NOTE_HOLD_MS (the rest of it after a remount); a refusal stays.
  useEffect(() => {
    if (!note || note.kind !== 'info') return undefined
    const c = projectId && noteCarry.get(projectId)
    const left = c && c.note === note ? Math.max(0, c.until - Date.now()) : NOTE_HOLD_MS
    const timer = setTimeout(() => setNote(n => (n === note ? null : n)), left)
    return () => clearTimeout(timer)
  }, [note])

  const showPreview = ops => {
    if (!base) return null
    const out = previewOps(base, ops)
    if (!out.error) setPreview({ state: out.state })
    return out
  }
  const clearPreview = () => setPreview(p => (p && p.committed !== undefined ? p : null))

  // Queue one write. `work(current)` gets the latest document and answers { revision, state }
  // or null (nothing to do). The promise answers { revision } | { error, conflict } | { skipped }.
  const enqueue = (work, { quiet = false, previewOf = null } = {}) => {
    const mine = gen.current, token = {}, waiting = unsent.current
    const live = () => gen.current === mine
    waiting.add(token)
    pending.current += 1; setBusy(true)
    const run = async () => {
      // Checked before the work, after every await before the send, and after the send.
      if (!live()) return { cancelled: true }
      if (!cur.current.state) { waiting.delete(token); return { skipped: true } }
      if (!quiet) setNote(null)
      try {
        // w32-rel (CUT-186, review R1): a write the route completed (Add sound, a remote commit) left a
        // revision without its document. Never pair that revision with the older document: read the cut
        // as it is now first (Resolve and Premiere apply an edit to the sequence as it is, never to a copy).
        if (cur.current.stale) {
          const fresh = await readTimeline(project).catch(() => null)
          if (!live()) return { cancelled: true }
          if (!fresh) { const e = new Error(STALE_TEXT); e.code = 'timeline_stale'; throw e }
          if (!hist.current.labels.has(fresh.revision)) hist.current.labels.set(fresh.revision, { label: fresh.label, by: fresh.by })
          cur.current = { revision: fresh.revision, state: fresh.exists ? fresh.state : defaultState() }
        }
        const current = cur.current
        const plan = await work(current)
        if (!live()) return { cancelled: true }
        waiting.delete(token)
        if (!plan) return { skipped: true }
        if (previewOf && previewOf(current, plan)) setPreview({ state: previewOf(current, plan), committed: Infinity })
        const out = await plan.write()
        // Sent before the change: committed on its own project, which is no longer on screen.
        if (!live()) return { revision: out.revision, elsewhere: true }
        hist.current.own.add(out.revision)
        // A write the route completed (remote) has no local result: the next read brings it.
        cur.current = out.state ? { revision: out.revision, state: out.state } : { revision: out.revision, state: current.state, stale: true }
        setPreview(p => (p ? { ...p, committed: out.revision } : p))
        if (plan.done) plan.done(out)
        return { revision: out.revision }
      } catch (caught) {
        waiting.delete(token)
        const conflict = Boolean(caught && caught.code === 'timeline_conflict')
        const text = conflict ? CONFLICT_TEXT : (caught && caught.message) || 'The edit was not applied.'
        if (!live()) return { error: text, conflict, elsewhere: true }
        setPreview(null)
        if (!quiet) setNote({ kind: conflict ? 'conflict' : 'error', text })
        return { error: text, conflict }
      }
    }
    const p = queue.current.then(run, run)
    queue.current = p.then(() => {}, () => {})
    return p.finally(() => { if (!live()) return; pending.current -= 1; if (!pending.current) { setBusy(false); refetch() } })
  }

  /**
   * One artist gesture = one apply. `ops` is a list or a function of the current document state
   * (keys compute their op on the document the previous write produced). Answers the revision or null.
   */
  const commit = async (ops, label, { remote = false, onDone = null, expectedRevision = null } = {}) => {
    const out = await enqueue(async current => {
      if (expectedRevision !== null && expectedRevision !== current.revision) {
        throw Object.assign(new Error(CONFLICT_TEXT), { code: 'timeline_conflict' })
      }
      const list = typeof ops === 'function' ? await ops(current.state) : ops
      if (!list || !list.length) return null
      // remote: ops the route completes first (a take's media facts come from the resolver,
      // routes/projects/timeline_1.py _timeline_enrich); the backend validates, nothing previews.
      const local = remote ? { state: null } : previewOps(current.state, list)
      if (local.error) { const e = new Error(local.error.message); e.code = local.error.code; throw e }
      // The revision the write is based on: the read, or the re-read after a conflict.
      let based = current
      const h0 = hist.current
      // The same gesture once more on the cut as it is now; throws `refused` when it no longer applies.
      const again = async refused => {
        const fresh = await readTimeline(project).catch(() => null)
        if (!fresh) throw refused
        const state = fresh.exists ? fresh.state : defaultState()
        h0.labels.set(fresh.revision, { label: fresh.label, by: fresh.by })
        const next = typeof ops === 'function' ? ops(state) : list
        if (!next || !next.length) throw refused
        const redo = remote ? { state: null } : previewOps(state, next)
        if (redo.error) throw refused
        based = { revision: fresh.revision, state }
        if (redo.state && h0 === hist.current) setPreview({ state: redo.state, committed: Infinity })
        return { ...(await applyTimelineOps(project, { expectedRevision: fresh.revision, ops: next, label })), state: redo.state }
      }
      return {
        local: local.state,
        write: async () => {
          try {
            return { ...(await applyTimelineOps(project, { expectedRevision: current.revision, ops: list, label })), state: local.state }
          } catch (caught) {
            if (expectedRevision !== null || !caught || caught.code !== 'timeline_conflict') throw caught
            return again(caught) // Only unpinned gestures may retry against a different revision.
          }
        },
        done: written => {
          const h = hist.current
          const at = based.revision
          // The history continues when what was on screen is ours (an edit, an undo) or its top;
          // after a re-read it starts at the revision Hermes wrote (undo then undoes our gesture).
          if (!h.stack.length || !(h.own.has(at) || h.stack[h.stack.length - 1] === at)) h.stack = [at]
          h.stack.push(written.revision); h.redo = []; h.labels.set(written.revision, { label, by: 'artist' })
          if (onDone) onDone(written)
        }
      }
    }, { previewOf: (current, plan) => plan.local })
    return out.revision !== undefined && !out.elsewhere ? out.revision : null
  }

  const labelOf = async revision => {
    const h = hist.current
    if (h.labels.has(revision)) return h.labels.get(revision)
    const projectRef = musicProjectRef(project)
    const kept = projectRef ? await rest('/projects/timeline/revisions', { method: 'POST', body: { project_ref: projectRef, revision }, timeoutMs: 30_000 }).catch(() => null) : null
    const meta = { label: kept && typeof kept.label === 'string' ? kept.label : '', by: kept && kept.by === 'hermes' ? 'hermes' : 'artist' }
    h.labels.set(revision, meta)
    return meta
  }

  // Write the state of revision `target` back as a new revision (in the queue).
  const restorePlan = (current, target, label, done) => {
    const h = hist.current // this project's history, also when the answer comes after a switch
    return {
      write: async () => {
        const out = await restoreTimelineState(project, { revision: target, expectedRevision: current.revision, label })
        h.labels.set(out.revision, { label, by: 'artist' })
        return out
      },
      done
    }
  }

  /** Save the whole document (fields without a verb: track lock / hide). `fn(state)` -> new state. */
  const writeState = (fn, label) => enqueue(async current => {
    const next = fn(current.state)
    if (!next) return null
    return {
      write: () => writeTimelineState(project, { expectedRevision: current.revision, state: next, label }),
      done: written => { const h = hist.current; if (!h.stack.length || !(h.own.has(current.revision) || h.stack[h.stack.length - 1] === current.revision)) h.stack = [current.revision]; h.stack.push(written.revision); h.redo = []; h.labels.set(written.revision, { label, by: 'artist' }) }
    }
  })

  /**
   * One write through another route that takes expected_revision (Add sound: /projects/timeline/audio/add
   * with place). `send(expectedRevision)` answers { revision }; it lands in the history like an edit.
   */
  const external = (send, label, onDone = null) => enqueue(async current => ({
    write: async () => ({ revision: (await send(current.revision)).revision }),
    done: written => { const h = hist.current; if (!h.stack.length || !(h.own.has(current.revision) || h.stack[h.stack.length - 1] === current.revision)) h.stack = [current.revision]; h.stack.push(written.revision); h.redo = []; h.labels.set(written.revision, { label, by: 'artist' }); if (onDone) onDone(written) }
  }))

  /** Bring a kept revision back as a new revision (the Cut sheet's Restore); Ctrl+Z undoes it. */
  const restoreTo = (target, label) => enqueue(async current => {
    if (target === current.revision) return null
    return restorePlan(current, target, label, written => { const h = hist.current; if (!h.stack.length || !(h.own.has(current.revision) || h.stack[h.stack.length - 1] === current.revision)) h.stack = [current.revision]; h.stack.push(written.revision); h.redo = []; setNote({ kind: 'info', text: `${label} · ${modChord('Z')} undoes` }) })
  })

  /** Undo the edit on top of the history, whoever made it (P8: including Hermes). */
  const undo = () => enqueue(async current => {
    const h = hist.current
    if (!h.stack.length) h.stack = [current.revision]
    const last = h.stack[h.stack.length - 1]
    // Below the bottom of this session's history, the file history goes on (Hermes' earlier
    // writes); never below a revision this session wrote (that would bring back an undone edit).
    const prev = h.stack.length > 1 ? h.stack[h.stack.length - 2] : h.own.has(last) ? 0 : last - 1
    if (prev < 1) { setNote({ kind: 'info', text: 'Nothing to undo' }); return null }
    const meta = await labelOf(last)
    const label = undoLabel(meta.label, meta.by)
    return restorePlan(current, prev, label, () => { h.stack.pop(); if (!h.stack.length) h.stack.push(prev); h.redo.push(last); setNote({ kind: 'info', text: doneNote(label) }) })
  })

  const redo = () => enqueue(async current => {
    const h = hist.current
    const target = h.redo[h.redo.length - 1]
    if (target === undefined) { setNote({ kind: 'info', text: 'Nothing to redo' }); return null }
    const meta = await labelOf(target)
    const what = wordedLabel(String(meta.label || '')).replace(/^Hermes:\s*/i, '').replace(/^(Undo|Redo)\s+/, '') || 'the last edit'
    const label = `Redo ${meta.by === 'hermes' ? 'Hermes: ' : ''}${what}`.slice(0, 120)
    return restorePlan(current, target, label, () => { h.redo.pop(); h.stack.push(target); setNote({ kind: 'info', text: doneNote(label) }) })
  })

  /** Undo one known write (the Hermes line): answers { revision } or { error } (shown by the caller). */
  const undoWrite = (before, after, label) => enqueue(async current => {
    // The line names one write; if the cut moved on since, the store refuses (expected = that write).
    const pinned = { revision: after, state: current.state }
    return restorePlan(pinned, before, label, () => { const h = hist.current; h.stack = [before]; h.redo = [after] })
  }, { quiet: true })

  const h0 = hist.current
  return {
    state: preview ? preview.state : base,
    previewing: Boolean(preview && preview.committed === undefined),
    busy, note,
    canUndo: Boolean(base && (h0.stack.length > 1 || (h0.stack[0] || 0) > 1) && doc.revision - (h0.stack[h0.stack.length - 1] || 0) < KEEP_DEPTH),
    canRedo: Boolean(base && h0.redo.length),
    showPreview, clearPreview, commit, undo, redo, undoWrite, writeState, external, restoreTo,
    clamp: op => (base ? clampEdit(base, op) : null),
    clampOn: (state, op) => clampEdit(state, op),
    say: text => setNote(text ? { kind: 'info', text } : null),
    dismissNote: () => setNote(null),
    showChange: () => { setNote(null); refetch() }
  }
}

export { CONFLICT_TEXT, EDIT_VERBS, clampEdit, doneNote, previewOps, undoLabel, useTimelineEditSession }
