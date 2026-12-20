'use strict'
// Execute the entire candidate module, original or bundled; no source-text assertions.
// Retired: the loader/lexer, replaceInFunction, source-spelling mutant bank and
// bounded-self-probe-timeouts. Those tested source extraction/child-process controls,
// which no longer exist. All 89 product contracts and their behavior cases remain.
// Wiring contracts are additionally exercised by the integration scenarios below.
const assert = require('assert')
const path = require('path')
const { createSandbox } = require('./lib/sandbox.cjs')
const { createDispatcher } = require('./lib/dispatcher.cjs')
const targetArgument = process.argv[2]
if (!targetArgument) {
  console.error('usage: node checks/music-map-phase3.cjs <target-plugin.js>')
  process.exit(2)
}
const target = path.resolve(targetArgument)
const candidate = createSandbox(target)
// Child component identities come from the evaluated module, never function names.
const SESSION_BOOTSTRAP_ROUTE = '/projects/image-producer/session'
const sessionBootstrapLedger = { registers: 0, calls: [] }
function sandbox(context, registerCtx) {
  const originalJsx = context.jsx
  const replacements = new Map()
  const jsx = (type, props, key) => originalJsx(replacements.get(type) || type, props, key)
  // w39-p4-fix: a harness may hand the plugin the SDK folder door (ctx.files) as context.sdkFiles; register() gives it to
  // the product's sdk-doors leaf, which the Audio playback fallback reads through (readGrantedDataUrl).
  const given = registerCtx || { rest: context.rest || (async () => ({})), storage: { get: () => null, set: () => {} }, registerMany() {}, ...(context.sdkFiles ? { files: context.sdkFiles } : {}) }
  // Changed by w39-regress: since 98c33043 ("Bootstrap verified Desktop session for agent image calls") the plugin's
  // register() sends one body-less POST /projects/image-producer/session (the host-verified Desktop bootstrap; it
  // returns no identifier and reads nothing). Every harness mount registers the plugin, so that one call is taken
  // out of each harness's own call list here and pinned on its own at the end of the run: exactly one per register,
  // POST, no body (sessionBootstrapLedger). Every Music/Shoot call list stays exactly as strict as before.
  const innerRest = given.rest
  const registered = { ...given, rest: (route, options) => {
    if (route !== SESSION_BOOTSTRAP_ROUTE) return innerRest(route, options)
    sessionBootstrapLedger.calls.push(JSON.parse(JSON.stringify(options === undefined ? null : options)))
    return Promise.resolve({ ok: true })
  } }
  sessionBootstrapLedger.registers += 1
  const instance = candidate({ ...context, jsx, jsxs: jsx }, registered)
  for (const [name, value] of Object.entries(instance.hooks)) {
    if (typeof value === 'function' && typeof context[name] === 'function') replacements.set(value, context[name])
  }
  return instance
}
const hooks = candidate({}).hooks
const loadFunction = name => {
  assert.strictEqual(typeof hooks[name], 'function', `missing runtime hook ${name}`)
  return hooks[name]
}
const {
  MUSIC_TIMING_BEAT_UNIT_LABELS,
  MUSIC_TIMING_DOWNBEAT_MODES,
  MUSIC_TIMING_METER_MODES,
  MUSIC_TIMING_PREVIEW_DEBOUNCE_MS,
  MUSIC_TIMING_TEMPO_MODES,
  basename,
  drawMusicEnvelope,
  fetchMusicEvidence,
  fetchMusicTimingDraft,
  formatMusicTime,
  isUrl,
  mediaStreamUrl,
  musicEventTime,
  musicEventsInRange,
  musicEvidenceDuration,
  musicGhostDraftLayer,
  musicGhostGridEvents,
  musicGhostGridLabel,
  musicGhostPreviewLabel,
  musicGhostPreviewShouldCommit,
  musicGhostRefreshLabel,
  musicGhostSavedLabel,
  musicGhostSavedLayer,
  musicLengthBounds,
  musicNormalizeSelection,
  musicObservePhysical,
  musicSeekLogical,
  musicSelectionMutation,
  musicSnapEvents,
  musicTimeRulerTicks,
  musicTimingAddMeterRegion,
  musicTimingAdoptSaveSuccess,
  musicTimingBeatUnitChoices,
  musicTimingCanonicalBody,
  musicTimingCanonicalSongTime,
  musicTimingConflictFromSaveError,
  musicTimingDefaultBody,
  musicTimingDetectedAnchorError,
  musicTimingDiscardDraft,
  musicTimingDraftFingerprint,
  musicTimingDraftValidity,
  musicTimingEditDraft,
  musicTimingEditMeterRegion,
  musicTimingFixedMeterLabel,
  musicTimingHalfDoubleBpm,
  musicTimingInitialDraft,
  musicTimingMapRefreshPendingLabel,
  musicTimingMeterEvidenceStatement,
  musicTimingNewMeterRegionId,
  musicTimingParseBpm,
  musicTimingPostSaveResolveRequest,
  musicTimingPreviewDispatch,
  musicTimingPreviewRequest,
  musicTimingPreviewSchedule,
  musicTimingPreviewShouldCommit,
  musicTimingReadShouldCommit,
  musicTimingReapplyLatest,
  musicTimingRemoveMeterRegion,
  musicTimingResolveRetryRequest,
  musicTimingSaveEligibility,
  musicTimingSaveRequest,
  musicTimingSaveShouldCommit,
  musicTimingSaveTarget,
  musicTimingSequenceTimes,
  musicTimingSnapAnnouncement,
  musicTimingSnapToSequence,
  musicTimingStableBytes,
  musicTimingTempoCandidates,
  musicTimingWriteFence,
  musicTransportContinuePlayback,
  musicTransportErrorMessage,
  musicTransportKeyboardAction,
  musicTransportKeyboardStep,
  musicTransportMediaOut,
  musicTransportOverviewStep,
  musicTransportOwnsSource,
  musicTransportPlayAttempt,
  musicTransportPlayPlan,
  musicTransportPlaybackStep,
  musicTransportRafStep,
  musicTransportRevealPlayhead,
  musicTransportScrubTransition,
  musicTransportSelectionEdit,
  musicTransportSelectionSnapshot,
  musicTransportSourceWiring,
  musicTransportTransition,
  musicTransportViewportFollow,
  musicTransportVisibilityTransition,
  nearestMusicSnap,
  parseMusicTime
} = hooks
assert.strictEqual(hooks.MUSIC_TIMING_BPM_MIN, 20)
assert.strictEqual(hooks.MUSIC_TIMING_BPM_MAX, 400)
assert.deepStrictEqual(Array.from(MUSIC_TIMING_TEMPO_MODES, entry => entry.mode), ['inherit', 'fixed', 'variable', 'no_pulse'])
assert.deepStrictEqual(Array.from(MUSIC_TIMING_METER_MODES, entry => entry.mode), ['inherit', 'fixed', 'mixed', 'none'])
assert.deepStrictEqual(Array.from(MUSIC_TIMING_DOWNBEAT_MODES, entry => entry.mode), ['inherit', 'anchor', 'none'])

// Workbench integration fixture. The complete real hook runs with fake host I/O.
function mountShootWorkbench(options = {}) {
  const d = createDispatcher()
  const calls = [], memory = {}, session = new Map(), timers = new Map()
  let clock = 1000, timerId = 0, wb
  const fakeSetTimeout = (callback, delay = 0) => { const id = ++timerId; timers.set(id, { callback, due: clock + delay, delay }); return id }
  const element = (type, props, key) => ({ type, props: { ...props, ...(key === undefined ? {} : { key }) } })
  const ctx = {
    ...d, jsx: element, jsxs: element, React: { Fragment: 'fragment' },
    Date: class extends Date { static now() { return clock } },
    setTimeout: fakeSetTimeout, clearTimeout: id => timers.delete(id),
    setInterval: () => ++timerId, clearInterval() {},
    requestAnimationFrame: () => ++timerId, cancelAnimationFrame() {},
    document: { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} },
    window: { devicePixelRatio: 1, hermesDesktop: options.bridge || null, addEventListener() {}, removeEventListener() {}, setTimeout: fakeSetTimeout, clearTimeout: id => timers.delete(id) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: k => session.get(k) || null, setItem: (k,v) => session.set(k,v), removeItem: k => session.delete(k) }
  }
  ctx.window.sessionStorage = ctx.sessionStorage
  ctx.window.localStorage = ctx.localStorage
  const rest = async (route, args) => {
    calls.push({ route, args: JSON.parse(JSON.stringify(args || {})) })
    if (options.rest) { const result = options.rest(route, args); if (result !== undefined) return result }
    if (route.includes('catalog')) return { targets: [] }
    return {}
  }
  // w39-p4-fix: the host's OS door (ctx.os, e.g. pickOpenPath) reaches the product through register(), as on the host.
  const instance = sandbox(ctx, { rest, storage: { get: (k,f) => k in memory ? memory[k] : f, set: (k,v) => { memory[k]=v } }, registerMany() {}, ...(options.os ? { os: options.os } : {}) })
  const render = () => {
    for (let i=0; i<10; i++) { wb = d.run(options.parent ? instance.hooks.ShootPane : instance.hooks.useShootWorkbench, options.props || {}); if (!d.dirty) return wb }
    throw new Error('workbench failed to settle')
  }
  render()
  return {
    get wb() { return wb }, hooks: instance.hooks, calls, memory, session, timers, render,
    view: () => instance.hooks.ShootWorkspaceView({ wb }),
    pane: () => d.run(instance.hooks.ShootPane),
    advance(ms) { clock += ms; for (const [id,t] of [...timers]) if (t.due <= clock) { timers.delete(id); t.callback() } },
    unmount: () => d.unmount()
  }
}

// Observable wiring checks replace source-spelling constraints. Pure-helper cases
// above remain unchanged; these prove that the real components/owner use them.
class WiringAudio {
  constructor() { this.currentTime = 2; this.duration = 20; this.paused = true; this.listeners = new Map(); this.playCalls = 0; this.pauseCalls = 0; this.loads = 0 }
  addEventListener(k,fn) { this.listeners.set(k,fn) }
  removeEventListener(k,fn) { if (this.listeners.get(k) === fn) this.listeners.delete(k) }
  dispatch(k) { this.listeners.get(k)?.() }
  load() { this.loads += 1 }
  pause() { this.paused = true; this.pauseCalls += 1; this.dispatch('pause') }
  play() { this.paused = false; this.playCalls += 1; this.dispatch('play'); return Promise.resolve() }
}
function wiringTimeline() {
  const audio = new WiringAudio(), playheadRef = { current: null }, selections = []
  const props = { source: 'C:/private/wiring.wav', analysis: { proxy_path: 'proxy/wiring.wav', decoded_audio: { duration_seconds: 20 }, beats: [], downbeats: [], sections: [], accents: [] }, peaks: { peaks: [], buckets_per_sec: 1 }, selection: { start: 2, end: 8 }, audio, approvedRoots: [], playheadRef, onSelection: s => selections.push(s), onPickTrack() {}, onAnalysis() {}, onPeaks() {}, onInsertTimestamp() {}, onAddKeyframe() {} }
  const h = mountMusicTimeline(props)
  audio.dispatch('loadedmetadata'); audio.dispatch('canplay'); h.render()
  return { h, audio, props, playheadRef, selections }
}
function verifyTransportSurface() {
  const { h, audio, props, playheadRef } = wiringTimeline()
  const nodes = flattenRendered(h.tree())
  const media = nodes.filter(n => n.type === 'audio')
  assert.strictEqual(media.length, 1, 'custom transport must own one audio element')
  assert.ok(!media[0].props.controls, 'native audio controls must not be offered')
  assert.strictEqual(media[0].props.preload, 'metadata')
  const control = label => flattenRendered(h.tree()).find(n => n.props?.['aria-label'] === label)
  assert.ok(control('Music playback'), 'playback group must be accessible')
  const play = control('Play selection'); assert.ok(play)
  assert.strictEqual(Boolean(play.props['aria-pressed']), false)
  assert.ok(control('Loop selection')); assert.ok(flattenRendered(h.tree()).find(n => n.props?.children === 'Reveal playhead'))
  play.props.onClick(); h.render()
  assert.strictEqual(audio.playCalls, 1)
  const pause = control('Pause selection'); assert.ok(pause)
  assert.strictEqual(pause.props['aria-pressed'], true)
  const loads = audio.loads, pauseCalls = audio.pauseCalls
  props.selection = { start: 2, end: 8 }; h.render()
  assert.strictEqual(audio.loads, loads, 'equivalent selection rerender must not reload audio')
  assert.strictEqual(audio.pauseCalls, pauseCalls, 'equivalent selection rerender must not reset playing')
  assert.strictEqual(h.slots[5].value.playing, true)
  control('Playhead').props.onKeyDown({ key: 'ArrowRight', shiftKey: false, preventDefault() {} }); h.render()
  assert.strictEqual(playheadRef.current, h.slots[5].value.logicalTransportTime, 'timeline must publish its actual playhead')
  for (const tagName of ['INPUT','TEXTAREA','SELECT','BUTTON']) {
    const before = audio.playCalls
    control('Music timeline').props.onKeyDown({ key: ' ', target: { tagName }, preventDefault() { throw new Error('editable keyboard event consumed') } })
    assert.strictEqual(audio.playCalls, before, 'editable targets must not toggle playback')
  }
  h.unmount()
}
function verifyOverviewSurface() {
  const centers = [], props = { duration: 20, peaks: [], bucketsPerSecond: 1, viewStart: 2, viewEnd: 8, playhead: 12, selection: { start: 0, end: 20 }, onViewCenter: v => centers.push(v) }
  const h = mountMusicWaveform(props, 'MusicOverview')
  let slider = flattenRendered(h.tree()).find(n => n.props?.['aria-label'] === 'Visible range')
  assert.ok(slider); assert.strictEqual(slider.props.role, 'slider'); assert.strictEqual(slider.props.tabIndex, 0)
  assert.strictEqual(slider.props['aria-valuenow'], 5)
  slider.props.onKeyDown({ key: 'ArrowRight', shiftKey: false, preventDefault() {} })
  assert.strictEqual(centers[0], musicTransportOverviewStep(5, 'ArrowRight', false, 6, 20))
  assert.strictEqual(h.drawingContext.fillTextCalls.length, 0, 'overview must not draw the detail time ruler')
  assert.ok(h.drawingContext.moveToCalls.some(([x,y]) => x === 60 && y === 0), 'overview must draw the playhead rather than the selected range')
  props.selection = { start: 3, end: 4 }; h.render()
  slider = flattenRendered(h.tree()).find(n => n.props?.['aria-label'] === 'Visible range')
  assert.strictEqual(slider.props['aria-valuenow'], 5, 'overview viewport must be independent of selection')
  h.unmount()
  const t = wiringTimeline()
  const overview = flattenRendered(t.h.tree()).find(n => n.props?.onViewCenter)
  assert.ok(overview)
  overview.props.onViewCenter(15); t.h.render()
  const manualStart = t.h.waveform().viewStart
  t.audio.currentTime = 3; t.audio.dispatch('timeupdate'); t.h.render()
  assert.strictEqual(t.h.waveform().viewStart, manualStart, 'manual overview move must suspend following')
  const reveal = flattenRendered(t.h.tree()).find(n => n.props?.children === 'Reveal playhead')
  reveal.props.onClick(); t.h.render()
  assert.ok(t.h.waveform().viewStart <= 3 && t.h.waveform().viewEnd >= 3, 'Reveal playhead must bring the clock back into view')
  t.h.unmount()
}
const detached = value => JSON.parse(JSON.stringify(value))
const flushWiring = async () => { for (let i=0;i<4;i++) await new Promise(resolve => setImmediate(resolve)) }
const TRACK = 'a'.repeat(64), EVIDENCE = 'b'.repeat(64)
const fixedWiringBody = bpm => ({ ...detached(musicTimingDefaultBody()), tempo: { mode: 'fixed', selected_candidate_id: null, bpm, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true } })
function setWiringDraft(h, dirty = false, scope = 'scratch') {
  let draft = h.hooks.musicTimingInitialDraft({ exists: false }, { trackSha256: TRACK, evidenceId: EVIDENCE, scope, epoch: h.wb.contextEpochRef.current })
  if (dirty) draft = h.hooks.musicTimingEditDraft(draft, fixedWiringBody(120))
  h.wb.musicTimingDraftRef.current = draft; h.wb.setMusicTimingDraft(draft); h.wb.setMusicTrack('C:/old/track.wav'); h.render()
  return draft
}
function assertViewBindings(h) {
  const wb = h.wb, nodes = flattenRendered(h.view())
  const child = name => nodes.find(n => n.type === h.hooks[name])?.props
  const timeline = child('MusicTimeline'), ghost = child('MusicGhost'), inspector = child('MusicTimingInspector')
  assert.ok(timeline && ghost && inspector, 'real workspace must render transport, Ghost and inspector')
  assert.strictEqual(timeline.surfaceVisible, wb.tab === 'music')
  assert.strictEqual(timeline.playheadRef, wb.musicPlayheadRef)
  assert.strictEqual(timeline.onAnalysis, wb.handleMusicAnalysis)
  assert.strictEqual(timeline.onSelection, wb.handleMusicSelection)
  assert.strictEqual(ghost.saved, wb.musicMap); assert.strictEqual(ghost.preview, wb.musicMapPreview)
  assert.strictEqual(ghost.previewPending, wb.musicPreviewPending); assert.strictEqual(ghost.draftBody, wb.musicTimingDraft.draftBody)
  assert.deepStrictEqual(Object.keys(ghost).sort(), ['draftBody','preview','previewPending','saved'], 'Ghost receives no path/host I/O props')
  for (const [prop,key] of Object.entries({ evidence: 'musicEvidence', playheadRef: 'musicPlayheadRef', sequenceTimes: 'inspectorSequence', onEdit: 'applyTimingDraftEdit', onSave: 'saveTimingChanges', onDiscard: 'discardTimingChanges', onReloadLatest: 'reloadTimingConflictLatest', onReviewLatest: 'reviewTimingConflictLatest', onRetryMapRefresh: 'retryTimingMapRefresh' })) assert.strictEqual(inspector[prop], wb[key], `${prop}: real inspector owner binding`)
  assert.strictEqual(inspector.saveEligibility, wb.timingSaveOwnership.eligibility)
  assert.strictEqual(inspector.saveTarget, wb.timingSaveOwnership.target)
  wb.setTab('music'); h.render()
  assert.strictEqual(flattenRendered(h.view()).find(n=>n.type===h.hooks.MusicTimeline).props.surfaceVisible, true)
  wb.setTab('create'); h.render()
  assert.strictEqual(flattenRendered(h.view()).find(n=>n.type===h.hooks.MusicTimeline).props.surfaceVisible, false)
}
async function verifyWorkbenchReadsAndPreviews() {
  let readResult = { ok: true, exists: false }, previewResult, holdRead = null, holdEvidence = null
  const saved = { map_id: 'c'.repeat(64), interpretation: { scope: { kind: 'default' }, revision: 0 }, beats: [1,2,3] }
  const h = mountShootWorkbench({ rest: (route,args) => {
    if (route === '/music/evidence/import-v6') return { ok: true, evidence_id: EVIDENCE }
    if (route === '/music/map/resolve') return { ok: true, map: saved }
    if (route === '/music/evidence/read') return holdEvidence || { ok: true, evidence: inspectorEvidence }
    if (route === '/music/interpretation/read') return holdRead || readResult
    if (route === '/music/map/preview') return previewResult || { ok: true, preview: { track_sha256: TRACK, evidence_id: EVIDENCE, beats: [4,5], tempo: { grid_source: 'regular_grid' } } }
  } })
  h.wb.setMusicTrack('C:/old/track.wav'); h.render(); h.calls.length=0
  const analysis = { source_sha256: TRACK, decoded_audio: { duration_seconds: 20 } }
  await h.wb.loadNeutralMusicMap(analysis, h.wb.musicTrack); h.render()
  assert.deepStrictEqual(h.calls.map(c=>c.route), ['/music/evidence/import-v6','/music/map/resolve','/music/evidence/read','/music/interpretation/read'], 'initial owner read must neither preview, analyze nor write')
  assert.strictEqual(h.wb.musicMap, saved); assert.strictEqual(h.wb.musicEvidence, inspectorEvidence)
  assert.strictEqual(h.wb.musicTimingDraft.dirty, false); assert.strictEqual(h.wb.musicTimingDraft.generation, 0)
  assert.strictEqual(h.wb.musicMapPreview, null); assert.deepStrictEqual(detached(h.wb.inspectorSequence), [1,2,3])
  assertViewBindings(h)
  h.calls.length=0
  const changed = h.wb.applyTimingDraftEdit(fixedWiringBody(120)); h.render()
  assert.strictEqual(changed.generation, 1); assert.strictEqual(h.wb.musicTimingDraft.dirty, true)
  h.advance(119); await flushWiring()
  assert.strictEqual(h.calls.filter(c=>c.route==='/music/map/preview').length,0, 'real owner must retain the trailing 120ms debounce')
  h.advance(1); await flushWiring(); h.render()
  const request=h.calls.find(c=>c.route==='/music/map/preview')
  assert.ok(request, 'real owner must dispatch the read-only preview route')
  assert.deepStrictEqual(request.args.body, { track_sha256: TRACK, evidence_id: EVIDENCE, value: detached(changed.draftBody) })
  assert.strictEqual(request.args.method,'POST')
  assert.strictEqual(h.wb.musicMap, saved, 'preview must never replace the persisted map')
  const lastPreview = h.wb.musicMapPreview
  assert.ok(lastPreview); assert.deepStrictEqual(detached(h.wb.inspectorSequence), [4,5])
  h.wb.applyTimingDraftEdit(fixedWiringBody(121)); h.render()
  assert.strictEqual(h.wb.musicPreviewPending,true); assert.strictEqual(h.wb.musicMapPreview,lastPreview)
  previewResult={ ok:true, preview:{ track_sha256:'0'.repeat(64),evidence_id:EVIDENCE } }
  h.wb.flushTimingPreviewNow(); await flushWiring(); h.render()
  assert.strictEqual(h.wb.musicMapPreview,lastPreview, 'wrong preview echo must not commit')
  let resolvePreview
  previewResult=new Promise(resolve=>{resolvePreview=resolve})
  h.wb.applyTimingDraftEdit(fixedWiringBody(122)); h.wb.flushTimingPreviewNow(); h.render()
  const latest=h.wb.musicTimingDraft
  h.wb.musicTimingDraftRef.current={...latest,generation:latest.generation+1}
  resolvePreview({ok:true,preview:{track_sha256:TRACK,evidence_id:EVIDENCE,marker:'stale-generation'}})
  await flushWiring(); h.render()
  assert.strictEqual(h.wb.musicMapPreview,lastPreview, 'stale generation must not commit through real owner')
  previewResult=null
  await h.wb.loadNeutralMusicMap(analysis,h.wb.musicTrack); h.render()
  assert.strictEqual(h.wb.musicMapPreview,null,'fresh read must clear the previous preview')
  // Two timing reads settle in reverse order; only latest request may commit.
  let resolveOld
  holdRead=new Promise(resolve=>{resolveOld=resolve})
  const old=h.wb.loadNeutralMusicMap(analysis,h.wb.musicTrack); await flushWiring()
  holdRead=null; readResult={ok:true,exists:true,revision:2,interpretation:fixedWiringBody(130)}
  await h.wb.loadNeutralMusicMap(analysis,h.wb.musicTrack); h.render()
  assert.strictEqual(h.wb.musicTimingDraft.revision,2)
  resolveOld({ok:true,exists:true,revision:1,interpretation:fixedWiringBody(110)}); await old; h.render()
  assert.strictEqual(h.wb.musicTimingDraft.revision,2,'stale initial read must invoke no draft setter')
  let resolveEvidence
  holdEvidence=new Promise(resolve=>{resolveEvidence=resolve})
  const oldEvidence=h.wb.loadNeutralMusicMap(analysis,h.wb.musicTrack); await flushWiring()
  h.wb.contextEpochRef.current += 1
  resolveEvidence({ok:true,evidence:{marker:'stale-epoch'}}); await oldEvidence; h.render()
  assert.strictEqual(h.wb.musicEvidence,inspectorEvidence,'stale evidence epoch must invoke no evidence setter')
  h.unmount()
}
async function primeWiringSave(h, scope='scratch') {
  setWiringDraft(h,false,scope)
  h.wb.applyTimingDraftEdit(fixedWiringBody(120)); h.wb.flushTimingPreviewNow(); await flushWiring(); h.render()
  assert.strictEqual(h.wb.timingSaveOwnership.eligibility.enabled,true,'save fixture must own a valid current preview')
}
function makeSaveWorkbench(extra={}) {
  return mountShootWorkbench({ ...extra, rest: (route,args) => {
    const override = extra.rest?.(route,args); if (override !== undefined) return override
    if(route==='/music/map/preview') return {ok:true,preview:{track_sha256:TRACK,evidence_id:EVIDENCE}}
    if(route==='/music/interpretation') return {ok:true,exists:true,revision:1,interpretation:args.body.value}
    if(route==='/music/map/resolve') return {ok:true,map:{marker:'post-save',beats:[]}}
    if(route==='/music/interpretation/read') return {ok:true,exists:true,revision:3,interpretation:{...fixedWiringBody(140),sections:[{id:'latest'}]}}
  } })
}
async function verifyWorkbenchSaveLifecycle() {
  let resolveSave, failResolve=true
  const held=new Promise(resolve=>{resolveSave=resolve})
  const h=makeSaveWorkbench({rest:(route)=>route==='/music/interpretation'?held:route==='/music/map/resolve'&&failResolve?{ok:false}:undefined})
  await primeWiringSave(h); h.calls.length=0
  const draft=h.wb.musicTimingDraft, save=h.wb.saveTimingChanges()
  assert.ok(h.wb.musicSaveInFlightRef.current)
  assert.strictEqual(h.wb.applyTimingDraftEdit(fixedWiringBody(125)),null,'real save flight must fence timing edits')
  h.render(); assert.strictEqual(h.wb.timingSaveOwnership.eligibility.enabled,false)
  assert.strictEqual(await h.wb.requestTimingSave(),null,'second save must be blocked by the durable flight')
  const request=h.calls[0]
  assert.strictEqual(request.route,'/music/interpretation'); assert.strictEqual(request.args.method,'PUT')
  assert.deepStrictEqual(request.args.body,{track_sha256:TRACK,evidence_id:EVIDENCE,expected_revision:0,value:detached(draft.draftBody)})
  resolveSave({ok:true,exists:true,revision:1,interpretation:detached(draft.draftBody)}); const adopted=await save; h.render()
  assert.strictEqual(adopted.dirty,false); assert.strictEqual(h.wb.musicTimingDraft.revision,1)
  assert.strictEqual(h.wb.musicSaveInFlightRef.current,null)
  assert.deepStrictEqual(h.calls.map(c=>c.route),['/music/interpretation','/music/map/resolve'],'save adoption must not redundantly read')
  assert.deepStrictEqual(h.calls[1].args.body,{track_sha256:TRACK,evidence_id:EVIDENCE})
  assert.strictEqual(h.wb.musicMapRefreshPending,true); assert.strictEqual(h.wb.musicMapDiagnostic,'Saved timing · Map refresh pending')
  failResolve=false; h.calls.length=0; await h.wb.retryTimingMapRefresh(); h.render()
  assert.deepStrictEqual(h.calls.map(c=>c.route),['/music/map/resolve'],'retry must resolve only, never save again')
  assert.strictEqual(h.wb.musicMapRefreshPending,false); assert.strictEqual(h.wb.musicMap.marker,'post-save')
  h.unmount()
  for(const action of ['reloadTimingConflictLatest','reviewTimingConflictLatest']) {
    const c=makeSaveWorkbench({rest:route=>route==='/music/interpretation'?{ok:false,reason_code:'music_conflict'}:undefined})
    await primeWiringSave(c); const local=detached(c.wb.musicTimingDraft)
    await c.wb.saveTimingChanges(); c.render()
    assert.deepStrictEqual(detached(c.wb.musicTimingDraft),local,'real save conflict must preserve the dirty draft')
    assert.ok(c.wb.musicSaveConflict)
    await c.wb[action](); c.render()
    assert.strictEqual(c.wb.musicTimingDraft.revision,3)
    assert.strictEqual(c.wb.musicSaveConflict,null)
    assert.strictEqual(c.wb.musicTimingDraft.dirty,action==='reviewTimingConflictLatest')
    assert.strictEqual(c.wb.musicTimingDraft.draftBody.tempo.bpm,action==='reviewTimingConflictLatest'?120:140)
    assert.deepStrictEqual(detached(c.wb.musicTimingDraft.draftBody.sections),[{id:'latest'}])
    c.wb.discardTimingChanges(); c.render()
    assert.strictEqual(c.wb.musicTimingDraft.dirty,false); assert.strictEqual(c.wb.musicMapPreview,null)
    c.unmount()
  }
  // Currency is checked independently after the durable write and map resolve.
  for(const boundary of ['save','resolve']) {
    let settle
    const held=new Promise(resolve=>{settle=resolve})
    const c=makeSaveWorkbench({rest:route=>route===(boundary==='save'?'/music/interpretation':'/music/map/resolve')?held:undefined})
    await primeWiringSave(c)
    const pending=c.wb.saveTimingChanges(); await flushWiring()
    const before=c.wb.musicTimingDraftRef.current
    c.wb.musicTimingDraftRef.current={...before,generation:before.generation+1}
    settle(boundary==='save'?{ok:true,exists:true,revision:1,interpretation:detached(before.draftBody)}:{ok:true,map:{marker:'stale-map'}})
    await pending; c.render()
    if(boundary==='save') assert.strictEqual(c.wb.musicTimingDraft.dirty,true,'stale save may not adopt')
    assert.notStrictEqual(c.wb.musicMap?.marker,'stale-map','stale resolve may not replace saved layer')
    c.unmount()
  }
}
async function verifyDirtyTransitionOwner() {
  // w39-p4-sdk / w39-p4-fix: the music track is chosen through the SDK's one-file dialog (ctx.os.pickOpenPath), which
  // answers one path; the raw bridge's selectPaths list is gone from the product.
  let picks=0
  const asked=[]
  const h=makeSaveWorkbench({os:{pickOpenPath:async options=>{picks++;asked.push(options);return 'C:/new/track.wav'}}})
  setWiringDraft(h,true)
  assert.strictEqual(h.hooks.shootDirtyTransitionGuard,h.wb.requestMusicDirtyDecision,'mount must register its exact dirty guard')
  const roots=detached(h.wb.approvedRoots), session=[...h.session], context=detached(h.hooks.$shootContext.value)
  await h.wb.chooseMusicTrack(); h.render()
  assert.strictEqual(picks,1,'native candidate must be obtained before dirty decision')
  assert.ok(asked[0] && !('multiple' in asked[0]) && !('directories' in asked[0]),'one file through the SDK dialog')
  assert.strictEqual(h.wb.musicDirtyDecision?.target,'C:/new/track.wav')
  assert.strictEqual(h.wb.musicTrack,'C:/old/track.wav','pending candidate must not commit track')
  assert.deepStrictEqual(detached(h.wb.approvedRoots),roots,'dirty guard must precede root approval')
  const stay=flattenRendered(h.wb.musicDirtyDecisionDialog).find(n=>n.props?.children==='Stay here')
  assert.ok(stay); stay.props.onClick(); h.render()
  assert.strictEqual(h.wb.musicDirtyDecision,null); assert.strictEqual(h.wb.musicTrack,'C:/old/track.wav')
  assert.deepStrictEqual(detached(h.wb.approvedRoots),roots); assert.deepStrictEqual([...h.session],session); assert.deepStrictEqual(detached(h.hooks.$shootContext.value),context)
  h.wb.requestMusicDirtyDecision('track','C:/new/track.wav'); h.wb.resolveMusicDirtyDecision('discard'); await flushWiring(); h.render()
  assert.strictEqual(h.wb.musicTrack,'C:/new/track.wav'); assert.ok(h.wb.approvedRoots.includes('C:/new'))
  h.unmount(); assert.strictEqual(h.hooks.shootDirtyTransitionGuard,null,'unmount must clear its registration')
  const guardA=()=>{}, guardB=()=>{}
  h.hooks.registerShootDirtyGuard(guardA); h.hooks.registerShootDirtyGuard(guardB); h.hooks.unregisterShootDirtyGuard(guardA)
  assert.strictEqual(h.hooks.shootDirtyTransitionGuard,guardB,'unregister must not remove another owner')
  h.hooks.unregisterShootDirtyGuard(guardB)
  for(const outcome of ['success','replacement','failure','unmount']) {
    let resolveSave
    const held=new Promise(resolve=>{resolveSave=resolve})
    const c=makeSaveWorkbench({rest:route=>route==='/music/interpretation'?held:undefined})
    await primeWiringSave(c)
    c.wb.requestMusicDirtyDecision('track','C:/frozen/track.wav'); c.wb.resolveMusicDirtyDecision('save-then-switch')
    if(outcome==='replacement') c.wb.requestMusicDirtyDecision('track','C:/replacement/track.wav')
    if(outcome==='unmount') c.unmount()
    resolveSave(outcome==='failure'?{ok:false}:{ok:true,exists:true,revision:1,interpretation:fixedWiringBody(120)})
    await flushWiring(); c.render()
    if(outcome==='success') assert.strictEqual(c.wb.musicTrack,'C:/frozen/track.wav','save continuation must apply the frozen target')
    else {
      assert.strictEqual(c.wb.musicTrack,'C:/old/track.wav',`${outcome}: save continuation must not switch`)
      assert.ok(!c.wb.approvedRoots.includes('C:/frozen'),`${outcome}: must not mutate roots`)
    }
    if(outcome!=='unmount') c.unmount()
  }
}
async function verifyContextDirtyOrder() {
  const h=mountShootWorkbench({parent:true})
  await flushWiring(); h.render()
  const calls=[]
  h.hooks.registerShootDirtyGuard((kind,target)=>{calls.push({kind,target});return {token:1,kind,target}})
  const beforeContext=detached(h.hooks.$shootContext.value), beforeSession=[...h.session]
  h.hooks.requestShootContextChange('open-project'); h.render()
  assert.deepStrictEqual(calls,[{kind:'open-project',target:undefined}],'open-project dirty request must remain targetless')
  assert.deepStrictEqual(detached(h.hooks.$shootContext.value),beforeContext)
  assert.deepStrictEqual([...h.session],beforeSession,'dirty context gate must precede session writes')
  h.hooks.requestShootContextChange('no-project'); h.render()
  assert.strictEqual(calls[1].kind,'no-project')
  assert.deepStrictEqual(detached(h.hooks.$shootContext.value),beforeContext)
  assert.deepStrictEqual([...h.session],beforeSession)
  h.hooks.registerShootDirtyGuard(()=>null)
  h.hooks.requestShootContextChange('no-project'); h.render()
  assert.strictEqual(h.hooks.$shootContext.value.kind,'no-project')
  assert.ok([...h.session].some(([,v])=>v.includes('no-project')),'accepted context switch must persist the session')
  h.unmount()
}
async function verifyProjectMusicOwnership() {
  const project={project_id:'prj_wiring',name:'Wiring',revision:1,directory:'C:/projects/wiring',approved_roots:[],shoot:{revision:1,state:{}}}
  for(const approve of [true,false]) {
    let settle
    const held=new Promise(resolve=>{settle=resolve})
    const h=makeSaveWorkbench({props:{project},rest:route=>route==='/projects/metadata'?held:undefined})
    setWiringDraft(h,true,'project')
    const commit=h.wb.commitMusicTrackSelection('C:/new/track.wav'); await flushWiring(); h.render()
    assert.ok(h.calls.some(c=>c.route==='/projects/metadata' && c.args.method==='PUT'))
    assert.strictEqual(h.wb.musicTrack,'C:/old/track.wav','track selection must wait for metadata CAS')
    assert.ok(!h.wb.approvedRoots.includes('C:/new'))
    settle(approve?{revision:2}:{error:{code:'unavailable'}})
    assert.strictEqual(await commit,approve); h.render()
    assert.strictEqual(h.wb.musicTrack,approve?'C:/new/track.wav':'C:/old/track.wav','track commits only after successful root CAS')
    assert.strictEqual(h.wb.approvedRoots.includes('C:/new'),approve)
    h.unmount()
  }
  const h=makeSaveWorkbench({props:{project}})
  await primeWiringSave(h,'project'); h.calls.length=0
  await h.wb.saveTimingChanges(); h.render()
  const save=h.calls.find(c=>c.route==='/music/interpretation'),resolve=h.calls.find(c=>c.route==='/music/map/resolve')
  assert.deepStrictEqual(save.args.body.project_ref,{project_id:project.project_id},'project save must send the ID-only active scope')
  assert.deepStrictEqual(resolve.args.body.project_ref,{project_id:project.project_id},'post-save resolve must use exactly the saved project scope')
  h.unmount()
  const inspector=mountMusicTimingInspector({draftBody:fixedWiringBody(120),evidence:inspectorEvidence,playheadRef:{current:10},durationSeconds:20,sequenceTimes:[10,20,30],onEdit(){}})
  const nodes=flattenRendered(inspector.tree())
  // Changed by w17-ainspd: the timing editor moved onto the Tafel 2 inspector grammar (w17-ainsp item 2, 85131686;
  // maintainer decision, DESIGN.md "Hermes is the material": every chrome
  // colour resolves to a live Hermes theme variable through the fw roles). Before: one node with the raw class
  // text-(--ui-text-secondary), and SDK <Input> props. After: the label column (fw-prow/fw-lbl) and the shared
  // controls (fw-select, fw-num, fw-btn) carry the theme roles, no inline colour, and the native <input>/<button>
  // elements are present. Meaning unchanged: theme-driven chrome, native controls, no audio, no canvas.
  const cls=n=>String(n.props?.className||'').split(/\s+/)
  assert.ok(nodes.some(n=>cls(n).includes('fw-prow'))&&nodes.some(n=>cls(n).includes('fw-lbl')),'inspector must render Hermes theme tokens (fw-prow / fw-lbl label column)')
  assert.ok(nodes.some(n=>n.type==='select'&&cls(n).includes('fw-select'))&&nodes.some(n=>cls(n).includes('fw-num'))&&nodes.some(n=>n.type==='button'&&cls(n).includes('fw-btn')),'inspector must render Hermes theme tokens on its controls (fw-select, fw-num, fw-btn)')
  assert.ok(!nodes.some(n=>/#[0-9a-f]{3,8}\b|rgb\(/i.test(JSON.stringify(n.props?.style||{}))),'inspector must carry no inline colour outside the theme')
  assert.ok(nodes.some(n=>n.type==='input')&&nodes.some(n=>n.type==='button'),'inspector must render native input/button controls')
  assert.ok(!nodes.some(n=>n.type==='audio'||n.type==='canvas'),'inspector owns neither audio nor a graphical lane')
  inspector.unmount()
}
async function verifyAllWiring() {
  verifyTransportSurface(); verifyOverviewSurface()
  await verifyWorkbenchReadsAndPreviews()
  await verifyWorkbenchSaveLifecycle()
  await verifyProjectMusicOwnership()
  await verifyDirtyTransitionOwner()
  await verifyContextDirtyOrder()
  console.log('music-map-phase3: PASS 7/7 whole-module wiring scenarios; FAIL 0')
}

const contractCheckLedger = []
function contractCheck(id, assertion) {
  assert.strictEqual(typeof assertion, 'function', `${id}: contract assertion must be callable`)
  try {
    assertion()
  } catch (error) {
    const stack = error.stack
    error.message = `${id}: ${error.message}`
    if (stack) error.stack = `${error.name}: ${error.message}\n${stack.split('\n').slice(1).join('\n')}`
    throw error
  }
  contractCheckLedger.push(id)
}

function renderMusicTimeline(props) {
  const stub = () => null
  const createElement = (type, elementProps = {}, key) => ({
    type,
    props: { ...elementProps, ...(key === undefined ? {} : { key }) }
  })
  const context = {
    React: { Fragment: 'fragment' },
    jsx: createElement,
    jsxs: createElement,
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: initial => ({ current: initial }),
    useCallback: callback => callback,
    useEffect: () => undefined,
    useMemo: factory => factory(),
    Button: stub,
    CopyButton: stub,
    EmptyState: stub,
    GroupLabel: stub,
    Input: stub,
    MusicOverview: elementProps => createElement('overview', elementProps),
    MusicWaveform: stub,
    Slider: stub,
    DURATION_MAX: 20,
    DURATION_MIN: 5,
    basename,
    formatMusicTime,
    parseMusicTime,
    mediaStreamUrl: value => String(value || ''),
    musicEvidenceDuration,
    musicEventsInRange,
    musicLengthBounds,
    musicNormalizeSelection,
    musicSelectionMutation,
    musicTransportContinuePlayback,
    musicTransportErrorMessage,
    musicTransportKeyboardAction,
    musicTransportMediaOut,
    musicTransportOverviewStep,
    musicTransportOwnsSource,
    musicTransportPlayAttempt,
    musicTransportPlaybackStep,
    musicTransportRafStep,
    musicTransportScrubTransition,
    musicTransportSelectionEdit,
    musicTransportSelectionSnapshot,
    musicTransportSourceWiring,
    musicTransportTransition,
    musicTransportViewportFollow,
    musicTransportRevealPlayhead,
    musicTransportVisibilityTransition,
    musicSeekLogical,
    musicObservePhysical,
    setTimeout,
    clearTimeout,
    requestAnimationFrame: stub,
    cancelAnimationFrame: stub,
    document: { addEventListener: stub, removeEventListener: stub, visibilityState: 'visible' },
    window: { devicePixelRatio: 1, hermesDesktop: props.bridge ? props.bridge() : null }
  }
  const component = sandbox(context).hooks.MusicTimeline
  return component(props)
}

function flattenRendered(node, output = []) {
  if (Array.isArray(node)) {
    node.forEach(child => flattenRendered(child, output))
    return output
  }
  if (!node || typeof node !== 'object') return output
  output.push(node)
  flattenRendered(node.props?.children, output)
  return output
}

function renderMusicGhost(props) {
  const createElement = (type, elementProps = {}, key) => ({
    type,
    props: { ...elementProps, ...(key === undefined ? {} : { key }) }
  })
  const context = {
    jsx: createElement,
    jsxs: createElement,
    musicGhostSavedLayer,
    musicGhostDraftLayer,
    musicGhostGridLabel,
    musicGhostSavedLabel,
    musicGhostPreviewLabel,
    musicGhostRefreshLabel,
    musicGhostGridEvents
  }
  return sandbox(context).hooks.MusicGhost(props)
}

function ghostRenderedText(node) {
  return flattenRendered(node).map(entry => {
    const children = entry.props?.children
    return typeof children === 'string' ? children : ''
  }).filter(Boolean).join('\n')
}

function mountMusicTimingInspector(props) {
  const slots = []
  let cursor = 0
  let rendered = null
  let mounted = true
  let inputProps = []
  const depsEqual = (left, right) =>
    Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  const useState = initial => {
    const index = cursor++
    if (!slots[index]) {
      slots[index] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }
    }
    const setter = next => {
      slots[index].value = typeof next === 'function' ? next(slots[index].value) : next
    }
    return [slots[index].value, setter]
  }
  const useRef = initial => {
    const index = cursor++
    if (!slots[index]) slots[index] = { kind: 'ref', value: { current: initial } }
    return slots[index].value
  }
  const useMemo = (factory, deps) => {
    const index = cursor++
    const previous = slots[index]
    if (!previous || !depsEqual(previous.deps, deps)) {
      slots[index] = { kind: 'memo', deps, value: factory() }
    }
    return slots[index].value
  }
  const useCallback = (callback, deps) => useMemo(() => callback, deps)
  const useEffect = () => undefined
  const createElement = (type, elementProps = {}, key) => {
    if (typeof type === 'function') return type(elementProps)
    return { type, props: { ...elementProps, ...(key === undefined ? {} : { key }) } }
  }
  const Button = elementProps => createElement('button', elementProps)
  const GroupLabel = elementProps => createElement('grouplabel', elementProps)
  const Input = elementProps => {
    inputProps.push(elementProps)
    return createElement('input', elementProps)
  }
  const context = {
    rest() { throw new Error('inspector must not call backend') },
    fetch() { throw new Error('inspector must not fetch') },
    jsx: createElement,
    jsxs: createElement,
    useState,
    useRef,
    useCallback,
    useEffect,
    useMemo,
    Button,
    GroupLabel,
    Input,
    musicTimingParseBpm,
    musicTimingBeatUnitChoices,
    musicTimingHalfDoubleBpm,
    musicTimingMeterEvidenceStatement,
    musicTimingFixedMeterLabel,
    musicTimingTempoCandidates,
    musicTimingAddMeterRegion,
    musicTimingRemoveMeterRegion,
    musicTimingSnapToSequence,
    musicTimingSnapAnnouncement,
    musicTimingCanonicalSongTime,
    musicTimingDetectedAnchorError,
    MUSIC_TIMING_TEMPO_MODES,
    MUSIC_TIMING_METER_MODES,
    MUSIC_TIMING_DOWNBEAT_MODES,
    MUSIC_TIMING_BEAT_UNIT_LABELS
  }
  const component = sandbox(context).hooks.MusicTimingInspector
  const render = () => {
    if (!mounted) return rendered
    cursor = 0
    inputProps = []
    rendered = component(props)
    return rendered
  }
  render()
  const unmount = () => {
    mounted = false
  }
  return { render, tree: () => rendered, inputs: () => inputProps, unmount, slots }
}

function inspectorButtons(tree) {
  return flattenRendered(tree).filter(node => node.type === 'button')
}

function inspectorButtonByLabel(tree, label) {
  return inspectorButtons(tree).find(node => node.props?.['aria-label'] === label)
}

function inspectorInputByLabel(harness, label) {
  const matches = harness.inputs().filter(elementProps => elementProps['aria-label'] === label)
  if (matches.length) return { type: 'input', props: matches[matches.length - 1] }
  // w17-ainspc item 3: the timing parts render the shared fw-num field (a plain input), not the SDK Input.
  return flattenRendered(harness.tree()).find(node => node.type === 'input' && node.props?.['aria-label'] === label) || null
}

function inspectorAlertTexts(tree) {
  return flattenRendered(tree)
    .filter(node => node.props?.role === 'alert')
    .map(node => (typeof node.props.children === 'string' ? node.props.children : ''))
    .filter(Boolean)
}

function inspectorStatusTexts(tree) {
  return flattenRendered(tree)
    .filter(node => node.props?.role === 'status')
    .map(node => (typeof node.props.children === 'string' ? node.props.children : ''))
    .filter(Boolean)
}

const inspectorDefaultDraft = {
  tempo: { mode: 'inherit', selected_candidate_id: null, bpm: null, beat_unit: 'quarter', grid_source: 'detected_beats', confirmed_by_artist: false },
  meter: { mode: 'inherit', numerator: null, denominator: null, regions: [], confirmed_by_artist: false },
  downbeat: { mode: 'inherit', anchor_seconds: null, confirmed_by_artist: false },
  sections: [],
  lyrics: null
}

const inspectorEvidence = {
  schema: 'studio.music-evidence/1',
  track_sha256: 'a'.repeat(64),
  evidence_id: 'b'.repeat(64),
  families: {
    tempo: {
      status: 'available',
      candidates: [
        { candidate_id: 'tempo.01', bpm: 145.22, relation: 'none', source: 'signal', method: 'autocorrelation', confidence: 0.496, selected_for_grid: true },
        { candidate_id: 'tempo.02', bpm: 72.61, relation: 'half', source: 'signal', method: 'autocorrelation', confidence: 0.496, selected_for_grid: false }
      ]
    },
    beats: {
      status: 'available',
      events: [
        { event_id: 'beat.000001', time_seconds: 10 },
        { event_id: 'beat.000002', time_seconds: 20 },
        { event_id: 'beat.000003', time_seconds: 30 }
      ]
    },
    meter: {
      status: 'available',
      candidates: [{ candidate_id: 'meter.01', beats_per_bar: 4, label: null, source: 'signal', method: 'mrx', confidence: 0.5 }],
      legacy_selected: null,
      regions: []
    }
  }
}

// The pending play attempt and the play intent are found by what they hold, never by hook position: a hook declared
// above them moves every slot index (a fixed slot read the loop-selection ref as the intent). The attempt ref is the
// one ref holding {intent, cancel, promise}; the intent ref is the one integer ref that the Play click advanced by
// exactly one. Each must be unique, so a missing or second match fails with the candidates named.
function integerRefsBeforePlay(harness) {
  return new Map(harness.slots.filter(slot => slot?.kind === 'ref' && Number.isInteger(slot.value.current)).map(slot => [slot.value, slot.value.current]))
}
function playTransportRefs(harness, integersBeforePlay, label) {
  const refs = harness.slots.filter(slot => slot?.kind === 'ref').map(slot => slot.value)
  const attempts = refs.filter(ref => {
    const held = ref.current
    return Boolean(held) && typeof held === 'object' && Number.isInteger(held.intent) && typeof held.cancel === 'function' && typeof held.promise?.then === 'function'
  })
  assert.strictEqual(attempts.length, 1, `${label}: exactly one ref must own the pending play attempt {intent, cancel, promise}; found ${attempts.length}`)
  const advanced = [...integersBeforePlay].filter(([ref, before]) => ref.current === before + 1)
  assert.strictEqual(advanced.length, 1, `${label}: exactly one integer ref must advance by one on Play (the play intent); found ${advanced.length} ${JSON.stringify(advanced.map(([ref, before]) => [before, ref.current]))}`)
  return { attemptRef: attempts[0], intentRef: advanced[0][0] }
}

function mountMusicTimeline(props) {
  const stub = () => null
  const slots = []
  const pendingEffects = []
  const waveformProps = { current: null }
  const inputProps = []
  const rafCallbacks = new Map()
  const cancelledRafIds = []
  let cursor = 0
  let rafId = 0
  let rendered = null
  let mounted = true
  const audio = props.audio
  // Like the DOM: several listeners per event type (Weg A1 adds a second
  // visibilitychange listener for the shared polling rule).
  const document = {
    visibilityState: 'visible',
    listeners: new Map(),
    addEventListener(type, listener) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set())
      this.listeners.get(type).add(listener)
    },
    removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener) },
    dispatch(type) { for (const listener of [...(this.listeners.get(type) || [])]) listener() }
  }
  const depsEqual = (left, right) =>
    Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  const useState = initial => {
    const index = cursor++
    if (!slots[index]) {
      slots[index] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }
    }
    const setter = next => {
      slots[index].value = typeof next === 'function' ? next(slots[index].value) : next
    }
    return [slots[index].value, setter]
  }
  const useRef = initial => {
    const index = cursor++
    if (!slots[index]) slots[index] = { kind: 'ref', value: { current: initial } }
    return slots[index].value
  }
  const useMemo = (factory, deps) => {
    const index = cursor++
    const previous = slots[index]
    if (!previous || !depsEqual(previous.deps, deps)) {
      slots[index] = { kind: 'memo', deps, value: factory() }
    }
    return slots[index].value
  }
  const useCallback = (callback, deps) => useMemo(() => callback, deps)
  const useEffect = (effect, deps) => {
    const index = cursor++
    const previous = slots[index]
    if (!previous || !depsEqual(previous.deps, deps)) {
      slots[index] = { kind: 'effect', deps, cleanup: previous?.cleanup }
      pendingEffects.push({ index, effect })
    }
  }
  const captureWaveform = elementProps => {
    waveformProps.current = elementProps
    return null
  }
  const createElement = (type, elementProps = {}, key) => {
    if (typeof type === 'function') return type(elementProps)
    if (type === 'audio' && elementProps.ref) elementProps.ref.current = audio
    return { type, props: { ...elementProps, ...(key === undefined ? {} : { key }) } }
  }
  const captureInput = elementProps => {
    inputProps.push(elementProps)
    return createElement('input', elementProps)
  }
  const Button = elementProps => createElement('button', elementProps)
  const context = {
    React: { Fragment: 'fragment' },
    jsx: createElement,
    jsxs: createElement,
    useState,
    useRef,
    useCallback,
    useEffect,
    useMemo,
    Button,
    CopyButton: stub,
    EmptyState: stub,
    GroupLabel: stub,
    Input: captureInput,
    MusicOverview: elementProps => createElement('overview', elementProps),
    MusicWaveform: captureWaveform,
    Slider: stub,
    DURATION_MAX: 20,
    DURATION_MIN: 5,
    basename,
    isUrl,
    formatMusicTime,
    parseMusicTime,
    mediaStreamUrl: value => String(value || ''),
    musicEvidenceDuration,
    musicEventsInRange,
    musicLengthBounds,
    musicNormalizeSelection,
    musicSelectionMutation,
    musicTransportContinuePlayback,
    musicTransportErrorMessage,
    musicTransportKeyboardAction,
    musicTransportKeyboardStep,
    musicTransportMediaOut,
    musicTransportOverviewStep,
    musicTransportOwnsSource,
    musicTransportPlayAttempt,
    musicTransportPlayPlan,
    musicTransportPlaybackStep,
    musicTransportRafStep,
    musicTransportScrubTransition,
    musicTransportSelectionEdit,
    musicTransportSelectionSnapshot,
    musicTransportSourceWiring,
    musicTransportTransition,
    musicTransportViewportFollow,
    musicTransportRevealPlayhead,
    musicTransportVisibilityTransition,
    musicSeekLogical,
    musicObservePhysical: props.observePhysical || musicObservePhysical,
    bridge: props.bridge || (() => null),
    sdkFiles: props.files || null,
    rest: props.rest || (() => Promise.resolve({})),
    setTimeout,
    clearTimeout,
    requestAnimationFrame: callback => {
      const id = ++rafId
      rafCallbacks.set(id, callback)
      return id
    },
    cancelAnimationFrame: id => {
      cancelledRafIds.push(id)
      rafCallbacks.delete(id)
    },
    document,
    window: { devicePixelRatio: 1, hermesDesktop: props.bridge ? props.bridge() : null }
  }
  const component = sandbox(context).hooks.MusicTimeline
  const render = () => {
    if (!mounted) return rendered
    cursor = 0
    pendingEffects.length = 0
    rendered = component(props)
    for (const { index, effect } of pendingEffects) {
      if (typeof slots[index].cleanup === 'function') slots[index].cleanup()
      slots[index].cleanup = effect() || undefined
    }
    return rendered
  }
  render()
  const unmount = () => {
    if (!mounted) return
    mounted = false
    for (const slot of slots) {
      if (slot?.kind === 'effect' && typeof slot.cleanup === 'function') {
        slot.cleanup()
        slot.cleanup = undefined
      }
    }
  }
  const runRaf = id => {
    const callback = rafCallbacks.get(id)
    if (!callback) return false
    rafCallbacks.delete(id)
    callback()
    return true
  }
  return {
    audio,
    document,
    render,
    unmount,
    tree: () => rendered,
    waveform: () => waveformProps.current,
    inputs: inputProps,
    slots,
    rafCallbacks,
    cancelledRafIds,
    runRaf,
    pendingRafCount: () => rafCallbacks.size
  }
}

