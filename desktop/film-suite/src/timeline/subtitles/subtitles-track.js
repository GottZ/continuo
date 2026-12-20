// The Subtitles track ST1 on the Cut page (lane w23-subs, CUT-173 / CUT-011). Reference (a design study):
// Resolve's subtitle track above the video tracks (cue = a clip: drag to move, edges to trim, Inspector for the text),
// FCP's inline caption editor (double-click) and red over-limit captions, Premiere's split / merge. Every gesture sends
// the same verbs Hermes sends (continuo_subtitles_apply: move, set_times, set_text, split, merge, delete, add,
// set_track), one write per gesture, against the read revision.
import { useEffect, useLayoutEffect, useRef, useState } from "../../shared/util/react.js";
import { atom, useValue } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { FwIcon } from "../../shared/ui/icons.js";
import { formatTimecode } from "../view/timeline-model.js";
import { exportSubtitles, stateAt, subtitleFrame } from "./subtitles-source.js";

const SUB_ROW_H = 36
const SUB_EDGE_PX = 6
const SUB_DRAG_PX = 3
const SUB_ADD_SECONDS = 2
// The cue being typed into on the track (FCP's inline caption editor): { id } or null.
const $subEdit = atom(null)

/** The ST1 row for trackRows (above the picture tracks, as Resolve and Premiere place it), or null without a track. */
function subsRow(subs) {
  return subs && subs.data && subs.data.present ? { key: 'subs', label: 'ST1', h: SUB_ROW_H, subs: subs.data } : null
}

function fit(ctx, text, max) {
  if (max <= 8) return ''
  if (ctx.measureText(text).width <= max) return text
  let lo = 0, hi = text.length
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid; else hi = mid - 1 }
  return lo ? text.slice(0, lo) + '…' : ''
}

/** The words that fit in `max` px on up to `lines` lines (word wrap; the last line ends in … when words are left). */
function fitLines(ctx, text, max, lines) {
  if (max <= 8) return []
  const words = text.split(/\s+/).filter(Boolean), out = []
  let i = 0
  while (i < words.length && out.length < lines) {
    let line = words[i]
    if (ctx.measureText(line).width > max) { out.push(fit(ctx, line, max)); i += 1; if (out.length === lines && i < words.length && !out[out.length - 1].endsWith('…')) out[out.length - 1] = fit(ctx, out[out.length - 1] + '…', max); continue }
    i += 1
    while (i < words.length && ctx.measureText(line + ' ' + words[i]).width <= max) { line += ' ' + words[i]; i += 1 }
    out.push(line)
  }
  if (i < words.length && out.length) out[out.length - 1] = fit(ctx, out[out.length - 1] + ' ' + words.slice(i).join(' '), max)
  return out.filter(Boolean)
}

/** The cue as drawn: the drag preview's times while it is dragged. */
const shownCue = (cue, preview) => (preview && preview.id === cue.id ? { ...cue, start: preview.start, end: preview.end } : cue)

