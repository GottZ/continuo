// Timeline edit verbs, part 2: edges and order (trim, roll, slip, move, delete, swap take,
// clip fields). Twin of backend/film-suite/dashboard/timeline/ops.py. Clamp first: the legal
// delta is computed before anything moves (filmcraft clamp_trim :654-700, roll :887-934,
// slip :936-948, ripple delete :443; MIT OR Apache-2.0).

import { soundFollows, clipSourceFrames, fail, TimelineError } from './timeline-schema.js'
import { refKind } from './timeline-place-rules.js'
import { sourceMap } from './timeline-speed.js'
import { retarget } from './timeline-retarget.js'
import { settle } from './timeline-memory.js'
import {
  bad, checkArgs, clamp, clipOf, clone, find, has, head, idList, int, moving, newId,
  sortOverlay, tail, timelineOf, unlocked, INF, isFree, itemTracks, notLinked, pictureOf, trackOf,
  shiftIn, shiftOut,
} from './timeline-lookup.js'

function neighbours(track, index) {
  const items = track.items
  const prevEnd = index === 0 ? 0 : items[index - 1].record_start_frame + items[index - 1].duration_frames
  const nextStart = index + 1 >= items.length ? INF : items[index + 1].record_start_frame
  return [prevEnd, nextStart]
}

// The legal delta of a trim, without applying it (the UI's "handle ends here").
export function clampTrim(timeline, track, index, edge, delta, minFrames = 1) {
  const item = track.items[index], rate = timeline.rate, overlay = isFree(track)
  if (edge === 'in') {
    let lo = -head(item, rate)
    if (overlay) lo = Math.max(lo, -(item.record_start_frame - neighbours(track, index)[0]))
    return clamp(delta, lo, item.duration_frames - minFrames)
  }
  let hi = tail(item, rate)
  if (overlay) hi = Math.min(hi, neighbours(track, index)[1] - (item.record_start_frame + item.duration_frames))
  return clamp(delta, -(item.duration_frames - minFrames), hi)
}

export function opTrim(state, args, ctx) {
  checkArgs(args, ['clip', 'edge', 'delta'])
  const timeline = timelineOf(state, args)
  const [track, index] = find(timeline, args.clip)
  unlocked(track)
  const item = track.items[index], edge = args.edge
  notLinked(item)
  if (edge !== 'in' && edge !== 'out') bad('edge must be in or out')
  const delta = int(args.delta, 'delta')
  const applied = clampTrim(timeline, track, index, edge, delta, ctx.minFrames)
  if (applied && item.type === 'clip' && item.anchors !== undefined) item.anchors[edge] = null // an edge the artist moves leaves its beat
  if (edge === 'in') {
    shiftIn(item, applied, timeline.rate)
    if (isFree(track)) {
      item.record_start_frame += applied
      if (item.attach !== undefined && item.attach !== null) item.attach.offset_frames += applied
    }
  } else shiftOut(item, applied, timeline.rate)
  return { op: 'trim', requested: delta, applied }
}

export function opRoll(state, args, ctx) {
  checkArgs(args, ['left', 'delta'], ['right'])
  const timeline = timelineOf(state, args)
  const [track, index] = find(timeline, args.left)
  unlocked(track)
  if (index + 1 >= track.items.length) fail('not_adjacent', `${args.left} has no item after it`)
  const left = track.items[index], right = track.items[index + 1]
  notLinked(left); notLinked(right)
  if (has(args, 'right') && args.right !== right.id) fail('not_adjacent', `${args.right} does not follow ${args.left}`)
  if (isFree(track) && left.record_start_frame + left.duration_frames !== right.record_start_frame) fail('not_adjacent', 'the clips do not touch')
  const delta = int(args.delta, 'delta'), rate = timeline.rate
  const lo = Math.max(-(left.duration_frames - ctx.minFrames), -head(right, rate))
  const hi = Math.min(right.duration_frames - ctx.minFrames, tail(left, rate))
  const applied = clamp(delta, lo, hi)
  if (applied) for (const [item, edge] of [[left, 'out'], [right, 'in']]) if (item.type === 'clip' && item.anchors !== undefined) item.anchors[edge] = null
  shiftOut(left, applied, rate)
  shiftIn(right, applied, rate)
  if (isFree(track)) {
    right.record_start_frame += applied
    if (right.attach !== undefined && right.attach !== null) right.attach.offset_frames += applied
  }
  return { op: 'roll', requested: delta, applied }
}

