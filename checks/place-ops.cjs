'use strict'
// Public place verbs bind_place and add_alternative, JS twin of tests/backend/test_r4_place_ops.py: the shared
// cases tests/backend/fixtures/place/place_ops.json, each clip spec expanded onto V1 of a default cut the same way,
// run through applyOps of src/timeline/ops (bundled with esbuild into the scratch folder). A refusal has the named
// code and leaves the input byte for byte; results, spots, slots and no-op documents hold. With `--after <out.json>`
// it also writes each case's resulting document (or refusal code) so a caller can compare both twins.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert')
const NM = require('../tools/node-packages.cjs').checkModules()
const esbuild = require(path.join(NM, 'esbuild'))
const ROOT = path.resolve(__dirname, '..')

function load () {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'place-ops-'))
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

function raw (c) {
  const state = T.defaultState()
  state.timelines[0].tracks[0].items = c.clips.map(spec => {
    const footage = spec.ref.startsWith('file:') || spec.ref.startsWith('imgjob_')
    const source = { kind: spec.kind, ref: spec.ref }
    if (spec.slot) source.slot = spec.slot
    return { id: spec.id, type: 'clip', duration_frames: spec.dur, source, source_in_frame: spec.in, source_rate: { num: spec.rate, den: 1 },
      media_info: { frames: spec.frames, width: footage ? 1920 : 1280, height: footage ? 1080 : 704, has_audio: !footage },
      audio: 'off', enabled: true, label: spec.id, note: '', anchors: { in: null, out: null } }
  })
  state.slots = JSON.parse(JSON.stringify(c.slots || []))
  return state
}

function expand (c) {
  let state = raw(c)
  T.validateState(state)
  if (c.before && c.before.length) state = T.applyOps(state, c.before).state
  if (c.locked) state.timelines[0].tracks[0].locked = true
  T.validateState(state)
  return state
}
const clip = (state, id) => state.timelines[0].tracks[0].items.find(i => i.id === id)
const dig = (value, dotted) => dotted.split('.').reduce((v, k) => v[k], value)

const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/backend/fixtures/place/place_ops.json'), 'utf8'))
const outIndex = process.argv.indexOf('--after')
const afterDocs = {}
let failed = 0
for (const c of suite.cases) {
  try {
    const before = expand(c), frozen = canonical(before)
    if (c.expect.code) {
      let code = null
      try { T.applyOps(before, c.ops, { reservedPlaces: c.reserved || [] }) } catch (error) { code = error instanceof T.TimelineError ? error.code : `throw ${error.message}` }
      afterDocs[c.name] = { code }
      assert.strictEqual(code, c.expect.code)
      assert.strictEqual(canonical(before), frozen, 'a refusal changes nothing')
      continue
    }
    const done = T.applyOps(before, c.ops, { reservedPlaces: c.reserved || [] }), after = done.state
    afterDocs[c.name] = { state: after, results: done.results }
    assert.strictEqual(canonical(before), frozen, 'the input is never changed')
    if (c.expect.identical) assert.strictEqual(canonical(after), frozen, 'a no-op leaves the document byte for byte')
    if (c.expect.results) assert.deepStrictEqual(done.results, c.expect.results)
    for (const [id, dotted, value] of c.expect.spots || []) assert.deepStrictEqual(dig(clip(after, id), dotted), value, `${id}.${dotted}`)
    if (c.expect.slots) assert.deepStrictEqual(after.slots, c.expect.slots)
  } catch (error) {
    failed += 1
    console.log(`FAIL ${c.name}: ${String(error.message).split('\n')[0]}`)
  }
}
// Raw documents (no op) against validateState; null = valid.
for (const d of suite.documents) {
  let code = null
  try { T.validateState(raw(d)) } catch (error) { code = error instanceof T.TimelineError ? error.code : `throw ${error.message}` }
  afterDocs[`document: ${d.name}`] = { code }
  if (code !== d.code) { failed += 1; console.log(`FAIL document ${d.name}: ${code} != ${d.code}`) }
}
// A place that stays keeps its original (placeOriginalProblem, run by applyOp after every verb).
for (const o of suite.originals) {
  let code = null
  try { T.checkOriginals({ slots: o.before }, { slots: o.after }) } catch (error) { code = error instanceof T.TimelineError ? error.code : `throw ${error.message}` }
  afterDocs[`original: ${o.name}`] = { code }
  if (code !== o.code) { failed += 1; console.log(`FAIL original ${o.name}: ${code} != ${o.code}`) }
}
if (outIndex > 0) fs.writeFileSync(process.argv[outIndex + 1], JSON.stringify(afterDocs))
const total = suite.cases.length + suite.documents.length + suite.originals.length
console.log(`place-ops: ${total - failed}/${total} cases`)
process.exit(failed ? 1 : 0)
