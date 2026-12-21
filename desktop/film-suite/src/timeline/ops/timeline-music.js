// Timeline edit verbs, part 3: markers, music lane, fit to beats, slots and timelines.
// Twin of backend/film-suite/dashboard/timeline/ops.py.
// fit_to_beats reads a resolved studio.music-map/1 and emits plain trims: each fitted
// clip's out edge lands on the nearest event frame and keeps an anchor with the event's
// sub-frame residual, so "lands 0.43 f after downbeat 9" stays measurable.

import { GAIN_MAX_DB, GAIN_MIN_DB, MAX_AUDIO_TRACKS, fail, gainTenths, gainValue, newAudioTrack, newTimeline, usedSourceFrames } from './timeline-schema.js'
import { decimal, secondsToFrame } from './timeline-time.js'
import {
  INF, allIds, audioTracks, bad, checkArgs, clipOf, has, idList, int, isObj, moving, newId, starts, storyline,
  tail, timelineOf, unlocked, pictureOf, sortOverlay, notLinked,
} from './timeline-lookup.js'

const sortMarkers = timeline => timeline.markers.sort((a, b) => a.frame - b.frame)

export function opAddMarker(state, args) {
  checkArgs(args, ['frame'], ['id', 'name', 'note', 'kind', 'color', 'shot_id', 'by', 'duration_frames', 'attach_clip'])
  const timeline = timelineOf(state, args)
  int(args.frame, 'frame', 0)
  const id = args.id || newId(state, 'm')
  if (allIds(state).has(id)) bad(`marker id ${id} is already used`)
  const pick = (k, d) => has(args, k) ? args[k] : d
  const marker = {
    id, frame: args.frame, duration_frames: pick('duration_frames', 0), name: pick('name', ''), note: pick('note', ''),
    kind: pick('kind', 'note'), color: pick('color', ''), shot_id: pick('shot_id', null), by: pick('by', 'artist'),
  }
  if (has(args, 'attach_clip') && args.attach_clip !== null) { pictureOf(timeline, args.attach_clip); marker.attach_clip = args.attach_clip }
  timeline.markers.push(marker)
  sortMarkers(timeline)
  return { op: 'add_marker', created: [id] }
}

function markerOf(timeline, id) {
  const m = timeline.markers.find(x => x.id === id)
  if (!m) fail('not_found', `marker ${id} does not exist`)
  return m
}

export function opMoveMarker(state, args) {
  checkArgs(args, ['id', 'frame'])
  const timeline = timelineOf(state, args)
  markerOf(timeline, args.id).frame = int(args.frame, 'frame', 0)
  sortMarkers(timeline)
  return { op: 'move_marker' }
}

export function opRemoveMarker(state, args) {
  checkArgs(args, ['id'])
  const timeline = timelineOf(state, args)
  const m = markerOf(timeline, args.id)
  timeline.markers = timeline.markers.filter(x => x !== m)
  return { op: 'remove_marker' }
}

function musicTrack(timeline) {
  const t = timeline.tracks.find(x => x.kind === 'music')
  if (!t) fail('no_music_lane', 'the timeline has no music lane')
  return t
}

// Lane w11-cut item 1 (M-99, owner decision): the song has ONE representation. The sound track with role music IS the
// Music lane: place_music puts the song there as a sound clip (source file:<track_sha256>, map_id pinned on the clip);
// the M1 lane of a new cut stays empty. A legacy M1 song still reads and fits. Twin of ops.py song_of / op_place_music.
const SHA_RE = /^[0-9a-f]{64}$/
const FILE_RE = /^file:[0-9a-f]{64}$/
const songItems = timeline => audioTracks(timeline).filter(t => t.role === 'music').flatMap(track => track.items
  .filter(i => i.source.kind === 'media' && FILE_RE.test(i.source.ref)).map(item => [track, item]))

export function songOf(timeline, map = null) {
  const lane = timeline.tracks.find(t => t.kind === 'music')
  if (lane && lane.music !== null && lane.music !== undefined) return lane.music
  const songs = songItems(timeline)
  if (!songs.length) return null
  const want = isObj(map) ? map : {}
  const hit = songs.find(([, i]) => i.map_id !== undefined && i.map_id !== null && i.map_id === want.map_id)
    || songs.find(([, i]) => (i.map_id === undefined || i.map_id === null) && i.source.ref.slice(5) === want.track_sha256)
    || songs.find(([, i]) => i.source.ref.slice(5) === want.track_sha256)
    || songs[0]
  const pick = hit[1]
  return { track_sha256: pick.source.ref.slice(5), map_id: has(pick, 'map_id') ? pick.map_id : null, record_start_frame: pick.record_start_frame,
    source_in_frame: pick.source_in_frame, duration_frames: pick.duration_frames }
}