function mountMusicWaveform(props, componentName = 'MusicWaveform') {
  const slots = []
  const pendingEffects = []
  let cursor = 0
  let rendered = null
  let mounted = true
  const depsEqual = (left, right) =>
    Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  const useState = initial => {
    const index = cursor++
    if (!slots[index]) slots[index] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial }
    const setter = next => {
      slots[index].value = typeof next === 'function' ? next(slots[index].value) : next
    }
    return [slots[index].value, setter]
  }
  const useRef = initial => {
    const index = cursor++
    if (!slots[index]) slots[index] = { kind: 'ref', value: { current: initial } }
    return slots[index].value
  }
  const useMemo = (factory, deps) => {
    const index = cursor++
    const previous = slots[index]
    if (!previous || !depsEqual(previous.deps, deps)) slots[index] = { kind: 'memo', deps, value: factory() }
    return slots[index].value
  }
  const useCallback = (callback, deps) => useMemo(() => callback, deps)
  const useEffect = (effect, deps) => {
    const index = cursor++
    const previous = slots[index]
    if (!previous || !depsEqual(previous.deps, deps)) {
      slots[index] = { kind: 'effect', deps, cleanup: previous?.cleanup }
      pendingEffects.push({ index, effect })
    }
  }
  const host = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: props.width || 100, height: 128 })
  }
  const drawingContext = {
    fillTextCalls: [],
    color: '#fff',
    setTransform() {},
    clearRect() {},
    getPropertyValue: () => '',
    beginPath() {},
    moveToCalls: [],
    moveTo(...args) { this.moveToCalls.push(args) },
    rect() {},
    lineTo() {},
    stroke() {},
    setLineDash() {},
    fillText(...args) { this.fillTextCalls.push(args) }
  }
  const canvas = {
    parentElement: {
      getBoundingClientRect: () => ({ left: 0, top: 0, width: props.width || 100, height: 128 })
    },
    style: {},
    getContext: () => drawingContext,
    getBoundingClientRect: () => host.getBoundingClientRect()
  }
  const createElement = (type, elementProps = {}, key) => {
    if (type === 'canvas' && elementProps.ref) elementProps.ref.current = canvas
    return { type, props: { ...elementProps, ...(key === undefined ? {} : { key }) } }
  }
  class ResizeObserver {
    observe() {}
    disconnect() {}
  }
  const context = {
    React: { Fragment: 'fragment' },
    jsx: createElement,
    jsxs: createElement,
    useState,
    useRef,
    useCallback,
    useEffect,
    useMemo,
    musicEventTime,
    musicSnapEvents,
    nearestMusicSnap,
    musicTimeRulerTicks,
    drawMusicEnvelope,
    formatMusicTime,
    musicSelectionMutation,
    musicNormalizeSelection,
    MUSIC_HANDLE_GRAB_PX: 8,
    MUSIC_SNAP_PX: 6,
    ResizeObserver,
    window: { devicePixelRatio: 1 },
    getComputedStyle: () => ({ getPropertyValue: () => '', color: '#fff' }),
    setTimeout,
    clearTimeout
  }
  const component = sandbox(context).hooks[componentName]
  const render = () => {
    if (!mounted) return rendered
    cursor = 0
    pendingEffects.length = 0
    rendered = component(props)
    for (const { index, effect } of pendingEffects) {
      if (typeof slots[index].cleanup === 'function') slots[index].cleanup()
      slots[index].cleanup = effect() || undefined
    }
    return rendered
  }
  render()
  render()
  const unmount = () => {
    if (!mounted) return
    mounted = false
    for (const slot of slots) {
      if (slot?.kind === 'effect' && typeof slot.cleanup === 'function') {
        slot.cleanup()
        slot.cleanup = undefined
      }
    }
  }
  return { render, tree: () => rendered, host, canvas, drawingContext, unmount, slots }
}

function checkWaveformHandleKeyboardRuntime() {
  contractCheck('waveform-handle-keyboard-runtime', () => {
    const invoke = (selection, label, key, shiftKey) => {
      const changes = []
      const harness = mountMusicWaveform({
        duration: 20,
        peaks: [],
        bucketsPerSecond: 1,
        analysis: { beats: [], downbeats: [], sections: [] },
        selection,
        viewStart: 0,
        viewEnd: 20,
        playhead: selection.start,
        maxGenerationSeconds: 20,
        onSelectionChange: value => changes.push(value),
        onScrubStart: () => {},
        onScrubMove: () => {},
        onScrubEnd: () => {},
        disabled: false
      })
      const handle = flattenRendered(harness.tree()).find(element => element.props?.['aria-label'] === label)
      assert.ok(handle, `${label}: real waveform handle is missing`)
      let prevented = false
      handle.props.onKeyDown({
        key,
        shiftKey,
        altKey: false,
        preventDefault: () => { prevented = true }
      })
      assert.strictEqual(prevented, true, `${label}: handled arrow must prevent browser scrolling`)
      assert.strictEqual(changes.length, 1, `${label}: actual handle callback must emit one selection`)
      return JSON.parse(JSON.stringify(changes[0]))
    }

    assert.deepStrictEqual(invoke({ start: 0, end: 10 }, 'In point', 'ArrowRight', false), { start: 0.01, end: 10 })
    assert.deepStrictEqual(invoke({ start: 0, end: 10 }, 'In point', 'ArrowRight', true), { start: 0.1, end: 10 })
    assert.deepStrictEqual(invoke({ start: 0, end: 10 }, 'Out point', 'ArrowLeft', true), { start: 0, end: 9.9 })
    assert.deepStrictEqual(invoke({ start: 0, end: 10 }, 'In point', 'ArrowLeft', true), { start: 0, end: 10 })
    assert.deepStrictEqual(invoke({ start: 10, end: 20 }, 'Out point', 'ArrowRight', true), { start: 10, end: 20 })
    assert.deepStrictEqual(invoke({ start: 0, end: 5 }, 'Out point', 'ArrowLeft', true), { start: 0, end: 5 })
  })
}

function checkSeekLowerClamp() {
  contractCheck('seek-lower-clamp', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicSeekLogical(-2, 20, 19.9995))), {
      logicalTransportTime: 0,
      physicalTime: 0
    })
  })
}

function checkSeekUpperClamp() {
  contractCheck('seek-upper-clamp', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicSeekLogical(999, 20, 19.9995))), {
      logicalTransportTime: 20,
      physicalTime: 19.9995
    })
  })
}

function checkSourceResetLogicalTime(transport) {
  contractCheck('source-reset-logical-time', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(transport)), {
      status: 'loading_metadata',
      sourceToken: 4,
      mediaDuration: null,
      logicalTransportTime: 0,
      ready: false,
      playing: false,
      errorCode: null
    })
  })
}

function checkCustomTransportSurface() {
  contractCheck('custom-transport-surface', () => {
    verifyTransportSurface()

  })
}

checkCustomTransportSurface()

function checkPlayReadinessAndRejection() {
  contractCheck('play-readiness-and-rejection', () => {
    const options = { mediaOut: musicTransportMediaOut, seekLogical: musicSeekLogical }
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTransportPlayPlan(1, 1, 4, 9, 20, 20, options))), {
      logicalTransportTime: 4,
      physicalTime: 4,
      shouldSeek: true
    })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTransportPlayPlan(6, 6, 4, 9, 20, 20, options))), {
      logicalTransportTime: 6,
      physicalTime: 6,
      shouldSeek: false
    })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTransportPlayPlan(4, 19.9995, 4, 20, 20, 19.9995, options))), {
      logicalTransportTime: 4,
      physicalTime: 4,
      shouldSeek: true
    })
    const ready = {
      status: 'ready_paused',
      sourceToken: 3,
      mediaDuration: 20,
      logicalTransportTime: 6,
      ready: true,
      playing: false,
      errorCode: null
    }
    const rejected = musicTransportTransition(ready, { type: 'play_rejected', sourceToken: 3 }, {
      ownsSource: musicTransportOwnsSource
    })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rejected)), {
      ...ready,
      errorCode: 'media_play_rejected'
    })
    assert.strictEqual(musicTransportTransition(rejected, { type: 'play_rejected', sourceToken: 2 }, {
      ownsSource: musicTransportOwnsSource
    }).errorCode, 'media_play_rejected')

  })
}

checkPlayReadinessAndRejection()

function checkSelectionSnapshotIdentity() {
  contractCheck('selection-snapshot-identity', () => {
    const first = musicTransportSelectionSnapshot({ start: 2, end: 8 }, 20, 20, null, {
      normalizeSelection: musicNormalizeSelection
    })
    const equivalent = musicTransportSelectionSnapshot({ start: 2, end: 8 }, 20, 20, first, {
      normalizeSelection: musicNormalizeSelection
    })
    assert.strictEqual(equivalent, first, 'equivalent renders must retain the selection identity')
    const changed = musicTransportSelectionSnapshot({ start: 3, end: 8 }, 20, 20, first, {
      normalizeSelection: musicNormalizeSelection
    })
    assert.notStrictEqual(changed, first, 'a changed selection must receive a new identity')

  })
}

checkSelectionSnapshotIdentity()

function checkEvidenceDurationAuthority() {
  contractCheck('evidence-duration-authority', () => {
    assert.strictEqual(musicEvidenceDuration({ duration: 99, decoded_audio: { duration_seconds: 20 } }), 20)
    assert.strictEqual(musicEvidenceDuration({ duration: 20, decoded_audio: { duration_seconds: Infinity } }), 0)
    assert.strictEqual(musicEvidenceDuration({ decoded_audio: { duration_seconds: 0 } }), 0)
    const hostile = { valueOf: () => { throw new Error('duration coercion invoked') } }
    const hostileDecoded = { duration_seconds: hostile }
    assert.strictEqual(musicEvidenceDuration({ duration: 99, decoded_audio: hostileDecoded }), 0)
    assert.strictEqual(musicEvidenceDuration({ duration: 99, decoded_audio: { duration_seconds: true } }), 0)
    assert.strictEqual(musicEvidenceDuration({ duration: 99, decoded_audio: { duration_seconds: '20' } }), 0)
    assert.strictEqual(musicEvidenceDuration({ duration: 99, decoded_audio: { duration_seconds: new Number(20) } }), 0)
    assert.strictEqual(musicEvidenceDuration({ duration: true }), 0)
    assert.strictEqual(musicEvidenceDuration({ duration: '20' }), 0)
    assert.strictEqual(musicEvidenceDuration({ duration: new Number(20) }), 0)
    assert.strictEqual(musicEvidenceDuration({ duration: hostile }), 0)
    let getterCalls = 0
    const getterDecoded = {}
    Object.defineProperty(getterDecoded, 'duration_seconds', {
      get: () => { getterCalls += 1; return 20 },
      enumerable: true
    })
    assert.strictEqual(musicEvidenceDuration({ duration: 99, decoded_audio: getterDecoded }), 0)
    assert.strictEqual(getterCalls, 0, 'duration validation must not invoke hostile accessors')
    assert.strictEqual(musicTransportErrorMessage('media_mismatch'), 'Music audio does not match analyzed evidence. Re-analyze this track.')
    assert.strictEqual(musicTransportErrorMessage('media_invalid'), 'Music audio metadata is unavailable. Re-analyze this track.')
    assert.strictEqual(musicTransportErrorMessage('unknown_code'), 'Music playback is unavailable.')

  })
}

checkEvidenceDurationAuthority()

function checkAnalysisEntryDurationAuthority() {
  contractCheck('analysis-entry-duration-authority', () => {
    // Changed by w25-audio2 item 6 (P1 VID-154): opening a song never writes a range (a fresh Sample film got 0-20 s and
    // 10 empty keyframes from opening Video). The stored range is kept, clamped by the DECODED duration (the authority
    // this contract guards); without one the selection stays empty. Was: the open set the default 0..duration.
    const invoke = (result, stored = { start: 0, end: 30 }) => {
      const h = mountShootWorkbench()
      h.wb.setMusicTrack('track.wav'); h.render()
      if (stored) { h.wb.setMusicSelection(stored); h.render() }
      h.wb.handleMusicAnalysis(result, 'track.wav'); h.render()
      const selection = h.wb.musicSelection
      h.unmount()
      return selection
    }
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(invoke({ duration: 30, decoded_audio: { duration_seconds: 10 } }))),
      { start: 0, end: 10 },
      'the real analysis-entry handler must use decoded duration rather than legacy duration'
    )
    assert.strictEqual(invoke({ duration: 30, decoded_audio: { duration_seconds: 10 } }, null), null, 'opening a song without a stored range sets none (VID-154)')
    for (const result of [
      { duration: 30, decoded_audio: { duration_seconds: '10' } },
      { duration: 30, decoded_audio: { duration_seconds: true } },
      { duration: 30, decoded_audio: { duration_seconds: new Number(10) } },
      { duration: 30, decoded_audio: {} },
      { duration: 30, decoded_audio: null }
    ]) {
      assert.strictEqual(invoke(result), null, `malformed decoded duration must fail closed: ${JSON.stringify(result)}`)
    }
    assert.deepStrictEqual(JSON.parse(JSON.stringify(invoke({ duration: 12 }))), { start: 0, end: 12 })

  })
}

checkAnalysisEntryDurationAuthority()

function checkSourceChangePausesBeforeAssignment() {
  contractCheck('source-change-pauses-before-assignment', () => {
    class FakeAudio {
      constructor() {
        this.listeners = new Map()
        this.log = []
        this._src = ''
        this.currentTime = 0
        this.duration = 20
        this.paused = true
      }
      get src() { return this._src }
      set src(value) { this.log.push(`src:${value}`); this._src = value }
      addEventListener(type, listener) { this.listeners.set(type, listener) }
      removeEventListener(type) { this.listeners.delete(type) }
      dispatch(type) { this.listeners.get(type)?.() }
      pause() { this.log.push('pause'); this.paused = true }
      load() { this.log.push('load') }
      play() { this.log.push('play'); this.paused = false; return Promise.resolve() }
    }
    const audio = new FakeAudio()
    const transportRef = {
      current: {
        status: 'loading_metadata',
        sourceToken: 4,
        mediaDuration: null,
        logicalTransportTime: 0,
        ready: false,
        playing: false,
        errorCode: null
      }
    }
    const events = []
    const cleanup = musicTransportSourceWiring(audio, 'proxy-a.mp3', 4, {
      currentAudio: () => audio,
      transportRef,
      updateTransport: event => events.push(event),
      onPlaybackStep: () => {},
      invalidatePlay: () => events.push({ type: 'invalidate-play' })
    })
    assert.deepStrictEqual(audio.log.slice(0, 3), ['pause', 'src:proxy-a.mp3', 'load'])
    audio.dispatch('loadedmetadata')
    audio.dispatch('canplay')
    assert.deepStrictEqual(events.filter(event => event.type !== 'invalidate-play').slice(0, 2).map(event => event.type), ['loadedmetadata', 'canplay'])
    transportRef.current = { ...transportRef.current, sourceToken: 5 }
    cleanup()
    assert.strictEqual(audio.log[3], 'pause', 'source cleanup must pause the old element')
    assert.strictEqual(events.at(-1).type, 'invalidate-play')
    const nextCleanup = musicTransportSourceWiring(audio, 'proxy-b.mp3', 5, {
      currentAudio: () => audio,
      transportRef,
      updateTransport: event => events.push(event),
      onPlaybackStep: () => {},
      invalidatePlay: () => events.push({ type: 'invalidate-play' })
    })
    assert.deepStrictEqual(audio.log.slice(4, 7), ['pause', 'src:proxy-b.mp3', 'load'])
    nextCleanup()

  })
}

