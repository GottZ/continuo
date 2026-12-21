// Timing memory of a picture clip (studio.timeline/1.2). Twin of
// backend/film-suite/dashboard/timeline/memory.py: what a swap cannot read back from the clip
// afterwards - an artist's chosen in point of an alternative (offsets, relative to the clip's
// anchor so later slips, trims and splits are kept), the time a still showed before (base) and the
// motion it had (a still has no speed). Written only by swap_take when the model's caller enables
// the timing_memory capability (applyOps(..., { capabilities })), never by an op field or a read.
// A document with memory is studio.timeline/1.2; without it nothing changes. Canonical: no empty
// memory, no zero offset or base, reduced rationals within 2**53 - 1, at most 200 offsets.

import { fail, retimeOf } from './timeline-schema.js'

export const CAPABILITY = 'timing_memory'
export const CAPABILITIES = Object.freeze([CAPABILITY])
const MAX_INT = Number.MAX_SAFE_INTEGER
const MAX_OFFSETS = 200
const KEYS = ['base', 'motion', 'offsets']

const invalid = (path, what) => fail('invalid_timeline', `${path}: ${what}`)
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isInt = v => typeof v === 'number' && Number.isInteger(v)
function gcd (a, b) { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a }

function rational (value, path) {
  if (!isObj(value) || Object.keys(value).sort().join() !== 'den,num') invalid(path, 'must be {num, den}')
  const { num, den } = value
  if (!isInt(num) || !isInt(den) || den < 1 || den > MAX_INT || Math.abs(num) > MAX_INT) invalid(path, 'must be whole numbers within 2**53 - 1 with den >= 1')
  if (num === 0) invalid(path, 'zero is no memory (leave it out)')
  if (gcd(num, den) !== 1) invalid(path, 'must be reduced')
}

// Validate item.sync (called by the schema only when the key is present).
export function checkMemory (item, path, frames, kind) {
  path += '.sync'
  const value = item.sync
  if (!isObj(value) || Object.keys(value).sort().join() !== KEYS.join()) invalid(path, 'must be {offsets, base, motion}')
  if (kind === 'cut') invalid(path, 'a nested cut keeps no timing memory')
  const offsets = value.offsets
  if (!isObj(offsets) || Object.keys(offsets).length > MAX_OFFSETS) invalid(path + '.offsets', `must be an object of at most ${MAX_OFFSETS} refs`)
  for (const [ref, offset] of Object.entries(offsets)) {
    const n = [...ref].length
    if (n < 1 || n > 4096) invalid(path + '.offsets', 'a ref is text of 1..4096 characters')
    rational(offset, `${path}.offsets[${JSON.stringify(ref.slice(0, 80))}]`)
  }
  if (value.base !== null) {
    if (frames !== null) invalid(path + '.base', 'only a still keeps a base time')
    rational(value.base, path + '.base')
  }
  if (value.motion !== null) {
    if (frames !== null) invalid(path + '.motion', 'only a still keeps the motion of its return')
    retimeOf(value.motion, path + '.motion')
  }
  if (!Object.keys(offsets).length && value.base === null && value.motion === null) invalid(path, 'empty memory is no memory (leave it out)')
}

export function uses12 (state) {
  for (const t of state.timelines || []) for (const track of t.tracks || []) for (const item of track.items || []) if (Object.prototype.hasOwnProperty.call(item, 'sync')) return true
  return false
}

// Write the clip's memory canonically: zero offsets and a zero base are left out; nothing left -> no field.
export function settle (item, offsets, base, motion) {
  const kept = Object.fromEntries(Object.entries(offsets).filter(([, off]) => off !== null && off.num !== 0))
  const keptBase = base === null || base.num === 0 ? null : base
  if (Object.keys(kept).length || keptBase !== null || motion !== null) item.sync = { offsets: kept, base: keptBase, motion: motion === null ? null : JSON.parse(JSON.stringify(motion)) }
  else delete item.sync
}

// An explicit copy of the state without any timing memory (for an older reader) and how many clips lost it.
export function withoutTimingMemory (state) {
  const out = JSON.parse(JSON.stringify(state))
  let removed = 0
  for (const t of out.timelines) for (const track of t.tracks) for (const item of track.items || []) {
    if (Object.prototype.hasOwnProperty.call(item, 'sync')) { delete item.sync; removed += 1 }
  }
  return { state: out, removed }
}
