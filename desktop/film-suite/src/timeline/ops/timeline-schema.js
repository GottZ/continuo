// studio.timeline/1: exact document shape and invariants (TIMELINE-INPUT §2.3-2.4).
// Twin of backend/film-suite/dashboard/timeline/schema.py; the shared fixtures in
// tests/backend/fixtures/timeline run against both. Pure: no DOM, no I/O.

import { Q, checkKeys, keysOf, position, qOf, sourceFrames } from './timeline-speed.js'
import { checkNests } from './timeline-nest.js'
import { checkMemory, uses12 } from './timeline-memory.js'
import { checkFrameOrFail } from './timeline-frame.js'
import { placeProblem } from './timeline-place-rules.js'

export const SCHEMA = 'studio.timeline/1'
// studio.timeline/1.1 (additive): fit 'stretch', clip `retime` (constant speed / reverse / freeze),
// transitions on V1 cuts, a V1 picture clip's `frame` (lane w46-d, timeline-frame.js). A document that
// uses none of it stays studio.timeline/1 (schemaOf).
export const SCHEMA_1_1 = 'studio.timeline/1.1'
export const SCHEMA_1_2 = 'studio.timeline/1.2' // a clip keeps timing memory (timeline-memory.js)
export const FITS = ['fit', 'fill', 'stretch']
export const SAMPLINGS = ['nearest', 'blend', 'flow', 'ai'] // ai: RIFE in-betweens through the local ComfyUI at export (lane w6-tempo)
export const TRANSITION_KINDS = ['dissolve', 'dip_black', 'dip_white']
export const ALIGNMENTS = ['center', 'start', 'end']
export const MAX_SPEED = 100
const MAX_TRANSITIONS = 1000
export const MAX_FRAME = 2 ** 40
const MAX_TIMELINES = 32, MAX_TRACKS = 16, MAX_ITEMS = 1000, MAX_MARKERS = 1000, MAX_SLOTS = 1000, MAX_RATE = 1000000
// Sound tracks A1-A3 (kind 'audio'): role, gain_db (0.1 dB steps), mute, solo, locked; items are
// sound clips at their own record frames with gain and fades, `attach` or `link` to a picture clip.
export const MAX_AUDIO_TRACKS = 3
export const AUDIO_ROLES = ['dialogue', 'music', 'effects']
export const GAIN_MIN_DB = -60, GAIN_MAX_DB = 24
export const MAX_VOLUME_KEYS = 2000 // lane fs-duck: a sound clip's volume_keys (ops_volume.py / timeline-volume.js)
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
const SHA_RE = /^[0-9a-f]{64}$/
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\x00-\x1f\x7f]/

export class TimelineError extends Error {
  constructor(code, message) { super(message); this.code = code; this.name = 'TimelineError' }
}
export const fail = (code, message) => { throw new TimelineError(code, message) }
const invalid = (path, what) => fail('invalid_timeline', `${path}: ${what}`)
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
export const isInt = v => typeof v === 'number' && Number.isInteger(v)

function exact(value, path, required, optional = []) {
  if (!isObj(value)) invalid(path, 'must be an object')
  const keys = Object.keys(value)
  const missing = required.filter(k => !has(value, k)).sort()
  const extra = keys.filter(k => !required.includes(k) && !optional.includes(k)).sort()
  if (missing.length) invalid(path, 'missing ' + missing.join(', '))
  if (extra.length) invalid(path, 'unknown ' + extra.join(', '))
  return value
}
function int(value, path, minimum = 0, maximum = MAX_FRAME) {
  if (!isInt(value) || value < minimum || value > maximum) invalid(path, `must be an integer in ${minimum}..${maximum}`)
  return value
}
function bool(value, path) { if (typeof value !== 'boolean') invalid(path, 'must be true or false'); return value }
function text(value, path, maximum, minimum = 0) {
  const n = typeof value === 'string' ? [...value].length : -1
  if (typeof value !== 'string' || n < minimum || n > maximum || CONTROL_RE.test(value.replace(/\n/g, ''))) invalid(path, `must be text of ${minimum}..${maximum} characters`)
  return value
}
function ident(value, path) { if (typeof value !== 'string' || !ID_RE.test(value)) invalid(path, 'must be an id (letters, digits, _ . : -; at most 64)'); return value }
function sha(value, path) { if (typeof value !== 'string' || !SHA_RE.test(value)) invalid(path, 'must be a lowercase sha256'); return value }
function oneOf(value, path, options) { if (typeof value !== 'string' || !options.includes(value)) invalid(path, 'must be one of ' + options.join('|')); return value }
function rateOf(value, path) {
  const r = exact(value, path, ['num', 'den'])
  int(r.num, path + '.num', 1, MAX_RATE); int(r.den, path + '.den', 1, MAX_RATE)
  return r
}

