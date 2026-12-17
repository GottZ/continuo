// Video page (lane w3-video, board E12): under the viewer the tools as icons, the shot's track
// (keyframes as pictures, role + frame in the tooltip; the sound track with its name and a lock at
// frame 0) and the takes as small numbered pictures (a running take with a progress line, the
// waiting ones as one "+N"). No seed, no status text and no "Barely moves" here: those sit in the
// Take tab. Every take card keeps data-testid fsh-take (data-state, data-label, data-job-id).
import { Spinner } from "../../shared/ui/components/workstation.js";
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { MediaThumb } from "../../shared/ui/thumbnails/media-stream-url.js";
import { basename } from "../../shared/util/paths/is-url.js";
import { FshPoster, fshCancelPending, fshGlyph, fshSmpte, fshStateWord, fshSubmittedAt, fshTakeState, fshTileLine } from "../takes/fsh-takes-limit.js";
import { elapsedClock } from "../../shared/api/jobs/normalize-status.js";
import { durationText } from "../../timeline/view/timeline-model.js";
import { cn, useValue } from "@hermes/plugin-sdk";
import { $reviewRequest, reviewCall } from "../review/take-review.js";
import { TakeDeleteDialog, TakeMenu } from "../takes/take-delete.js";
import { $shootContext } from "../../shared/api/state.js";
import { projectRefForContext } from "../../project/context/project-state-keys.js";
import { useCallback, useEffect, useRef, useState } from "../../shared/util/react.js";
import { jsx, jsxs } from "react/jsx-runtime";

const takeNumber = take => String(take.label || '').replace(/^Take\s+/, '')

/** Progress of a running take from the usual time of the model (0-1), null when unknown. */
function runProgress(take, now, etaSeconds) {
  const job = take && take.job
  const start = job && Number(job.runningAt || job.queuedAt || 0) * 1000 || (job && job.startedAt) || 0
  if (!start || !etaSeconds) return null
  return Math.max(0.02, Math.min(0.98, (now - start) / (etaSeconds * 1000)))
}

function FshStripTake({ take, ownerScope, current, onPick, now, etaSeconds, roots = [], onMenu = null }) {
  const state = fshTakeState(take)
  const n = takeNumber(take)
  // A take whose cancel is not settled shows the waiting tile's quiet words ("Will be cancelled"), never a clock or a
  // progress line: it will not run on.
  const pending = fshCancelPending(take) && (state === 'queued' || state === 'running')
  const p = !pending && (state === 'running' || state === 'sending') ? runProgress(take, now, etaSeconds) : null
  const word = state === 'done' ? '' : state === 'queued' || pending ? fshTileLine(take) : fshStateWord(take)
  // Lane w47-q4 item 5: a running take says so in the waiting tile's plain word style, with the clock its own line in the
  // Take tab shows (fshTakeLine: since Generate was pressed); the Hermes spinner and the progress line stay.
  const since = !pending && (state === 'running' || state === 'sending') ? fshSubmittedAt(take) : null
  const runWord = !pending && (state === 'running' || state === 'sending') ? (since ? `${word} · ${elapsedClock(now - since)}` : word) : ''
  return jsxs('button', { type: 'button', className: cn('fsh-st-take fw-b', (state === 'queued' || pending) && 'is-wait', current && 'is-current'), 'data-testid': 'fsh-take', 'data-state': state, 'data-cancel-pending': pending ? 'true' : undefined, 'data-label': take.label, 'data-take': take.label, 'data-job-id': take.id,
    'data-barely': state === 'done' && take.job && (take.job.barelyMoves === true || take.job.frozen === true) ? 'true' : undefined,
    'aria-current': current ? 'true' : undefined, 'aria-label': word ? `${take.label}, ${word.toLowerCase()}` : take.label, title: word ? `${take.label} · ${word}` : take.label, onClick: () => onPick(take.id),
    // The take's own menu (Delete…): right click, the menu key or Shift+F10, as on a Media tile; never the app's picture menu.
    ...(onMenu ? { 'data-hermes-context-menu-trigger': '', onContextMenu: event => { event.preventDefault(); event.stopPropagation(); onMenu(take, event.clientX, event.clientY, event.currentTarget) },
      onKeyDown: event => { if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); onMenu(take, r.left + 12, r.top + 12, event.currentTarget) } } } : {}),
    children: [
      jsx('span', { className: 'fsh-st-pic', children: state === 'done' ? jsx(FshPoster, { ownerScope, id: take.id, alt: '', file: take.job && take.job.savedPath ? { path: take.job.savedPath, fps: take.job.args && take.job.args.fps, roots } : null }) : state === 'queued' || pending ? jsx('span', { className: 'fsh-st-plus', 'data-testid': 'fsh-take-word', children: word }) : state === 'failed' ? jsx('span', { className: 'fsh-st-glyph is-fail', 'aria-hidden': 'true', children: '✕' }) : jsxs('span', { className: 'fsh-st-run', children: [jsx('span', { className: 'fsh-st-glyph', 'aria-hidden': 'true', children: jsx(Spinner, { label: word || 'Running', size: 'sm' }) }, 'g'), runWord ? jsx('span', { className: 'fsh-st-word', 'data-testid': 'fsh-take-word', children: runWord }, 'w') : null] }) }, 'p'),
      jsx('span', { className: 'fsh-st-n', 'data-testid': 'fsh-take-n', children: n }, 'n'),
      !pending && (state === 'running' || state === 'sending') ? jsx('span', { className: 'fsh-st-prog', 'data-testid': 'fsh-take-progress', 'aria-hidden': 'true', style: { '--p': p === null ? '0.35' : String(p) }, 'data-known': p === null ? 'false' : 'true' }, 'g') : null
    ] })
}