checkSourceChangePausesBeforeAssignment()

async function checkPlayPromiseOwnership() {
  contractCheck('play-promise-ownership', () => {})
  const deferred = () => {
    let resolve
    let reject
    const promise = new Promise((nextResolve, nextReject) => {
      resolve = nextResolve
      reject = nextReject
    })
    return { promise, resolve, reject }
  }
  const updates = []
  const errors = []
  const transportRef = { current: { sourceToken: 7, status: 'ready_paused', ready: true, playing: false } }
  const intentRef = { current: 0 }
  const first = deferred()
  const audio = { play: () => first.promise }
  const staleSuccess = musicTransportPlayAttempt(
    audio,
    transportRef,
    intentRef,
    7,
    event => updates.push(event),
    message => errors.push(message)
  )
  staleSuccess.cancel()
  first.resolve()
  await staleSuccess.promise
  assert.deepStrictEqual(updates, [], 'cancelled play success must not commit playing')
  assert.deepStrictEqual(errors, [], 'cancelled play success must not report an error')

  const staleReject = deferred()
  transportRef.current = { sourceToken: 8, status: 'ready_paused', ready: true, playing: false }
  const oldSource = musicTransportPlayAttempt(
    { play: () => staleReject.promise },
    transportRef,
    intentRef,
    7,
    event => updates.push(event),
    message => errors.push(message)
  )
  staleReject.reject(new Error('old source'))
  await oldSource.promise
  assert.deepStrictEqual(updates, [], 'stale rejection must not mutate the new source')
  assert.deepStrictEqual(errors, [], 'stale rejection must not leak an error after source switch')

  const currentReject = deferred()
  transportRef.current = { sourceToken: 8, status: 'ready_paused', ready: true, playing: false }
  const current = musicTransportPlayAttempt(
    { play: () => currentReject.promise },
    transportRef,
    intentRef,
    8,
    event => updates.push(event),
    message => errors.push(message)
  )
  currentReject.reject(new Error('blocked'))
  await current.promise
  assert.deepStrictEqual(JSON.parse(JSON.stringify(updates)), [{ type: 'play_rejected', sourceToken: 8 }])
  assert.deepStrictEqual(JSON.parse(JSON.stringify(errors)), ['The playback proxy could not be played.'])

}

function labelAsyncCheck(id, promise) {
  return promise.catch(error => {
    const stack = error.stack
    error.message = `${id}: ${error.message}`
    if (stack) error.stack = `${error.name}: ${error.message}\n${stack.split('\n').slice(1).join('\n')}`
    throw error
  })
}

const playPromiseOwnership = labelAsyncCheck('play-promise-ownership', checkPlayPromiseOwnership())

function checkLoopPlaybackContinuation() {
  contractCheck('loop-playback-continuation', () => {
    const state = {
      status: 'playing',
      sourceToken: 4,
      mediaDuration: 11.9995,
      logicalTransportTime: 11.2,
      ready: true,
      playing: true,
      errorCode: null
    }
    const looped = musicTransportPlaybackStep(
      state,
      11.9995,
      2,
      12,
      12,
      11.9995,
      true,
      { mediaOut: musicTransportMediaOut, observePhysical: musicObservePhysical }
    )
    assert.strictEqual(looped.shouldContinue, true)
    assert.strictEqual(looped.shouldResume, true)
    const deferred = {}
    deferred.promise = new Promise(resolve => { deferred.resolve = resolve })
    const audio = {
      currentTime: 11.9995,
      playCalls: 0,
      play() {
        this.playCalls += 1
        return deferred.promise
      }
    }
    musicTransportContinuePlayback(audio, looped)
    assert.strictEqual(audio.currentTime, 2, 'loop must seek the physical element to exact IN')
    assert.strictEqual(audio.playCalls, 1, 'ended loop must resume the same audio element')
    deferred.resolve()

  })
}

checkLoopPlaybackContinuation()

function checkPlaybackEndpointContract() {
  contractCheck('playback-endpoint-contract', () => {
    const state = {
      status: 'playing',
      sourceToken: 4,
      mediaDuration: 11.9995,
      logicalTransportTime: 11.2,
      ready: true,
      playing: true,
      errorCode: null
    }
    const options = { mediaOut: musicTransportMediaOut, observePhysical: musicObservePhysical }
    const coarse = musicTransportPlaybackStep(state, 11.9995, 2, 12, 12, 11.9995, false, options)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(coarse)), {
      ...state,
      status: 'ready_paused',
      logicalTransportTime: 12,
      playing: false,
      physicalSeekTime: 11.9995,
      shouldPause: true,
      shouldContinue: false
    })
    const looped = musicTransportPlaybackStep(state, 11.9995, 2, 12, 12, 11.9995, true, options)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(looped)), {
      ...state,
      logicalTransportTime: 2,
      physicalSeekTime: 2,
      shouldPause: false,
      shouldContinue: true,
      shouldResume: true
    })
    const between = musicTransportPlaybackStep(state, 7.25, 2, 12, 12, 11.9995, false, options)
    assert.strictEqual(between.logicalTransportTime, 7.25)
    assert.strictEqual(between.physicalSeekTime, null)
    assert.strictEqual(between.shouldPause, false)
  })
}

checkPlaybackEndpointContract()

function checkPausedScrubCoalescing() {
  contractCheck('paused-scrub-coalescing', () => {
    const seekCalls = []
    const seekLogical = (position, evidenceDuration, mediaDuration) => {
      seekCalls.push([position, evidenceDuration, mediaDuration])
      return musicSeekLogical(position, evidenceDuration, mediaDuration)
    }
    const options = { seekLogical }
    const base = {
      status: 'playing',
      sourceToken: 4,
      mediaDuration: 19.9995,
      logicalTransportTime: 1,
      ready: true,
      playing: true,
      errorCode: null
    }
    let scrub = musicTransportScrubTransition(base, { type: 'begin' }, 20, 19.9995, options)
    scrub = musicTransportScrubTransition(scrub, { type: 'move', position: 2 }, 20, 19.9995, options)
    scrub = musicTransportScrubTransition(scrub, { type: 'move', position: 7.25 }, 20, 19.9995, options)
    assert.strictEqual(scrub.logicalTransportTime, 7.25)
    assert.strictEqual(scrub.playing, false)
    assert.strictEqual(scrub.seekScheduled, true)
    assert.deepStrictEqual(seekCalls, [])
    scrub = musicTransportScrubTransition(scrub, { type: 'frame' }, 20, 19.9995, options)
    assert.deepStrictEqual(seekCalls, [[7.25, 20, 19.9995]])
    assert.strictEqual(scrub.physicalSeekTime, 7.25)
    scrub = musicTransportScrubTransition(scrub, { type: 'move', position: 20 }, 20, 19.9995, options)
    scrub = musicTransportScrubTransition(scrub, { type: 'end', position: 20 }, 20, 19.9995, options)
    assert.deepStrictEqual(seekCalls, [[7.25, 20, 19.9995], [20, 20, 19.9995]])
    assert.strictEqual(scrub.logicalTransportTime, 20)
    assert.strictEqual(scrub.physicalSeekTime, 19.9995)
    assert.strictEqual(scrub.playing, false)
  })
}

checkPausedScrubCoalescing()

function checkErrorScrubIsInert() {
  contractCheck('error-scrub-inert', () => {
    const errorState = {
      status: 'error',
      sourceToken: 4,
      mediaDuration: null,
      logicalTransportTime: 4,
      ready: false,
      playing: false,
      errorCode: 'media_mismatch'
    }
    const seekCalls = []
    const result = musicTransportScrubTransition(errorState, { type: 'begin' }, 20, null, {
      seekLogical: (...args) => { seekCalls.push(args); return musicSeekLogical(...args) }
    })
    const moved = musicTransportScrubTransition(result, { type: 'move', position: 10 }, 20, null, {
      seekLogical: (...args) => { seekCalls.push(args); return musicSeekLogical(...args) }
    })
    const ended = musicTransportScrubTransition(moved, { type: 'end', position: 10 }, 20, null, {
      seekLogical: (...args) => { seekCalls.push(args); return musicSeekLogical(...args) }
    })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(ended)), JSON.parse(JSON.stringify(errorState)))
    assert.deepStrictEqual(seekCalls, [])

  })
}

checkErrorScrubIsInert()

function checkErrorStatePlayheadKeyboardInert() {
  contractCheck('error-state-playhead-keyboard-inert', () => {
    class KeyboardAudio {
      constructor() {
        this.listeners = new Map()
        this._src = ''
        this._currentTime = 0
        this.duration = 20
        this.paused = true
        this.assignments = []
      }
      get src() { return this._src }
      set src(value) { this._src = value }
      get currentTime() { return this._currentTime }
      set currentTime(value) { this.assignments.push(value); this._currentTime = value }
      addEventListener(type, listener) { this.listeners.set(type, listener) }
      removeEventListener(type) { this.listeners.delete(type) }
      dispatch(type) { this.listeners.get(type)?.() }
      pause() { this.paused = true; this.dispatch('pause') }
      load() {}
      play() { this.paused = false; return Promise.resolve() }
    }
    const audio = new KeyboardAudio()
    const harness = mountMusicTimeline({
      source: 'C:/private/track.wav',
      analysis: {
        proxy_path: 'proxy/keyboard.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: () => {},
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    })
    audio.dispatch('loadedmetadata')
    audio.dispatch('canplay')
    let playhead = flattenRendered(harness.render()).find(element => element.props?.['aria-label'] === 'Playhead')
    assert.ok(playhead, 'ready transport must render the real Playhead slider')
    playhead.props.onKeyDown({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
    // Changed by fs-music P8 (was: 0.01 s per arrow): one arrow is one frame at 24 fps.
    assert.strictEqual(audio.currentTime, 1 / 24, 'ready-paused keyboard seek must reach the physical media element')
    assert.strictEqual(harness.slots[5]?.value?.logicalTransportTime, 1 / 24, 'ready-paused keyboard seek must update logical time')
    harness.render()

    audio.dispatch('error')
    const errorTransport = harness.slots[5]?.value
    assert.strictEqual(errorTransport?.status, 'error')
    assert.strictEqual(errorTransport?.ready, false)
    harness.render()
    playhead = flattenRendered(harness.tree()).find(element => element.props?.['aria-label'] === 'Playhead')
    assert.ok(playhead, 'error transport must retain the real Playhead slider')
    const before = {
      physicalTime: audio.currentTime,
      assignments: [...audio.assignments],
      logicalTime: harness.slots[5]?.value?.logicalTransportTime,
      ariaValue: playhead.props['aria-valuenow'],
      rafCount: harness.pendingRafCount()
    }
    playhead.props.onKeyDown({
      key: 'ArrowRight',
      shiftKey: true,
      preventDefault: () => {}
    })
    assert.strictEqual(audio.currentTime, before.physicalTime, 'error-state keyboard seek must not assign physical currentTime')
    assert.deepStrictEqual(audio.assignments, before.assignments, 'error-state keyboard seek must not add a physical assignment')
    assert.strictEqual(harness.slots[5]?.value?.logicalTransportTime, before.logicalTime, 'error-state keyboard seek must not change logical time')
    assert.strictEqual(flattenRendered(harness.tree()).find(element => element.props?.['aria-label'] === 'Playhead').props['aria-valuenow'], before.ariaValue, 'error-state keyboard seek must not change rendered playhead')
    assert.strictEqual(harness.pendingRafCount(), before.rafCount, 'error-state keyboard seek must not schedule a RAF')
  })
}

checkErrorStatePlayheadKeyboardInert()

function checkSelectionMutationWiring() {
  contractCheck('selection-mutation-wiring', () => {
    const options = { normalizeSelection: musicNormalizeSelection }
    const shortTrack = { start: 0, end: 1 }
    const mutations = [
      ['handle-in', 2.75],
      ['handle-out', 0.25],
      ['snap-in', 2.5],
      ['snap-out', 0.5],
      ['range-nudge', 1.25],
      ['range-pointer', { start: 1.5, end: 2 }],
      ['field-in', 2.25],
      ['field-out', 0.75],
      ['field-length', 1]
    ]
    for (const [mode, value] of mutations) {
      const next = musicSelectionMutation(shortTrack, mode, value, 3, 20, options)
      assert.deepStrictEqual(JSON.parse(JSON.stringify(next)), { start: 0, end: 3 }, `${mode}: short track must use decoded-second minimum`)
    }
    const normalizedBeforeMutation = musicSelectionMutation({ start: 9, end: 9.5 }, 'handle-in', 8, 10, 10, options)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(normalizedBeforeMutation)), { start: 5, end: 10 }, 'selection mutation must normalize before applying a handle edit')

  })
}

checkSelectionMutationWiring()

checkWaveformHandleKeyboardRuntime()

function checkWaveformPointerRuntimeInput() {
  contractCheck('waveform-pointer-runtime-input', () => {
    const makeWaveform = selection => {
      const changes = []
      const scrubStarts = []
      const harness = mountMusicWaveform({
        duration: 20,
        peaks: [],
        bucketsPerSecond: 1,
        analysis: { beats: [], downbeats: [], sections: [] },
        selection,
        viewStart: 0,
        viewEnd: 20,
        playhead: selection.start,
        maxGenerationSeconds: 20,
        onSelectionChange: value => changes.push(value),
        onScrubStart: value => scrubStarts.push(value),
        onScrubMove: () => {},
        onScrubEnd: () => {},
        disabled: false
      })
      const elements = flattenRendered(harness.tree())
      const canvas = elements.find(element => element.type === 'canvas')
      const track = elements.find(element => typeof element.props?.onPointerMove === 'function' && typeof element.props?.onPointerUp === 'function')
      const inHandle = elements.find(element => element.props?.['aria-label'] === 'In point')
      const outHandle = elements.find(element => element.props?.['aria-label'] === 'Out point')
      const range = elements.find(element => element.props?.['aria-label'] === 'Move selected range')
      assert.ok(canvas && track && inHandle && outHandle && range, 'real waveform pointer targets must be mounted')
      assert.match(String(range.props.className), /border/, 'selection body must expose a visible boundary')
      assert.strictEqual(range.props['aria-disabled'], false, 'selection body must expose enabled state')
      for (const [handle, label] of [[inHandle, 'IN'], [outHandle, 'OUT']]) {
        assert.strictEqual(handle.props['aria-disabled'], false, `${label} handle must expose enabled state`)
        const visible = flattenRendered(handle.props.children)
        assert.ok(visible.some(element => element.props?.children === label), `${label} handle must have a visible on-canvas label`)
        assert.ok(visible.some(element => /w-0\.5/.test(String(element.props?.className))), `${label} handle must have a widened visible stroke`)
      }
      const event = (currentTarget, clientX) => ({
        currentTarget,
        clientX,
        pointerId: 1,
        altKey: false,
        preventDefault: () => {},
        stopPropagation: () => {}
      })
      return { harness, changes, scrubStarts, canvas, track, inHandle, outHandle, range, event }
    }

    const pointerIn = makeWaveform({ start: 0, end: 10 })
    pointerIn.inHandle.props.onPointerDown(pointerIn.event(pointerIn.inHandle, 0))
    assert.deepStrictEqual(JSON.parse(JSON.stringify(pointerIn.changes.at(-1))), { start: 0, end: 10 }, 'pointer In must use the actual pointer time')

    const pointerOut = makeWaveform({ start: 0, end: 10 })
    pointerOut.outHandle.props.onPointerDown(pointerOut.event(pointerOut.outHandle, 45))
    assert.deepStrictEqual(JSON.parse(JSON.stringify(pointerOut.changes.at(-1))), { start: 0, end: 9 }, 'pointer Out must use the actual pointer time')

    const rangePointer = makeWaveform({ start: 0, end: 10 })
    rangePointer.range.props.onPointerDown(rangePointer.event(rangePointer.range, 25))
    rangePointer.track.props.onPointerMove(rangePointer.event(rangePointer.track, 50))
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rangePointer.changes.at(-1) || null)), { start: 5, end: 15 }, 'normal range-body drag must move the selection')
    assert.deepStrictEqual(rangePointer.scrubStarts, [], 'normal range-body drag must not start scrubbing')

    const rangeKeyboard = makeWaveform({ start: 0, end: 10 })
    let keyboardPrevented = false
    rangeKeyboard.range.props.onKeyDown({
      key: 'ArrowRight',
      shiftKey: false,
      preventDefault: () => { keyboardPrevented = true }
    })
    assert.strictEqual(keyboardPrevented, true)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(rangeKeyboard.changes.at(-1))), { start: 0.01, end: 10.01 }, 'range keyboard must use the decoded-second nudge')

    const handleKeyboard = makeWaveform({ start: 0, end: 10 })
    handleKeyboard.inHandle.props.onKeyDown({ key: 'ArrowRight', shiftKey: true, altKey: false, preventDefault: () => {} })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(handleKeyboard.changes.at(-1))), { start: 0.1, end: 10 }, 'handle keyboard must use the 0.1-second Shift step')

    class NumericAudio {
      constructor() {
        this.listeners = new Map()
        this._src = ''
        this.currentTime = 0
        this.duration = 20
        this.paused = true
      }
      get src() { return this._src }
      set src(value) { this._src = value }
      addEventListener(type, listener) { this.listeners.set(type, listener) }
      removeEventListener(type) { this.listeners.delete(type) }
      dispatch(type) { this.listeners.get(type)?.() }
      pause() { this.paused = true; this.dispatch('pause') }
      load() {}
      play() { this.paused = false; return Promise.resolve() }
    }
    const numericChanges = []
    const audio = new NumericAudio()
    const timeline = mountMusicTimeline({
      source: 'C:/private/track.wav',
      analysis: {
        proxy_path: 'proxy/numeric.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: value => numericChanges.push(value),
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    })
    audio.dispatch('loadedmetadata')
    audio.dispatch('canplay')
    timeline.render()
    const inField = timeline.inputs.filter(input => input['aria-label'] === 'In time').at(-1)
    assert.ok(inField, 'numeric IN editor must be mounted')
    inField.onBlur({ target: { value: '2.250' }, currentTarget: { value: '2.250' } })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(numericChanges.at(-1))), { start: 2.25, end: 10 }, 'numeric IN must reach the real selection callback')
  })
}

checkDefaultInteriorPointerScrub()

checkExplicitRangeMoveGesture()

checkWaveformPointerRuntimeInput()

function checkDefaultInteriorPointerScrub() {
  contractCheck('default-interior-pointer-scrub', () => {
    const makeInteriorWaveform = () => {
      const scrubStarts = []
      const scrubMoves = []
      const scrubEnds = []
      const changes = []
      const harness = mountMusicWaveform({
        duration: 20,
        peaks: [],
        bucketsPerSecond: 1,
        analysis: { beats: [], downbeats: [], sections: [] },
        selection: { start: 0, end: 10 },
        viewStart: 0,
        viewEnd: 20,
        playhead: 0,
        maxGenerationSeconds: 20,
        onSelectionChange: value => changes.push(value),
        onScrubStart: value => scrubStarts.push(value),
        onScrubMove: value => scrubMoves.push(value),
        onScrubEnd: value => scrubEnds.push(value),
        disabled: false
      })
      return { harness, scrubStarts, scrubMoves, scrubEnds, changes }
    }
    const plainEvent = (clientX, currentTarget = {}) => ({
      currentTarget,
      clientX,
      pointerId: 7,
      altKey: false,
      shiftKey: false,
      preventDefault: () => {},
      stopPropagation: () => {}
    })
    const canvasCase = makeInteriorWaveform()
    const canvasElements = flattenRendered(canvasCase.harness.tree())
    const canvas = canvasElements.find(element => element.type === 'canvas')
    assert.ok(canvas, 'the real detail canvas must be mounted')
    canvas.props.onPointerDown(plainEvent(25))
    assert.deepStrictEqual(canvasCase.scrubStarts, [5], 'an ordinary non-edge interior pointer must scrub at the pointer time')
    assert.deepStrictEqual(canvasCase.changes, [], 'an ordinary interior pointer must leave the selection unchanged')

    const overlayCase = makeInteriorWaveform()
    const overlayElements = flattenRendered(overlayCase.harness.tree())
    const range = overlayElements.find(element => element.props?.['aria-label'] === 'Move selected range')
    assert.ok(range, 'the real interior hit target must be mounted')
    const track = overlayElements.find(element => typeof element.props?.onPointerMove === 'function' && typeof element.props?.onPointerUp === 'function')
    assert.ok(track, 'the real scrub track container must be mounted')
    range.props.onPointerDown(plainEvent(25))
    assert.deepStrictEqual(overlayCase.scrubStarts, [], 'an ordinary pointer on the selection surface must move the range, not scrub')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(overlayCase.changes.at(-1))), { start: 0, end: 10 }, 'range drag must begin from the current selection')
    track.props.onPointerMove(plainEvent(50))
    assert.deepStrictEqual(JSON.parse(JSON.stringify(overlayCase.changes.at(-1))), { start: 5, end: 15 }, 'range drag must move the selection at the pointer time')
    assert.deepStrictEqual(overlayCase.scrubMoves, [], 'selection-body drag must not emit scrub moves')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(overlayCase.changes.at(-1))), { start: 5, end: 15 }, 'selection-body drag must preserve the selection span')
    track.props.onPointerUp(plainEvent(50))
    assert.deepStrictEqual(overlayCase.scrubEnds, [], 'selection-body drag must not emit a scrub end')

    const selections = []
    const audio = {
      listeners: new Map(),
      currentTime: 0,
      duration: 20,
      paused: true,
      src: '',
      addEventListener(type, listener) { this.listeners.set(type, listener) },
      removeEventListener(type) { this.listeners.delete(type) },
      dispatch(type) { this.listeners.get(type)?.() },
      pause() { this.paused = true },
      load() {},
      play() { this.paused = false; return Promise.resolve() }
    }
    const timeline = mountMusicTimeline({
      source: 'C:/private/interior-scrub.wav',
      analysis: {
        proxy_path: 'proxy/interior-scrub.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: value => selections.push(value),
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    })
    audio.dispatch('loadedmetadata')
    audio.dispatch('canplay')
    timeline.render()
    timeline.waveform().onScrubStart(5)
    timeline.waveform().onScrubMove(5)
    const scrubFrame = [...timeline.rafCallbacks.keys()][0]
    assert.ok(scrubFrame, 'an interior scrub must coalesce its physical seek through one animation frame')
    timeline.runRaf(scrubFrame)
    timeline.waveform().onScrubEnd(5)
    timeline.render()
    assert.strictEqual(timeline.slots[5]?.value?.logicalTransportTime, 5, 'an interior scrub must publish the logical playhead immediately')
    assert.deepStrictEqual(selections, [], 'an interior scrub must not reach the selection callback')
    const playhead = flattenRendered(timeline.tree()).find(element => element.props?.['aria-label'] === 'Playhead')
    assert.strictEqual(playhead?.props?.['aria-valuenow'], 5, 'an interior scrub must move the visible playhead')
  })
}

function checkExplicitRangeMoveGesture() {
  contractCheck('explicit-range-move-gesture', () => {
    const scrubStarts = []
    const changes = []
    const harness = mountMusicWaveform({
      duration: 20,
      peaks: [],
      bucketsPerSecond: 1,
      analysis: { beats: [], downbeats: [], sections: [] },
      selection: { start: 0, end: 10 },
      viewStart: 0,
      viewEnd: 20,
      playhead: 0,
      maxGenerationSeconds: 20,
      onSelectionChange: value => changes.push(value),
      onScrubStart: value => scrubStarts.push(value),
      onScrubMove: () => {},
      onScrubEnd: () => {},
      disabled: false
    })
    const elements = flattenRendered(harness.tree())
    const range = elements.find(element => element.props?.['aria-label'] === 'Move selected range')
    assert.ok(range, 'the dedicated range-move target must remain mounted')
    const track = elements.find(element => typeof element.props?.onPointerMove === 'function' && typeof element.props?.onPointerUp === 'function')
    assert.ok(track, 'the real scrub track container must be mounted')
    const target = {}
    const shifted = clientX => ({
      currentTarget: target,
      clientX,
      pointerId: 7,
      altKey: false,
      shiftKey: true,
      preventDefault: () => {},
      stopPropagation: () => {}
    })
    range.props.onPointerDown(shifted(25))
    assert.deepStrictEqual(scrubStarts, [], 'an explicit range move must not scrub')
    track.props.onPointerMove(shifted(50))
    assert.deepStrictEqual(JSON.parse(JSON.stringify(changes.at(-1))), { start: 5, end: 15 }, 'Shift+drag on the dedicated move target must move the range at pointer position')
    let prevented = false
    range.props.onKeyDown({
      key: 'ArrowRight',
      shiftKey: false,
      preventDefault: () => { prevented = true }
    })
    assert.strictEqual(prevented, true)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(changes.at(-1))), { start: 0.01, end: 10.01 }, 'the dedicated move target must keep its decoded-second keyboard path')
  })
}

function checkNumericOutRuntime() {
  contractCheck('numeric-out-runtime', () => {
    const audio = {
      listeners: new Map(),
      currentTime: 0,
      duration: 20,
      paused: true,
      src: '',
      addEventListener(type, listener) { this.listeners.set(type, listener) },
      removeEventListener(type) { this.listeners.delete(type) },
      pause() { this.paused = true },
      load() {},
      play() { this.paused = false; return Promise.resolve() }
    }
    const selections = []
    const harness = mountMusicTimeline({
      source: 'C:/private/track.wav',
      analysis: {
        proxy_path: 'proxy/numeric-out.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: value => selections.push(value),
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    })
    harness.render()
    const outField = harness.inputs.filter(input => input['aria-label'] === 'Out time').at(-1)
    assert.ok(outField, 'numeric OUT editor must be mounted independently')
    assert.strictEqual(typeof outField.onChange, 'function')
    assert.strictEqual(typeof outField.onBlur, 'function')
    const event = { target: { value: '12.250' }, currentTarget: { value: '12.250' } }
    outField.onChange(event)
    outField.onBlur(event)
    assert.ok(selections.at(-1), 'numeric OUT must invoke the parent callback')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(selections.at(-1))), { start: 0, end: 12.25 }, 'numeric OUT must apply the decoded-second endpoint through the real callback')
  })
}

checkNumericOutRuntime()

function checkNumericLengthRuntime() {
  contractCheck('numeric-length-runtime', () => {
    const audio = {
      listeners: new Map(),
      currentTime: 0,
      duration: 20,
      paused: true,
      src: '',
      addEventListener(type, listener) { this.listeners.set(type, listener) },
      removeEventListener(type) { this.listeners.delete(type) },
      pause() { this.paused = true },
      load() {},
      play() { this.paused = false; return Promise.resolve() }
    }
    const selections = []
    const harness = mountMusicTimeline({
      source: 'C:/private/track.wav',
      analysis: {
        proxy_path: 'proxy/numeric-length.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 4.5, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: value => selections.push(value),
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    })
    harness.render()
    const lengthField = harness.inputs.filter(input => input['aria-label'] === 'Length time').at(-1)
    assert.ok(lengthField, 'numeric Length editor must be mounted independently')
    assert.strictEqual(lengthField.type, 'number')
    assert.strictEqual(lengthField.min, 5)
    assert.strictEqual(lengthField.max, 20)
    assert.strictEqual(lengthField.step, 1)
    assert.strictEqual(typeof lengthField.onChange, 'function')
    assert.strictEqual(typeof lengthField.onBlur, 'function')
    const event = { target: { value: '6.250' }, currentTarget: { value: '6.250' } }
    lengthField.onChange(event)
    lengthField.onBlur(event)
    assert.ok(selections.at(-1), 'numeric Length must invoke the parent callback')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(selections.at(-1))), { start: 4.5, end: 10.75 }, 'numeric Length must apply the decoded-second duration through the real callback')
    assert.strictEqual(Number(selections.at(-1).end - selections.at(-1).start), 6.25, 'numeric Length must preserve the requested decoded-second span')
  })
}

checkNumericLengthRuntime()

function checkFormatMusicTimeRollover() {
  contractCheck('format-music-time-rollover', () => {
    assert.strictEqual(formatMusicTime(59.9999, true), '1:00.000')
    assert.strictEqual(formatMusicTime(119.9999, true), '2:00.000')
    assert.strictEqual(formatMusicTime(3599.9999, true), '60:00.000')
    assert.strictEqual(formatMusicTime(59.9994, true), '0:59.999')
    assert.strictEqual(formatMusicTime(5, true), '0:05.000')
    assert.strictEqual(formatMusicTime(65.5, true), '1:05.500')
    assert.strictEqual(formatMusicTime(0, true), '0:00.000')
    assert.strictEqual(formatMusicTime(-3, true), '0:00.000')
    assert.strictEqual(formatMusicTime(59.999, false), '1:00.00')
    assert.strictEqual(formatMusicTime(5, false), '0:05.00')
    assert.doesNotMatch(formatMusicTime(59.9999, true), /:60\./)
    assert.doesNotMatch(formatMusicTime(3599.9999, true), /:60\./)
    assert.doesNotMatch(formatMusicTime(59.999, false), /:60\./)
    const edgeTicks = musicTimeRulerTicks(59.99985, 60.00035, 400)
    const rolloverTick = edgeTicks.find(tick => tick.time === 59.9999)
    assert.ok(rolloverTick, 'the ruler edge fixture must project the millisecond-boundary tick')
    assert.strictEqual(rolloverTick.label, '1:00.000')
  })
}

checkFormatMusicTimeRollover()

function checkSelectionEditInvariant() {
  contractCheck('selection-edit-invariant', () => {
    const options = {
      normalizeSelection: musicNormalizeSelection,
      seekLogical: musicSeekLogical
    }
    const entries = [
      ['pointer-handle', { start: 8, end: 8.1 }],
      ['keyboard-nudge', { start: 9.99, end: 10 }],
      ['numeric-in-out', { start: 14, end: 14.1 }],
      ['numeric-length', { start: 17, end: 17.2 }],
      ['range-move', { start: 18, end: 18.2 }]
    ]
    const base = {
      status: 'playing',
      sourceToken: 4,
      mediaDuration: 20,
      logicalTransportTime: 2,
      ready: true,
      playing: true,
      errorCode: null
    }
    for (const [entry, requested] of entries) {
      const result = musicTransportSelectionEdit(base, requested, 20, 20, options)
      assert.ok(result, `${entry}: edit must normalize`)
      assert.ok(result.selection.end - result.selection.start >= 5, `${entry}: decoded minimum span`)
    }
    const inRange = musicTransportSelectionEdit(base, { start: 0, end: 10 }, 20, 20, options)
    assert.ok(inRange, 'in-range edit must normalize')
    assert.strictEqual(inRange.shouldPause, false, 'in-range edit must not request pause')
    assert.strictEqual(inRange.physicalSeekTime, null, 'in-range edit must not request a physical seek')
    const below = musicTransportSelectionEdit(base, { start: 8, end: 8.1 }, 20, 20, options)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(below.transport)), {
      ...base,
      status: 'ready_paused',
      logicalTransportTime: 8,
      playing: false
    })
    assert.strictEqual(below.physicalSeekTime, 8)
    assert.strictEqual(below.shouldPause, true, 'out-of-range edit must request pause')
    const above = musicTransportSelectionEdit({ ...base, logicalTransportTime: 19 }, { start: 0, end: 0.1 }, 20, 20, options)
    assert.strictEqual(above.transport.logicalTransportTime, 5)
    assert.strictEqual(above.transport.playing, false)
    assert.strictEqual(above.physicalSeekTime, 5)
    assert.strictEqual(above.shouldPause, true, 'out-of-range upper edit must request pause')
    const short = musicTransportSelectionEdit({ ...base, mediaDuration: 3, logicalTransportTime: 1 }, { start: 1, end: 1.1 }, 3, 20, options)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(short.selection)), { start: 0, end: 3 })

  })
}

checkSelectionEditInvariant()

function checkVisibilityPause() {
  contractCheck('visibility-pause-no-resume', () => {
    let observeCalls = 0
    const state = {
      status: 'playing',
      sourceToken: 4,
      mediaDuration: 19.9995,
      logicalTransportTime: 19.5,
      ready: true,
      playing: true,
      errorCode: null
    }
    const observed = musicTransportVisibilityTransition(
      state,
      { type: 'hidden', physicalTime: 19.9995 },
      20,
      20,
      19.9995,
      {
        observePhysical: (...args) => {
          observeCalls += 1
          return musicObservePhysical(...args)
        },
        mediaOut: musicTransportMediaOut
      }
    )
    assert.strictEqual(observeCalls, 1)
    assert.strictEqual(observed.status, 'ready_paused')
    assert.strictEqual(observed.playing, false)
    assert.strictEqual(observed.logicalTransportTime, 20)
    assert.strictEqual(observed.cancelAnimation, true)
    assert.strictEqual(observed.visibilityPaused, true)
    const visible = musicTransportVisibilityTransition(
      observed,
      { type: 'visible' },
      20,
      20,
      19.9995,
      { observePhysical: () => { throw new Error('visible must not observe again') }, mediaOut: musicTransportMediaOut }
    )
    assert.strictEqual(visible.republishLogicalTransportTime, 20)
    assert.strictEqual(visible.shouldResume, false)
    assert.strictEqual(visible.playing, false)
  })
}

checkVisibilityPause()