// Source frames a clip of `duration` record frames consumes (rounded up). BigInt: rates
// up to 1e6 times frames up to 2^40 leave the exact double range.
export function usedSourceFrames(duration, sourceRate, rate) {
  const n = BigInt(duration) * BigInt(sourceRate.num) * BigInt(rate.den)
  const d = BigInt(sourceRate.den) * BigInt(rate.num)
  return Number((n + d - 1n) / d)
}

export const speedOf = item => (item.retime === undefined || item.retime === null ? null : item.retime.speed)
export const frozen = item => { const s = speedOf(item); return s !== null && s.num === 0 }
export const reversedClip = item => item.retime !== undefined && item.retime !== null && item.retime.reverse === true
// Source frames per second of record time: the source rate times the clip's speed.
export function effectiveRate(item) {
  const r = item.source_rate, s = speedOf(item)
  return s === null ? r : { num: r.num * s.num, den: r.den * s.den }
}
// Source frames a picture clip reads: a freeze reads one, a retimed clip duration * speed.
export const clipSourceFrames = (item, rate) => {
  if (frozen(item)) return 1
  const keys = keysOf(item) // lane w6-tempo: a speed curve reads ceil(P(duration)) source frames
  return keys ? sourceFrames(keys, qOf(item.source_rate, rate), item.duration_frames) : usedSourceFrames(item.duration_frames, effectiveRate(item), rate)
}
// True when a retimed clip's own sound plays retimed (pitch-corrected): one speed of 50 .. 200 %
// forward; a curve, a hold, a freeze or reverse keeps it off (lane w6-tempo, decision d).
export function soundFollows(item) {
  const r = item.retime
  if (r === undefined || r === null) return true
  return !keysOf(item) && !r.reverse && r.speed.den <= 2 * r.speed.num && r.speed.num <= 2 * r.speed.den
}
const recFloor = (frames, eff, rate) => Number(BigInt(frames) * BigInt(eff.den) * BigInt(rate.num) / (BigInt(eff.num) * BigInt(rate.den)))
// Record frames of media before the clip's first frame and after its last (MAX_FRAME for stills,
// gaps and freezes). A reversed clip's first frame is its last source frame.
export function handles(item, rate) {
  if (item.type !== 'clip' || item.media_info.frames === null || frozen(item)) return [MAX_FRAME, MAX_FRAME]
  const keys = keysOf(item)
  if (keys) { // a curve's handles run at its edge speeds (a hold at an edge repeats that frame)
    const q = qOf(item.source_rate, rate), used = clipSourceFrames(item, rate)
    const low = item.source_in_frame, high = item.media_info.frames - item.source_in_frame - used
    const first = keys[0].percent, last = keys[keys.length - 1].percent
    const rest = Q.of(high + used).sub(position(keys, q, item.duration_frames))
    const b = first === 0 ? MAX_FRAME : Q.of(low * 100).div(q.mul(first)).floor()
    const a = rest.mul(100).div(q.mul(last)).floor()
    return reversedClip(item) ? [a, b] : [b, a]
  }
  const eff = effectiveRate(item)
  const before = recFloor(item.source_in_frame, eff, rate)
  const after = recFloor(item.media_info.frames - item.source_in_frame, eff, rate) - item.duration_frames
  return reversedClip(item) ? [after, before] : [before, after]
}
// Frames of a transition before the cut and after it (centre: the odd frame goes after).
export function transitionSplit(t) {
  const d = t.duration_frames
  if (t.alignment === 'start') return [0, d]
  if (t.alignment === 'end') return [d, 0]
  return [Math.floor(d / 2), d - Math.floor(d / 2)]
}
export function uses11(state) {
  for (const t of state.timelines || []) {
    if ((t.transitions && t.transitions.length) || (t.format && t.format.fit === 'stretch')) return true
    for (const track of t.tracks || []) for (const item of track.items || []) if ((item.retime !== undefined && item.retime !== null) || (item.source && item.source.kind === 'cut') || (item.frame !== undefined && item.frame !== null)) return true
  }
  return false
}
export const schemaOf = state => (uses12(state) ? SCHEMA_1_2 : uses11(state) ? SCHEMA_1_1 : SCHEMA)

