// The large view of one control layer over its source (lane fs-ctrl): Source · Layer · Overlay (the layer
// over the source with an opacity) · Side by side. Clips play and scrub in sync (the source is the clock,
// the layer follows it). The camera sentence shows as text with Copy and Use as camera.
import { cn } from "@hermes/plugin-sdk";
import { previewSrc, mediaStreamUrl } from "../../shared/ui/thumbnails/media-stream-url.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { useFullPicture, localClipPath } from "../feed/normalize-media-item.js";
import { ControlUse } from "./media-control.js";
import { useWindowControlsRoom } from "../../page/window-controls-room.js";

const VIEW_MODES = [
  { id: 'overlay', label: 'Overlay', key: 'O', title: 'The layer over the source (O)' },
  { id: 'side', label: 'Side by side', key: 'S', title: 'Source and layer next to each other (S)' },
  { id: 'source', label: 'Source', key: '1', title: 'Only the source (1)' },
  { id: 'layer', label: 'Layer', key: '2', title: 'Only the layer (2)' }
]
const VIEW_MODE_KEY = 'filmSuite.media.layerView'
const OPACITY_KEY = 'filmSuite.media.layerOpacity'
const readStored = (key, fallback, ok) => { try { const v = JSON.parse(window.localStorage.getItem(key) || 'null'); return ok(v) ? v : fallback } catch { return fallback } }
const store = (key, value) => { try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* fine */ } }

function useLocalSrc(path, kind) {
  const [src, setSrc] = useState(null)
  useEffect(() => {
    let live = true
    setSrc(null)
    if (!path) { setSrc(''); return undefined }
    if (kind === 'video') { setSrc(mediaStreamUrl(path)); return undefined }
    void previewSrc(path).then(url => { if (live) setSrc(url || '') })
    return () => { live = false }
  }, [path, kind])
  return src
}

// The source's own picture or clip: a file of the folders by its path, a take by its file, a picture by its job.
function useSourceSrc(ownerScope, source, layer) {
  const isFile = source && source.source === 'file'
  const kind = layer.sourceKind === 'video' ? 'video' : 'image'
  const filePath = isFile ? source.path : (layer.sourcePath || '')
  const takePath = !filePath && source && source.kind === 'video' ? localClipPath(source) : ''
  const local = useLocalSrc(filePath || takePath, kind)
  const picture = useFullPicture(ownerScope, !filePath && source && source.kind === 'image' ? source : null)
  if (filePath || takePath) return local
  if (source && source.kind === 'image') return picture.data ? picture.data.src : picture.isError ? '' : null
  return ''
}

