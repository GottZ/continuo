// Per-clip framing in Cut (lane w46-d, issue #4; move.part lane w47-p3): the pure rules. Twin of
// backend/film-suite/dashboard/timeline/ops_frame.py + frame_math.py (check_frame, value_at, split_frame); the shared
// fixture suite tests/backend/fixtures/timeline/frame.json runs against both.
// Imports only the schema (like timeline-nest.js): timeline-schema.js imports this module (checkFrame).
//
// frame {fit?, zoom (permille of the fitted size, 1000..8000), x, y (permille of the frame from its
// centre, -1000..1000), move? {zoom, x, y, ease linear|smooth}}: move is the value on the clip's last
// frame, the clip's own zoom/x/y the value on its first.

import { FITS, fail } from './timeline-schema.js'

export const ZOOM_MIN = 1000, ZOOM_MAX = 8000, SHIFT_MAX = 1000
export const FRAME_EASES = ['linear', 'smooth']
export const NEUTRAL = Object.freeze({ zoom: 1000, x: 0, y: 0 })
const PARTS = ['zoom', 'x', 'y']
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const isInt = v => typeof v === 'number' && Number.isInteger(v)
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k)

function values(part, path) {
  if (!isInt(part.zoom) || part.zoom < ZOOM_MIN || part.zoom > ZOOM_MAX) return `${path}.zoom: must be an integer in ${ZOOM_MIN}..${ZOOM_MAX}`
  for (const key of ['x', 'y']) if (!isInt(part[key]) || part[key] < -SHIFT_MAX || part[key] > SHIFT_MAX) return `${path}.${key}: must be an integer in ${-SHIFT_MAX}..${SHIFT_MAX}`
  return null
}

// Why `value` is not a valid clip frame (null when it is); `duration` (the clip's frames, when given) bounds move.part.
export function checkFrame(value, path, duration) {
  if (!isObj(value)) return `${path}: must be an object`
  const keys = Object.keys(value)
  if (has(value, 'part') && !has(value, 'move')) return `${path}.part: a part belongs to a move, and this clip has no move`
  if (!PARTS.every(k => has(value, k)) || keys.some(k => !FRAME_KEYS.includes(k))) return `${path}: holds zoom, x, y and optionally fit, move, rotate, crop, opacity, shake and keys`
  if (has(value, 'fit') && (typeof value.fit !== 'string' || !FITS.includes(value.fit))) return `${path}.fit: must be one of ${FITS.join('|')}`
  const own = values(value, path)
  if (own) return own
  if (has(value, 'move')) {
    const m = value.move
    if (!isObj(m) || Object.keys(m).filter(k => k !== 'part').sort().join() !== 'ease,x,y,zoom') return `${path}.move: holds zoom, x, y, ease and optionally part`
    if (typeof m.ease !== 'string' || !FRAME_EASES.includes(m.ease)) return `${path}.move.ease: must be one of ${FRAME_EASES.join('|')}`
    if (has(m, 'part')) { const why = checkPart(m.part, path + '.move.part', duration); if (why) return why }
    const mv = values(m, path + '.move')
    if (mv) return mv
  }
  return checkPart2(value, path)
}
function checkPart(part, path, duration) {
  if (!isObj(part) || Object.keys(part).sort().join() !== 'at,of') return `${path}: holds at and of`
  const { at, of } = part
  if (!isInt(at) || !isInt(of) || at < 0 || of < 1) return `${path}: at is a whole number from 0 and of a whole number from 1`
  if (isInt(duration) && at + duration > of) return `${path}: the clip's ${duration} frames from frame ${at} run past the move's ${of} frames`
  return null
}
export const checkFrameOrFail = (value, path, duration) => { const why = checkFrame(value, path, duration); if (why) fail('invalid_timeline', why) }

// floor(a / b) for BigInt (b > 0), like Python's //.
const floorDiv = (a, b) => { const q = a / b; return (a % b !== 0n && a < 0n) ? q - 1n : q }
const roundHalfUp = (num, den) => floorDiv(2n * num + den, 2n * den)

// The value on frame k (0-based) of a move from `start` (frame 0) to `end` (frame duration - 1), rounded
// half up to a whole permille. linear: t = k / (D - 1); smooth: 3 t^2 - 2 t^3.
export function valueAt(start, end, ease, k, duration) {
  if (duration <= 1 || k <= 0) return start
  if (k >= duration - 1) return end
  const n = BigInt(duration - 1), kk = BigInt(k), d = BigInt(end - start)
  if (ease === 'smooth') return start + Number(roundHalfUp(d * (3n * kk * kk * n - 2n * kk * kk * kk), n * n * n))
  return start + Number(roundHalfUp(d * kk, n))
}