async function checkMusicSurfaceVisibilityWiring() {
  contractCheck('music-surface-visibility-wiring', () => {})
  class SurfaceAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this._currentTime = 7.25
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pauseCalls = 0
      this.timeAssignments = []
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    get currentTime() { return this._currentTime }
    set currentTime(value) { this.timeAssignments.push({ value, stack: new Error().stack }); this._currentTime = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.pauseCalls += 1; this.paused = true; this.dispatch('pause') }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      this.dispatch('play')
      let resolve
      const promise = new Promise(nextResolve => { resolve = nextResolve })
      this.pending = { promise, resolve }
      return promise
    }
  }
  const audio = new SurfaceAudio()
  let observeCalls = 0
  Object.defineProperty(audio, 'currentTime', { get() { observeCalls += 1; return this._currentTime }, set(value) { this.timeAssignments.push({ value, stack: new Error().stack }); this._currentTime = value } })
  const props = {
    source: 'C:/private/track.wav',
    analysis: {
      proxy_path: 'proxy/surface.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 0, end: 10 },
    approvedRoots: [],
    audio,
    surfaceVisible: true,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  }
  const harness = mountMusicTimeline(props)
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  harness.render()
  const playButton = flattenRendered(harness.tree()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'surface lifecycle fixture must expose Play selection')
  playButton.props.onClick()
  harness.render()
  assert.strictEqual(audio.currentTime, 7.25, `play must preserve the physical test position, got ${audio.currentTime}`)
  assert.strictEqual(harness.slots[5]?.value?.playing, true, 'surface fixture must enter current-source playing state')
  const waveform = harness.waveform()
  assert.ok(waveform, 'surface lifecycle fixture must expose the real waveform')
  waveform.onScrubStart(2)
  waveform.onScrubMove(7.5)
  harness.render()
  const resumedPlayButton = flattenRendered(harness.tree()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(resumedPlayButton, 'scrubbed surface must expose a fresh Play selection control')
  resumedPlayButton.props.onClick()
  harness.render()
  const pendingPlaybackRaf = [...harness.rafCallbacks.keys()][0]
  const pendingScrubRaf = [...harness.rafCallbacks.keys()][1]
  assert.ok(pendingPlaybackRaf && pendingScrubRaf, 'playing surface must own display and scrub RAFs')
  assert.deepStrictEqual(audio.timeAssignments, [], `unexpected pre-hide physical assignments ${JSON.stringify(audio.timeAssignments)}`)
  // Changed by w21-gatefix (w20-song AUD-013, 541815e4, owner-approved: the song keeps playing across pages; Logic /
  // Resolve keep the transport running; another player starting pauses it, covered live by W20Song): switching away
  // from Music no longer pauses. As strict as the old pin, on the new rule: no pause call, no physical time write, the
  // transport stays playing with its display and scrub RAFs, and returning neither re-plays nor seeks.
  const pauseCallsBeforeHide = audio.pauseCalls
  props.surfaceVisible = false
  observeCalls = 0
  harness.render()
  assert.strictEqual(audio.paused, false, 'switching away from Music keeps the real audio element playing (AUD-013)')
  assert.strictEqual(audio.pauseCalls, pauseCallsBeforeHide, 'switching away from Music must not call pause()')
  assert.strictEqual(harness.pendingRafCount(), 2, 'the hidden surface keeps following the song (display and scrub RAFs stay)')
  assert.ok(!harness.cancelledRafIds.includes(pendingPlaybackRaf))
  assert.strictEqual(harness.slots[5]?.value?.status, 'playing')
  assert.strictEqual(harness.slots[5]?.value?.playing, true)
  assert.deepStrictEqual(audio.timeAssignments, [], `leaving Music must not move the physical position; assignments=${JSON.stringify(audio.timeAssignments)}`)
  audio.pending.resolve()
  await audio.pending.promise
  await new Promise(resolve => setImmediate(resolve))
  props.surfaceVisible = true
  harness.render()
  assert.strictEqual(audio.playCalls, 2, 'returning to Music must not start playback a second time')
  assert.strictEqual(audio.pauseCalls, pauseCallsBeforeHide, 'returning to Music must not pause')
  assert.strictEqual(harness.slots[5]?.value?.playing, true)
  assert.deepStrictEqual(audio.timeAssignments, [], `returning to Music must not seek; assignments=${JSON.stringify(audio.timeAssignments)}`)
}

const musicSurfaceVisibilityWiring = labelAsyncCheck('music-surface-visibility-wiring', checkMusicSurfaceVisibilityWiring())

function checkRafDisplayClock() {
  contractCheck('raf-display-clock', () => {
    const state = {
      status: 'playing',
      sourceToken: 4,
      mediaDuration: 19.9995,
      logicalTransportTime: 11,
      ready: true,
      playing: true,
      errorCode: null
    }
    const frame = musicTransportRafStep(state, 19.9995, 2, 20, 20, 19.9995, false, {
      playbackStep: musicTransportPlaybackStep,
      mediaOut: musicTransportMediaOut,
      observePhysical: musicObservePhysical
    })
    assert.strictEqual(frame.logicalTransportTime, 20)
    assert.strictEqual(frame.physicalSeekTime, 19.9995)
    assert.strictEqual(frame.displayOnly, true)

  })
}

checkRafDisplayClock()

function checkViewportFollowAndOverviewOwnership() {
  contractCheck('viewport-follow-and-overview-ownership', () => {
    const followed = musicTransportViewportFollow(0, 5, 8, 20, true, false, { reveal: musicTransportRevealPlayhead })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(followed)), {
      viewStart: 3,
      viewEnd: 8,
      viewCenter: 5.5,
      followSuspended: false,
      revealAvailable: false
    })
    const suspended = musicTransportViewportFollow(0, 5, 8, 20, true, true)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(suspended)), {
      viewStart: 0,
      viewEnd: 5,
      viewCenter: 2.5,
      followSuspended: true,
      revealAvailable: true
    })
    const revealed = musicTransportRevealPlayhead(0, 5, 18, 20)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(revealed)), {
      viewStart: 15,
      viewEnd: 20,
      viewCenter: 17.5
    })

  })
}

checkViewportFollowAndOverviewOwnership()

function checkDetailTimeRuler() {
  contractCheck('detail-time-ruler', () => {
    const broad = musicTimeRulerTicks(0, 10, 400)
    assert.ok(broad.length > 1, 'a broad detail range must project multiple ruler ticks')
    assert.ok(broad.length <= 120, 'ruler tick count must remain finite and bounded')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(broad.map(tick => tick.time))), [0, 2, 4, 6, 8, 10])
    assert.ok(broad.every(tick => tick.time >= 0 && tick.time <= 10 && /^\d+:\d{2}\.\d{3}$/.test(tick.label)))

    const panned = musicTimeRulerTicks(2, 12, 400)
    assert.ok(panned.length > 1)
    assert.strictEqual(panned[0].time, 2, 'panned ruler must begin at the visible decoded range')
    assert.ok(panned.every(tick => tick.time >= 2 && tick.time <= 12))
    assert.ok(panned.every(tick => parseMusicTime(tick.label) >= 2 && parseMusicTime(tick.label) <= 12))

    const zoomed = musicTimeRulerTicks(0.25, 0.75, 400)
    assert.ok(zoomed.length > 1)
    assert.ok(zoomed.every(tick => tick.time >= 0.25 && tick.time <= 0.75))
    assert.ok(zoomed.some(tick => tick.label === '0:00.300'), 'zoomed labels must retain milliseconds')
    assert.strictEqual(musicTimeRulerTicks(1, 1, 400).length, 0)
    assert.strictEqual(musicTimeRulerTicks(NaN, 1, 400).length, 0)
    assert.strictEqual(musicTimeRulerTicks(0, 10, 0).length, 0)

    const harness = mountMusicWaveform({
      width: 400,
      duration: 20,
      peaks: [],
      bucketsPerSecond: 1,
      analysis: { beats: [], downbeats: [], sections: [] },
      selection: { start: 2, end: 12 },
      viewStart: 2,
      viewEnd: 12,
      playhead: 7,
      maxGenerationSeconds: 20,
      onSelectionChange: () => {},
      onScrubStart: () => {},
      onScrubMove: () => {},
      onScrubEnd: () => {},
      disabled: false
    })
    const labels = harness.drawingContext.fillTextCalls.map(call => call[0])
    assert.ok(labels.length > 1, `detail canvas must draw multiple time labels: ${JSON.stringify(labels)} calls=${JSON.stringify(harness.drawingContext.fillTextCalls)}`)
    assert.ok(labels.every(label => /^\d+:\d{2}\.\d{3}$/.test(label)))
    assert.ok(labels.every(label => parseMusicTime(label) >= 2 && parseMusicTime(label) <= 12))

  })
}

checkDetailTimeRuler()

function checkRenderedLengthBounds() {
  contractCheck('rendered-length-bounds', () => {
    const makeAudio = duration => ({
      listeners: new Map(),
      currentTime: 0,
      duration,
      paused: true,
      src: '',
      addEventListener(type, listener) { this.listeners.set(type, listener) },
      removeEventListener(type) { this.listeners.delete(type) },
      pause() { this.paused = true },
      load() {},
      play() { this.paused = false; return Promise.resolve() }
    })
    const renderLength = (duration, decodedDuration = duration) => {
      const harness = mountMusicTimeline({
        source: 'C:/private/track.wav',
        analysis: {
          proxy_path: 'proxy/length.wav',
          decoded_audio: { duration_seconds: decodedDuration },
          beats: [],
          downbeats: [],
          sections: [],
          accents: []
        },
        peaks: { peaks: [], buckets_per_sec: 1 },
        selection: { start: 0, end: Math.min(5, duration) },
        approvedRoots: [],
        audio: makeAudio(duration),
        onPickTrack: () => {},
        onAnalysis: () => {},
        onPeaks: () => {},
        onSelection: () => {},
        onInsertTimestamp: () => {},
        onAddKeyframe: () => {}
      })
      harness.render()
      return {
        input: harness.inputs.filter(value => value['aria-label'] === 'Length time').at(-1),
        harness
      }
    }
    const short = renderLength(3)
    assert.ok(short.input, 'short decoded track must render a numeric Length input')
    assert.strictEqual(short.input.min, 3)
    assert.strictEqual(short.input.max, 3)
    assert.strictEqual(Number(short.input.value), 3)
    assert.ok(Number(short.input.value) >= short.input.min && Number(short.input.value) <= short.input.max)

    const regular = renderLength(10)
    assert.ok(regular.input)
    assert.strictEqual(regular.input.min, 5)
    assert.strictEqual(regular.input.max, 10)
    assert.ok(Number(regular.input.value) >= regular.input.min && Number(regular.input.value) <= regular.input.max)

    const malformed = renderLength(3, '3')
    assert.strictEqual(malformed.input, undefined, 'malformed decoded duration must not advertise numeric length bounds')

  })
}

checkRenderedLengthBounds()

function checkKeyboardTransportBehavior() {
  contractCheck('keyboard-transport-behavior', () => {
    assert.strictEqual(musicTransportKeyboardAction(' ', { tagName: 'DIV', isContentEditable: false }), 'toggle')
    assert.strictEqual(musicTransportKeyboardAction('Spacebar', { tagName: 'CANVAS', isContentEditable: false }), 'toggle')
    assert.strictEqual(musicTransportKeyboardAction('Enter', { tagName: 'DIV', isContentEditable: false }), null)
  })
}

checkKeyboardTransportBehavior()

function checkKeyboardEditableExclusion() {
  contractCheck('keyboard-editable-exclusion', () => {
    for (const target of [
      { tagName: 'INPUT', isContentEditable: false },
      { tagName: 'TEXTAREA', isContentEditable: false },
      { tagName: 'SELECT', isContentEditable: false },
      { tagName: 'DIV', isContentEditable: true },
      { tagName: 'DIV', role: 'textbox', isContentEditable: false },
      { tagName: 'BUTTON', isContentEditable: false },
      { tagName: 'SPAN', parentElement: { tagName: 'BUTTON', isContentEditable: false } }
    ]) {
      assert.strictEqual(
        musicTransportKeyboardAction(' ', target),
        null,
        `${target.tagName}: editable/interactive target must not toggle`
      )
    }
    const getAttributeTarget = {
      tagName: 'DIV',
      isContentEditable: false,
      getAttribute: name => (name === 'role' ? 'textbox' : null)
    }
    assert.strictEqual(musicTransportKeyboardAction(' ', getAttributeTarget), null)

  })
}

checkKeyboardEditableExclusion()

function checkOverviewKeyboardAlternative() {
  contractCheck('overview-keyboard-alternative', () => {
    verifyOverviewSurface()
    assert.strictEqual(musicTransportOverviewStep(5, 'ArrowRight', false, 4, 20), 7)
    assert.strictEqual(musicTransportOverviewStep(5, 'ArrowLeft', true, 4, 20), 1)
    assert.strictEqual(musicTransportOverviewStep(5, 'Home', false, 4, 20), 0)
    assert.strictEqual(musicTransportOverviewStep(5, 'End', false, 4, 20), 20)
    assert.strictEqual(musicTransportOverviewStep(5, 'Enter', false, 4, 20), null)

  })
}

checkOverviewKeyboardAlternative()

async function checkComponentTransportWiring() {
  contractCheck('component-transport-wiring', () => {})
  class DeferredAudio {
    constructor() {
      this.listeners = new Map()
      this.log = []
      this._src = ''
      this.currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this.log.push(`src:${value}`); this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type, listener) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() {
      this.log.push('pause')
      this.paused = true
    }
    load() { this.log.push('load') }
    play() {
      this.playCalls += 1
      this.log.push('play')
      this.paused = false
      this.dispatch('play')
      let resolve
      let reject
      const promise = new Promise((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      this.pending = { promise, resolve, reject }
      return promise
    }
  }
  const audio = new DeferredAudio()
  const harness = mountMusicTimeline({
    source: 'C:/Users/artist/private/project/secret.wav',
    analysis: {
      proxy_path: 'proxy/secret.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 0, end: 5 },
    approvedRoots: [],
    audio,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  })
  assert.deepStrictEqual(audio.log.slice(0, 3), ['pause', `src:${mediaStreamUrl('proxy/secret.wav')}`, 'load'])
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  let tree = harness.render()
  let elements = flattenRendered(tree)
  let playButton = elements.find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'mounted component must expose the play control')
  assert.strictEqual(playButton.props.disabled, false)
  playButton.props.onClick()
  assert.strictEqual(audio.playCalls, 1)
  harness.document.visibilityState = 'hidden'
  harness.document.dispatch('visibilitychange')
  assert.strictEqual(audio.paused, true, 'hidden visibility must pause the real audio element')
  audio.pending.resolve()
  await audio.pending.promise
  await new Promise(resolve => setImmediate(resolve))
  tree = harness.render()
  elements = flattenRendered(tree)
  playButton = elements.find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.strictEqual(harness.slots[5]?.value?.playing, false, `hidden pause transport=${JSON.stringify(harness.slots[5]?.value)} log=${JSON.stringify(audio.log)}`)
  assert.ok(playButton, 'a hidden pause must remain paused after the deferred play resolves')
  assert.strictEqual(playButton.props['aria-pressed'], false)

}

const componentTransportWiring = labelAsyncCheck('component-transport-wiring', checkComponentTransportWiring())

async function checkDataUrlFallbackRuntime() {
  contractCheck('data-url-fallback-runtime', () => {})
  class FallbackAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this.currentTime = 0
      this.duration = 0
      this.paused = true
      this.log = []
    }
    get src() { return this._src }
    set src(value) { this.log.push(`src:${value}`); this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type, listener) {
      if (this.listeners.get(type) === listener) this.listeners.delete(type)
    }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.log.push('pause'); this.paused = true; this.dispatch('pause') }
    load() { this.log.push('load') }
    play() { this.paused = false; return Promise.resolve() }
  }

  let resolveDataUrl
  let readCalls = 0
  const readPromise = new Promise(resolve => { resolveDataUrl = resolve })
  const dataUrl = 'data:audio/wav;base64,ZmFrZS13YXY='
  // w39-p4-sdk / w39-p4-fix: the second try reads the proxy through the Hermes SDK folder door (ctx.files.readDataUrl),
  // only inside a folder the artist granted Continuo (C:/proxy here), by grant id and relative path. The host types
  // pictures only, so the sound arrives as application/octet-stream and the product retypes it by extension.
  const sdkFiles = {
    folders: async () => [{ id: 'grant-proxy', name: 'proxy', path: 'C:/proxy' }],
    readDataUrl: (folder, rel) => {
      readCalls += 1
      assert.strictEqual(folder, 'grant-proxy')
      assert.strictEqual(rel, 'fallback.wav')
      return readPromise.then(url => ({ ok: true, url: url.replace(/^data:audio\/wav;/, 'data:application/octet-stream;') }))
    }
  }
  const audio = new FallbackAudio()
  const harness = mountMusicTimeline({
    source: 'C:/private/fallback.wav',
    analysis: {
      proxy_path: 'C:/proxy/fallback.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 0, end: 10 },
    approvedRoots: [],
    audio,
    files: sdkFiles,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  })

  assert.strictEqual(audio.src, mediaStreamUrl('C:/proxy/fallback.wav'))
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  assert.strictEqual(harness.slots[5]?.value?.errorCode, 'media_invalid', 'zero-duration canplay must enter the media-invalid path')
  harness.render()
  // The door resolves the grant list first (one promise turn), then reads.
  await new Promise(resolve => setImmediate(resolve))
  assert.strictEqual(readCalls, 1, 'the invalid proxy must trigger one deferred read through the SDK folder door')
  assert.strictEqual(audio.src, mediaStreamUrl('C:/proxy/fallback.wav'))
  harness.render()
  await new Promise(resolve => setImmediate(resolve))
  assert.strictEqual(readCalls, 1, 'the fallback is read once per proxy')

  resolveDataUrl(dataUrl)
  await readPromise
  await new Promise(resolve => setImmediate(resolve))
  harness.render()
  assert.strictEqual(audio.src, dataUrl, 'the resolved data URL, retyped to audio/wav, must replace the proxy playback source')

  audio.duration = 20.0004
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  harness.render()
  const transport = harness.slots[5]?.value
  assert.strictEqual(transport?.status, 'ready_paused')
  assert.strictEqual(transport?.ready, true)
  assert.ok(transport?.mediaDuration > 0)
  assert.strictEqual(transport.mediaDuration, 20.0004)
  harness.unmount()
}

const dataUrlFallbackRuntime = labelAsyncCheck('data-url-fallback-runtime', checkDataUrlFallbackRuntime())