export function retimeOf(value, path) {
  const r = exact(value, path, ['speed', 'reverse', 'sampling'], ['curve'])
  const s = exact(r.speed, path + '.speed', ['num', 'den'])
  int(s.num, path + '.speed.num', 0, MAX_RATE); int(s.den, path + '.speed.den', 1, MAX_RATE)
  if (s.num > MAX_SPEED * s.den || (s.num && s.num * 100 < s.den)) invalid(path + '.speed', 'must be a freeze (0) or 1 % .. 10 000 %')
  if (s.num === s.den && r.reverse === false && !has(r, 'curve')) invalid(path, '100 % forward is no retime (use null)')
  if (has(r, 'curve')) {
    const why = checkKeys(r.curve, path + '.curve')
    if (why) fail('invalid_timeline', why)
    if (s.num !== 1 || s.den !== 1) invalid(path + '.speed', 'is 1/1 when a speed curve is set (the curve is the speed)')
  }
  bool(r.reverse, path + '.reverse')
  if (s.num === 0 && r.reverse) invalid(path + '.reverse', 'a freeze holds one frame; it has no direction')
  oneOf(r.sampling, path + '.sampling', SAMPLINGS)
}

function anchor(value, path) {
  if (value === null) return
  const a = exact(value, path, ['map_id', 'kind', 'index', 'offset_frames', 'residual_ppm'])
  sha(a.map_id, path + '.map_id'); oneOf(a.kind, path + '.kind', ['beat', 'downbeat', 'section'])
  int(a.index, path + '.index', 0, 1000000); int(a.offset_frames, path + '.offset_frames', -MAX_FRAME)
  int(a.residual_ppm, path + '.residual_ppm', -500000, 500000)
}

const CLIP_KEYS = ['id', 'type', 'duration_frames', 'source', 'source_in_frame', 'source_rate', 'media_info', 'audio', 'enabled', 'label', 'note', 'anchors']