// Lane w6-link item 4: the frame notes of this shot's take reviews (continuo_review_read, the comparisons of
// the takes in this strip) are marks on a Notes lane; a click opens that review at the note's frame.
const NOTES_POLL_MS = 4_000
const tcOf = (f, fps) => { const s = Math.floor(f / fps); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}:${String(f % fps).padStart(2, '0')}` }
function useShotNotes(wb, takeIds) {
  const context = useValue($shootContext)
  const ref = projectRefForContext(wb.activeProject || (context && context.project) || null)
  const pid = ref ? ref.project_id : ''
  const [list, setList] = useState([])
  useEffect(() => {
    if (!pid) { setList([]); return undefined }
    let live = true
    const read = async () => { const out = await reviewCall('read', { project_ref: ref }); if (live && out && Array.isArray(out.comparisons)) setList(out.comparisons) }
    void read()
    const t = setInterval(read, NOTES_POLL_MS)
    return () => { live = false; clearInterval(t) }
  }, [pid])
  const ids = new Set(takeIds)
  return list.filter(c => c && c.a && c.b && (ids.has(c.a.id) || ids.has(c.b.id)) && Array.isArray(c.notes) && c.notes.length)
}

/** The strip under the viewer. */
function FshShotStrip({ wb, takes, stage, onPick, ownerScope, now, tools, kfHint, soundTrack, etaSeconds, waitingExtra = 0, idleTransport = false, middle = null, takeShown = null, fps = 24, editorOpen = false }) {
  const reviews = useShotNotes(wb, takes.map(t => t.id))
  const [menu, setMenu] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const queued = takes.filter(take => fshTakeState(take) === 'queued')
  const shown = takes.slice().reverse()
  const waiting = waitingExtra
  // Lane p9-vid (VID-114): the running take, else the selected one, is scrolled fully into the strip when it changes
  // (the strip only, never the page).
  const takesRef = useRef(null)
  const runningId = (shown.find(t => ['running', 'sending'].includes(fshTakeState(t))) || {}).id || ''
  const focusId = runningId || (stage && stage.id) || ''
  // Lane p13b-vid item 3: also after load and whenever the strip or its cards change size (the cards are 16:9 at the
  // strip's height, so they grow after the first layout and pushed the selected card past the edge), like a Resolve bin
  // keeps the selected clip in view. Only while the selection is the same: a scroll by the artist is never undone
  // unless the size changes.
  useEffect(() => {
    const box = takesRef.current
    if (!box || !focusId) return undefined
    const reveal = () => {
      const tile = [...box.querySelectorAll('[data-testid="fsh-take"]')].find(e => e.dataset.jobId === String(focusId))
      if (!tile) return
      const b = box.getBoundingClientRect(), r = tile.getBoundingClientRect()
      if (r.left < b.left) box.scrollLeft -= b.left - r.left
      else if (r.right > b.right) box.scrollLeft += r.right - b.right
    }
    reveal()
    if (typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(reveal)
    observer.observe(box)
    for (const tile of box.querySelectorAll('[data-testid="fsh-take"]')) observer.observe(tile)
    return () => observer.disconnect()
  }, [focusId, shown.length])
  // Lane w47-q4 item 5: tiles cut by the strip's edge get the house strip fade (the Image builder strip, image-workbench-css
  // .iwb-strip[data-fade]): on the side where more takes lie, none when all fit.
  const [fade, setFade] = useState('none')
  const measureFade = useCallback(() => {
    const box = takesRef.current
    if (!box) return
    const left = box.scrollLeft > 2, right = box.scrollLeft + box.clientWidth < box.scrollWidth - 2
    const next = left && right ? 'both' : left ? 'left' : right ? 'right' : 'none'
    setFade(prev => (prev === next ? prev : next))
  }, [])
  useEffect(() => {
    const box = takesRef.current
    measureFade()
    if (!box || typeof ResizeObserver !== 'function') return undefined
    const observer = new ResizeObserver(measureFade)
    observer.observe(box)
    for (const tile of box.children) observer.observe(tile)
    return () => observer.disconnect()
  }, [measureFade, shown.length, waiting])
  const keyframes = (wb.keyframes || []).filter(row => row && String(row.source || '').trim())
  // Lane p7-vid (VID-101): the SET shot length (Text mode too), never the model's maximum.
  const lastFrame = Number(wb.catalogMaxFrame || wb.shotLastFrame || wb.maxFrame) || 0
  const roleOf = (row, i) => (wb.selectedTarget && wb.selectedTarget.mode === 'keyframes_to_video' && wb.keyframesControl)
    ? (Number(row.frame) === 0 ? 'Opening frame' : Number(row.frame) === lastFrame ? 'Closing frame' : `Keyframe ${i + 1}`)
    : wb.keyframesControl && wb.selectedTarget && wb.selectedTarget.mode === 'references_to_video' ? `Guide ${i + 1}` : `Keyframe ${i + 1}`
  const kfLane = wb.keyframesControl || (wb.selectedTarget && wb.selectedTarget.capabilities && wb.selectedTarget.capabilities.keyframes)
  // Lane w10-video item 4 (board E12): an idle transport when no take plays (the player draws its own bar).
  // Lane p5e-vid (charter Video 11): glyphs, never words; SMPTE at the model's frame rate; disabled until a take exists.
  // w36-disabled GEM-204: the idle transport stays focusable (aria-disabled, no action) and names why.
  // w39-p2-video: the same ghost buttons, glyphs and order as the player's bar (Cut's transport vocabulary).
  const idle = (testid, icon, title) => jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon fsh-tbtn', 'data-testid': testid, title: `${title} · No take to play`, 'aria-label': title, 'aria-disabled': 'true', children: fshGlyph(icon) }, testid)
  const transport = idleTransport ? jsxs('div', { className: 'fsh-bar fsh-bar-idle', 'data-testid': 'fsh-transport', children: [
    jsx('span', { className: 'fsh-tc', 'data-testid': 'fsh-timecode', title: `Hours:minutes:seconds:frames at ${fps} fps`, children: [jsx('span', { className: 'fsh-tc-now', children: fshSmpte(0, fps) }, 'n'), ' / ', jsx('span', { className: 'fsh-tc-len', 'data-testid': 'fsh-tc-len', 'data-frames': lastFrame + 1, children: durationText(lastFrame + 1, { num: Number(fps) || 24, den: 1 }) }, 'l')] }, 'tc'),
    jsxs('div', { className: 'fsh-tgrp', role: 'group', 'aria-label': 'Transport', children: [
      idle('fsh-idle-start', 'stepb', 'Go to start (Home)'), idle('fsh-idle-back', 'chev-l', 'Back 1 frame (←)'), idle('fsh-idle-play', 'play', 'Play (Space)'), idle('fsh-idle-fwd', 'chev-r', 'Forward 1 frame (→)'), idle('fsh-idle-end', 'stepf', 'Go to end (End)')] }, 'grp'),
    jsx('input', { type: 'range', className: 'fsh-scrub', 'data-testid': 'fsh-scrub', 'aria-label': 'Position', title: 'Position · No take to play', min: 0, max: 0, value: 0, 'aria-disabled': 'true', readOnly: true }, 's'),
    idle('fsh-idle-full', 'fit', 'Fullscreen (F)')
  ] }, 'tr') : null
  return jsxs('div', { className: 'fsh-strip', 'data-testid': 'fsh-strip', children: [
    transport,
    jsxs('div', { className: 'fsh-st-tools', role: 'toolbar', 'aria-label': 'Tools', 'data-testid': 'fsh-tools', children: tools.filter(Boolean).map(tool => jsx(FwButton, { icon: tool.icon, variant: 'ghost', 'data-testid': tool.testid, 'aria-label': tool.label, title: tool.title || tool.label, 'aria-pressed': tool.pressed === undefined ? undefined : Boolean(tool.pressed), disabled: Boolean(tool.disabled), disabledReason: tool.disabled ? tool.title : '', onClick: tool.run }, tool.testid)) }, 't'),
    // Lane p6-vid (VID-092): the overview row goes while the keyframe editor is open (the editor is the lane then).
    kfLane && !editorOpen ? jsxs('div', { className: 'fsh-st-lane', 'data-testid': 'fsh-lane-keys', title: kfHint || undefined, children: [
      jsx('span', { className: 'fsh-st-name', children: wb.selectedTarget && wb.selectedTarget.mode === 'references_to_video' ? 'Guides' : 'Keyframes' }, 'l'),
      jsx('span', { className: 'fsh-st-row', children: keyframes.length
        ? keyframes.map((row, i) => jsx('span', { className: 'fsh-st-kf', 'data-testid': 'fsh-lane-kf', 'data-frame': row.frame, title: `${roleOf(row, i)} · frame ${row.frame}`, style: { '--x': lastFrame ? String(Math.max(0, Math.min(1, Number(row.frame) / lastFrame))) : '0' }, children: jsx(MediaThumb, { source: row.source, label: basename(row.source), imgClassName: 'object-cover' }) }, row.id || i))
        : jsx('span', { className: 'fsh-st-empty', 'data-testid': 'fsh-drop-hint', title: kfHint || undefined }, 'e') }, 'r')
    ] }, 'k') : null,
    middle,
    // Lane p5e-vid (charter Video 11): the Take and Audio lanes exist only with content.
    takeShown ? jsxs('div', { className: 'fsh-st-lane', 'data-testid': 'fsh-lane-take', children: [
      jsx('span', { className: 'fsh-st-name', children: takeShown && stage ? stage.label : 'Take' }, 'l'),
      jsx('span', { className: 'fsh-st-row', children: jsx('span', { className: 'fsh-st-film', title: stage ? stage.label : 'Take', children: jsx(FshPoster, { ownerScope, id: takeShown.id, alt: '' }) }, 'f') }, 'r')
    ] }, 'tk-lane') : null,
    soundTrack ? jsxs('div', { className: 'fsh-st-lane', 'data-testid': 'fsh-lane-audio', children: [
      jsx('span', { className: 'fsh-st-name', children: 'Audio' }, 'l'),
      jsxs('span', { className: 'fsh-st-audio', title: `${basename(soundTrack.source)} · locked at frame 0`, children: [
        jsx('span', { className: 'fsh-st-lock', 'data-testid': 'fsh-lane-lock', role: 'img', 'aria-label': 'Locked at frame 0', children: '🔒︎' }, 'k'),
        jsx('span', { className: 'fsh-st-an', 'data-testid': 'fsh-lane-audio-name', children: basename(soundTrack.source).replace(/\.[a-z0-9]+$/i, '') }, 'n')
      ] }, 'a')
    ] }, 'a') : null,
    reviews.length ? jsxs('div', { className: 'fsh-st-lane', 'data-testid': 'fsh-lane-notes', children: [
      jsx('span', { className: 'fsh-st-name', children: 'Notes' }, 'l'),
      jsx('span', { className: 'fsh-st-row', children: reviews.flatMap(cmp => cmp.notes.map(note => {
        const job = (wb.jobs || []).find(j => j && j.id === cmp.a.id)
        const fps = Number(job && job.entry && job.entry.args && job.entry.args.fps) > 0 ? Number(job.entry.args.fps) : 24
        const secs = Number(job && job.entry && job.entry.args && job.entry.args.duration_seconds) || 0
        const last = Math.max(1, Math.round(secs * fps) - 1 || lastFrame || 1)
        const text = `${tcOf(note.frame, fps)} · ${note.text}${note.by === 'hermes' ? ' (Hermes)' : ''}`
        return jsx('button', { type: 'button', className: 'fsh-st-note fw-b', 'data-testid': 'fsh-lane-note', 'data-frame': String(note.frame), 'data-comparison': cmp.comparison_id, 'aria-label': `Note at ${tcOf(note.frame, fps)}: ${note.text}`, title: text,
          style: { '--x': String(Math.max(0, Math.min(1, note.frame / last))) },
          onClick: () => { onPick(cmp.a.id); $reviewRequest.set({ cmp, frame: note.frame, n: Date.now() }) } }, cmp.comparison_id + ':' + (note.note_id || note.frame))
      })) }, 'r')
    ] }, 'n') : null,
    jsxs('div', { ref: takesRef, className: 'fsh-st-takes', 'data-testid': 'fsh-takes', 'data-layout': 'strip', 'data-focus': focusId || undefined, 'data-fade': fade, onScroll: measureFade, 'aria-label': `Takes · ${takes.length}`, children: [
      ...shown.map(take => jsx(FshStripTake, { take, ownerScope, current: take === stage, onPick, now, etaSeconds, roots: wb.approvedRoots, onMenu: ownerScope ? (t, x, y, el) => setMenu({ take: t, x, y, el }) : null }, take.id)),
      waiting ? jsxs('button', { type: 'button', className: 'fsh-st-take is-wait fw-b', 'data-testid': 'fsh-take-waiting', 'data-count': waiting, 'aria-label': `${waiting} waiting`, title: `${waiting} waiting`, onClick: () => { if (queued[0]) onPick(queued[0].id) },
        children: [jsx('span', { className: 'fsh-st-pic', children: jsx('span', { className: 'fsh-st-plus', children: `+${waiting}` }) }, 'p')] }, 'w') : null
    ] }, 'tk'),
    // Delete a take: a finished, failed or cancelled take; a waiting or running one is stopped first.
    menu ? jsx(TakeMenu, { at: menu, take: menu.take, running: menu.take.kind !== 'job' || !['done', 'failed'].includes(fshTakeState(menu.take)) || fshCancelPending(menu.take),
      returnTo: menu.el, onDelete: take => setDeleting({ take, el: menu.el }), onClose: () => setMenu(null) }, 'menu') : null,
    deleting ? jsx(TakeDeleteDialog, { ownerScope, take: { id: deleting.take.id, label: deleting.take.label }, returnTo: deleting.el, onDeleted: () => {}, onClose: () => setDeleting(null) }, 'delete') : null
  ] })
}

const FSH_STRIP_CSS = `
.fsh-strip{--fsh-st-row:32px;--fsh-st-take:44px;--fsh-st-n:16px;--fsh-st-prog:3px;flex:1 0 auto;display:flex;flex-direction:column;gap:4px;min-width:0;padding-top:6px}
/* Lane w10-video item 4: the takes row takes the rest of the stage (bigger take pictures, 16:9), so no empty band stays under it. */
.fsh-strip>.fsh-st-takes{flex:1 1 auto;max-height:204px}
.fsh-strip>.fsh-st-takes>.fsh-st-take{height:auto;min-height:var(--fsh-st-take);aspect-ratio:16/9;flex:0 0 auto;width:auto}
.fsh-st-tools{display:flex;align-items:center;gap:2px;min-width:0;flex-wrap:wrap}
.fsh-st-tools .fw-btn{min-width:28px;height:var(--fw-ctl-h,1.75rem)}
.fsh-st-lane{display:grid;grid-template-columns:72px minmax(0,1fr);align-items:center;gap:8px;min-height:var(--fsh-st-row);min-width:0}
.fsh-st-name{color:var(--fw-t2);font-size:var(--fw-fs,.75rem);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsh-st-row{position:relative;height:var(--fsh-st-row);min-width:0;border-radius:var(--fw-r0,2px);background:var(--fw-s1);box-shadow:inset 0 0 0 1px var(--fw-line)}
.fsh-st-kf{position:absolute;top:2px;left:calc(var(--x) * (100% - 48px));width:48px;height:var(--fw-ctl-h,1.75rem);overflow:hidden;background:var(--fw-s0)}
.fsh-st-kf img{width:100%;height:100%;object-fit:cover;display:block}
.fsh-st-note{position:absolute;top:2px;left:calc(var(--x) * (100% - 24px));width:24px;height:var(--fw-ctl-h,1.75rem);min-height:var(--fw-ctl-h-sm);padding:0;margin:0;border:0;border-radius:var(--fw-r0,2px);background:transparent;cursor:pointer}
.fsh-st-note::before{content:'';position:absolute;left:9px;top:2px;bottom:2px;width:6px;border-radius:var(--fw-r0,2px);background:var(--fw-warn)}
.fsh-st-note:hover::before,.fsh-st-note:focus-visible::before{outline:2px solid var(--fw-accent-ring);outline-offset:1px}
.fsh-st-empty{display:flex;align-items:center;height:100%;padding:0 8px;color:var(--fw-t3);font-size:var(--fw-fs,.75rem)}
.fsh-st-audio{display:flex;align-items:center;gap:6px;height:var(--fw-ctl-h,1.75rem);min-width:0;padding:0 8px;border-radius:var(--fw-r1);background:color-mix(in srgb,var(--fw-ok,#3a8) 22%,var(--fw-s1));color:var(--fw-t1);font-size:var(--fw-fs,.75rem)}
.fsh-st-lock{flex:none;font-size:var(--fw-fs,.75rem)}
.fsh-st-an{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fsh-st-takes{display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;min-width:0;min-height:var(--fsh-st-take);box-sizing:content-box;padding:2px 0;scrollbar-width:thin}
.fsh-bar-idle{border-top:1px solid var(--fw-line);border-radius:0}
.fsh-bar-idle .fsh-pbtn:disabled,.fsh-bar-idle .fsh-pbtn[aria-disabled=true],.fsh-bar-idle .fsh-tbtn[aria-disabled=true],.fsh-bar-idle .fsh-scrub[aria-disabled=true]{opacity:.4;cursor:default}
/* w39-regress (DESIGN.md Controls "Disabled": disabled ink 1.5:1 to 2.5:1 against its ground): at 40 % the primary ink
   still measured 3.1:1 on the dark bar, a resting icon's contrast. The off glyphs take the secondary ink, as the
   other disabled bar icons do (dark 3.1 -> within the band; light stays within it). */
.fsh-bar-idle .fsh-pbtn:disabled,.fsh-bar-idle .fsh-pbtn[aria-disabled=true],.fsh-bar-idle .fsh-tbtn[aria-disabled=true]{color:var(--ui-text-secondary)}
.fsh-bar-idle .fsh-scrub{flex:1 1 auto;min-width:0;height:var(--fw-ctl-h-sm)}
.fsh-st-film{position:absolute;inset:2px auto 2px 2px;width:56px;overflow:hidden}
.fsh-st-film img{width:100%;height:100%;object-fit:cover;display:block}
.fsh-strip>.fsh-work:not([hidden]){flex:none;max-height:none;overflow:visible;padding-bottom:0}
.fsh-strip:has(>.fsh-work:not([hidden])){flex:1 0 auto}
/* w39-p2-green3 (W12SC M-96): with the 36 px bar (4e9dfd27) a width-bound idle viewer left 18 px under the strip; the open
   editor takes the rest of the column, so nothing dead sits under the takes. The viewer grows first (1000:1) up to its
   width-bound max-height; only the remainder goes to the strip, so the viewer keeps its size. */
.fsh-strip:has(>.fsh-work:not([hidden]))>.fsh-work:not([hidden]){flex:1 0 auto}
.fsh-main:has(>.fsh-strip>.fsh-work:not([hidden]))>.fsh-playarea.is-idle{flex-grow:1000}
.fsh-strip:has(>.fsh-work:not([hidden]))>.fsh-st-takes{flex:none}
.fsh-st-take{position:relative;flex:0 0 72px;width:72px;height:var(--fsh-st-take);padding:0;margin:0;border:1px solid var(--fw-line-2);border-radius:0;background:var(--fw-s0);color:var(--fw-t1);cursor:pointer;overflow:hidden}
.fsh-st-take.is-current{outline:2px solid var(--ui-text-primary);outline-offset:1px}
.fsh-st-take.is-wait{border-style:dashed;background:transparent}
.fsh-st-pic{position:absolute;inset:0;display:grid;place-items:center}
.fsh-st-pic img{width:100%;height:100%;object-fit:cover;display:block}
.fsh-st-glyph{color:var(--fw-t2)}
.fsh-st-glyph.is-fail{color:var(--fw-err)}
.fsh-st-plus,.fsh-st-word{color:var(--fw-t2);font-size:var(--fw-fs,.75rem);font-variant-numeric:tabular-nums}
.fsh-st-run{display:inline-flex;align-items:center;gap:6px;max-width:calc(100% - 8px);min-width:0}
.fsh-st-run>.fsh-st-glyph{flex:none;display:inline-flex}
.fsh-st-word{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* w47-q4 item 5: the house strip fade (image-workbench-css.js .iwb-strip[data-fade]) where tiles are cut */
.fsh-st-takes[data-fade=right]{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 56px),transparent);mask-image:linear-gradient(to right,#000 calc(100% - 56px),transparent)}
.fsh-st-takes[data-fade=left]{-webkit-mask-image:linear-gradient(to left,#000 calc(100% - 56px),transparent);mask-image:linear-gradient(to left,#000 calc(100% - 56px),transparent)}
.fsh-st-takes[data-fade=both]{-webkit-mask-image:linear-gradient(to right,transparent,#000 40px,#000 calc(100% - 56px),transparent);mask-image:linear-gradient(to right,transparent,#000 40px,#000 calc(100% - 56px),transparent)}
.fsh-st-n{position:absolute;left:2px;top:2px;min-width:16px;height:var(--fsh-st-n);padding:0 3px;background:var(--fw-scrim,rgb(0 0 0 / .72));color:var(--fw-on-scrim,#f4f4f6);font-size:var(--fw-fs,.75rem);line-height:var(--fw-lh,1rem);text-align:center;font-variant-numeric:tabular-nums}
.fsh-st-prog{position:absolute;left:0;bottom:0;height:var(--fsh-st-prog);width:calc(var(--p) * 100%);background:var(--fw-accent-ring)}
.fsh-st-prog[data-known=false]{opacity:.6}
`

export { FSH_STRIP_CSS, FshShotStrip };