// The exact share (0..1) of a move on record frame k of `duration` (the viewer draws it; the export's frame_math.progress).
export function progressAt(ease, k, duration) {
  if (duration <= 1 || k <= 0) return 0
  if (k >= duration - 1) return 1
  const t = k / (duration - 1)
  return ease === 'smooth' ? t * t * (3 - 2 * t) : t
}

// A split keeps the ORIGINAL move (lane w47-p3, #8): move.part {at, of} says this clip shows frames at .. of a move of
// `of` frames (zoom/x/y and move.zoom/x/y stay the original start and end). Without part a move runs over the clip.
// [frame index in the move, the move's frames] for frame `k` of a `duration`-frame clip.
export const partSpan = (move, k, duration) => (move && move.part ? [move.part.at + k, move.part.of] : [k, duration])

// The clip's frame on its record frame k (0-based): {fit, zoom, x, y} with the move applied (fit null = the cut's).
export function frameAt(frame, k, duration) {
  if (!frame) return { fit: null, ...NEUTRAL }
  const m = frame.move
  const out = { fit: frame.fit || null }
  const [i, whole] = partSpan(m, k, duration)
  for (const key of PARTS) out[key] = m ? valueAt(frame[key], m[key], m.ease, i, whole) : frame[key]
  return out
}

// The exact share of the move on the clip's record frame k (0 without a move), as the export draws it.
export function frameProgress(frame, k, duration) {
  const m = frame && frame.move
  if (!m) return 0
  const [i, whole] = partSpan(m, k, duration)
  return progressAt(m.ease, i, whole)
}

// A frame with move.part as a move of its own: start and end become the values on this clip's first and last frame
// (whole permille), part dropped. Any other frame comes back unchanged.
export function rebaseFrame(frame, duration) {
  if (!frame || !frame.move || !has(frame.move, 'part')) return frame
  const first = frameAt(frame, 0, duration), last = frameAt(frame, duration - 1, duration)
  const out = {}
  for (const key of Object.keys(frame)) if (key !== 'move') out[key] = frame[key]
  for (const key of PARTS) out[key] = first[key]
  out.move = { zoom: last.zoom, x: last.x, y: last.y, ease: frame.move.ease }
  return out
}

// Drop a move that goes nowhere; null for a frame that says nothing.
export function tidyFrame(frame) {
  if (frame.move && PARTS.every(k => frame.move[k] === frame[k])) delete frame.move
  if (frame.rotate === 0) delete frame.rotate
  if (frame.opacity === OPACITY_MAX) delete frame.opacity
  if (frame.crop && !Object.values(frame.crop).some(Boolean)) delete frame.crop
  if (has(frame, 'keys') && (!frame.keys || !Object.keys(frame.keys).length)) delete frame.keys
  if (frame.shake && !frame.shake.amp && !(frame.keys && has(frame.keys, 'shake_amp'))) delete frame.shake
  if (!['fit', 'move', 'rotate', 'opacity', 'crop', 'shake', 'keys'].some(k => has(frame, k)) && PARTS.every(k => frame[k] === NEUTRAL[k])) return null
  return frame
}

// --- Cut part 2 (lane l130-cut2): twin of frame_math.py check_part2, key_value, shake_offset, transform_at, migrate,
// shift_keys. rotate (hundredths of a degree), crop {left, top, right, bottom} (pixels), opacity (permille), shake
// {amp px, freq hundredths of a hertz, seed, at?} and keys {name: [{frame, value, ease linear|smooth|hold}]} at any
// record frame. The viewer reads transformAt (preview/timeline-frame-view.js frameLook), the export the Python twin.
export const ROTATE_MAX = 36000, OPACITY_MAX = 1000, CROP_MAX = 8192, SHAKE_AMP_MAX = 500, SHAKE_FREQ_MIN = 1, SHAKE_FREQ_MAX = 3000
export const SEED_MAX = 2147483647, KEY_FRAME_MAX = 2 ** 40, MAX_KEYS = 500
export const KEY_EASES = ['linear', 'smooth', 'hold']
export const CROP_EDGES = ['left', 'top', 'right', 'bottom']
export const KEYABLE = Object.freeze({
  zoom: [ZOOM_MIN, ZOOM_MAX, 'permille of the fitted size'], x: [-SHIFT_MAX, SHIFT_MAX, 'permille of the frame'], y: [-SHIFT_MAX, SHIFT_MAX, 'permille of the frame'],
  rotate: [-ROTATE_MAX, ROTATE_MAX, 'hundredths of a degree'], opacity: [0, OPACITY_MAX, 'permille'],
  crop_left: [0, CROP_MAX, 'pixels'], crop_top: [0, CROP_MAX, 'pixels'], crop_right: [0, CROP_MAX, 'pixels'], crop_bottom: [0, CROP_MAX, 'pixels'],
  shake_amp: [0, SHAKE_AMP_MAX, 'pixels'],
})
export const FRAME_KEYS = ['fit', 'zoom', 'x', 'y', 'move', 'rotate', 'crop', 'opacity', 'shake', 'keys']
const ranged = (v, path, low, high, unit) => (!isInt(v) || v < low || v > high ? `${path}: must be an integer in ${low}..${high} (${unit})` : null)

