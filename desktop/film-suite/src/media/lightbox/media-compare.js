// Migrated declarations: original text and comments preserved.
import { fimAutoName, fimSpecLine } from "../../image/components/fim-model-header.js";
import { useNow } from "../../page/jobs/film-suite-path.js";
import { useWindowControlsRoom } from "../../page/window-controls-room.js";
import { shootTakeOf } from "../../shared/api/jobs/normalize-status.js";
import { rest } from "../../shared/api/runtime.js";
import { $imageContextsStale, $mediaFeedStale, $shootTakeLabels } from "../../shared/api/state.js";
import { mediaStreamUrl } from "../../shared/ui/thumbnails/media-stream-url.js";
import { ID } from "../../shared/util/constants.js";
import { parentPath } from "../../shared/util/paths/is-url.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { FshPlayer } from "../../shoot/takes/fsh-takes-limit.js";
import { MediaKeep, MediaOpeningFrame, localClipPath, mediaHeading, mediaSettingRows, mediaThumbQuery, useFullPicture } from "../feed/normalize-media-item.js";
import { MediaFileActions, mediaActionButton, mediaFileLine, useLocalPicture, useProbedFile } from "../files/media-file-of.js";
import { cn, useQuery, useValue } from "@hermes/plugin-sdk";
import { libraryItem } from "../feed/media-library.js";
import { markKeyChanges, useMediaMarks, withMarks, writeMediaMarks } from "../feed/media-marks.js";
import { MEDIA_MARKS_CSS, MediaMarksBar } from "../view/media-marks-bar.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { FwIcon } from "../../shared/ui/icons.js";
import { cutSourceOf } from "../../timeline/ops/timeline-take-ids.js";
import { ADD_CUT_CSS, AddToCut, fileCutSource } from "../../timeline/view/timeline-add.js";
import { SOURCE_MONITOR_CSS, SourceMonitor } from "../../timeline/view/timeline-source-monitor.js";
import { useItemMenuHost } from "../column/media-reference.js";


function MediaCompare({ ownerScope, items, onClose }) {
  const [a, b] = items
  const pa = useFullPicture(ownerScope, a)
  const pb = useFullPicture(ownerScope, b)
  const box = (item, pic, pill) => jsxs('figure', { className: 'fsp-m-cmp', children: [
    jsxs('div', { className: 'fsp-m-cbox', children: [
      pic.data ? jsx('img', { src: pic.data.src, alt: item.label, draggable: false }, 'i') : jsx('span', { className: 'fsp-thumb-empty', children: pic.isError ? 'Picture unavailable' : 'Loading…' }, 'e'),
      jsx('span', { className: 'fsp-m-badge is-pill', children: pill }, 'p'),
      item.kept ? jsx('span', { className: 'fsp-m-badge is-kept', role: 'img', 'aria-label': 'Kept', children: '★' }, 's') : null
    ] }, 'b'),
    jsx('figcaption', { className: 'fsp-m-ccap', title: item.prompt, children: `${pill} · ${item.label} · ${fimSpecLine(item.spec)}` }, 'c')
  ] }, item.id)
  return jsxs('div', { className: 'fsp-m-compare', 'data-testid': 'media-compare', children: [
    jsxs('div', { className: 'fsp-m-cbar', children: [
      jsx('span', { className: 'fsp-m-dlabel', children: 'Compare' }, 'l'),
      jsx('span', { className: 'fsp-m-hint', children: 'Same size, side by side.' }, 'n'),
      jsx('span', { className: 'fsp-spacer' }, 'g'),
      jsx('button', { type: 'button', className: 'fsp-m-btn fw-b', 'data-testid': 'media-compare-close', onClick: onClose, children: '✕ Close compare' }, 'x')
    ] }, 'bar'),
    jsxs('div', { className: 'fsp-m-cpair', children: [box(a, pa, 'A'), box(b, pb, 'B')] }, 'pair')
  ] })
}

