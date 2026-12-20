import { Chip, EmptySurface, PanelHeader, ToolbarButton } from "../../shared/ui/components/workstation.js";
// Migrated declarations: original text and comments preserved.
import { FIM_CSS } from "../../shared/ui/theme.js";
import { CONTINUATION_MAX_SECONDS, DURATION_MAX } from "../../shared/util/constants.js";
import { basename } from "../../shared/util/paths/is-url.js";
import { useEffect, useMemo, useRef, useState } from "../../shared/util/react.js";
import { MPRO_CSS } from "../pro/mpro-css.js";
import { INOUT_CSS } from "../../shared/inout/inout-range.js";
import { MLAYER_CSS, musicKeyFact, musicLayerTimes, musicTimingLayer } from "../pro/music-layers.js";
import { $smapSections } from "../map/song-map-rows.js";
import { songParts } from "../markers/song-parts.js";
import { MusicTimeline } from "../timeline/music-timeline.js";
import { MTI_CSS, MusicTimingInspector } from "../timing-ui/music-timing-inspector.js";
import { musicGhostDraftLayer, musicGhostSavedLayer } from "../timing/music-timing-preview-debounce-ms.js";
import { musicTempoTitle, tempoTrust } from "../timing/tempo-trust.js";
import { musicBeatHereBody, musicGridCurrentBpm, musicGridNudgeBody, musicTempoFactor, musicTempoFactorBody } from "../timing/grid-corrections.js";
import { musicTimingTempoCandidates } from "../timing/music-timing-preview-debounce-ms.js";
import { musicEvidenceDuration } from "../transport/format-music-time.js";
import { useMusicMarkers } from "../markers/use-music-markers.js";
import { MUSIC_MARKER_CSS, musicMarkerHeadValue, useMusicMarkerMode } from "../markers/music-marker-ui.js";
import React from "react";
import { jsx, jsxs } from "react/jsx-runtime";
import { SONG_DRAG, songOf } from "../../timeline/view/timeline-song.js";
import { AudioModeSeg, useAudioMode } from "../../audio/audio-mode.js";
import { AudioCreate } from "../../audio/audio-create.js";
import { AUDIO_EDIT_HEAD_CSS, AudioEditHead, audioKeyText } from "../../audio/audio-edit-head.js";
import { AUDIO_STEMS_CSS, AudioStems } from "../../audio/audio-stems.js";
import { $audioEffectsApi, $audioOpenSong, $audioStemsApi } from "../../audio/audio-mode.js";
import { $audioEffectsResult, AudioEffects } from "../../audio/audio-effects.js";
import { $audioOpenRequest, SOUND_DRAG, droppedSoundPath } from "./audio-open-request.js";
import { musicTimingWriteFence } from "../timing/music-timing-preview-debounce-ms.js";
import { lyricsSaved } from "../../audio/lyrics-section.js";
import { $audioStemsView, AUDIO_EDIT_INSPECTOR_CSS, AudioEditInspector, AudioInspShow, audioActor, audioInspKey, audioInspOpen, logAudioEdit, logAudioEditMerged, setAudioInspOpen, useAudioInspOpen } from "../../audio/audio-edit-inspector.js";
import { AUDIO_TOOLROW_CSS, AudioToolRow } from "./audio-tool-row.js";
import { TRANSPORT_CSS } from "../../timeline/preview/timeline-transport-bar.js";
import { useValue } from "@hermes/plugin-sdk";
import { rest } from "../../shared/api/runtime.js";
import { AudioStemLanes, audioWaveHeight } from "../../audio/audio-stems.js";
import { AUTOMATION_LANES_CSS, AutomationLanes, AutomationOverlay, useAutomationHeight } from "../../audio/audio-automation-lanes.js";
import { SMAP_CSS } from "../map/song-map-rows.js";
import { AUDIO_USE_CSS, AudioUseInCut, songFileOf, useInCutRefusal, useSongFileInCut } from "../../audio/audio-use-in-cut.js";
import { AUDIO_BOARD2_CSS } from "../../audio/audio-board2.js";
import { AUDIO_UNDO_CSS, AudioUndoButtons, audioUndoKey, clearAudioUndo, mergeAudioUndo, pushAudioUndo, redoAudio, undoAudio } from "../../audio/audio-undo.js";