export function opSlip(state, args) {
  checkArgs(args, ['clip', 'delta'])
  const timeline = timelineOf(state, args)
  const [track, , item] = clipOf(timeline, args.clip)
  unlocked(track)
  notLinked(item)
  const delta = int(args.delta, 'delta')
  if (!moving(item)) return { op: 'slip', requested: delta, applied: 0 }
  const used = clipSourceFrames(item, timeline.rate)
  const newIn = clamp(item.source_in_frame + delta, 0, item.media_info.frames - used)
  const applied = newIn - item.source_in_frame
  item.source_in_frame = newIn
  return { op: 'slip', requested: delta, applied }
}

export function opMove(state, args) {
  checkArgs(args, ['clips'], ['to_index', 'delta', 'to_track'])
  const timeline = timelineOf(state, args)
  const ids = idList(args.clips, 'clips')
  const located = ids.map(id => find(timeline, id))
  let track = located[0][0]
  if (located.some(([t]) => t !== track)) bad('move takes clips of one track')
  unlocked(track)
  for (const [t, i] of located) notLinked(t.items[i])
  if (has(args, 'to_track')) {
    if (track.kind !== 'audio') bad('to_track moves sound clips between sound tracks')
    const target = unlocked(trackOf(timeline, args.to_track))
    if (target.kind !== 'audio') bad('to_track names a sound track')
    if (target !== track) {
      const movingItems = track.items.filter(i => ids.includes(i.id))
      track.items = track.items.filter(i => !ids.includes(i.id))
      target.items.push(...movingItems)
      track = target
    }
  }
  if (track.kind === 'video' && track.role === 'storyline') {
    if (has(args, 'delta') || !has(args, 'to_index')) bad('storyline move takes to_index (reorder)')
    const movingItems = track.items.filter(i => ids.includes(i.id))
    const rest = track.items.filter(i => !ids.includes(i.id))
    const to = int(args.to_index, 'to_index', 0, rest.length)
    track.items = [...rest.slice(0, to), ...movingItems, ...rest.slice(to)]
    return { op: 'move' }
  }
  if (has(args, 'to_index') || (!has(args, 'delta') && !has(args, 'to_track'))) bad('overlay move takes delta (frames)')
  const delta = int(has(args, 'delta') ? args.delta : 0, 'delta')
  for (const item of track.items) {
    if (!ids.includes(item.id)) continue
    if (item.record_start_frame + delta < 0) fail('out_of_range', `${item.id} would start before frame 0`)
    item.record_start_frame += delta
    if (item.attach !== undefined && item.attach !== null) item.attach.offset_frames += delta
  }
  sortOverlay(track)
  return { op: 'move' }
}

export function opDelete(state, args) {
  checkArgs(args, ['clips'], ['ripple'])
  const timeline = timelineOf(state, args)
  const ids = idList(args.clips, 'clips')
  const ripple = has(args, 'ripple') ? args.ripple : true
  if (typeof ripple !== 'boolean') bad('ripple must be true or false')
  for (const id of ids) unlocked(find(timeline, id)[0])
  const reserved = new Set()
  for (const track of itemTracks(timeline)) {
    if (isFree(track) || ripple) { track.items = track.items.filter(i => !ids.includes(i.id)); continue }
    track.items = track.items.map(item => {
      if (!ids.includes(item.id)) return item
      const gapId = newId(state, 'g', reserved)
      reserved.add(gapId)
      return { id: gapId, type: 'gap', duration_frames: item.duration_frames }
    })
  }
  return { op: 'delete', removed: [...ids] }
}