function clip(item, path, storyline, rate) {
  exact(item, path, storyline ? CLIP_KEYS : [...CLIP_KEYS, 'record_start_frame'], storyline ? ['retime', 'frame', 'sync'] : ['attach', 'retime', 'sync'])
  int(item.duration_frames, path + '.duration_frames', 1)
  const source = exact(item.source, path + '.source', ['kind', 'ref'], ['slot'])
  const kind = oneOf(source.kind, path + '.source.kind', ['take', 'picture', 'media', 'cut'])
  text(source.ref, path + '.source.ref', 4096, 1)
  if (source.slot !== undefined && source.slot !== null) ident(source.slot, path + '.source.slot')
  const sourceIn = int(item.source_in_frame, path + '.source_in_frame')
  const sourceRate = rateOf(item.source_rate, path + '.source_rate')
  const info = exact(item.media_info, path + '.media_info', ['frames', 'width', 'height', 'has_audio'], ['probe_sha'])
  const frames = info.frames
  if (frames !== null) int(frames, path + '.media_info.frames', 1)
  for (const key of ['width', 'height']) if (info[key] !== null) int(info[key], `${path}.media_info.${key}`, 1, 65536)
  bool(info.has_audio, path + '.media_info.has_audio')
  if (info.probe_sha !== undefined && info.probe_sha !== null) text(info.probe_sha, path + '.media_info.probe_sha', 128, 1)
  if (kind === 'picture' && frames !== null) invalid(path + '.media_info.frames', 'a picture is a still (null)')
  if ((kind === 'take' || kind === 'cut') && frames === null) invalid(path + '.media_info.frames', `a ${kind} has a frame count`)
  if (kind === 'cut' && ((item.retime !== undefined && item.retime !== null) || item.audio !== 'off')) invalid(path, 'a nested cut keeps its own speed and sound (no retime, audio off)')
  if (has(item, 'frame')) {
    checkFrameOrFail(item.frame, path + '.frame', item.duration_frames)
    if (kind === 'cut') invalid(path + '.frame', 'a nested cut keeps the framing of its own clips')
  }
  if (item.retime !== undefined && item.retime !== null) {
    retimeOf(item.retime, path + '.retime')
    if (frames === null) invalid(path + '.retime', 'a still has no speed')
  }
  if (has(item, 'sync')) checkMemory(item, path, frames, kind)
  void sourceRate
  if (frames === null) { if (sourceIn !== 0) invalid(path + '.source_in_frame', 'a still starts at 0') }
  else if (sourceIn + clipSourceFrames(item, rate) > frames) invalid(path, 'source range runs past the end of the media')
  const curve = item.retime && item.retime.curve
  if (curve && curve[curve.length - 1].frame >= item.duration_frames) fail('speed_curve', `${path}: ${item.id}'s speed key at frame ${curve[curve.length - 1].frame} would lie past its last frame (${item.duration_frames - 1})`)
  oneOf(item.audio, path + '.audio', ['off', 'on'])
  if (item.audio === 'on' && !soundFollows(item)) invalid(path + '.audio', "a retimed clip's own sound plays only at one speed of 50 .. 200 % forward")
  bool(item.enabled, path + '.enabled')
  text(item.label, path + '.label', 200); text(item.note, path + '.note', 2000)
  const anchors = exact(item.anchors, path + '.anchors', ['in', 'out'])
  anchor(anchors.in, path + '.anchors.in'); anchor(anchors.out, path + '.anchors.out')
  if (!storyline) {
    int(item.record_start_frame, path + '.record_start_frame')
    if (item.attach !== undefined && item.attach !== null) {
      const at = exact(item.attach, path + '.attach', ['clip', 'offset_frames'])
      ident(at.clip, path + '.attach.clip'); int(at.offset_frames, path + '.attach.offset_frames', -MAX_FRAME)
    }
  }
}

// A gain in dB as whole tenths (-3.5 -> -35), or null when it is not a 0.1 dB step. Reads the
// number's shortest decimal form (String(n) = Python repr for these), never a float product.
const NUMBER_RE = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/
export function gainTenths(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (Number.isInteger(value)) return value * 10
  const m = NUMBER_RE.exec(String(value))
  if (!m) return null
  const [, sign, whole, fraction = '', exponent = '0'] = m
  const digits = BigInt(whole + fraction)
  const shift = Number(exponent) - fraction.length + 1
  let tenths
  if (shift >= 0) tenths = digits * 10n ** BigInt(shift)
  else { const d = 10n ** BigInt(-shift); if (digits % d !== 0n) return null; tenths = digits / d }
  return Number(sign ? -tenths : tenths)
}
export const gainValue = tenths => tenths / 10
function gain(value, path) {
  const t = gainTenths(value)
  if (t === null || t < GAIN_MIN_DB * 10 || t > GAIN_MAX_DB * 10) invalid(path, `must be a gain in 0.1 dB steps in ${GAIN_MIN_DB}..${GAIN_MAX_DB} (whole dB as an integer)`)
}

