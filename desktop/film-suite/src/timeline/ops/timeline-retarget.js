// Swap a clip to another source keeping the source time of the first frame it shows (the
// kernel). Twin of backend/film-suite/dashboard/timeline/retarget.py: the same request gives the
// same answer (tests/backend/fixtures/retarget/cases.json, checks/retarget-kernel.cjs).
// current.shown is that first frame as the caller reads it from source_map (a reversed clip shows
// its last read frame first); a reversed target's in point is its first frame - used + 1. Worked
// out from frame / rate seconds, never copied as a frame number, never clamped and never
// rounded: no exact frame -> entry_not_exact, no room (also a negative in point) -> needs_entry,
// nothing fits -> take_too_short. Offsets are relative to the anchor, so an edit made while another source plays
// is kept by every alternative. Exact: BigInt rationals; every integer in or out stays a safe
// integer. Pure and total: one answer object, no throw, the request untouched. Not a verb yet.

const MAX_INT = Number.MAX_SAFE_INTEGER
const MAX_RATE = 2 ** 31 - 1

class Invalid { constructor (field) { this.field = field } }

const isInt = v => typeof v === 'number' && Number.isSafeInteger(v)
const big = v => BigInt(v)
const abs = v => (v < 0n ? -v : v)
function gcd (a, b) { a = abs(a); b = abs(b); while (b) [a, b] = [b, a % b]; return a }
function make (num, den) {
  if (den < 0n) { num = -num; den = -den }
  const g = gcd(num, den) || 1n
  return { num: num / g, den: den / g }
}
const add = (a, b) => make(a.num * b.den + b.num * a.den, a.den * b.den)
const sub = (a, b) => make(a.num * b.den - b.num * a.den, a.den * b.den)
const mul = (a, b) => make(a.num * b.num, a.den * b.den)
const div = (a, b) => make(a.num * b.den, a.den * b.num)
const ZERO = { num: 0n, den: 1n }
const whole = n => ({ num: big(n), den: 1n })
function floor (r) { const q = r.num / r.den; return (r.num % r.den !== 0n && r.num < 0n) ? q - 1n : q }

function int (value, field, minimum = 0) {
  if (!isInt(value) || value < minimum || value > MAX_INT) throw new Invalid(field)
  return value
}
function exactKeys (value, field, keys, optional = []) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Invalid(field)
  const have = Object.keys(value)
  if (!keys.every(k => have.includes(k)) || !have.every(k => keys.includes(k) || optional.includes(k))) throw new Invalid(field)
  return value
}
function rational (value, field, { limit = MAX_INT, positive = false } = {}) {
  if (value === null && !positive) return null
  exactKeys(value, field, ['num', 'den'])
  const { num, den } = value
  if (!isInt(num) || !isInt(den) || den < 1 || den > limit || Math.abs(num) > limit || gcd(big(num), big(den)) !== 1n) throw new Invalid(field)
  if (positive && num < 1) throw new Invalid(field)
  return { num: big(num), den: big(den) }
}
function out (r) {
  if (r === null) return null
  if (abs(r.num) > big(MAX_INT) || r.den > big(MAX_INT)) throw new Invalid('result')
  return { num: Number(r.num), den: Number(r.den) }
}
const toNumber = n => { if (abs(n) > big(MAX_INT)) throw new Invalid('result'); return Number(n) }

function answer (request) {
  exactKeys(request, 'request', ['current', 'target'], ['confirm_in'])
  const current = exactKeys(request.current, 'current', ['shown', 'rate', 'offset', 'base'])
  const target = exactKeys(request.target, 'target', ['frames', 'rate', 'offset', 'used', 'reverse'])
  const rate = current.rate === null ? null : rational(current.rate, 'current.rate', { limit: MAX_RATE, positive: true })
  let shown = null
  if (rate === null) { if (current.shown !== null) throw new Invalid('current.shown') } else shown = int(current.shown, 'current.shown')
  const offset = rational(current.offset, 'current.offset')
  const base = rational(current.base, 'current.base')
  if (rate !== null && base !== null) throw new Invalid('current.base')
  if (typeof target.reverse !== 'boolean') throw new Invalid('target.reverse')
  const targetRate = target.rate === null ? null : rational(target.rate, 'target.rate', { limit: MAX_RATE, positive: true })
  const targetOffset = rational(target.offset, 'target.offset')
  const used = int(target.used, 'target.used', 1)
  if (targetRate === null) { if (target.frames !== null) throw new Invalid('target.frames') } else int(target.frames, 'target.frames', 1)
  const hasConfirm = Object.prototype.hasOwnProperty.call(request, 'confirm_in')
  const confirm = hasConfirm ? request.confirm_in : null
  if (hasConfirm && (targetRate === null || !isInt(confirm) || confirm < 0 || confirm > MAX_INT)) throw new Invalid('confirm_in')

  const anchor = rate === null ? (base !== null ? base : ZERO) : sub(div(whole(shown), rate), offset || ZERO)
  if (targetRate === null) return { status: 'ok', in: 0, anchor: out(anchor), offset: out(targetOffset), base: out(anchor), confirmed: false }
  const frames = target.frames
  if (frames < used) return { status: 'refused', code: 'take_too_short', frames, needs: used }
  const room = frames - used
  const back = target.reverse ? used - 1 : 0 // a reversed clip shows its last read frame first
  if (hasConfirm) {
    if (confirm > room) return { status: 'refused', code: 'needs_entry', min: 0, max: room }
    const chosen = sub(div(whole(confirm + back), targetRate), anchor)
    return { status: 'ok', in: confirm, anchor: out(anchor), offset: out(chosen), base: null, confirmed: true }
  }
  const first = mul(add(anchor, targetOffset || ZERO), targetRate)
  if (first.den !== 1n) {
    const below = toNumber(floor(first) - big(back))
    return { status: 'refused', code: 'entry_not_exact', below, above: below + 1, min: 0, max: room }
  }
  const entry = first.num - big(back)
  if (entry < 0n || entry > big(room)) return { status: 'refused', code: 'needs_entry', min: 0, max: room }
  return { status: 'ok', in: toNumber(entry), anchor: out(anchor), offset: out(targetOffset), base: null, confirmed: false }
}

// The target's in point for the current source time, or the refusal that says what to choose.
export function retarget (request) {
  try { return answer(request) } catch (error) {
    if (error instanceof Invalid) return { status: 'refused', code: 'invalid_retarget', field: error.field }
    throw error
  }
}