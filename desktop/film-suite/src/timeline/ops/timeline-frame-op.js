// set_frame (lane w46-d, issue #4): one V1 picture clip's fit, zoom, position and a move over the
// whole clip. Twin of backend/film-suite/dashboard/timeline/ops_frame.py op_set_frame.
// Lane l130-cut2 (Cut part 2): also rotate, opacity, crop, shake, whole key tracks (keys), one key (key) and
// remove_key, with the Python twin's refusals word for word.

import { FITS, fail } from './timeline-schema.js'
import { bad, checkArgs, has, int, pictureOf, timelineOf, unlocked } from './timeline-lookup.js'
import { FRAME_EASES, NEUTRAL, SHIFT_MAX, ZOOM_MAX, ZOOM_MIN, rebaseFrame, tidyFrame } from './timeline-frame.js'
import { CROP_EDGES, CROP_MAX, FRAME_KEYS, KEY_EASES, KEYABLE, OPACITY_MAX, ROTATE_MAX, SEED_MAX, SHAKE_AMP_MAX, SHAKE_FREQ_MAX, SHAKE_FREQ_MIN, checkFrame, migrateFrame } from './timeline-frame.js'

const shift = (value, name) => int(value, name, -SHIFT_MAX, SHIFT_MAX)

export function opSetFrame(state, args) {
  checkArgs(args, ['clip'], SETTABLE)
  if (!SETTABLE.some(k => has(args, k))) bad('set_frame takes ' + SETTABLE.slice(0, -1).join(', ') + ' and/or ' + SETTABLE[SETTABLE.length - 1])
  const timeline = timelineOf(state, args)
  const [track, , item] = pictureOf(timeline, args.clip)
  if (track.role !== 'storyline') fail('not_framable', `${item.id} is on ${track.id}; framing is for picture clips on V1`)
  if (item.source.kind === 'cut') fail('not_framable', `${item.id} is a nested cut; it keeps the framing of its own clips`)
  unlocked(track)
  let frame = { ...(item.frame || NEUTRAL) }
  // lane w47-p3: a part of a split move becomes its own move when its zoom, position or move is edited
  if (['zoom', 'x', 'y', 'move'].some(k => has(args, k))) frame = { ...rebaseFrame(frame, item.duration_frames) }
  if (has(args, 'fit')) {
    if (args.fit === null) delete frame.fit
    else if (typeof args.fit !== 'string' || !FITS.includes(args.fit)) bad('fit must be ' + FITS.join(' | ') + ' or null')
    else frame.fit = args.fit
  }
  if (has(args, 'zoom')) frame.zoom = int(args.zoom, 'zoom', ZOOM_MIN, ZOOM_MAX)
  for (const key of ['x', 'y']) if (has(args, key)) frame[key] = shift(args[key], key)
  if (has(args, 'move')) {
    const move = args.move
    if (move === null) delete frame.move
    else {
      if (move === null || typeof move !== 'object' || Array.isArray(move) || Object.keys(move).some(k => !['zoom', 'x', 'y', 'ease'].includes(k))) bad('move must be {zoom?, x?, y?, ease?} or null')
      const old = frame.move || {}
      const pick = key => has(move, key) ? move[key] : has(old, key) ? old[key] : frame[key]
      const ease = has(move, 'ease') ? move.ease : has(old, 'ease') ? old.ease : 'smooth'
      if (typeof ease !== 'string' || !FRAME_EASES.includes(ease)) bad('move.ease must be ' + FRAME_EASES.join(' | '))
      frame.move = { zoom: int(pick('zoom'), 'move.zoom', ZOOM_MIN, ZOOM_MAX), x: shift(pick('x'), 'move.x'), y: shift(pick('y'), 'move.y'), ease }
    }
  }
  frame = part2(frame, args, item)
  const ordered = {}
  for (const key of FRAME_KEYS) if (has(frame, key)) ordered[key] = frame[key]
  const tidy = tidyFrame(ordered)
  if (tidy !== null) { const why = checkFrame(tidy, `${item.id}.frame`, item.duration_frames); if (why) bad(why) }
  if (tidy === null) delete item.frame
  else item.frame = tidy
  return { op: 'set_frame', clip: item.id, frame: tidy === null ? null : { ...tidy } }
}

const SETTABLE = ['fit', 'zoom', 'x', 'y', 'move', 'rotate', 'opacity', 'crop', 'shake', 'keys', 'key', 'remove_key']
const KEY_NAMES = Object.keys(KEYABLE).join(' | ')
const unit = (value, name, low, high, u) => { if (!Number.isInteger(value) || value < low || value > high) bad(`${name} must be an integer in ${low}..${high} (${u})`); return value }
const keyName = (name, where) => { if (typeof name !== 'string' || !has(KEYABLE, name)) bad(`${where} must be one of ${KEY_NAMES}`); return name }
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v)