// ---------------------------------------------------------------------------
// Film Suite Music module (step 4b-2). It renders from the SAME workbench
// instance as the classic Music tab (useShootWorkbench: one per $shootOwner
// lease), so there is one set of music state and exactly one MusicTimeline
// (transport, audio element, bridge publisher and action poller) mounted at a
// time: this view and the classic ShootWorkspaceView are never mounted
// together. The Hermes music bridge keeps its window id, handlers and
// snapshots. Timing-map editing (ghost, inspector, save) stays classic.
// ---------------------------------------------------------------------------
function FilmSuiteMusicView({ wb, suite }) {
  const {
    activeProject, addMusicKeyframe, approvedRoots, chooseMusicTrack, contextEpochRef, contextKey, handleMusicAnalysis,
    handleMusicPeaks, handleMusicSelection, insertMusicTimestamp, loadNeutralMusicMap, mode, musicAnalysis, musicBridgeWindowId,
    musicDirtyDecisionDialog, musicMapDiagnostic, musicMapReason, musicPeaks, musicPlayheadRef, musicSelection,
    musicTimingDraft, musicTrack, status, musicFolderNote, setMusicFolderNote, musicMapIdentity, commitApprovedRoots,
    // Timing-map editing (step 4c part 2): the same state and handlers the classic Music tab passes.
    applyTimingDraftEdit, discardTimingChanges, inspectorSequence, musicEvidence, musicMap, musicMapPreview,
    musicMapRefreshPending, musicPreviewPending, musicSaveBusy, musicSaveConflict, musicTimingRecoveryBusy,
    reloadTimingConflictLatest, retryTimingMapRefresh, reviewTimingConflictLatest, saveTimingChanges, timingSaveOwnership
  } = wb
  const [timingOpen, setTimingOpen] = useState(true)
  // The inspector keeps its text fields in local state seeded from the draft.
  // Discard / Reload latest replace the draft from outside, so they remount it
  // (new key) to re-seed the fields; edits and saves never do.
  const [timingNonce, setTimingNonce] = useState(0)
  const bumpTiming = result => { if (result) setTimingNonce(n => n + 1); return result }
  const timingState = !musicTimingDraft
    ? null
    : musicSaveConflict
      ? 'conflict'
      : musicSaveBusy
        ? 'saving'
        : musicTimingDraft.dirty === true
          ? 'dirty'
          : musicTimingDraft.exists === true
            ? 'saved'
            : 'default'
  const TIMING_STATE_LABEL = { conflict: 'Conflict', saving: 'Saving…', dirty: 'Unsaved changes', saved: 'Saved', default: 'Detected · nothing saved' }
  const timingScope = musicTimingDraft ? (musicTimingDraft.scope === 'project' ? 'Project' : 'No project') : ''
  // fs-inout (E18): a song opened without an analysis is "timed" (time only); "ready" has beats, bars and sections.
  const state = !musicTrack ? 'none' : musicAnalysis ? (musicAnalysis.time_only ? 'timed' : 'ready') : 'selected'
  // Visible only while the Music module is the one on screen; otherwise the
  // same (single) timeline stays mounted hidden, so the bridge keeps
  // publishing an honest "surface not visible" state and playback pauses,
  // exactly as when the classic Music tab is hidden.
  const visible = suite.module === 'music' && suite.visible !== false
  // w3-audio (E15): Create | Edit like Image. Create speaks lines (src/audio); Edit is this song surface, kept mounted
  // (hidden) under Create so the one MusicTimeline, its audio element and bridge never remount.
  const [audioMode, setAudioMode] = useAudioMode()
  const creating = audioMode === 'create'
  // w10-audio (E15 ⑦): "Use in Cut" is the inspector footer's one primary with its source (Mix · IN–OUT / Mix · Whole file).
  // p12-aud item 2 (AUD-025; R3 class C "default source = whole file unless IN/OUT set by the user", as a source monitor
  // with no marks; charter audio maintainer decision 4): the shared workbench presets 0-20 s
  // for Shoot (src/shoot/parts/use-shoot-music-map.js, not this lane's file: OPEN QUESTION). Audio keeps only the range
  // the artist or Hermes set (handles, ruler drag, I/O, typed fields, the bridge's set_selection); none = the whole song.
  const [artistRange, setArtistRange] = useState(null)
  const songSeconds = musicEvidenceDuration(musicAnalysis)
  // p12-aud item 3 (AUD-010): the range is a stored mark of the project (/music/range, per song sha256), saved on every
  // change by hand or Hermes (latest wins, one request in flight) and restored when the song opens.
  const rangeSha = musicAnalysis?.source_sha256 || musicAnalysis?.track_sha256 || null
  const rangeProject = activeProject?.project_id || null
  const rangeSave = useRef({ busy: false, next: null, restored: '' })
  const saveRange = value => {
    if (!rangeProject || !/^[0-9a-f]{64}$/.test(rangeSha || '')) return
    const q = rangeSave.current
    q.next = { project_ref: { project_id: rangeProject }, track_sha256: rangeSha, ...(value ? { start: value.start, end: value.end } : {}) }
    if (q.busy) return
    const pump = () => { const body = q.next; q.next = null; if (!body) { q.busy = false; return } q.busy = true; void rest('/music/range', { method: 'POST', body, timeoutMs: 15_000 }).catch(() => null).then(pump) }
    pump()
  }
  const keepRange = next => {
    const value = next && Number(next.end) > Number(next.start) && !(Number(next.start) <= 1e-6 && Number(next.end) >= songSeconds - 1e-6) ? { start: Number(next.start), end: Number(next.end) } : null
    setArtistRange(value)
    if (rangeSave.current.restored === `${rangeProject}|${rangeSha}`) saveRange(value)
  }
  useEffect(() => { setArtistRange(null) }, [musicTrack])
  useEffect(() => {
    const key = `${rangeProject}|${rangeSha}`
    if (!rangeProject || !/^[0-9a-f]{64}$/.test(rangeSha || '') || rangeSave.current.restored === key) return undefined
    let live = true
    void rest('/music/range/read', { method: 'POST', body: { project_ref: { project_id: rangeProject }, track_sha256: rangeSha }, timeoutMs: 15_000 }).catch(() => null).then(out => {
      if (!live) return
      const r = out && out.ok === true && out.range && Number(out.range.end) > Number(out.range.start) ? { start: Number(out.range.start), end: Number(out.range.end) } : null
      if (r) { setArtistRange(r); handleMusicSelection(r, { restore: true }) }
      rangeSave.current.restored = key
    })
    return () => { live = false }
  }, [rangeProject, rangeSha])
  const songPick = songOf({ trackSha256: musicAnalysis && musicAnalysis.source_sha256, mapId: musicMapIdentity && musicMapIdentity.mapId, seconds: songSeconds, name: basename(musicTrack), selection: artistRange })
  // p12-aud item 1 (AUD-003): without a song map the loaded song still goes to Cut whole (as a sound file on the music role).
  const songFile = songPick.song ? null : songFileOf({ path: musicTrack, seconds: musicEvidenceDuration(musicAnalysis), name: basename(musicTrack), selection: artistRange })
  // p12-audb finding 2: the Cut's route can refuse (bench: "overlap", the song already lies on A1 at 0); the page then
  // stays on Audio and says why, instead of a silent click.
  const [useNote, setUseNote] = useState('')
  useEffect(() => { setUseNote('') }, [musicTrack])
  const useFile = async payload => { setUseNote(''); const r = await useSongFileInCut(activeProject, payload); if (!r || !r.ok) setUseNote(useInCutRefusal(r)) }
  // Effects · <chain>: the applied result is added to Media (a project file), then placed like any sound file.
  const fxResult = useValue($audioEffectsResult)
  const fxForSong = fxResult && fxResult.track === musicTrack ? fxResult : null
  const useEffects = async payload => {
    setUseNote('')
    const added = await fxForSong.toMedia()
    if (!added || !added.ok || !added.path) { setUseNote(`Not placed · ${(added && added.message) || 'The Effects result could not be added to Media'}`); return }
    // Placed in the project whose Media now holds the result.
    const r = await useSongFileInCut(fxForSong.project || activeProject, { ...payload, path: added.path, dryRef: added.dryRef, wetRef: added.added })
    if (!r || !r.ok) setUseNote(useInCutRefusal(r))
  }
  // w17-ainsp item 1 (Tafel 2 D2.s2a footer; DESIGN.md Inspector 6 + Disabled): the footer is always there with a song;
  // without the Cut's hand-over (no project) Use in Cut keeps its place, disabled with its reason in the tooltip.
  const useFoot = musicTrack ? jsx(AudioUseInCut, { song: suite.onUseSongInCut ? songPick.song || songFile : null, why: suite.onUseSongInCut ? songPick.why : 'Not in a project', note: useNote, effects: suite.onUseSongInCut ? fxForSong : null, onUse: payload => payload && payload.effects ? void useEffects(payload) : payload && payload.file ? void useFile(payload) : suite.onUseSongInCut(payload), dragType: SONG_DRAG }, 'use') : null
  const formatMusicClock = s => { const t = Math.max(0, Number(s) || 0); return `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}` }
  const formatMusicSeconds = s => { const t = Math.max(0, Number(s) || 0); return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` }
  const retryMap = () => {
    if (typeof loadNeutralMusicMap === 'function' && musicAnalysis) void loadNeutralMusicMap(musicAnalysis, musicTrack)
  }
  // View layers on the waveform (accents, energy); the agent can set them through the bridge too.
  // w18-aedit item 2 (owner audit 3; board 2a): off by default, reachable in the Lanes menu and for Hermes (set_layers).
  const [layers, setLayers] = useState({ accents: false, energy: false })
  // The Tempo & meter edit is drawn ON the waveform: a dashed grid for the
  // unsaved preview (or your saved timing) and a draggable Bar 1 flag. Its
  // one status lives in the section header; when the map could not be read the
  // timeline's toolbar offers one "Read tempo again" (no second sentence).
  const savedLayer = musicGhostSavedLayer(musicMap)
  const previewLayer = musicGhostDraftLayer(musicMapPreview)
  const savedIsArtist = timingState === 'saved' && savedLayer?.tempo?.grid_source === 'regular_grid'
  const gridLayer = useMemo(() => musicTimingLayer(previewLayer, savedLayer, savedIsArtist), [previewLayer, savedLayer, savedIsArtist])
  const savedBars = useMemo(() => musicLayerTimes(savedLayer?.bars), [savedLayer])
  const automationH = useAutomationHeight()
  // Effects automation snaps to the song's beats: the artist's saved timing when there is one, else the detected beats.
  const fxBeats = useMemo(() => musicLayerTimes((savedIsArtist && savedLayer?.beats?.length ? savedLayer : musicAnalysis)?.beats), [savedIsArtist, savedLayer, musicAnalysis])
  const draftBody = musicTimingDraft?.draftBody || null
  const sequence = useMemo(() => musicLayerTimes(inspectorSequence), [inspectorSequence])
  const firstBar = musicLayerTimes((previewLayer || savedLayer)?.downbeats)[0]
  const barOne = draftBody?.downbeat?.mode === 'anchor' && Number.isFinite(draftBody.downbeat.anchor_seconds) ? draftBody.downbeat.anchor_seconds : Number.isFinite(firstBar) ? firstBar : null
  const moveBarOne = time => {
    if (!draftBody || typeof applyTimingDraftEdit !== 'function') return null
    return applyTimingDraftEdit({ ...draftBody, downbeat: { mode: 'anchor', anchor_seconds: time, confirmed_by_artist: true } })
  }
  // fs-beat S2: one trust value, computed once, shown by the head and the inspector.
  const trust = tempoTrust(musicAnalysis, musicEvidence)
  // fs-music4 S3: grid corrections (x2/3, x3/4, x4/3, x1.5, Beat here, nudge). ONE path for the
  // inspector buttons and the agent's bridge verbs, so both make the identical draft edit (and PUT on Save).
  const currentBpm = () => musicGridCurrentBpm(draftBody, musicTimingTempoCandidates(musicEvidence), musicAnalysis)
  // w17-ainsp item 2: one store for every timing edit. The draft edit is shown at once, saved as soon as its preview
  // is back (setSaveSoon -> saveTimingChanges, the same PUT /music/interpretation as before), and pushed as ONE undo step
  // (a typed BPM or a drag within 900 ms merges into the step it started).
  const putTiming = value => { const done = typeof applyTimingDraftEdit === 'function' ? applyTimingDraftEdit(value) : null; if (done) { setTimingNonce(n => n + 1); setSaveSoon(true) } return done ? { ok: true } : { ok: false, reason: 'music_timing_busy' } }
  const storeTiming = (prev, body, label, by = 'artist', key = 'timing') => {
    setSaveSoon(true)
    if (prev) mergeAudioUndo(key, 900, top => ({ label, undo: top ? top.undo : () => putTiming(prev), redo: () => putTiming(body) }))
    logAudioEdit(label, by)
  }
  const timingEditLabel = (prev, body) => {
    const t = body && body.tempo, m = body && body.meter, d = body && body.downbeat
    if (prev && JSON.stringify(prev.tempo) !== JSON.stringify(t)) return t.mode === 'fixed' && Number.isFinite(t.bpm) ? ['tempo', `Tempo ${Math.round(t.bpm * 10) / 10} BPM`] : ['tempo', `Tempo ${t.mode === 'inherit' ? 'detected' : t.mode === 'no_pulse' ? 'free' : t.mode}`]
    if (prev && JSON.stringify(prev.meter) !== JSON.stringify(m)) return ['meter', m.mode === 'fixed' ? `Meter ${m.numerator}/${m.denominator}` : `Meter ${m.mode === 'inherit' ? 'detected' : m.mode}`]
    if (prev && JSON.stringify(prev.downbeat) !== JSON.stringify(d)) return ['bar1', d.mode === 'anchor' && Number.isFinite(d.anchor_seconds) ? `Bar 1 at ${formatMusicSeconds(d.anchor_seconds)}` : `Bar 1 ${d.mode === 'none' ? 'none' : 'detected'}`]
    return ['timing', 'Timing']
  }
  // w24-rest AUD-066: a lyrics correction is a timing-document edit like Tempo or Meter (one History row, Undo).
  const lyricsEditNow = body => {
    const prev = draftBody
    const next = typeof applyTimingDraftEdit === 'function' ? applyTimingDraftEdit(body) : null
    if (next) storeTiming(prev, body, 'Lyrics', 'artist', 'timing-lyrics')
    return next
  }
  const editTimingNow = body => {
    const prev = draftBody
    const next = typeof applyTimingDraftEdit === 'function' ? applyTimingDraftEdit(body) : null
    if (next) { const [key, label] = timingEditLabel(prev, body); storeTiming(prev, body, label, 'artist', `timing-${key}`) }
    return next
  }
  const gridCorrect = (kind, arg, fromAgent = false) => {
    if (!draftBody || typeof applyTimingDraftEdit !== 'function' || state !== 'ready') return { ok: false, reason: 'music_timing_unavailable' }
    let body = null, at = null
    if (kind === 'factor') body = musicTempoFactorBody(draftBody, currentBpm(), arg)
    else if (kind === 'nudge') body = musicGridNudgeBody(draftBody, currentBpm(), barOne, arg, musicEvidenceDuration(musicAnalysis))
    else if (kind === 'beat_here' || kind === 'bar_one') { const r = musicBeatHereBody(draftBody, currentBpm(), musicPlayheadRef?.current, musicAnalysis); body = r && r.body; at = r && r.at }
    // p13-aud item 2 (AUD-007; R4 Logic time signature hint, maintainer decision 1): the
    // meter select's edit for Hermes, beats per bar 1-32 on the note value already set (else quarter notes).
    else if (kind === 'meter') body = Number.isInteger(arg) && arg >= 1 && arg <= 32 ? { ...draftBody, meter: { mode: 'fixed', numerator: arg, denominator: Number.isInteger(draftBody.meter?.denominator) ? draftBody.meter.denominator : 4, regions: [], confirmed_by_artist: true } } : null
    if (!body) return { ok: false, reason: 'music_grid_out_of_range' }
    // p13-aud bench finding (a real 4:24 song, evidence meter ambiguous): the resolver draws bars only with a meter, so Bar 1
    // alone gave none. Like Serato X (grid at a fixed 4), Bar 1 here also fixes the meter the select shows (the detected
    // candidate, else 4) while the meter is still inherited; the artist changes it in the meter field.
    if (kind === 'bar_one' && body.meter && body.meter.mode === 'inherit') {
      const seen = Number.isInteger(musicAnalysis?.meter?.value) ? musicAnalysis.meter.value : Number.isInteger(musicAnalysis?.meter?.candidates?.[0]?.value) ? musicAnalysis.meter.candidates[0].value : 4
      body = { ...body, meter: { mode: 'fixed', numerator: seen >= 1 && seen <= 32 ? seen : 4, denominator: 4, regions: [], confirmed_by_artist: true } }
    }
    const prev = draftBody
    const next = applyTimingDraftEdit(body)
    if (!next) return { ok: false, reason: 'music_timing_busy' }
    // The inspector seeds its fields from the draft; an agent edit re-seeds it.
    if (fromAgent || kind === 'bar_one') setTimingNonce(n => n + 1)
    // w17-ainsp item 2 (charta audio decision 14; supersedes M-124's "only x1/2 and x2 save at once" and p13-aud's
    // Bar 1 / meter rule): EVERY grid correction, by hand or by Hermes, is stored at once as one undo step, named in
    // the bar's Undo / Redo and in History. Same path for both, so a Hermes edit equals the hand's.
    const factor = kind === 'factor' ? musicTempoFactor(arg) : null
    const label = kind === 'bar_one' ? `Bar 1 at ${formatMusicSeconds(at.time)}` : kind === 'meter' ? `Meter ${body.meter.numerator}/${body.meter.denominator}`
      : kind === 'factor' ? `Tempo ${factor ? factor.label || factor.id : arg} · ${Math.round(Number(body.tempo?.bpm) * 10) / 10} BPM` : kind === 'nudge' ? `Grid ${arg > 0 ? '+' : ''}${arg} ms` : `Beat here at ${formatMusicSeconds(at && at.time)}`
    storeTiming(prev, body, label, fromAgent ? 'hermes' : 'artist', `grid-${kind}`)
    return { ok: true, body, at }
  }
  // fs-music4 S4: this song's markers and hot cues are Timeline markers (kind "music") of the project.
  // Hand markers work before an analysis too: the song is known by its content hash from opening it.
  const markerStore = useMusicMarkers({ projectId: activeProject?.project_id || null, sha: musicAnalysis?.source_sha256 || musicAnalysis?.track_sha256 || null })
  const [jumpBars, setJumpBars] = useState(4)
  // w32-fix5 AUD-151: bars exist once the meter is fixed by the analysis or by the artist (the bridge's meterConfirmed);
  // until then jumps go by beats and the Jump select says beats.
  const meterFixed = (musicAnalysis?.meter?.status === 'fixed' && (musicAnalysis?.downbeats || []).length > 0)
    || (draftBody?.meter?.mode === 'fixed' && Number.isInteger(draftBody.meter.numerator))
  // w4-audio (E15 ② ⑥): the tool column (Select · Range · Marker · Beat here) and the inspector Timing · Stems · History.
  const stemsView = useValue($audioStemsView)
  const [editTool, setEditTool] = useState('select')
  // w17-ainsp item 1: tabs Song · History; shown or hidden (✕, Ctrl+[, the bar button, Hermes' set_inspector).
  const [inspTab, setInspTab] = useState('song')
  const inspOpen = useAudioInspOpen()
  const beatHereWhy = state !== 'ready' ? 'Beat here needs the analysis' : !draftBody ? 'Tempo & meter is not readable' : ''
  const beatHere = () => { const r = gridCorrect('beat_here'); if (r && r.ok) logAudioEdit(`Beat here at ${formatMusicSeconds(r.at)}`) }
  // Lane w24-rest (Audio markers): ONE logged add for the Marker tool, the "+" in the Markers head, the M key and Hermes'
  // add_marker: each writes one History row with its author and one Undo step (Logic / Resolve: a marker is an edit).
  const addMarkerLogged = (time, by = audioActor.current) => markerRef.current.addMarker(time, by).then(r => { if (r && r.ok) { const at = r.marker && Number.isFinite(r.marker.time) ? r.marker.time : time; logAudioEdit(`Marker at ${formatMusicSeconds(at)}`, by); undoableMarker(r.op, at) } return r })
  const markerAt = time => { void addMarkerLogged(time) }
  // w10-audio item 2 (E15 header): Undo / Redo of what Edit does on the song: IN-OUT and markers, one stack.
  const markerRef = useRef(markerStore); markerRef.current = markerStore
  const undoableMarker = (op, time) => { if (op && op.op === 'add_marker') pushAudioUndo({ label: `Marker at ${formatMusicSeconds(time)}`, undo: () => markerRef.current.removeMarker(op.id), redo: () => markerRef.current.restoreMarker(op) }) }
  const selRef = useRef(musicSelection); selRef.current = musicSelection
  const quiet = useRef(false)
  const setSel = next => { quiet.current = true; try { handleMusicSelection(next); keepRange(next) } finally { quiet.current = false } return { ok: true } }
  const onSelection = next => {
    // w25-audio2 item 6: opening a song no longer writes a range, so "no selection" is the whole song (the IN–OUT shown).
    const prev = selRef.current || (songSeconds > 0 ? { start: 0, end: songSeconds } : null)
    if (!quiet.current && prev && next && (Math.abs(prev.start - next.start) > 1e-4 || Math.abs(prev.end - next.end) > 1e-4)) {
      const to = { start: next.start, end: next.end }
      mergeAudioUndo('inout', 900, top => ({ label: `IN–OUT ${formatMusicSeconds(to.start)}–${formatMusicSeconds(to.end)}`, undo: top ? top.undo : (() => setSel({ start: prev.start, end: prev.end })), redo: () => setSel(to) }))
      // Lane w24-rest: the IN–OUT change writes its History row too (one per gesture, like its Undo step), with its author.
      logAudioEditMerged('inout', `IN–OUT ${formatMusicSeconds(to.start)}–${formatMusicSeconds(to.end)}`)
    }
    handleMusicSelection(next)
    keepRange(next)
  }
  useEffect(() => { clearAudioUndo() }, [musicTrack])
  useEffect(() => { $audioOpenSong.set(musicTrack || '') }, [musicTrack])
  // p5d-med item 5: a sound sent from Media (or dropped here) opens through the picker's own commit.
  const openRequest = useValue($audioOpenRequest)
  const openPicked = path => {
    if (!path || path === musicTrack) return
    if (musicTimingWriteFence({ saveInFlight: wb.musicSaveInFlightRef.current !== null }).transitionsBlocked) return
    if (wb.requestMusicDirtyDecision('track', path)) return
    void wb.commitMusicTrackSelection(path)
  }
  useEffect(() => { if (openRequest && openRequest.path) { $audioOpenRequest.set(null); openPicked(openRequest.path) } }, [openRequest && openRequest.n])
  useEffect(() => {
    if (!visible || creating || typeof document === 'undefined') return undefined
    const onKey = event => {
      // w17-ainsp item 1 (AUD-077): Ctrl+[ hides / shows the inspector, as on the Image page.
      if (audioInspKey(event)) { event.preventDefault(); setAudioInspOpen(!audioInspOpen()); return }
      const k = audioUndoKey(event); if (!k) return; event.preventDefault(); void (k === 'undo' ? undoAudio(logAudioEdit) : redoAudio(logAudioEdit)) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visible, creating])
  // Head values of the inspector sections (Tafel 2a: "120 BPM", "4/4", Bar 1 in m:ss.mmm, "4 markers").
  const shownBpm = draftBody?.tempo?.mode === 'fixed' && Number.isFinite(draftBody.tempo.bpm) ? draftBody.tempo.bpm : Number(musicAnalysis?.tempo_global?.bpm)
  const shownMeter = draftBody?.meter?.mode === 'fixed' && Number.isInteger(draftBody.meter.numerator) ? `${draftBody.meter.numerator}/${draftBody.meter.denominator || 4}` : Number.isInteger(musicAnalysis?.meter?.value) ? `${musicAnalysis.meter.value}/4` : ''
  // w17-ainspc item 4 (Tafel 2 D2.s2a Markers head "4 sections" / "none"): the panel's Markers part brings the head value (the rows
  // its list shows on the current segment); this is only the value while no list exists. The mode is read so a segment change
  // renders the head again.
  useMusicMarkerMode()
  const markersHead = musicMarkerHeadValue({ markers: markerStore.markers || [] }, 'marks')
  const inspValues = state === 'ready' && !musicAnalysis?.time_only
    ? { // w18-aedit item 5 (AUD-136): the tempo is read here, once (one decimal; the BPM field shows the value as typed), with the
      // header's old testid, trust word and low-confidence mark "120? BPM" (p13-aud AUD-061).
      tempo: Number.isFinite(shownBpm) && shownBpm > 0 ? (own => { const mark = !own && (trust.word === 'unsure' || trust.word === 'varies') ? '?' : ''; return jsx('span', { className: 'aud-file-tempo', 'data-testid': 'aud-tempo', 'data-own': own ? 'true' : 'false', 'data-trust': own ? 'sure' : trust.word, title: musicTempoTitle(trust, musicAnalysis, own), children: `${Math.round(shownBpm * 10) / 10}${mark} BPM` }) })(draftBody?.tempo?.mode === 'fixed' && Number.isFinite(draftBody.tempo.bpm)) : '', meter: shownMeter, key: (k => (k ? { text: audioKeyText(k), sure: k.sure } : null))(musicKeyFact(musicAnalysis)), barOne: Number.isFinite(barOne) ? formatMusicClock(barOne) : '', markers: markersHead,
      // w24-rest AUD-066: the lyrics (draft or the artist's) and the same edit path as every timing edit (History, Undo, stored).
      ...(draftBody && typeof applyTimingDraftEdit === 'function' ? { lyrics: { body: draftBody, onEdit: lyricsEditNow } } : {}) }
    : { markers: markersHead }
  const smapSections = useValue($smapSections)
  const songPartsNow = useMemo(() => songParts({ map: smapSections && smapSections.source === musicTrack ? smapSections.sections : null, basic: musicAnalysis?.sections, duration: musicEvidenceDuration(musicAnalysis) }), [smapSections, musicTrack, musicAnalysis])
  const timing = {
    tool: editTool,
    // w16-tv item 1 (Tafel 2a; MOVED "Tool column -> tool group in the tool row"): the one tool row above the lanes.
    onTool: setEditTool,
    toolRow: musicTrack ? row => jsx(AudioToolRow, { tool: editTool, onTool: setEditTool, onBeatHere: beatHere, beatHereWhy, ...row }, 'toolrow') : null,
    onMarkerAt: markerAt,
    inspector: parts => inspOpen ? jsx(AudioEditInspector, { tab: inspTab, onTab: setInspTab, parts, track: musicTrack, projectName: activeProject ? activeProject.name || '' : '', projectDir: activeProject ? activeProject.directory || '' : '', values: inspValues, foot: useFoot, onHide: () => setAudioInspOpen(false), projectRef: activeProject && activeProject.project_id ? { project_id: activeProject.project_id } : null }, 'insp') : null,
    // w17-ainsp item 1: what Hermes reads (music.inspector).
    inspectorState: { open: inspOpen, tab: inspTab },
    markers: { ...markerStore, addMarker: addMarkerLogged, jumpBars, setJumpBars, jumpReason: meterFixed ? '' : 'Meter unsure: Ctrl/Alt+←/→ jump by beats', onAdd: () => void addMarkerLogged(musicPlayheadRef?.current ?? 0) },
    trust,
    layers, onLayers: setLayers,
    layer: state === 'ready' ? gridLayer : null,
    pending: musicPreviewPending === true,
    barOne, sequence, onBarOne: draftBody && state === 'ready' && barOne !== null && draftBody.downbeat?.mode !== 'none' ? moveBarOne : null,
    barOneDisabled: musicSaveBusy === true || Boolean(musicSaveConflict),
    timingState,
    unavailable: Boolean(musicMapDiagnostic), reason: musicMapReason || '', onRetry: retryMap,
    onGridCorrect: (kind, arg) => gridCorrect(kind, arg, true),
    // p13-aud item 2: B on the waveform; the bars of the artist's grid (Bar 1 + meter) for the ruler, lines and jumps.
    onBarOneHere: () => gridCorrect('bar_one'),
    // w34-fix item 2 (AUD-155 rest): without the artist's grid the resolved map's bars (meter from the interpretation, e.g.
    // 4/4 on beat120-sample) still number the lane; never the detector's downbeats, which sat on every beat there.
    bars: state === 'ready' && gridLayer && gridLayer.bars.length > 1 ? gridLayer.bars : state === 'ready' && savedBars.length > 1 ? savedBars : null,
    beatsPerBar: draftBody?.meter?.mode === 'fixed' && Number.isInteger(draftBody.meter.numerator) ? draftBody.meter.numerator : null,
    // w18-aedit item 3 (AUD-133): the named parts of this song, one list for band, Markers and the bridge.
    parts: songPartsNow.parts, partsSource: songPartsNow.source,
    // w6-song: the song map rows under the waveform read/start the map of this file with these roots and lyrics.
    songMap: { approvedRoots, projectId: activeProject?.project_id || null },
    // The Effects automation lanes sit under the stems and take their height from the waveform (down to its minimum).
    waveHeight: Math.max(80, audioWaveHeight(stemsView && stemsView.stems ? stemsView.stems.length : 0) - automationH),
    underWave: (stemsView && stemsView.stems && stemsView.stems.length) || automationH > 0 ? v => [stemsView && stemsView.stems && stemsView.stems.length ? jsx(AudioStemLanes, v, 'stems') : null, jsx(AutomationLanes, v, 'automation')] : null,
    overWave: v => jsx(AutomationOverlay, v, 'automation-over')
  }
  // The classic Music tab's ghost + inspector, rendered from the same wb with
  // the same props. Collapsing hides the body (it stays mounted, so the
  // inspector's field text survives); the header always shows the state.
  // M-124: a one-press tempo correction (x1/2, x2) saves itself once Save is possible (preview echoed).
  const [saveSoon, setSaveSoon] = useState(false)
  const saveReady = Boolean(timingSaveOwnership && timingSaveOwnership.eligibility && timingSaveOwnership.eligibility.enabled)
  useEffect(() => {
    if (!saveSoon || !saveReady || typeof saveTimingChanges !== 'function') return
    setSaveSoon(false)
    void Promise.resolve(saveTimingChanges()).then(lyricsSaved)
  }, [saveSoon, saveReady])
  // The header shows the tempo the grid uses: your fixed BPM once set, else the analysis'.
  const headBpm = draftBody && draftBody.tempo && draftBody.tempo.mode === 'fixed' && Number.isFinite(draftBody.tempo.bpm) ? draftBody.tempo.bpm : null
  // w17-ainsp item 2 (Tafel 2 D2.s2a): Tempo, Meter and Bar 1 are three inspector sections, each the same editor on
  // its own part; no Save / Discard bar (every edit is stored at once). The old fmu-timing card with its state chip,
  // scope and Save is gone; its state stays the bridge's music.timing.state.
  const timingProps = musicTimingDraft ? {
            draftBody: musicTimingDraft.draftBody,
            evidence: musicEvidence,
            trust,
            // fs-music5: what "Use detected" means, shown greyed in the fields (Bar 1 s, beats per bar).
            detectedBarOne: draftBody?.downbeat?.mode === 'inherit' && Number.isFinite(barOne) ? barOne : null,
            detectedBeatsPerBar: Number.isInteger(musicAnalysis?.meter?.value) ? musicAnalysis.meter.value : null,
            onGridCorrect: gridCorrect,
            onSaveSoon: () => setSaveSoon(true),
            playheadRef: musicPlayheadRef,
            durationSeconds: musicEvidenceDuration(musicAnalysis),
            sequenceTimes: inspectorSequence,
            onEdit: editTimingNow,
            dirty: musicTimingDraft.dirty === true,
            saveEligibility: timingSaveOwnership.eligibility,
            saveTarget: timingSaveOwnership.target,
            saveBusy: musicSaveBusy,
            saveConflict: musicSaveConflict,
            recoveryBusy: musicTimingRecoveryBusy,
            mapRefreshPending: musicMapRefreshPending,
            onSave: saveTimingChanges,
            onDiscard: () => bumpTiming(discardTimingChanges()),
            onReloadLatest: () => void Promise.resolve(reloadTimingConflictLatest()).then(bumpTiming),
            onReviewLatest: reviewTimingConflictLatest,
            onRetryMapRefresh: retryTimingMapRefresh
          } : null
  const timingPart = which => timingProps ? jsx(MusicTimingInspector, { ...timingProps, which }, `insp-${which}-${musicTimingDraft.trackSha256}-${timingNonce}`) : null
  // The timing state is a value for the screen reader and Hermes (music.timing.state), never a chip (DESIGN.md: no
  // status prose); fmu-timing-state keeps its testid and its role=status.
  const timingStatus = musicTimingDraft ? jsx('span', { className: 'fw-sr', role: 'status', 'data-testid': 'fmu-timing-state', 'data-state': timingState, 'data-pending': musicPreviewPending === true ? 'true' : 'false', children: TIMING_STATE_LABEL[timingState] }, 'state') : null
  const timingSection = musicTimingDraft ? { tempo: jsxs(React.Fragment, { children: [timingStatus, timingPart('tempo')] }), meter: timingPart('meter'), bar1: timingPart('bar1'), state: timingState } : null
  timing.aside = musicTimingDraft && state === 'ready' ? timingSection : null
  const modeSeg = jsx(AudioModeSeg, { mode: audioMode, onMode: setAudioMode }, 'mode')
  return jsx('div', { className: 'fim-host', children: jsxs('div', { className: 'fim fmu has-controls', 'data-testid': 'fmu', 'data-state': state, 'data-mode': audioMode, 'data-track': musicTrack || undefined,
    onDragOver: event => { if (event.dataTransfer && [...(event.dataTransfer.types || [])].includes(SOUND_DRAG)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } },
    onDrop: event => { const path = droppedSoundPath(event.dataTransfer); if (path) { event.preventDefault(); openPicked(path) } },
    children: [
    jsx('style', { children: FIM_CSS + FMU_CSS + AUDIO_TOOLROW_CSS + TRANSPORT_CSS + AUDIO_EDIT_HEAD_CSS + AUDIO_STEMS_CSS + AUTOMATION_LANES_CSS + AUDIO_EDIT_INSPECTOR_CSS + MTI_CSS + AUDIO_USE_CSS + AUDIO_UNDO_CSS + MPRO_CSS + MLAYER_CSS + MUSIC_MARKER_CSS + INOUT_CSS + SMAP_CSS + AUDIO_BOARD2_CSS }, 'css'),
    creating ? jsx('div', { className: 'fmu-create', 'data-testid': 'fmu-create', children: jsx(AudioCreate, { visible, project: activeProject || null, lead: modeSeg }) }, 'create') : null,
    jsxs(PanelHeader, { skin: 'music', className: 'fmu-head', 'aria-label': 'Music track', 'data-testid': 'fmu-controls', hidden: creating, children: [
      musicDirtyDecisionDialog,
      modeSeg,
      musicTrack
        ? jsx(AudioEditHead, { track: musicTrack, seconds: musicEvidenceDuration(musicAnalysis), analysis: musicAnalysis, approvedRoots, bpm: headBpm, tempoTitle: musicTempoTitle(trust, musicAnalysis, headBpm !== null), trust, beatsPerBar: draftBody?.meter?.mode === 'fixed' && Number.isInteger(draftBody.meter.numerator) ? draftBody.meter.numerator : null, fileOnly: true }, 'tr')
        : null, // AUD-055: no song open -> no prose; a song arrives from the Media column (click, drag or Import… there).
      // w33-design GEM-201 point 2: Undo / Redo directly after the document (song) name, as on Image.
      musicTrack ? jsx(AudioUndoButtons, { log: logAudioEdit }, 'undo') : null,
      // R-18 / R-29: no permanent hint line; with no track the one action lives in the empty card.
      // w16-tv item 1 (AUD-060, Tafel 2 MOVED "Change track -> dropped"): another song opens from Media (or a drop).
      jsx('span', { className: 'fmu-grow' }, 'g'),
      musicTrack && !inspOpen ? jsx(AudioInspShow, {}, 'insp-show') : null,
      // w10-audio item 8: no prose; a short note with Undo (takes the folder off the approved folders again).
      musicFolderNote && musicTrack
        ? jsxs('span', { className: 'fmu-folder-note', role: 'status', 'data-testid': 'fmu-folder-note', title: musicFolderNote.root, children: [
            jsx('span', { children: ['Folder added · ', jsx('b', { 'data-user-text': 'folder', children: basename(musicFolderNote.root) || musicFolderNote.root }, 'b')] }, 't'),
            typeof commitApprovedRoots === 'function' ? jsx(ToolbarButton, { type: 'button', className: 'fw-btn fw-btn-ghost', 'data-testid': 'fmu-folder-note-undo', title: 'Take the folder off your folders again', onClick: () => { const root = musicFolderNote.root; setMusicFolderNote(null); void commitApprovedRoots((approvedRoots || []).filter(r => r !== root)) }, children: 'Undo' }, 'u') : null,
            jsx(ToolbarButton, { type: 'button', className: 'fw-btn fw-btn-ghost', 'data-testid': 'fmu-folder-note-ok', 'aria-label': 'Close', title: 'Close', onClick: () => setMusicFolderNote(null), children: 'OK' }, 'ok')
          ] }, 'fnote')
        : null
    ] }),
    jsxs('section', { className: `fmu-main${timing.aside ? ' has-aside' : ''}`, 'data-testid': 'fmu-main', 'data-state': state, 'aria-label': 'Music timeline', hidden: creating, children: [
      jsxs('div', { className: 'fmu-tl', 'data-testid': 'fmu-work', children: [jsx(MusicTimeline, {
        variant: 'pro', source: musicTrack, analysis: musicAnalysis, peaks: musicPeaks, selection: artistRange, approvedRoots,
        onPickTrack: () => void chooseMusicTrack(), onAnalysis: handleMusicAnalysis, onPeaks: handleMusicPeaks, onSelection,
        onInsertTimestamp: insertMusicTimestamp, onAddKeyframe: addMusicKeyframe, surfaceVisible: visible,
        maxGenerationSeconds: mode === 'video_continuation' ? CONTINUATION_MAX_SECONDS : DURATION_MAX, playheadRef: musicPlayheadRef,
        bridgeWindowId: musicBridgeWindowId, bridgeProjectId: activeProject?.project_id || null, bridgeContextKey: contextKey,
        bridgeContextEpoch: String(contextEpochRef.current), activeTab: visible ? 'music' : 'create', workspaceNotice: status, timing
      }, 'tl'),
      // w3-audio (E15 ⑤ ⑧): stems under the waveform (Separate stems, then one lane per stem with S / M).
      musicTrack ? jsx(AudioStems, { track: musicTrack, approvedRoots, project: activeProject || null, visible: visible && !creating, api: $audioStemsApi }, 'stems') : null,
      musicTrack ? jsx(AudioEffects, { track: musicTrack, approvedRoots, project: activeProject || null, seconds: songSeconds || 0, beats: fxBeats, range: artistRange, playheadRef: musicPlayheadRef, beatsPerBar: Number.isInteger(draftBody?.meter?.numerator) ? draftBody.meter.numerator : 4, visible: visible && !creating, api: $audioEffectsApi }, 'effects') : null,
      state === 'none'
        // AUD-055: the empty surface takes a dropped song; no system file picker on the page.
        ? jsx(EmptySurface, { skin: 'music', className: 'fmu-empty', 'data-testid': 'fmu-empty' }, 'empty')
        : null] }, 'work')
    ] }, 'main')
  ] }) })
}

const FMU_CSS = `
.fim.fmu{flex-direction:column;overflow:hidden}
.fmu-create{flex:1 1 auto;min-height:0;min-width:0;display:flex;flex-direction:column}
.fmu-create>.aud{flex:1 1 auto}
.fmu-head[hidden],.fmu-main[hidden]{display:none!important}
/* w16-tv item 1 (Tafel 2a; DESIGN.md Bar): one 36 px row like the Image page's fw-bar, groups by 12 px space. */
.fmu-head{flex:0 0 auto;box-sizing:border-box;display:flex;flex-wrap:nowrap;align-items:center;gap:12px;height:var(--fw-bar-h,2.25rem);padding:0 8px;border-bottom:1px solid var(--fw-line);background:var(--ui-bg-elevated,var(--ui-bg-chrome));font-size:var(--fw-fs,.75rem);overflow:hidden}
.fmu-head>.aud-file{flex:0 1 auto;min-width:0}
.fmu-head .fmu-folder-note .fw-btn{height:var(--fw-ctl-h-sm,1.5rem)}
.fmu-track{margin:0;max-width:34ch;font-size:var(--fw-fs,.75rem);font-weight:600;color:var(--ui-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmu-track.is-none{font-weight:400;color:var(--ui-text-secondary);min-width:130px}
.fmu-folder-note{flex:none;display:inline-flex;align-items:center;gap:6px;margin:0;color:var(--ui-text-secondary);font-size:var(--fw-fs,.75rem);white-space:nowrap}
.fmu-folder-note b{color:var(--ui-text-primary);font-weight:600}
/* w10-audio item 8: AA. Dim notes >= 4.5:1 (disabled controls: ink at 40 %, DESIGN.md Controls "Disabled", w17-pgem GEM-095). */
.fim.fmu .mpro-ov{border-radius:var(--fw-r2,4px)}
.fim.fmu .mpro-markers label,.fim.fmu .mpro-markers label *{font-size:var(--fw-fs,.75rem)!important}
.fim.fmu .mpro-lane-empty,.fim.fmu .mpro-note:not(.is-warn){color:var(--ui-text-secondary)}
.fmu-grow{flex:1 1 auto}
.fmu .fim-btn{height:28px;padding:0 10px;font-size:var(--fw-fs,.75rem)}
/* r128ui (the Audio page's padding bands; DESIGN.md Page skeleton, decision 5 "No gutter"): the work sits flush like
   Cut: no padding around it, it starts at the Media column's 1 px line, under the bar, ends at the inspector's line and on
   the suite bar. The rows keep their own insets (tool row and transport 0 8px, as Cut's .tlv-tools / .tlt). */
.fmu-main{position:relative;flex:1 1 auto;min-width:0;min-height:0;overflow-y:auto;padding:0;color:var(--ui-text-secondary)}
.fmu-tl{display:flex;flex-direction:column;gap:12px}
/* R-14: the waveform is the sticky work surface; Tempo & meter is an inspector
   column beside it (<= 340 px) at full size and below it in the split pane.
   Full size: two scrollers (work column, inspector), the module never scrolls. */
.fmu-main.has-aside{overflow:hidden;display:flex;flex-direction:column}
.fmu-main.has-aside>.fmu-tl{max-width:none;width:100%;margin:0;flex:1 1 auto;min-height:0}
.fmu-main.has-aside .mpro-root{flex:1 1 auto;min-height:0}
.mpro.has-aside{flex:1 1 auto;min-height:0;flex-direction:row;align-items:stretch;gap:12px}
.mpro-col{display:flex;flex-direction:column;gap:10px;min-width:0}
.mpro.has-aside>.mpro-col{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain}
.mpro-aside{flex:0 0 340px;width:340px;min-width:0;min-height:0;background:var(--ui-bg-elevated,var(--ui-bg-chrome));overflow-y:auto;overscroll-behavior:contain;display:flex;flex-direction:column}
.mpro-aside>.fmu-timing{flex:0 0 auto}
.fim.fmu .mpro-aside .fmu-timing-body [data-testid=timing-save-bar]{bottom:0!important;padding-bottom:8px!important}
.fmu-main .mpro-tl{position:sticky;top:0;z-index:6}
.mpro-root{display:flex;flex-direction:column;gap:10px;outline:none}
/* r128ui: the region's keyboard focus ring is drawn inside it (flush edges and overflow:hidden would cut an outer one). */
.mpro-root:focus-visible{outline:2px solid var(--ui-accent);outline-offset:-2px}
/* r128ui (one line per edge, like Cut): where the work touches a neighbour's own 1 px line, the work draws none of its
   own on that side. Left: the track heads start at the Media column's line (Cut's .tlv-heads: border-right only), so
   no left border and no rounded corner there. Bottom (wide): the transport ends on the suite bar's line. Right (docked
   inspector): the lanes end at the inspector's line, square; the overview keeps its 8 px inset from it (row inset, as
   the tool row's 0 8px), so its view window never draws a line beside the inspector's. Audio page only: the song map
   views keep their frames. */
.fim.fmu .mpro.is-audio .mpro-trk>.mpro-hd,.fim.fmu .mpro.is-audio .mpro-stage>.mpro-hd{border-left:0}
.fim.fmu .mpro.is-audio .mpro-trk.is-ruler>.mpro-hd{border-top-left-radius:0}
.fim.fmu .mpro.is-audio .atl{border-bottom:0}
.fim.fmu[data-aei=docked] .mpro.is-audio .mpro-tl{border-right:0;border-radius:0}
.fim.fmu[data-aei=docked] .mpro.is-audio .mpro-ov{margin-right:8px}
.mpro-err{margin:0;padding:8px;color:var(--ui-red,#e75e78);font-size:var(--fw-fs,.75rem)}
.mpro-wait{display:flex;align-items:center;gap:12px;padding:14px 8px;color:var(--ui-text-secondary);font-size:var(--fw-fs,.75rem)}
.fmu-timing{border:1px solid var(--fw-line);border-radius:8px;background:var(--ui-bg-elevated,var(--ui-bg-chrome));display:flex;flex-direction:column;min-width:0}
.fmu-timing-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:8px 12px}
.fmu-timing-toggle{display:inline-flex;align-items:center;height:28px;padding:0 8px;border:0;border-radius:4px;background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);font-weight:600;cursor:pointer}
.fmu-timing-toggle:hover,.fmu-timing-toggle.is-ghost:hover:not(:disabled){background:var(--fw-track)}
.fmu-timing-badge{display:inline-flex;align-items:center;height:22px;padding:0 8px;border:1px solid var(--fw-line-strong);border-radius:11px;font-size:var(--fw-fs,.75rem);color:var(--ui-text-secondary)}
.fmu-timing-badge.is-dirty{color:var(--ui-text-primary);border-color:var(--ui-text-secondary)}
.fmu-timing-badge.is-conflict{color:var(--ui-red,#e75e78);border-color:var(--ui-red,#e75e78)}
.fmu-timing-scope{font-size:var(--fw-fs,.75rem);color:var(--ui-text-secondary)}
.fmu-timing-body{display:flex;flex-direction:column;gap:8px;padding:4px 12px 12px;min-width:0}
.fmu-timing-body[hidden]{display:none}
.fim.fmu .fmu-timing :is(button,input,p,span,label,div,h3){font-size:var(--fw-fs,.75rem)!important;line-height:1.45}
.fim.fmu .fmu-timing p{margin:0}
.fim.fmu .fmu-timing-body button{min-height:28px}
.fim.fmu .fmu-timing-body input{height:28px;max-width:240px}
.fim.fmu .fmu-timing-body label{display:flex;flex-direction:column;gap:2px;max-width:240px}
.fim.fmu .fmu-timing-body [aria-label="Timing inspector"]>button{align-self:flex-start}
.fim.fmu .fmu-timing-body [data-testid=timing-save-bar]{margin-top:4px;bottom:-12px!important;padding-bottom:20px!important}
.fim.fmu .fmu-timing-body [data-testid=timing-save-bar] button[data-primary=true]:not(:disabled){background:var(--ui-accent)!important;border:1px solid var(--ui-accent)!important;color:#141618!important;font-weight:600!important}
/* R-15: selection is neutral (raised fill + light border + weight), never the primary's gold. */
.fim.fmu .fmu-timing-body button[aria-pressed=true]{background:var(--fw-s3,#212124)!important;border:1px solid color-mix(in srgb,#fff 46%,transparent)!important;color:var(--ui-text-primary)!important;font-weight:600!important}
.fim.fmu .fmu-timing-body button[aria-pressed=false]{border:1px solid var(--fw-line)}
/* R-16: pro density. Related numbers share a row; fields are sized to their content. */
.fim.fmu .mti-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.fim.fmu .mti-seg{display:flex;flex-wrap:wrap;gap:2px}
.fim.fmu .mti-seg>button{min-height:28px;padding:0 8px;border-radius:3px}
.fim.fmu .fmu-timing-body label.mti-field{flex-direction:row;align-items:center;gap:6px;max-width:none}
.fim.fmu .mti-label{color:var(--ui-text-secondary);cursor:default;user-select:none;white-space:nowrap}
.fim.fmu .fmu-timing-body input.mti-num{width:8ch!important;min-width:0;max-width:96px;padding:0 6px;font-variant-numeric:tabular-nums}
.fim.fmu .mti-select{height:28px;padding:0 4px;border:1px solid var(--fw-line-strong);border-radius:3px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);font-variant-numeric:tabular-nums}
.fim.fmu .mti-slash,.fim.fmu .mti-unit{color:var(--ui-text-secondary)}
/* fs-music5: a detected value shown in a field is greyed (as the BPM placeholder), not yours until edited. */
.fim.fmu .mti-select.is-detected{color:var(--ui-text-secondary)}
.fim.fmu .fmu-timing-body button.mti-icon{min-width:32px;padding:0 6px;font-variant-numeric:tabular-nums}
.fim.fmu .fmu-timing-body button.mti-detected{display:inline-flex;align-items:center;gap:8px;align-self:flex-start;padding:0 8px}
.fim.fmu .mti-unsure{color:var(--ui-text-primary);text-decoration:underline dotted;text-underline-offset:3px}
.fim.fmu .mti-sure,.fim.fmu .mti-dot{color:var(--ui-text-secondary)}
.fim.fmu .fmu-timing-body button.mti-reset{margin-left:auto}
.fim.fmu .mti>div:has(>span.font-medium):not(:first-child){margin-top:8px}
/* r128ui: the empty page's well fills the work flush; its dashed drop frame is drawn 8 px inside it (like the Media
   column's Import box), so it never doubles the Media column's or the bars' 1 px lines. */
.fmu-empty{position:relative;border:0;padding:20px 24px;display:flex;flex-direction:column;gap:6px;min-height:160px;justify-content:center}
/* No track yet: the timeline's place is the empty card, filling the module
   (no dead band under a short card, at any size). */
.fmu-main[data-state=none] .fmu-tl{min-height:100%;gap:0}
.fmu-empty::before{content:'';position:absolute;inset:8px;border:1px dashed var(--fw-line-strong);border-radius:8px;pointer-events:none}
.fmu-main[data-state=none] .fmu-empty{flex:1 1 auto;align-items:center;text-align:center}
.fmu-empty h2{margin:0;font-size:var(--fw-fs-title,.875rem);font-weight:600;color:var(--ui-text-primary)}
.fmu-empty .fmu-empty-choose{align-self:center;height:32px!important;padding:0 14px!important}
@container fim (max-width: 899px){
  .fim.fmu{overflow-y:auto}
  .fmu-main{overflow:visible;flex:0 0 auto}
  /* Split pane: one scroller (the module); the work column dissolves so the
     sticky waveform's container also holds the inspector under the transport. */
  .fmu-main.has-aside{overflow:visible;flex:0 0 auto}
  .fmu-main.has-aside .mpro-root{flex:0 0 auto}
  .mpro.has-aside{flex-direction:column;gap:10px}
  .mpro.has-aside>.mpro-col{display:contents}
  .mpro.has-aside .mpro-events{order:2}
  /* r128ui: the stacked inspector's box starts on the transport's bottom line (no band between the work and it); its
     content keeps the 10 px it had as its own top inset, so no section rule lands just above the sticky footer. */
  .mpro-aside{order:1;flex:0 0 auto;width:auto;overflow:visible}
  .mpro.has-aside>.mpro-aside{margin-top:calc(-1 * var(--mp-col-gap,10px));padding-top:var(--mp-col-gap,10px)}
  /* below 900 px the inspector follows the transport: the transport's bottom line is the one line between them */
  .fim.fmu .mpro.is-audio .atl{border-bottom:1px solid var(--fw-line)}
  .fmu-main[data-state=none]{flex:1 1 auto;display:flex;flex-direction:column}
  .fmu-main[data-state=none] .fmu-tl{flex:1 1 auto;width:100%}
  .fmu-head{padding:0 6px;gap:8px}
  .fmu-track{max-width:20ch}
  .fmu-main{padding:0}
  .fim.fmu .fmu-timing-body [data-testid=timing-save-bar]{bottom:0!important;padding-bottom:8px!important}
}
`

export { FMU_CSS, FilmSuiteMusicView };