const SOUND_KEYS = ['id', 'type', 'duration_frames', 'source', 'source_in_frame', 'source_rate', 'media_info', 'record_start_frame', 'gain_db', 'fade_in_frames', 'fade_out_frames', 'enabled', 'label', 'note']
function follow(value, path) {
  const f = exact(value, path, ['clip', 'offset_frames'])
  ident(f.clip, path + '.clip'); int(f.offset_frames, path + '.offset_frames', -MAX_FRAME)
}
function sound(item, path, rate) {
  exact(item, path, SOUND_KEYS, ['attach', 'link', 'volume_keys', 'map_id'])
  if (has(item, 'map_id') && item.map_id !== null) sha(item.map_id, path + '.map_id') // the song's pinned analysis (place_music, w11-cut M-99)
  if (item.type !== 'clip') invalid(path + '.type', 'a sound track holds clips only (time between them is empty)')
  const duration = int(item.duration_frames, path + '.duration_frames', 1)
  const source = exact(item.source, path + '.source', ['kind', 'ref'])
  oneOf(source.kind, path + '.source.kind', ['take', 'media'])
  text(source.ref, path + '.source.ref', 4096, 1)
  const sourceIn = int(item.source_in_frame, path + '.source_in_frame')
  const sourceRate = rateOf(item.source_rate, path + '.source_rate')
  const info = exact(item.media_info, path + '.media_info', ['frames', 'sample_rate', 'channels'])
  const frames = int(info.frames, path + '.media_info.frames', 1)
  if (info.sample_rate !== null) int(info.sample_rate, path + '.media_info.sample_rate', 1000, 768000)
  if (info.channels !== null) int(info.channels, path + '.media_info.channels', 1, 64)
  if (sourceIn + usedSourceFrames(duration, sourceRate, rate) > frames) invalid(path, 'source range runs past the end of the sound')
  int(item.record_start_frame, path + '.record_start_frame')
  gain(item.gain_db, path + '.gain_db')
  const fadeIn = int(item.fade_in_frames, path + '.fade_in_frames'), fadeOut = int(item.fade_out_frames, path + '.fade_out_frames')
  if (fadeIn + fadeOut > duration) invalid(path, 'fade_in_frames + fade_out_frames is longer than the clip')
  bool(item.enabled, path + '.enabled')
  text(item.label, path + '.label', 200); text(item.note, path + '.note', 2000)
  const hasAttach = item.attach !== undefined && item.attach !== null, hasLink = item.link !== undefined && item.link !== null
  if (hasAttach && hasLink) invalid(path, 'a sound clip follows one picture clip: attach or link')
  if (hasAttach) follow(item.attach, path + '.attach')
  if (hasLink) follow(item.link, path + '.link')
  if (has(item, 'volume_keys')) volumeKeys(item.volume_keys, path + '.volume_keys', frames)
}

function volumeKeys(keys, path, frames) {
  if (!Array.isArray(keys) || keys.length < 1 || keys.length > MAX_VOLUME_KEYS) invalid(path, `must be a list of 1..${MAX_VOLUME_KEYS} keys (no keys: leave the field out)`)
  let previous = -1
  keys.forEach((key, i) => {
    const kpath = `${path}[${i}]`
    exact(key, kpath, ['source_frame', 'gain_db', 'auto'])
    const frame = int(key.source_frame, kpath + '.source_frame', 0, frames)
    if (frame <= previous) invalid(kpath + '.source_frame', 'keys must rise strictly in source frames')
    previous = frame
    gain(key.gain_db, kpath + '.gain_db'); bool(key.auto, kpath + '.auto')
  })
}

function duck(value, path) {
  // Lane p12-cutb (CUT-043): `on` (optional, absent = on) is the track's ducking switch; Off keeps the parameters.
  const d = exact(value, path, ['key_role', 'depth_db', 'attack_ms', 'release_ms', 'lookahead_ms', 'hold_ms'], ['on'])
  if (has(d, 'on')) bool(d.on, path + '.on')
  oneOf(d.key_role, path + '.key_role', AUDIO_ROLES)
  const t = gainTenths(d.depth_db)
  if (t === null || t < 1 || t > 600) invalid(path + '.depth_db', 'must be in 0.1..60 dB (0.1 dB steps)')
  for (const [key, maximum] of [['attack_ms', 5000], ['release_ms', 10000], ['lookahead_ms', 5000], ['hold_ms', 10000]]) int(d[key], `${path}.${key}`, 0, maximum)
}

function music(value, path) {
  if (value === null) return
  const m = exact(value, path, ['track_sha256', 'map_id', 'record_start_frame', 'source_in_frame', 'duration_frames', 'gain_db'])
  sha(m.track_sha256, path + '.track_sha256'); sha(m.map_id, path + '.map_id')
  int(m.record_start_frame, path + '.record_start_frame'); int(m.source_in_frame, path + '.source_in_frame')
  int(m.duration_frames, path + '.duration_frames', 1); int(m.gain_db, path + '.gain_db', -60, 24)
}