export function checkPart2(value, path) {
  let why
  if (has(value, 'rotate') && (why = ranged(value.rotate, path + '.rotate', -ROTATE_MAX, ROTATE_MAX, 'hundredths of a degree'))) return why
  if (has(value, 'opacity') && (why = ranged(value.opacity, path + '.opacity', 0, OPACITY_MAX, 'permille'))) return why
  if (has(value, 'crop')) {
    const c = value.crop
    if (!isObj(c) || Object.keys(c).sort().join() !== 'bottom,left,right,top') return `${path}.crop: holds left, top, right and bottom`
    for (const e of CROP_EDGES) if ((why = ranged(c[e], `${path}.crop.${e}`, 0, CROP_MAX, 'pixels'))) return why
  }
  if (has(value, 'shake')) {
    const sh = value.shake
    if (!isObj(sh) || !['amp', 'freq', 'seed'].every(k => has(sh, k)) || Object.keys(sh).some(k => !['amp', 'freq', 'seed', 'at'].includes(k))) return `${path}.shake: holds amp, freq, seed and optionally at`
    for (const [n, lo, hi, u] of [['amp', 0, SHAKE_AMP_MAX, 'pixels'], ['freq', SHAKE_FREQ_MIN, SHAKE_FREQ_MAX, 'hundredths of a hertz'], ['seed', 0, SEED_MAX, 'a whole number'], ['at', -KEY_FRAME_MAX, KEY_FRAME_MAX, 'frames']])
      if (has(sh, n) && (why = ranged(sh[n], `${path}.shake.${n}`, lo, hi, u))) return why
  }
  if (has(value, 'keys')) {
    const keys = value.keys
    if (!isObj(keys) || !Object.keys(keys).length) return `${path}.keys: holds one key list per value (${Object.keys(KEYABLE).join(', ')})`
    for (const [name, track] of Object.entries(keys)) {
      const where = `${path}.keys.${name}`
      if (!has(KEYABLE, name)) return `${where}: not a keyable value (${Object.keys(KEYABLE).join(', ')})`
      if (PARTS.includes(name) && value.move !== undefined && value.move !== null) return `${where}: a clip with a move has no keys on zoom, x or y`
      if (name === 'shake_amp' && !has(value, 'shake')) return `${where}: a shake amplitude key needs the clip's shake (freq and seed)`
      if (!Array.isArray(track) || track.length < 1 || track.length > MAX_KEYS) return `${where}: holds 1..${MAX_KEYS} keys`
      const [lo, hi, unit] = KEYABLE[name]
      let last = null
      for (let i = 0; i < track.length; i += 1) {
        const k = track[i], at = `${where}[${i}]`
        if (!isObj(k) || Object.keys(k).sort().join() !== 'ease,frame,value') return `${at}: holds frame, value and ease`
        if (!isInt(k.frame) || Math.abs(k.frame) > KEY_FRAME_MAX) return `${at}.frame must be an integer record frame number (0 is the start of the clip).`
        if (last !== null && k.frame <= last) return `${at}.frame: keys rise strictly (frame ${k.frame} after frame ${last})`
        last = k.frame
        if ((why = ranged(k.value, at + '.value', lo, hi, unit))) return why
        if (typeof k.ease !== 'string' || !KEY_EASES.includes(k.ease)) return `${at}.ease: must be one of ${KEY_EASES.join('|')}`
      }
    }
  }
  return null
}