export function opPlaceMusic(state, args) {
  checkArgs(args, ['track_sha256', 'map_id', 'duration_frames'], ['record_start_frame', 'source_in_frame', 'gain_db'])
  const timeline = timelineOf(state, args)
  for (const key of ['track_sha256', 'map_id']) if (typeof args[key] !== 'string' || !SHA_RE.test(args[key])) bad(`${key} must be a sha256 (64 hex)`)
  const pick = (k, d) => has(args, k) ? args[k] : d
  const start = int(pick('record_start_frame', 0), 'record_start_frame', 0)
  const sourceIn = int(pick('source_in_frame', 0), 'source_in_frame', 0)
  const duration = int(args.duration_frames, 'duration_frames', 1)
  const lane = timeline.tracks.find(t => t.kind === 'music')
  const legacy = Boolean(lane && lane.music != null)
  const same = 'file:' + args.track_sha256
  let matches = songItems(timeline).filter(([, i]) => i.source.ref === same)
  if (matches.length + Number(legacy) > 1) fail('song_ambiguous', 'Song used more than once in Cut')
  if (!matches.length && !legacy) {
    // Another song in the way is replaced while it is the only song there; songs elsewhere and several songs stay.
    const laneTrack = audioTracks(timeline).find(t => t.role === 'music')
    const inWay = songItems(timeline).filter(([t, i]) => t === laneTrack && has(i, 'map_id') && i.record_start_frame < start + duration && start < i.record_start_frame + i.duration_frames)
    if (inWay.length === 1) matches = inWay
  }
  if (legacy) unlocked(lane).music = null
  let track = matches.length ? matches[0][0] : audioTracks(timeline).find(t => t.role === 'music')
  track = unlocked(track || addMusicTrack(timeline))
  const old = new Set(matches.map(([, i]) => i.id))
  track.items = track.items.filter(i => !old.has(i.id))
  const end = start + duration
  for (const item of track.items) if (item.record_start_frame < end && start < item.record_start_frame + item.duration_frames) fail('overlap', `the song would overlap ${item.id} on ${track.id}`)
  const id = newId(state, 'a')
  track.items.push({
    id, type: 'clip', duration_frames: duration, source: { kind: 'media', ref: 'file:' + args.track_sha256 },
    source_in_frame: sourceIn, source_rate: { ...timeline.rate },
    media_info: { frames: sourceIn + duration, sample_rate: null, channels: null },
    record_start_frame: start, gain_db: gainValue(gainCheck(pick('gain_db', 0))), fade_in_frames: 0, fade_out_frames: 0,
    enabled: true, label: 'Song', note: '', map_id: args.map_id,
  })
  sortOverlay(track)
  return { op: 'place_music', track: track.id, created: [id], removed: [...old].sort() }
}

function gainCheck(value) {
  const t = gainTenths(value)
  if (t === null || t < GAIN_MIN_DB * 10 || t > GAIN_MAX_DB * 10) bad(`gain_db must be a number in 0.1 dB steps in ${GAIN_MIN_DB}..${GAIN_MAX_DB}`)
  return t
}

function addMusicTrack(timeline) {
  if (audioTracks(timeline).length >= MAX_AUDIO_TRACKS) fail('track_full', `a cut holds at most ${MAX_AUDIO_TRACKS} sound tracks (A1-A3)`)
  const used = new Set(timeline.tracks.map(t => t.id))
  let n = 1
  while (used.has('A' + n)) n += 1
  const track = newAudioTrack('A' + n, 'music')
  timeline.tracks.push(track)
  return track
}

