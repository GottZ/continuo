// Structural rules of places, JS twin of backend/film-suite/dashboard/timeline/ops_place.py
// (ref_kind, check_places). A place is a slot whose id starts with place_; validateState (timeline-schema.js) asks
// placeProblem of every document, whoever wrote it (an apply, a whole write, Undo), and fails with its answer:
// * a place lists only take ids, picture ids and registered footage (file:<sha256>), each once (no path, no URL);
// * a clip that names a place names one that exists, plays a ref of its own kind, and that ref is one of the place's
//   alternatives (a clip cannot join a place by naming it).
// A legacy slot (the Video shot, put_slot) keeps whatever it lists. No imports from the schema: it stays a leaf.

import { isPictureId, isTakeId } from './timeline-take-ids.js'

export const PLACE_PREFIX = 'place_'
const FILE_RE = /^file:[0-9a-f]{64}$/

export function refKind(ref) {
  if (typeof ref !== 'string') return null
  if (isTakeId(ref)) return 'take'
  if (FILE_RE.test(ref)) return 'media'
  if (isPictureId(ref)) return 'picture'
  return null
}

export const isPlace = id => typeof id === 'string' && id.startsWith(PLACE_PREFIX)

// null when the places of `state` keep their rules, else [code, message] (the first problem, in document order).
export function placeProblem(state) {
  const places = new Map()
  for (const [index, slot] of state.slots.entries()) {
    if (!isPlace(slot.id)) continue
    const seen = new Set()
    for (const [t, ref] of slot.takes.entries()) {
      const path = `state.slots[${index}].takes[${t}]`
      if (refKind(ref) === null) return ['unverified_ref', `${path}: a place lists take, picture or footage ids only`]
      if (seen.has(ref)) return ['invalid_timeline', `${path}: listed twice`]
      seen.add(ref)
    }
    places.set(slot.id, seen)
  }
  for (const [ti, timeline] of state.timelines.entries()) {
    for (const [tri, track] of timeline.tracks.entries()) {
      for (const [ii, item] of (track.items || []).entries()) {
        if (item.type !== 'clip' || !isPlace(item.source.slot)) continue
        const path = `state.timelines[${ti}].tracks[${tri}].items[${ii}].source`
        const source = item.source
        if (!places.has(source.slot)) return ['invalid_timeline', `${path}.slot: names no place`]
        if (source.kind === 'cut' || refKind(source.ref) !== source.kind) return ['unverified_ref', `${path}: a place plays a take, picture or footage of its own kind`]
        if (!places.get(source.slot).has(source.ref)) return ['not_an_alternative', `${path}.ref: not one of the alternatives of ${source.slot}`]
      }
    }
  }
  return null
}

// A place that stays keeps its original (takes[0]); applyOp checks it after every verb. null or [code, message].
export function placeOriginalProblem(before, after) {
  const held = new Map()
  for (const slot of before.slots || []) if (isPlace(slot.id)) held.set(slot.id, slot.takes.length ? slot.takes[0] : null)
  for (const [index, slot] of (after.slots || []).entries()) {
    if (!isPlace(slot.id) || !held.has(slot.id)) continue
    const first = slot.takes.length ? slot.takes[0] : null
    if (first !== held.get(slot.id)) return ['place_original', `state.slots[${index}].takes[0]: ${slot.id} keeps its original`]
  }
  return null
}