function part2(frame, args, item) {
  const ident = item.id, keyed = frame.keys || {}
  for (const name of ['zoom', 'x', 'y']) if (has(args, name) && has(keyed, name)) bad(`${ident} has keys on ${name}; its value on each frame comes from them`)
  if (has(args, 'move') && args.move !== null && ['zoom', 'x', 'y'].some(n => has(keyed, n))) bad(`${ident} has keys on zoom, x or y, and a move cannot join them`)
  if (has(args, 'rotate')) frame.rotate = unit(args.rotate, 'rotate', -ROTATE_MAX, ROTATE_MAX, 'hundredths of a degree')
  if (has(args, 'opacity')) frame.opacity = unit(args.opacity, 'opacity', 0, OPACITY_MAX, 'permille')
  if (has(args, 'crop')) {
    const crop = args.crop
    if (crop === null) delete frame.crop
    else {
      if (!isObj(crop) || !Object.keys(crop).length || Object.keys(crop).some(k => !CROP_EDGES.includes(k))) bad('crop holds left, top, right and/or bottom (pixels 0..8192) or null')
      const old = frame.crop || { left: 0, top: 0, right: 0, bottom: 0 }
      const next = {}
      for (const e of CROP_EDGES) next[e] = unit(has(crop, e) ? crop[e] : old[e], `crop.${e}`, 0, CROP_MAX, 'pixels')
      frame.crop = next
    }
  }
  if (has(args, 'shake')) {
    const shake = args.shake
    if (shake === null) delete frame.shake
    else {
      const old = frame.shake || {}
      const both = k => has(shake, k) || has(old, k)
      if (!isObj(shake) || Object.keys(shake).some(k => !['amp', 'freq', 'seed'].includes(k)) || !['amp', 'freq', 'seed'].every(both)) bad('shake holds amp, freq, seed (pixels 0..500, hundredths of a hertz 1..3000, 0..2147483647) or null')
      const pick = k => (has(shake, k) ? shake[k] : old[k])
      const next = { amp: unit(pick('amp'), 'shake.amp', 0, SHAKE_AMP_MAX, 'pixels'), freq: unit(pick('freq'), 'shake.freq', SHAKE_FREQ_MIN, SHAKE_FREQ_MAX, 'hundredths of a hertz'), seed: unit(pick('seed'), 'shake.seed', 0, SEED_MAX, 'a whole number') }
      if (old.at) next.at = old.at
      frame.shake = next
    }
  }
  if (!['keys', 'key', 'remove_key'].some(k => has(args, k))) return frame
  const names = new Set()
  if (has(args, 'keys')) {
    if (!isObj(args.keys) || !Object.keys(args.keys).length) bad('keys holds one key list (or null) per value: ' + KEY_NAMES)
    for (const n of Object.keys(args.keys)) names.add(keyName(n, 'keys names'))
  }
  for (const name of ['key', 'remove_key']) {
    if (!has(args, name)) continue
    const spec = args[name], want = name === 'key' ? ['name', 'frame', 'value'] : ['name', 'frame'], extra = name === 'key' ? ['ease'] : []
    if (!isObj(spec) || !want.every(k => has(spec, k)) || Object.keys(spec).some(k => !want.includes(k) && !extra.includes(k))) bad(`${name} holds ` + (name === 'key' ? 'three required fields (name, frame, value) and one optional field (ease)' : 'name and frame'))
    names.add(keyName(spec.name, `${name}.name`))
  }
  if (['zoom', 'x', 'y'].some(n => names.has(n)) && frame.move) frame = { ...migrateFrame(frame, item.duration_frames) }
  const keys = {}
  for (const [n, t] of Object.entries(frame.keys || {})) keys[n] = t.map(k => ({ ...k }))
  if (has(args, 'keys')) for (const [n, t] of Object.entries(args.keys)) { if (t === null) delete keys[n]; else keys[n] = t }
  if (has(args, 'key')) {
    const spec = args.key, [low, high, u] = KEYABLE[spec.name]
    const at = unit(spec.frame, 'key.frame', -(2 ** 40), 2 ** 40, "record frames from the clip's first frame")
    const value = unit(spec.value, `key.value of ${spec.name}`, low, high, u)
    const track = keys[spec.name] || (keys[spec.name] = [])
    const same = track.find(k => k.frame === at)
    const ease = has(spec, 'ease') ? spec.ease : same ? same.ease : 'smooth'
    if (typeof ease !== 'string' || !KEY_EASES.includes(ease)) bad('key.ease must be ' + KEY_EASES.join(' | '))
    keys[spec.name] = [...track.filter(k => k.frame !== at), { frame: at, value, ease }].sort((a, b) => a.frame - b.frame)
  }
  if (has(args, 'remove_key')) {
    const spec = args.remove_key, track = keys[spec.name] || []
    if (!track.some(k => k.frame === spec.frame)) bad(`${ident} has no ${spec.name} key on frame ${spec.frame}`)
    const left = track.filter(k => k.frame !== spec.frame)
    if (left.length) keys[spec.name] = left; else delete keys[spec.name]
  }
  const ordered = {}
  for (const n of Object.keys(KEYABLE)) if (has(keys, n)) ordered[n] = keys[n]
  frame.keys = ordered
  return frame
}

export const FRAME_OPS = { set_frame: opSetFrame }
