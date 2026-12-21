// The Deliver page (boards E7-pro + E7-resolve; Ctrl+M or the bar's Deliver): Render settings left,
// the cut in the middle (cut selector, viewer, transport, render bar, every track with the range,
// outside dimmed, offline clips hatched red), the Render queue right. At <= 620 px one column
// (viewer, range, cut V1 + music, settings in one row, folder, button, queue one line per job).
// Every action is an agent tool: export / export_check / export_queue / export_cancel / export_reveal,
// Locate… = footage_add + timeline_apply swap_take; the request bodies are the agent's.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "../../shared/util/react.js";
import { rest } from "../../shared/api/runtime.js";
import { storageGet, storageSet } from "../../shared/api/storage.js";
import { pickPaths } from "../../shared/util/paths/is-url.js";
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { UNDO_REDO_CSS, UndoRedoPair } from "../../shared/ui/components/undo-redo.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { buildTimelineModel, durationText, formatTimecode } from "../view/timeline-model.js";
import { readMusicLane } from "../view/timeline-source.js";
import { lastFrameTc } from "../view/timeline-readouts.js";
import { useQuery } from "@hermes/plugin-sdk";
import { usePluginEvent } from "../../shared/api/plugin-events.js";
import { ID } from "../../shared/util/constants.js";
import { TimelineTracks } from "../view/timeline-tracks.js";
import { useTimelinePosters } from "../view/timeline-posters.js";
import { useSoundPeaks } from "../view/timeline-sound-ui.js";
import { addFootage } from "../view/timeline-source.js";
import { TimelineMonitor, useTimelineTransport } from "../preview/timeline-monitor.js";
import { TRANSPORT_CSS, TransportBar } from "../preview/timeline-transport-bar.js";
import { DEFAULTS, GroupSelect, RenderSettings } from "./deliver-settings.js";
import { useSubtitles } from "../subtitles/subtitles-source.js";
import { RenderQueue, useRenderQueue } from "./deliver-queue.js";
import { FORMAT, checkBody, deliverBody, marksRange, rangeText } from "./deliver-formats.js";
import { DELIVER_PAGE_CSS } from "./deliver-css.js";
import { PaneSplitters, usePaneWidths } from "../../shared/ui/components/panes.js";

const PREFS_KEY = 'filmSuite.deliver.settings'
// Draggable side panels (GEM-087, owner decision D-1 Tafel 3): the shared pane frame exactly as Image uses it
// (usePaneWidths + PaneSplitters, film-suite-image-module.js): Render settings = the left pane, Render queue = the right.
const PANE_KEYS = { insp: 'filmSuite.deliver.settingsWidth', dock: 'filmSuite.deliver.queueWidth' }
const PANE_DEFAULTS = () => ({ insp: 300, dock: 320 })
const CHECK_DEBOUNCE_MS = 250
const typing = t => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

/** Render settings kept per project (every one resettable). */
function useSettings(projectId) {
  const read = () => { const all = storageGet(PREFS_KEY, {}) || {}; return { ...DEFAULTS, ...(all[projectId] || {}) } }
  const [s, setS] = useState(read)
  useEffect(() => { setS(read()) }, [projectId])
  const save = next => { const all = storageGet(PREFS_KEY, {}) || {}; storageSet(PREFS_KEY, { ...all, [projectId]: next }); return next }
  return [s, patch => setS(p => save({ ...p, ...patch })), () => setS(save({ ...DEFAULTS, tab: s.tab }))]
}

/** Check before render for the cut and range: POST /projects/timeline/export/check (nothing renders). */
// Lane w25-cutfix (CUT-182): the check is the export check Hermes reads (continuo_timeline_export_check), read again
// whenever its sources may have moved without a new revision: the page shown again, media.changed, and a change of
// the cut's offline clips (a renamed file the timeline read reports); never a stale "All sources online".
function useCheck(project, doc, timelineId, range, sources, exported = 0, offlineKey = '', visible = true) {
  const [check, setCheck] = useState(null)
  const [tick, setTick] = useState(0)
  usePluginEvent('media.changed', () => setTick(n => n + 1))
  const shown = useRef(visible)
  useEffect(() => { if (visible && !shown.current) setTick(n => n + 1); shown.current = visible }, [visible])
  const key = JSON.stringify([doc && doc.revision, timelineId, range, exported, offlineKey, tick]) // a finished export moves the rule's counter
  useEffect(() => {
    if (!project || !doc || !doc.state) return undefined
    let live = true
    setCheck(c => (c ? { ...c, state: 'running' } : { state: 'running' }))
    const t = setTimeout(async () => {
      const body = { ...checkBody({ project, doc, range }), ...(timelineId ? { timeline_id: timelineId } : {}) }
      const out = await rest('/projects/timeline/export/check', { method: 'POST', body, timeoutMs: 60_000 }).catch(e => ({ error: { message: String((e && e.message) || e) } }))
      if (!live) return
      if (!out || out.error || !Array.isArray(out.items)) setCheck({ state: 'error', message: (out && out.error && out.error.message) || 'the check did not answer' })
      else setCheck({ state: 'done', ok: out.ok === true, items: out.items, sources, packageName: typeof out.package_name === 'string' ? out.package_name : '', packageStamp: typeof out.package_stamp === 'string' ? out.package_stamp : '' })
    }, CHECK_DEBOUNCE_MS)
    return () => { live = false; clearTimeout(t) }
  }, [key])
  return check
}