function marker(value, path) {
  const m = exact(value, path, ['id', 'frame', 'duration_frames', 'name', 'note', 'kind', 'color', 'shot_id', 'by'], ['attach_clip'])
  ident(m.id, path + '.id'); int(m.frame, path + '.frame'); int(m.duration_frames, path + '.duration_frames')
  text(m.name, path + '.name', 200); text(m.note, path + '.note', 2000)
  oneOf(m.kind, path + '.kind', ['note', 'shot', 'music']); text(m.color, path + '.color', 32)
  if (m.shot_id !== null) ident(m.shot_id, path + '.shot_id')
  oneOf(m.by, path + '.by', ['artist', 'hermes'])
  if (m.attach_clip !== undefined && m.attach_clip !== null) ident(m.attach_clip, path + '.attach_clip')
}

function timelineOf(value, path) {
  const t = exact(value, path, ['id', 'name', 'rate', 'format', 'start_tc_frame', 'tracks', 'transitions', 'markers'])
  ident(t.id, path + '.id'); text(t.name, path + '.name', 120, 1)
  const rate = rateOf(t.rate, path + '.rate')
  const fmt = exact(t.format, path + '.format', ['width', 'height', 'fit'])
  int(fmt.width, path + '.format.width', 16, 16384); int(fmt.height, path + '.format.height', 16, 16384)
  oneOf(fmt.fit, path + '.format.fit', FITS)
  int(t.start_tc_frame, path + '.start_tc_frame')
  if (!Array.isArray(t.transitions) || t.transitions.length > MAX_TRANSITIONS) invalid(path + '.transitions', `must be a list of at most ${MAX_TRANSITIONS}`)
  const tracks = t.tracks
  if (!Array.isArray(tracks) || tracks.length < 1 || tracks.length > MAX_TRACKS) invalid(path + '.tracks', `must hold 1..${MAX_TRACKS} tracks`)
  const ids = new Set()
  const claim = (id, where) => { if (ids.has(id)) invalid(where, `id ${id} is not unique`); ids.add(id) }
  let storylines = 0, musics = 0, audios = 0
  const clipIds = new Set()
  tracks.forEach((track, ti) => {
    const tpath = `${path}.tracks[${ti}]`
    if (!isObj(track)) invalid(tpath, 'must be an object')
    const kind = oneOf(track.kind, tpath + '.kind', ['video', 'music', 'audio'])
    if (kind === 'audio') {
      exact(track, tpath, ['id', 'kind', 'role', 'gain_db', 'mute', 'solo', 'locked', 'items'], ['duck'])
      audios++
      if (has(track, 'duck')) duck(track.duck, tpath + '.duck')
      oneOf(track.role, tpath + '.role', AUDIO_ROLES)
      gain(track.gain_db, tpath + '.gain_db')
      bool(track.mute, tpath + '.mute'); bool(track.solo, tpath + '.solo')
      const items = track.items
      if (!Array.isArray(items) || items.length > MAX_ITEMS) invalid(tpath + '.items', `must be a list of at most ${MAX_ITEMS}`)
      let previousEnd = 0
      items.forEach((item, ii) => {
        const ipath = `${tpath}.items[${ii}]`
        if (!isObj(item)) invalid(ipath, 'must be an object')
        ident(item.id, ipath + '.id'); claim(item.id, ipath + '.id')
        sound(item, ipath, rate)
        if (item.record_start_frame < previousEnd) fail('overlap', `${ipath}: overlaps the previous clip on ${track.id}`)
        previousEnd = item.record_start_frame + item.duration_frames
      })
      ident(track.id, tpath + '.id'); claim(track.id, tpath + '.id')
      bool(track.locked, tpath + '.locked')
      return
    }
    if (kind === 'music') { exact(track, tpath, ['id', 'kind', 'enabled', 'locked', 'music']); musics++; music(track.music, tpath + '.music') }
    else {
      exact(track, tpath, ['id', 'kind', 'role', 'enabled', 'locked', 'items'])
      const role = oneOf(track.role, tpath + '.role', ['storyline', 'overlay'])
      if (role === 'storyline') storylines++
      const items = track.items
      if (!Array.isArray(items) || items.length > MAX_ITEMS) invalid(tpath + '.items', `must be a list of at most ${MAX_ITEMS}`)
      let previousEnd = 0
      items.forEach((item, ii) => {
        const ipath = `${tpath}.items[${ii}]`
        if (!isObj(item)) invalid(ipath, 'must be an object')
        const type = oneOf(item.type, ipath + '.type', ['clip', 'gap'])
        ident(item.id, ipath + '.id'); claim(item.id, ipath + '.id')
        if (type === 'gap') {
          if (role !== 'storyline') invalid(ipath, 'gaps are explicit on the storyline only')
          exact(item, ipath, ['id', 'type', 'duration_frames']); int(item.duration_frames, ipath + '.duration_frames', 1)
          return
        }
        clipIds.add(item.id)
        clip(item, ipath, role === 'storyline', rate)
        if (role === 'overlay') {
          if (item.record_start_frame < previousEnd) fail('overlap', `${ipath}: overlaps the previous clip on ${track.id}`)
          previousEnd = item.record_start_frame + item.duration_frames
        }
      })
    }
    ident(track.id, tpath + '.id'); claim(track.id, tpath + '.id')
    bool(track.enabled, tpath + '.enabled'); bool(track.locked, tpath + '.locked')
  })
  if (storylines !== 1) invalid(path + '.tracks', 'needs exactly one storyline track')
  if (musics > 1) invalid(path + '.tracks', 'holds at most one music lane')
  if (audios > MAX_AUDIO_TRACKS) invalid(path + '.tracks', `holds at most ${MAX_AUDIO_TRACKS} sound tracks (A1-A3)`)
  const retimed = new Set()
  for (const track of tracks) if (track.kind === 'video') for (const item of track.items) if (item.type === 'clip' && item.retime !== undefined && item.retime !== null) retimed.add(item.id)
  tracks.forEach((track, ti) => (track.items || []).forEach((item, ii) => {
    for (const key of ['attach', 'link']) {
      if (item[key] !== undefined && item[key] !== null && !clipIds.has(item[key].clip)) invalid(`${path}.tracks[${ti}].items[${ii}].${key}.clip`, 'names no picture clip')
      if (key === 'link' && item[key] !== undefined && item[key] !== null && retimed.has(item[key].clip)) fail('retimed', `${path}.tracks[${ti}].items[${ii}].link: ${item[key].clip} is retimed; its sound cannot follow it yet`)
    }
  }))
  transitionsOf(t, path, rate, claim)
  if (!Array.isArray(t.markers) || t.markers.length > MAX_MARKERS) invalid(path + '.markers', `must be a list of at most ${MAX_MARKERS}`)
  t.markers.forEach((m, mi) => {
    const mpath = `${path}.markers[${mi}]`
    marker(m, mpath); claim(m.id, mpath + '.id')
    if (m.attach_clip !== undefined && m.attach_clip !== null && !clipIds.has(m.attach_clip)) invalid(mpath + '.attach_clip', 'names no clip')
  })
}