/** Paint the ST1 row: one block per cue (text, QC tint, selection look A, Hermes' dashed outline). */
function drawSubtitleRow(ctx, row, { C, view, width, selected = null, preview = null, stats = null }) {
  const x = f => (f - view.start) * view.ppf
  const endFrame = view.start + width / view.ppf
  ctx.fillStyle = C.laneAlt; ctx.fillRect(0, row.y, width, row.h)
  const off = row.subs.track && row.subs.track.enabled === false
  ctx.font = '11px "Segoe UI", system-ui, sans-serif'; ctx.textBaseline = 'middle'
  for (const raw of row.subs.cues) {
    const cue = shownCue(raw, preview)
    if (cue.end < view.start || cue.start > endFrame) continue
    const x0 = x(cue.start), w = Math.max(1, (cue.end - cue.start) * view.ppf)
    const sel = selected === cue.id
    ctx.globalAlpha = off ? 0.45 : 1
    ctx.fillStyle = C.subtitle || C.section; ctx.fillRect(x0, row.y + 3, w, row.h - 6)
    // Lane w24-rest (subtitles look c): a rule breach marks the whole cue (Resolve: the CPS turns red; FCP: the caption
    // turns red) - a full-height warn border and a corner flag - not a 3 px line the cue's text could hide.
    if (cue.qc.length) { ctx.fillStyle = C.limit; ctx.fillRect(x0, row.y + 3, w, 3); ctx.fillRect(x0, row.y + row.h - 6, w, 3) }
    ctx.strokeStyle = cue.qc.length && !sel ? C.limit : sel ? C.sel : C.edge; ctx.lineWidth = sel || cue.qc.length ? 2 : 1
    ctx.strokeRect(x0 + 0.5, row.y + 3.5, Math.max(0, w - 1), row.h - 7)
    if (cue.qc.length && w >= 14) { ctx.fillStyle = C.limit; ctx.beginPath(); ctx.moveTo(x0 + w - 9, row.y + 3); ctx.lineTo(x0 + w, row.y + 3); ctx.lineTo(x0 + w, row.y + 12); ctx.closePath(); ctx.fill() }
    if (cue.by === 'hermes') { ctx.save(); ctx.strokeStyle = C.hermes; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(x0 + 2, row.y + 5, Math.max(0, w - 4), row.h - 10); ctx.restore() }
    ctx.globalAlpha = 1
    ctx.fillStyle = off ? C.text3 : C.text
    // Lane w24-rest (subtitles look b): the cue shows its words like Resolve's subtitle clips - two lines of 11 px in
    // the 36 px row, word-wrapped, before any ellipsis (one line of 12 px read only "T…" / "No…" at cut zoom).
    const drawn = fitLines(ctx, cue.lines.join(' '), w - 8, 2)
    drawn.forEach((t, k) => ctx.fillText(t, x0 + 4, row.y + row.h / 2 + 1 + (drawn.length === 2 ? (k ? 6.5 : -6.5) : 0)))
    if (stats) stats.push({ id: cue.id, x: Math.round(x0), w: Math.round(w * 10) / 10, start: cue.start, end: cue.end, text: cue.lines.join(' '), drawn: drawn.join(' '), sel, qc: cue.qc, by: cue.by })
  }
  ctx.fillStyle = C.line; ctx.fillRect(0, row.y + row.h - 1, width, 1)
}

/** What a pointer at lane x grabs on ST1: { cue, part: 'in' | 'out' | 'body', index } or null. */
function subHit(data, view, x) {
  const fx = view.start + x / view.ppf
  const cues = data.cues
  for (let i = 0; i < cues.length; i += 1) {
    const c = cues[i]
    const a = (c.start - view.start) * view.ppf, b = (c.end - view.start) * view.ppf
    const zone = Math.min(SUB_EDGE_PX, (b - a) / 3)
    if (x < a - 0.5 || x > b + 0.5) continue
    if (x - a <= zone) return { cue: c, part: 'in', index: i }
    if (b - x <= zone) return { cue: c, part: 'out', index: i }
    if (fx >= c.start && fx < c.end) return { cue: c, part: 'body', index: i }
  }
  return null
}

/** The free frames a cue may move into: [previous cue's end, next cue's start] (overlaps are refused by the route). */
function room(data, index) {
  const prev = data.cues[index - 1], next = data.cues[index + 1]
  return { lo: prev ? prev.end : 0, hi: next ? next.start : Infinity }
}

