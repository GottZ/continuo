// Film Suite Timeline module: program monitor on top, a splitter, the readout bar,
// the track area below (ruler with SMPTE timecode, markers, V2, V1 storyline, music lane).
// Reads the project's studio.timeline/1 document through timeline-source.js; hand edits
// (trim / roll / slip by drag and keys, markers, undo/redo) go through the edit session,
// which previews with the bundled ops twin and writes through /projects/timeline/apply.
// T2c: razor (Ctrl+Shift+K), lift / ripple delete, move, multi-select, the clip menu (swap take,
// fit to beats), track lock / hide, and a take dropped from Media.
import { usePluginEvent, usePollInterval } from "../../shared/api/plugin-events.js";
import { rest } from "../../shared/api/runtime.js";
import { storageGet, storageSet } from "../../shared/api/storage.js";
import { ID, modChord } from "../../shared/util/constants.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "../../shared/util/react.js";
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { PaneSplitters } from "../../shared/ui/components/panes.js";
import { $cutColumn, $cutColumnRequest, $cutPanes, publishCutPanes, useCutInspectorPane } from "./timeline-panes.js";
import { openDirectory, refuseWhileBusy } from "../../project/session/project-session.js";
import { FwIcon } from "../../shared/ui/icons.js";
import { useQuery, useValue } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { TIMELINE_CSS } from "./timeline-css.js";
import { UNDO_REDO_CSS } from "../../shared/ui/components/undo-redo.js";
import { FW_CSS } from "../../shared/ui/theme.js";
import { buildTimelineModel, formatTimecode, storylineCuts } from "./timeline-model.js";
import { trackRows } from "./timeline-draw.js";
import { useTimelinePosters } from "./timeline-posters.js";
import { readMusicLane, readTimeline } from "./timeline-source.js";
import { useSongBeats } from "./timeline-song-beats.js";
import { TimelineTracks } from "./timeline-tracks.js";
import { TimelineMonitor, useTimelineTransport } from "../preview/timeline-monitor.js";
import { playState } from "../preview/timeline-nest-flat.js";
import { TRANSPORT_CSS, TransportBar } from "../preview/timeline-transport-bar.js";
import { $cutInspector, $cutInspectorRequest, EditNote, TimelineReadouts, clipUnderPlayhead, useHermesDid, HermesDidLine } from "./timeline-readouts.js";
import { useTimelineEditSession } from "./timeline-edit-session.js";
import { RAZOR_KEY, editIntent, intentOps, selectedIds, selectionTarget } from "./timeline-keys.js";
import { ClipMenu, dropOps, fitOps, trackToggled } from "./timeline-menu.js";
import { useMediaFeed } from "../../media/feed/normalize-media-item.js";
import { DELIVER_CSS, DeliverSheet } from "./timeline-deliver.js";
import { useDeliverPage } from "../../page/frame/frame-pages.js";
import { defaultState } from "../ops/timeline-ops.js";
import { $timelineCutRequest, addOps, createdIds, cutPlace, registerFootage } from "./timeline-add.js";
import { addFootage } from "./timeline-source.js";
import { $timelineSongRequest, songOps } from "./timeline-song.js";
import { $timelineContinueRequest, continueNote, continueOps } from "./timeline-continue.js";
import { SOUND_CSS, addSoundFiles, pickReplacementSound, useSoundPeaks } from "./timeline-sound-ui.js";
import { DUCK_CSS } from "./timeline-duck-ui.js";
import { linkOps, linkedSound, placeOps, unlinkOps } from "./timeline-sound.js";
import { CutSheet, PRO_CSS, proMenuItems } from "./timeline-pro-ui.js";
import { TOOLROW_CSS, ToolRow } from "./timeline-toolrow.js";
import { clipboardCount, copyClips, markRange, matchFrame, pasteOps, rangeOps } from "./timeline-cut-edit.js";
import { SOURCE_MONITOR_CSS, SourceMonitor } from "./timeline-source-monitor.js";
import { rateText, sameRate } from "./timeline-rate.js";
import { ClipStrip, CutInspector, INSPECTOR_CSS } from "./timeline-inspector.js";
import { SPEED_CSS } from "./timeline-speed-lane.js";
import { $cutSourceRequest, sourceKindOf } from "./timeline-source-request.js";
import { localClipPath } from "../../media/feed/normalize-media-item.js";
import { mediaStreamUrl } from "../../shared/ui/thumbnails/media-stream-url.js";
// Lane w23-subs (CUT-173 / CUT-011): the subtitle track ST1, its inspector and the viewer overlay.
import { useSubtitles } from "../subtitles/subtitles-source.js";
import { $subEdit, SUBS_CSS, SubtitleOverlay, subKeyPlan, subsRow } from "../subtitles/subtitles-track.js";
import { SUBS_INSP_CSS, SubtitleInspector } from "../subtitles/subtitles-inspector.js";
import { useRemovedTakes } from "../../shoot/takes/take-delete.js";

const TL_POLL_MS = 4_000
const TL_SAFETY_MS = 30_000
const VIEW_KEY = 'filmSuite.timeline.view'
// w17-pcut (CUT-121): the docked inspector shown or hidden, one value for every project (as Image's controls).
const INSP_SHOWN_KEY = 'filmSuite.cut.inspectorShown'
const SCROLL_H = 14
const MONITOR_MIN = 120
// The tool row (36 px) and the viewer's Timeline | Source head (32 px) sit above the tracks (board E5-A).
const TOOLROW_H = 36
const VIEWER_HEAD_H = 32
// The transport under the viewer (board E5-A, lane w10-cut item 1).
const TRANSPORT_H = 36
// The inspector (Clip · Audio · History) docks on the right from this pane width; narrower, a clip strip
// under the tracks keeps the essentials and Details opens the inspector over the tracks.
const INSPECTOR_MIN_W = 900
const COMPACT_MAX_W = 620
const typing = t => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)

function useTimelineDocument(project, visible) {
  const every = usePollInterval(TL_POLL_MS, TL_SAFETY_MS, { visible })
  const projectId = project && project.project_id ? project.project_id : ''
  const query = useQuery({
    queryKey: [ID, 'film-suite', 'timeline', projectId],
    queryFn: () => readTimeline(project),
    enabled: Boolean(rest && projectId),
    refetchInterval: visible && every != null ? every : false
  })
  usePluginEvent('timeline.changed', payload => { if (!payload || !payload.project_id || payload.project_id === projectId) void query.refetch() })
  // Lane w14-cut item 3 (CUT-023): the page read again when it is shown (Audio's "Use in Cut" writes through its own
  // route and then shows Cut; the head must show that write, not the document read before it).
  const shown = useRef(visible)
  useEffect(() => { if (visible && !shown.current && projectId) void query.refetch(); shown.current = visible }, [visible, projectId])
  return query
}

/** Per-project view settings (splitter, snapping), kept like the other page preferences. */
function useViewPrefs(projectId) {
  const read = () => { const all = storageGet(VIEW_KEY, {}); return all && typeof all === 'object' && all[projectId] && typeof all[projectId] === 'object' ? all[projectId] : {} }
  const [prefs, setPrefs] = useState(read)
  useEffect(() => { setPrefs(read()) }, [projectId])
  const update = patch => setPrefs(p => {
    const next = { ...p, ...patch }
    const all = storageGet(VIEW_KEY, {}) || {}
    storageSet(VIEW_KEY, { ...all, [projectId]: next })
    return next
  })
  return [prefs, update]
}