const PLACE_PREFIX = 'place_' // a slot of one clip occurrence (backend timeline/ops_place.py)
// What a refused swap tells the caller to choose from (the retarget kernel's answer): in points that fit, or frames.
const RETARGET_CHOICE = { needs_entry: ['min', 'max'], entry_not_exact: ['below', 'above', 'min', 'max'], take_too_short: ['frames', 'needs'] }

// Another source for one picture clip: it shows the same source time first. The first
// shown frame (sourceMap, so a reversed clip's last read frame) and the frames read at the new rate
// (clipSourceFrames) come from the clip itself; the retarget kernel works out the in point, never
// copied, clamped or rounded (entry_not_exact / needs_entry / take_too_short refuse, nothing
// changes). Nothing is remembered yet: a swap whose way back would need a memory (a still at a
// time other than 0, a retimed clip becoming a still) is refused with needs_storage. A legacy slot
// lists and selects the take as before; a place takes only its own alternatives and is copied for
// this clip when several clips share it.
export function opSwapTake(state, args, ctx = {}) {
  const memory = Boolean(ctx.capabilities && ctx.capabilities.has('timing_memory'))
  checkArgs(args, ['clip', 'ref', 'media_info'], memory ? ['kind', 'source_rate', 'source_in_frame'] : ['kind', 'source_rate'])
  const timeline = timelineOf(state, args)
  const [track, , item] = pictureOf(timeline, args.clip)
  unlocked(track)
  const info = args.media_info
  if (info === null || typeof info !== 'object' || Array.isArray(info) || !has(info, 'frames')) bad('media_info must give frames (null for a still)')
  const frames = info.frames
  if (frames !== null) int(frames, 'media_info.frames', 1)
  const slotId = item.source.slot
  let slot = state.slots.find(s => s.id === slotId) || null
  const place = slot !== null && slotId.startsWith(PLACE_PREFIX)
  if (place && !slot.takes.includes(args.ref)) fail('not_an_alternative', `${JSON.stringify(String(args.ref).slice(0, 80))} is not an alternative of ${slotId}`)
  let kind = has(args, 'kind') ? args.kind : item.source.kind
  if (place) { // an alternative's kind is its ref's; a caller's other kind is refused
    kind = refKind(args.ref)
    if (has(args, 'kind') && args.kind !== kind) fail('unverified_ref', `${JSON.stringify(String(args.ref).slice(0, 80))} is a ${kind}, not a ${String(args.kind).slice(0, 20)}`)
  }
  const sync = has(item, 'sync') ? item.sync : null
  if (sync !== null && !memory) fail('timing_memory_off', `${item.id} keeps timing memory; this edit would lose it`)
  const offsets = Object.fromEntries(Object.entries((sync && sync.offsets) || {}))
  const offsetOf = ref => (Object.prototype.hasOwnProperty.call(offsets, ref) ? offsets[ref] : null)
  const stillNow = item.media_info.frames === null
  const retime = item.retime || null
  if (frames === null && retime !== null && !memory) fail('needs_storage', `${item.id} changes speed; a still has none, and the way back cannot be kept yet`)
  // The motion the clip has after the swap: a still has none (memory keeps it); a still that returns gets it back.
  const keptMotion = frames === null ? (stillNow ? ((sync && sync.motion) || null) : retime) : null
  const motionAfter = frames === null ? null : (stillNow ? ((sync && sync.motion) || null) : retime)
  const probe = { ...item, media_info: clone(info), source_rate: clone(has(args, 'source_rate') ? args.source_rate : item.source_rate) }
  delete probe.retime
  if (motionAfter !== null) probe.retime = clone(motionAfter)
  const request = {
    current: { shown: stillNow ? null : sourceMap(item, timeline.rate, 0, 1)[0], rate: stillNow ? null : item.source_rate,
      offset: stillNow ? null : offsetOf(item.source.ref), base: stillNow ? ((sync && sync.base) || null) : null },
    target: { frames, rate: frames === null ? null : probe.source_rate, offset: offsetOf(args.ref), used: frames === null ? 1 : clipSourceFrames(probe, timeline.rate), reverse: Boolean(motionAfter && motionAfter.reverse) },
  }
  if (has(args, 'source_in_frame')) request.confirm_in = args.source_in_frame
  const answer = retarget(request)
  if (answer.status !== 'ok') {
    const details = Object.entries(answer).filter(([k]) => k !== 'status' && k !== 'code').map(([k, v]) => `${k} ${v}`).join(', ')
    const code = answer.code === 'invalid_retarget' ? 'invalid_op' : answer.code
    const error = new TimelineError(code, `${item.id} cannot show the same source time on ${JSON.stringify(String(args.ref).slice(0, 80))} (${details})`)
    if (Object.prototype.hasOwnProperty.call(RETARGET_CHOICE, code)) error.choice = Object.fromEntries(RETARGET_CHOICE[code].map(k => [k, answer[k]]))
    throw error
  }
  if (frames === null && !(answer.base.num === 0 && answer.base.den === 1) && !memory) fail('needs_storage', `${item.id} shows source time ${answer.base.num}/${answer.base.den} s; a still keeps no time yet`)
  item.source.ref = args.ref
  item.source.kind = kind
  item.media_info = probe.media_info
  item.source_rate = probe.source_rate
  item.source_in_frame = answer.in
  delete item.retime
  if (motionAfter !== null) item.retime = clone(motionAfter)
  if (memory) {
    if (answer.confirmed) Object.defineProperty(offsets, args.ref, { value: answer.offset, enumerable: true, writable: true, configurable: true }) // a data property even for a ref like __proto__
    settle(item, offsets, frames === null ? answer.base : null, keptMotion)
  }
  if (place) {
    let users = 0
    for (const t of state.timelines) for (const tr of t.tracks) for (const i of tr.items || []) if (i.type === 'clip' && i.source.slot === slotId) users += 1
    if (users > 1) { // this clip leaves the shared place with a copy of it; the others keep theirs
      slot = { ...clone(slot), id: newId(state, PLACE_PREFIX, ctx.reservedPlaces || new Set()) }
      state.slots.push(slot)
      item.source.slot = slot.id
    }
    slot.selected = args.ref
  } else if (slot !== null) {
    if (!slot.takes.includes(args.ref)) slot.takes.push(args.ref)
    slot.selected = args.ref
  }
  return { op: 'swap_take', source_in_frame: item.source_in_frame }
}