/** One drag on ST1: move (body) or trim (edge), previewed locally, one write on release; a click selects. */
function startSubDrag(g, event, hit) {
  // Lane w24-rest: a locked ST1 selects, never edits (as a locked V track: "V1 is locked").
  if (g.data && g.data.track && g.data.track.locked === true) { g.onSelect({ kind: 'sub', id: hit.cue.id }); if (g.say) g.say('ST1 is locked'); return }
  const target = event.currentTarget
  const x0 = g.local(event).x, ppf = g.view.ppf
  const { cue, part, index } = hit
  const { lo, hi } = room(g.data, index)
  let moved = false, last = null
  if (target.setPointerCapture) target.setPointerCapture(event.pointerId)
  const compute = e => {
    const dx = g.local(e).x - x0
    if (!moved && Math.abs(dx) < SUB_DRAG_PX) return null
    moved = true
    const d = Math.round(dx / ppf)
    if (part === 'body') { const delta = Math.max(lo - cue.start, Math.min(hi - cue.end, d)); return { id: cue.id, start: cue.start + delta, end: cue.end + delta, delta } }
    if (part === 'in') { const start = Math.max(lo, Math.min(cue.end - 1, cue.start + d)); return { id: cue.id, start, end: cue.end, delta: start - cue.start } }
    const end = Math.min(hi, Math.max(cue.start + 1, cue.end + d)); return { id: cue.id, start: cue.start, end, delta: end - cue.end }
  }
  const tc = f => formatTimecode(g.model.startTc + f, g.model.rate)
  const move = e => {
    const out = compute(e)
    if (!out) return
    if (!last) g.onSelect({ kind: 'sub', id: cue.id })
    last = out
    g.setPreview(out)
    g.onDrag(part === 'body' ? `Move subtitle ${out.delta >= 0 ? '+' : '−'}${Math.abs(out.delta)} f · ${tc(out.start)}` : `Trim subtitle ${part === 'in' ? 'in' : 'out'} ${out.delta >= 0 ? '+' : '−'}${Math.abs(out.delta)} f · ${tc(part === 'in' ? out.start : out.end)}`)
  }
  const detach = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', cancel) }
  const up = () => {
    detach(); g.onDrag('')
    if (!moved || !last) { g.onSelect({ kind: 'sub', id: cue.id }); g.setPreview(null); return }
    if (!last.delta) { g.setPreview(null); return }
    const op = part === 'body' ? { op: 'move', id: cue.id, delta: last.delta } : part === 'in' ? { op: 'set_times', id: cue.id, start: last.start } : { op: 'set_times', id: cue.id, end: last.end }
    const label = part === 'body' ? `Move subtitle ${last.delta > 0 ? '+' : '−'}${Math.abs(last.delta)} f` : `Trim subtitle ${part} to ${tc(part === 'in' ? last.start : last.end)}`
    void g.apply([op], label).then(() => g.setPreview(null))
  }
  const cancel = () => { detach(); g.onDrag(''); g.setPreview(null) }
  target.addEventListener('pointermove', move); target.addEventListener('pointerup', up); target.addEventListener('pointercancel', cancel)
}

/** The ops of a key on a selected cue (S split at the playhead, M merge with the next, Delete, Alt+←/→ move,
 *  Enter types), or null when the key is not a subtitle key. */