export function opSwapMusicSource(state, args) {
  checkArgs(args, ['clip', 'ref', 'media_info'])
  const timeline = timelineOf(state, args)
  const [track, , item] = clipOf(timeline, args.clip)
  if (track.kind !== 'audio' || track.role !== 'music') fail('invalid_op', 'Not a music clip')
  unlocked(track)
  notLinked(item)
  const { ref, media_info: info } = args
  if (typeof ref !== 'string' || FILE_RE.exec(ref)?.[0] !== ref) fail('no_sound', 'Not a sound file')
  if (!isObj(info)) bad('media_info must be an object')
  const frames = int(info.frames, 'media_info.frames', 0)
  const needed = Math.max(1, item.source_in_frame + usedSourceFrames(item.duration_frames, item.source_rate, timeline.rate))
  if (frames < needed) fail('out_of_range', `File has ${frames} frames; clip needs ${needed} frames`)
  const keys = item.volume_keys || []
  if (keys.some(key => key.source_frame > frames)) {
    fail('out_of_range', `File has ${frames} frames; last volume key is at frame ${keys[keys.length - 1].source_frame}`)
  }
  if (item.source.kind !== 'media' || item.source.ref !== ref) {
    item.source = { kind: 'media', ref }
    delete item.map_id // The old recording's analysis does not describe the replacement.
  }
  item.media_info = info
  return { op: 'swap_music_source', clip: item.id, ref }
}

export function opRemoveMusic(state, args) {
  checkArgs(args, [])
  const timeline = timelineOf(state, args)
  const lane = timeline.tracks.find(t => t.kind === 'music')
  const songs = songItems(timeline).filter(([, i]) => has(i, 'map_id'))
  if (lane && lane.music !== null && lane.music !== undefined) unlocked(lane).music = null
  for (const [track, item] of songs) unlocked(track).items = track.items.filter(i => i !== item)
  return { op: 'remove_music' }
}

const FAMILIES = { beat: ['beats', 'time_seconds'], downbeat: ['downbeats', 'time_seconds'], section: ['sections', 'start_seconds'] }

// The map's events of one kind as record frames: nearest frame + sub-frame residual (ppm).
export function musicEventFrames(timeline, map, grid) {
  let music = songOf(timeline, map)
  if (music === null) fail('no_music_lane', 'no music is placed on the timeline')
  const pinned = music.map_id !== null && music.map_id !== undefined
  // P3S-11 (CUT-072): a tempo fix makes a new map of the SAME song (same track_sha256). Fit to beats follows the
  // current map and re-pins the placed song's map_id in the same op; a map of another song is still refused.
  // Twin of ops.py music_event_frames.
  if (!isObj(map) || map.track_sha256 !== music.track_sha256) fail('music_map_mismatch', 'Song map changed')
  if (pinned && map.map_id !== music.map_id) {
    if (typeof map.map_id !== 'string' || !SHA_RE.test(map.map_id)) fail('music_map_mismatch', 'Song map changed')
    const lane = timeline.tracks.find(t => t.kind === 'music')
    if (lane && lane.music !== null && lane.music !== undefined) unlocked(lane).music.map_id = map.map_id
    else for (const [track, item] of songItems(timeline)) if (item.map_id === music.map_id && item.source.ref.slice(5) === music.track_sha256) { unlocked(track); item.map_id = map.map_id }
    music = { ...music, map_id: map.map_id }
  }
  const [family, key] = FAMILIES[grid]
  const rows = map[family]
  if (!Array.isArray(rows)) bad(`map.${family} must be a list`)
  const base = music.record_start_frame - music.source_in_frame
  const lo = music.record_start_frame, hi = music.record_start_frame + music.duration_frames
  const out = []
  rows.forEach((row, index) => {
    if (!isObj(row)) bad(`map.${family}[${index}] must be an object`)
    const exact = decimal(row[key])
    if (!exact) bad(`map.${family}[${index}].${key} must be a number`)
    const { frame, residual_ppm } = secondsToFrame(exact, timeline.rate)
    if (lo <= base + frame && base + frame <= hi) out.push({ index, frame: base + frame, residual_ppm })
  })
  return out
}