async function checkAnalysisHydrationRuntime() {
  contractCheck('analysis-hydration-runtime', () => {})
  const calls = []
  const analyses = []
  const peaks = []
  const cachedAnalysis = {
    schema: 'flux3.music/6',
    duration: 20,
    decoded_audio: { duration_seconds: 20 },
    proxy_path: 'proxy/hydrated.wav',
    beats: [],
    downbeats: [],
    sections: [],
    accents: []
  }
  const audio = {
    currentTime: 0,
    duration: 0,
    paused: true,
    addEventListener() {},
    removeEventListener() {},
    pause() {},
    load() {}
  }
  const harness = mountMusicTimeline({
    source: 'C:/private/hydrated.wav',
    analysis: null,
    peaks: null,
    selection: null,
    approvedRoots: [],
    audio,
    surfaceVisible: true,
    // fs-inout (E18): a visible mount opens the song (/music/open: length, peaks, proxy and the analysis stored for this
    // file content). It never analyses: no /music/analyze, no /music/analyse/start. Was: /music/analyze then /music/peaks.
    rest: async route => {
      calls.push(route)
      return route === '/music/open'
        ? { ok: true, track_sha256: 'f'.repeat(64), duration: 20, proxy_path: 'proxy/hydrated.wav', peaks: [], buckets_per_sec: 1, analysed: true, analysis: cachedAnalysis, engines: [], default_engine: 'librosa' }
        : { error: 'not expected' }
    },
    onPickTrack: () => {},
    onAnalysis: (result, source) => analyses.push({ result, source }),
    onPeaks: result => peaks.push(result),
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(calls, ['/music/open'], 'visible Music mount must open the song (stored analysis and peaks) without analysing it')
  assert.strictEqual(analyses.length, 1)
  assert.strictEqual(analyses[0].result, cachedAnalysis)
  assert.strictEqual(analyses[0].source, 'C:/private/hydrated.wav')
  assert.deepStrictEqual(JSON.parse(JSON.stringify(peaks)), [{ peaks: [], buckets_per_sec: 1 }], 'the peaks of the opened song reach the host once')
  harness.render()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(calls, ['/music/open'], 'same-source rerender must not hydrate twice')

  const remoteCalls = []
  mountMusicTimeline({
    source: 'https://example.test/track.wav',
    analysis: null,
    peaks: null,
    selection: null,
    approvedRoots: [],
    audio,
    surfaceVisible: true,
    rest: async route => {
      remoteCalls.push(route)
      return {}
    },
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepStrictEqual(remoteCalls, [], 'remote URLs must not trigger local analysis hydration')
}

const analysisHydrationRuntime = labelAsyncCheck('analysis-hydration-runtime', checkAnalysisHydrationRuntime())

async function checkCurrentPlayEventThenReject() {
  contractCheck('current-play-event-then-reject', () => {})
  class RejectingAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this.currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.paused = true; this.dispatch('pause') }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      this.dispatch('play')
      let resolve
      let reject
      const promise = new Promise((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      this.pending = { promise, resolve, reject }
      return promise
    }
  }
  const audio = new RejectingAudio()
  const harness = mountMusicTimeline({
    source: 'C:/private/track.wav',
    analysis: {
      proxy_path: 'proxy/reject.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 0, end: 10 },
    approvedRoots: [],
    audio,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  })
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  let playButton = flattenRendered(harness.render()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'current-source play control must be available')
  playButton.props.onClick()
  assert.strictEqual(harness.slots[5]?.value?.status, 'playing', 'the fixture must emit the early current-source play event')
  assert.strictEqual(audio.paused, false)
  audio.pending.reject(new Error('blocked by policy'))
  await audio.pending.promise.catch(() => undefined)
  await new Promise(resolve => setImmediate(resolve))
  harness.render()
  const transport = harness.slots[5]?.value
  assert.strictEqual(transport.status, 'ready_paused', `rejected current play must leave a finite paused state: ${JSON.stringify(transport)}`)
  assert.strictEqual(transport.playing, false, `rejected current play must not remain playing: ${JSON.stringify(transport)}`)
  assert.strictEqual(transport.errorCode, 'media_play_rejected')
  assert.strictEqual(audio.paused, true, 'a rejected play must not leave the media element falsely playing')
}

const currentPlayEventThenReject = labelAsyncCheck('current-play-event-then-reject', checkCurrentPlayEventThenReject())

async function checkPlaySuccessClearsError() {
  contractCheck('play-success-clears-error', () => {})
  class DeferredPlayAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this._currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    get currentTime() { return this._currentTime }
    set currentTime(value) { this._currentTime = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type, listener) {
      if (this.listeners.get(type) === listener) this.listeners.delete(type)
    }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.paused = true; this.dispatch('pause') }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      this.dispatch('play')
      let resolve
      let reject
      const promise = new Promise((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      this.pending = { promise, resolve, reject }
      return promise
    }
  }
  const audio = new DeferredPlayAudio()
  const selections = []
  const harness = mountMusicTimeline({
    source: 'C:/private/retry-play.wav',
    analysis: {
      proxy_path: 'proxy/retry-play.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 0, end: 10 },
    approvedRoots: [],
    audio,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: value => selections.push(value),
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  })
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  const playControl = () => flattenRendered(harness.render()).find(element => element.type === 'button' && (element.props?.['aria-label'] === 'Play selection' || element.props?.['aria-label'] === 'Pause selection'))
  const firstControl = playControl()
  assert.ok(firstControl, 'retry fixture must expose the real play control')
  firstControl.props.onClick()
  assert.strictEqual(audio.playCalls, 1)
  audio.pending.reject(new Error('blocked once'))
  await audio.pending.promise.catch(() => undefined)
  await new Promise(resolve => setImmediate(resolve))
  harness.render()
  const rejected = harness.slots[5]?.value
  assert.strictEqual(rejected?.errorCode, 'media_play_rejected')
  assert.strictEqual(rejected?.playing, false)
  const renderedError = () => flattenRendered(harness.tree()).find(element => element.type === 'p' && element.props?.children === 'The playback proxy could not be played.')
  assert.ok(renderedError(), 'a rejected first play must render its finite local error')
  playControl().props.onClick()
  assert.strictEqual(audio.playCalls, 2, 'a second same-source play must be attempted')
  audio.pending.resolve()
  await audio.pending.promise
  await new Promise(resolve => setImmediate(resolve))
  harness.render()
  const playing = harness.slots[5]?.value
  assert.strictEqual(playing?.playing, true, 'a resolved second play must reach playing transport')
  assert.strictEqual(playing?.status, 'playing')
  assert.strictEqual(renderedError(), undefined, 'a successful same-source play must clear the stale local error')
  assert.deepStrictEqual(selections, [], 'the retry fixture must not move the selection')
  const staleUpdates = []
  const staleErrors = []
  const staleTransportRef = { current: { sourceToken: 11, status: 'ready_paused', ready: true, playing: false } }
  const staleIntentRef = { current: 0 }
  let releaseStale
  const gate = new Promise(resolve => { releaseStale = resolve })
  const staleAttempt = musicTransportPlayAttempt(
    { play: () => gate },
    staleTransportRef,
    staleIntentRef,
    11,
    event => staleUpdates.push(event),
    message => staleErrors.push(message)
  )
  staleAttempt.cancel()
  releaseStale()
  await staleAttempt.promise
  assert.deepStrictEqual(staleUpdates, [], 'a cancelled play success must not commit transport truth')
  assert.deepStrictEqual(staleErrors, [], 'a cancelled play success must not touch the local error')
}

const playSuccessClearsError = labelAsyncCheck('play-success-clears-error', checkPlaySuccessClearsError())

async function checkLatePlayEventOwnership() {
  contractCheck('late-play-event-ownership', () => {})
  class OwnedAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this.currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.paused = true; this.dispatch('pause') }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      this.dispatch('play')
      let resolve
      let reject
      const promise = new Promise((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      this.pending = { promise, resolve, reject }
      return promise
    }
  }
  const audio = new OwnedAudio()
  const props = {
    source: 'C:/private/late-play.wav',
    analysis: {
      proxy_path: 'proxy/late-play.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 3.25, end: 10 },
    approvedRoots: [],
    audio,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  }
  const harness = mountMusicTimeline(props)
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  const playButton = flattenRendered(harness.render()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'late-play fixture must expose the real Play selection control')
  playButton.props.onClick()
  assert.strictEqual(harness.slots[5]?.value?.playing, true, 'a synchronous current-source play event must commit a valid attempt')
  assert.strictEqual(audio.playCalls, 1)
  const pending = audio.pending
  harness.document.visibilityState = 'hidden'
  harness.document.dispatch('visibilitychange')
  assert.strictEqual(audio.paused, true, 'hidden cancellation must pause the physical element')
  assert.strictEqual(harness.slots[5]?.value?.playing, false)
  pending.resolve()
  await pending.promise
  await new Promise(resolve => setImmediate(resolve))
  audio.dispatch('play')
  harness.render()
  assert.strictEqual(harness.slots[5]?.value?.playing, false, 'a late current-source play event after cancellation must not resurrect playing')
  assert.strictEqual(harness.slots[5]?.value?.status, 'ready_paused')
  assert.strictEqual(audio.playCalls, 1, 'a late play event must not auto-resume the element')

  const staleAudio = new OwnedAudio()
  const staleUpdates = []
  const staleTransportRef = { current: { sourceToken: 9 } }
  const staleAcceptanceRef = { current: null }
  const staleCleanup = musicTransportSourceWiring(staleAudio, 'proxy/stale.wav', 8, {
    currentAudio: () => staleAudio,
    transportRef: staleTransportRef,
    playAcceptanceRef: staleAcceptanceRef,
    updateTransport: event => staleUpdates.push(event)
  })
  staleAudio.dispatch('play')
  assert.deepStrictEqual(staleUpdates, [], 'a play event from a stale source token must remain ignored')
  staleCleanup?.()
}

const latePlayEventOwnership = labelAsyncCheck('late-play-event-ownership', checkLatePlayEventOwnership())

function checkPlayResetRuntime() {
  contractCheck('play-reset-runtime', () => {})
  class ResetAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this._currentTime = 12
      this.duration = 20
      this.paused = true
      this.log = []
      this.playCalls = 0
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    get currentTime() { return this._currentTime }
    set currentTime(value) { this.log.push(`seek:${value}`); this._currentTime = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.paused = true; this.dispatch('pause') }
    load() {}
    play() {
      this.playCalls += 1
      this.log.push('play')
      this.paused = false
      this.dispatch('play')
      let resolve
      const promise = new Promise(nextResolve => { resolve = nextResolve })
      this.pending = { promise, resolve }
      return promise
    }
  }
  const audio = new ResetAudio()
  const harness = mountMusicTimeline({
    source: 'C:/private/reset.wav',
    analysis: {
      proxy_path: 'proxy/reset.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 3.25, end: 10.25 },
    approvedRoots: [],
    audio,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  })
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  harness.render()
  const waveform = harness.waveform()
  assert.ok(waveform, 'play-reset fixture must expose the real waveform')
  waveform.onScrubStart(12)
  waveform.onScrubMove(12)
  const scrubFrame = [...harness.rafCallbacks.keys()][0]
  assert.ok(scrubFrame, 'play-reset fixture must schedule the real scrub frame')
  harness.runRaf(scrubFrame)
  waveform.onScrubEnd(12)
  harness.render()
  assert.strictEqual(audio.currentTime, 12, 'play-reset fixture must begin physically outside the selection')
  assert.strictEqual(harness.slots[5]?.value?.logicalTransportTime, 12, 'play-reset fixture must begin logically outside the selection')
  const playButton = flattenRendered(harness.tree()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'play-reset fixture must expose the real Play selection control')
  const beforePlayLogLength = audio.log.length
  playButton.props.onClick()
  const newLog = audio.log.slice(beforePlayLogLength)
  assert.deepStrictEqual(newLog.slice(0, 2), ['seek:3.25', 'play'], 'Play must seek the computed IN before invoking audio.play()')
  assert.strictEqual(audio.currentTime, 3.25, 'Play must reset physical time to the exact nonzero selection IN')
  assert.strictEqual(harness.slots[5]?.value?.logicalTransportTime, 3.25, 'Play must reset logical time to the exact nonzero selection IN')
  harness.render()
  const playhead = flattenRendered(harness.tree()).find(element => element.props?.['aria-label'] === 'Playhead')
  assert.strictEqual(playhead?.props?.['aria-valuenow'], 3.25, 'Play must publish the reset position through the visible playhead')
  assert.strictEqual(audio.playCalls, 1)
  harness.unmount()
}

checkPlayResetRuntime()

function checkTimeupdateFallbackRuntime() {
  contractCheck('timeupdate-fallback-wiring', () => {})
  class TimeupdateAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this._currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    get currentTime() { return this._currentTime }
    set currentTime(value) { this._currentTime = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type, listener) {
      if (this.listeners.get(type) === listener) this.listeners.delete(type)
    }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.paused = true; this.dispatch('pause') }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      this.dispatch('play')
      return Promise.resolve()
    }
  }
  const audio = new TimeupdateAudio()
  const props = {
    source: 'C:/private/timeupdate.wav',
    analysis: {
      proxy_path: 'proxy/timeupdate.wav',
      decoded_audio: { duration_seconds: 20 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 0, end: 10 },
    approvedRoots: [],
    audio,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  }
  const harness = mountMusicTimeline(props)
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  let playButton = flattenRendered(harness.render()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'timeupdate fixture must expose the real Play selection control')
  playButton.props.onClick()
  assert.strictEqual(harness.slots[5]?.value?.playing, true, 'timeupdate fixture must enter playing state')
  const staleTimeupdate = audio.listeners.get('timeupdate')
  assert.strictEqual(typeof staleTimeupdate, 'function', 'current owned audio must register timeupdate fallback')
  audio.currentTime = 4.5
  audio.dispatch('timeupdate')
  assert.strictEqual(harness.slots[5]?.value?.logicalTransportTime, 4.5, 'current timeupdate must reach the real playback step')
  harness.render()
  let playhead = flattenRendered(harness.tree()).find(element => element.props?.['aria-label'] === 'Playhead')
  assert.strictEqual(playhead?.props?.['aria-valuenow'], 4.5, 'current timeupdate must publish the visible logical playhead')

  props.analysis = { ...props.analysis, proxy_path: 'proxy/timeupdate-next.wav' }
  harness.render()
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  harness.render()
  playButton = flattenRendered(harness.tree()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'replacement source must expose a fresh Play selection control')
  playButton.props.onClick()
  const logicalBeforeStale = harness.slots[5]?.value?.logicalTransportTime
  audio.currentTime = 6.5
  staleTimeupdate()
  assert.strictEqual(harness.slots[5]?.value?.logicalTransportTime, logicalBeforeStale, 'stale source timeupdate must not reach the replacement playback step')
  audio.dispatch('timeupdate')
  assert.strictEqual(harness.slots[5]?.value?.logicalTransportTime, 6.5, 'replacement source timeupdate must remain owned by the current source')
  harness.unmount()
  assert.strictEqual(audio.listeners.has('timeupdate'), false, 'source cleanup must remove the timeupdate fallback listener')
}

checkTimeupdateFallbackRuntime()

function checkScrubRafCleanup() {
  contractCheck('scrub-raf-cleanup', () => {
    class ScrubAudio {
      constructor() {
        this.listeners = new Map()
        this._src = ''
        this.currentTime = 0
        this.duration = 20
        this.paused = true
        this.log = []
      }
      get src() { return this._src }
      set src(value) { this._src = value }
      addEventListener(type, listener) { this.listeners.set(type, listener) }
      removeEventListener(type) { this.listeners.delete(type) }
      dispatch(type) { this.listeners.get(type)?.() }
      pause() { this.log.push('pause'); this.paused = true; this.dispatch('pause') }
      load() { this.log.push('load') }
      play() { this.paused = false; return Promise.resolve() }
    }
    const makeHarness = () => {
      const audio = new ScrubAudio()
      const props = {
        source: 'C:/private/track.wav',
        analysis: {
          proxy_path: 'proxy/a.wav',
          decoded_audio: { duration_seconds: 20 },
          beats: [],
          downbeats: [],
          sections: [],
          accents: []
        },
        peaks: { peaks: [], buckets_per_sec: 1 },
        selection: { start: 0, end: 10 },
        approvedRoots: [],
        audio,
        onPickTrack: () => {},
        onAnalysis: () => {},
        onPeaks: () => {},
        onSelection: () => {},
        onInsertTimestamp: () => {},
        onAddKeyframe: () => {}
      }
      const harness = mountMusicTimeline(props)
      audio.dispatch('loadedmetadata')
      audio.dispatch('canplay')
      return { audio, props, harness }
    }
    const startPendingScrub = ({ harness, audio }) => {
      const waveform = harness.waveform()
      assert.ok(waveform, 'mounted timeline must expose the real waveform callback boundary')
      waveform.onScrubStart(2)
      waveform.onScrubMove(4)
      const pending = [...harness.rafCallbacks.keys()]
      assert.strictEqual(pending.length, 1, 'scrub motion must own one pending RAF')
      assert.strictEqual(harness.pendingRafCount(), 1)
      return { id: pending[0], before: audio.currentTime }
    }

    const unmountCase = makeHarness()
    const unmountPending = startPendingScrub(unmountCase)
    unmountCase.harness.unmount()
    assert.strictEqual(unmountCase.harness.pendingRafCount(), 0, 'unmount must cancel pending scrub RAF')
    assert.deepStrictEqual(unmountCase.harness.cancelledRafIds, [unmountPending.id])
    assert.strictEqual(unmountCase.harness.runRaf(unmountPending.id), false)
    assert.strictEqual(unmountCase.audio.currentTime, unmountPending.before, 'post-unmount scrub callback must not seek audio')

    const sourceCase = makeHarness()
    const sourcePending = startPendingScrub(sourceCase)
    sourceCase.props.analysis.proxy_path = 'proxy/b.wav'
    sourceCase.harness.render()
    assert.strictEqual(sourceCase.harness.pendingRafCount(), 0, 'source replacement must cancel pending scrub RAF')
    assert.deepStrictEqual(sourceCase.harness.cancelledRafIds, [sourcePending.id])
    assert.strictEqual(sourceCase.harness.runRaf(sourcePending.id), false)
    assert.strictEqual(sourceCase.audio.currentTime, sourcePending.before, 'old-source scrub callback must not seek the replacement')
  })
}

checkScrubRafCleanup()

async function checkPendingPlayCancellation() {
  contractCheck('pending-play-cancellation', () => {})
  class PendingAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this.currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pauseCalls = 0
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.pauseCalls += 1; this.paused = true }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      let resolve
      let reject
      const promise = new Promise((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      this.pending = { promise, resolve, reject }
      return promise
    }
  }
  const makeHarness = () => {
    const audio = new PendingAudio()
    const props = {
      source: 'C:/private/track.wav',
      analysis: {
        proxy_path: 'proxy/pending.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: () => {},
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    }
    const harness = mountMusicTimeline(props)
    audio.dispatch('loadedmetadata')
    audio.dispatch('canplay')
    const playButton = flattenRendered(harness.render()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
    assert.ok(playButton)
    playButton.props.onClick()
    assert.strictEqual(harness.slots[5]?.value?.playing, false, 'a deferred play without a media event must remain semantically paused')
    assert.strictEqual(audio.playCalls, 1)
    return { audio, harness }
  }
  const hidden = makeHarness()
  hidden.harness.document.visibilityState = 'hidden'
  hidden.harness.document.dispatch('visibilitychange')
  assert.ok(hidden.audio.pauseCalls >= 1, 'hidden transition must pause even before a play event')
  hidden.audio.pending.resolve()
  await hidden.audio.pending.promise
  await new Promise(resolve => setImmediate(resolve))
  hidden.harness.render()
  assert.strictEqual(hidden.harness.slots[5]?.value?.playing, false, 'hidden pending play must not commit after settlement')
  assert.strictEqual(hidden.harness.slots[5]?.value?.status, 'ready_paused')
  assert.strictEqual(hidden.audio.paused, true)

  const scrub = makeHarness()
  const waveform = scrub.harness.waveform()
  assert.ok(waveform)
  waveform.onScrubStart(2)
  assert.ok(scrub.audio.pauseCalls >= 1, 'scrub must pause even before a play event')
  scrub.audio.pending.resolve()
  await scrub.audio.pending.promise
  await new Promise(resolve => setImmediate(resolve))
  scrub.harness.render()
  assert.strictEqual(scrub.harness.slots[5]?.value?.playing, false, 'scrub pending play must not commit after settlement')
  assert.strictEqual(scrub.harness.slots[5]?.value?.status, 'ready_paused')
  assert.strictEqual(scrub.audio.paused, true)
}

const pendingPlayCancellation = labelAsyncCheck('pending-play-cancellation', checkPendingPlayCancellation())

async function checkPauseEventCancelsPendingPlay() {
  contractCheck('pause-event-pending-play-invalidation', () => {})
  class PauseRaceAudio {
    constructor(emitPlay = false) {
      this.listeners = new Map()
      this._src = ''
      this.currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pauseCalls = 0
      this.emitPlay = emitPlay
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) {
      if (type === 'pause') this.paused = true
      this.listeners.get(type)?.()
    }
    pause() {
      this.pauseCalls += 1
      this.paused = true
    }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      let resolve
      let reject
      const promise = new Promise((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      this.pending = { promise, resolve, reject }
      if (this.emitPlay) this.dispatch('play')
      return promise
    }
  }
  const makeHarness = emitPlay => {
    const audio = new PauseRaceAudio(emitPlay)
    const props = {
      source: 'C:/private/pause-race.wav',
      analysis: {
        proxy_path: 'proxy/pause-race.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: () => {},
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    }
    const harness = mountMusicTimeline(props)
    audio.dispatch('loadedmetadata')
    audio.dispatch('canplay')
    const playButton = flattenRendered(harness.render()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
    assert.ok(playButton, `${emitPlay ? 'normal' : 'pause-race'} fixture must expose the real Play selection control`)
    const integersBeforePlay = integerRefsBeforePlay(harness)
    playButton.props.onClick()
    return { audio, harness, integersBeforePlay }
  }
  const runPauseRace = async settlement => {
    const { audio, harness, integersBeforePlay } = makeHarness(false)
    assert.strictEqual(audio.playCalls, 1, `${settlement}: valid current-source play attempt must start before settlement`)
    assert.strictEqual(audio.paused, false, `${settlement}: physical fixture must become playing before the pause event`)
    assert.strictEqual(harness.slots[5]?.value?.status, 'ready_paused', `${settlement}: no play event must leave semantic transport ready_paused`)
    assert.strictEqual(harness.slots[5]?.value?.playing, false, `${settlement}: no play event must leave semantic transport paused`)
    const { attemptRef, intentRef } = playTransportRefs(harness, integersBeforePlay, settlement)
    const pendingAttempt = attemptRef.current
    const intentBeforePause = intentRef.current
    assert.ok(pendingAttempt, `${settlement}: active play acceptance must be owned before pause`)
    assert.strictEqual(pendingAttempt.intent, intentBeforePause, `${settlement}: play intent must match the active acceptance before pause`)
    audio.dispatch('pause')
    assert.strictEqual(audio.paused, true, `${settlement}: current-source pause event must leave physical audio paused`)
    assert.strictEqual(attemptRef.current, null, `${settlement}: current-source pause event must invalidate active play acceptance`)
    assert.strictEqual(intentRef.current, intentBeforePause + 1, `${settlement}: current-source pause event must invalidate play intent`)
    const pausedTransport = harness.slots[5]?.value
    assert.strictEqual(pausedTransport?.status, 'ready_paused', `${settlement}: pause event must leave semantic transport ready_paused`)
    assert.strictEqual(pausedTransport?.playing, false, `${settlement}: pause event must leave semantic transport not playing`)
    if (settlement === 'resolve') audio.pending.resolve()
    else audio.pending.reject(new Error('pause event superseded play'))
    await audio.pending.promise.catch(() => undefined)
    const staleSettlement = await pendingAttempt.promise
    assert.strictEqual(staleSettlement?.status, 'stale', `${settlement}: old play settlement must be stale after current-source pause`)
    await new Promise(resolve => setImmediate(resolve))
    harness.render()
    const transport = harness.slots[5]?.value
    assert.strictEqual(transport?.status, 'ready_paused', `${settlement}: stale play settlement must leave ready_paused transport`)
    assert.strictEqual(transport?.playing, false, `${settlement}: stale play settlement must not publish playing`)
    assert.strictEqual(transport?.errorCode, null, `${settlement}: stale play settlement must not publish a current-source error`)
    assert.strictEqual(harness.slots[1]?.value, '', `${settlement}: stale play rejection must not publish a current error message`)
    assert.strictEqual(audio.paused, true, `${settlement}: stale play settlement must not resume physical audio`)
    assert.strictEqual(audio.playCalls, 1, `${settlement}: stale play settlement must not trigger another play attempt`)
  }
  await runPauseRace('resolve')
  await runPauseRace('reject')

  const staleAudio = new PauseRaceAudio(false)
  const staleUpdates = []
  let staleInvalidations = 0
  const staleTransportRef = { current: { sourceToken: 9, status: 'playing', ready: true, playing: true } }
  const staleCleanup = musicTransportSourceWiring(staleAudio, 'proxy/stale-pause.wav', 8, {
    currentAudio: () => staleAudio,
    transportRef: staleTransportRef,
    updateTransport: event => staleUpdates.push(event),
    invalidatePlay: () => { staleInvalidations += 1 }
  })
  staleInvalidations = 0
  staleAudio.dispatch('pause')
  assert.deepStrictEqual(staleUpdates, [], 'stale-source pause event must remain inert')
  assert.strictEqual(staleInvalidations, 0, 'stale-source pause event must not invalidate current play ownership')
  staleCleanup?.()

  const normal = makeHarness(true)
  assert.strictEqual(normal.audio.paused, false, 'normal current-source play path must remain physically playing')
  assert.strictEqual(normal.harness.slots[5]?.value?.status, 'playing', 'normal current-source play event must commit playing')
  assert.strictEqual(normal.harness.slots[5]?.value?.playing, true)
  const normalAttempt = playTransportRefs(normal.harness, normal.integersBeforePlay, 'normal').attemptRef.current
  normal.audio.pending.resolve()
  await normal.audio.pending.promise
  await normalAttempt.promise
  normal.harness.render()
  assert.strictEqual(normal.harness.slots[5]?.value?.status, 'playing', 'normal settled play must remain playing')
  assert.strictEqual(normal.harness.slots[5]?.value?.playing, true)
}

const pauseEventPendingPlayInvalidation = labelAsyncCheck('pause-event-pending-play-invalidation', checkPauseEventCancelsPendingPlay())

async function checkSelectionEditCancelsPendingPlay() {
  contractCheck('selection-edit-pending-play', () => {})
  class PendingSelectionAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this.currentTime = 0
      this.duration = 20
      this.paused = true
      this.playCalls = 0
      this.pauseCalls = 0
      this.pending = null
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() {
      this.pauseCalls += 1
      this.paused = true
    }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      let resolve
      let reject
      const promise = new Promise((nextResolve, nextReject) => {
        resolve = nextResolve
        reject = nextReject
      })
      this.pending = { promise, resolve, reject }
      return promise
    }
  }
  const run = async settlement => {
    const audio = new PendingSelectionAudio()
    const selections = []
    const props = {
      source: 'C:/private/track.wav',
      analysis: {
        proxy_path: 'proxy/selection-pending.wav',
        decoded_audio: { duration_seconds: 20 },
        beats: [],
        downbeats: [],
        sections: [],
        accents: []
      },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 10 },
      approvedRoots: [],
      audio,
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: value => selections.push(value),
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    }
    const harness = mountMusicTimeline(props)
    audio.dispatch('loadedmetadata')
    audio.dispatch('canplay')
    const playButton = flattenRendered(harness.render()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
    assert.ok(playButton, `${settlement}: real Play selection control is missing`)
    const integersBeforePlay = integerRefsBeforePlay(harness)
    playButton.props.onClick()
    assert.strictEqual(audio.playCalls, 1)
    assert.strictEqual(audio.paused, false, `${settlement}: fake play must become physically playing immediately`)
    assert.strictEqual(harness.slots[5]?.value?.playing, false, `${settlement}: no semantic play event means React transport stays paused`)
    const waveform = harness.waveform()
    assert.ok(waveform, `${settlement}: real waveform selection callback is missing`)
    const pauseCallsBeforeInRange = audio.pauseCalls
    const transportBeforeInRange = JSON.parse(JSON.stringify(harness.slots[5]?.value))
    const { attemptRef, intentRef } = playTransportRefs(harness, integersBeforePlay, settlement)
    const pendingAttempt = attemptRef.current
    const intentBeforeInRange = intentRef.current
    assert.ok(pendingAttempt, `${settlement}: pending play attempt must be owned before selection edit`)
    assert.strictEqual(pendingAttempt.intent, intentBeforeInRange, `${settlement}: pending play intent must be current before selection edit`)
    waveform.onSelectionChange({ start: 0, end: 8 })
    assert.strictEqual(audio.pauseCalls, pauseCallsBeforeInRange, `${settlement}: in-range selection edit must preserve pending physical play`)
    assert.strictEqual(audio.paused, false, `${settlement}: in-range edit must not physically pause pending play`)
    assert.strictEqual(attemptRef.current, pendingAttempt, `${settlement}: in-range edit must preserve pending play ownership`)
    assert.strictEqual(intentRef.current, intentBeforeInRange, `${settlement}: in-range edit must preserve pending play intent`)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(harness.slots[5]?.value)), transportBeforeInRange, `${settlement}: in-range edit must not semantically pause transport`)
    const pauseCallsBeforeOutOfRange = audio.pauseCalls
    waveform.onSelectionChange({ start: 5, end: 15 })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(selections.at(-1))), { start: 5, end: 15 })
    assert.strictEqual(audio.pauseCalls, pauseCallsBeforeOutOfRange + 1, `${settlement}: out-of-range selection edit must pause pending audio exactly once`)
    assert.strictEqual(audio.paused, true, `${settlement}: physical audio must be paused before pending play settles`)
    assert.strictEqual(harness.slots[5]?.value?.playing, false)
    assert.strictEqual(attemptRef.current, null, `${settlement}: out-of-range selection edit must invalidate pending play ownership`)
    assert.strictEqual(intentRef.current, pendingAttempt.intent + 1, `${settlement}: out-of-range selection edit must invalidate pending play intent`)
    if (settlement === 'resolve') audio.pending.resolve()
    else audio.pending.reject(new Error('selection edit superseded play'))
    await audio.pending.promise.catch(() => undefined)
    const staleSettlement = await pendingAttempt.promise
    assert.strictEqual(staleSettlement?.status, 'stale', `${settlement}: old play settlement must be stale after out-of-range edit`)
    await new Promise(resolve => setImmediate(resolve))
    harness.render()
    const transport = harness.slots[5]?.value
    assert.strictEqual(transport?.status, 'ready_paused', `${settlement}: old play settlement must leave a finite paused state: ${JSON.stringify(transport)}`)
    assert.strictEqual(transport?.playing, false, `${settlement}: old play settlement must not resurrect playing`)
    assert.strictEqual(transport?.errorCode, null, `${settlement}: stale play settlement must not publish a current-source error`)
    const pausedButton = flattenRendered(harness.tree()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
    assert.ok(pausedButton, `${settlement}: UI must remain paused after the stale settlement`)
    assert.strictEqual(pausedButton.props['aria-pressed'], false)
    assert.strictEqual(audio.paused, true, `${settlement}: physical audio must remain paused after the stale settlement`)
    assert.strictEqual(audio.playCalls, 1, `${settlement}: stale settlement must not trigger another play attempt`)
  }
  await run('resolve')
  await run('reject')
}

const selectionEditPendingPlay = labelAsyncCheck('selection-edit-pending-play', checkSelectionEditCancelsPendingPlay())

async function checkLoopContinuationOneShot() {
  contractCheck('loop-continuation-one-shot', () => {})
  class LoopAudio {
    constructor() {
      this.listeners = new Map()
      this._src = ''
      this.currentTime = 0
      this.duration = 11.9995
      this.paused = true
      this.playCalls = 0
    }
    get src() { return this._src }
    set src(value) { this._src = value }
    addEventListener(type, listener) { this.listeners.set(type, listener) }
    removeEventListener(type) { this.listeners.delete(type) }
    dispatch(type) { this.listeners.get(type)?.() }
    pause() { this.paused = true; this.dispatch('pause') }
    load() {}
    play() {
      this.playCalls += 1
      this.paused = false
      this.dispatch('play')
      return Promise.resolve()
    }
  }
  const audio = new LoopAudio()
  const props = {
    source: 'C:/private/loop-track.wav',
    analysis: {
      proxy_path: 'proxy/loop-track.wav',
      decoded_audio: { duration_seconds: 12 },
      beats: [],
      downbeats: [],
      sections: [],
      accents: []
    },
    peaks: { peaks: [], buckets_per_sec: 1 },
    selection: { start: 2, end: 12 },
    approvedRoots: [],
    audio,
    onPickTrack: () => {},
    onAnalysis: () => {},
    onPeaks: () => {},
    onSelection: () => {},
    onInsertTimestamp: () => {},
    onAddKeyframe: () => {}
  }
  const harness = mountMusicTimeline(props)
  audio.dispatch('loadedmetadata')
  audio.dispatch('canplay')
  let playButton = flattenRendered(harness.render()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Play selection')
  assert.ok(playButton, 'loop component fixture must expose Play selection')
  const loopButton = flattenRendered(harness.tree()).find(element => element.type === 'button' && element.props?.['aria-label'] === 'Loop selection')
  assert.ok(loopButton, 'loop component fixture must expose Loop selection')
  loopButton.props.onClick()
  playButton.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  harness.render()
  assert.strictEqual(audio.playCalls, 1, 'initial play must be exactly one attempt')
  assert.strictEqual(harness.slots[5]?.value?.playing, true)
  const firstRaf = [...harness.rafCallbacks.keys()][0]
  assert.ok(firstRaf, 'playing loop fixture must schedule a display RAF')
  audio.currentTime = 11.9995
  assert.strictEqual(harness.runRaf(firstRaf), true)
  assert.strictEqual(audio.currentTime, 2, 'loop endpoint must seek the physical element to exact IN')
  assert.strictEqual(audio.playCalls, 2, 'crossing one loop endpoint must make exactly one continuation play attempt')
  const secondRaf = [...harness.rafCallbacks.keys()][0]
  assert.ok(secondRaf, 'loop continuation must schedule a subsequent display RAF')
  audio.currentTime = 2.5
  assert.strictEqual(harness.runRaf(secondRaf), true, 'subsequent below-endpoint display RAF must execute')
  assert.strictEqual(audio.playCalls, 2, 'below-endpoint display progress must not replay the audio element')
  assert.strictEqual(harness.slots[5]?.value?.playing, true)
}

const loopContinuationOneShot = labelAsyncCheck('loop-continuation-one-shot', checkLoopContinuationOneShot())

function checkRendererPathPrivacy() {
  contractCheck('renderer-path-privacy', () => {
    const canary = 'C:/Users/artist/private/project/secret.wav'
    const tree = renderMusicTimeline({
      source: canary,
      analysis: { decoded_audio: { duration_seconds: 20 }, beats: [], downbeats: [], sections: [], accents: [] },
      peaks: { peaks: [], buckets_per_sec: 1 },
      selection: { start: 0, end: 5 },
      approvedRoots: [],
      onPickTrack: () => {},
      onAnalysis: () => {},
      onPeaks: () => {},
      onSelection: () => {},
      onInsertTimestamp: () => {},
      onAddKeyframe: () => {}
    })
    const elements = flattenRendered(tree)
    const sourceLabel = elements.find(element => element.props?.children === basename(canary) && Object.prototype.hasOwnProperty.call(element.props, 'title'))
    assert.ok(sourceLabel, 'rendered source basename must remain inspectable')
    assert.strictEqual(sourceLabel.props.title, basename(canary), 'renderer title must contain only the basename')
    const exposedProps = elements.flatMap(element => {
      const props = element.props || {}
      return ['title', 'aria-label', 'aria-valuetext']
        .filter(key => props[key] === canary)
        .map(key => ({ key, value: props[key] }))
    })
    assert.deepStrictEqual(exposedProps, [], 'no rendered title/ARIA prop may contain the full source path')
    const visibleText = elements
      .flatMap(element => (typeof element.props?.children === 'string' ? [element.props.children] : []))
    assert.strictEqual(visibleText.includes(canary), false, 'visible renderer text must not contain the full source path')

  })
}

checkRendererPathPrivacy()

function checkKeyboardTransportControls() {
  contractCheck('keyboard-transport-controls', () => {
    verifyTransportSurface()
    assert.strictEqual(musicTransportKeyboardStep(4, 'ArrowRight', false, 20), 4.01)
    assert.strictEqual(musicTransportKeyboardStep(4, 'ArrowLeft', true, 20), 3.9)
    assert.strictEqual(musicTransportKeyboardStep(0, 'ArrowLeft', false, 20), 0)
    assert.strictEqual(musicTransportKeyboardStep(20, 'ArrowRight', true, 20), 20)
    assert.strictEqual(musicTransportKeyboardStep(4, 'Enter', false, 20), null)

  })
}

checkKeyboardTransportControls()

function checkVisibleRangeFollowWiring() {
  contractCheck('visible-range-follow-wiring', () => {
    verifyOverviewSurface()

  })
}

checkVisibleRangeFollowWiring()

async function checkTimingDraftInitialRead() {
  contractCheck('timing-draft-initial-read', () => {})
  const expectedDefault = {
    tempo: { mode: 'inherit', selected_candidate_id: null, bpm: null, beat_unit: 'quarter', grid_source: 'inherit', confirmed_by_artist: false },
    meter: { mode: 'inherit', numerator: null, denominator: null, regions: [], confirmed_by_artist: false },
    downbeat: { mode: 'inherit', anchor_seconds: null, confirmed_by_artist: false },
    sections: [],
    lyrics: null
  }
  assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingDefaultBody())), expectedDefault)
  const mutatedDefault = musicTimingDefaultBody()
  mutatedDefault.tempo.mode = 'fixed'
  mutatedDefault.meter.regions.push({ region_id: 'meter.artist.00' })
  assert.deepStrictEqual(
    JSON.parse(JSON.stringify(musicTimingDefaultBody())),
    expectedDefault,
    'the default body must be detached on every call'
  )
  const body = { tempo: { mode: 'fixed', bpm: 120 }, sections: [] }
  const clone = musicTimingCanonicalBody(body)
  assert.deepStrictEqual(JSON.parse(JSON.stringify(clone)), body)
  assert.notStrictEqual(clone, body)
  assert.notStrictEqual(clone.tempo, body.tempo)
  clone.tempo.bpm = 999
  assert.strictEqual(body.tempo.bpm, 120, 'the canonical body must be detached from its input')
  assert.throws(() => musicTimingCanonicalBody(null), /object/)
  assert.throws(() => musicTimingCanonicalBody([1, 2]), /object/)
  assert.throws(() => musicTimingCanonicalBody('tempo'), /object/)

  const trackSha256 = 'a'.repeat(64)
  const evidenceId = 'b'.repeat(64)
  const loadedValue = {
    tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 120, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true },
    meter: { mode: 'inherit', numerator: null, denominator: null, regions: [], confirmed_by_artist: false },
    downbeat: { mode: 'anchor', anchor_seconds: 10, confirmed_by_artist: true },
    sections: [{ id: 's1' }],
    lyrics: null
  }
  const draft = musicTimingInitialDraft(
    { exists: true, revision: 3, interpretation: { ...loadedValue, scope: { kind: 'project' }, revision: 3 } },
    { trackSha256, evidenceId, scope: 'project', epoch: 7 }
  )
  assert.strictEqual(draft.trackSha256, trackSha256)
  assert.strictEqual(draft.evidenceId, evidenceId)
  assert.strictEqual(draft.scope, 'project')
  assert.strictEqual(draft.epoch, 7)
  assert.strictEqual(draft.exists, true)
  assert.strictEqual(draft.revision, 3)
  assert.strictEqual(draft.generation, 0, 'an initial read must start at generation zero')
  assert.strictEqual(draft.dirty, false, 'an initial read must not be dirty')
  assert.deepStrictEqual(JSON.parse(JSON.stringify(draft.baseBody)), loadedValue)
  assert.deepStrictEqual(JSON.parse(JSON.stringify(draft.draftBody)), loadedValue)
  assert.notStrictEqual(draft.baseBody, draft.draftBody, 'base and draft bodies must be detached')
  draft.draftBody.tempo.bpm = 1
  assert.strictEqual(draft.baseBody.tempo.bpm, 120, 'draft edits must not leak into the loaded base')

  const fresh = musicTimingInitialDraft(
    { exists: false },
    { trackSha256, evidenceId, scope: 'scratch', epoch: 7 }
  )
  assert.strictEqual(fresh.exists, false)
  assert.strictEqual(fresh.revision, 0, 'a missing interpretation is Default revision 0')
  assert.deepStrictEqual(JSON.parse(JSON.stringify(fresh.baseBody)), expectedDefault)
  assert.deepStrictEqual(JSON.parse(JSON.stringify(fresh.draftBody)), expectedDefault)

  const calls = []
  const fakeRest = async (path, options) => {
    calls.push({ path, options: JSON.parse(JSON.stringify(options)) })
    return { ok: true, exists: false }
  }
  const envelope = await fetchMusicTimingDraft(fakeRest, {
    trackSha256,
    projectRef: { project_id: 'prj_example' },
    scope: 'project',
    epoch: 7,
    token: 11
  })
  assert.deepStrictEqual(calls, [{
    path: '/music/interpretation/read',
    options: {
      method: 'POST',
      body: { track_sha256: trackSha256, project_ref: { project_id: 'prj_example' } },
      timeoutMs: 30000
    }
  }])
  assert.strictEqual(envelope.token, 11)
  assert.strictEqual(envelope.epoch, 7)
  assert.deepStrictEqual(envelope.readResult, { ok: true, exists: false })
  calls.length = 0
  await fetchMusicTimingDraft(fakeRest, { trackSha256, scope: 'scratch', epoch: 7, token: 12 })
  assert.deepStrictEqual(calls, [{
    path: '/music/interpretation/read',
    options: { method: 'POST', body: { track_sha256: trackSha256 }, timeoutMs: 30000 }
  }])

}

const timingDraftInitialRead = labelAsyncCheck('timing-draft-initial-read', checkTimingDraftInitialRead())

function checkTimingDraftGenerationDirty() {
  contractCheck('timing-draft-generation-dirty', () => {
    const trackSha256 = 'a'.repeat(64)
    const evidenceId = 'b'.repeat(64)
    const draft = musicTimingInitialDraft(
      { exists: false },
      { trackSha256, evidenceId, scope: 'scratch', epoch: 3 }
    )
    const changed = musicTimingCanonicalBody({
      ...musicTimingDefaultBody(),
      tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 120, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true }
    })
    const first = musicTimingEditDraft(draft, changed)
    assert.strictEqual(first.generation, 1, 'the first timing edit must bump generation')
    assert.strictEqual(first.dirty, true, 'a changed body must mark the draft dirty')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(first.draftBody)), JSON.parse(JSON.stringify(changed)))
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(first.baseBody)),
      JSON.parse(JSON.stringify(musicTimingDefaultBody())),
      'the loaded base must survive edits'
    )
    assert.strictEqual(draft.generation, 0, 'edits must not mutate the prior draft record')
    assert.strictEqual(draft.dirty, false)
    const reserialized = JSON.parse(JSON.stringify({ ...changed, lyrics: null }))
    const sameBytes = musicTimingEditDraft(first, reserialized)
    assert.strictEqual(sameBytes.generation, 2, 'every edit bumps generation even when bytes are unchanged')
    assert.strictEqual(sameBytes.dirty, true)
    const reorderedDefault = {}
    const defaultBody = musicTimingDefaultBody()
    for (const key of ['lyrics', 'sections', 'downbeat', 'meter', 'tempo']) reorderedDefault[key] = defaultBody[key]
    const canonicalSame = musicTimingEditDraft(draft, reorderedDefault)
    assert.strictEqual(canonicalSame.generation, 1)
    assert.strictEqual(canonicalSame.dirty, false, 'dirty state must compare canonical bytes, not key order')
    const reverted = musicTimingEditDraft(first, musicTimingDefaultBody())
    assert.strictEqual(reverted.generation, 2)
    assert.strictEqual(reverted.dirty, false, 'restoring base bytes must clear dirty state')
    assert.strictEqual(reverted.trackSha256, trackSha256)
    assert.strictEqual(reverted.evidenceId, evidenceId)
    assert.strictEqual(reverted.scope, 'scratch')
    assert.strictEqual(reverted.epoch, 3)
    assert.strictEqual(reverted.revision, 0)
    assert.throws(() => musicTimingEditDraft(draft, null), /object/)
    assert.throws(() => musicTimingEditDraft(null, changed), /draft/)

  })
}

checkTimingDraftGenerationDirty()

function checkTimingPreviewRequestShape() {
  contractCheck('timing-preview-request-shape', () => {
    const trackSha256 = 'c'.repeat(64)
    const evidenceId = 'd'.repeat(64)
    const draft = musicTimingInitialDraft(
      { exists: false },
      { trackSha256, evidenceId, scope: 'project', epoch: 5 }
    )
    const edited = musicTimingEditDraft(draft, {
      ...musicTimingDefaultBody(),
      downbeat: { mode: 'anchor', anchor_seconds: 10, confirmed_by_artist: true },
      sections: [{ id: 'keep' }]
    })
    const request = musicTimingPreviewRequest(edited)
    assert.deepStrictEqual(Object.keys(request).sort(), ['evidence_id', 'track_sha256', 'value'])
    assert.strictEqual(request.track_sha256, trackSha256)
    assert.strictEqual(request.evidence_id, evidenceId)
    assert.deepStrictEqual(Object.keys(request.value).sort(), ['downbeat', 'lyrics', 'meter', 'sections', 'tempo'])
    assert.deepStrictEqual(JSON.parse(JSON.stringify(request.value)), JSON.parse(JSON.stringify(edited.draftBody)))
    assert.notStrictEqual(request.value, edited.draftBody, 'the preview body must be detached from the draft')
    request.value.tempo.mode = 'no_pulse'
    assert.strictEqual(edited.draftBody.tempo.mode, 'inherit', 'preview serialization must not leak back into the draft')
    assert.throws(() => musicTimingPreviewRequest({ ...edited, trackSha256: 'short' }), /track/)
    assert.throws(() => musicTimingPreviewRequest({ ...edited, trackSha256: 'C'.repeat(64) }), /track/)
    assert.throws(() => musicTimingPreviewRequest({ ...edited, evidenceId: null }), /evidence/)
    assert.throws(() => musicTimingPreviewRequest({ ...edited, draftBody: null }), /object/)
    assert.throws(() => musicTimingPreviewRequest(null), /draft/)

  })
}

checkTimingPreviewRequestShape()

function checkTimingPreviewCommitSchedule() {
  contractCheck('timing-preview-commit-schedule', () => {
    assert.strictEqual(MUSIC_TIMING_PREVIEW_DEBOUNCE_MS, 120, 'preview trailing debounce must be 120 ms')
    const trackSha256 = 'e'.repeat(64)
    const evidenceId = 'f'.repeat(64)
    const draft = musicTimingEditDraft(
      musicTimingInitialDraft({ exists: false }, { trackSha256, evidenceId, scope: 'project', epoch: 5 }),
      { ...musicTimingDefaultBody(), downbeat: { mode: 'anchor', anchor_seconds: 10, confirmed_by_artist: true } }
    )
    const fingerprint = musicTimingDraftFingerprint(draft)
    assert.strictEqual(typeof fingerprint, 'string')
    assert.strictEqual(musicTimingDraftFingerprint(draft), fingerprint, 'preview fingerprint must be byte-identical across runs')
    const reordered = {}
    for (const key of ['lyrics', 'sections', 'downbeat', 'meter', 'tempo']) reordered[key] = draft.draftBody[key]
    assert.strictEqual(
      musicTimingStableBytes(reordered),
      musicTimingStableBytes(draft.draftBody),
      'preview fingerprint input must be canonical across key order'
    )
    const changedBody = {
      ...musicTimingDefaultBody(),
      tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 100, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true }
    }
    const changed = musicTimingEditDraft(draft, changedBody)
    assert.notStrictEqual(musicTimingDraftFingerprint(changed), fingerprint, 'preview fingerprint must change with the complete body')
    assert.throws(() => musicTimingDraftFingerprint(null), /draft/)
    assert.throws(() => musicTimingDraftFingerprint({ ...draft, draftBody: null }), /object/)

    const dispatched = { ...musicTimingPreviewDispatch(draft), token: 1 }
    assert.strictEqual(musicTimingPreviewShouldCommit(dispatched, draft), true, 'a full-match preview must commit')
    assert.strictEqual(
      musicTimingPreviewShouldCommit({ ...dispatched, token: 9 }, draft),
      true,
      'preview commit ownership of the token stays with the caller'
    )
    const reserialized = musicTimingEditDraft(draft, JSON.parse(JSON.stringify(draft.draftBody)))
    assert.strictEqual(
      musicTimingPreviewShouldCommit(dispatched, reserialized),
      false,
      'a newer draft generation must not commit an older preview'
    )
    const sameGenerationNewBytes = { ...draft, draftBody: changedBody }
    assert.strictEqual(
      musicTimingPreviewShouldCommit(dispatched, sameGenerationNewBytes),
      false,
      'a changed draft fingerprint must not commit an older preview'
    )
    const mismatches = [
      ['track', { ...draft, trackSha256: '0'.repeat(64) }],
      ['evidence', { ...draft, evidenceId: '0'.repeat(64) }],
      ['scope', { ...draft, scope: 'scratch' }],
      ['epoch', { ...draft, epoch: 6 }]
    ]
    for (const [label, current] of mismatches) {
      assert.strictEqual(musicTimingPreviewShouldCommit(dispatched, current), false, `a ${label} mismatch must not commit the preview`)
    }
    assert.strictEqual(musicTimingPreviewShouldCommit(null, draft), false)
    assert.strictEqual(musicTimingPreviewShouldCommit(dispatched, null), false)

    const freshScheduler = () => ({ inFlight: null, pendingLatest: null, lastValid: null, debounceDueAt: null, lastToken: 0 })
    const editStep = musicTimingPreviewSchedule(freshScheduler(), { kind: 'edit', draft, now: 1000 }, 120)
    assert.strictEqual(editStep.dispatch, null, 'draft edits must debounce instead of dispatching')
    assert.strictEqual(editStep.state.debounceDueAt, 1120)
    const early = musicTimingPreviewSchedule(editStep.state, { kind: 'tick', now: 1119 }, 120)
    assert.strictEqual(early.dispatch, null, 'trailing debounce must hold preview dispatch until due')
    const defaultDebounced = musicTimingPreviewSchedule(freshScheduler(), { kind: 'edit', draft, now: 1000 })
    assert.strictEqual(defaultDebounced.state.debounceDueAt, 1120, 'the scheduler default must inherit the owned 120 ms debounce')
    const due = musicTimingPreviewSchedule(editStep.state, { kind: 'tick', now: 1120 }, 120)
    assert.ok(due.dispatch, 'due debounce must dispatch exactly one preview request')
    assert.strictEqual(due.dispatch.token, 1)
    assert.strictEqual(due.dispatch.draft, draft)
    assert.strictEqual(due.state.inFlight.token, 1, 'at most one preview request may be in flight')
    assert.strictEqual(due.state.pendingLatest, null)
    const second = musicTimingEditDraft(draft, { ...musicTimingDefaultBody() })
    const during = musicTimingPreviewSchedule(due.state, { kind: 'edit', draft: second, now: 1200 }, 120)
    assert.strictEqual(during.dispatch, null, 'a change during an in-flight preview must not dispatch')
    assert.strictEqual(during.state.inFlight.token, 1)
    const third = musicTimingEditDraft(second, { ...musicTimingDefaultBody(), sections: [{ id: 'x' }] })
    const replaced = musicTimingPreviewSchedule(during.state, { kind: 'edit', draft: third, now: 1210 }, 120)
    assert.strictEqual(replaced.state.pendingLatest, third, 'only the latest pending draft may survive')
    const settled = musicTimingPreviewSchedule(replaced.state, { kind: 'settled', token: 1, ok: true, preview: { ok: true, marker: 'first' } }, 120)
    assert.strictEqual(settled.accepted, true)
    assert.strictEqual(settled.dispatch.token, 2, 'settlement must dispatch the pending draft with a fresh token')
    assert.strictEqual(settled.dispatch.draft, third, 'settlement must dispatch only the latest pending draft')
    assert.deepStrictEqual(settled.state.lastValid, { ok: true, marker: 'first' })
    const stale = musicTimingPreviewSchedule(settled.state, { kind: 'settled', token: 1, ok: true, preview: { ok: true, marker: 'stale' } }, 120)
    assert.strictEqual(stale.accepted, false, 'a stale preview settlement must be dropped')
    assert.strictEqual(stale.dispatch, null)
    assert.deepStrictEqual(stale.state.lastValid, { ok: true, marker: 'first' }, 'a stale preview must never replace the last valid preview')
    const failedPending = musicTimingPreviewSchedule(
      musicTimingPreviewSchedule(settled.state, { kind: 'settled', token: 2, ok: false, preview: null }, 120).state,
      { kind: 'edit', draft: second, now: 1300 },
      120
    )
    assert.deepStrictEqual(
      musicTimingPreviewSchedule(failedPending.state, { kind: 'tick', now: 1420 }, 120).state.lastValid,
      { ok: true, marker: 'first' },
      'the last valid preview must be retained while a new one is updating'
    )
    const immediate = musicTimingPreviewSchedule(freshScheduler(), { kind: 'pointer-release', draft, now: 1000 }, 120)
    assert.ok(immediate.dispatch, 'pointer release must dispatch immediately without debounce')
    assert.strictEqual(immediate.dispatch.token, 1)
    assert.strictEqual(immediate.state.debounceDueAt, null)
    const busyRelease = musicTimingPreviewSchedule(due.state, { kind: 'pointer-release', draft: second, now: 1300 }, 120)
    assert.strictEqual(busyRelease.dispatch, null, 'pointer release during flight must wait for settlement')
    assert.strictEqual(busyRelease.state.pendingLatest, second)
    const flushed = musicTimingPreviewSchedule(busyRelease.state, { kind: 'settled', token: 1, ok: true, preview: { ok: true, marker: 'busy' } }, 120)
    assert.strictEqual(flushed.dispatch.draft, second, 'settlement must flush the pointer-release draft')
    assert.throws(() => musicTimingPreviewSchedule(null, { kind: 'tick', now: 0 }, 120), /state/)
    assert.throws(() => musicTimingPreviewSchedule(freshScheduler(), null, 120), /event/)
    assert.throws(() => musicTimingPreviewSchedule(freshScheduler(), { kind: 'hover', now: 0 }, 120), /unknown/)

  })
}