function ControlViewer({ ownerScope, layer, source, onClose, marks = null, onMark = null }) {
  const [mode, setModeState] = useState(() => readStored(VIEW_MODE_KEY, 'overlay', v => VIEW_MODES.some(m => m.id === v)))
  const [opacity, setOpacityState] = useState(() => readStored(OPACITY_KEY, 0.6, v => typeof v === 'number' && v >= 0 && v <= 1))
  const setMode = next => { setModeState(next); store(VIEW_MODE_KEY, next) }
  const setOpacity = next => { const v = Math.max(0, Math.min(1, next)); setOpacityState(v); store(OPACITY_KEY, v) }
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(0)
  const [playing, setPlaying] = useState(false)
  const dialogRef = useRef(null)
  const srcVideo = useRef(null)
  const layVideo = useRef(null)
  const isText = layer.kind === 'text'
  const isClip = layer.kind === 'video'
  const sourceSrc = useSourceSrc(ownerScope, source, layer)
  const layerSrc = useLocalSrc(isText ? '' : layer.path, layer.kind)
  const back = useRef(typeof document !== 'undefined' ? document.activeElement : null)
  // The view covers the Film Suite page, never more (in Hermes' split pane it leaves the chat alone): it is
  // fixed to the page's own box, kept in step when the page resizes.
  const [frame, setFrame] = useState(null)
  useEffect(() => {
    const node = dialogRef.current
    const page = node && node.parentElement && node.parentElement.closest('.fsp')
    if (!page) return undefined
    const place = () => { const r = page.getBoundingClientRect(); setFrame({ left: r.left, top: r.top, width: r.width, height: r.height }) }
    place()
    const watch = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null
    if (watch) watch.observe(page)
    window.addEventListener('resize', place)
    return () => { if (watch) watch.disconnect(); window.removeEventListener('resize', place) }
  }, [])
  // Placed over the page, the view reaches up to Hermes' self-drawn window buttons; its bar makes room.
  useWindowControlsRoom(dialogRef, frame ? `${frame.left},${frame.top},${frame.width},${frame.height}` : 'none')
  useEffect(() => {
    const node = dialogRef.current
    if (node) node.focus()
    return () => { const el = back.current; if (el && typeof el.focus === 'function' && document.contains(el)) el.focus() }
  }, [])
  // The source is the clock; the layer follows (play, pause, seek) and is re-aligned when it drifts.
  const clock = () => srcVideo.current || layVideo.current
  const follower = () => (srcVideo.current ? layVideo.current : null)
  const seek = t => { for (const v of [srcVideo.current, layVideo.current]) if (v) v.currentTime = t; setTime(t) }
  const toggle = () => {
    const c = clock()
    if (!c) return
    if (c.paused) { void c.play(); const f = follower(); if (f) void f.play() } else { c.pause(); const f = follower(); if (f) f.pause() }
  }
  const step = dir => { const c = clock(); if (!c) return; c.pause(); const f = follower(); if (f) f.pause(); seek(Math.max(0, Math.min(length || Infinity, c.currentTime + dir / (layer.fps || 24)))) }
  const onTime = () => {
    const c = clock(), f = follower()
    if (!c) return
    setTime(c.currentTime)
    if (f && Math.abs(f.currentTime - c.currentTime) > 0.06) f.currentTime = c.currentTime
  }
  const onKey = event => {
    // The viewer owns its keys: none reaches Media's own keys (marks of the selected tile, arrows).
    event.stopPropagation()
    const tag = event.target && event.target.tagName
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return }
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    const hit = VIEW_MODES.find(m => m.key.toLowerCase() === event.key.toLowerCase())
    if (hit && !isText && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); setMode(hit.id); return }
    if (isClip && event.key === ' ' && tag !== 'BUTTON') { event.preventDefault(); toggle(); return }
    if (isClip && (event.key === ',' || event.key === '.')) { event.preventDefault(); step(event.key === ',' ? -1 : 1); return }
    // Marks as everywhere in Media: 1-5 rate (0 clears), X reject, K keep.
    if (onMark && !event.ctrlKey && !event.metaKey && !event.altKey && !event.repeat) {
      if (/^[0-5]$/.test(event.key) && isText) { event.preventDefault(); onMark([{ item_id: layer.id, rating: Number(event.key) }]); return }
      if (event.key === 'x' || event.key === 'X') { event.preventDefault(); onMark([{ item_id: layer.id, rejected: !layer.rejected }]); return }
      if (event.key === 'k' || event.key === 'K') { event.preventDefault(); onMark([{ item_id: layer.id, kept: !layer.kept }]) }
    }
  }
  const media = (which, src, ref, extra = {}) => {
    if (src === null) return jsx('span', { className: 'fsp-thumb-empty', children: 'Loading…' }, which)
    if (!src) return jsx('span', { className: 'fsp-thumb-empty', 'data-testid': `ctl-view-${which}-missing`, children: which === 'source' ? 'The source cannot be shown here.' : 'The layer file is missing.' }, which)
    const kind = which === 'source' ? (layer.sourceKind === 'video' ? 'video' : 'image') : layer.kind
    if (kind === 'video') {
      return jsx('video', { ref, key: which, className: 'fsp-ctl-media', 'data-testid': `ctl-view-${which}`, src, muted: true, playsInline: true, preload: 'auto', ...extra,
        onLoadedMetadata: event => { if (ref === srcVideo || !srcVideo.current) setLength(event.currentTarget.duration || 0) },
        onTimeUpdate: ref === srcVideo || !srcVideo.current ? onTime : undefined,
        onPlay: ref === srcVideo || !srcVideo.current ? () => setPlaying(true) : undefined,
        onPause: ref === srcVideo || !srcVideo.current ? () => setPlaying(false) : undefined })
    }
    return jsx('img', { key: which, className: 'fsp-ctl-media', 'data-testid': `ctl-view-${which}`, src, alt: which, draggable: false, ...extra })
  }
  let stage
  if (isText) {
    stage = jsxs('div', { className: 'fsp-ctl-text', 'data-testid': 'ctl-view-sentence', children: [
      jsx('p', { className: 'select-text', 'data-user-text': 'camera', children: layer.sentence || 'No camera move was found.' }, 's'),
      layer.camera ? jsx('p', { className: 'fsp-m-hint', 'data-testid': 'ctl-view-confidence', children: `${layer.camera.reliable ? 'Reliable' : 'Unsure'} · ${Math.round((layer.camera.confidence || 0) * 100)} % of the background agrees${layer.camera.subject_masked ? ' · subject left out' : ''}` }, 'c') : null
    ] })
  } else if (mode === 'side') {
    stage = jsxs('div', { className: 'fsp-ctl-side', 'data-testid': 'ctl-view-stage', 'data-mode': 'side', children: [
      jsx('figure', { children: media('source', sourceSrc, srcVideo) }, 'a'),
      jsx('figure', { children: media('layer', layerSrc, layVideo) }, 'b')
    ] })
  } else {
    const showSource = mode !== 'layer'
    const showLayer = mode !== 'source'
    stage = jsxs('div', { className: 'fsp-ctl-stack', 'data-testid': 'ctl-view-stage', 'data-mode': mode, children: [
      showSource ? media('source', sourceSrc, srcVideo) : null,
      showLayer ? media('layer', layerSrc, layVideo, { style: mode === 'overlay' && showSource ? { opacity, position: 'absolute', inset: 0 } : undefined }) : null
    ] })
  }
  const clock2 = t => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${String(Math.floor((t % 1) * 10))}`
  return jsxs('div', { className: 'fsp-ctl-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${layer.label} of ${layer.sourceLabel || 'the source'}`, tabIndex: -1, ref: dialogRef, style: frame ? { ...frame, right: 'auto', bottom: 'auto' } : undefined, 'data-testid': 'ctl-viewer', 'data-layer': layer.layer, onKeyDown: onKey, children: [
    jsx('style', { children: VIEWER_CSS }, 'css'),
    jsxs('div', { className: 'fsp-ctl-vbar', children: [
      jsx('b', { className: 'fsp-ctl-vtitle', title: layer.sourceLabel, children: `${layer.label} · ${layer.sourceLabel || 'source'}` }, 't'),
      isText ? null : jsx('div', { className: 'fsp-m-sort', role: 'group', 'aria-label': 'View', 'data-testid': 'ctl-view-modes', children: VIEW_MODES.map(m => jsx('button', { type: 'button', 'aria-pressed': mode === m.id, 'data-mode': m.id, title: m.title, onClick: () => setMode(m.id), children: m.label }, m.id)) }, 'm'),
      !isText && mode === 'overlay' ? jsxs('label', { className: 'fsp-ctl-op', 'data-testid': 'ctl-view-opacity', children: [
        jsx('span', { title: 'Double-click resets to 60 %', onDoubleClick: () => setOpacity(0.6), children: 'Opacity' }, 'l'),
        jsx('input', { type: 'range', min: 0, max: 100, step: 1, value: Math.round(opacity * 100), 'aria-label': 'Layer opacity', onChange: event => setOpacity(Number(event.target.value) / 100) }, 'r'),
        jsx('span', { className: 'fsp-ctl-opv', children: `${Math.round(opacity * 100)} %` }, 'v')
      ] }, 'o') : null,
      jsx('span', { className: 'fsp-spacer' }, 'g'),
      jsx(ControlUse, { ownerScope, layer, testid: 'ctl-view-use' }, 'u'),
      jsx('button', { type: 'button', className: 'fsp-m-btn is-ghost fw-b', 'data-testid': 'ctl-view-close', title: 'Close (Esc)', 'aria-label': 'Close', onClick: onClose, children: '✕' }, 'x')
    ] }, 'bar'),
    jsx('div', { className: cn('fsp-ctl-vbody', isText && 'is-text'), children: stage }, 'body'),
    marks,
    isClip ? jsxs('div', { className: 'fsp-ctl-transport', 'data-testid': 'ctl-view-transport', children: [
      jsx('button', { type: 'button', className: 'fsp-m-btn is-small fw-b', 'data-testid': 'ctl-view-back', title: 'Back one frame (,)', 'aria-label': 'Back one frame', onClick: () => step(-1), children: '‹' }, 'b'),
      jsx('button', { type: 'button', className: 'fsp-m-btn is-small fw-b', 'data-testid': 'ctl-view-play', title: playing ? 'Pause (Space)' : 'Play both in sync (Space)', 'aria-pressed': playing, onClick: toggle, children: playing ? 'Pause' : 'Play' }, 'p'),
      jsx('button', { type: 'button', className: 'fsp-m-btn is-small fw-b', 'data-testid': 'ctl-view-fwd', title: 'Forward one frame (.)', 'aria-label': 'Forward one frame', onClick: () => step(1), children: '›' }, 'f'),
      jsx('input', { type: 'range', className: 'fsp-ctl-scrub', 'data-testid': 'ctl-view-scrub', min: 0, max: Math.max(length, 0.01), step: 1 / (layer.fps || 24), value: Math.min(time, length || time), 'aria-label': 'Scrub source and layer', onChange: event => seek(Number(event.target.value)) }, 's'),
      jsx('span', { className: 'fsp-ctl-clock', 'data-testid': 'ctl-view-clock', children: `${clock2(time)} / ${clock2(length)}` }, 'c')
    ] }, 'tr') : null,
    jsx('p', { className: 'fsp-m-hint fsp-ctl-keys', 'data-testid': 'ctl-view-keys', children: isText ? '1–5 rate · X reject · K keep · Esc close' : isClip ? 'O overlay · S side by side · 1 source · 2 layer · Space play · , . one frame · X reject · K keep · Esc close' : 'O overlay · S side by side · 1 source · 2 layer · X reject · K keep · Esc close' }, 'k')
  ] })
}

