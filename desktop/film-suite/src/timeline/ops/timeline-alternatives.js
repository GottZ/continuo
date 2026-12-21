// Alternatives per clip occurrence (part of VID-222/VID-223): the public verbs bind_place {clip} and
// add_alternative {clip, ref}. Twin of backend/film-suite/dashboard/timeline/ops_place.py (op_bind_place,
// op_add_alternative, same checks in the same order); tests/backend/fixtures/place/place_ops.json gives both twins
// the same answers (checks/place-ops.cjs, tests/backend/test_r4_place_ops.py).
// A place is an ordinary slot whose id starts with place_: its takes list the clip's original first, its selected is
// that occurrence's choice. Binding makes (or, when a split or a copy shares one, copies) the clip's own place and
// leaves the legacy Video shot slot alone; adding never selects (swap_take plays one of them and guards places).
// An alternative is a take id, a picture id or registered footage (file:<sha256>); the verbs take no kind and no
// media facts from the caller, and the apply route verifies the ref inside the project before they run.

import { fail } from './timeline-schema.js'
import { checkArgs, newId, pictureOf, timelineOf, unlocked } from './timeline-lookup.js'
import { PLACE_PREFIX, isPlace, refKind } from './timeline-place-rules.js'

const MAX_ALTERNATIVES = 200 // the schema's limit of one slot's takes
const slotOf = (state, id) => (isPlace(id) ? state.slots.find(s => s.id === id) || null : null)

function occurrences(state, place) {
  let n = 0
  for (const timeline of state.timelines) for (const track of timeline.tracks) for (const item of track.items || []) {
    if (item.type === 'clip' && item.source.slot === place) n += 1
  }
  return n
}

function verified(ref) {
  if (refKind(ref) === null) fail('unverified_ref', 'an alternative is a take id, a picture job id or registered footage (file:<sha256>), not a path')
}

function locate(state, args) {
  const timeline = timelineOf(state, args)
  const [track, , item] = pictureOf(timeline, args.clip)
  return [timeline, track, item]
}

function full(slot) {
  if (slot.takes.length >= MAX_ALTERNATIVES) fail('too_many_alternatives', `a place keeps at most ${MAX_ALTERNATIVES} alternatives`)
}

// The clip's own place inside `state` (changed in place; applyOp hands a copy); answers the bind result.
function ownPlace(state, args, reserved = new Set()) {
  const [, track, item] = locate(state, args)
  const source = item.source
  if (source.kind === 'cut' || refKind(source.ref) !== source.kind) {
    fail('unverified_ref', `${item.id} plays ${source.kind} ${JSON.stringify(String(source.ref).slice(0, 80))}; only a take, a picture or registered footage can have alternatives`)
  }
  const current = slotOf(state, source.slot)
  if (current !== null && occurrences(state, current.id) === 1) return { op: 'bind_place', place: current.id, created: false }
  unlocked(track)
  const takes = current !== null ? [...current.takes] : []
  if (!takes.includes(source.ref)) takes.push(source.ref)
  const id = newId(state, PLACE_PREFIX, reserved) // never an id the project's history used
  state.slots.push({ id, name: Array.from(item.label || 'Clip').slice(0, 120).join(''), shot_id: null, takes, selected: source.ref })
  source.slot = id
  const result = { op: 'bind_place', place: id, created: true }
  if (current !== null) result.forked_from = current.id
  return result
}

export function opBindPlace(state, args, ctx = {}) {
  checkArgs(args, ['clip'])
  return ownPlace(state, args, ctx.reservedPlaces)
}

export function opAddAlternative(state, args, ctx = {}) {
  checkArgs(args, ['clip', 'ref'])
  verified(args.ref)
  const bound = ownPlace(state, args, ctx.reservedPlaces)
  const slot = slotOf(state, bound.place)
  const added = !slot.takes.includes(args.ref)
  if (added) {
    unlocked(locate(state, args)[1])
    full(slot)
    slot.takes.push(args.ref)
  }
  return { op: 'add_alternative', place: bound.place, added }
}

export const PLACE_OPS = Object.freeze({ bind_place: opBindPlace, add_alternative: opAddAlternative })