function useMediaKeep(ownerScope) {
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const [justKept, setJustKept] = useState({})
  const keep = async list => {
    const todo = list.filter(item => item.kind === 'image' && !item.kept)
    if (!todo.length || busy) return
    setBusy(true)
    setIssue('')
    const done = {}
    try {
      for (const item of todo) {
        const name = item.keptName || fimAutoName(item.prompt)
        const payload = await rest('/projects/image-producer/keep', {
          method: 'POST',
          body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_keep', owner_scope: ownerScope, image_producer_job_id: item.id, name },
          timeoutMs: 30_000
        })
        if (!payload || payload.error) throw new Error((payload && payload.error && payload.error.message) || 'Could not keep this picture.')
        done[item.id] = payload.name || name
      }
    } catch (error) {
      setIssue(String((error && error.message) || error))
    } finally {
      if (Object.keys(done).length) {
        setJustKept(current => ({ ...current, ...done }))
        $imageContextsStale.set($imageContextsStale.get() + 1)
        $mediaFeedStale.set($mediaFeedStale.get() + 1)
      }
      setBusy(false)
    }
  }
  return { keep, busy, issue, justKept }
}

// Big view (step 4b-2 C): one overlay over the page for Media and the module
// takes. Images fit the screen (1:1 on request); clips use the SAME FshPlayer
// as Shoot. Focus is trapped while open and returned to the opener on close.
const MONITOR_KEYS = 'Space play · J K L shuttle · , . one frame · I O set IN / OUT · Alt+X clear · Enter add · ← → results · Esc close'
const LB_FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
function FilmSuiteLightbox({ ownerScope, feed, request, onClose, onUseSettings, onOpenShoot, openingFrame = null, onFile = null, cutPick = null }) {
  const takeLabels = useValue($shootTakeLabels)
  const itemMenu = useItemMenuHost(ownerScope)
  // Files of the artist's folders travel with the request (they are not in the feed).
  const fileList = Array.isArray(request.files) ? request.files : null
  const ids = fileList ? fileList.map(entry => entry.id) : request.ids && request.ids.length ? request.ids : feed.items.map(entry => entry.id)
  // Results beyond the shared first page come from the pages Media loaded.
  const list = fileList || ids.map(id => feed.items.find(entry => entry.id === id) || libraryItem(id)).filter(Boolean)
  const [id, setId] = useState(request.id)
  const at = list.findIndex(entry => entry.id === id)
  const raw = at >= 0 ? list[at] : null
  const keeper = useMediaKeep(ownerScope)
  const marks = useMediaMarks(ownerScope)
  const onMark = marks.state === 'ok' ? changes => void writeMediaMarks(ownerScope, changes) : null
  const keptNow = raw && !raw.kept && keeper.justKept[raw.id] ? { ...raw, kept: true, keptName: keeper.justKept[raw.id] } : raw
  const item = keptNow && keptNow.source !== 'file' ? withMarks(keptNow, marks) : keptNow
  const [actual, setActual] = useState(false)
  const [playFailed, setPlayFailed] = useState(false)
  const now = useNow(true, 30_000)
  const dialogRef = useRef(null)
  // The large view covers the page up to Hermes' self-drawn window buttons; its top bar makes room.
  useWindowControlsRoom(dialogRef, Boolean(item))
  const openerRef = useRef(request.returnTo || null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => { setActual(false); setPlayFailed(false) }, [id])
  useEffect(() => {
    const node = dialogRef.current
    if (node) node.focus()
    const guard = event => { if (node && !node.contains(event.target)) node.focus() }
    document.addEventListener('focusin', guard)
    return () => {
      document.removeEventListener('focusin', guard)
      const back = openerRef.current
      if (back && typeof back.focus === 'function' && document.contains(back)) back.focus()
    }
  }, [])
  useEffect(() => { if (!item) closeRef.current() }, [item ? item.id : ''])
  // Keys are read at the document, not on the dialog node: when the focused
  // control disappears (Keep turns into a label, a nav button becomes
  // disabled) focus drops to <body> and a node-level handler would go deaf.
  const keyRef = useRef(null)
  // Pick for the cut: a clip opens in the source monitor, whose keys (Space J K L , . I O Enter) win.
  const monitorKeyRef = useRef(null)
  useEffect(() => {
    const handler = event => { if (keyRef.current) keyRef.current(event) }
    // Capture: the clip player listens to the arrows itself; here they always
    // move between results, and , / . step frames (one meaning per key, R-04).
    const arrows = event => {
      if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.ctrlKey || event.metaKey || event.altKey) return
      const tag = event.target && event.target.tagName
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
      const node = dialogRef.current
      if (!node || !event.target || !event.target.closest || !event.target.closest('.fsh-player') || !node.contains(event.target)) return
      // Handled here, so the player never steps a frame on an arrow.
      event.stopPropagation()
      if (keyRef.current) keyRef.current(event)
    }
    document.addEventListener('keydown', arrows, true)
    document.addEventListener('keydown', handler)
    return () => { document.removeEventListener('keydown', arrows, true); document.removeEventListener('keydown', handler) }
  }, [])
  const isFile = Boolean(item && item.source === 'file')
  const picture = useFullPicture(ownerScope, item && item.kind === 'image' && !isFile ? item : null)
  const thumb = useQuery(item && !isFile ? mediaThumbQuery(ownerScope, item) : { queryKey: [ID, 'film-suite', 'lb-none'], queryFn: async () => null, enabled: false })
  const localPicture = useLocalPicture(isFile ? item : null)
  const probedFile = useProbedFile(isFile ? item : null)
  if (!item) return null
  const go = step => { const next = list[at + step]; if (next) setId(next.id) }
  const cutSource = cutPick ? (isFile ? fileCutSource(item) : cutSourceOf(item, shootTakeOf(takeLabels, item.id) || item.label)) : null
  const monitoring = Boolean(cutPick && item.kind === 'video' && cutSource)
  keyRef.current = event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return }
    if (event.key === 'Tab') {
      const node = dialogRef.current
      const stops = node ? [...node.querySelectorAll(LB_FOCUSABLE)].filter(el => el.getClientRects().length) : []
      if (!stops.length) { event.preventDefault(); return }
      const first = stops[0]
      const last = stops[stops.length - 1]
      const here = document.activeElement
      const inside = node && node.contains(here) && here !== node
      if (!inside) { event.preventDefault(); (event.shiftKey ? last : first).focus() }
      else if (event.shiftKey && here === first) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && here === last) { event.preventDefault(); first.focus() }
      return
    }
    const tag = event.target && event.target.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
    if (monitoring && monitorKeyRef.current && !event.repeat && !(tag === 'BUTTON' && (event.key === 'Enter' || event.key === ' ')) && monitorKeyRef.current(event)) { event.preventDefault(); return }
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault()
      go(event.key === 'ArrowLeft' ? -1 : 1)
      return
    }
    if ((event.key === ',' || event.key === '.') && !event.ctrlKey && !event.metaKey && !event.altKey && item.kind === 'video') {
      const video = dialogRef.current && dialogRef.current.querySelector('[data-testid="fsh-video"]')
      if (!video) return
      event.preventDefault()
      video.pause()
      const fps = Number(isFile ? item.fps : item.settings && item.settings.fps) > 0 ? Number(isFile ? item.fps : item.settings.fps) : 24
      const end = Number.isFinite(video.duration) ? video.duration : Infinity
      video.currentTime = Math.min(Math.max(0, video.currentTime + (event.key === ',' ? -1 : 1) / fps), end)
      return
    }
    if (event.key === ' ' && item.kind === 'video' && tag !== 'BUTTON' && !(event.target && event.target.closest && event.target.closest('.fsh-player'))) {
      const play = dialogRef.current && dialogRef.current.querySelector('[data-testid="fsh-play"]')
      if (play) { event.preventDefault(); play.click() }
      return
    }
    if (!isFile && !event.repeat) {
      const changes = markKeyChanges(event, [item])
      if (!changes) return
      event.preventDefault()
      if ((event.key === 'k' || event.key === 'K') && item.kind === 'image') { if (!item.kept) void keeper.keep([item]); return }
      if (onMark && changes.length) onMark(changes)
    }
  }
  // The player's step buttons name the frame keys of this view.
  useEffect(() => {
    const node = dialogRef.current
    if (!node) return
    const back = node.querySelector('[data-testid="fsh-step-back"]'), fwd = node.querySelector('[data-testid="fsh-step-fwd"]')
    for (const [button, text] of [[back, 'Back one frame (,)'], [fwd, 'Forward one frame (.)']]) if (button) { button.title = text; button.setAttribute('aria-label', text) }
  })
  const clip = item.kind === 'video' ? (isFile ? item.path : localClipPath(item)) : ''
  const ratio = item.width && item.height ? item.width / item.height : item.kind === 'video' ? 16 / 9 : 1
  const canUse = !isFile && item.kind === 'image' && Boolean(item.prompt.trim() || item.spec)
  const kept = item.kept && item.keptName
  let stage
  if (monitoring) {
    const fps = Number(isFile ? item.fps : item.settings && item.settings.fps) > 0 ? Number(isFile ? item.fps : item.settings.fps) : 24
    const known = Number(isFile ? item.frame_count : item.settings && item.settings.frame_count)
    stage = jsx(SourceMonitor, { key: item.id, source: cutSource, clip: playFailed ? '' : clip, fps, frames: Number.isInteger(known) && known > 0 ? known : 0, poster: thumb.data || undefined, place: cutPick.place, onAdd: cutPick.onAdd, keyRef: monitorKeyRef, onError: () => setPlayFailed(true) })
  } else if (isFile && item.kind === 'image') {
    stage = localPicture
      ? jsx('img', { key: item.id, className: cn('fsp-lb-img', actual ? 'is-actual' : 'is-fit'), 'data-testid': 'lb-image', 'data-mode': actual ? 'actual' : 'fit', src: localPicture, alt: item.label, draggable: false })
      : jsx('span', { className: 'fsp-thumb-empty', children: localPicture === '' ? 'Picture unavailable' : 'Loading…' })
  } else if (item.kind === 'image') {
    stage = picture.data || thumb.data
      ? jsx('img', { key: item.id, className: cn('fsp-lb-img', actual ? 'is-actual' : 'is-fit'), 'data-testid': 'lb-image', 'data-mode': actual ? 'actual' : 'fit', src: picture.data ? picture.data.src : thumb.data, alt: item.label, draggable: false })
      : jsx('span', { className: 'fsp-thumb-empty', children: picture.isError ? 'Picture unavailable' : 'Loading…' })
  } else if (clip && !playFailed) {
    stage = jsx('div', { key: item.id, className: 'fim fsh fsp-lb-play', style: { '--fsh-ar': String(ratio) }, children: jsx(FshPlayer, { src: mediaStreamUrl(clip), poster: thumb.data || undefined, label: item.label, fps: Number(isFile ? item.fps : item.settings.fps) > 0 ? Number(isFile ? item.fps : item.settings.fps) : undefined, onError: () => setPlayFailed(true) }) })
  } else {
    stage = jsxs('div', { className: 'fsp-m-poster', 'data-testid': 'lb-poster', children: [
      thumb.data ? jsx('img', { src: thumb.data, alt: item.label, draggable: false }, 'i') : jsx('span', { className: 'fsp-thumb-empty', children: 'No poster frame' }, 'e'),
      jsx('span', { className: 'fsp-m-poster-note', children: playFailed ? 'The clip file could not be played here.' : 'Poster frame · plays in Video' }, 'n')
    ] })
  }
  return jsxs('div', {
    ref: dialogRef, className: 'fsp-lb', 'data-hermes-context-menu-trigger': '', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Large view: ${item.label}`, 'data-testid': 'lightbox', 'data-kind': item.kind, tabIndex: -1,
    // Lane p13-med (P3 f6, Media decision 4): Continuo's item menu on the large picture, never Chromium's.
    onContextMenu: event => { if (event.target && /^(IMG|VIDEO|CANVAS)$/.test(event.target.tagName)) itemMenu.open(event, item); else if (!/^(INPUT|TEXTAREA)$/.test((event.target && event.target.tagName) || '')) event.preventDefault() },
    children: [
      jsx('style', { children: MEDIA_MARKS_CSS + LIGHTBOX_NAV_CSS + (cutPick ? ADD_CUT_CSS + SOURCE_MONITOR_CSS : '') }, 'css'),
      ...itemMenu.nodes,
      jsxs('div', { className: 'fsp-lb-top', children: [
        jsx('span', { className: 'fsp-lb-count', 'data-testid': 'lb-count', children: `${at + 1} / ${list.length}` }, 'c'),
        isFile
          ? jsx('span', { className: 'fsp-lb-title', 'data-testid': 'lb-file-title', title: item.path, children: item.label }, 't')
          : jsx('span', { className: 'fsp-lb-title', 'data-job-id': item.id, 'data-take': shootTakeOf(takeLabels, item.id) || undefined, 'data-surface': 'lightbox', title: kept ? item.keptName : item.label, children: kept ? item.keptName : shootTakeOf(takeLabels, item.id) || item.label }, 't'),
        // w15-shell MED-051 (Lightroom Loupe toolbar, the Image bar's ghost icons): icon buttons, tooltip = action + key.
        item.kind === 'image' ? mediaActionButton(true, { key: 'z', icon: actual ? 'fit' : 'zoom-in', 'data-testid': 'lb-zoom', 'aria-pressed': actual, 'aria-label': actual ? 'Fit' : '1:1', title: actual ? 'Fit to screen' : 'Show at 1:1', onClick: () => setActual(!actual), children: actual ? 'Fit' : '1:1' }) : null,
        mediaActionButton(true, { key: 'x', icon: 'x', 'data-testid': 'lb-close', 'aria-label': 'Close large view', title: 'Close (Esc)', onClick: onClose, children: 'Close' })
      ] }, 'top'),
      jsxs('div', { className: 'fsp-lb-body', children: [
        jsxs('div', { className: 'fsp-lb-stagewrap', children: [
          jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon fsp-lb-nav is-prev', 'data-testid': 'lb-prev', 'aria-label': 'Previous result', title: at <= 0 ? 'Previous (←) · This is the first result' : 'Previous (←)', 'aria-disabled': at <= 0 ? 'true' : undefined, onClick: () => { if (at > 0) go(-1) }, children: jsx(FwIcon, { name: 'chev-l' }) }, 'p'),
          jsx('div', { className: cn('fsp-lb-stage', actual && 'is-actual'), 'data-testid': 'lb-stage', children: stage }, 's'),
          jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon fsp-lb-nav is-next', 'data-testid': 'lb-next', 'aria-label': 'Next result', title: at >= list.length - 1 ? 'Next (→) · This is the last result' : 'Next (→)', 'aria-disabled': at >= list.length - 1 ? 'true' : undefined, onClick: () => { if (at < list.length - 1) go(1) }, children: jsx(FwIcon, { name: 'chev-r' }) }, 'n')
        ] }, 'sw'),
        jsxs('aside', { className: 'fsp-lb-info', 'aria-label': 'Details', 'data-testid': 'lb-info', children: isFile ? [
          jsx('span', { className: 'fsp-m-meta', 'data-testid': 'lb-file-meta', children: mediaFileLine(probedFile || item, now) }, 'h'),
          jsx('span', { className: 'fsp-m-meta', 'data-user-text': 'path', title: item.path, children: parentPath(item.path) }, 'f'),
          cutPick && !monitoring ? jsx(AddToCut, { source: cutSource, reason: 'Only videos and pictures go into the cut', title: cutPick.place.title, onAdd: cutPick.onAdd, testid: 'lb-add-cut', className: 'is-lb' }, 'cut') : null,
          // Pick for the cut: the cut action is the one primary here; Shoot's actions are in the plain large view.
          cutPick ? null : jsx(MediaFileActions, { file: probedFile || item, prefix: 'lb-file', icons: true, onAction: (action, file) => { if (action !== 'reveal') onClose(); if (onFile) onFile(action, file) } }, 'act'),
          // MED-051: no key legend; the keys are in the tooltips. The Cut source monitor keeps its legend (another surface).
          monitoring ? jsx('p', { className: 'fsp-m-hint', 'data-testid': 'lb-keys', children: MONITOR_KEYS }, 'hint') : null
        ] : [
          jsx('span', { className: 'fsp-m-meta', children: mediaHeading(item, now) }, 'h'),
          jsx('span', { className: 'fsp-m-dlabel', children: 'Prompt' }, 'pl'),
          jsx('p', { className: cn('fsp-m-prompt select-text', !item.prompt && 'is-missing'), 'data-testid': 'lb-prompt', children: item.prompt || 'Prompt not recorded.' }, 'p'),
          jsx('span', { className: 'fsp-m-dlabel', children: 'Settings' }, 'sl'),
          jsx('dl', { className: 'fsp-m-kv select-text', 'data-testid': 'lb-settings', children: mediaSettingRows(item).flatMap(([k, v]) => [jsx('dt', { children: k }, k + 't'), jsx('dd', { children: v }, k + 'd')]) }, 'kv'),
          cutPick && !monitoring ? jsx(AddToCut, { source: cutSource, reason: 'Not finished', title: cutPick.place.title, onAdd: cutPick.onAdd, testid: 'lb-add-cut', className: 'is-lb' }, 'cut') : null,
          jsxs('div', { className: 'fsp-m-actions', children: [
            canUse ? mediaActionButton(true, { key: 'u', icon: 'sliders', 'data-testid': 'lb-use-settings', title: 'Load prompt, seed, sampling and LoRAs into Image', onClick: () => { onClose(); onUseSettings(item) }, children: 'Use these settings' }) : null,
            jsx(MediaKeep, { item, busy: keeper.busy, onKeep: () => keeper.keep([item]), onClipKeep: (item.kind === 'video' || item.kind === 'audio') && onMark ? next => onMark([{ item_id: item.id, kept: next }]) : null, testid: 'lb-keep', icons: true }, 'k'),
            item.kind === 'video' ? mediaActionButton(true, { key: 'o', icon: 'video', 'data-testid': 'lb-open-shoot', title: 'Show this take in Video', onClick: () => { onClose(); onOpenShoot(item) }, children: 'Open in Video' }) : null,
            jsx(MediaOpeningFrame, { ownerScope, item, openingFrame, testid: 'lb-opening-frame', icons: true }, 'of')
          ] }, 'act'),
          openingFrame && openingFrame.issue && openingFrame.issue.jobId === item.id ? jsx('p', { className: 'fsp-m-hint is-error', role: 'alert', 'data-testid': 'lb-opening-frame-issue', children: openingFrame.issue.text }, 'ofi') : null,
          onMark ? jsx(MediaMarksBar, { item, onMark, testid: 'lb-marks' }, 'marks') : null,
          keeper.issue ? jsx('p', { className: 'fsp-m-hint is-error', role: 'alert', children: keeper.issue }, 'is') : null,
          marks.issue ? jsx('p', { className: 'fsp-m-hint is-error', role: 'alert', children: marks.issue }, 'mi') : null,
          monitoring ? jsx('p', { className: 'fsp-m-hint', 'data-testid': 'lb-keys', children: MONITOR_KEYS }, 'hint') : null
        ] }, 'info')
      ] }, 'body')
    ]
  })
}

// MED-055 (lane w16-ui): previous/next are ghost icon buttons over the full stage height (the grab area), a drawn
// chevron in the title colour (Lightroom Loupe / macOS Photos: large chevrons beside the picture; WCAG 2.2 SC 1.4.11
// >= 3:1 at rest); the action icon row starts on the meta line's left edge (its first glyph box, not its button frame).
const LIGHTBOX_NAV_CSS = `
.fsp-lb .fsp-lb-nav.fw-btn{flex:0 0 48px;width:48px;min-width:48px;height:auto;align-self:stretch;padding:0;border:1px solid transparent;border-radius:0;background:transparent;color:var(--ui-text-primary);font-size:var(--fw-fs-title,.875rem)}
.fsp-lb .fsp-lb-nav.fw-btn .fw-ic{width:2rem;height:2rem;flex:none;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.fsp-lb .fsp-lb-nav.fw-btn:hover:not(:disabled){background:var(--fw-hover);color:var(--ui-text-primary)}
.fsp-lb .fsp-lb-nav.fw-btn:disabled{opacity:.4}
.fsp-lb .fsp-lb-info .fsp-m-actions:has(> .fsp-lb-act:first-child){margin-left:calc((1rem - var(--fw-ctl-h)) / 2)}
`

export { FilmSuiteLightbox, LB_FOCUSABLE, MediaCompare, useMediaKeep };