function FilmSuiteTimelineModule({ visible = true, project = null, ownerScope = '', onOpenMedia = null, onOpenProject = null }) {
  const query = useTimelineDocument(project, visible)
  const doc = query.data || null
  const refetch = () => void query.refetch()
  const edit = useTimelineEditSession(project, doc, refetch)
  // No document yet: the empty sequence the first edit creates (V1, V2, M1), shown as the editor.
  const docModel = useMemo(() => (doc && doc.state ? buildTimelineModel(doc.state, doc.sources) : doc && !doc.exists ? buildTimelineModel(defaultState(), []) : null), [doc])
  // What the view shows: the document, or the local preview of the edit being dragged.
  const model = useMemo(() => (edit.state && doc ? (edit.state === doc.state ? docModel : buildTimelineModel(edit.state, doc.sources)) : docModel), [edit.state, docModel])
  const musicQuery = useQuery({
    queryKey: [ID, 'film-suite', 'timeline-music', model && model.music ? model.music.trackSha256 : '', model && model.music ? model.music.mapId : ''],
    queryFn: () => readMusicLane(project, model.music),
    enabled: Boolean(rest && model && model.music && !model.music.empty),
    staleTime: 60_000, retry: false
  })
  // Lane w36-audio item 1: an unanalysed song on the lane is analysed in the background (once per file); Fit to beats
  // reads "Reading the song's beats…" while it runs and turns on when its beats are read.
  const songBeats = useSongBeats(project, model && model.music, musicQuery)
  const musicLane = { loading: musicQuery.isLoading || musicQuery.isFetching || songBeats.analysing, error: musicQuery.error ? String(musicQuery.error.message || musicQuery.error) : '' }
  // Lane w23-bins (CUT-180): the monitor plays the cut with its nested cuts replaced by what they show (as Deliver
  // renders it); the tracks keep drawing one clip per nest. Same frames, same length, so the playhead is shared.
  const playModel = useMemo(() => { const s = edit.state && doc ? edit.state : doc && doc.state; const flat = s ? playState(s) : null; return flat && flat !== s ? buildTimelineModel(flat, doc ? doc.sources : []) : model }, [model])
  const clips = useMemo(() => (playModel ? playModel.tracks.filter(t => t.role !== 'sound').flatMap(t => t.items.filter(i => i.type === 'clip' && i.kind !== 'cut')) : []), [playModel])
  const posters = useTimelinePosters(ownerScope, clips)
  const removedTakes = useRemovedTakes(ownerScope) // a deleted take stays listed at its place, no longer selectable
  const soundPeaks = useSoundPeaks(project, docModel)
  const [selection, setSelection] = useState(null)
  const transport = useTimelineTransport(model, { visible, markKey: project && project.project_id && model && model.id ? `${project.project_id}/${model.id}` : '' })
  const hermes = useHermesDid(project, doc, docModel, edit)
  // Lane w24-rest (CUT-181): ST1 reads the SHOWN cut's subtitles (its id keys the query), so a cut switch shows that
  // cut's cues at once; Resolve keeps subtitle tracks per timeline.
  const subs = useSubtitles(project, model && model.id ? model.id : null, visible && Boolean(project))
  const viewRef = useRef(null)
  const rootRef = useRef(null)
  const projectId = project && project.project_id ? project.project_id : ''
  const [prefs, setPrefs] = useViewPrefs(projectId)
  const snapOn = prefs.snap !== false
  // The tool row (lane w3-cut): the tool and the Linked / Beats toggles are view preferences per project.
  const tool = ['select', 'blade', 'trim', 'slip', 'slide'].includes(prefs.tool) ? prefs.tool : 'select'
  const linkedOn = prefs.linked !== false, beatsOn = prefs.beats !== false
  // One viewer (owner decision): Timeline, or Source = a clip opened by Match frame (F) at the frame the cut shows.
  const [source, setSource] = useState(null) // { clip, frame, n }
  const [viewer, setViewer] = useState('timeline')
  const srcKeyRef = useRef(null)
  const inspTab = ['clip', 'audio', 'history'].includes(prefs.tab) ? prefs.tab : 'clip'
  const [inspOver, setInspOver] = useState(false)
  const [dragText, setDragText] = useState('')
  const [menu, setMenu] = useState(null)
  const [deliver, setDeliver] = useState(false)
  // p0-fix item 1: Deliver opens as soon as the cut is read, also without picture clips (the artist's
  // "Deliver does not open": a cut with only the song, or none yet, dropped every request). Without clips
  // the page shows the cut and its one primary is disabled.
  useDeliverPage(deliver, setDeliver, Boolean(model)) // Continuo bar: Deliver is a page (lane w1-frame)
  const [cutSheet, setCutSheet] = useState(false)

  // Splitter: the tracks block gets >= 45 % of the pane at <= 620 px pane width, >= 35 % wider (D9).
  const [pane, setPane] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const node = rootRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => setPane({ w: Math.round(node.clientWidth), h: Math.round(node.clientHeight) })
    const observer = new ResizeObserver(measure)
    observer.observe(node); measure()
    return () => observer.disconnect()
  }, [])
  // Board E5-A at 496 (lane w4-cutdel item 1): V2 and A1 hidden, the tracks zoomed, the clip strip below.
  const compact = pane.w > 0 && pane.w <= COMPACT_MAX_W
  const baseTracks = trackRows(model, 0, { compact, subs: subsRow(subs) }).height + SCROLL_H
  const share = pane.w && pane.w <= 620 ? 0.45 : 0.35
  const defaultExtra = Math.max(0, Math.ceil(pane.h * share) - baseTracks)
  const wide = pane.w >= INSPECTOR_MIN_W
  // Lane w14-cut item 1 (GEM-087): the docked inspector resizes like Image's (shared pane frame, stored width).
  const cutPanes = useValue($cutPanes)
  const cutColumn = useValue($cutColumn)
  // w17-pcut (CUT-121, DESIGN.md §2 Inspector 1; Image's Ctrl+[): ✕ in the tab row, Ctrl+[ and the bar's icon hide and
  // show the docked inspector; the cut takes its width. Stored, so it stays hidden across a page switch.
  const [inspShown, setInspShownState] = useState(() => storageGet(INSP_SHOWN_KEY, true) !== false)
  const setInspShown = on => { storageSet(INSP_SHOWN_KEY, on); setInspShownState(on) }
  const inspRequest = useValue($cutInspectorRequest)
  useEffect(() => { if (!inspRequest) return; $cutInspectorRequest.set(null); setInspShown(inspRequest.visible === true) }, [inspRequest])
  const inspDocked = wide && !deliver && Boolean(project && model) && inspShown
  useEffect(() => { $cutInspector.set({ ...$cutInspector.get(), visible: inspShown, docked: inspDocked, wide }) }, [inspShown, inspDocked, wide])
  // w17-pcut (CUT-124): the counts the page names, for Hermes (state cut.clip_count / sound_count / song).
  const counts = model ? { clip_count: model.clipCount || 0, sound_count: model.soundCount || 0, song: Boolean(model.music && !model.music.empty) } : null
  useEffect(() => { $cutInspector.set({ ...$cutInspector.get(), counts }) }, [counts && JSON.stringify(counts)])
  const inspPane = useCutInspectorPane(pane.w, inspDocked, cutPanes.media)
  useEffect(() => { publishCutPanes({ cut: visible ? pane.w : 0, insp: visible && inspDocked ? inspPane.width : 0 }) }, [visible, pane.w, inspDocked, inspPane.width])
  const maxExtra = Math.max(0, pane.h - baseTracks - MONITOR_MIN - 36 - TOOLROW_H - VIEWER_HEAD_H - TRANSPORT_H - (hermes.entry ? 32 : 0) - (wide ? 0 : 36))
  const extra = Math.max(0, Math.min(maxExtra, Number.isFinite(prefs.extra) ? prefs.extra : defaultExtra))
  const setExtra = px => setPrefs({ extra: Math.max(0, Math.min(maxExtra, Math.round(px))) })

  // Keyboard (P8 + NLE): only while the module is on screen and focus is on the page or inside it.
  // w20-song CUT-024 (Premiere's Automate to Sequence / Resolve report what a beat edit did): after Fit to beats the note
  // names the grid used and the count, from the apply's own result (fitted / skipped).
  const fitSaid = written => {
    const r = (written && Array.isArray(written.results) ? written.results : []).find(x => x && x.op === 'fit_to_beats')
    if (!r) return
    const n = (r.fitted || []).length, k = (r.skipped || []).length, grid = { beat: 'beats', downbeat: 'bars', section: 'sections' }[(r.fitted[0] || {}).kind || 'beat'] || 'beats'
    // w31-fix4 item 4 (HER-090): a skipped clip names its own reason (past the song's end / its last beat, no beat within
    // its media); the note counts each reason instead of calling every skip 'no beat in reach'.
    const why = { past_song_end: 'after the song', past_last_beat: `after the last ${grid.slice(0, -1)}`, before_song_start: 'before the song', no_beat_in_reach: `no ${grid.slice(0, -1)} in reach` }
    const counts = new Map(); for (const row of (r.skipped || [])) { const w = why[row && row.reason] || 'not moved'; counts.set(w, (counts.get(w) || 0) + 1) }
    const notMoved = [...counts].map(([w, c]) => `${c} ${w}`).join(', ')
    edit.say(`Fitted ${n} ${n === 1 ? 'clip' : 'clips'} to ${grid}${k ? ` · ${k} not moved (${notMoved})` : ''}`)
  }
  const run = async (ops, label, after) => { const revision = await edit.commit(ops, label); if (revision !== null && after) after(); return revision }
  const keyRef = useRef(null)
  keyRef.current = event => {
    const v = viewRef.current
    // Ctrl+M: Deliver (Resolve's Deliver page / Premiere's Export Media).
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.key === 'm' || event.key === 'M')) { if (model) setDeliver(d => !d); return true }
    if (deliver || cutSheet) return false
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key === '[' && wide) { setInspShown(!inspShown); return true }
    // The Source side has its own transport (J K L, I O, Enter adds); Esc goes back to the Timeline.
    if (inspOver && event.key === 'Escape') { setInspOver(false); return true }
    if (viewer === 'source' && source) {
      if (event.key === 'Escape') { setViewer('timeline'); return true }
      if (srcKeyRef.current && srcKeyRef.current(event)) return true
    }
    // Lane w23-subs: a selected subtitle takes S (split at the playhead), M (merge with the next), Delete, Alt+←/→ and Enter.
    if (selection && selection.kind === 'sub' && selection.id && subs.data && model) {
      const plan = subKeyPlan(event, { data: subs.data, id: selection.id, playhead: transport.frame })
      if (plan) {
        if (plan.edit) $subEdit.set({ id: selection.id })
        else if (plan.refuse) subs.say(plan.refuse)
        else if (!subs.busy) void subs.apply(plan.ops, plan.label).then(r => { if (r && plan.clear) setSelection(null) })
        return true
      }
    }
    const intent = editIntent(event)
    if (intent && model) {
      if (intent.type === 'undo') { void edit.undo(); return true }
      if (intent.type === 'redo') { void edit.redo(); return true }
      if (intent.type === 'snap') { setPrefs({ snap: !snapOn }); return true }
      if (intent.type === 'tool') { setPrefs({ tool: intent.tool }); return true }
      if (intent.type === 'copy') { const out = copyClips(model, edit.state || (doc && doc.state), selectedIds(selection)); edit.say(out.refuse || out.text); return true }
      if (intent.type === 'paste') { pasteAt(transport.frame); return true }
      if (intent.type === 'match') { openMatch(transport.frame); return true }
      if (intent.type === 'selectAll') { setSelection({ kind: 'clips', ids: model.tracks.flatMap(t => t.items.filter(i => i.type === 'clip').map(i => i.id)) }); return true }
      if (intent.type === 'edge') {
        const target = selectionTarget(model, selection)
        if (target && target.item) setSelection({ kind: 'edge', id: target.item.id, edge: intent.edge })
        return true
      }
      if (intent.type === 'zoomSelection') {
        const target = selectionTarget(model, selection)
        const hovered = v && v.hovered ? v.hovered() : null
        if (target && target.kind === 'cut') v && v.zoomTo(target.frame - 12, target.frame + 12)
        else if (target && target.item) v && v.zoomTo(target.item.start, target.item.end)
        else if (hovered) v && v.zoomTo(hovered.start, hovered.end)
        return true
      }
      const plan = intentOps(intent, { model, selection, playhead: transport.frame, rate: model.rate, marks: transport.marks, linked: linkedOn })
      if (plan.refuse !== undefined) { if (plan.refuse) edit.say(plan.refuse); return true }
      if (plan.ops && (plan.ops[0].op === 'lift_range' || plan.ops[0].op === 'extract_range')) { runRange(plan); return true }
      if (plan.ops) {
        // Clamp first on the document the previous write produced (keys queue), so what is sent
        // equals what the backend stores; at a limit nothing is sent and the readout says why.
        const op = plan.ops[0]
        const clamped = op.op === 'trim' || op.op === 'roll' || op.op === 'slip'
        let applied = null
        const ops = clamped ? state => { const c = edit.clampOn(state, op); applied = c ? c.applied : null; if (c && !c.applied) { edit.say(op.op === 'slip' ? 'No more frames to slip' : 'No more frames (handle 0 f)'); return null } return c ? [{ ...op, delta: c.applied }] : plan.ops } : plan.ops
        void run(ops, plan.label, () => {
          if (plan.clear) setSelection(null)
          if (op.op === 'roll' && applied) setSelection(s => (s && s.kind === 'cut' ? { kind: 'cut', frame: s.frame + applied } : s))
          if (plan.seek !== undefined) transport.seek(plan.seek)
        })
        return true
      }
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false
    if (event.key === '=' || event.key === '+') { v && v.zoomIn(); return true }
    if (event.key === '-' || event.key === '_') { v && v.zoomOut(); return true }
    if ((event.key === 'Z' || event.key === 'z') && event.shiftKey) { v && v.fit(); return true }
    const handled = transport.key(event, { music: musicQuery.data || null })
    // ↑/↓ land on edit points: a storyline cut there becomes the selection (its readout says where it lands).
    if (handled && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && model) {
      const engine = transport.engineRef.current
      const at = engine && engine.model ? engine.current : null
      const cut = at === null ? null : storylineCuts(model).find(c => c.frame === at)
      setSelection(cut ? { kind: 'cut', frame: cut.frame } : null)
    }
    if (handled === false && event.key === 'Escape' && selection) { setSelection(null); return true }
    return handled
  }
  useEffect(() => {
    if (!visible || typeof document === 'undefined') return undefined
    const onKey = event => {
      const root = rootRef.current
      const t = event.target
      if (!root || typing(t)) return
      if (!(root.contains(t) || t === document.body || t === document.documentElement)) return
      if (keyRef.current && keyRef.current(event)) { event.preventDefault(); event.stopPropagation() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visible])

  // Lift / Extract of IN–OUT (lift_range / extract_range): one apply; Extract clears the marks and parks
  // the playhead on IN (the hole closed there), like Resolve / Premiere.
  const runRange = plan => {
    const r = markRange(model, transport.marks)
    void run(plan.ops, plan.label, () => { if (plan.clearMarks) { transport.setMarks({ in: null, out: null }); if (r) transport.seek(r.a) } })
  }
  // Paste (Ctrl+V): the copied clips at the playhead (V1 insert, V2 overwrite); the pasted clips selected.
  const pasteAt = frame => {
    const plan = pasteOps(model, frame)
    if (plan.refuse) { edit.say(plan.refuse); return }
    void edit.commit(plan.ops, plan.label, { onDone: written => { const ids = createdIds(written.results); if (ids.length) setSelection({ kind: 'clips', ids }) } })
  }
  // Match frame (F): the clip under the playhead opens on the Source side at the source frame the cut shows.
  const openMatch = frame => {
    const m = matchFrame(model, frame)
    if (m.refuse) { edit.say(m.refuse); return }
    if (!m.clip.streamUrl && !m.clip.still) { edit.say(`${m.clip.label} cannot play here`); return }
    setSource(s => ({ clip: m.clip, frame: m.frame, n: (s ? s.n : 0) + 1 }))
    setViewer('source')
  }
  // Source request from Media (item 5): the picked clip opens on the Source side at its first frame. Its
  // stream is the resolver's (a clip already in the cut) or the Shoot take's own file; a picture opens as a
  // still; without either the whole clip still goes in (the monitor says so).
  const openSourceRef = req => {
    // A folder file (M-100): registered first (file:<sha256>, the same footage/add as a drop), then opened like a ref.
    if (req && !req.ref && typeof req.path === 'string') {
      void registerFootage([{ kind: 'media', path: req.path, still: Boolean(req.still), label: req.label }], paths => addFootage(project, paths)).then(ready => {
        const got = ready.sources[0]
        if (!got || !got.ref) { edit.say(`${req.label || 'That file'} cannot go into the cut: ${ready.refused.map(r => r.message).join(' ') || 'it could not be read'}`); return }
        openSourceRef({ ref: got.ref, label: req.label, path: req.path, frames: got.frames, rate: got.rate, still: got.still })
      }, caught => edit.say(`Nothing was opened: ${(caught && caught.message) || 'the file could not be read'}`))
      return
    }
    const kind = sourceKindOf(req && req.ref)
    if (!kind) { edit.say(`${(req && req.label) || 'That clip'} cannot go into the cut`); return }
    // A clip of this source already in the cut knows its frames, rate and stream (the resolver's facts).
    const inCut = model.tracks.flatMap(t => t.items).find(i => i.type === 'clip' && i.ref === req.ref) || null
    const fact = doc && Array.isArray(doc.sources) ? doc.sources.find(f => f && f.ref === req.ref) : null
    const info = fact && fact.media_info && typeof fact.media_info === 'object' ? fact.media_info : {}
    const local = kind === 'take' ? localClipPath({ kind: 'video', id: req.ref }) : ''
    const okRate = r => r && r.num > 0 && r.den > 0
    const rate = inCut ? inCut.sourceRate : fact && okRate(fact.source_rate) ? fact.source_rate : okRate(req.rate) ? req.rate : model.rate
    const frames = inCut && Number.isInteger(inCut.frames) ? inCut.frames : Number.isInteger(info.frames) ? info.frames : Number.isInteger(req.frames) ? req.frames : null
    const stream = inCut && inCut.streamUrl ? inCut.streamUrl : fact && typeof fact.stream_url === 'string' ? fact.stream_url : local ? mediaStreamUrl(local) : typeof req.path === 'string' ? mediaStreamUrl(req.path) : ''
    const clip = { id: '', kind, ref: req.ref, label: String(req.label || '').slice(0, 80) || (inCut && inCut.label) || (kind === 'picture' ? 'Picture' : 'Clip'), still: kind === 'picture' || Boolean(inCut && inCut.still) || req.still === true,
      streamUrl: stream, sourceRate: rate, frames }
    setSource(s => ({ clip, frame: 0, n: (s ? s.n : 0) + 1, from: 'media' }))
    setViewer('source')
  }
  const sourceRequest = useValue($cutSourceRequest)
  // Test hook (like the monitor's __timelineEngine): the atom the Media side sets, reachable from the page.
  useEffect(() => { if (rootRef.current) rootRef.current.__cutSourceRequest = $cutSourceRequest })
  useEffect(() => {
    if (!sourceRequest || !model || !doc) return
    $cutSourceRequest.set(null)
    openSourceRef(sourceRequest)
  }, [sourceRequest, model, doc])
  // Export push (item 6) lives in the frame now (src/page/context-shell.js, w4-fix 6): one listener per window.
  // The Source side's Add (Insert at the playhead / Append): the agent's insert / append, one undo step.
  const addFromSource = (sources, { where }) => {
    const place = where === 'end' ? cutPlace(model, 0) : cutPlace(model, transport.frame)
    const plan = addOps(model, sources, place)
    void edit.commit(plan.ops, plan.label, { remote: true, onDone: written => { const ids = createdIds(written.results); if (ids.length) setSelection({ kind: 'clips', ids }); edit.say(plan.note); setViewer('timeline') } })
  }

  // The clip menu (right click): every item is an agent verb (P12).
  const feed = useMediaFeed(ownerScope, { visible: visible && Boolean(menu) })
  const menuItems = m => {
    const ids = m.ids
    const one = ids.length === 1 ? m.clip : null
    const items = [{ head: ids.length > 1 ? `${ids.length} clips` : m.clip.label || 'Clip' }]
    if (one && !one.sound) {
      // Swap take: the other takes of the clip's Shoot shot (its slot), newest first as the feed has them.
      const state = doc && doc.state
      const raw = state ? (state.timelines.find(t => t.id === state.active) || state.timelines[0]).tracks.flatMap(t => t.items || []).find(i => i.id === one.id) : null
      const slotId = raw && raw.source ? raw.source.slot : null
      const slot = slotId && state ? state.slots.find(x => x.id === slotId) : null
      const others = slot ? slot.takes.filter(r => r !== one.ref) : []
      const feedItems = Array.isArray(feed.items) ? feed.items : []
      const order = r => { const k = feedItems.findIndex(f => f.id === r || 'studio:' + f.id === r); return k < 0 ? 1e9 : k }
      // No other takes: one disabled item that says why (not a heading over nothing).
      if (!others.length) items.push({ id: 'swap', label: 'Swap take', hint: 'No other takes', why: slot ? 'No other takes of this shot: shoot more to swap' : 'No other takes: the clip is not from a Video shot' })
      else items.push({ head: 'Swap take' })
      for (const ref of [...others].sort((a, b) => order(a) - order(b))) {
        const f = feedItems.find(x => x.id === ref || 'studio:' + x.id === ref)
        // A deleted take stays listed at its place, marked, and can no longer be selected.
        items.push(removedTakes.has(ref) ? { id: 'swap:' + ref, label: f ? f.label : ref.slice(7, 15), ref, hint: 'Deleted', why: 'Swap take · The take was deleted' }
          : { id: 'swap:' + ref, label: f ? f.label : ref.slice(7, 15), ref, run: 'swap' })
      }
      items.push({ sep: true })
    }
    // A take's own sound (lane fs-a3): detach it to A1-A3 (link_sound), or unlink a linked sound clip.
    if (one && !one.sound && !one.still && one.hasAudio) {
      const linked = linkedSound(model, one.id)
      if (linked) items.push({ id: 'sound-linked', label: `Sound on ${linked.track.id}`, hint: 'Linked', why: 'Its sound is linked on ' + linked.track.id })
      else {
        items.push({ head: 'Detach sound to' })
        const sound = model.tracks.filter(t => t.role === 'sound')
        // A track that does not exist yet: only the next one (add_audio_track makes the first free id).
        const next = [1, 2, 3].find(n => !sound.some(x => x.id === 'A' + n))
        for (const n of [1, 2, 3]) {
          const t = sound.find(x => x.id === 'A' + n)
          const free = !t ? n === next : !t.locked && !t.items.some(i => i.start < one.end && one.start < i.end)
          const role = t ? t.soundRole : 'dialogue'
          items.push({ id: 'link:A' + n, label: `A${n} ${({ dialogue: 'Dialogue', music: 'Music', effects: 'Effects' })[role]}`, why: one.retime ? 'The clip changes speed: its sound is not retimed' : free ? '' : t && t.locked ? `A${n} is locked` : !t ? `No track A${next}` : `A${n} has sound there`, run: 'link', target: t ? t.id : 'dialogue' })
        }
      }
      items.push({ sep: true })
    }
    if (one && one.sound && one.link) { items.push({ id: 'unlink', label: 'Unlink from picture', run: 'unlink' }); items.push({ sep: true }) }
    // Lane p6-cut (cut decision 13): the song ends where the picture ends (trim_to_picture, one undo step; Hermes' verb too).
    if (one && one.sound && m.track && m.track.soundRole === 'music' && /^file:[0-9a-f]{64}$/.test(one.ref)) {
      if (!one.link) items.push({ id: 'replace-sound-file', label: 'Replace sound file…', why: m.track.locked ? 'Music track locked' : '', run: 'replace-sound-file' })
      items.push({ id: 'trim-to-picture', label: 'Trim song to picture', why: !model.cutEnd ? 'No picture clip' : one.end <= model.cutEnd ? 'The song ends with the picture' : '', run: 'trim-to-picture' })
      items.push({ sep: true })
    }
    const playhead = transport.frame
    // Speed (set_retime, freeze_frame) and the transition to the next clip (lane fs-tlpro).
    if (one) items.push(...proMenuItems(model, edit.state || (doc && doc.state), one, playhead))
    const cut = m.clip.start < playhead && playhead < m.clip.end
    items.push({ id: 'razor', label: 'Cut at playhead', key: RAZOR_KEY, why: cut ? '' : 'Playhead outside the clip', run: 'razor' })
    if (!(one && one.sound)) {
      items.push({ id: 'copy', label: ids.length > 1 ? `Copy ${ids.length} clips` : 'Copy', key: 'Ctrl+C', run: 'copy' })
      items.push({ id: 'paste', label: 'Paste at playhead', key: 'Ctrl+V', why: clipboardCount() ? '' : 'Nothing copied', run: 'paste' })
    }
    if (one && !one.sound && one.kind !== 'cut') items.push({ id: 'match', label: 'Match frame', key: 'F', why: one.start <= playhead && playhead < one.end ? '' : 'Playhead outside the clip', run: 'match' })
    // Lane w23-bins (CUT-180): a nested cut opens as the cut it is (Premiere: double-click the nest; Resolve: Open in Timeline).
    if (one && one.kind === 'cut') items.push({ id: 'open-cut', label: 'Open cut', run: 'open-cut' })
    const fit = fitOps(model, ids, musicQuery.data || null, musicLane)
    if (!(one && one.sound)) items.push({ id: 'fit', label: 'Fit to beats', why: fit.refuse || '', run: 'fit' })
    items.push({ sep: true })
    items.push({ id: 'lift', label: 'Lift (leave gap)', key: 'Delete', run: 'lift', danger: true })
    items.push({ id: 'ripple', label: 'Delete and close gap', key: 'Shift+Delete', run: 'ripple', danger: true })
    const range = markRange(model, transport.marks)
    items.push({ id: 'lift-range', label: 'Lift IN–OUT', key: ';', why: range ? '' : 'No IN and OUT (I, O)', run: 'range', danger: true })
    items.push({ id: 'extract-range', label: 'Extract IN–OUT', key: "'", why: range ? '' : 'No IN and OUT (I, O)', run: 'range', ripple: true, danger: true })
    return items
  }
  const runMenu = (it, m) => {
    if (it.run === 'copy') { const out = copyClips(model, edit.state || (doc && doc.state), m.ids); edit.say(out.refuse || out.text); return }
    if (it.run === 'paste') { pasteAt(transport.frame); return }
    if (it.run === 'match') { openMatch(transport.frame); return }
    if (it.run === 'open-cut') { void run([{ op: 'set_active', id: m.clip.ref }], `Show ${m.clip.label || 'cut'}`); return }
    if (it.run === 'range') { const plan = rangeOps(model, transport.marks, Boolean(it.ripple), { linked: linkedOn }); if (plan.refuse) edit.say(plan.refuse); else runRange(plan); return }
    if (it.run === 'pro') { if (it.ops.length) void run(it.ops, it.text); return }
    if (it.run === 'link') { const plan = linkOps(m.clip, it.target); void run(plan.ops, plan.label); return }
    if (it.run === 'unlink') { const plan = unlinkOps(m.clip); void run(plan.ops, plan.label); return }
    if (it.run === 'trim-to-picture') { void run([{ op: 'trim_to_picture' }], 'Trim song to picture'); return }
    if (it.run === 'replace-sound-file') {
      void edit.commit(async () => {
        const ref = await pickReplacementSound(project)
        return ref ? [{ op: 'swap_music_source', timeline: m.timeline, clip: m.clip.id, ref }] : []
      }, 'Replace sound file', { remote: true, expectedRevision: m.revision })
      return
    }
    if (it.run === 'swap') { void edit.commit([{ op: 'swap_take', clip: m.clip.id, ref: it.ref }], `Swap ${m.clip.label || 'clip'} to ${it.label}`, { remote: true }); return }
    if (it.run === 'fit') { const f = fitOps(model, m.ids, musicQuery.data || null, musicLane); if (f.ops) void edit.commit(f.ops, f.label, { onDone: fitSaid }); return }
    const intent = it.run === 'razor' ? { type: 'razor' } : { type: 'delete', ripple: it.run === 'ripple' }
    const plan = intentOps(intent, { model, selection: { kind: 'clips', ids: m.ids }, playhead: transport.frame, rate: model.rate })
    if (plan.refuse) { edit.say(plan.refuse); return }
    if (plan.ops) void run(plan.ops, plan.label, () => { if (plan.clear) setSelection(null) })
  }
  const onMenu = m => { const r = rootRef.current.getBoundingClientRect(); setMenu({ ...m, timeline: model.id, revision: doc.revision, x: Math.max(4, Math.min(m.x - r.left, r.width - 236)), y: Math.max(4, Math.min(m.y - r.top, r.height - 260)) }) }
  const onToggle = (trackId, field) => {
    const music = model.music && model.music.id === trackId
    const t = model.tracks.find(x => x.id === trackId) || (music ? { locked: Boolean(model.music.locked), enabled: model.music.enabled !== false } : null)
    if (!t) return
    const word = field === 'locked' ? (t.locked ? 'Unlock' : 'Lock') : music ? (t.enabled ? 'Mute' : 'Unmute') : (t.enabled ? 'Hide' : 'Show')
    void edit.writeState(state => trackToggled(state, trackId, field).state, `${word} ${trackId}`)
  }
  // Add to cut (2b-2): Media in pick-for-the-cut mode sends the picked sources back here; one apply
  // (append at the end of V1, or insert at the playhead inside the cut), one undo step, new clips selected.
  const pickForCut = () => onOpenMedia && onOpenMedia(null, { cut: cutPlace(model, transport.frame) })
  const cutRequest = useValue($timelineCutRequest)
  const cutSeen = useRef(0)
  useEffect(() => {
    if (!cutRequest || cutRequest.n === cutSeen.current || !model || !doc || !project) return
    cutSeen.current = cutRequest.n
    const all = Array.isArray(cutRequest.sources) ? cutRequest.sources : []
    // Sound files (Media pick mode with a role choice) land on A1-A3 at the playhead; the rest on V1.
    const sounds = all.filter(s => s.audio && s.path)
    for (const role of ['dialogue', 'music', 'effects']) {
      const group = sounds.filter(s => (s.role || 'dialogue') === role)
      if (group.length) void addSound(group.map(s => s.path), { role, at: transport.frame })
    }
    const sources = all.filter(s => !(s.audio && s.path))
    if (!sources.length) return
    const place = cutRequest.where === 'end' ? cutPlace(model, 0) : cutPlace(model, transport.frame)
    void (async () => {
      // Files of the artist's folders become file:<sha256> sources first (the path stays in the backend).
      let ready
      try { ready = await registerFootage(sources, paths => addFootage(project, paths)) } catch (caught) { edit.say(`Nothing was added: ${(caught && caught.message) || 'the files could not be read'}`); return }
      if (!ready.sources.length) { edit.say(`Nothing was added: ${ready.refused.map(r => r.message).join(' ') || 'the files could not be read'}`); return }
      const plan = addOps(model, ready.sources, place)
      const skipped = ready.refused.length ? ` · ${ready.refused.length} not added: ${ready.refused[0].message}` : ''
      // The route fills in each source's media facts (resolver), so this write is not previewed.
      await edit.commit(plan.ops, plan.label, { remote: true, onDone: written => { const ids = createdIds(written.results); if (ids.length) setSelection({ kind: 'clips', ids }); edit.say(plan.note + skipped) } })
    })()
  }, [cutRequest, model, doc, project])
  // Place with its parent (lane fs-obvb): Shoot hands over a continuation take; one apply appends a missing
  // parent and joins the take at its seam frames (place_with_parent), one undo step, the take selected.
  const continueRequest = useValue($timelineContinueRequest)
  const continueSeen = useRef(0)
  useEffect(() => {
    if (!continueRequest || continueRequest.n === continueSeen.current || !model || !doc || !project) return
    continueSeen.current = continueRequest.n
    const plan = continueOps(model, edit.state || doc.state, continueRequest)
    void edit.commit(plan.ops, plan.label, { remote: true, onDone: written => { setSelection({ kind: 'clips', ids: [plan.takeId] }); edit.say(continueNote(model, continueRequest, written.results)) } })
  }, [continueRequest, model, doc, project])
  // Song into the cut (item 2): Music's "Use in cut" places it at the start of the cut, a drag of it
  // onto the music lane at the frame it is dropped on; the agent's place_music, one undo step.
  const songRequest = useValue($timelineSongRequest)
  const songSeen = useRef(0)
  const placeSong = (song, at = 0) => { const plan = songOps(model, song, { at }); return edit.commit(plan.ops, plan.label) }
  useEffect(() => {
    if (!songRequest || songRequest.n === songSeen.current || !model || !doc || !project) return
    songSeen.current = songRequest.n
    void placeSong(songRequest.song, 0)
  }, [songRequest, model, doc, project])
  // Sound files of the artist's folders: registered and placed in one write (the agent's audio/add with place).
  const addSound = (paths, { role, track, at }) => edit.external(rev => addSoundFiles(project, { paths, role, track, at, expectedRevision: rev }).then(out => {
    const refused = out.errors && out.errors.length ? ` · ${out.errors.length} not added: ${out.errors[0].message}` : ''
    if (!out.placed) throw Object.assign(new Error(`Nothing was added: ${(out.errors && out.errors[0] && out.errors[0].message) || 'no sound file'}`), { code: 'invalid_op' })
    edit.say(`${out.placed.label} · ${modChord('Z')} undoes${refused}`)
    if (out.placed.created && out.placed.created.length) setSelection({ kind: 'clips', ids: out.placed.created })
    return out.placed
  }), `Add sound`)
  const onDrop = (take, at) => {
    if (at.row && at.row.sound) {
      if (take.kind === 'media' && !take.ref) { void addSound([take.path], { track: at.track.id, at: at.frame }); return }
      const plan = placeOps(model, take, at.track, at.frame)
      void edit.commit(plan.ops, plan.label, { remote: true })
      return
    }
    if (take.audio) { void addSound([take.path], { role: 'dialogue', at: at.frame }); return }
    // Lane w23-bins (CUT-180): a cut tile from Media nests that cut here (the route fills its length and format).
    if (take.kind === 'cut' && take.ref === model.id) { edit.say(`${model.name} cannot contain itself.`); return }
    void (async () => {
      let source = take
      if (take.kind === 'media' && !take.ref) {
        // A file of the artist's folders: registered first (file:<sha256>), then dropped like a take.
        const ready = await registerFootage([take], paths => addFootage(project, paths)).catch(caught => ({ sources: [], refused: [{ message: (caught && caught.message) || 'The file could not be read.' }] }))
        if (!ready.sources.length) { edit.say(`Nothing was added: ${ready.refused.map(r => r.message).join(' ')}`); return }
        source = ready.sources[0]
      }
      const plan = dropOps(model, source, at)
      // The route fills in the take's frames and rate (resolver), so this write is not previewed.
      await edit.commit(plan.ops, plan.label, { remote: true })
    })()
  }

  const splitDrag = useRef(null)
  const splitter = jsx('div', {
    className: 'tlv-split', role: 'separator', tabIndex: 0, 'aria-orientation': 'horizontal', 'aria-label': 'Monitor and tracks',
    'aria-valuenow': Math.round(extra), 'aria-valuemin': 0, 'aria-valuemax': Math.round(maxExtra), 'data-testid': 'tl-split',
    title: 'Monitor and tracks · Resize (↑ ↓) · Reset (double-click)',
    onPointerDown: event => { if (event.button !== 0) return; event.preventDefault(); if (event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId); splitDrag.current = { y: event.clientY, extra } },
    onPointerMove: event => { const d = splitDrag.current; if (d) setExtra(d.extra + (d.y - event.clientY)) },
    onPointerUp: () => { splitDrag.current = null },
    onPointerCancel: () => { splitDrag.current = null },
    onDoubleClick: () => setPrefs({ extra: undefined }),
    onKeyDown: event => {
      const stepPx = event.shiftKey ? 32 : 8
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); event.stopPropagation(); setExtra(extra + (event.key === 'ArrowUp' ? stepPx : -stepPx)) }
      else if (event.key === 'Enter') { event.preventDefault(); setPrefs({ extra: undefined }) }
    }
  }, 'split')

  const body = () => {
    if (!project) {
      // Lane w14-cut item 4 (GEM-001/003): a designed empty state (icon + noun phrase + action, no sentence); "Open
      // project…" opens the project folder picker in place (Start's own "Open folder…": openDirectory), never a page jump.
      return jsxs('div', { className: 'tlv-empty', 'data-testid': 'tl-empty', 'data-why': 'no-project', children: [
        jsx(FwIcon, { name: 'film', className: 'tlv-empty-ic' }, 'i'),
        jsx('h2', { children: 'No project' }, 'h'),
        onOpenProject ? jsx(FwButton, { variant: 'primary', 'data-testid': 'tl-empty-action', title: 'Open a project folder', onClick: () => { void refuseWhileBusy().then(busy => { if (!busy) void openDirectory(false) }) }, children: 'Open project…' }, 'a') : null
      ] })
    }
    if (query.isError) return jsxs('div', { className: 'tlv-empty', 'data-testid': 'tl-error', children: [jsx('h2', { children: 'The timeline could not be read' }, 'h'), jsx(FwButton, { variant: 'primary', onClick: refetch, children: 'Retry' }, 'a')] })
    if (!doc) return jsx('div', { className: 'tlv-empty', 'data-testid': 'tl-loading', children: jsx('h2', { children: 'Reading the timeline…' }) })
    if (!model) return jsx('div', { className: 'tlv-empty', 'data-testid': 'tl-loading', children: jsx('h2', { children: 'Reading the timeline…' }) })
    // No clips: the editor as an empty sequence (monitor, ruler, V2 / V1 / music), like Premiere and
    // Resolve show a new sequence; V1 holds the drop hint and the one primary action.
    // Lane w14-cut item 4 (GEM-003; Resolve: the Media Pool sits beside an empty timeline): "Add takes…" opens the Media
    // column in Cut; with the column shown V1 carries no button (the column is where takes come from).
    const empty = !model.clipCount
      ? jsxs('div', { className: 'tlv-drophint', 'data-testid': 'tl-empty', 'data-why': 'no-clips', onPointerDown: event => event.stopPropagation(), children: [
          cutColumn.shown ? null : jsx(FwButton, { variant: 'primary', 'data-testid': 'tl-empty-action', title: 'Show the Media column to drag takes onto V1', onClick: () => $cutColumnRequest.set($cutColumnRequest.get() + 1), children: 'Add takes…' }, 'a')
        ] })
      : null
    const shown = clipUnderPlayhead(model, transport.frame)
    const srcShown = viewer === 'source' && Boolean(source)
    // Show change (the Hermes line): the clips Hermes changed are selected and zoomed to.
    const showHermes = () => {
      const ids = hermes.entry ? [...hermes.entry.ids] : []
      if (!ids.length) return
      setSelection({ kind: 'clips', ids })
      const items = model.tracks.flatMap(t => t.items).filter(i => ids.includes(i.id))
      const v = viewRef.current
      if (items.length && v) v.zoomTo(Math.min(...items.map(i => i.start)), Math.max(...items.map(i => i.end)))
    }
    const runInsp = (ops, label) => void run(ops, label)
    const insp = { model, state: edit.state || (doc && doc.state), doc, project, selection, edit, run: runInsp, posters, tab: inspTab, onTab: id => setPrefs({ tab: id }), removed: removedTakes,
      speed: { edit: { enabled: !edit.busy, onDrag: setDragText }, music: musicQuery.data || null, snapOn, playhead: transport.frame } }
    // Fit to beats in the tool row: the selected V1 clips, else every V1 clip (fit_to_beats, one undo step).
    const fitTool = () => {
      const story = model.tracks.find(t => t.role === 'storyline')
      const picked = selectedIds(selection).filter(id => story && story.items.some(i => i.id === id))
      const ids = picked.length ? picked : story ? story.items.filter(i => i.type === 'clip').map(i => i.id) : []
      const f = fitOps(model, ids, musicQuery.data || null, musicLane)
      return { refuse: f.refuse || (edit.busy ? 'An edit is saving' : ''), title: `Fit ${picked.length ? 'the selected clips' : 'every V1 clip'} to the song's beats`, run: () => { if (f.ops) void edit.commit(f.ops, f.label, { onDone: fitSaid }) } }
    }
    const notices = [
      hermes.entry ? jsx(HermesDidLine, { entry: hermes.entry, busy: hermes.busy, error: hermes.error, onUndo: hermes.undo, onDismiss: hermes.dismiss, onShow: hermes.entry.ids.size ? showHermes : null }, 'hermes') : null,
      edit.note ? jsx(EditNote, { note: edit.note, onShow: edit.showChange, onDismiss: edit.dismissNote }, 'note') : null,
      !edit.note && subs.note ? jsx(EditNote, { note: subs.note, onShow: subs.refetch, onDismiss: subs.dismiss }, 'subnote') : null,
    ]
    const col = [
      // w33-design GEM-201 point 1: the page bar is the top row of the work column (Deliver brings its own).
      deliver ? null : jsx(TimelineReadouts, { edit, model, transport, selection, music: musicQuery.data || null, view: viewRef, viewVersion: posters.version, dragText, snapOn, onCut: () => { setDeliver(false); setCutSheet(c => !c) }, cutOpen: cutSheet, onShowInspector: wide && !deliver && !inspShown ? () => setInspShown(true) : null, onAdd: onOpenMedia ? pickForCut : null, /* lane w14-cut item 4: also on the empty cut (pick mode stays reachable when V1's primary shows the column) */ addTitle: cutPlace(model, transport.frame).title.replace('Add to cut: ', 'Add from Media: ') }, 'bar'),
      deliver ? null : jsxs('div', { className: 'tlv-viewer', 'data-testid': 'tl-viewer', 'data-viewer': srcShown ? 'source' : 'timeline', children: [
        jsxs('div', { className: 'tlv-vhead', children: [
          jsxs('div', { className: 'fw-seg tlv-vseg', role: 'group', 'aria-label': 'Viewer', 'data-testid': 'tl-viewer-switch', children: [
            jsx('button', { type: 'button', className: 'fw-tlbtn', 'aria-pressed': !srcShown, 'data-viewer': 'timeline', title: 'Show the cut (Esc)', onClick: () => setViewer('timeline'), children: 'Timeline' }, 't'),
            jsx('button', { type: 'button', className: 'fw-tlbtn', 'aria-pressed': srcShown, 'data-viewer': 'source', 'aria-disabled': source ? undefined : 'true', title: source ? `Source: ${source.clip.label} (F opens the clip under the playhead)` : 'Source · No clip open (F opens the clip under the playhead)', onClick: () => source && setViewer('source'), children: 'Source' }, 's')
          ] }, 'seg'),
          // w35-ui GEM-225 (maintainer review): the timeline view names nothing here; rate and counts are the Inspector's
          // (Format, head). The Source view still names its clip (no other place says which clip the Source shows).
          srcShown ? jsx('span', { className: 'tlv-vinfo', 'data-testid': 'tl-viewer-info', children: `${source.clip.label} · ${source.clip.kind === 'take' ? 'take' : source.clip.still ? 'picture' : 'clip'} · ${Math.round(source.clip.sourceRate.num / source.clip.sourceRate.den * 1000) / 1000} fps` }, 'i') : null,
          // Lane p12-cut (GEM-045, charter cut decision 3): a picture clip at another rate is named once, with both rates;
          // it plays in real time, never rounded or converted silently.
          (() => { const odd = model.tracks.filter(t => t.role !== 'sound').flatMap(t => t.items.filter(i => i.type === 'clip' && !i.still && i.sourceRate && !sameRate(i.sourceRate, model.rate)))
            if (!odd.length) return null
            const first = odd[0], text = odd.length === 1 ? `${first.label} ${rateText(first.sourceRate)} fps · cut ${rateText(model.rate)} fps` : `${odd.length} clips at other rates · cut ${rateText(model.rate)} fps`
            return jsx('span', { className: 'tlv-ratenote', 'data-testid': 'tl-rate-notice', 'data-clips': odd.map(c => c.id).join(' '), title: odd.map(c => `${c.label}: ${rateText(c.sourceRate)} fps (${c.sourceRate.num}/${c.sourceRate.den})`).join('\n'), children: text }, 'rate') })(),
          // Lane p12-cutb (CUT-043): ducking that could not run is named once, never silent (the backend's notice).
          doc && doc.ducking && typeof doc.ducking.notice === 'string' && doc.ducking.notice
            ? jsx('span', { className: 'tlv-ratenote', 'data-testid': 'tl-duck-notice', role: 'status', title: doc.ducking.notice, children: doc.ducking.notice }, 'duck') : null
        ] }, 'head'),
        jsxs('div', { className: 'tlv-vbody', children: [
          jsx(TimelineMonitor, { model: playModel, transport, posters, project, musicUrl: playModel.music && playModel.music.streamUrl && playModel.music.enabled !== false ? playModel.music.streamUrl : '', label: shown ? shown.label : '', nothing: !shown,
            overlay: subs.data ? jsx(SubtitleOverlay, { subs, frame: transport.frame, project }, 'subs') : null }, 'monitor'),
          srcShown ? jsx('div', { className: 'tlv-srcside', 'data-testid': 'tl-source', 'data-ref': source.clip.ref, 'data-clip': source.clip.id, 'data-at': String(source.frame), 'data-origin': source.from || 'match', children: jsx(SourceMonitor, {
            source: { kind: source.clip.kind, ref: source.clip.ref, label: source.clip.label }, clip: '', src: source.clip.streamUrl, at: source.frame,
            fps: source.clip.sourceRate.num / source.clip.sourceRate.den, rate: source.clip.sourceRate, frames: source.clip.frames || 0, poster: posters.urls.get(source.clip.ref) || undefined, still: Boolean(source.clip.still),
            place: cutPlace(model, transport.frame), onAdd: addFromSource, keyRef: srcKeyRef
          }, 'src' + source.n) }, 'src') : null
        ] }, 'body')
      ] }, 'viewer'),
      splitter,
      // Deliver (board E7-resolve) brings its own viewer and transport; the Cut's viewer, transport and tool row step aside.
      deliver ? null : jsx(TransportBar, { transport, model, tcTestid: 'tl-tc' }, 'transport'),
      menu ? jsx(ClipMenu, { menu: { ...menu, title: 'Clip' }, model, items: menuItems(menu), onRun: it => runMenu(it, menu), onClose: () => setMenu(null) }, 'menu') : null,
      deliver ? null : jsx(ToolRow, { tool, onTool: id => setPrefs({ tool: id }), toggles: { snap: snapOn, linked: linkedOn, beats: beatsOn }, onToggle: key => setPrefs({ [key]: !({ snap: snapOn, linked: linkedOn, beats: beatsOn })[key] }), onReset: () => setPrefs({ tool: undefined, snap: undefined, linked: undefined, beats: undefined }), edit, view: viewRef, fit: fitTool() }, 'tools'),
      ...(deliver ? [jsx(DeliverSheet, { project, doc, model, notices, marks: transport.marks, edit, ownerScope, visible, onClose: () => setDeliver(false) }, 'deliver')] : notices),
      cutSheet ? jsx(CutSheet, { project, doc, model, state: edit.state || (doc && doc.state) || defaultState(), edit, playhead: transport.frame, onSeek: transport.seek, onClose: () => setCutSheet(false) }, 'cut') : null,
      jsx(TimelineTracks, {
        model, music: musicQuery.data || null, posters, playhead: transport.frame, onSeek: transport.seek, selection, onSelect: setSelection,
        hermesIds: hermes.entry ? hermes.entry.ids : null, marks: transport.marks, viewRef, extra, empty, soundPeaks: soundPeaks.map, project, compact, subs,
        edit: { enabled: !edit.busy, snapOn, tool, beatsOn, clamp: edit.clamp, preview: edit.showPreview, clearPreview: edit.clearPreview, commit: edit.commit, onDrag: setDragText, say: edit.say, onMenu, onToggle, onDrop, onSongDrop: (song, frame) => void placeSong(song, frame), addSound }
      }, 'tracks'),
      wide ? null : jsx(ClipStrip, { model, state: insp.state, selection, edit, run: runInsp, onDetails: () => setInspOver(true), removed: removedTakes }, 'strip')
    ]
    return jsxs('div', { className: 'tlv-main', style: inspDocked ? { '--tl-insp-w': inspPane.width + 'px', '--fw-insp-w': inspPane.width + 'px' } : undefined, children: [
      jsx('div', { className: 'tlv-col', children: col }, 'col'),
      ...(inspDocked ? PaneSplitters({ panes: inspPane, fwW: pane.w + cutPanes.media, dockOpen: false, flip: true, inspLabel: 'Inspector width', testids: ['tl-split-insp', 'tl-split-none'] }) : []),
      // Deliver is a page of its own (board E7-pro): no inspector beside it, the page takes the whole width.
      deliver ? null : wide ? (inspShown ? (selection && selection.kind === 'sub' && subs.data
        ? jsx(SubtitleInspector, { subs, model, selection, playhead: transport.frame, onSelect: setSelection, onClose: () => setInspShown(false), hideTitle: 'Hide the inspector (Ctrl+[)' }, 'insp')
        : jsx(CutInspector, { ...insp, onClose: () => setInspShown(false), hideTitle: 'Hide the inspector (Ctrl+[)' }, 'insp')) : null)
        : inspOver ? jsx(CutInspectorOver, { insp, onClose: () => setInspOver(false) }, 'insp')
          : selection && selection.kind === 'sub' && subs.data ? jsx('div', { className: 'tlv-over tlv-sheet', 'data-testid': 'tl-inspector-over', children: jsx(SubtitleInspector, { subs, model, selection, playhead: transport.frame, onSelect: setSelection, onClose: () => setSelection(null), hideTitle: 'Close (Esc)' }) }, 'insp') : null
    ] })
  }
  return jsxs('div', {
    ref: rootRef, className: 'tlv', tabIndex: -1, 'data-testid': 'tl', 'data-state': !project ? 'no-project' : !doc ? 'loading' : model && model.clipCount ? 'ready' : 'empty',
    'data-revision': doc ? String(doc.revision) : '', 'data-snap': snapOn ? 'on' : 'off', 'data-busy': edit.busy ? '1' : '',
    'aria-label': model ? `Timeline ${model.name}, ${formatTimecode(model.startTc, model.rate)}` : 'Timeline',
    children: [jsx('style', { children: FW_CSS + TIMELINE_CSS + DELIVER_CSS + SOUND_CSS + PRO_CSS + DUCK_CSS + TOOLROW_CSS + TRANSPORT_CSS + VIEWER_CSS + SOURCE_MONITOR_CSS + INSPECTOR_CSS + SPEED_CSS + SUBS_CSS + SUBS_INSP_CSS + UNDO_REDO_CSS }, 'css'), body()]
  })
}