function setClipField(state, args, field, allowed) {
  checkArgs(args, ['clip', field])
  const timeline = timelineOf(state, args)
  const [track, , item] = (field === 'enabled' ? clipOf : pictureOf)(timeline, args.clip)
  unlocked(track)
  if (!allowed.includes(args[field])) bad(`${field} must be one of ${allowed.join(', ')}`)
  if (field === 'audio' && args[field] === 'on' && !soundFollows(item)) fail('retimed', `${item.id} changes speed; its own sound plays only at one speed of 50 .. 200 % forward (a ramp, hold, reverse or freeze keeps it off)`)
  item[field] = args[field]
  return { op: args.op }
}

export const opSetAudio = (state, args) => setClipField(state, args, 'audio', ['off', 'on'])
export const opSetEnabled = (state, args) => setClipField(state, args, 'enabled', [true, false])

export function opSetLabel(state, args) {
  checkArgs(args, ['clip'], ['label', 'note'])
  const timeline = timelineOf(state, args)
  const [track, , item] = clipOf(timeline, args.clip)
  unlocked(track)
  if (!has(args, 'label') && !has(args, 'note')) bad('set_label takes label and/or note')
  for (const key of ['label', 'note']) if (has(args, key)) item[key] = args[key]
  return { op: 'set_label' }
}