// Each transition sits on a cut between two adjacent storyline clips, one per cut, inside both clips
// (with the other transition of the clip) and on media the clips have (handles).
function transitionsOf(t, path, rate, claim) {
  const items = t.tracks.find(x => x.role === 'storyline').items
  const position = new Map(items.map((item, i) => [item.id, i]))
  const used = new Map(), cuts = new Set()
  t.transitions.forEach((tr, ti) => {
    const tpath = `${path}.transitions[${ti}]`
    exact(tr, tpath, ['id', 'kind', 'left', 'right', 'duration_frames', 'alignment'])
    ident(tr.id, tpath + '.id'); claim(tr.id, tpath + '.id')
    oneOf(tr.kind, tpath + '.kind', TRANSITION_KINDS); oneOf(tr.alignment, tpath + '.alignment', ALIGNMENTS)
    int(tr.duration_frames, tpath + '.duration_frames', 1)
    if (!position.has(tr.left) || !position.has(tr.right) || position.get(tr.right) !== position.get(tr.left) + 1) invalid(tpath, 'joins two adjacent clips on the storyline (left, then right)')
    const left = items[position.get(tr.left)], right = items[position.get(tr.right)]
    if (left.type !== 'clip' || right.type !== 'clip') invalid(tpath, 'joins two clips, not a gap')
    if (cuts.has(tr.left)) invalid(tpath, 'a cut holds one transition')
    cuts.add(tr.left)
    const [before, after] = transitionSplit(tr)
    used.set(tr.left, (used.get(tr.left) || 0) + before); used.set(tr.right, (used.get(tr.right) || 0) + after)
    for (const id of [tr.left, tr.right]) if (used.get(id) > items[position.get(id)].duration_frames) invalid(tpath, `is longer than clip ${id} can hold`)
    if (handles(left, rate)[1] < after) fail('no_handles', `${tpath}: ${tr.left} has ${handles(left, rate)[1]} frames after its out point; the transition needs ${after}`)
    if (handles(right, rate)[0] < before) fail('no_handles', `${tpath}: ${tr.right} has ${handles(right, rate)[0]} frames before its in point; the transition needs ${before}`)
  })
}