function subKeyPlan(event, { data, id, playhead }) {
  const i = data.cues.findIndex(c => c.id === id)
  if (i < 0) return null
  const cue = data.cues[i], k = event.key, lower = typeof k === 'string' ? k.toLowerCase() : ''
  if (event.ctrlKey || event.metaKey) return null
  // Lane w24-rest: a locked ST1 takes no edit key (the key says why, as a locked V track's edit does).
  if (data.track && data.track.locked === true && (k === 'Delete' || k === 'Backspace' || k === 'Enter' || k === 'F2' || lower === 's' || lower === 'm' || (event.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')))) return { refuse: 'ST1 is locked' }
  if (event.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')) {
    const { lo, hi } = room(data, i)
    const want = (k === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 5 : 1)
    const delta = Math.max(lo - cue.start, Math.min(hi - cue.end, want))
    return delta ? { ops: [{ op: 'move', id, delta }], label: `Move subtitle ${delta > 0 ? '+' : '−'}${Math.abs(delta)} f` } : { refuse: 'No room to move the subtitle' }
  }
  if (event.altKey || event.shiftKey) return null
  if (k === 'Delete' || k === 'Backspace') return { ops: [{ op: 'delete', id }], label: 'Delete subtitle', clear: true }
  if (k === 'Enter' || k === 'F2') return { edit: true }
  if (lower === 's') return cue.start < playhead && playhead < cue.end ? { ops: [{ op: 'split', id, at_frame: playhead }], label: 'Split subtitle at the playhead' } : { refuse: 'Playhead outside the subtitle' }
  if (lower === 'm') {
    const next = data.cues[i + 1]
    return next ? { ops: [{ op: 'merge', ids: [id, next.id] }], label: 'Merge subtitle with the next' } : { refuse: 'No next subtitle' }
  }
  return null
}

/** Free frames for a new cue at the playhead (SUB_ADD_SECONDS long, cut short by the next cue), or null. */
function addPlan(data, model, playhead) {
  const at = Math.max(0, Math.min(playhead, Math.max(0, model.total - 1)))
  if (data && data.cues.some(c => c.start <= at && at < c.end)) return null
  const next = data ? data.cues.find(c => c.start > at) : null
  const end = Math.min(at + Math.round(SUB_ADD_SECONDS * model.fps), next ? next.start : Infinity, Math.max(at + 1, model.total))
  return end > at ? { start: at, end } : null
}

/** ST1's head: its name, the Lock toggle and the Show / Hide toggle (set_track locked / enabled); a click on the name
 *  shows the track's style. Lane w24-rest (owner decision, parity with V/A): the same Lock as a V track's head. */
function SubsHead({ data, subs, onSelect }) {
  const on = data.track.enabled !== false
  const locked = data.track.locked === true
  return [
    jsx('button', { type: 'button', className: 'tlv-head-t tlsub-name', 'data-testid': 'tl-subs-head', title: 'Subtitle track: style in the inspector', onPointerDown: e => e.stopPropagation(), onClick: () => onSelect({ kind: 'sub', id: null }), children: 'ST1' }, 't'),
    jsxs('span', { className: 'tlv-togs', children: [
      jsx('button', { type: 'button', className: 'tlv-tog fw-b', 'aria-pressed': locked, 'data-testid': 'tl-locked-ST1', 'aria-label': locked ? 'Unlock ST1' : 'Lock ST1',
        title: locked ? 'Unlock ST1' : 'Lock ST1 (no edits)', disabled: subs.busy, onPointerDown: e => e.stopPropagation(),
        onClick: e => { e.stopPropagation(); void subs.apply([{ op: 'set_track', locked: !locked }], locked ? 'Unlock ST1' : 'Lock ST1') }, children: jsx(FwIcon, { name: locked ? 'lock' : 'unlock' }) }, 'l'),
      jsx('button', { type: 'button', className: 'tlv-tog fw-b', 'aria-pressed': !on, 'data-testid': 'tl-subs-enabled', 'aria-label': on ? 'Hide ST1' : 'Show ST1',
        title: on ? 'Hide subtitles (viewer and film)' : 'Show subtitles (hidden in the viewer and film)', disabled: subs.busy, onPointerDown: e => e.stopPropagation(),
        onClick: e => { e.stopPropagation(); void subs.apply([{ op: 'set_track', enabled: !on }], on ? 'Hide subtitles' : 'Show subtitles') }, children: jsx(FwIcon, { name: on ? 'eye' : 'eye-off' }) }, 'g')] }, 'g')
  ]
}

/** The Subtitles menu in the ruler head: Create subtitles from audio (Resolve: Timeline > Create Subtitles from Audio),
 *  a line at the playhead, SRT / WebVTT files. */
function SubsMenu({ subs, model, playhead, project, onSelect }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const down = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    document.addEventListener('pointerdown', down, true); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', down, true); document.removeEventListener('keydown', key, true) }
  }, [open])
  const data = subs.data
  const any = Boolean(data && data.cues.length)
  const blocked = subs.busy || !subs.canWrite
  const add = addPlan(data, model, playhead)
  const run = async fn => { setOpen(false); await fn() }
  const item = (cmd, label, title, fn, disabled = false) => jsx('button', { type: 'button', role: 'menuitem', className: 'fw-menu-i', 'data-cmd': cmd, 'aria-disabled': disabled ? 'true' : undefined, title,
    onClick: () => { if (!disabled) void run(fn) }, children: label }, cmd)
  const file = async format => {
    try { const out = await exportSubtitles(project, null, format); subs.say(`${out.cues} ${out.cues === 1 ? 'subtitle' : 'subtitles'} written · ${out.file}`) } catch (error) { subs.say(`${format === 'srt' ? 'SRT' : 'WebVTT'}: ${(error && error.message) || 'not written'}`) }
  }
  return jsxs('span', { ref, className: 'tlv-sadd tlsub-add', children: [
    jsx('button', { type: 'button', className: 'tlv-tog fw-b', 'data-testid': 'tl-subs-menu-btn', 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-label': 'Subtitles', 'data-busy': subs.busy ? '1' : undefined,
      title: 'Subtitles: from audio, add, SRT / WebVTT', onPointerDown: e => e.stopPropagation(), onClick: () => setOpen(o => !o), children: jsx(FwIcon, { name: 'type' }) }),
    open ? jsxs('div', { className: 'fw-menu tlv-menu tlv-soundmenu tlsub-menu', role: 'menu', 'aria-label': 'Subtitles', 'data-testid': 'tl-subs-menu', children: [
      jsx('div', { className: 'fw-menu-h', children: 'Create subtitles from audio' }, 'h1'),
      item('create:dialogue', 'Dialogue', 'Transcribe the dialogue tracks and the clips with sound on (local, word times); edited lines stay', () => subs.transcribe({ source: 'dialogue' }), blocked),
      item('create:all', 'All sound', 'Transcribe every audible sound of the cut (music and effects too); edited lines stay', () => subs.transcribe({ source: 'all' }), blocked),
      jsx('div', { className: 'fw-menu-sep', role: 'separator' }, 's1'),
      item('add', 'Add subtitle at playhead', add ? `A ${SUB_ADD_SECONDS} s line at ${formatTimecode(model.startTc + add.start, model.rate)}` : 'A subtitle is already at the playhead', async () => {
        const out = await subs.apply([{ op: 'add', start: add.start, end: add.end, text: 'Subtitle' }], 'Add subtitle')
        const made = out && out.results.find(r => r.op === 'add')
        if (made) { onSelect({ kind: 'sub', id: made.id }); $subEdit.set({ id: made.id }) }
      }, !data || !add || blocked),
      jsx('div', { className: 'fw-menu-sep', role: 'separator' }, 's2'),
      item('export:srt', 'Export SRT', any ? 'SubRip file in the project output folder, frame-exact' : 'No subtitles', () => file('srt'), !any),
      item('export:vtt', 'Export WebVTT', any ? 'WebVTT file in the project output folder, frame-exact' : 'No subtitles', () => file('vtt'), !any)
    ] }, 'm') : null
  ] })
}

/** The inline editor over a cue on ST1 (FCP: double-click a caption): Enter writes (set_text), Shift+Enter a line
 *  break, Esc leaves it unchanged. */
function SubInlineEditor({ subs, rows, view }) {
  const editing = useValue($subEdit)
  const ref = useRef(null)
  const data = subs.data
  const row = rows.rows.find(r => r.key === 'subs')
  const cue = editing && data ? data.cues.find(c => c.id === editing.id) : null
  const [text, setText] = useState('')
  useLayoutEffect(() => { if (cue) { setText(cue.text); const el = ref.current; if (el) { el.focus(); el.select() } } }, [subs.scope, cue && cue.id])
  if (!cue || !row) return null
  const left = Math.max(0, (cue.start - view.start) * view.ppf), width = Math.max(160, (cue.end - cue.start) * view.ppf)
  const done = write => {
    $subEdit.set(null)
    const t = text.trim()
    if (write && t && t !== cue.text) void subs.apply([{ op: 'set_text', id: cue.id, text: t }], 'Subtitle text')
  }
  return jsx('textarea', { ref, className: 'fw-input tlsub-edit', 'data-testid': 'tl-subs-edit', 'aria-label': 'Subtitle text', value: text, rows: 2, spellCheck: true,
    style: { left: left + 'px', top: row.y + 'px', width: width + 'px' },
    onPointerDown: e => e.stopPropagation(), onChange: e => setText(e.target.value), onBlur: () => done(true),
    onKeyDown: e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); done(false) } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); done(true) } } })
}

