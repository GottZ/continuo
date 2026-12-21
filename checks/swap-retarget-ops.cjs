'use strict'
// swap_take with the retarget kernel, JS twin of tests/backend/test_r4_swap_ops.py: the shared
// cases tests/backend/fixtures/retarget/swap_ops.json, each clip spec expanded onto V1 of a default cut the
// same way, run through applyOps of src/timeline/ops (bundled with esbuild into the scratch folder). A refusal
// has the named code and leaves the input byte for byte; spots, slots and byte-identical round trips hold.
// With `--after <out.json>` it also writes each case's resulting document (or refusal code) so a caller can
// compare both twins document by document.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert')
const NM = require('../tools/node-packages.cjs').checkModules()
const esbuild = require(path.join(NM, 'esbuild'))
const ROOT = path.resolve(__dirname, '..')

function load () {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'swap-retarget-ops-'))
  const out = path.join(dir, 'ops.cjs')
  esbuild.buildSync({ entryPoints: [path.join(ROOT, 'desktop/film-suite/src/timeline/ops/timeline-ops.js')], outfile: out,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' })
  try { return require(out) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

const T = load()
const canonical = v => JSON.stringify(sortKeys(v))
function sortKeys (v) {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]))
  return v
}

function expand (c) {
  let state = T.defaultState()
  state.timelines[0].tracks[0].items = c.clips.map(spec => {
    const footage = spec.ref.startsWith('file:') || spec.ref.startsWith('imgjob_')
    const source = { kind: spec.kind, ref: spec.ref }
    if (spec.slot) source.slot = spec.slot
    return { id: spec.id, type: 'clip', duration_frames: spec.dur, source, source_in_frame: spec.in, source_rate: { num: spec.rate, den: 1 },
      media_info: { frames: spec.frames, width: footage ? 1920 : 1280, height: footage ? 1080 : 704, has_audio: !footage },
      audio: 'off', enabled: true, label: spec.id, note: '', anchors: { in: null, out: null } }
  })
  state.slots = JSON.parse(JSON.stringify(c.slots || []))
  if (c.before && c.before.length) state = T.applyOps(state, c.before).state
  if (c.locked) state.timelines[0].tracks[0].locked = true
  T.validateState(state)
  return state
}
const clip = (state, id) => state.timelines[0].tracks[0].items.find(i => i.id === id)
const dig = (value, dotted) => dotted.split('.').reduce((v, k) => v[k], value)

const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/backend/fixtures/retarget/swap_ops.json'), 'utf8'))
const outIndex = process.argv.indexOf('--after')
const afterDocs = {}
let failed = 0
for (const c of suite.cases) {
  try {
    const before = expand(c), frozen = canonical(before)
    if (c.expect.code) {
      let code = null, choice = null
      try { T.applyOps(before, c.ops) } catch (error) {
        code = error instanceof T.TimelineError ? error.code : `throw ${error.message}`
        choice = error.choice === undefined ? null : error.choice
      }
      afterDocs[c.name] = choice === null ? { code } : { code, choice }
      assert.strictEqual(code, c.expect.code)
      assert.deepStrictEqual(choice, c.expect.choice === undefined ? null : c.expect.choice, 'the kernel\'s bounds ride on the refusal')
      assert.strictEqual(canonical(before), frozen, 'a refusal changes nothing')
      continue
    }
    const after = T.applyOps(before, c.ops).state
    afterDocs[c.name] = { state: after }
    assert.strictEqual(canonical(before), frozen, 'the input is never changed')
    if (c.expect.identical) assert.strictEqual(canonical(after), frozen, 'byte-identical round trip')
    for (const [id, dotted, value] of c.expect.spots || []) assert.deepStrictEqual(dig(clip(after, id), dotted), value, `${id}.${dotted}`)
    if (c.expect.slots) assert.deepStrictEqual(after.slots, c.expect.slots)
  } catch (error) {
    failed += 1
    console.log(`FAIL ${c.name}: ${String(error.message).split('\n')[0]}`)
  }
}
if (outIndex > 0) fs.writeFileSync(process.argv[outIndex + 1], JSON.stringify(afterDocs))
console.log(`swap-retarget-ops: ${suite.cases.length - failed}/${suite.cases.length} cases`)
process.exit(failed ? 1 : 0)