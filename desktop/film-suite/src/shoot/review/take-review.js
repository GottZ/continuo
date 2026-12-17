// Take A/B (lane w5-review item 1, Video page, Take tab): pick two takes of the shot and compare them in
// one viewer, split (side by side) or toggle (one picture, \ switches A|B), both locked to one clock
// (compare-clock.js): play, loop IN-OUT, step frame (← →), one sound (the shot's sound file, else take
// A's own sound). Blind hides the take names until a choice; the backend shuffles which take is A.
// "Prefer A/B" stores the decision record; notes are per frame and sit as marks on the shot's track
// under the viewer. Every action is a route the agent has: continuo_review_start | read | note | decide.
// Lane p12-vid (VID-035), keys per the MAI Video Compare reference (ComfyUI-MAINodes README.md:1037-1060,
// web/video_compare.js:643-659 and :387): Shift+arrows step 12 frames, F flickers A against B (one picture,
// 250 ms, F again stops), double-click on the track resets the loop to the whole clip, Enter keeps the verdict
// (MAI stars the B side; in one-picture mode the side shown). The kept verdict is read back from
// /projects/review/read and shown on the Take tab after a reload.
import { rest } from "../../shared/api/runtime.js";
import { $shootContext, $shootTakeLabels } from "../../shared/api/state.js";
import { mediaStreamUrl } from "../../shared/ui/thumbnails/media-stream-url.js";
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { FwIcon } from "../../shared/ui/icons.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { projectRefForContext } from "../../project/context/project-state-keys.js";
import { atom, cn, useValue } from "@hermes/plugin-sdk";
import { useMediaMarks } from "../../media/feed/media-marks.js";
import { imageOwnerScope } from "../../image/builder-model/status-poll-limit.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { CompareClock } from "./compare-clock.js";
import { $removedTakes } from "../takes/take-delete.js";