/** The subtitle in the program monitor: the rasteriser's PNG of the state at the playhead, the picture burn-in draws
 *  (the PNG is the cut's frame size and fills the frame box, so the viewer shows what is exported). */
function SubtitleOverlay({ subs, frame, project }) {
  const data = subs && subs.data
  const st = stateAt(data, frame)
  const [img, setImg] = useState(null)
  const revision = data ? data.revision : 0
  useEffect(() => {
    if (!st) { setImg(null); return undefined }
    let live = true
    void subtitleFrame(project, data.timelineId, revision, st.cue, st.active, subs.scope).then(r => { if (live) setImg(r ? { ...r, scope: subs.scope, cue: st.cue, active: st.active, revision } : null) })
    // The next states are fetched ahead, so playback shows them on their frame.
    const at = data.states.indexOf(st)
    for (const next of data.states.slice(at + 1, at + 3)) void subtitleFrame(project, data.timelineId, revision, next.cue, next.active, subs.scope)
    return () => { live = false }
  }, [subs.scope, st ? st.cue : '', st ? st.active : null, revision])
  if (!st || !img || img.scope !== subs.scope || img.cue !== st.cue || img.active !== st.active || img.revision !== revision) return null
  return jsx('img', { className: 'tlsub-ov', 'data-testid': 'tl-subs-overlay', 'data-cue': st.cue, 'data-active': st.active === null || st.active === undefined ? '' : String(st.active), 'data-key': img.key, src: img.url, alt: '', draggable: false })
}

