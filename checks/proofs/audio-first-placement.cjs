// Exercise the handoff into a new Cut and an existing one at a fractional duration.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const src = fs.readFileSync('desktop/film-suite/src/audio/audio-use-in-cut.js', 'utf8')
const start = src.indexOf('const SOURCES ='), end = src.indexOf('export {', start)
assert(start >= 0 && end > start)
const load = new Function('rest', 'requestPage', src.slice(start, end) + '\nreturn useSongFileInCut')
const wetRef = 'file:' + 'f'.repeat(64)
async function check(mode) {
  const calls = [], pages = []
  const use = load(async (url, { body }) => {
    calls.push(url.split('/').pop())
    assert.deepEqual(body.project_ref, { project_id: 'p' })
    if (url.endsWith('/read')) return { exists: false, state: null, revision: 0 }
    if (url.endsWith('/audio/add')) {
      assert.deepEqual(body.paths, ['fx.wav'])
      assert(!body.place, 'verify the registered result before writing the Cut')
      return { audio: [{ ref: mode === 'wrong' ? 'file:' + 'e'.repeat(64) : wetRef, samples: 48000, sample_rate: 48000, channels: 2 }] }
    }
    assert.equal(url, '/projects/timeline/apply')
    assert.equal(body.expected_revision, 0)
    assert.deepEqual(body.ops, [{ op: 'place_audio', at_frame: 0, role: 'music', clip: { source: { kind: 'media', ref: wetRef } } }])
    return mode === 'conflict' ? { error: { code: 'timeline_conflict' } } : { revision: 1 }
  }, page => pages.push(page))
  const out = await use({ project_id: 'p' }, { file: true, effects: true, path: 'fx.wav', range: null, seconds: 1, wetRef, dryRef: 'file:' + 'd'.repeat(64) })
  assert.deepEqual(calls, mode === 'wrong' ? ['read', 'add'] : ['read', 'add', 'apply'])
  assert.deepEqual(pages, mode === 'first' ? ['timeline'] : [])
  if (mode === 'first') assert(out.ok && out.placed.revision === 1)
  else assert.deepEqual(out, { ok: false, reason: mode === 'wrong' ? 'effects_result_not_confirmed' : 'timeline_conflict' })
  console.log(mode, 'OK')
}
async function checkDuration(range, expected) {
  // 64,000 samples at 48 kHz are exactly 32 frames at 24 fps, but the display rounds to 1.333 s.
  const pages = []
  const use = load(async (url, { body }) => {
    if (url.endsWith('/read')) return { exists: true, revision: 5, state: { active: 'cut', timelines: [{ id: 'cut', rate: { num: 24, den: 1 }, tracks: [] }] } }
    if (url.endsWith('/audio/add')) return { audio: [{ ref: wetRef, samples: 64000, sample_rate: 48000, channels: 2, name: 'fx.wav' }] }
    assert.equal(url, '/projects/timeline/apply')
    assert.equal(body.expected_revision, 5)
    assert.equal(body.ops.length, 1)
    const [{ op, clip }] = body.ops
    assert.equal(op, 'place_audio')
    assert.equal(clip.source.ref, wetRef)
    assert.equal(clip.media_info.frames, 32)
    assert.equal(clip.source_in_frame, 0)
    assert.equal(clip.duration_frames, expected)
    return { revision: 6 }
  }, page => pages.push(page))
  const out = await use({ project_id: 'p' }, { file: true, effects: true, path: 'fx.wav', range, seconds: 1.333, wetRef, dryRef: 'file:' + 'd'.repeat(64) })
  assert(out.ok && out.placed.revision === 6)
  assert.deepEqual(pages, ['timeline'])
  console.log('frames', expected, 'OK')
}
async function checkExisting(count) {
  const dryRef = 'file:' + 'd'.repeat(64), pages = [], writes = []
  const items = Array.from({ length: count }, (_, n) => ({ id: 'song' + n, source: { kind: 'media', ref: dryRef }, type: 'clip' }))
  // A locked use is still a use; it cannot silently disappear from the match count.
  const tracks = items.map((item, n) => ({ id: 'A' + (n + 1), kind: 'audio', role: 'music', locked: n > 0, items: [item] }))
  const use = load(async (url, { body }) => {
    if (url.endsWith('/read')) return { exists: true, revision: 5, state: { active: 'cut', timelines: [{ id: 'cut', rate: { num: 24, den: 1 }, tracks }] } }
    if (url.endsWith('/audio/add')) { assert(!body.place); return { audio: [{ ref: wetRef, samples: 48000, sample_rate: 48000, channels: 2, name: 'fx.wav' }] } }
    assert.equal(url, '/projects/timeline/apply')
    writes.push(body)
    return { revision: 6 }
  }, page => pages.push(page))
  const out = await use({ project_id: 'p' }, { file: true, effects: true, path: 'fx.wav', dryRef, wetRef })
  if (count === 1) {
    assert(out.ok && out.placed.revision === 6)
    assert.deepEqual(pages, ['timeline'])
    assert.equal(writes.length, 1)
    assert.equal(writes[0].expected_revision, 5)
    assert.deepEqual(writes[0].ops[0], { op: 'delete', clips: ['song0'] })
    assert.equal(writes[0].ops[1].clip.source.ref, wetRef)
    assert.equal(writes[0].ops[1].track, 'A1')
  } else {
    assert.deepEqual(out, { ok: false, reason: 'song_ambiguous' })
    assert.deepEqual(writes, [])
    assert.deepEqual(pages, [])
  }
  console.log(count, 'matching uses OK')
}
;(async () => {
  for (const mode of ['wrong', 'first', 'conflict']) await check(mode)
  for (const count of [1, 2]) await checkExisting(count)
  await checkDuration({ start: 0, end: 1 }, 24)
  await checkDuration(null, 32)
})()