export function validateState(value) {
  const state = exact(value, 'state', ['active', 'timelines', 'slots'])
  const tls = state.timelines
  if (!Array.isArray(tls) || tls.length < 1 || tls.length > MAX_TIMELINES) invalid('state.timelines', `must hold 1..${MAX_TIMELINES} timelines`)
  const seen = new Set()
  tls.forEach((t, i) => {
    timelineOf(t, `state.timelines[${i}]`)
    if (seen.has(t.id)) invalid(`state.timelines[${i}].id`, 'is not unique')
    seen.add(t.id)
  })
  if (!seen.has(state.active)) invalid('state.active', 'names no timeline')
  checkNests(state) // lane w23-bins (CUT-180): nested cuts name a cut at the same rate, no cycles
  if (!Array.isArray(state.slots) || state.slots.length > MAX_SLOTS) invalid('state.slots', `must be a list of at most ${MAX_SLOTS}`)
  const slotIds = new Set()
  state.slots.forEach((slot, i) => {
    const spath = `state.slots[${i}]`
    exact(slot, spath, ['id', 'name', 'shot_id', 'takes', 'selected'])
    ident(slot.id, spath + '.id')
    if (slotIds.has(slot.id)) invalid(spath + '.id', 'is not unique')
    slotIds.add(slot.id)
    text(slot.name, spath + '.name', 120)
    if (slot.shot_id !== null) ident(slot.shot_id, spath + '.shot_id')
    if (!Array.isArray(slot.takes) || slot.takes.length > 200) invalid(spath + '.takes', 'must be a list of at most 200 refs')
    slot.takes.forEach((ref, ti) => text(ref, `${spath}.takes[${ti}]`, 4096, 1))
    if (slot.selected !== null && !slot.takes.includes(slot.selected)) invalid(spath + '.selected', 'must be one of its takes')
  })
  const problem = placeProblem(state) // places keep their rules in every document
  if (problem !== null) fail(problem[0], problem[1])
  return state
}

export function newTimeline(id = 'tl_1', name = 'Cut 1', rate = null) {
  return {
    id, name, rate: rate ? { ...rate } : { num: 24, den: 1 },
    format: { width: 1280, height: 704, fit: 'fit' },
    start_tc_frame: 86400,
    tracks: [
      { id: 'V1', kind: 'video', role: 'storyline', enabled: true, locked: false, items: [] },
      { id: 'V2', kind: 'video', role: 'overlay', enabled: true, locked: false, items: [] },
      { id: 'M1', kind: 'music', enabled: true, locked: false, music: null },
    ],
    transitions: [],
    markers: [],
  }
}

// An empty sound track (A1 dialogue, A2 music, A3 effects by default).
export const newAudioTrack = (id, role) => ({ id, kind: 'audio', role, gain_db: 0, mute: false, solo: false, locked: false, items: [] })

export const defaultState = () => ({ active: 'tl_1', timelines: [newTimeline()], slots: [] })