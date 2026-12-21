// Timeline edit algebra: apply verbs by name. Pure functions on the studio.timeline/1
// `state`; the input is never mutated and every result is validated. Twin of
// backend/film-suite/dashboard/timeline/ops.py (apply_op / apply_ops); the shared fixtures
// in tests/backend/fixtures/timeline must give byte-identical results in both.
// Ripple of attached overlay clips and markers is a post-pass over clip edges before and
// after the verb (OpenCut classic ripple/diff.ts), so the verbs themselves stay simple.

import { TimelineError, fail, validateState } from './timeline-schema.js'
import { bad, clone, starts, storyline, timelineOf, videoTracks, sortOverlay, itemTracks, isFree } from './timeline-lookup.js'
import { AUDIO_OPS } from './timeline-audio.js'
import { CONTINUE_OPS } from './timeline-continue.js'
import { PRO_OPS, curveGuard, curveHeads, fitTransitions } from './timeline-pro.js'
import { CUT_OPS } from './timeline-cut.js'
import { NEST_OPS } from './timeline-nest.js'
import { FRAME_OPS } from './timeline-frame-op.js'
import { PLACE_OPS } from './timeline-alternatives.js'
import { placeOriginalProblem } from './timeline-place-rules.js'
import { fixParts } from './timeline-frame.js'
// Lane w23-bins: the nest facts the route fills in (and the page-live fakes answer with), re-exported for them.
export { cutsList, nestInfo } from './timeline-nest.js'
import { syncSound } from './timeline-audio-sync.js'
import { opAppend, opInsert, opOverwrite, opSplit } from './timeline-place.js'
import { opDelete, opMove, opRoll, opSetAudio, opSetEnabled, opSetLabel, opSlip, opSwapTake, opTrim } from './timeline-edit.js'
import {
  opAddMarker, opAddTimeline, opFitToBeats, opMoveMarker, opPlaceMusic, opPutSlot, opRemoveMarker,
  opRemoveMusic, opRenameTimeline, opSetActive, opSwapMusicSource,
} from './timeline-music.js'

import { CAPABILITIES } from './timeline-memory.js'

export const OPS = Object.freeze({
  append: opAppend, insert: opInsert, overwrite: opOverwrite, split: opSplit,
  trim: opTrim, roll: opRoll, slip: opSlip, move: opMove, delete: opDelete,
  swap_take: opSwapTake, set_audio: opSetAudio, set_enabled: opSetEnabled,
  set_label: opSetLabel, add_marker: opAddMarker, move_marker: opMoveMarker,
  remove_marker: opRemoveMarker, place_music: opPlaceMusic, remove_music: opRemoveMusic,
  swap_music_source: opSwapMusicSource,
  fit_to_beats: opFitToBeats, put_slot: opPutSlot, add_timeline: opAddTimeline,
  set_active: opSetActive, rename_timeline: opRenameTimeline,
  ...AUDIO_OPS,
  ...CONTINUE_OPS,
  ...PRO_OPS,
  ...CUT_OPS,
  ...NEST_OPS,
  ...FRAME_OPS,
  ...PLACE_OPS,
})
const STATE_LEVEL = new Set(['add_timeline', 'set_active', 'put_slot', 'duplicate_timeline', 'delete_timeline'])

function edges(timeline) {
  const out = new Map()
  for (const track of videoTracks(timeline)) {
    const s = starts(track)
    track.items.forEach((item, i) => out.set(item.id, [s[i], s[i] + item.duration_frames]))
  }
  return out
}

function mergeGaps(track) {
  const merged = []
  for (const item of track.items) {
    if (item.type === 'gap' && merged.length && merged[merged.length - 1].type === 'gap') merged[merged.length - 1].duration_frames += item.duration_frames
    else merged.push(item)
  }
  track.items = merged
}