const SUBS_CSS = `
.tlv .tlsub-name{all:unset;flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;cursor:pointer;color:inherit}
/* Lane w24-rest (ST1 lock): the head carries Lock and Show / Hide (24 px each, as V1); the ST1 badge slims its padding so all three fit 88 px. */
.tlv .tlv-head[data-row=subs]{gap:0;padding-right:0}
.tlv .tlv-head[data-row=subs] .tlsub-name.tlv-head-t{flex:1 1 0px;min-width:0;padding:3px 4px !important;overflow:hidden}
.tlv .tlv-head[data-row=subs] .tlv-togs{flex:none}
.tlv .tlv-head[data-row=subs] .tlv-tog{width:var(--fw-ctl-h-sm);height:var(--fw-ctl-h-sm)}
.tlv .tlv-head[data-row=subs]{padding-left:4px}
.tlv .tlsub-name:focus-visible{outline:2px solid var(--fw-accent);outline-offset:-2px}
.tlsub-add .tlv-tog{padding:0;flex:none;min-width:var(--fw-ctl-h)}
.tlv-sadd.tlsub-add{flex:none} /* w33-design: the 12 px bar groups must not squeeze the Subtitles button (16 px seen) */
.tlsub-edit{position:absolute;z-index:6;box-sizing:border-box;min-height:var(--fw-ctl-h);max-width:calc(100% - 8px);resize:none;font-size:var(--fw-fs,.75rem);line-height:1.3}
.tlv-frame>.tlsub-ov{position:absolute;inset:0;z-index:5;width:100%;height:100%;pointer-events:none;user-select:none}
`

export { $subEdit, SUBS_CSS, SUB_ROW_H, SubInlineEditor, SubsHead, SubsMenu, SubtitleOverlay, addPlan, drawSubtitleRow, room, startSubDrag, subHit, subKeyPlan, subsRow }