checkTimingPreviewCommitSchedule()

async function checkTimingReadEpochTokenGuard() {
  contractCheck('timing-read-epoch-token-guard', () => {})
  const current = { epoch: 7, token: 3 }
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 7, token: 3 }, current), true, 'the current-epoch latest read token must commit')
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 6, token: 3 }, current), false, 'a prior-epoch read must not commit after a project switch')
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 7, token: 2 }, current), false, 'a prior-token read must not commit after a track switch')
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 8, token: 3 }, current), false, 'a future-epoch read must not commit')
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 7, token: 4 }, current), false, 'a future-token read must not commit')
  assert.strictEqual(musicTimingReadShouldCommit(null, current), false)
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 7, token: 3 }, null), false)
  assert.strictEqual(musicTimingReadShouldCommit([1], current), false)
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 7, token: 3 }, [1]), false)
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: '7', token: 3 }, current), false, 'epoch comparison must stay type-strict')
  assert.strictEqual(musicTimingReadShouldCommit({ epoch: 7, token: '3' }, current), false, 'token comparison must stay type-strict')

  const trackSha256 = 'a'.repeat(64)
  const evidenceId = 'b'.repeat(64)
  const committed = []
  const commitRead = (envelope, context) => {
    if (!musicTimingReadShouldCommit(envelope, context)) return null
    const draft = musicTimingInitialDraft(envelope.readResult, {
      trackSha256,
      evidenceId,
      scope: context.scope,
      epoch: context.epoch
    })
    committed.push(draft)
    return draft
  }
  const deferreds = []
  const fakeRest = () => new Promise(resolve => { deferreds.push(resolve) })
  const first = fetchMusicTimingDraft(fakeRest, { trackSha256, scope: 'project', epoch: 7, token: 1 })
  const second = fetchMusicTimingDraft(fakeRest, { trackSha256, scope: 'project', epoch: 7, token: 2 })
  assert.strictEqual(deferreds.length, 2, 'concurrent track reads must stay in flight together')
  deferreds[1]({ ok: true, exists: false })
  const latest = await second
  assert.ok(commitRead(latest, { epoch: 7, token: 2, scope: 'project' }), 'the latest read token must commit')
  assert.strictEqual(committed.length, 1)
  deferreds[0]({ ok: true, exists: false })
  const stale = await first
  assert.strictEqual(commitRead(stale, { epoch: 7, token: 2, scope: 'project' }), null, 'a stale track read must invoke no setter')
  assert.strictEqual(committed.length, 1, 'only the current-epoch latest read token commits')
  assert.strictEqual(
    commitRead({ epoch: 7, token: 2, readResult: { ok: true, exists: false } }, { epoch: 8, token: 2, scope: 'scratch' }),
    null,
    'a stale project read must invoke no setter after a project switch'
  )
  assert.strictEqual(committed.length, 1)

}

const timingReadEpochTokenGuard = labelAsyncCheck('timing-read-epoch-token-guard', checkTimingReadEpochTokenGuard())

function checkTimingGhostSourceOwnership() {
  contractCheck('timing-ghost-source-ownership', () => {
    const saved = { schema: 'studio.music-map/1', tempo: { grid_source: 'regular_grid' } }
    assert.strictEqual(musicGhostSavedLayer(saved), saved, 'the saved Ghost layer must be the persisted music map')
    assert.strictEqual(musicGhostSavedLayer(null), null)
    assert.strictEqual(musicGhostSavedLayer([saved]), null)
    assert.strictEqual(musicGhostSavedLayer('map'), null)
    const preview = { tempo: { grid_source: 'detected_beats' } }
    const envelope = { ok: true, preview }
    assert.strictEqual(musicGhostDraftLayer(envelope), preview, 'the draft Ghost layer must unwrap the persisted preview envelope')
    assert.strictEqual(musicGhostDraftLayer(null), null)
    assert.strictEqual(musicGhostDraftLayer(preview), null, 'a bare preview without its response envelope must not become the draft layer')
    assert.strictEqual(musicGhostDraftLayer({ ok: true, preview: null }), null)
    assert.strictEqual(musicGhostDraftLayer({ ok: true, preview: [preview] }), null)
    assert.strictEqual(musicGhostDraftLayer({ ok: false }), null)

  })
}

checkTimingGhostSourceOwnership()

function checkTimingStalePreviewRetention() {
  contractCheck('timing-stale-preview-retention', () => {
    const trackSha256 = 'a'.repeat(64)
    const evidenceId = 'b'.repeat(64)
    const draft = musicTimingInitialDraft(
      { exists: false },
      { trackSha256, evidenceId, scope: 'project', epoch: 5 }
    )
    const matching = { ok: true, preview: { track_sha256: trackSha256, evidence_id: evidenceId, tempo: {} } }
    assert.strictEqual(musicGhostPreviewShouldCommit(matching, draft), true, 'a preview echoing the current draft must commit')
    assert.strictEqual(
      musicGhostPreviewShouldCommit({ ok: true, preview: { track_sha256: '0'.repeat(64), evidence_id: evidenceId } }, draft),
      false,
      'a preview echoing another track must never replace the persisted map'
    )
    assert.strictEqual(
      musicGhostPreviewShouldCommit({ ok: true, preview: { track_sha256: trackSha256, evidence_id: '0'.repeat(64) } }, draft),
      false,
      'a preview echoing another evidence must never replace the persisted map'
    )
    assert.strictEqual(musicGhostPreviewShouldCommit({ ok: false, preview: matching.preview }, draft), false)
    assert.strictEqual(musicGhostPreviewShouldCommit(null, draft), false)
    assert.strictEqual(musicGhostPreviewShouldCommit([matching], draft), false)
    assert.strictEqual(musicGhostPreviewShouldCommit({ ok: true }, draft), false)
    assert.strictEqual(musicGhostPreviewShouldCommit({ ok: true, preview: null }, draft), false)
    assert.strictEqual(musicGhostPreviewShouldCommit({ ok: true, preview: [matching.preview] }, draft), false)
    assert.strictEqual(musicGhostPreviewShouldCommit(matching, null), false)
    assert.strictEqual(musicGhostPreviewShouldCommit(matching, { ...draft, trackSha256: 7 }), false)
    assert.strictEqual(musicGhostPreviewShouldCommit(matching, { ...draft, evidenceId: null }), false)

  })
}

checkTimingStalePreviewRetention()

function checkTimingGhostLabelTruth() {
  contractCheck('timing-ghost-label-truth', () => {
    assert.strictEqual(musicGhostGridLabel('regular_grid'), 'your grid', 'regular_grid must read as the your-grid label')
    assert.strictEqual(musicGhostGridLabel('detected_beats'), 'detected beats')
    assert.strictEqual(musicGhostGridLabel('inherit'), 'no grid')
    assert.strictEqual(musicGhostGridLabel(undefined), 'no grid')
    assert.strictEqual(musicGhostGridLabel(null), 'no grid')
    assert.strictEqual(musicGhostGridLabel(42), 'no grid')

    const artistSaved = { schema: 'studio.music-map/1', tempo: { grid_source: 'regular_grid' } }
    const detectedSaved = { schema: 'studio.music-map/1', tempo: { grid_source: 'detected_beats' } }
    assert.strictEqual(musicGhostSavedLabel(artistSaved), 'Saved · your grid')
    assert.strictEqual(musicGhostSavedLabel(detectedSaved), 'Saved · detected beats')
    assert.strictEqual(musicGhostSavedLabel(null), null)
    assert.strictEqual(musicGhostSavedLabel({ schema: 'studio.music-map/1' }), 'Saved · no grid')

    const detectedPreview = { ok: true, preview: { schema: 'studio.music-map-preview/1', tempo: { grid_source: 'detected_beats' } } }
    const artistPreview = { ok: true, preview: { schema: 'studio.music-map-preview/1', tempo: { grid_source: 'regular_grid' } } }
    assert.strictEqual(musicGhostPreviewLabel(detectedPreview), 'Preview · detected beats · unsaved')
    assert.strictEqual(musicGhostPreviewLabel(artistPreview), 'Preview · your grid · unsaved')
    assert.strictEqual(musicGhostPreviewLabel(null), null)
    assert.strictEqual(musicGhostPreviewLabel({ ok: true }), null)

    assert.strictEqual(musicGhostRefreshLabel({ tempo: { grid_source: 'regular_grid' } }), 'Refreshing preview · your grid…')
    assert.strictEqual(musicGhostRefreshLabel({ tempo: { grid_source: 'detected_beats' } }), 'Refreshing preview · detected beats…')
    assert.strictEqual(musicGhostRefreshLabel(null), null)
    assert.strictEqual(musicGhostRefreshLabel('tempo'), null)

    const rendered = renderMusicGhost({
      saved: artistSaved,
      preview: detectedPreview,
      draftBody: { tempo: { grid_source: 'regular_grid' } },
      previewPending: true
    })
    assert.ok(rendered, 'the Ghost must render while saved, preview, and refresh states coexist')
    const text = ghostRenderedText(rendered)
    assert.match(text, /Saved · your grid/, 'the saved label must truthfully name your grid')
    assert.match(text, /Preview · detected beats · unsaved/, 'the preview label must truthfully name the detected beats')
    assert.match(text, /Refreshing preview · your grid…/, 'the refresh-pending label must truthfully name the grid being previewed')
    assert.strictEqual(renderMusicGhost({ saved: null, preview: null, draftBody: null, previewPending: false }), null)

  })
}

checkTimingGhostLabelTruth()

function checkTimingGhostPathPrivacy() {
  contractCheck('timing-ghost-path-privacy', () => {
    const rendered = renderMusicGhost({
      saved: { schema: 'studio.music-map/1', tempo: { grid_source: 'regular_grid' } },
      preview: { ok: true, preview: { schema: 'studio.music-map-preview/1', tempo: { grid_source: 'detected_beats' } } },
      draftBody: { tempo: { grid_source: 'regular_grid' } },
      previewPending: true
    })
    assert.ok(rendered, 'the Ghost must render for the privacy probe')
    const serialized = JSON.stringify(rendered)
    assert.doesNotMatch(serialized, /\//, 'the Ghost must never render a path')
    assert.doesNotMatch(serialized, /\\/, 'the Ghost must never render a backslash path')
    assert.doesNotMatch(serialized, /\.mp3|\.wav|\.m4a|\.flac|\.ogg/i, 'the Ghost must never render an audio path')

  })
}

checkTimingGhostPathPrivacy()

function checkTimingInspectorTempoInput() {
  contractCheck('timing-inspector-tempo-input', () => {
    assert.strictEqual(musicTimingParseBpm('145.22'), 145.22, 'decimal BPM text must parse exactly')
    assert.strictEqual(musicTimingParseBpm(120), 120)
    assert.strictEqual(musicTimingParseBpm(' 96.5 '), 96.5, 'surrounding whitespace must be accepted')
    assert.strictEqual(musicTimingParseBpm('20'), 20, 'the lower BPM bound is inclusive')
    assert.strictEqual(musicTimingParseBpm('400'), 400, 'the upper BPM bound is inclusive')
    assert.strictEqual(musicTimingParseBpm('abc'), null)
    assert.strictEqual(musicTimingParseBpm(''), null)
    assert.strictEqual(musicTimingParseBpm('   '), null)
    assert.strictEqual(musicTimingParseBpm(null), null)
    assert.strictEqual(musicTimingParseBpm(undefined), null)
    assert.strictEqual(musicTimingParseBpm(NaN), null)
    assert.strictEqual(musicTimingParseBpm(Infinity), null)
    assert.strictEqual(musicTimingParseBpm('19.99'), null, 'below-range BPM must be rejected')
    assert.strictEqual(musicTimingParseBpm('400.01'), null, 'above-range BPM must be rejected')
    assert.strictEqual(musicTimingParseBpm('-50'), null)
    assert.strictEqual(musicTimingParseBpm('120bpm'), null, 'unit suffixes must be rejected')
    assert.strictEqual(musicTimingParseBpm([120]), null)
  })
}

checkTimingInspectorTempoInput()

function checkTimingInspectorBeatUnit() {
  contractCheck('timing-inspector-beat-unit', () => {
    const choices = musicTimingBeatUnitChoices()
    assert.deepStrictEqual(JSON.parse(JSON.stringify(choices.primary)), ['quarter', 'eighth', 'dotted_quarter', 'half'])
    assert.ok(!choices.primary.includes('whole'), 'whole must not be a primary beat-unit shortcut')
    assert.ok(choices.compatible.includes('whole'), 'whole remains a readable compatibility value')
    assert.ok(choices.compatible.includes('quarter'))
    choices.primary.push('whole')
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingBeatUnitChoices().primary)),
      ['quarter', 'eighth', 'dotted_quarter', 'half'],
      'beat-unit choices must be detached on every call'
    )
    assert.ok(Math.abs(musicTimingHalfDoubleBpm(145.22, 'half') - 72.61) < 1e-9, 'half tempo must halve the candidate BPM')
    assert.strictEqual(musicTimingHalfDoubleBpm(100, 'double'), 200)
    assert.strictEqual(musicTimingHalfDoubleBpm(250, 'double'), null, 'doubling out of range must be unavailable')
    assert.strictEqual(musicTimingHalfDoubleBpm(30, 'half'), null, 'halving out of range must be unavailable')
    assert.strictEqual(musicTimingHalfDoubleBpm(100, 'triple'), null)
    assert.strictEqual(musicTimingHalfDoubleBpm(NaN, 'half'), null)
    assert.strictEqual(musicTimingHalfDoubleBpm('120', 'half'), null, 'only numeric BPM may be halved or doubled')
    assert.strictEqual(musicTimingHalfDoubleBpm(120, null), null)

  })
}

checkTimingInspectorBeatUnit()

function checkTimingInspectorMeterLanguage() {
  contractCheck('timing-inspector-meter-language', () => {
    assert.strictEqual(
      musicTimingMeterEvidenceStatement({ status: 'available', candidates: [{ candidate_id: 'meter.a', beats_per_bar: 4 }] }),
      'Detected: 4 beats per bar · note value unsure'
    )
    assert.strictEqual(
      musicTimingMeterEvidenceStatement({ status: 'available', candidates: [], legacy_selected: { beats_per_bar: 3 } }),
      'Detected: 3 beats per bar · note value unsure'
    )
    assert.strictEqual(musicTimingMeterEvidenceStatement(null), 'No detected meter.')
    assert.strictEqual(musicTimingMeterEvidenceStatement({}), 'No detected meter.')
    assert.strictEqual(musicTimingMeterEvidenceStatement({ status: 'unavailable', candidates: [] }), 'No detected meter.')
    const statement = musicTimingMeterEvidenceStatement({ status: 'available', candidates: [{ beats_per_bar: 4 }] })
    assert.ok(!statement.includes('/'), 'evidence language must never invent a denominator')
    assert.strictEqual(musicTimingFixedMeterLabel(4, 4), '4/4')
    assert.strictEqual(musicTimingFixedMeterLabel(6, 8), '6/8')
    assert.strictEqual(musicTimingFixedMeterLabel(0, 4), null)
    assert.strictEqual(musicTimingFixedMeterLabel(33, 4), null)
    assert.strictEqual(musicTimingFixedMeterLabel(4, 3), null)
    assert.strictEqual(musicTimingFixedMeterLabel('4', 4), null)
    assert.strictEqual(musicTimingFixedMeterLabel(4, null), null)
  })
}

checkTimingInspectorMeterLanguage()

function checkTimingInspectorMixedTable() {
  contractCheck('timing-inspector-mixed-table', () => {
    const first = musicTimingAddMeterRegion([], { start_seconds: 30, end_seconds: 40, numerator: 4, denominator: 4 }, 100)
    const rows = JSON.parse(JSON.stringify(first))
    assert.strictEqual(rows.length, 1)
    assert.match(rows[0].region_id, /^meter\.artist\.[0-9a-f]{16}$/)
    assert.deepStrictEqual(rows[0], {
      region_id: rows[0].region_id,
      start_seconds: 30,
      end_seconds: 40,
      numerator: 4,
      denominator: 4,
      confirmed_by_artist: false
    })
    const ordered = musicTimingAddMeterRegion(first, { start_seconds: 10, end_seconds: 20, numerator: 3, denominator: 4 }, 100)
    const orderedRows = JSON.parse(JSON.stringify(ordered))
    assert.strictEqual(orderedRows.length, 2)
    assert.strictEqual(orderedRows[0].start_seconds, 10)
    assert.strictEqual(orderedRows[1].start_seconds, 30)
    assert.strictEqual(JSON.parse(JSON.stringify(first)).length, 1, 'adding a region must not mutate the prior table')
    assert.throws(() => musicTimingAddMeterRegion([], { start_seconds: 20, end_seconds: 10, numerator: 4, denominator: 4 }, 100), /start_seconds/)
    assert.throws(() => musicTimingAddMeterRegion([], { start_seconds: 0, end_seconds: 10, numerator: 0, denominator: 4 }, 100), /numerator/)
    assert.throws(() => musicTimingAddMeterRegion([], { start_seconds: 0, end_seconds: 10, numerator: 4, denominator: 3 }, 100), /denominator/)
    assert.throws(() => musicTimingAddMeterRegion([], { start_seconds: 90, end_seconds: 110, numerator: 4, denominator: 4 }, 100), /end_seconds/)
    const seen = new Set()
    let full = []
    for (let index = 0; index < 256; index += 1) {
      full = musicTimingAddMeterRegion(full, { start_seconds: index, end_seconds: index + 0.5, numerator: 4, denominator: 4 }, 1000)
      seen.add(JSON.parse(JSON.stringify(full))[full.length - 1].region_id)
    }
    assert.strictEqual(seen.size, 256, 'region IDs must be unique')
    assert.throws(() => musicTimingAddMeterRegion(full, { start_seconds: 900, end_seconds: 901, numerator: 4, denominator: 4 }, 1000), /256/)
    const targetId = orderedRows[0].region_id
    const edited = musicTimingEditMeterRegion(ordered, targetId, { numerator: 6, denominator: 8 }, 100)
    const editedRows = JSON.parse(JSON.stringify(edited))
    assert.strictEqual(editedRows[0].region_id, targetId, 'editing a region must preserve its stable ID')
    assert.strictEqual(editedRows[0].numerator, 6)
    assert.strictEqual(editedRows[0].denominator, 8)
    assert.strictEqual(editedRows[0].start_seconds, 10)
    assert.deepStrictEqual(editedRows[1], orderedRows[1], 'untouched regions must round-trip unchanged')
    assert.throws(() => musicTimingEditMeterRegion(ordered, 'meter.artist.unknown', { numerator: 6 }, 100), /unknown/)
    const removed = musicTimingRemoveMeterRegion(edited, targetId)
    const removedRows = JSON.parse(JSON.stringify(removed))
    assert.strictEqual(removedRows.length, 1)
    assert.deepStrictEqual(removedRows[0], editedRows[1], 'removal must keep only the other row')
    const kept = musicTimingRemoveMeterRegion(edited, 'meter.artist.unknown')
    assert.strictEqual(JSON.parse(JSON.stringify(kept)).length, 2, 'removing an unknown ID must keep the table')
    assert.notStrictEqual(kept, edited, 'removal must return a detached table')
    assert.match(musicTimingNewMeterRegionId(), /^meter\.artist\.[0-9a-f]{16}$/)
  })
}

checkTimingInspectorMixedTable()

function checkTimingInspectorBar1Snap() {
  contractCheck('timing-inspector-bar1-snap', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSequenceTimes([10, 20, 30]))), [10, 20, 30])
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingSequenceTimes([{ time_seconds: 10 }, { time_seconds: 20 }]))),
      [10, 20]
    )
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSequenceTimes(null))), [])
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSequenceTimes('beats'))), [])
    const snap = JSON.parse(JSON.stringify(musicTimingSnapToSequence([10, 20, 30], 21)))
    assert.strictEqual(snap.time, 20)
    assert.strictEqual(snap.delta, -1)
    assert.ok(!('error' in snap), 'an unambiguous snap must carry no error')
    const exact = JSON.parse(JSON.stringify(musicTimingSnapToSequence([{ time_seconds: 10 }], 10)))
    assert.strictEqual(exact.time, 10)
    assert.strictEqual(exact.delta, 0)
    assert.strictEqual(JSON.parse(JSON.stringify(musicTimingSnapToSequence([10, 20], 15))).error, 'Nearest beat is tied.')
    assert.strictEqual(JSON.parse(JSON.stringify(musicTimingSnapToSequence([], 15))).error, 'No beats are available to snap to.')
    assert.strictEqual(JSON.parse(JSON.stringify(musicTimingSnapToSequence([10], NaN))).error, 'Playhead must be a finite song time.')
    assert.strictEqual(
      musicTimingSnapAnnouncement({ time: 20, delta: -1 }),
      'Bar 1 snapped to 20.000 s · 1.000 s before playhead'
    )
    assert.strictEqual(
      musicTimingSnapAnnouncement({ time: 10, delta: 0 }),
      'Bar 1 snapped to 10.000 s · at the playhead'
    )
    assert.strictEqual(
      musicTimingSnapAnnouncement({ time: 30, delta: 0.5 }),
      'Bar 1 snapped to 30.000 s · 0.500 s after playhead'
    )
    assert.strictEqual(musicTimingSnapAnnouncement({ error: 'tied' }), null)
    assert.strictEqual(musicTimingSnapAnnouncement(null), null)
  })
}

checkTimingInspectorBar1Snap()

function checkTimingInspectorNumericValidation() {
  contractCheck('timing-inspector-numeric-validation', () => {
    assert.strictEqual(musicTimingDetectedAnchorError(20, [10, 20, 30]), null, 'an exact detected beat must pass')
    assert.strictEqual(
      musicTimingDetectedAnchorError(20.0000005, [10, 20, 30]),
      null,
      'a within-tolerance anchor must pass'
    )
    assert.strictEqual(
      musicTimingDetectedAnchorError(21, [10, 20, 30]),
      'Anchor is off the detected grid; no preview was requested.'
    )
    assert.strictEqual(
      musicTimingDetectedAnchorError(20, [20, 20.0000005]),
      'Anchor matches 2 detected beats.'
    )
    assert.strictEqual(musicTimingDetectedAnchorError(20, []), 'No detected beats are available.')
    assert.strictEqual(musicTimingDetectedAnchorError(NaN, [10]), 'Anchor must be a finite song time.')
    assert.strictEqual(musicTimingCanonicalSongTime(12.5, 100), 12.5, 'a regular-grid Bar 1 may be any finite in-range song time')
    assert.strictEqual(musicTimingCanonicalSongTime('12.5', 100), 12.5)
    assert.strictEqual(musicTimingCanonicalSongTime(0, 100), 100 * 0)
    assert.strictEqual(musicTimingCanonicalSongTime(100, 100), 100)
    assert.strictEqual(musicTimingCanonicalSongTime(10.1234567895, 100), 10.12345679, 'song time must quantize to nine decimals')
    assert.strictEqual(1 / musicTimingCanonicalSongTime(-0.0000000001, 100), Infinity, 'negative zero must normalize to zero')
    assert.strictEqual(musicTimingCanonicalSongTime(-1, 100), null)
    assert.strictEqual(musicTimingCanonicalSongTime(100.5, 100), null)
    assert.strictEqual(musicTimingCanonicalSongTime(NaN, 100), null)
    assert.strictEqual(musicTimingCanonicalSongTime(Infinity, 100), null)
    assert.strictEqual(musicTimingCanonicalSongTime('abc', 100), null)
    assert.strictEqual(musicTimingCanonicalSongTime(10, 0), null)
  })
}

checkTimingInspectorNumericValidation()

function checkTimingInspectorGhostGridEvents() {
  contractCheck('timing-inspector-ghost-grid-events', () => {
    const layer = {
      tempo: { grid_source: 'detected_beats' },
      beats: [{ beat_id: 'beat.000001', time_seconds: 10 }],
      downbeats: [{ ordinal: 1, time_seconds: 10 }],
      bars: [{ bar_id: 'bar.000001', number: 1 }]
    }
    const events = musicGhostGridEvents(layer)
    assert.strictEqual(events.beats, layer.beats, 'the Ghost grid must render resolver beats, never copies or recomputation')
    assert.strictEqual(events.downbeats, layer.downbeats)
    assert.strictEqual(events.bars, layer.bars)
    assert.deepStrictEqual(Object.keys(events).sort(), ['bars', 'beats', 'downbeats'])
    assert.strictEqual(musicGhostGridEvents(null), null)
    assert.strictEqual(musicGhostGridEvents('map'), null)
    const empty = musicGhostGridEvents({ tempo: {} })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(empty)), { beats: [], downbeats: [], bars: [] })

  })
}

checkTimingInspectorGhostGridEvents()

function checkTimingInspectorControls() {
  contractCheck('timing-inspector-controls', () => {
    // Changed by w17-ainspc item 3 (w17-ainsp item 2, Tafel 2 D2.s2a `songSecs`: Tempo, Meter and Bar 1 are inspector SECTIONS of
    // the Audio inspector, each holding one part of the timing editor; they were group labels of one timing card). The three
    // section heads must exist in this order with these titles; the parts' assertions below keep their meaning on the parts.
    const edits = []
    const part = which => mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      which,
      onEdit: next => {
        edits.push(JSON.parse(JSON.stringify(next)))
        return next
      }
    })
    const tempoPart = part('tempo'), meterPart = part('meter'), barPart = part('bar1')
    const audioInspector = () => {
      const make = (type, elementProps = {}, key) => (typeof type === 'function' ? type(elementProps) : { type, props: { ...elementProps, ...(key === undefined ? {} : { key }) } })
      const FwSection = sectionProps => make('section', { 'data-title': sectionProps.title, 'data-value': sectionProps.value, children: sectionProps.children })
      // Owner gate 187: w26-gatefix item 4 (useFootClearance) gives the inspector a ref; the harness provides useRef like the real React (a plain holder), nothing measured here.
      return sandbox({ jsx: make, jsxs: make, FwSection, useContext: () => true, useState: v => [v, () => {}], useRef: v => ({ current: v === undefined ? null : v }), useEffect: () => undefined, useLayoutEffect: () => undefined, useCallback: fn => fn }).hooks.AudioEditInspector({
        tab: 'song', onTab: () => {}, track: 'song.wav', values: { tempo: '145.2 BPM', meter: '4/4', barOne: '0:10.000' },
        parts: { analysis: { state: 'done', value: 'done', body: null }, timing: { tempo: tempoPart.tree(), meter: meterPart.tree(), bar1: barPart.tree(), state: 'clean' } }
      })
    }
    const tree = audioInspector()
    assert.ok(tree, 'the inspector must render for a loaded draft')
    const sectionTitles = flattenRendered(tree).filter(node => node.type === 'section').map(node => node.props['data-title'])
    const timingTitles = sectionTitles.filter(title => ['Tempo', 'Meter', 'Bar 1'].includes(title))
    assert.deepStrictEqual(timingTitles, ['Tempo', 'Meter', 'Bar 1'], `the timing sections in order (all sections: ${sectionTitles.join(', ')})`)
    const timingSections = flattenRendered(tree).filter(node => node.type === 'section' && timingTitles.includes(node.props['data-title']))
    assert.ok(timingSections.every(node => flattenRendered(node.props.children).some(child => child.props?.className === 'mti mti-part')), 'every timing section holds its timing part')
    // w17-ainsp item 2: the beat unit is the Beat select (one fw-select instead of four buttons); all four primary units offered.
    const unitOptions = flattenRendered(tree).filter(node => node.type === 'select' && node.props['aria-label'] === 'Beat unit').flatMap(node => flattenRendered(node.props.children).filter(o => o.type === 'option').map(o => o.props.value))
    assert.deepStrictEqual(unitOptions, ['quarter', 'eighth', 'dotted_quarter', 'half'], 'all four primary beat units must be offered')
    const serialized = JSON.stringify(tree)
    assert.doesNotMatch(serialized, /whole/i, 'whole must not appear as a primary inspector choice')
    assert.doesNotMatch(serialized, /%/, 'Evidence confidence must never read as a quality percentage')
    assert.doesNotMatch(serialized, /Detected 4\/4/, 'the inspector must never present an invented time signature as detected')
    // p12-aud item 4 (AUD-019, owner decision 1): one BPM format on the page (the header's one decimal), the unit only on the field.
    // w17-ainsp item 2: the detected tempo is the BPM field's value in that format (no candidate list).
    const bpmField = flattenRendered(tree).find(node => node.type === 'input' && node.props['aria-label'] === 'BPM in beats per minute')
    assert.strictEqual(bpmField && bpmField.props.placeholder, '145.2', 'the detected BPM shows in the header format (145.22 -> 145.2)')
    assert.doesNotMatch(serialized, /Detected: [\d.]+ BPM/, 'no second BPM format in the inspector')
    // w17-ainspb item 2 (AUD-009): the supplied score is the one '?' mark at the tempo, its reason in the tooltip (was the word).
    const unsureMark = flattenRendered(tree).filter(node => node.props?.['data-testid'] === 'mti-unsure')
    assert.ok(unsureMark.length === 1 && unsureMark[0].props.children === '?' && /^Unsure/.test(unsureMark[0].props.title), 'candidates must show the supplied score as one unsure mark (0.496 -> ?)')
    assert.match(serialized, /Detected: 4 beats per bar/, 'meter evidence must stay honest')
    assert.doesNotMatch(serialized, /note value[^"]*4/i, 'the note value is never presented as detected')
    const snapButton = inspectorButtonByLabel(barPart.tree(), 'Set bar 1 at playhead')
    assert.ok(snapButton, 'detected Bar 1 must offer a snap action')
    snapButton.props.onClick()
    assert.strictEqual(edits.length, 1, 'an unambiguous snap must commit exactly one draft edit')
    assert.strictEqual(edits[0].downbeat.mode, 'anchor')
    assert.strictEqual(edits[0].downbeat.anchor_seconds, 20, 'the snap must write the exact beat time, not the playhead')
    assert.deepStrictEqual(edits[0].tempo, inspectorDefaultDraft.tempo, 'a Bar 1 edit must preserve the tempo domain')
    assert.deepStrictEqual(edits[0].meter, inspectorDefaultDraft.meter, 'a Bar 1 edit must preserve the meter domain')
    barPart.render()
    assert.ok(
      inspectorStatusTexts(barPart.tree()).includes('Bar 1 snapped to 20.000 s · 1.000 s before playhead'),
      'the snap must announce its exact time and delta'
    )
    const tied = mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 15 },
      durationSeconds: 100,
      sequenceTimes: [10, 20],
      which: 'bar1', // w17-ainspc item 3: the snap sits in the Bar 1 section
      onEdit: () => {
        throw new Error('a tied snap must not edit the draft')
      }
    })
    inspectorButtonByLabel(tied.tree(), 'Set bar 1 at playhead').props.onClick()
    tied.render()
    assert.ok(inspectorAlertTexts(tied.tree()).join('\n').includes('tied'), 'a tied snap must explain itself without previewing')

    const editsBpm = []
    const bpmHarness = mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      onEdit: next => {
        editsBpm.push(JSON.parse(JSON.stringify(next)))
        return next
      }
    })
    const bpmInput = inspectorInputByLabel(bpmHarness, 'BPM in beats per minute')
    assert.ok(bpmInput, 'fixed tempo must offer a decimal BPM field')
    bpmInput.props.onChange({ target: { value: 'abc' } })
    assert.strictEqual(editsBpm.length, 0, 'invalid BPM text must not edit the draft or preview')
    bpmHarness.render()
    assert.ok(inspectorAlertTexts(bpmHarness.tree()).join('\n').includes('BPM outside 20–400.'))
    inspectorInputByLabel(bpmHarness, 'BPM in beats per minute').props.onChange({ target: { value: '128.5' } })
    assert.strictEqual(editsBpm.length, 1)
    assert.strictEqual(editsBpm[0].tempo.mode, 'fixed')
    assert.strictEqual(editsBpm[0].tempo.bpm, 128.5)

    const editsAnchor = []
    const anchorHarness = mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      which: 'bar1', // w17-ainspc item 3: the Bar 1 time field sits in the Bar 1 section
      onEdit: next => {
        editsAnchor.push(JSON.parse(JSON.stringify(next)))
        return next
      }
    })
    inspectorInputByLabel(anchorHarness, 'Bar 1 song time in seconds').props.onChange({ target: { value: '21' } })
    assert.strictEqual(editsAnchor.length, 0, 'an off-beat numeric anchor must suppress preview')
    anchorHarness.render()
    assert.ok(inspectorAlertTexts(anchorHarness.tree()).join('\n').includes('Anchor is off the detected grid; no preview was requested.'))

    const editsHalf = []
    const halfHarness = mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      onGridCorrect: () => ({ ok: false }), // w17-ainspc item 3: the ×½ / ×2 row is shown where the page can correct the grid (it always can)
      onEdit: next => {
        editsHalf.push(JSON.parse(JSON.stringify(next)))
        return next
      }
    })
    inspectorButtonByLabel(halfHarness.tree(), 'Half tempo from 145.22 BPM').props.onClick()
    assert.strictEqual(editsHalf.length, 1)
    assert.strictEqual(editsHalf[0].tempo.mode, 'fixed')
    assert.ok(Math.abs(editsHalf[0].tempo.bpm - 72.61) < 1e-9)

    const mixedDraft = {
      ...inspectorDefaultDraft,
      meter: {
        mode: 'mixed',
        numerator: null,
        denominator: null,
        regions: [{ region_id: 'meter.artist.abc', start_seconds: 10, end_seconds: 20, numerator: 4, denominator: 4, confirmed_by_artist: false }],
        confirmed_by_artist: false
      }
    }
    const editsMixed = []
    const mixedHarness = mountMusicTimingInspector({
      draftBody: mixedDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      which: 'meter', // w17-ainspc item 3: meter regions sit in the Meter section
      onEdit: next => {
        editsMixed.push(JSON.parse(JSON.stringify(next)))
        return next
      }
    })
    inspectorButtonByLabel(mixedHarness.tree(), 'Add region at playhead').props.onClick()
    assert.strictEqual(editsMixed.length, 1, 'adding a region must commit exactly one edit')
    assert.strictEqual(editsMixed[0].meter.regions.length, 2)
    assert.strictEqual(editsMixed[0].meter.regions[1].start_seconds, 20, 'the new boundary must snap to the existing sequence')
    inspectorButtonByLabel(mixedHarness.tree(), 'Remove region meter.artist.abc').props.onClick()
    assert.strictEqual(editsMixed.length, 2)
    assert.deepStrictEqual(editsMixed[1].meter.regions, [], 'removal must drop only the chosen row')

    const ghosted = renderMusicGhost({
      saved: {
        schema: 'studio.music-map/1',
        tempo: { grid_source: 'detected_beats' },
        beats: [{ time_seconds: 10 }, { time_seconds: 20 }],
        downbeats: [{ time_seconds: 10 }],
        bars: [{ number: 1 }]
      },
      preview: null,
      draftBody: null,
      previewPending: false
    })
    assert.match(ghostRenderedText(ghosted), /2 beats · 1 downbeats · 1 bars/, 'the Ghost grid must count resolver events')

  })
}