export function opFitToBeats(state, args, ctx) {
  checkArgs(args, ['clips', 'grid', 'map'], ['every'])
  const timeline = timelineOf(state, args)
  const grid = args.grid
  if (!has(FAMILIES, grid)) bad('grid must be beat, downbeat or section')
  const every = int(has(args, 'every') ? args.every : 1, 'every', 1, 1024)
  const events = musicEventFrames(timeline, args.map, grid).filter(e => e.index % every === 0)
  const track = unlocked(storyline(timeline))
  const ids = idList(args.clips, 'clips')
  for (const id of ids) if (clipOf(timeline, id)[0] !== track) bad('fit_to_beats fits storyline clips')
  // w31-fix4 item 4 (P1 HER-090): twin of ops.py: every skipped clip says why; the answer says where the song sits.
  const music = songOf(timeline, args.map)
  const first = music.record_start_frame, last = music.record_start_frame + music.duration_frames
  const [family, key] = FAMILIES[grid]
  const fitted = [], skipped = []
  for (const item of track.items.filter(i => ids.includes(i.id))) {
    const index = track.items.indexOf(item)
    const start = starts(track)[index], stop = start + item.duration_frames
    const longest = moving(item) ? item.duration_frames + tail(item, timeline.rate) : INF
    let best = null
    for (const e of events) {
      if (start + ctx.minFrames <= e.frame && e.frame <= start + longest && (best === null || Math.abs(e.frame - stop) <= Math.abs(best.frame - stop))) best = e
    }
    if (best === null) { skipped.push(fitSkip(item.id, start, longest, events, first, last, ctx.minFrames)); continue }
    item.duration_frames = best.frame - start
    ctx.pendingAnchors.push([item.id, { map_id: args.map.map_id, kind: grid, index: best.index, offset_frames: 0, residual_ppm: best.residual_ppm }])
    fitted.push({ clip: item.id, frame: best.frame, kind: grid, index: best.index, residual_ppm: best.residual_ppm, song_seconds: args.map[family][best.index][key] })
  }
  const song = { first_frame: first, last_frame: last, source_in_frame: music.source_in_frame, events: events.length }
  return { op: 'fit_to_beats', fitted, skipped, song, note: fitNote(grid, song, fitted, skipped) }
}

function fitNote(grid, song, fitted, skipped) {
  const word = { beat: 'beats', downbeat: 'bars', section: 'sections' }[grid], one = word.slice(0, -1)
  const text = `Fitted ${fitted.length} of ${fitted.length + skipped.length} clips to ${word}; the song covers frames ${song.first_frame}-${song.last_frame} of the cut (${song.events} ${word}).`
  const reasons = new Map()
  for (const row of skipped) reasons.set(row.reason, (reasons.get(row.reason) || 0) + 1)
  const words = { past_song_end: 'start after the song ends', past_last_beat: `start after its last ${one}`, before_song_start: 'end before the song starts', no_beat_in_reach: `have no ${one} within their media` }
  const parts = [...reasons].map(([r, n]) => `${n} ${words[r]}`)
  return text + (parts.length ? ` Not moved: ${parts.join(', ')}.` : '')
}

function fitSkip(clip, start, longest, events, first, last, minFrames) {
  if (start + minFrames > last) return { clip, reason: 'past_song_end', song_last_frame: last }
  if (longest !== INF && start + longest < first) return { clip, reason: 'before_song_start', song_first_frame: first }
  const later = events.find(e => e.frame >= start + minFrames)
  if (!later) return { clip, reason: 'past_last_beat', song_last_frame: last }
  return { clip, reason: 'no_beat_in_reach', reach_frame: start + longest, next_event_frame: later.frame }
}

export function opPutSlot(state, args) {
  checkArgs(args, ['slot'])
  const slot = args.slot
  if (!isObj(slot)) bad('slot must be an object')
  if (typeof slot.id === 'string' && slot.id.startsWith('place_')) fail('place_reserved', `${slot.id.slice(0, 80)} is a place; places change only through their clip's alternatives`)
  state.slots = [...state.slots.filter(s => s.id !== slot.id), slot]
  return { op: 'put_slot' }
}

export function opAddTimeline(state, args) {
  checkArgs(args, ['name'], ['id', 'rate', 'activate'])
  const id = args.id || newId(state, 'tl_')
  if (allIds(state).has(id)) bad(`timeline id ${id} is already used`)
  state.timelines.push(newTimeline(id, args.name, has(args, 'rate') ? args.rate : null))
  if (!has(args, 'activate') || args.activate === true) state.active = id
  return { op: 'add_timeline', created: [id] }
}

export function opSetActive(state, args) {
  checkArgs(args, ['id'])
  timelineOf(state, { timeline: args.id })
  state.active = args.id
  return { op: 'set_active' }
}

export function opRenameTimeline(state, args) {
  checkArgs(args, ['name'])
  timelineOf(state, args).name = args.name
  return { op: 'rename_timeline' }
}