'use strict'
// Opt-in timing memory (studio.timeline/1.2), JS twin of tests/backend/test_r4_timing_memory.py: the
// shared cases tests/backend/fixtures/retarget/memory_ops.json expanded the same way and run through applyOps of
// src/timeline/ops (bundled with esbuild into the scratch folder) with the model-level capabilities option. A
// refusal has the named code and leaves the input byte for byte; spots, absent fields, byte-identical round trips
// and the written version (schemaOf) hold; every invalid memory is refused by validateState. With
// `--after <out.json>` it writes each case's resulting document (or refusal code) for a document-level comparison.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert')
const NM = require('../tools/node-packages.cjs').checkModules()
const esbuild = require(path.join(NM, 'esbuild'))
const ROOT = path.resolve(__dirname, '..')

function load () {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'timing-memory-ops-'))
  const out = path.join(dir, 'ops.cjs')
  esbuild.buildSync({ entryPoints: [path.join(ROOT, 'desktop/film-suite/src/timeline/ops/timeline-ops.js')], outfile: out,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' })
  try { return require(out) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

const T = load()
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const canonical = v => JSON.stringify(sortKeys(v))
function sortKeys (v) {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])]))
  return v
}
function expand (clips, before) {
  let state = T.defaultState()
  state.timelines[0].tracks[0].items = clips.map(spec => {
    const footage = spec.ref.startsWith('file:') || spec.ref.startsWith('imgjob_')
    const item = { id: spec.id, type: 'clip', duration_frames: spec.dur, source: { kind: spec.kind, ref: spec.ref }, source_in_frame: spec.in,
      source_rate: { num: spec.rate, den: 1 }, media_info: { frames: spec.frames, width: footage ? 1920 : 1280, height: footage ? 1080 : 704, has_audio: !footage },
      audio: 'off', enabled: true, label: spec.id, note: '', anchors: { in: null, out: null } }
    if (own(spec, 'sync')) item.sync = JSON.parse(JSON.stringify(spec.sync))
    return item
  })
  state.slots = []
  if (before && before.length) state = T.applyOps(state, before).state
  return state
}
const clip = (state, id) => state.timelines[0].tracks[0].items.find(i => i.id === id)
const dig = (value, dotted) => dotted.split('.').reduce((v, k) => v[k], value)

const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/backend/fixtures/retarget/memory_ops.json'), 'utf8'))
const outIndex = process.argv.indexOf('--after')
const afterDocs = {}
let failed = 0, total = 0
for (const c of suite.cases) {
  total += 1
  try {
    const before = expand(c.clips, c.before), frozen = canonical(before)
    T.validateState(before)
    const options = { capabilities: c.capabilities }
    if (c.expect.code) {
      let code = null
      try { T.applyOps(before, c.ops, options) } catch (error) { code = error instanceof T.TimelineError ? error.code : `throw ${error.message}` }
      afterDocs[c.name] = { code }
      assert.strictEqual(code, c.expect.code)
      assert.strictEqual(canonical(before), frozen, 'a refusal changes nothing')
      continue
    }
    const after = T.applyOps(before, c.ops, options).state
    afterDocs[c.name] = { state: after }
    assert.strictEqual(canonical(before), frozen, 'the input is never changed')
    T.validateState(after)
    if (c.expect.identical) assert.strictEqual(canonical(after), frozen, 'byte-identical round trip')
    for (const [id, dotted, value] of c.expect.spots || []) assert.deepStrictEqual(dig(clip(after, id), dotted), value, `${id}.${dotted}`)
    for (const [id, key] of c.expect.absent || []) assert.ok(!own(clip(after, id), key), `${id}.${key} absent`)
    if (c.expect.schema) assert.strictEqual(T.schemaOf(after), c.expect.schema)
  } catch (error) {
    failed += 1
    console.log(`FAIL ${c.name}: ${String(error.message).split('\n')[0]}`)
  }
}
for (const c of suite.invalid) {
  total += 1
  let code = null
  try { T.validateState(expand([c.clip])) } catch (error) { code = error instanceof T.TimelineError ? error.code : `throw ${error.message}` }
  afterDocs['invalid: ' + c.name] = { code }
  if (code !== 'invalid_timeline') { failed += 1; console.log(`FAIL invalid ${c.name}: ${code}`) }
}
const backCase = suite.cases.find(c => c.name.startsWith('10 -> 2 -> 10: back'))
const remembered = T.applyOps(expand(backCase.clips), backCase.ops, { capabilities: ['timing_memory'] }).state
const stripped = T.withoutTimingMemory(remembered)
total += 1
if (!(stripped.removed === 1 && !own(clip(stripped.state, 'c1'), 'sync') && T.schemaOf(stripped.state) === 'studio.timeline/1' && own(clip(remembered, 'c1'), 'sync'))) {
  failed += 1
  console.log('FAIL withoutTimingMemory')
}
if (outIndex > 0) fs.writeFileSync(process.argv[outIndex + 1], JSON.stringify(afterDocs))
console.log(`timing-memory-ops: ${total - failed}/${total} cases`)
process.exit(failed ? 1 : 0)