function postPass(timeline, before, pending) {
  mergeGaps(storyline(timeline))
  let after = edges(timeline)
  const clips = new Map()
  for (const track of videoTracks(timeline)) for (const item of track.items) if (item.type === 'clip') clips.set(item.id, item)
  for (const track of itemTracks(timeline)) {
    if (!isFree(track)) continue
    for (const item of track.items) {
      const attach = item.attach
      if (attach === undefined || attach === null) continue
      if (clips.has(attach.clip) && clips.get(attach.clip) !== item) {
        item.record_start_frame = after.get(attach.clip)[0] + attach.offset_frames
        if (item.record_start_frame < 0) fail('out_of_range', `${item.id} would start before frame 0`)
      } else item.attach = null
    }
    sortOverlay(track)
  }
  syncSound(timeline, clips, edges(timeline))
  for (const marker of timeline.markers) {
    const target = marker.attach_clip
    if (target === undefined || target === null) continue
    if (after.has(target) && before.has(target)) {
      marker.frame += after.get(target)[0] - before.get(target)[0]
      if (marker.frame < 0) fail('out_of_range', `marker ${marker.id} would move before frame 0`)
    } else if (!after.has(target)) marker.attach_clip = null
  }
  timeline.markers.sort((a, b) => a.frame - b.frame)
  after = edges(timeline)
  for (const [id, item] of clips) {
    if (!before.has(id) || !after.has(id)) continue
    for (const [edge, position] of [['in', 0], ['out', 1]]) {
      const anchor = item.anchors[edge]
      if (anchor !== null) anchor.offset_frames += after.get(id)[position] - before.get(id)[position]
    }
  }
  for (const [id, anchor] of pending) clips.get(id).anchors.out = anchor
  fitTransitions(timeline, before)
}

// Apply one verb by name; returns { state, result }. `state` is untouched.
// The model-level options of the caller (never an op field): today only timing_memory (timeline-memory.js).
function capabilitiesOf(options) {
  const wanted = (options && options.capabilities) || []
  if (!Array.isArray(wanted) && !(wanted instanceof Set)) bad('capabilities must be a list')
  const list = [...wanted]
  if (list.some(c => typeof c !== 'string' || !CAPABILITIES.includes(c))) bad('capabilities must be among ' + [...CAPABILITIES].sort().join(', '))
  return new Set(list)
}

// F3 (both twins): a place that stays keeps its original takes[0].
export function checkOriginals(before, after) {
  const problem = placeOriginalProblem(before, after)
  if (problem !== null) fail(problem[0], problem[1])
}

// Place ids a project's history already used: a new or forked place never gets one of them.
function reservedOf(options) {
  const list = [...((options && options.reservedPlaces) || [])]
  if (list.some(v => typeof v !== 'string')) bad('reservedPlaces must be place ids')
  return new Set(list)
}

export function applyOp(state, op, options = {}) {
  const capabilities = capabilitiesOf(options)
  const reservedPlaces = reservedOf(options)
  if (op === null || typeof op !== 'object' || Array.isArray(op) || typeof op.op !== 'string') bad('an op is an object with an op name')
  const handler = Object.prototype.hasOwnProperty.call(OPS, op.op) ? OPS[op.op] : null
  if (!handler) fail('unknown_op', `unknown op ${op.op}`)
  const work = clone(state), args = clone(op)
  const target = STATE_LEVEL.has(op.op) ? null : timelineOf(work, args)
  const before = target ? edges(target) : new Map()
  const ctx = { minFrames: 1, pendingAnchors: [], capabilities, reservedPlaces }
  const heads = curveHeads(target) // lane w6-tempo: speed keys count from a clip's first frame
  const result = handler(work, args, ctx)
  checkOriginals(state, work) // a place that stays keeps its original, whatever the verb
  // A file-only edit has no edges to update and must leave every other occurrence alone.
  if (target && op.op !== 'swap_music_source') { postPass(target, before, ctx.pendingAnchors); curveGuard(heads, target, op.op); fixParts(target) } // fixParts: the parts of a split move keep their frames
  validateState(work)
  return { state: work, result }
}

// Apply a batch atomically: all verbs or none. A refusal carries `opIndex`.
export function applyOps(state, ops, options = {}) {
  const capabilities = capabilitiesOf(options)
  const reservedPlaces = reservedOf(options)
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > 500) bad('ops must be a list of 1..500 ops')
  validateState(state)
  const results = []
  let current = state
  ops.forEach((op, index) => {
    try { const out = applyOp(current, op, { capabilities, reservedPlaces }); current = out.state; results.push(out.result) }
    catch (error) { if (error instanceof TimelineError) error.opIndex = index; throw error }
  })
  return { state: current, results }
}

// Clamp-first query: how far would this trim/roll/slip go, without applying it.
export function clampOp(state, op) {
  const { result } = applyOp(state, op)
  return { requested: result.requested, applied: result.applied }
}

export { TimelineError, validateState }
export { refsOf, summarize } from './timeline-summary.js'
// Lane w39-words: the editor's phrases of the ops (the label rule of routes/projects/timeline_1.py, and old labels mapped).
export { OP_WORDS, labelFor, opPhrase, wordedLabel } from './timeline-words.js'
export { defaultState, newTimeline, SCHEMA, SCHEMA_1_1, SCHEMA_1_2, schemaOf } from './timeline-schema.js'
export { CAPABILITIES, withoutTimingMemory } from './timeline-memory.js'