const shapeOf = (ease, t) => (ease === 'hold' ? 0 : ease === 'smooth' ? 3 * t * t - 2 * t * t * t : t)
/** The value of a key track on record frame k (held before the first key and after the last). */
export function keyValue(track, k) {
  if (k <= track[0].frame) return track[0].value
  for (let i = 0; i + 1 < track.length; i += 1) {
    const a = track[i], b = track[i + 1]
    if (k < b.frame) return a.value + (b.value - a.value) * shapeOf(a.ease, (k - a.frame) / (b.frame - a.frame))
  }
  return track[track.length - 1].value
}
function phases(seed) {
  const out = []
  let h = BigInt(seed)
  for (let i = 0; i < 6; i += 1) { h = (h * 1103515245n + 12345n) % 2147483648n; out.push(2 * Math.PI * Number(h) / 2147483648) }
  return out
}
const SHAKE_PARTS = [[0.5, 1.0], [0.3, 2.13], [0.2, 3.71]]
/** [dx, dy] pixels of a shake `t` seconds into it (frame_math.shake_offset). */
export function shakeOffset(amp, freq, seed, t) {
  if (!amp) return [0, 0]
  const f = freq / 100, ph = phases(seed)
  let dx = 0, dy = 0
  SHAKE_PARTS.forEach(([w, m], i) => { dx += w * Math.sin(2 * Math.PI * f * m * t + ph[i]) })
  SHAKE_PARTS.forEach(([w, m], i) => { dy += w * Math.sin(2 * Math.PI * f * m * t + ph[3 + i]) })
  return [amp * dx, amp * dy]
}
/** Every value of a clip's frame on its record frame k (0 = its first): zoom, x, y, rotate, opacity, crop_*, shake_amp, shake_x, shake_y. */
export function transformAt(frame, k, duration, rate) {
  const f = frame || {}, keys = f.keys || {}, m = f.move, out = {}
  const p = m ? frameProgress(f, k, duration) : 0
  for (const key of PARTS) {
    const base = has(f, key) ? f[key] : NEUTRAL[key]
    out[key] = has(keys, key) ? keyValue(keys[key], k) : base + (m ? (m[key] - base) * p : 0)
  }
  const crop = f.crop || {}
  const statics = { rotate: has(f, 'rotate') ? f.rotate : 0, opacity: has(f, 'opacity') ? f.opacity : OPACITY_MAX,
    crop_left: crop.left || 0, crop_top: crop.top || 0, crop_right: crop.right || 0, crop_bottom: crop.bottom || 0, shake_amp: f.shake ? f.shake.amp : 0 }
  for (const [key, v] of Object.entries(statics)) out[key] = has(keys, key) ? keyValue(keys[key], k) : v
  const r = typeof rate === 'number' ? rate : rate.num / rate.den
  const [sx, sy] = f.shake && out.shake_amp ? shakeOffset(out.shake_amp, f.shake.freq, f.shake.seed, (k + (f.shake.at || 0)) / r) : [0, 0]
  out.shake_x = sx; out.shake_y = sy
  return out
}
/** A frame whose move is the same keys on zoom, x and y (exact on every frame). */
export function migrateFrame(frame, duration) {
  if (!frame || !frame.move) return frame
  const m = frame.move, [at, of] = partSpan(m, 0, duration), out = {}
  for (const key of Object.keys(frame)) if (key !== 'move') out[key] = frame[key]
  if (of <= 1) return out
  out.keys = { ...(out.keys || {}) }
  for (const key of PARTS) out.keys[key] = [{ frame: -at, value: frame[key], ease: m.ease }, { frame: of - 1 - at, value: m[key], ease: m.ease }]
  return out
}
/** The clip's first frame moved `frames` later in its own time: keys move earlier, the shake goes on. */
export function shiftKeys(frame, frames) {
  if (!frames || !frame || (!frame.keys && !frame.shake)) return frame
  const out = { ...frame }
  if (out.keys) out.keys = Object.fromEntries(Object.entries(out.keys).map(([n, t]) => [n, t.map(k => ({ ...k, frame: k.frame - frames }))]))
  if (out.shake) {
    const at = (out.shake.at || 0) + frames, sh = { amp: out.shake.amp, freq: out.shake.freq, seed: out.shake.seed }
    if (at) sh.at = at
    out.shake = sh
  }
  return out
}

function put(item, frame) { if (frame === null) delete item.frame; else item.frame = frame }

// After a split (durations already set): both parts keep the original move; part names their frames of it.
export function splitFrame(left, right, whole) {
  const frame = left.frame
  if (!frame) return
  if (frame.move) {
    const [at, of] = partSpan(frame.move, 0, whole)
    left.frame = { ...frame, move: { ...frame.move, part: { at, of } } }
    right.frame = { ...frame, move: { ...frame.move, part: { at: at + left.duration_frames, of } } }
  }
  right.frame = shiftKeys(right.frame, left.duration_frames) // lane l130-cut2: keys and shake go on
}

// The clip's in edge moved `applied` record frames later: its first frame is that much further into the move.
export function shiftPart(item, applied) {
  if (!item.frame || !applied) return
  const part = item.frame.move && item.frame.move.part
  if (part) part.at += applied
  item.frame = shiftKeys(item.frame, applied) // lane l130-cut2: keys and shake stay on their record frames
}

// After any verb: a part whose clip now reaches outside the original move is rebased onto the clip.
export function fixParts(timeline) {
  if (!timeline) return
  for (const track of timeline.tracks || []) for (const item of track.items || []) {
    const part = item.type === 'clip' && item.frame && item.frame.move && item.frame.move.part
    if (part && (part.at < 0 || part.at + item.duration_frames > part.of)) put(item, tidyFrame(rebaseFrame(item.frame, item.duration_frames)))
  }
}