checkTimingInspectorControls()

async function checkTimingInspectorWorkspaceWiring() {
  contractCheck('timing-inspector-workspace-wiring', () => {})
  const trackSha256 = 'a'.repeat(64)
  const evidenceId = 'b'.repeat(64)
  const calls = []
  const fakeRest = async (path, options) => {
    calls.push({ path, options: JSON.parse(JSON.stringify(options)) })
    return { ok: true, evidence: { schema: 'studio.music-evidence/1' } }
  }
  const envelope = await fetchMusicEvidence(fakeRest, { trackSha256, evidenceId, epoch: 7, token: 11 })
  assert.deepStrictEqual(calls, [{
    path: '/music/evidence/read',
    options: {
      method: 'POST',
      body: { track_sha256: trackSha256, evidence_id: evidenceId },
      timeoutMs: 30000
    }
  }])
  assert.strictEqual(envelope.token, 11)
  assert.strictEqual(envelope.epoch, 7)
  assert.deepStrictEqual(envelope.evidence, { ok: true, evidence: { schema: 'studio.music-evidence/1' } })

}

const timingInspectorWorkspaceWiring = labelAsyncCheck('timing-inspector-workspace-wiring', checkTimingInspectorWorkspaceWiring())

// Changed by w17-ainspd (maintainer decision: the Audio inspector moved after board 2):
// Save/Discard are gone as buttons; every timing change is stored at once as one undo step (Undo/Redo in the bar,
// History); this replaces the older part of AUD-009; reference: Logic/Ableton store tempo changes at once as an undo
// step). The inspector hands every edit to onEdit; the page stores it (film-suite-music-view.js storeTiming ->
// setSaveSoon -> saveTimingChanges, the same PUT /music/interpretation) and pushes ONE undo step through the shared
// Audio undo (mergeAudioUndo in storeTiming, src/audio/audio-undo.js; AudioUndoButtons in the bar).
// Before: Save + "Discard changes" visible and enabled on a dirty Project draft, both calling their callbacks; Save and
// Discard visible and disabled on a clean Scratch draft. After: no Save / Discard button in any state (dirty or clean,
// Project or Scratch, every timing part); one edit calls onEdit exactly once with the exact new body and calls no
// save/discard callback. musicTimingDiscardDraft still exists (use-shoot-music-save.js), so its library test stays.
function timingSaveEraButtons(tree) {
  const named = value => typeof value === 'string' && /^\s*(save|discard)\b/i.test(value)
  return inspectorButtons(tree).filter(node => named(node.props?.['aria-label']) || named(node.props?.title) || named(node.props?.children))
}

function timingBpmEdit(harness, text) {
  const field = inspectorInputByLabel(harness, 'BPM in beats per minute')
  assert.ok(field, 'the Tempo part must offer the BPM field to edit')
  field.props.onChange({ target: { value: text } })
}

function timingExpectedBpmBody(body, bpm) {
  return { ...body, tempo: { ...body.tempo, mode: 'fixed', bpm, grid_source: body.tempo.grid_source === 'inherit' ? 'regular_grid' : body.tempo.grid_source, confirmed_by_artist: true } }
}

function checkTimingInspectorActionControls() {
  contractCheck('timing-inspector-action-controls', () => {
    const loaded = musicTimingInitialDraft(
      { exists: true, revision: 2, interpretation: JSON.parse(JSON.stringify(inspectorDefaultDraft)) },
      { trackSha256: 'a'.repeat(64), evidenceId: 'b'.repeat(64), scope: 'project', epoch: 3 }
    )
    const edited = musicTimingEditDraft(loaded, {
      ...inspectorDefaultDraft,
      tempo: { ...inspectorDefaultDraft.tempo, mode: 'fixed', bpm: 128, grid_source: 'regular_grid' }
    })
    const discarded = musicTimingDiscardDraft(edited)
    assert.strictEqual(discarded.dirty, false, 'Discard changes must clear dirty state')
    assert.strictEqual(discarded.generation, edited.generation + 1, 'Discard changes must invalidate in-flight preview callbacks')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(discarded.draftBody)), JSON.parse(JSON.stringify(discarded.baseBody)))
    assert.deepStrictEqual(JSON.parse(JSON.stringify(discarded.baseBody)), JSON.parse(JSON.stringify(loaded.baseBody)))
    assert.throws(() => musicTimingDiscardDraft(null), /draft/)
    const actions = []
    const edits = []
    const baseProps = {
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      dirty: true,
      saveEligibility: { enabled: true, reason: 'ready' },
      saveTarget: { scope: 'project', expectedRevision: 2, isDefault: false },
      saveBusy: false,
      saveConflict: null,
      mapRefreshPending: false,
      onEdit: body => edits.push(JSON.parse(JSON.stringify(body))),
      onSave: () => actions.push('save'),
      onDiscard: () => actions.push('discard'),
      onReloadLatest: () => actions.push('reload'),
      onReviewLatest: () => actions.push('review'),
      onRetryMapRefresh: () => actions.push('retry')
    }
    const states = {
      'dirty Project': {},
      'clean Scratch': { dirty: false, saveEligibility: { enabled: false, reason: 'clean' }, saveTarget: { scope: 'scratch', expectedRevision: 0, isDefault: true } }
    }
    for (const [state, extra] of Object.entries(states)) {
      for (const which of ['tempo', 'meter', 'bar1']) {
        const tree = mountMusicTimingInspector({ ...baseProps, ...extra, which }).tree()
        assert.ok(inspectorButtons(tree).length > 0, `${state} ${which}: the timing part must render its controls`)
        assert.deepStrictEqual(timingSaveEraButtons(tree).map(node => node.props['aria-label'] || node.props.children), [], `${state} ${which}: no Save or Discard button (every edit is stored at once)`)
      }
      edits.length = 0
      const harness = mountMusicTimingInspector({ ...baseProps, ...extra, which: 'tempo' })
      timingBpmEdit(harness, '128')
      assert.strictEqual(edits.length, 1, `${state}: one edit must call onEdit exactly once (stored at once)`)
      assert.deepStrictEqual(edits[0], JSON.parse(JSON.stringify(timingExpectedBpmBody(inspectorDefaultDraft, 128))), `${state}: onEdit must carry the exact new body`)
    }
    assert.deepStrictEqual(actions, [], 'an edit must call no save/discard/recovery callback')

  })
}

checkTimingInspectorActionControls()

// Changed by w17-ainspd (same maintainer decision: no Save / Discard; every timing change is stored at once as one
// undo step). Before: in a conflict Save stayed visible and disabled. After: in a conflict no Save is offered; Reload
// latest and Review latest and reapply stay offered, enabled, and call their callbacks (unchanged); an edit in the
// conflict still goes to onEdit once with the exact body (the page owns the store). Retry Map refresh: unchanged.
function checkTimingConflictRecoveryRuntime() {
  contractCheck('timing-conflict-recovery-runtime', () => {
    const actions = []
    const edits = []
    const conflictHarness = mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      dirty: true,
      saveEligibility: { enabled: false, reason: 'conflict' },
      saveTarget: { scope: 'project', expectedRevision: 2, isDefault: false },
      saveBusy: false,
      saveConflict: { reason: 'conflict' },
      mapRefreshPending: false,
      onEdit: body => edits.push(JSON.parse(JSON.stringify(body))),
      onSave: () => actions.push('save'),
      onDiscard: () => actions.push('discard'),
      onReloadLatest: () => actions.push('reload'),
      onReviewLatest: () => actions.push('review'),
      onRetryMapRefresh: () => actions.push('retry')
    })
    const conflictTree = conflictHarness.tree()
    const reload = inspectorButtonByLabel(conflictTree, 'Reload latest')
    const review = inspectorButtonByLabel(conflictTree, 'Review latest and reapply')
    assert.deepStrictEqual(timingSaveEraButtons(conflictTree).map(node => node.props['aria-label'] || node.props.children), [], 'a conflict must offer no Save (every edit is stored at once)')
    assert.ok(reload, 'conflict state must expose Reload latest')
    assert.ok(review, 'conflict state must expose Review latest and reapply')
    assert.strictEqual(reload.props.disabled, false)
    assert.strictEqual(review.props.disabled, false)
    reload.props.onClick()
    review.props.onClick()
    assert.deepStrictEqual(actions.slice(0, 2), ['reload', 'review'], 'conflict actions must call the owned recovery callbacks')
    timingBpmEdit(conflictHarness, '131')
    assert.strictEqual(edits.length, 1, 'an edit during a conflict must call onEdit exactly once')
    assert.deepStrictEqual(edits[0], JSON.parse(JSON.stringify(timingExpectedBpmBody(inspectorDefaultDraft, 131))), 'an edit during a conflict must carry the exact new body')
    assert.deepStrictEqual(actions.slice(0, 2), ['reload', 'review'], 'an edit during a conflict must call no save or recovery callback')
    assert.strictEqual(actions.length, 2)

    const retryHarness = mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      dirty: false,
      saveEligibility: { enabled: false, reason: 'clean' },
      saveTarget: { scope: 'scratch', expectedRevision: 1, isDefault: false },
      saveBusy: false,
      saveConflict: null,
      mapRefreshPending: true,
      onEdit: () => {},
      onSave: () => {},
      onDiscard: () => {},
      onReloadLatest: () => {},
      onReviewLatest: () => {},
      onRetryMapRefresh: () => actions.push('retry')
    })
    const retry = inspectorButtonByLabel(retryHarness.tree(), 'Retry Map refresh')
    assert.ok(retry, 'saved-but-map-stale state must expose Retry Map refresh')
    assert.strictEqual(retry.props.disabled, false, 'Map refresh retry must be enabled when no write is busy')
    retry.props.onClick()
    assert.strictEqual(actions[2], 'retry', 'Map refresh retry must call the owned parent callback')

    const noStaleRetry = mountMusicTimingInspector({
      draftBody: inspectorDefaultDraft,
      evidence: inspectorEvidence,
      playheadRef: { current: 21 },
      durationSeconds: 100,
      sequenceTimes: [10, 20, 30],
      dirty: false,
      saveEligibility: { enabled: false, reason: 'clean' },
      saveTarget: { scope: 'scratch', expectedRevision: 1, isDefault: false },
      saveBusy: false,
      saveConflict: null,
      mapRefreshPending: false,
      onEdit: () => {},
      onSave: () => {},
      onDiscard: () => {},
      onReloadLatest: () => {},
      onReviewLatest: () => {},
      onRetryMapRefresh: () => {}
    })
    assert.strictEqual(inspectorButtonByLabel(noStaleRetry.tree(), 'Retry Map refresh'), undefined, 'retry must stay hidden without a stale Map state')

  })
}

checkTimingConflictRecoveryRuntime()

function checkTimingSaveEnabledGate() {
  contractCheck('timing-save-enabled-gate', () => {
    const trackSha256 = 'a'.repeat(64)
    const evidenceId = 'b'.repeat(64)
    const loaded = musicTimingInitialDraft(
      { exists: true, revision: 2, interpretation: { ...musicTimingDefaultBody() } },
      { trackSha256, evidenceId, scope: 'project', epoch: 1 }
    )
    const edited = musicTimingEditDraft(loaded, {
      ...musicTimingDefaultBody(),
      tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 128, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true }
    })
    assert.strictEqual(edited.dirty, true)
    const fingerprint = musicTimingDraftFingerprint(edited)
    const open = { draft: edited, previewFingerprint: fingerprint, conflict: null, saveInFlight: false, readInFlight: false, previewInFlight: false, valid: true }
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveEligibility(open))), { enabled: true, reason: 'ready' })
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, valid: false }))),
      { enabled: false, reason: 'invalid' },
      'an invalid draft must not offer save'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, draft: loaded, previewFingerprint: musicTimingDraftFingerprint(loaded) }))),
      { enabled: false, reason: 'clean' },
      'a clean draft must not offer save'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, previewFingerprint: musicTimingDraftFingerprint(loaded) }))),
      { enabled: false, reason: 'preview-stale' },
      'save requires the latest preview to match the dirty draft'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, previewFingerprint: null }))),
      { enabled: false, reason: 'preview-stale' }
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, conflict: { unresolved: true } }))),
      { enabled: false, reason: 'conflict' },
      'an unresolved conflict must disable save'
    )
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, saveInFlight: true }))), { enabled: false, reason: 'save-in-flight' })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, readInFlight: true }))), { enabled: false, reason: 'read-in-flight' })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveEligibility({ ...open, previewInFlight: true }))), { enabled: false, reason: 'preview-in-flight' })
    assert.throws(() => musicTimingSaveEligibility(null), /object/)
    assert.throws(() => musicTimingSaveEligibility({}), /draft/)
    assert.strictEqual(musicTimingDraftValidity(edited.draftBody), true, 'a well-formed edited body must validate')
    assert.strictEqual(musicTimingDraftValidity(musicTimingDefaultBody()), true, 'the inherit default body must validate')
    assert.strictEqual(musicTimingDraftValidity(null), false)
    assert.strictEqual(musicTimingDraftValidity([]), false)
    assert.strictEqual(
      musicTimingDraftValidity({ ...edited.draftBody, tempo: { mode: 'fixed', bpm: 1000, beat_unit: 'quarter' } }),
      false,
      'an out-of-range fixed BPM must not validate'
    )
    assert.strictEqual(
      musicTimingDraftValidity({ ...edited.draftBody, meter: { mode: 'bogus' } }),
      false,
      'an unknown meter mode must not validate'
    )
    assert.strictEqual(
      musicTimingDraftValidity({ ...edited.draftBody, downbeat: { mode: 'anchor', anchor_seconds: NaN } }),
      false,
      'a non-finite bar-1 anchor must not validate'
    )

  })
}

checkTimingSaveEnabledGate()

function checkTimingSaveActiveScope() {
  contractCheck('timing-save-active-scope', () => {
    const trackSha256 = 'c'.repeat(64)
    const evidenceId = 'd'.repeat(64)
    const projectDraft = musicTimingEditDraft(
      musicTimingInitialDraft(
        { exists: true, revision: 3, interpretation: { ...musicTimingDefaultBody() } },
        { trackSha256, evidenceId, scope: 'project', epoch: 2 }
      ),
      { ...musicTimingDefaultBody(), meter: { mode: 'none', numerator: null, denominator: null, regions: [], confirmed_by_artist: true } }
    )
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveTarget(projectDraft))), {
      scope: 'project',
      trackSha256,
      expectedRevision: 3,
      isDefault: false
    })
    const scratchDefault = musicTimingInitialDraft({ exists: false }, { trackSha256, evidenceId, scope: 'scratch', epoch: 2 })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveTarget(scratchDefault))), {
      scope: 'scratch',
      trackSha256,
      expectedRevision: 0,
      isDefault: true
    })
    const projectDefault = musicTimingInitialDraft({ exists: false }, { trackSha256, evidenceId, scope: 'project', epoch: 2 })
    assert.strictEqual(musicTimingSaveTarget(projectDefault).expectedRevision, 0, 'Default writes revision 0 in its active scope')
    assert.throws(() => musicTimingSaveTarget({ ...scratchDefault, scope: 'elsewhere' }), /scope/)
    assert.throws(() => musicTimingSaveTarget({ ...scratchDefault, trackSha256: 'short' }), /track/)
    assert.throws(() => musicTimingSaveTarget(scratchDefault, 'project'), /scope/, 'the save target accepts no cross-scope override')
    assert.throws(() => musicTimingSaveTarget(null), /draft/)

  })
}

checkTimingSaveActiveScope()

function checkTimingSaveRequestSnapshot() {
  contractCheck('timing-save-request-snapshot', () => {
    const trackSha256 = 'e'.repeat(64)
    const evidenceId = 'f'.repeat(64)
    const body = {
      ...musicTimingDefaultBody(),
      tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 120, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true }
    }
    const scratchDraft = musicTimingEditDraft(
      musicTimingInitialDraft({ exists: false }, { trackSha256, evidenceId, scope: 'scratch', epoch: 3 }),
      body
    )
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveRequest(scratchDraft))), {
      track_sha256: trackSha256,
      evidence_id: evidenceId,
      expected_revision: 0,
      value: JSON.parse(JSON.stringify(musicTimingCanonicalBody(body)))
    })
    assert.ok(!('project_ref' in musicTimingSaveRequest(scratchDraft)), 'a scratch save must not carry a project ref')
    const projectDraft = musicTimingEditDraft(
      musicTimingInitialDraft(
        { exists: true, revision: 4, interpretation: { ...musicTimingDefaultBody() } },
        { trackSha256, evidenceId, scope: 'project', epoch: 3 }
      ),
      body
    )
    const projectRef = { project_id: 'project-1' }
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingSaveRequest(projectDraft, projectRef))), {
      track_sha256: trackSha256,
      evidence_id: evidenceId,
      expected_revision: 4,
      project_ref: { project_id: 'project-1' },
      value: JSON.parse(JSON.stringify(musicTimingCanonicalBody(body)))
    })
    assert.deepStrictEqual(Object.keys(musicTimingSaveRequest(projectDraft, projectRef).project_ref), ['project_id'], 'the save snapshot must use the ID-only project ref')
    const snapshot = musicTimingSaveRequest(scratchDraft)
    snapshot.value.tempo.bpm = 999
    assert.strictEqual(scratchDraft.draftBody.tempo.bpm, 120, 'the save snapshot must copy the complete body')
    assert.throws(() => musicTimingSaveRequest(projectDraft), /project_ref/, 'a project save requires its active-scope project ref')
    assert.throws(() => musicTimingSaveRequest(projectDraft, { project_id: 'project-1', directory: 'C:\\private' }), /ID-only/)
    assert.throws(() => musicTimingSaveRequest(scratchDraft, projectRef), /project/, 'a scratch save accepts no project ref')
    assert.throws(() => musicTimingSaveRequest({ ...scratchDraft, evidenceId: 'short' }), /evidence/, 'the save snapshot must carry the exact evidence id')
    assert.throws(() => musicTimingSaveRequest({ ...scratchDraft, scope: 'elsewhere' }), /scope/)
    assert.throws(() => musicTimingSaveRequest(null), /draft/)

  })
}

checkTimingSaveRequestSnapshot()

function checkTimingSaveWriteFence() {
  contractCheck('timing-save-write-fence', () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingWriteFence({ saveInFlight: true }))), { editsBlocked: true, transitionsBlocked: true })
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingWriteFence({ saveInFlight: true, abortRequested: true }))),
      { editsBlocked: true, transitionsBlocked: true },
      'an abort signal must not dissolve the durable write fence'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingWriteFence({ saveInFlight: false, abortRequested: true }))),
      { editsBlocked: false, transitionsBlocked: false },
      'abort alone is not a durable fence'
    )
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingWriteFence({ saveInFlight: false }))), { editsBlocked: false, transitionsBlocked: false })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingWriteFence({}))), { editsBlocked: false, transitionsBlocked: false })
    assert.throws(() => musicTimingWriteFence(null), /object/)
    assert.throws(() => musicTimingWriteFence([]), /object/)

  })
}

checkTimingSaveWriteFence()

function checkTimingSaveSuccessAdoption() {
  contractCheck('timing-save-success-adoption', () => {
    const trackSha256 = '1'.repeat(64)
    const evidenceId = '2'.repeat(64)
    const loaded = musicTimingInitialDraft(
      { exists: true, revision: 2, interpretation: { ...musicTimingDefaultBody() } },
      { trackSha256, evidenceId, scope: 'project', epoch: 4 }
    )
    const edited = musicTimingEditDraft(loaded, {
      ...musicTimingDefaultBody(),
      tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 128, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true }
    })
    assert.strictEqual(edited.dirty, true)
    const before = JSON.parse(JSON.stringify(edited))
    const response = { ok: true, exists: true, revision: 3, interpretation: JSON.parse(JSON.stringify(edited.draftBody)) }
    const adopted = musicTimingAdoptSaveSuccess(edited, response)
    assert.strictEqual(adopted.exists, true)
    assert.strictEqual(adopted.revision, 3, 'the adopted revision must come from the save response')
    assert.strictEqual(adopted.dirty, false, 'an adopted save must settle clean without a redundant read')
    assert.strictEqual(adopted.generation, edited.generation, 'adoption is not an edit')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(adopted.baseBody)), JSON.parse(JSON.stringify(edited.draftBody)))
    assert.deepStrictEqual(JSON.parse(JSON.stringify(adopted.draftBody)), JSON.parse(JSON.stringify(edited.draftBody)))
    assert.strictEqual(adopted.trackSha256, trackSha256)
    assert.strictEqual(adopted.evidenceId, evidenceId)
    assert.strictEqual(adopted.scope, 'project')
    assert.strictEqual(adopted.epoch, 4)
    assert.deepStrictEqual(JSON.parse(JSON.stringify(edited)), before, 'adoption must not mutate the dirty draft')
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingSaveEligibility({
        draft: adopted,
        previewFingerprint: musicTimingDraftFingerprint(adopted),
        conflict: null, saveInFlight: false, readInFlight: false, previewInFlight: false, valid: true
      }))),
      { enabled: false, reason: 'clean' },
      'an adopted save must settle clean without a redundant read'
    )
    assert.throws(() => musicTimingAdoptSaveSuccess(edited, { ok: false, reason_code: 'music_conflict' }), /successful/)
    assert.throws(() => musicTimingAdoptSaveSuccess(edited, { ok: true, revision: 0, interpretation: edited.draftBody }), /revision/)
    assert.throws(() => musicTimingAdoptSaveSuccess(edited, { ok: true, revision: 3 }), /interpretation/)
    assert.throws(() => musicTimingAdoptSaveSuccess(edited, null), /response/)
    assert.throws(() => musicTimingAdoptSaveSuccess(null, response), /draft/)

  })
}

checkTimingSaveSuccessAdoption()

function checkTimingSavePostResolve() {
  contractCheck('timing-save-post-resolve', () => {
    const trackSha256 = '3'.repeat(64)
    const evidenceId = '4'.repeat(64)
    const edited = musicTimingEditDraft(
      musicTimingInitialDraft(
        { exists: true, revision: 5, interpretation: { ...musicTimingDefaultBody() } },
        { trackSha256, evidenceId, scope: 'project', epoch: 5 }
      ),
      { ...musicTimingDefaultBody(), downbeat: { mode: 'anchor', anchor_seconds: 1.5, confirmed_by_artist: true } }
    )
    const adopted = musicTimingAdoptSaveSuccess(edited, {
      ok: true, exists: true, revision: 6, interpretation: JSON.parse(JSON.stringify(edited.draftBody))
    })
    const projectRef = { project_id: 'project-9' }
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingPostSaveResolveRequest(adopted, projectRef))), {
      track_sha256: trackSha256,
      evidence_id: evidenceId,
      project_ref: { project_id: 'project-9' }
    })
    assert.ok(!('value' in musicTimingPostSaveResolveRequest(adopted, projectRef)), 'post-save resolve must not resend the saved body')
    const scratchAdopted = musicTimingAdoptSaveSuccess(
      musicTimingEditDraft(
        musicTimingInitialDraft({ exists: false }, { trackSha256, evidenceId, scope: 'scratch', epoch: 5 }),
        { ...musicTimingDefaultBody() }
      ),
      { ok: true, exists: true, revision: 1, interpretation: JSON.parse(JSON.stringify(musicTimingDefaultBody())) }
    )
    assert.deepStrictEqual(JSON.parse(JSON.stringify(musicTimingPostSaveResolveRequest(scratchAdopted))), {
      track_sha256: trackSha256,
      evidence_id: evidenceId
    })
    assert.ok(!('project_ref' in musicTimingPostSaveResolveRequest(scratchAdopted)), 'a scratch resolve must not carry a project ref')
    assert.throws(() => musicTimingPostSaveResolveRequest(adopted), /project_ref/, 'a project resolve requires its active-scope project ref')
    assert.throws(() => musicTimingPostSaveResolveRequest(scratchAdopted, projectRef), /project/, 'a scratch resolve accepts no project ref')
    assert.throws(() => musicTimingPostSaveResolveRequest({ ...adopted, evidenceId: 'short' }, projectRef), /evidence/, 'post-save resolve must use the exact saved Evidence')
    assert.throws(() => musicTimingPostSaveResolveRequest({ ...adopted, scope: 'elsewhere' }, projectRef), /scope/)
    assert.throws(() => musicTimingPostSaveResolveRequest(null), /draft/)

  })
}

checkTimingSavePostResolve()

function checkTimingResolveFailureRetry() {
  contractCheck('timing-resolve-failure-retry', () => {
    assert.strictEqual(musicTimingMapRefreshPendingLabel(), 'Saved timing · Map refresh pending', 'the pending label must be exact')
    const trackSha256 = '5'.repeat(64)
    const evidenceId = '6'.repeat(64)
    const adopted = musicTimingAdoptSaveSuccess(
      musicTimingEditDraft(
        musicTimingInitialDraft({ exists: false }, { trackSha256, evidenceId, scope: 'scratch', epoch: 6 }),
        { ...musicTimingDefaultBody() }
      ),
      { ok: true, exists: true, revision: 1, interpretation: JSON.parse(JSON.stringify(musicTimingDefaultBody())) }
    )
    const retry = JSON.parse(JSON.stringify(musicTimingResolveRetryRequest(adopted)))
    assert.deepStrictEqual(retry, { track_sha256: trackSha256, evidence_id: evidenceId })
    assert.ok(!('value' in retry) && !('expected_revision' in retry), 'retry must perform resolve only, never a second save')
    const projectRetry = JSON.parse(JSON.stringify(musicTimingResolveRetryRequest({ ...adopted, scope: 'project' }, { project_id: 'project-2' })))
    assert.deepStrictEqual(projectRetry, {
      track_sha256: trackSha256,
      evidence_id: evidenceId,
      project_ref: { project_id: 'project-2' }
    })
    assert.throws(() => musicTimingResolveRetryRequest(null), /draft/)
    assert.throws(() => musicTimingResolveRetryRequest({ ...adopted, scope: 'elsewhere' }), /scope/)

  })
}

checkTimingResolveFailureRetry()

function checkTimingSaveConflictPreservesDraft() {
  contractCheck('timing-save-conflict-preserves-draft', () => {
    const trackSha256 = '7'.repeat(64)
    const evidenceId = '8'.repeat(64)
    const edited = musicTimingEditDraft(
      musicTimingInitialDraft(
        { exists: true, revision: 2, interpretation: { ...musicTimingDefaultBody() } },
        { trackSha256, evidenceId, scope: 'project', epoch: 7 }
      ),
      { ...musicTimingDefaultBody(), meter: { mode: 'none', numerator: null, denominator: null, regions: [], confirmed_by_artist: true } }
    )
    const before = JSON.parse(JSON.stringify(edited))
    const outcome = musicTimingConflictFromSaveError(edited, { ok: false, reason_code: 'music_conflict', message: 'Music interpretation changed elsewhere.' })
    assert.ok(outcome && typeof outcome === 'object', 'a save conflict must surface, not throw')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(outcome.draft)), before, 'conflict preserves the local draft')
    assert.strictEqual(outcome.draft.dirty, true, 'the preserved draft must stay dirty')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(outcome.conflict)), { reason: 'conflict', expectedRevision: 2 })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(edited)), before, 'conflict handling must not mutate the dirty draft')
    assert.ok(musicTimingConflictFromSaveError(edited, { code: 'scratch_conflict' }) !== null, 'store-level revision conflicts must surface too')
    assert.strictEqual(musicTimingConflictFromSaveError(edited, { ok: true, revision: 3, interpretation: edited.draftBody }), null, 'success is not a conflict')
    assert.strictEqual(musicTimingConflictFromSaveError(edited, { ok: false, reason_code: 'music_state_unavailable' }), null, 'only a revision conflict preserves the draft')
    assert.strictEqual(musicTimingConflictFromSaveError(edited, null), null)
    assert.throws(() => musicTimingConflictFromSaveError(null, { ok: false, reason_code: 'music_conflict' }), /draft/)

  })
}

checkTimingSaveConflictPreservesDraft()

function checkTimingConflictReviewReapply() {
  contractCheck('timing-conflict-review-reapply', () => {
    const trackSha256 = '9'.repeat(64)
    const evidenceId = '0'.repeat(64)
    const localEdited = musicTimingEditDraft(
      musicTimingInitialDraft(
        { exists: true, revision: 2, interpretation: { ...musicTimingDefaultBody() } },
        { trackSha256, evidenceId, scope: 'project', epoch: 8 }
      ),
      {
        ...musicTimingDefaultBody(),
        tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 140, beat_unit: 'quarter', grid_source: 'regular_grid', confirmed_by_artist: true },
        sections: [{ section_id: 'local-only' }]
      }
    )
    const latestBody = {
      ...musicTimingDefaultBody(),
      tempo: { mode: 'fixed', selected_candidate_id: null, bpm: 100, beat_unit: 'quarter', grid_source: 'detected_beats', confirmed_by_artist: true },
      sections: [{ section_id: 'latest-kept' }],
      lyrics: { text: 'latest words' }
    }
    const reapplied = musicTimingReapplyLatest(localEdited, { exists: true, revision: 3, interpretation: JSON.parse(JSON.stringify(latestBody)) })
    assert.deepStrictEqual(JSON.parse(JSON.stringify(reapplied.draftBody.tempo)), JSON.parse(JSON.stringify(localEdited.draftBody.tempo)), 'reapply keeps the local tempo')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(reapplied.draftBody.meter)), JSON.parse(JSON.stringify(localEdited.draftBody.meter)), 'reapply keeps the local meter')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(reapplied.draftBody.downbeat)), JSON.parse(JSON.stringify(localEdited.draftBody.downbeat)), 'reapply keeps the local downbeat')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(reapplied.draftBody.sections)), JSON.parse(JSON.stringify(latestBody.sections)), 'reapply must preserve the latest sections')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(reapplied.draftBody.lyrics)), JSON.parse(JSON.stringify(latestBody.lyrics)), 'reapply must preserve the latest lyrics')
    assert.deepStrictEqual(JSON.parse(JSON.stringify(reapplied.baseBody)), JSON.parse(JSON.stringify(musicTimingCanonicalBody(latestBody))))
    assert.strictEqual(reapplied.revision, 3)
    assert.strictEqual(reapplied.exists, true)
    assert.strictEqual(reapplied.dirty, true, 'the reapplied draft must re-preview as dirty')
    assert.strictEqual(reapplied.generation, localEdited.generation + 1)
    assert.strictEqual(reapplied.trackSha256, trackSha256)
    assert.strictEqual(reapplied.scope, 'project')
    assert.throws(() => musicTimingReapplyLatest(localEdited, { exists: false, revision: 0, interpretation: null }), /interpretation/)
    assert.throws(() => musicTimingReapplyLatest(localEdited, null), /latest/)
    assert.throws(() => musicTimingReapplyLatest(null, { exists: true, revision: 3, interpretation: latestBody }), /draft/)

  })
}

checkTimingConflictReviewReapply()

function checkTimingSaveStaleCallbackGuard() {
  contractCheck('timing-save-stale-callback-guard', () => {
    const trackA = 'ab'.repeat(32)
    const evidenceA = 'cd'.repeat(32)
    const trackB = 'ef'.repeat(32)
    const evidenceB = '12'.repeat(32)
    const dispatched = { token: 7, epoch: 9, trackSha256: trackA, evidenceId: evidenceA, scope: 'project', generation: 2 }
    const current = { token: 7, epoch: 9, trackSha256: trackA, evidenceId: evidenceA, scope: 'project', generation: 2 }
    assert.strictEqual(musicTimingSaveShouldCommit(dispatched, current), true)
    assert.strictEqual(
      musicTimingSaveShouldCommit(dispatched, { ...current, trackSha256: trackB, evidenceId: evidenceB }),
      false,
      'a track switch must invalidate the pending save'
    )
    assert.strictEqual(
      musicTimingSaveShouldCommit(dispatched, { ...current, epoch: 10 }),
      false,
      'a context epoch change must invalidate the pending save and resolve'
    )
    assert.strictEqual(
      musicTimingSaveShouldCommit(dispatched, { ...current, token: 8 }),
      false,
      'a newer save token must invalidate the stale callback'
    )
    assert.strictEqual(
      musicTimingSaveShouldCommit(dispatched, { ...current, scope: 'scratch' }),
      false,
      'a scope change must invalidate the pending save'
    )
    assert.strictEqual(
      musicTimingSaveShouldCommit(dispatched, { ...current, evidenceId: evidenceB }),
      false,
      're-analysis must invalidate the pending save'
    )
    assert.strictEqual(
      musicTimingSaveShouldCommit(dispatched, { ...current, generation: 3 }),
      false,
      'a reloaded draft must invalidate the stale callback'
    )
    assert.strictEqual(musicTimingSaveShouldCommit(null, current), false)
    assert.strictEqual(musicTimingSaveShouldCommit(dispatched, null), false)
    assert.strictEqual(musicTimingSaveShouldCommit({ ...dispatched, token: undefined }, current), false)

  })
}