/** Dimmed outside IN–OUT and the IN / OUT lines over the lanes (DOM, measured by the checks). */
function RangeShade({ viewRef, range, model, version }) {
  const v = viewRef.current
  if (!v || !v.view || !v.width) return null
  const x = f => (f - v.view.start) * v.view.ppf
  const a = range ? range.in : 0, b = range ? range.out : model.length
  const left = Math.max(0, Math.min(v.width, x(a))), right = Math.max(0, Math.min(v.width, x(b)))
  return jsxs('div', { className: 'tldp-shade', 'aria-hidden': 'true', 'data-version': String(version), children: [
    jsx('div', { className: 'tldp-dim', 'data-testid': 'tl-deliver-dim-l', style: { left: 0, width: left + 'px' } }, 'l'),
    jsx('div', { className: 'tldp-dim', 'data-testid': 'tl-deliver-dim-r', style: { left: right + 'px', right: 0 } }, 'r'),
    range ? jsx('div', { className: 'tldp-edge is-in', 'data-testid': 'tl-deliver-in-line', style: { left: Math.round(left) + 'px' } }, 'i') : null,
    range ? jsx('div', { className: 'tldp-edge is-out', 'data-testid': 'tl-deliver-out-line', style: { left: Math.round(right) - 2 + 'px' } }, 'o') : null
  ] })
}