/** The inspector over the tracks (below INSPECTOR_MIN_W): the same component, closable. */
function CutInspectorOver({ insp, onClose }) {
  return jsx('div', { className: 'tlv-over', 'data-testid': 'tl-inspector-over', children: jsx(CutInspector, { ...insp, onClose }) })
}

// The one viewer (board E5-A): a head with Timeline | Source and what is shown; the Source side covers the
// program monitor (which stays mounted: its engine keeps the cut's playhead).
const VIEWER_CSS = `
.tlv-viewer{--tlv-vhead:32px;position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
.tlv-vhead{display:flex;align-items:center;gap:8px;flex:0 0 auto;height:var(--tlv-vhead);padding:0 8px;background:var(--fw-s2);border-bottom:1px solid var(--fw-line);min-width:0;box-sizing:border-box}
.tlv-vseg button{height:var(--fw-ctl-h-sm,1.5rem);padding:0 10px;font-size:var(--fw-fs,.75rem)}
.tlv-vinfo{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-t2)}
.tlv-ratenote{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--fw-warn)}
.tlv-vbody{position:relative;flex:1 1 auto;min-height:0;display:flex}
.tlv-vbody>.tlv-monitor{flex:1 1 auto}
.tlv-over{position:absolute;top:0;right:0;bottom:0;z-index:6;display:flex;width:min(320px,100%);box-shadow:-1px 0 0 var(--fw-line)}
/* Lane w24-rest (subtitles look d): in the narrow pane the subtitle inspector is a bottom sheet over the viewer (Premiere's
   Captions panel / Resolve's floating inspector), at most half the pane high; the tracks and the cue stay visible. */
.tlv-over.tlv-sheet{top:0;bottom:auto;left:0;right:0;width:auto;max-height:50%;box-shadow:0 1px 0 var(--fw-line),var(--fw-shadow)}
.tlv-over.tlv-sheet>.tli{flex:1 1 auto;min-height:0;overflow:auto}
.tlv-over>.tli{flex:1 1 auto}
/* Lane w14-cut item 1: the inspector's drag handle sits on its left edge (the shared .fw-split, side right). */
.tlv-main{position:relative}
.tlv-main>.fw-split[data-side=right]{left:calc(100% - var(--tl-insp-w))}
/* The splitter overlaps the viewer's last 24 px (.tlv-split margin-top -24px): the Source side keeps its Add row above it. */
.tlv-srcside{position:absolute;inset:0;z-index:2;display:flex;padding:6px 8px 28px;box-sizing:border-box;background:var(--fw-s0)}
`

export { FilmSuiteTimelineModule }