checkTimingSaveStaleCallbackGuard()

function checkTimingDirtyGuardMountBinding() {
  contractCheck('timing-dirty-guard-mount-binding', () => {

  })
}

checkTimingDirtyGuardMountBinding()

function checkTimingDirtyGuardTrackOrder() {
  contractCheck('timing-dirty-guard-track-order', () => {

  })
}

checkTimingDirtyGuardTrackOrder()

function checkTimingDirtyGuardContextOrder() {
  contractCheck('timing-dirty-guard-context-order', () => {

  })
}

checkTimingDirtyGuardContextOrder()

function checkTimingDirtyGuardPendingIdentity() {
  contractCheck('timing-dirty-guard-pending-identity', () => {
    const musicTimingDirtyTransitionIntent = loadFunction('musicTimingDirtyTransitionIntent')
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionIntent({ dirty: true, kind: 'track', target: 'track-a', token: 3 }))),
      { token: 3, kind: 'track', target: 'track-a' }
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionIntent({ dirty: true, kind: 'open-project', token: 4 }))),
      { token: 4, kind: 'open-project' },
      'open-project starts targetless until the chooser selects one'
    )
    assert.strictEqual(
      musicTimingDirtyTransitionIntent({ dirty: false, kind: 'track', target: 'track-a', token: 5 }),
      null,
      'a clean draft opens no pending transition'
    )
    assert.strictEqual(musicTimingDirtyTransitionIntent({ dirty: true, kind: 'bogus', target: 'x', token: 5 }), null)
    assert.strictEqual(musicTimingDirtyTransitionIntent({ dirty: true, kind: 'track', target: 'x', token: '5' }), null)
    assert.strictEqual(musicTimingDirtyTransitionIntent(null), null)
    assert.strictEqual(musicTimingDirtyTransitionIntent({ dirty: true, token: 5 }), null)

  })
}

checkTimingDirtyGuardPendingIdentity()

function checkTimingDirtyGuardStayInert() {
  contractCheck('timing-dirty-guard-stay-inert', () => {
    const musicTimingDirtyTransitionResolve = loadFunction('musicTimingDirtyTransitionResolve')
    const pending = { token: 6, kind: 'track', target: 'track-b' }
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionResolve(pending, 6, 'stay'))),
      { effect: 'stay' }
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionResolve(pending, 7, 'stay'))),
      { effect: 'stay' },
      'a stale token must also stay'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionResolve(null, 6, 'stay'))),
      { effect: 'stay' }
    )

  })
}

checkTimingDirtyGuardStayInert()

function checkTimingDirtyGuardDiscardCurrent() {
  contractCheck('timing-dirty-guard-discard-current', () => {
    const musicTimingDirtyTransitionResolve = loadFunction('musicTimingDirtyTransitionResolve')
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionResolve({ token: 8, kind: 'track', target: 'track-c' }, 8, 'discard'))),
      { effect: 'switch', kind: 'track', target: 'track-c' }
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionResolve({ token: 9, kind: 'open-project' }, 9, 'discard'))),
      { effect: 'switch', kind: 'open-project' },
      'targetless discard still switches after resolution'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionResolve({ token: 8, kind: 'track', target: 'track-c' }, 10, 'discard'))),
      { effect: 'stay' },
      'a stale token must not discard'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionResolve({ token: 8, kind: 'track', target: 'track-c' }, 8, 'bogus'))),
      { effect: 'stay' }
    )

  })
}

checkTimingDirtyGuardDiscardCurrent()

function checkTimingDirtyGuardSaveFreeze() {
  contractCheck('timing-dirty-guard-save-freeze', () => {
    const musicTimingDirtyTransitionAfterSave = loadFunction('musicTimingDirtyTransitionAfterSave')
    const frozen = { token: 11, kind: 'track', target: 'track-d' }
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionAfterSave(frozen, 11, true))),
      { effect: 'switch', kind: 'track', target: 'track-d' }
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionAfterSave({ token: 11, kind: 'open-project' }, 11, true))),
      { effect: 'switch', kind: 'open-project' }
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionAfterSave(frozen, 11, false))),
      { effect: 'stay' },
      'a failed save keeps the current context'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionAfterSave(frozen, 12, true))),
      { effect: 'stay' },
      'a stale token applies nothing after save'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionAfterSave(null, 11, true))),
      { effect: 'stay' }
    )

  })
}

checkTimingDirtyGuardSaveFreeze()

function checkTimingDirtyGuardReplacementInvalidates() {
  contractCheck('timing-dirty-guard-replacement-invalidates', () => {

  })
}

checkTimingDirtyGuardReplacementInvalidates()

function checkTimingDirtyGuardSaveFailureKeepsContext() {
  contractCheck('timing-dirty-guard-save-failure-keeps-context', () => {
    const musicTimingDirtyTransitionAfterSave = loadFunction('musicTimingDirtyTransitionAfterSave')
    const frozen = { token: 14, kind: 'no-project', target: { kind: 'no-project' } }
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionAfterSave(frozen, 14, 1))),
      { effect: 'stay' },
      'a truthy non-success must keep the current context'
    )
    assert.deepStrictEqual(
      JSON.parse(JSON.stringify(musicTimingDirtyTransitionAfterSave(frozen, 14, 'yes'))),
      { effect: 'stay' },
      'a truthy non-success must keep the current context'
    )

  })
}

checkTimingDirtyGuardSaveFailureKeepsContext()

function checkTimingDirtyGuardUnmountClears() {
  contractCheck('timing-dirty-guard-unmount-clears', () => {

  })
}

checkTimingDirtyGuardUnmountClears()

assert.strictEqual(musicTransportMediaOut(12, 12), 12)
assert.strictEqual(musicTransportMediaOut(12, 11.9995), 11.9995)
assert.strictEqual(musicTransportMediaOut(8, 12), 8)
assert.strictEqual(musicTransportMediaOut(NaN, 12), null)
assert.strictEqual(musicTransportMediaOut(8, Infinity), null)
assert.strictEqual(musicTransportMediaOut(8, 0), null)
assert.strictEqual(musicTransportMediaOut(-1, 12), null)

checkSeekLowerClamp()
assert.deepStrictEqual(JSON.parse(JSON.stringify(musicSeekLogical(7.25, 20, 19.9995))), {
  logicalTransportTime: 7.25,
  physicalTime: 7.25
})
assert.deepStrictEqual(JSON.parse(JSON.stringify(musicSeekLogical(20, 20, 19.9995))), {
  logicalTransportTime: 20,
  physicalTime: 19.9995
})
checkSeekUpperClamp()
assert.strictEqual(musicSeekLogical(7, 0, 7), null)
assert.strictEqual(musicSeekLogical(Infinity, 20, 20), null)
assert.strictEqual(musicSeekLogical(7, 20, NaN), null)

assert.strictEqual(musicObservePhysical(9.25, 12, 20, 20, true, { mediaOut: musicTransportMediaOut }), 9.25)
assert.strictEqual(musicObservePhysical(12, 12, 20, 20, true, { mediaOut: musicTransportMediaOut }), 12)
assert.strictEqual(musicObservePhysical(11.9995, 12, 11.9995, 20, true, { mediaOut: musicTransportMediaOut }), 12)
assert.strictEqual(musicObservePhysical(99, 12, 11.9995, 20, true, { mediaOut: musicTransportMediaOut }), 12)
assert.strictEqual(musicObservePhysical(11.9995, 12, 11.9995, 20, false, { mediaOut: musicTransportMediaOut }), 11.9995)
assert.strictEqual(musicObservePhysical(NaN, 12, 20, 20, true, { mediaOut: musicTransportMediaOut }), null)
let injectedMediaOutCalls = []
const injectedMediaOut = (selectionOut, mediaDuration) => {
  injectedMediaOutCalls.push([selectionOut, mediaDuration])
  return 6
}
assert.strictEqual(
  musicObservePhysical(7, 12, 11.9995, 20, true, { mediaOut: injectedMediaOut }),
  12
)
assert.deepStrictEqual(injectedMediaOutCalls, [[12, 11.9995]])

const initialTransport = {
  status: 'ready_paused',
  sourceToken: 3,
  mediaDuration: 20,
  logicalTransportTime: 2,
  ready: true,
  playing: false,
  errorCode: null
}
assert.strictEqual(musicTransportOwnsSource(initialTransport, 3), true)
assert.strictEqual(musicTransportOwnsSource(initialTransport, 2), false)
assert.strictEqual(musicTransportOwnsSource(initialTransport, '3'), false)

const transitionOptions = { ownsSource: musicTransportOwnsSource }
const sourceTransitionInput = {
  status: 'playing',
  sourceToken: 3,
  mediaDuration: 19.9995,
  logicalTransportTime: 17,
  ready: true,
  playing: true,
  errorCode: 'media_error'
}
const sourceTransitionBefore = JSON.parse(JSON.stringify(sourceTransitionInput))
const loadingTransport = musicTransportTransition(sourceTransitionInput, { type: 'source' }, transitionOptions)
checkSourceResetLogicalTime(loadingTransport)
assert.deepStrictEqual(JSON.parse(JSON.stringify(sourceTransitionInput)), sourceTransitionBefore)
assert.deepStrictEqual(
  JSON.parse(JSON.stringify(musicTransportTransition(loadingTransport, { type: 'canplay', sourceToken: 3 }, transitionOptions))),
  JSON.parse(JSON.stringify(loadingTransport))
)
const sameTokenCanplayInput = { ...loadingTransport }
const sameTokenCanplayBefore = JSON.stringify(sameTokenCanplayInput)
const sameTokenCanplayOutput = musicTransportTransition(sameTokenCanplayInput, {
  type: 'canplay',
  sourceToken: 4
}, transitionOptions)
assert.deepStrictEqual(JSON.parse(JSON.stringify(sameTokenCanplayOutput)), JSON.parse(sameTokenCanplayBefore))
assert.strictEqual(JSON.stringify(sameTokenCanplayInput), sameTokenCanplayBefore)
const staleEventInput = {
  ...loadingTransport,
  logicalTransportTime: 6
}
const staleEventBefore = JSON.parse(JSON.stringify(staleEventInput))
const staleEventOutput = musicTransportTransition(staleEventInput, {
  type: 'loadedmetadata',
  sourceToken: 3,
  mediaDuration: 20,
  evidenceDuration: 20
}, transitionOptions)
assert.deepStrictEqual(JSON.parse(JSON.stringify(staleEventOutput)), staleEventBefore)
assert.deepStrictEqual(JSON.parse(JSON.stringify(staleEventInput)), staleEventBefore)

let injectedOwnershipChecks = 0
const injectedOwnershipOptions = {
  ownsSource: () => {
    injectedOwnershipChecks += 1
    return false
  }
}
const injectedOwnershipInput = { ...initialTransport }
const injectedOwnershipBefore = JSON.parse(JSON.stringify(injectedOwnershipInput))
const injectedOwnershipOutput = musicTransportTransition(injectedOwnershipInput, {
  type: 'loadedmetadata',
  sourceToken: 3,
  mediaDuration: 20,
  evidenceDuration: 20
}, injectedOwnershipOptions)
assert.strictEqual(injectedOwnershipChecks, 1)
assert.deepStrictEqual(JSON.parse(JSON.stringify(injectedOwnershipOutput)), injectedOwnershipBefore)
assert.deepStrictEqual(JSON.parse(JSON.stringify(injectedOwnershipInput)), injectedOwnershipBefore)

const staleErrorInput = { ...initialTransport }
const staleErrorBefore = JSON.stringify(staleErrorInput)
const staleErrorOutput = musicTransportTransition(staleErrorInput, {
  type: 'error',
  sourceToken: 2
}, transitionOptions)
assert.deepStrictEqual(JSON.parse(JSON.stringify(staleErrorOutput)), JSON.parse(staleErrorBefore))
assert.strictEqual(JSON.stringify(staleErrorInput), staleErrorBefore)
const initialErrorInput = {
  status: 'no_source',
  sourceToken: 0,
  mediaDuration: null,
  logicalTransportTime: 0,
  ready: false,
  playing: false,
  errorCode: null
}
const initialErrorBefore = JSON.stringify(initialErrorInput)
const initialErrorOutput = musicTransportTransition(initialErrorInput, {
  type: 'error',
  sourceToken: 0
}, transitionOptions)
assert.strictEqual(initialErrorOutput.status, 'error')
assert.strictEqual(initialErrorOutput.errorCode, 'media_error')
assert.strictEqual(JSON.stringify(initialErrorInput), initialErrorBefore)
const loadingErrorInput = { ...loadingTransport }
const loadingErrorBefore = JSON.stringify(loadingErrorInput)
const loadingErrorOutput = musicTransportTransition(loadingErrorInput, {
  type: 'error',
  sourceToken: 4
}, transitionOptions)
assert.strictEqual(loadingErrorOutput.status, 'error')
assert.strictEqual(loadingErrorOutput.errorCode, 'media_error')
assert.strictEqual(JSON.stringify(loadingErrorInput), loadingErrorBefore)

const stalePlayInput = { ...initialTransport }
const stalePlayBefore = JSON.stringify(stalePlayInput)
const stalePlayOutput = musicTransportTransition(stalePlayInput, {
  type: 'play',
  sourceToken: 2
}, transitionOptions)
assert.deepStrictEqual(JSON.parse(JSON.stringify(stalePlayOutput)), JSON.parse(stalePlayBefore))
assert.strictEqual(JSON.stringify(stalePlayInput), stalePlayBefore)

const stalePauseInput = {
  ...initialTransport,
  status: 'playing',
  ready: true,
  playing: true,
  errorCode: null
}
const stalePauseBefore = JSON.stringify(stalePauseInput)
const stalePauseOutput = musicTransportTransition(stalePauseInput, {
  type: 'pause',
  sourceToken: 2
}, transitionOptions)
assert.deepStrictEqual(JSON.parse(JSON.stringify(stalePauseOutput)), JSON.parse(stalePauseBefore))
assert.strictEqual(JSON.stringify(stalePauseInput), stalePauseBefore)

const staleEndedInput = {
  ...initialTransport,
  status: 'playing',
  ready: true,
  playing: true,
  errorCode: null
}
const staleEndedBefore = JSON.stringify(staleEndedInput)
const staleEndedOutput = musicTransportTransition(staleEndedInput, {
  type: 'ended',
  sourceToken: 2
}, transitionOptions)
assert.deepStrictEqual(JSON.parse(JSON.stringify(staleEndedOutput)), JSON.parse(staleEndedBefore))
assert.strictEqual(JSON.stringify(staleEndedInput), staleEndedBefore)

const unmountInput = {
  status: 'playing',
  sourceToken: 8,
  mediaDuration: 17.5,
  logicalTransportTime: 12.25,
  ready: true,
  playing: true,
  errorCode: 'media_error'
}
const unmountBefore = JSON.parse(JSON.stringify(unmountInput))
const unmountedTransport = musicTransportTransition(unmountInput, { type: 'unmount' }, transitionOptions)
assert.deepStrictEqual(JSON.parse(JSON.stringify(unmountedTransport)), {
  status: 'no_source',
  sourceToken: 9,
  mediaDuration: null,
  logicalTransportTime: 0,
  ready: false,
  playing: false,
  errorCode: null
})
assert.deepStrictEqual(JSON.parse(JSON.stringify(unmountInput)), unmountBefore)
assert.strictEqual(musicTransportTransition(loadingTransport, { type: 'play', sourceToken: 4 }, transitionOptions).status, 'loading_metadata')

const waitingTransport = musicTransportTransition(loadingTransport, {
  type: 'loadedmetadata',
  sourceToken: 4,
  mediaDuration: 19.9995,
  evidenceDuration: 20
}, transitionOptions)
assert.strictEqual(waitingTransport.status, 'waiting_canplay')
assert.strictEqual(waitingTransport.ready, false)
const exactMillisecondBoundaryTransport = musicTransportTransition(loadingTransport, {
  type: 'loadedmetadata',
  sourceToken: 4,
  mediaDuration: 20.001,
  evidenceDuration: 20
}, transitionOptions)
assert.strictEqual(exactMillisecondBoundaryTransport.status, 'waiting_canplay')
assert.strictEqual(exactMillisecondBoundaryTransport.mediaDuration, 20.001)
const effectiveBoundaryMediaDuration = 0.001 + Number.EPSILON * 8
const effectiveBoundaryEvidenceDuration = Number.MIN_VALUE
const inclusiveEffectiveBoundaryTransport = musicTransportTransition(loadingTransport, {
  type: 'loadedmetadata',
  sourceToken: 4,
  mediaDuration: effectiveBoundaryMediaDuration,
  evidenceDuration: effectiveBoundaryEvidenceDuration
}, transitionOptions)
assert.strictEqual(inclusiveEffectiveBoundaryTransport.status, 'waiting_canplay')
const overEffectiveBoundaryTransport = musicTransportTransition(loadingTransport, {
  type: 'loadedmetadata',
  sourceToken: 4,
  mediaDuration: effectiveBoundaryMediaDuration + Number.EPSILON * 8,
  evidenceDuration: effectiveBoundaryEvidenceDuration
}, transitionOptions)
assert.strictEqual(overEffectiveBoundaryTransport.status, 'error')
assert.strictEqual(overEffectiveBoundaryTransport.errorCode, 'media_mismatch')
const justOverMillisecondBoundaryTransport = musicTransportTransition(loadingTransport, {
  type: 'loadedmetadata',
  sourceToken: 4,
  mediaDuration: 20.0010001,
  evidenceDuration: 20
}, transitionOptions)
assert.strictEqual(justOverMillisecondBoundaryTransport.status, 'error')
assert.strictEqual(justOverMillisecondBoundaryTransport.errorCode, 'media_mismatch')
const readyTransport = musicTransportTransition(waitingTransport, { type: 'canplay', sourceToken: 4 }, transitionOptions)
assert.strictEqual(readyTransport.status, 'ready_paused')
assert.strictEqual(readyTransport.ready, true)
const playingTransport = musicTransportTransition(readyTransport, { type: 'play', sourceToken: 4 }, transitionOptions)
assert.strictEqual(playingTransport.status, 'playing')
assert.strictEqual(playingTransport.playing, true)
const pausedTransport = musicTransportTransition(playingTransport, { type: 'pause', sourceToken: 4 }, transitionOptions)
assert.strictEqual(pausedTransport.status, 'ready_paused')
assert.strictEqual(pausedTransport.playing, false)

const mismatchTransport = musicTransportTransition(loadingTransport, {
  type: 'loadedmetadata',
  sourceToken: 4,
  mediaDuration: 19.998,
  evidenceDuration: 20
}, transitionOptions)
assert.strictEqual(mismatchTransport.status, 'error')
assert.strictEqual(mismatchTransport.errorCode, 'media_mismatch')
assert.strictEqual(mismatchTransport.ready, false)
const invalidMediaTransport = musicTransportTransition(loadingTransport, {
  type: 'loadedmetadata',
  sourceToken: 4,
  mediaDuration: Infinity,
  evidenceDuration: 20
}, transitionOptions)
assert.strictEqual(invalidMediaTransport.status, 'error')
assert.strictEqual(invalidMediaTransport.errorCode, 'media_invalid')

const selectionFiveSeconds = musicNormalizeSelection({ start: 2, end: 3 }, 10)
assert.deepStrictEqual(JSON.parse(JSON.stringify(selectionFiveSeconds)), { start: 2, end: 7 })
const selectionShiftedIntoBounds = musicNormalizeSelection({ start: 9, end: 9.5 }, 10)
assert.deepStrictEqual(JSON.parse(JSON.stringify(selectionShiftedIntoBounds)), { start: 5, end: 10 })
const stringSelection = { start: '9', end: '9.5' }
const stringSelectionBefore = JSON.stringify(stringSelection)
const normalizedStringSelection = musicNormalizeSelection(stringSelection, '10')
assert.deepStrictEqual(JSON.parse(JSON.stringify(normalizedStringSelection)), { start: 5, end: 10 })
assert.notStrictEqual(normalizedStringSelection, stringSelection)
assert.strictEqual(JSON.stringify(stringSelection), stringSelectionBefore)
assert.deepStrictEqual(JSON.parse(JSON.stringify(musicNormalizeSelection(null, 10))), { start: 0, end: 10 })
const shortTrackSelection = musicNormalizeSelection({ start: 1, end: 1.1 }, 3)
assert.deepStrictEqual(JSON.parse(JSON.stringify(shortTrackSelection)), { start: 0, end: 3 })
const selectionStartOutOfRange = musicNormalizeSelection({ start: -3, end: 8 }, 20)
assert.deepStrictEqual(JSON.parse(JSON.stringify(selectionStartOutOfRange)), { start: 0, end: 8 })
const selectionEndOutOfRange = musicNormalizeSelection({ start: 2, end: 99 }, 20)
assert.deepStrictEqual(JSON.parse(JSON.stringify(selectionEndOutOfRange)), { start: 2, end: 20 })
const cappedSelection = musicNormalizeSelection({ start: 0, end: 99 }, 30, 8)
assert.deepStrictEqual(JSON.parse(JSON.stringify(cappedSelection)), { start: 0, end: 8 })
const mutableSelection = { start: 9, end: 9.5 }
const mutableSelectionBefore = JSON.stringify(mutableSelection)
const normalizedMutableSelection = musicNormalizeSelection(mutableSelection, 10)
assert.notStrictEqual(normalizedMutableSelection, mutableSelection)
assert.deepStrictEqual(JSON.parse(JSON.stringify(normalizedMutableSelection)), { start: 5, end: 10 })
assert.strictEqual(JSON.stringify(mutableSelection), mutableSelectionBefore)
assert.deepStrictEqual(mutableSelection, { start: 9, end: 9.5 })
assert.strictEqual(musicNormalizeSelection({ start: 0, end: 1 }, 0), null)
assert.strictEqual(musicNormalizeSelection({ start: 0, end: 1 }, Infinity), null)
assert.deepStrictEqual(JSON.parse(JSON.stringify(musicNormalizeSelection({ start: 0.013, end: 5.017 }, 20, 20))), { start: 0.013, end: 5.017 }, 'decoded seconds must not be frame-quantized')

Promise.all([playPromiseOwnership, componentTransportWiring, dataUrlFallbackRuntime, analysisHydrationRuntime, currentPlayEventThenReject, playSuccessClearsError, latePlayEventOwnership, pendingPlayCancellation, pauseEventPendingPlayInvalidation, selectionEditPendingPlay, loopContinuationOneShot, musicSurfaceVisibilityWiring, timingDraftInitialRead, timingReadEpochTokenGuard, timingInspectorWorkspaceWiring]).then(async () => {
  await verifyAllWiring()
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(sessionBootstrapLedger.registers > 0, 'the harness registered the plugin at least once')
  assert.strictEqual(sessionBootstrapLedger.calls.length, sessionBootstrapLedger.registers, `one session bootstrap per plugin register, never more (${sessionBootstrapLedger.calls.length} calls, ${sessionBootstrapLedger.registers} registers)`)
  assert.ok(sessionBootstrapLedger.calls.every(options => JSON.stringify(options) === '{"method":"POST"}'), 'the session bootstrap is a body-less POST: ' + JSON.stringify(sessionBootstrapLedger.calls.slice(0, 3)))
  const expectedContractCheckLedger = [
    'custom-transport-surface',
    'play-readiness-and-rejection',
    'selection-snapshot-identity',
    'evidence-duration-authority',
    'analysis-entry-duration-authority',
    'source-change-pauses-before-assignment',
    'play-promise-ownership',
    'loop-playback-continuation',
    'playback-endpoint-contract',
    'paused-scrub-coalescing',
    'error-scrub-inert',
    'error-state-playhead-keyboard-inert',
    'selection-mutation-wiring',
    'waveform-handle-keyboard-runtime',
    'default-interior-pointer-scrub',
    'explicit-range-move-gesture',
    'waveform-pointer-runtime-input',
    'numeric-out-runtime',
    'numeric-length-runtime',
    'format-music-time-rollover',
    'selection-edit-invariant',
    'visibility-pause-no-resume',
    'music-surface-visibility-wiring',
    'raf-display-clock',
    'viewport-follow-and-overview-ownership',
    'detail-time-ruler',
    'rendered-length-bounds',
    'keyboard-transport-behavior',
    'keyboard-editable-exclusion',
    'overview-keyboard-alternative',
    'component-transport-wiring',
    'data-url-fallback-runtime',
    'analysis-hydration-runtime',
    'current-play-event-then-reject',
    'play-success-clears-error',
    'late-play-event-ownership',
    'play-reset-runtime',
    'timeupdate-fallback-wiring',
    'scrub-raf-cleanup',
    'pending-play-cancellation',
    'pause-event-pending-play-invalidation',
    'selection-edit-pending-play',
    'loop-continuation-one-shot',
    'renderer-path-privacy',
    'keyboard-transport-controls',
    'visible-range-follow-wiring',
    'timing-draft-initial-read',
    'timing-draft-generation-dirty',
    'timing-preview-request-shape',
    'timing-preview-commit-schedule',
    'timing-read-epoch-token-guard',
    'timing-ghost-source-ownership',
    'timing-stale-preview-retention',
    'timing-ghost-label-truth',
    'timing-ghost-path-privacy',
    'timing-inspector-tempo-input',
    'timing-inspector-beat-unit',
    'timing-inspector-meter-language',
    'timing-inspector-mixed-table',
    'timing-inspector-bar1-snap',
    'timing-inspector-numeric-validation',
    'timing-inspector-ghost-grid-events',
    'timing-inspector-controls',
    'timing-inspector-workspace-wiring',
    'timing-inspector-action-controls',
    'timing-conflict-recovery-runtime',
    'timing-save-enabled-gate',
    'timing-save-active-scope',
    'timing-save-request-snapshot',
    'timing-save-write-fence',
    'timing-save-success-adoption',
    'timing-save-post-resolve',
    'timing-resolve-failure-retry',
    'timing-save-conflict-preserves-draft',
    'timing-conflict-review-reapply',
    'timing-save-stale-callback-guard',
    'timing-dirty-guard-mount-binding',
    'timing-dirty-guard-track-order',
    'timing-dirty-guard-context-order',
    'timing-dirty-guard-pending-identity',
    'timing-dirty-guard-stay-inert',
    'timing-dirty-guard-discard-current',
    'timing-dirty-guard-save-freeze',
    'timing-dirty-guard-replacement-invalidates',
    'timing-dirty-guard-save-failure-keeps-context',
    'timing-dirty-guard-unmount-clears',
    'seek-lower-clamp',
    'seek-upper-clamp',
    'source-reset-logical-time'
  ]
  const expectedLegacyContractChecks = [
    'custom-transport-surface',
    'play-readiness-and-rejection',
    'selection-snapshot-identity',
    'evidence-duration-authority',
    'source-change-pauses-before-assignment',
    'loop-playback-continuation',
    'playback-endpoint-contract',
    'paused-scrub-coalescing',
    'error-scrub-inert',
    'selection-mutation-wiring',
    'waveform-handle-keyboard-runtime',
    'waveform-pointer-runtime-input',
    'selection-edit-invariant',
    'visibility-pause-no-resume',
    'raf-display-clock',
    'viewport-follow-and-overview-ownership',
    'keyboard-transport-behavior',
    'keyboard-editable-exclusion',
    'overview-keyboard-alternative',
    'renderer-path-privacy',
    'keyboard-transport-controls',
    'visible-range-follow-wiring',
    'seek-lower-clamp',
    'seek-upper-clamp',
    'source-reset-logical-time'
  ]
  const expectedFreshTask9ComponentChecks = [
    'analysis-entry-duration-authority',
    'play-promise-ownership',
    'error-state-playhead-keyboard-inert',
    'default-interior-pointer-scrub',
    'explicit-range-move-gesture',
    'numeric-out-runtime',
    'numeric-length-runtime',
    'format-music-time-rollover',
    'music-surface-visibility-wiring',
    'detail-time-ruler',
    'rendered-length-bounds',
    'component-transport-wiring',
    'data-url-fallback-runtime',
    'analysis-hydration-runtime',
    'current-play-event-then-reject',
    'play-success-clears-error',
    'late-play-event-ownership',
    'play-reset-runtime',
    'timeupdate-fallback-wiring',
    'scrub-raf-cleanup',
    'pending-play-cancellation',
    'pause-event-pending-play-invalidation',
    'selection-edit-pending-play',
    'loop-continuation-one-shot'
  ]
  const expectedFreshTask10TimingChecks = [
    'timing-draft-initial-read',
    'timing-draft-generation-dirty',
    'timing-preview-request-shape',
    'timing-preview-commit-schedule',
    'timing-read-epoch-token-guard',
    'timing-ghost-source-ownership',
    'timing-stale-preview-retention',
    'timing-ghost-label-truth',
    'timing-ghost-path-privacy'
  ]
  const expectedFreshTask11TimingChecks = [
    'timing-inspector-tempo-input',
    'timing-inspector-beat-unit',
    'timing-inspector-meter-language',
    'timing-inspector-mixed-table',
    'timing-inspector-bar1-snap',
    'timing-inspector-numeric-validation',
    'timing-inspector-ghost-grid-events',
    'timing-inspector-controls',
    'timing-inspector-workspace-wiring'
  ]
  const expectedFreshTask12SaveChecks = [
    'timing-save-enabled-gate',
    'timing-save-active-scope',
    'timing-save-request-snapshot',
    'timing-save-write-fence',
    'timing-save-success-adoption',
    'timing-save-post-resolve',
    'timing-resolve-failure-retry',
    'timing-save-conflict-preserves-draft',
    'timing-conflict-review-reapply',
    'timing-save-stale-callback-guard'
  ]
  const expectedFreshTask13GuardChecks = [
    'timing-dirty-guard-mount-binding',
    'timing-dirty-guard-track-order',
    'timing-dirty-guard-context-order',
    'timing-dirty-guard-pending-identity',
    'timing-dirty-guard-stay-inert',
    'timing-dirty-guard-discard-current',
    'timing-dirty-guard-save-freeze',
    'timing-dirty-guard-replacement-invalidates',
    'timing-dirty-guard-save-failure-keeps-context',
    'timing-dirty-guard-unmount-clears'
  ]
  const expectedFreshTask14TimingActionChecks = [
    'timing-inspector-action-controls',
    'timing-conflict-recovery-runtime'
  ]
  const categoryLists = [
    ['legacy', expectedLegacyContractChecks],
    ['fresh Task9 component', expectedFreshTask9ComponentChecks],
    ['fresh Task10 timing', expectedFreshTask10TimingChecks],
    ['fresh Task11 timing', expectedFreshTask11TimingChecks],
    ['fresh Task12 save', expectedFreshTask12SaveChecks],
    ['fresh Task13 guard', expectedFreshTask13GuardChecks],
    ['fresh Task14 timing actions', expectedFreshTask14TimingActionChecks]
  ]
  for (const [label, ids] of categoryLists) {
    assert.strictEqual(new Set(ids).size, ids.length, `${label} contract list must not contain duplicates`)
  }
  const allCategorizedChecks = categoryLists.flatMap(([, ids]) => ids)
  assert.strictEqual(allCategorizedChecks.length, expectedContractCheckLedger.length, 'contract taxonomy must account for every expected check')
  assert.strictEqual(new Set(allCategorizedChecks).size, allCategorizedChecks.length, 'contract taxonomy categories must not overlap')
  assert.deepStrictEqual(
    [...allCategorizedChecks].sort(),
    [...expectedContractCheckLedger].sort(),
    'contract taxonomy must partition the exact expected ledger'
  )
  assert.strictEqual(expectedContractCheckLedger.length, 89, 'expected contract ledger must contain 89 product checks')
  assert.strictEqual(expectedLegacyContractChecks.length, 25, 'historical legacy contract list must contain 25 checks')
  assert.strictEqual(expectedFreshTask9ComponentChecks.length, 24, 'Task9 fresh component ledger must contain 24 checks')
  assert.strictEqual(expectedFreshTask10TimingChecks.length, 9, 'Task10 fresh timing ledger must contain 9 checks')
  assert.strictEqual(expectedFreshTask11TimingChecks.length, 9, 'Task11 fresh timing ledger must contain 9 checks')
  assert.strictEqual(expectedFreshTask12SaveChecks.length, 10, 'Task12 fresh save ledger must contain 10 checks')
  assert.strictEqual(expectedFreshTask14TimingActionChecks.length, 2, 'Task14 timing action ledger must contain 2 checks')
  assert.deepStrictEqual(contractCheckLedger, expectedContractCheckLedger, 'executed contract ledger must exactly match expected checks with no missing or duplicate IDs')
  assert.strictEqual(new Set(contractCheckLedger).size, contractCheckLedger.length, 'executed contract ledger must not contain duplicate IDs')
  const executedFor = ids => contractCheckLedger.filter(id => ids.includes(id))
  assert.deepStrictEqual(executedFor(expectedLegacyContractChecks), expectedLegacyContractChecks, 'all historical legacy contracts must execute exactly once')
  assert.deepStrictEqual(executedFor(expectedFreshTask9ComponentChecks), expectedFreshTask9ComponentChecks, 'all fresh Task9 component contracts must execute exactly once')
  assert.deepStrictEqual(executedFor(expectedFreshTask10TimingChecks), expectedFreshTask10TimingChecks, 'all fresh Task10 timing contracts must execute exactly once')
  assert.deepStrictEqual(executedFor(expectedFreshTask11TimingChecks), expectedFreshTask11TimingChecks, 'all fresh Task11 timing contracts must execute exactly once')
  assert.deepStrictEqual(executedFor(expectedFreshTask12SaveChecks), expectedFreshTask12SaveChecks, 'all fresh Task12 save contracts must execute exactly once')
  assert.deepStrictEqual(executedFor(expectedFreshTask13GuardChecks), expectedFreshTask13GuardChecks, 'all fresh Task13 guard contracts must execute exactly once')
  const legacyExecutedCount = executedFor(expectedLegacyContractChecks).length
  const freshExecutedCount = executedFor(expectedFreshTask9ComponentChecks).length
  const timingExecutedCount = executedFor(expectedFreshTask10TimingChecks).length
  const inspectorExecutedCount = executedFor(expectedFreshTask11TimingChecks).length
  const saveExecutedCount = executedFor(expectedFreshTask12SaveChecks).length
  const guardExecutedCount = executedFor(expectedFreshTask13GuardChecks).length
  const timingActionExecutedCount = executedFor(expectedFreshTask14TimingActionChecks).length
  console.log(`music-map-phase3: PASS ${contractCheckLedger.length}/${expectedContractCheckLedger.length} product contracts; FAIL 0`)
}).catch(error => {
  console.error(error && error.stack ? error.stack : error)
  process.exitCode = 1
})