function DeliverPage({ project, doc, model: activeModel, notices = [], marks, edit = null, ownerScope = '', visible = true, onClose }) {
  const projectId = project ? project.project_id : ''
  const timelines = doc && doc.state && Array.isArray(doc.state.timelines) ? doc.state.timelines.filter(t => t && t.id) : []
  const [cutId, setCutId] = useState(() => (doc && doc.state && doc.state.active) || (timelines[0] && timelines[0].id) || '')
  const model = useMemo(() => {
    if (!doc || !doc.state || !cutId || cutId === doc.state.active) return activeModel
    return buildTimelineModel({ ...doc.state, active: cutId }, doc.sources) || activeModel
  }, [doc, cutId, activeModel])
  const rootRef = useRef(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const n = rootRef.current
    if (!n || typeof ResizeObserver === 'undefined') return undefined
    const o = new ResizeObserver(() => setWidth(Math.round(n.clientWidth))); o.observe(n); setWidth(Math.round(n.clientWidth))
    return () => o.disconnect()
  }, [])
  // Lane p5e-cut (width sweep 496..1920): three columns need the cut's transport and render bar whole in the middle
  // (measured: they overflow up to 840 px); below 880 px Deliver is one column, like the split tile.
  const compact = width > 0 && width < 880
  const panes = usePaneWidths({ fwW: width, keys: PANE_KEYS, defaults: PANE_DEFAULTS })
  const sized = !compact && !panes.narrow && Boolean(panes.style)
  const transport = useTimelineTransport(model, { visible, markKey: projectId && model && model.id ? `${projectId}/${model.id}` : '' })
  useEffect(() => { if (marks && (marks.in !== null || marks.out !== null)) transport.setMarks({ ...marks }) }, [])
  const range0 = marksRange(transport.marks, model)
  const [scope, setScope] = useState(range0 ? 'marks' : 'all')
  useEffect(() => { if (!range0 && scope === 'marks') setScope('all') }, [Boolean(range0)])
  const range = scope === 'marks' ? range0 : null
  const [settings, set, reset] = useSettings(projectId)
  const queue = useRenderQueue(project, visible)
  const [note, setNote] = useState(null)
  const [mark, setMark] = useState('')
  const clips = useMemo(() => model.tracks.filter(t => t.role !== 'sound').flatMap(t => t.items.filter(i => i.type === 'clip')), [model])
  const posters = useTimelinePosters(ownerScope, clips)
  // The sound clips' waveforms (the song on its music track included), the same peaks the Cut page reads (shared cache).
  const soundPeaks = useSoundPeaks(project, model)
  const sources = new Set(model.tracks.flatMap(t => t.items.filter(i => i.type === 'clip').map(i => i.ref))).size + (model.music && !model.music.empty ? 1 : 0)
  const timelineId = cutId && doc && doc.state && cutId !== doc.state.active ? cutId : null
  const offlineKey = model.tracks.flatMap(t => t.items.filter(i => i.type === 'clip' && i.offline).map(i => i.id)).join()
  const check = useCheck(project, doc, timelineId, range, sources, queue.rows.filter(r => r.state === 'done').length, offlineKey, visible)
  const viewRef = useRef(null)
  const [viewVersion, setViewVersion] = useState(0)
  useEffect(() => { const t = setInterval(() => setViewVersion(v => v + 1), 250); return () => clearInterval(t) }, [])
  const name = settings.name.trim()
  // Lane w23-subs: the cut's subtitle count (Deliver's Subtitles row and Writes).
  const subs = useSubtitles(project, timelineId, visible)
  const subtitleCount = subs.data ? subs.data.cues.length : 0
  // The song lane with its waveform, read like the Cut page reads it (same query key: shared cache).
  const musicQuery = useQuery({
    queryKey: [ID, 'film-suite', 'timeline-music', model.music ? model.music.trackSha256 : '', model.music ? model.music.mapId : ''],
    queryFn: () => readMusicLane(project, model.music), enabled: Boolean(rest && model.music && !model.music.empty), staleTime: 60_000, retry: false
  })
  // The current settings already render (same body as a waiting or running job): the button shows that job.
  const bodyNow = project && doc ? JSON.stringify({ ...deliverBody({ project, doc, settings, range, name }), ...(timelineId ? { timeline_id: timelineId } : {}) }) : ''
  const running = queue.rows.find(r => (r.state === 'waiting' || r.state === 'running') && queue.bodyOf(r.job_id) && JSON.stringify(queue.bodyOf(r.job_id)) === bodyNow) || null
  useEffect(() => { if (note && !note.error && !queue.rows.length) setNote(null) }, [queue.rows.length])

  const add = async () => {
    if (check && check.state === 'done' && !check.ok) return
    if (!check || check.state === 'running') return // w35-ui item 12: no job before the check has answered
    if (!model.clipCount && !(model.music && !model.music.empty)) return
    // The same settings + range already wait or render (GEM-066, Resolve keeps one job): show that job, add none.
    if (running) { setMark(running.job_id); setNote({ text: `These settings already render as Job ${running.number}` }); return }
    const body = { ...deliverBody({ project, doc, settings, range, name }), ...(timelineId ? { timeline_id: timelineId } : {}) }
    setNote(null)
    const out = await queue.add(body, rangeText(model, range))
    if (out.ignored) return
    if (out.error) { setNote({ error: true, text: out.error.message || 'The job was not added.' }); return }
    const n = out.number ? `Job ${out.number}` : 'a job'
    setMark(out.job_id)
    setNote({ text: out.already ? `These settings already render as ${n}` : `Added as ${n}` })
  }
  const browse = async () => { const picked = await pickPaths({ directories: true, title: 'Location' }); if (picked && picked[0]) set({ folder: picked[0] }) }
  // Locate…: the moved file again (picked in the artist's folders) replaces the offline picture clips' source.
  const locate = async item => {
    const ids = item && Array.isArray(item.clips) ? item.clips : []
    const picture = ids.map(id => clips.find(c => c.id === id)).filter(Boolean)
    if (!picture.length || !edit) { setNote({ error: true, text: 'Sound files and the song cannot be located here.' }); return }
    const picked = await pickPaths({ title: `Locate ${picture[0].label}` })
    if (!picked || !picked[0]) return
    const got = await addFootage(project, [picked[0]]).catch(e => ({ footage: [], errors: [{ message: String((e && e.message) || e) }] }))
    const f = got.footage[0]
    if (!f) { setNote({ error: true, text: (got.errors[0] && got.errors[0].message) || 'The file could not be added.' }); return }
    const ops = picture.map(c => ({ op: 'swap_take', clip: c.id, ref: f.ref, kind: 'media', media_info: { frames: f.frames === undefined ? null : f.frames, width: f.width, height: f.height, has_audio: Boolean(f.has_audio) }, ...(f.rate ? { source_rate: f.rate } : {}) }))
    await edit.commit(ops, `Locate ${picture.length === 1 ? picture[0].label : picture.length + ' clips'}`, { remote: true })
  }

  useEffect(() => {
    if (!visible) return undefined
    const onKey = event => {
      if (event.key === 'Escape' && !typing(event.target)) { event.preventDefault(); event.stopPropagation(); onClose(); return }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void add(); return }
      if (typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target && event.target.getAttribute && event.target.getAttribute('role') === 'separator') return // a focused panel edge sizes with its arrows
      if (event.key === ' ' && event.target?.closest?.('.tlv-hermes button')) return
      if (transport.key(event)) { event.preventDefault(); event.stopPropagation() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  })

  const playing = Boolean(transport.speed)
  const engine = () => transport.engineRef.current
  const frames = range ? range.out - range.in : model.length
  // At 496 the mini cut is V1 + the music lane (lane p6-cut, CUT-097): the song's own sound track stays when it holds the song.
  const shownModel = compact ? { ...model, tracks: model.tracks.filter(t => t.role === 'storyline' || (model.music && model.music.onTrack && t.id === model.music.id)) } : model
  const cuthead = jsxs('div', { className: 'tldp-cuthead', children: [
      jsx('select', { className: 'fw-select tldp-cutsel', 'data-testid': 'tl-deliver-cut', 'data-doc-title': '', 'aria-label': 'Cut', value: cutId, title: 'The cut to render', onChange: e => setCutId(e.target.value),
        children: timelines.map(t => jsx('option', { value: t.id, children: t.name || t.id }, t.id)) }, 's'),
      // w33-design GEM-201 point 2: Undo / Redo on Deliver too (the cut's edit history), directly after the cut's name.
      jsx(UndoRedoPair, { undo: { can: Boolean(edit && edit.canUndo), run: () => void edit.undo(), testid: 'tl-deliver-undo' }, redo: { can: Boolean(edit && edit.canRedo), run: () => void edit.redo(), testid: 'tl-deliver-redo' } }, 'u'),
      // w35-ui GEM-225 (maintainer review): no "24 fps · 1280 × 720 · 7 clips + song" here; Render settings name the size and
      // rate (Resolution / Frame rate rows), the Cut inspector the counts.
    ] }, 'head')
  const viewer = jsx('div', { className: 'tldp-viewer', children: jsx(TimelineMonitor, { model, transport, posters, project, musicUrl: model.music && model.music.streamUrl && model.music.enabled !== false ? model.music.streamUrl : '', label: '', nothing: false }) }, 'viewer')
  // The same transport as the Cut page (lane w10-cut item 1); Go to start / end land on the render range.
  const transportRow = jsx(TransportBar, { transport, model, from: range ? range.in : 0, to: range ? range.out - 1 : model.length - 1, testid: 'tl-deliver-transport', tcTestid: 'tl-deliver-tc', playTestid: 'tl-deliver-play', end: jsx('span', { className: 'tldp-len', title: 'Last frame of the timeline', children: lastFrameTc(model, model.length) }) }, 'tr')
  // w35-ui item D (GEM-229, artist; Resolve's Render \"Entire Timeline | In/Out Range\", Premiere's Range select): ONE
  // labelled select; In · Out · Duration as one quiet read-only line only for In–Out (marks are set in the Cut / with
  // I and O). The range sent to the check and the export is the same as before (marksRange).
  const tc = f => formatTimecode(model.startTc + f, model.rate)
  const renderbar = jsxs('div', { className: 'tldp-renderbar', 'data-testid': 'tl-deliver-renderbar', children: [
      jsxs('div', { className: 'tldp-rangerow', children: [
        jsx('label', { className: 'tld-lbl', htmlFor: 'tl-deliver-range-sel', children: 'Render' }, 'l'),
        jsx(GroupSelect, { id: 'tl-deliver-range-sel', label: 'Render', testid: 'tl-deliver-range', value: scope, onChange: setScope, title: range0 ? undefined : 'In–Out range · Set In and Out in the Cut' /* w36-disabled GEM-204: "<Action> · <reason>" */,
          options: [{ id: 'all', label: 'Entire timeline', title: 'The whole cut' }, { id: 'marks', label: 'In–Out range', disabled: !range0, title: range0 ? 'The marked range (I / O)' : 'Set In and Out in the Cut' }] }, 's')
      ] }, 'row'),
      range ? jsxs('p', { className: 'tldp-rangeline', 'data-testid': 'tl-deliver-range-line', title: `Length of the render range · ${frames} frames`, children: [
        jsx('span', { children: `In ${tc(range.in)}` }, 'i'), ' · ', jsx('span', { children: `Out ${tc(range.out - 1)}` }, 'o'), ' · ', jsx('span', { 'data-testid': 'tl-deliver-dur', children: `Duration ${formatTimecode(frames, model.rate)}` }, 'd')] }, 'line') : null
    ] }, 'rb')
  // Lane p12-cut (CUT-043, charter cut decision 1, board E7-resolve): the cut once more, read-only: one strip with the
  // render range (no track heads, no mute, no edit); a press only moves the playhead. Cut stays the only multitrack.
  // Lane p12-cutb (owner answers 2, 3; Resolve Deliver timeline): a plain name column, no Markers row without markers,
  // the view fitted to the render range.
  const tracks = jsx('div', { className: 'tldp-tracks', 'data-testid': 'tl-deliver-tracks', children:
      jsx('div', { className: 'tldp-strip', 'data-testid': 'tl-deliver-strip', 'aria-label': 'Cut, read-only', role: 'group', children:
        jsx(TimelineTracks, { model: shownModel, music: musicQuery.data || null, posters, playhead: transport.frame, onSeek: transport.seek, selection: null, onSelect: () => {}, hermesIds: null, marks: { in: null, out: null }, viewRef, extra: 0, edit: null, project, clipSound: false, soundPeaks: soundPeaks.map, readOnly: true,
          // Lane w24-rest (maintainer review, replaces p12-cutb answer 3): the strip keeps the WHOLE cut in view for either render
          // range, so the dimmed outside of IN–OUT reads (Resolve's Deliver timeline greys the rest, it never zooms).
          fitRange: [0, Math.max(1, model.length)],
          children: jsx('div', { className: 'tldp-shadebox', children: jsx(RangeShade, { viewRef, range, model, version: viewVersion }) }, 'sh') }, 't') }, 'strip') }, 'tracks')
  // At 496 (lane w4-cutdel item 4) the viewer, its transport and the render range stay in view (sticky at the
  // top of the scrolling column) while the cut, the settings and the queue scroll under them.
  const middle = compact
    ? jsxs('section', { className: 'tldp-mid', 'data-testid': 'tl-deliver-mid', 'aria-label': 'Cut', children: [
        cuthead, ...notices,
        jsxs('div', { className: 'tldp-stick', 'data-testid': 'tl-deliver-stick', children: [viewer, transportRow, renderbar] }, 'stick'),
        tracks
      ] })
    : jsxs('section', { className: 'tldp-mid', 'data-testid': 'tl-deliver-mid', 'aria-label': 'Cut', children: [cuthead, ...notices, viewer, transportRow, renderbar, tracks] })
  // Range: picture (cut decision 13): IN at the first frame, OUT on the last picture frame; the range becomes IN – OUT.
  const pictureRange = pic => { transport.setMarks({ in: 0, out: Math.max(0, pic - 1) }); setScope('marks') }
  const settingsCol = jsx(RenderSettings, { model, settings, set, reset, name, check, range, onPictureRange: pictureRange, onBrowse: () => void browse(), onAdd: () => void add(), adding: queue.busy, addNote: note, compact, onLocate: it => void locate(it), running, subtitles: subtitleCount, onShow: () => { setMark(running.job_id); setNote({ text: `These settings already render as Job ${running.number}` }) } })
  const queueCol = jsx(RenderQueue, { queue, compact, mark, onRender: () => void add(), tcOf: f => formatTimecode(model.startTc + f, model.rate), onLocate: () => { const it = check && check.items && check.items.find(i => i.code === 'offline'); if (it) void locate(it) } })
  return jsxs('div', { ref: rootRef, className: compact ? 'tldp is-compact' : 'tldp', role: 'region', 'aria-label': 'Deliver', 'data-testid': 'tl-deliver', 'data-layout': compact ? 'compact' : 'wide', 'data-panes': sized ? 'sized' : undefined, style: sized ? panes.style : undefined, 'data-format': FORMAT[settings.format] ? FORMAT[settings.format].kind : '', children: [
    jsx('style', { children: DELIVER_PAGE_CSS + TRANSPORT_CSS + UNDO_REDO_CSS }, 'css'),
    compact ? [middle, settingsCol, queueCol] : [settingsCol, middle, queueCol],
    ...(sized ? PaneSplitters({ panes, fwW: width, inspLabel: 'Render settings width', dockLabel: 'Render queue width', testids: ['tl-deliver-split-set', 'tl-deliver-split-queue'] }) : [])
  ] })
}

export { DeliverPage }