const REVIEW_POLL_MS = 4_000
const OPEN = { cmp: null, pid: '' }
// Lane w6-link item 4: a note mark in the shot strip asks for its comparison at its frame ({ cmp, frame, n }).
const $reviewRequest = atom(null)
const SHOT_TAG = /^shot:(sh-[0-9a-f]{8})$/
/** The shot a review records: the Script shot a take is assigned to (Media mark shot:<id>), else the take's own key. */
function reviewShotKey(takeIds, marks) {
  for (const id of takeIds) {
    const tag = (((marks && marks[id]) || {}).tags || []).find(t => SHOT_TAG.test(t))
    if (tag) return SHOT_TAG.exec(tag)[1]
  }
  return takeIds[0] || 'shot'
}
/** True while a Take A/B is open: the Video page's View switch shows Compare (board G1: Compare = view switch). */
const $reviewOpen = atom(false)
// Lane w28-fix item 1 (VID-162; Resolve's viewer: choosing the single viewer leaves compare): the View switch's
// Player asks the open Take A/B to close (a counter, so each click is one request).
const $reviewCloseRequest = atom(0)
// The kept comparison is dropped too, so a Take tab mounted later (the 496 px sheet) does not bring it back.
const closeReview = () => { OPEN.cmp = null; $reviewOpen.set(false); $reviewCloseRequest.set(($reviewCloseRequest.get() || 0) + 1) }
const FPS_DEFAULT = 24
const isTyping = t => Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable))
// Lane p13-vid (VID-035 5b; Resolve/Frame.io compare: SMPTE under the viewer): hours:minutes:seconds:frames, two digits each.
const tc = (f, fps) => { const r = Math.max(1, Math.round(fps)), n = Math.max(0, Math.round(f)), s = Math.floor(n / r), p = v => String(v).padStart(2, '0'); return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}:${p(n % r)}` }
const FLICKER_MS = 250 // MAI video_compare.js:650
/** The newest decided comparison that holds this take (comparisons come newest first from review/read). */
function verdictFor(comparisons, takeId) {
  const c = (comparisons || []).find(x => x && x.decision && x.a && x.b && (x.a.id === takeId || x.b.id === takeId))
  return c ? { cmp: c, slot: c.decision.chosen_slot, label: (c[c.decision.chosen_slot] || {}).label || 'Take' } : null
}
const doneTakes = wb => (wb.jobs || []).filter(j => j && j.savedPath)
const fpsOf = job => { const v = Number(job && job.entry && job.entry.args && job.entry.args.fps); return v > 0 ? v : FPS_DEFAULT }

async function reviewCall(path, body) {
  const out = await rest(`/projects/review/${path}`, { method: 'POST', body, timeoutMs: 30_000 }).catch(e => ({ error: { message: String((e && e.message) || e) } }))
  return out || { error: { message: 'No answer.' } }
}

/** The Take tab's Compare…: choose the other take (+ Blind), start; open comparisons Hermes started show here too. */
function FshReview({ wb, job }) {
  const labels = useValue($shootTakeLabels) || {}
  // The Video page's project: the workbench's, else the page context's (as the view reads it).
  const context = useValue($shootContext)
  const ref = projectRefForContext(wb.activeProject || (context && context.project) || null)
  const pid = ref ? ref.project_id : ''
  // A deleted take (take-delete.js) is not offered for a new comparison, and Hermes' open comparison of one is not offered.
  const removed = useValue($removedTakes)[imageOwnerScope(wb.activeProject || (context && context.project) || null)] || []
  const others = doneTakes(wb).filter(j => j.id !== (job && job.id) && !removed.includes(j.id))
  const [picking, setPicking] = useState(false)
  const [other, setOther] = useState('')
  const [blind, setBlind] = useState(false)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  // The open comparison outlives a remount of the Take tab (the narrow layout moves it into a sheet).
  const [active, setActiveState] = useState(() => (OPEN.cmp && OPEN.pid === pid ? OPEN.cmp : null))
  const setActive = cmp => { OPEN.cmp = cmp; OPEN.pid = pid; $reviewOpen.set(Boolean(cmp)); setActiveState(cmp) }
  const [pending, setPending] = useState(null)
  const [comparisons, setComparisons] = useState([])
  useEffect(() => { $reviewOpen.set(Boolean(OPEN.cmp && OPEN.pid === pid)); return () => $reviewOpen.set(false) }, [pid])
  const seen = useRef(new Set())
  const anchor = useRef(null)
  const closeAsk = useValue($reviewCloseRequest)
  const closeSeen = useRef(closeAsk)
  useEffect(() => { if (closeAsk === closeSeen.current) return; closeSeen.current = closeAsk; setActive(null) }, [closeAsk])
  const markItems = (useMediaMarks(imageOwnerScope(wb.activeProject || (context && context.project) || null)) || {}).items || {}
  const [seekTo, setSeekTo] = useState(null)
  // A note mark in the shot strip: open its comparison and go to the note's frame.
  const request = useValue($reviewRequest)
  useEffect(() => {
    if (!request || !request.cmp) return
    $reviewRequest.set(null)
    seen.current.add(request.cmp.comparison_id)
    setPicking(false); setPending(null); setSeekTo({ frame: request.frame, n: request.n })
    setActive(request.cmp)
  }, [request])
  // Comparisons Hermes opened (continuo_review_start by hermes) are offered here, read every few seconds.
  useEffect(() => {
    if (!pid) return undefined
    let live = true
    const read = async () => {
      const out = await reviewCall('read', { project_ref: ref })
      if (!live || !out || !Array.isArray(out.comparisons)) return
      setComparisons(out.comparisons)
      const gone = $removedTakes.get()[imageOwnerScope(wb.activeProject || (context && context.project) || null)] || []
      const next = out.comparisons.find(c => !c.decision && c.by === 'hermes' && !seen.current.has(c.comparison_id) && !gone.includes(c.a && c.a.id) && !gone.includes(c.b && c.b.id))
      setPending(next || null)
    }
    void read()
    const t = setInterval(read, REVIEW_POLL_MS)
    return () => { live = false; clearInterval(t) }
  }, [pid])
  if (!job) return null
  const label = id => labels[id] || 'Take'
  const start = async () => {
    if (!ref || !other || busy) return
    setBusy(true); setIssue('')
    // The Script shot when the Video shot is linked to one (a take's Media mark shot:<id>), else the take's own key.
    // Lane p12-vid (bench finding): each take also names its file ({id, path}, review_1.py), so a copied or moved project
    // whose takes have no ledger row in this Hermes home still compares (the route checks the path is inside the project).
    const out = await reviewCall('start', { project_ref: ref, shot: reviewShotKey([job.id, other], markItems), blind, by: 'artist', takes: [job, others.find(o => o.id === other)].map(j => ({ id: j.id, label: label(j.id), ...(j.savedPath ? { path: j.savedPath } : {}) })) })
    setBusy(false)
    if (!out.comparison) { setIssue((out.error && out.error.message) || 'The comparison could not start.'); return }
    seen.current.add(out.comparison.comparison_id)
    setPicking(false); setActive(out.comparison)
  }
  const why = !ref ? 'Compare needs a project' : !others.length ? 'Compare needs a second finished take' : ''
  const children = [
    jsx(FwButton, { 'data-testid': 'review-compare', disabled: Boolean(why), title: why || 'Compare this take with another take of the shot: A|B on one clock (\\ switches)', onClick: () => { setOther(others[0] ? others[0].id : ''); setPicking(v => !v) }, children: 'Compare…' }, 'c')
  ]
  const verdict = verdictFor(comparisons, job.id)
  if (verdict && !active) children.push(jsx('p', { className: 'frv-verdict', 'data-testid': 'review-verdict', 'data-slot': verdict.slot, 'data-comparison': verdict.cmp.comparison_id,
    title: 'The kept verdict of the last comparison of this take', children: `Preferred ${verdict.slot.toUpperCase()} · ${verdict.label}${verdict.cmp.blind ? ' (blind)' : ''}` }, 'v'))
  if (pending && !active) children.push(jsxs('div', { className: 'frv-pending', 'data-testid': 'review-pending', children: [
    jsx('span', { children: 'Hermes opened a comparison' }, 't'),
    jsx(FwButton, { variant: 'secondary', 'data-testid': 'review-open-pending', title: 'Open the comparison Hermes started', onClick: () => { seen.current.add(pending.comparison_id); setActive(pending); setPending(null) }, children: 'Open' }, 'o')
  ] }, 'p'))
  if (picking) children.push(jsxs('div', { className: 'frv-pick', 'data-testid': 'review-pick', role: 'group', 'aria-label': 'Compare', children: [
    jsxs('label', { className: 'frv-row', children: [jsx('span', { className: 'frv-k', children: 'B' }, 'k'),
      jsx('select', { className: 'fw-select', 'data-testid': 'review-other', 'aria-label': 'Take B', value: other, onChange: e => setOther(e.target.value),
        children: others.map(o => jsx('option', { value: o.id, children: label(o.id) }, o.id)) }, 's')] }, 'b'),
    jsxs('label', { className: 'fsh-switch', title: 'Hide the take names and shuffle A and B until you choose', children: [jsx('input', { type: 'checkbox', role: 'switch', 'data-testid': 'review-blind', checked: blind, onChange: e => setBlind(e.target.checked) }, 'i'), jsx('span', { className: 'fsh-switch-t', children: 'Blind' }, 't')] }, 'bl'),
    jsxs('div', { className: 'fsh-actions', children: [
      jsx(FwButton, { 'data-testid': 'review-start', disabled: busy || !other, title: 'Open A|B', onClick: () => void start(), children: busy ? 'Opening…' : 'Compare' }, 'go'),
      jsx(FwButton, { variant: 'ghost', 'data-testid': 'review-cancel', onClick: () => setPicking(false), children: 'Cancel' }, 'x')
    ] }, 'a'),
    issue ? jsx('p', { className: 'fsh-why', role: 'alert', 'data-testid': 'review-issue', children: issue }, 'e') : null
  ] }, 'pick'))
  const onDecided = cmp => setComparisons(list => [cmp, ...list.filter(c => c.comparison_id !== cmp.comparison_id)])
  if (active) children.push(jsx(ReviewView, { wb, cmp: active, anchor, projectRef: ref, seekTo, onDecided, onClose: () => setActive(null) }, active.comparison_id))
  children.push(jsx('style', { children: REVIEW_CSS }, 'css'))
  return jsxs('div', { ref: anchor, className: 'frv', 'data-testid': 'review', children })
}

/** The stage rectangle the comparison covers (the Video page's canvas), followed while open. */
function useStageRect(anchor) {
  const [rect, setRect] = useState(null)
  useEffect(() => {
    const host = anchor.current && anchor.current.closest('[data-slot="shoot"]')
    const stage = host && host.querySelector('[data-testid="fsh-canvas"]')
    const read = () => { const r = (stage || document.body).getBoundingClientRect(); setRect({ left: r.left, top: r.top, width: r.width, height: r.height }) }
    read()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(read) : null
    if (ro && stage) ro.observe(stage)
    window.addEventListener('resize', read)
    return () => { if (ro) ro.disconnect(); window.removeEventListener('resize', read) }
  }, [])
  return rect
}

function ReviewView({ wb, cmp: start, anchor, projectRef, seekTo = null, onDecided = null, onClose }) {
  const rect = useStageRect(anchor)
  const [cmp, setCmp] = useState(start)
  const [mode, setMode] = useState('split')
  const [shown, setShown] = useState('a')
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(true)
  const [marks, setMarks] = useState({ in: null, out: null })
  const [total, setTotal] = useState(0)
  const [noteText, setNoteText] = useState('')
  const [issue, setIssue] = useState('')
  const [flicker, setFlicker] = useState(false)
  const aRef = useRef(null), bRef = useRef(null), sRef = useRef(null), clockRef = useRef(null)
  const jobOf = id => (wb.jobs || []).find(j => j.id === id) || null
  const ja = jobOf(cmp.a.id), jb = jobOf(cmp.b.id)
  const fps = fpsOf(ja)
  const soundFile = wb.catalogSound && wb.catalogSound.track && wb.catalogSound.track.source ? wb.catalogSound.track.source : ''
  const decided = cmp.decision || null
  const named = !cmp.blind || Boolean(decided)
  useEffect(() => {
    const clock = new CompareClock({ fps, onFrame: setFrame, onPlaying: setPlaying })
    clock.loop = true
    clockRef.current = clock
    clock.attach(aRef.current, bRef.current, sRef.current)
    let ready = 0
    const meta = () => { ready += 1; if (ready >= 2) { setTotal(clock.total); void clock.seek(seekTo && Number.isInteger(seekTo.frame) ? seekTo.frame : 0) } }
    for (const v of [aRef.current, bRef.current]) { if (v.readyState >= 1) meta(); else v.addEventListener('loadedmetadata', meta, { once: true }) }
    // Test and agent-inspection hook (never serialised): the live clock on its DOM node.
    if (aRef.current) aRef.current.closest('[data-testid="review-view"]').__reviewClock = clock
    return () => clock.destroy()
  }, [])
  useEffect(() => { if (clockRef.current) clockRef.current.loop = loop }, [loop])
  // A later strip mark on the open comparison moves it to that frame.
  useEffect(() => { const c = clockRef.current; if (c && seekTo && total) void c.seek(seekTo.frame) }, [seekTo && seekTo.n])
  const mark = which => { const c = clockRef.current; if (c) setMarks({ ...c.setMark(which) }) }
  // F (MAI): one picture, A and B alternate every 250 ms until F again (or a step, a mode change, Esc).
  useEffect(() => {
    if (!flicker) return undefined
    setMode('toggle')
    const t = setInterval(() => setShown(s => (s === 'a' ? 'b' : 'a')), FLICKER_MS)
    return () => clearInterval(t)
  }, [flicker])
  const resetLoop = () => { const c = clockRef.current; if (c) setMarks({ ...c.clearMarks() }) }
  const flip = () => { setFlicker(false); setMode('toggle'); setShown(s => (mode === 'split' ? 'a' : s === 'a' ? 'b' : 'a')) }
  useEffect(() => {
    const onKey = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return
      const c = clockRef.current; if (!c) return
      const k = e.key
      let used = true
      if (k === ' ') c.toggle()
      else if (k === 'ArrowLeft' || k === 'ArrowRight') { setFlicker(false); void c.step((k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 12 : 1)) }
      else if (k === 'f' || k === 'F') { if (!flicker) setMode('toggle'); setFlicker(!flicker) }
      else if (k === 'Enter') { if (!decided) void decide(mode === 'toggle' ? shown : 'b') }
      else if (k === '\\') flip()
      else if (k === 'i' || k === 'I') mark('in')
      else if (k === 'o' || k === 'O') mark('out')
      else if (k === 'l' || k === 'L') setLoop(v => !v)
      else if (k === 'Escape') onClose()
      else used = false
      if (used) { e.preventDefault(); e.stopPropagation() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  })
  const note = async () => {
    const text = noteText.trim(); if (!text) return
    const out = await reviewCall('note', { project_ref: projectRef, comparison_id: cmp.comparison_id, frame, text, by: 'artist' })
    if (!out.note) { setIssue((out.error && out.error.message) || 'The note was not kept.'); return }
    setNoteText(''); setIssue('')
    setCmp(c => ({ ...c, notes: [...(c.notes || []), out.note] }))
  }
  const decide = async slot => {
    const out = await reviewCall('decide', { project_ref: projectRef, comparison_id: cmp.comparison_id, chosen: slot, by: 'artist' })
    if (!out.decision) { setIssue((out.error && out.error.message) || 'The choice was not kept.'); return }
    setIssue(''); setFlicker(false); setCmp(c => ({ ...c, decision: out.decision }))
    if (onDecided) onDecided({ ...cmp, decision: out.decision })
  }
  const name = slot => (named ? `${slot.toUpperCase()} · ${cmp[slot].label || 'Take'}` : slot.toUpperCase())
  const pane = (slot, ref, job) => jsxs('figure', { className: cn('frv-pane', mode === 'toggle' && shown !== slot && 'is-hidden'), 'data-testid': `review-pane-${slot}`, 'data-slot': slot, children: [
    jsx('video', { ref, src: job && job.savedPath ? mediaStreamUrl(job.savedPath) : undefined, muted: slot === 'b' || Boolean(soundFile), playsInline: true, preload: 'auto', 'data-testid': `review-video-${slot}`, 'aria-label': name(slot) }, 'v'),
    jsx('figcaption', { className: 'frv-cap', 'data-testid': `review-label-${slot}`, children: name(slot) }, 'c')
  ] }, slot)
  const last = Math.max(1, total - 1)
  const pos = f => `${(Math.max(0, Math.min(last, f)) / last) * 100}%`
  const notes = cmp.notes || []
  const seekAt = e => { const r = e.currentTarget.getBoundingClientRect(); const c = clockRef.current; if (c) void c.seek(Math.round(((e.clientX - r.left) / r.width) * last)) }
  const chosenText = decided ? `Preferred ${decided.chosen_slot.toUpperCase()} · ${cmp[decided.chosen_slot].label || 'Take'}${cmp.blind ? ' (blind)' : ''}` : ''
  const style = rect ? { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' } : { inset: 0 }
  return jsxs('section', { className: 'frv-view', style, 'data-testid': 'review-view', 'data-mode': mode, 'data-shown': shown, 'data-frame': String(frame), 'data-playing': playing ? '1' : '0', 'data-blind': cmp.blind ? '1' : '0', 'data-flicker': flicker ? '1' : '0', 'aria-label': 'Compare A|B', children: [
    jsxs('div', { className: 'frv-head', children: [
      // Lane p13-vid (VID-035 5a; Resolve viewer compare / Frame.io: A, B and split are icon toggles, one pressed).
      jsxs('div', { className: 'frv-views', role: 'group', 'aria-label': 'View', children: [
        jsx('button', { type: 'button', className: 'frv-ic fw-b', 'aria-pressed': mode === 'toggle' && shown === 'a', 'data-testid': 'review-mode-a', 'aria-label': 'Show A', title: 'Show A (\\ switches, F flickers)', onClick: () => { setFlicker(false); setMode('toggle'); setShown('a') }, children: jsx('span', { className: 'frv-glyph', 'aria-hidden': 'true', children: 'A' }) }, 'a'),
        jsx('button', { type: 'button', className: 'frv-ic fw-b', 'aria-pressed': mode === 'toggle' && shown === 'b', 'data-testid': 'review-mode-b', 'aria-label': 'Show B', title: 'Show B (\\ switches, F flickers)', onClick: () => { setFlicker(false); setMode('toggle'); setShown('b') }, children: jsx('span', { className: 'frv-glyph', 'aria-hidden': 'true', children: 'B' }) }, 'b'),
        jsx('button', { type: 'button', className: 'frv-ic fw-b', 'aria-pressed': mode === 'split', 'data-testid': 'review-mode-split', 'aria-label': 'Split', title: 'A and B side by side', onClick: () => { setFlicker(false); setMode('split') }, children: jsx(FwIcon, { name: 'compare' }) }, 's')
      ] }, 'seg'),
      jsx('span', { className: 'frv-sp' }, 'sp'),
      decided ? jsx('span', { className: 'frv-chosen', 'data-testid': 'review-chosen', children: chosenText }, 'ch')
        : [jsx(FwButton, { 'data-testid': 'review-prefer-a', title: 'Keep A as the preferred take of this comparison (Enter while A is shown)', onClick: () => void decide('a'), children: 'Prefer A' }, 'pa'),
           jsx(FwButton, { 'data-testid': 'review-prefer-b', title: 'Keep B as the preferred take of this comparison (Enter)', onClick: () => void decide('b'), children: 'Prefer B' }, 'pb')],
      jsx(FwButton, { variant: 'ghost', icon: 'x', 'data-testid': 'review-close', 'aria-label': 'Close', title: 'Close (Esc)', onClick: onClose }, 'x')
    ] }, 'h'),
    jsxs('div', { className: cn('frv-panes', mode === 'toggle' && 'is-toggle'), children: [pane('a', aRef, ja), pane('b', bRef, jb)] }, 'p'),
    soundFile ? jsx('audio', { ref: sRef, src: mediaStreamUrl(soundFile), preload: 'auto', 'data-testid': 'review-sound' }, 'snd') : null,
    jsxs('div', { className: 'frv-track', 'data-testid': 'review-track', title: 'Seek (click) · whole clip (double-click)', onClick: seekAt, onDoubleClick: resetLoop, children: [
      marks.in !== null || marks.out !== null ? jsx('span', { className: 'frv-range', 'data-testid': 'review-range', style: { left: pos(marks.in ?? 0), width: `calc(${pos(marks.out ?? last)} - ${pos(marks.in ?? 0)})` } }, 'r') : null,
      ...notes.map(n => jsx('span', { className: 'frv-mark', 'data-testid': 'review-mark', 'data-frame': String(n.frame), title: `${tc(n.frame, fps)} · ${n.text}${n.by === 'hermes' ? ' (Hermes)' : ''}`, style: { left: pos(n.frame) },
        onClick: e => { e.stopPropagation(); const c = clockRef.current; if (c) void c.seek(n.frame) } }, n.note_id || n.frame + n.text)),
      jsx('span', { className: 'frv-head-line', style: { left: pos(frame) } }, 'ph')
    ] }, 't'),
    jsxs('div', { className: 'frv-bar', children: [
      jsx(FwButton, { variant: 'ghost', icon: 'chev-l', 'data-testid': 'review-prev', 'aria-label': 'Previous frame', title: 'Previous frame (←, Shift+← 12)', onClick: () => clockRef.current && void clockRef.current.step(-1) }, 'pv'),
      jsx(FwButton, { variant: 'ghost', icon: playing ? 'pause' : 'play', 'data-testid': 'review-play', 'aria-label': playing ? 'Pause' : 'Play', 'aria-pressed': playing, title: 'Play or pause both (Space)', onClick: () => clockRef.current && clockRef.current.toggle() }, 'pl'),
      jsx(FwButton, { variant: 'ghost', icon: 'chev-r', 'data-testid': 'review-next', 'aria-label': 'Next frame', title: 'Next frame (→, Shift+→ 12)', onClick: () => clockRef.current && void clockRef.current.step(1) }, 'nx'),
      jsx('span', { className: 'frv-tc', 'data-testid': 'review-tc', title: `Current / last frame, hours:minutes:seconds:frames at ${fps} fps`, children: `${tc(frame, fps)} / ${tc(last, fps)}` }, 'tc'),
      jsx('button', { type: 'button', className: 'frv-ic fw-b', 'data-testid': 'review-in', 'aria-label': 'Mark IN', title: 'IN at this frame (I)', onClick: () => mark('in'), children: jsx('span', { className: 'frv-glyph', 'aria-hidden': 'true', children: 'I' }) }, 'in'),
      jsx('button', { type: 'button', className: 'frv-ic fw-b', 'data-testid': 'review-out', 'aria-label': 'Mark OUT', title: 'OUT at this frame (O)', onClick: () => mark('out'), children: jsx('span', { className: 'frv-glyph', 'aria-hidden': 'true', children: 'O' }) }, 'out'),
      jsx('button', { type: 'button', className: 'frv-ic fw-b', 'data-testid': 'review-loop', 'aria-label': 'Loop', 'aria-pressed': loop, title: 'Loop IN-OUT (L)', onClick: () => setLoop(v => !v), children: jsx(FwIcon, { name: 'loop' }) }, 'lp'),
      jsx('input', { className: 'fw-input frv-note', 'data-testid': 'review-note-text', 'aria-label': 'Note on this frame', placeholder: `Note at ${tc(frame, fps)}`, value: noteText, maxLength: 500, onChange: e => setNoteText(e.target.value), onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); void note() } } }, 'nt'),
      jsx(FwButton, { 'data-testid': 'review-note-add', disabled: !noteText.trim(), disabledReason: noteText.trim() ? '' : 'Add note · Write the note first', title: 'Keep the note on this frame (Enter)', onClick: () => void note(), children: 'Add note' }, 'na')
    ] }, 'b'),
    issue ? jsx('p', { className: 'fsh-why', role: 'alert', 'data-testid': 'review-error', children: issue }, 'e') : null
  ] })
}

const REVIEW_CSS = `
.frv{display:grid;gap:6px;min-width:0}
.frv-pick{display:grid;gap:6px;padding:8px;border:1px solid var(--fw-line-2);border-radius:var(--fw-r1)}
.frv-row{display:grid;grid-template-columns:24px minmax(0,1fr);gap:8px;align-items:center}
.frv-k{color:var(--fw-t2)}
.frv-verdict{margin:0;color:var(--fw-t1);font-size:var(--fw-fs,.75rem)}
.frv-pending{display:flex;align-items:center;gap:8px;color:var(--fw-t1)}
.frv-view{position:fixed;z-index:40;display:flex;flex-direction:column;gap:6px;padding:8px;background:var(--ui-bg-chrome,var(--fw-s0));color:var(--fw-t1);font-size:var(--fw-fs,.75rem);min-width:0;min-height:0;box-sizing:border-box}
.frv-head,.frv-bar{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}
.frv-head .fw-seg button{min-height:var(--fw-ctl-h,1.75rem);padding:0 10px}
.frv-sp{flex:1 1 auto}
.frv-chosen{color:var(--fw-t1);font-weight:600}
.frv-panes{flex:1 1 auto;display:grid;grid-template-columns:1fr 1fr;gap:6px;min-height:0}
.frv-panes.is-toggle{grid-template-columns:1fr}
.frv-pane{position:relative;margin:0;min-width:0;min-height:0;display:flex;background:var(--fw-pic-lo,var(--fw-stage));border-radius:0}
.frv-panes.is-toggle .frv-pane{grid-area:1/1}
.frv-pane.is-hidden{visibility:hidden}
.frv-pane video{width:100%;height:100%;object-fit:contain;border-radius:0}
.frv-cap{position:absolute;left:6px;top:6px;padding:2px 6px;background:var(--ui-bg-chrome,var(--fw-s0));color:var(--fw-t1);border-radius:var(--fw-r0,2px)}
.frv-track{position:relative;height:var(--fw-ctl-h-sm);flex:0 0 var(--fw-ctl-h-sm);background:var(--fw-s1,var(--fw-s0));border:1px solid var(--fw-line);border-radius:var(--fw-r0,2px);cursor:pointer}
.frv-range{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--fw-accent) 22%,transparent)}
.frv-mark{position:absolute;top:2px;bottom:2px;width:6px;margin-left:-3px;background:var(--fw-warn);border-radius:var(--fw-r0,2px)}
.frv-head-line{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:var(--fw-accent);pointer-events:none}
.frv-tc{font-variant-numeric:tabular-nums;color:var(--fw-t2);white-space:nowrap}
.frv-views{display:flex;gap:2px}
.frv-ic{display:inline-grid;place-items:center;inline-size:var(--fw-ctl-h,1.75rem);block-size:var(--fw-ctl-h,1.75rem);padding:0;border:1px solid transparent;border-radius:var(--fw-r1,3px);background:transparent;color:var(--fw-t2);cursor:pointer}
.frv-ic:hover{background:var(--fw-hover)}
.frv-ic[aria-pressed="true"]{background:var(--fw-sel-bg);color:var(--fw-t1)}
.frv-ic:focus-visible{outline:2px solid var(--fw-focus,var(--fw-accent));outline-offset:1px}
.frv-ic .fw-ic{inline-size:16px;block-size:16px}
.frv-glyph{font-weight:600;font-size:var(--fw-fs,.75rem);line-height:1}
.frv-note{flex:1 1 160px;width:auto}
.frv-bar .fw-btn,.frv-head .fw-btn{min-height:var(--fw-ctl-h,1.75rem)}
@media (max-width:620px){.frv-panes{grid-template-columns:1fr;grid-template-rows:1fr 1fr}.frv-panes.is-toggle{grid-template-rows:1fr}}
`

export { $reviewCloseRequest, $reviewOpen, $reviewRequest, closeReview, FshReview, REVIEW_CSS, reviewCall, reviewShotKey };