const VIEWER_CSS = `
.fsp-ctl-viewer{--fsp-ctl-pad:12px;position:fixed;inset:0;z-index:60;display:flex;flex-direction:column;gap:8px;padding:var(--fsp-ctl-pad);background:var(--ui-bg-chrome,#15171a);color:var(--ui-text-primary);outline:none}
.fsp-ctl-vbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;min-height:var(--fw-ctl-h,1.5rem)}
.fsp-ctl-viewer[data-wc-room] .fsp-ctl-vbar{padding-right:max(0px,calc(var(--fsp-wc-right) - var(--fsp-ctl-pad)));min-height:max(var(--fw-ctl-h,1.5rem),calc(var(--fsp-wc-top) - var(--fsp-ctl-pad)))}
.fsp-ctl-vtitle{font-size:var(--fw-fs-title,.875rem);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:40ch}
.fsp-ctl-op{display:inline-flex;align-items:center;gap:6px;font-size:var(--fw-fs,.75rem);color:var(--ui-text-secondary)}
.fsp-ctl-op input{width:120px}
.fsp-ctl-opv{font-variant-numeric:tabular-nums;min-width:4ch}
.fsp-ctl-vbody{flex:1 1 auto;min-height:0;display:flex;align-items:center;justify-content:center}
.fsp-ctl-stack{position:relative;width:100%;height:100%;min-height:0;display:flex}
.fsp-ctl-stack .fsp-ctl-media{display:block;width:100%;height:100%;object-fit:contain}
.fsp-ctl-side{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:8px;width:100%;height:100%;min-height:0}
.fsp-ctl-side figure{margin:0;min-width:0;min-height:0;display:flex;align-items:center;justify-content:center}
.fsp-ctl-side .fsp-ctl-media{width:100%;height:100%;object-fit:contain}
.fsp-ctl-text{max-width:70ch;font-size:var(--fw-fs-title,.9375rem);line-height:1.5}
.fsp-ctl-transport{display:flex;align-items:center;gap:6px}
.fsp-ctl-scrub{flex:1 1 auto;min-width:80px}
.fsp-ctl-clock{font-variant-numeric:tabular-nums;font-size:var(--fw-fs,.75rem);color:var(--ui-text-secondary);white-space:nowrap}
.fsp-ctl-keys{margin:0}
.fsp-ctl-viewer .fsp-m-sort button{height:var(--fw-ctl-h,1.5rem)}
.fsp-ctl-viewer input[type=range]{height:var(--fw-ctl-h,1.5rem);margin:0}
.fsp-ctl-marks{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px}
`

export { ControlViewer, VIEW_MODES };
