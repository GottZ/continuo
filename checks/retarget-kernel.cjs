'use strict'
// Retarget kernel, JS twin (src/timeline/ops/timeline-retarget.js) against the shared cases
// tests/backend/fixtures/retarget/cases.json that the Python twin (backend/film-suite/dashboard/
// timeline/retarget.py, tests/backend/test_r4_retarget.py) answers too: the same answer for every
// request, the request never changed. With `--answer <requests.json> <answers.json>` it answers a
// list of requests instead, so a caller can compare both twins on more cases. Pure logic: the
// module is bundled from src with esbuild into the scratch folder and run in Node.
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert')
const NM = require('../tools/node-packages.cjs').checkModules()
const esbuild = require(path.join(NM, 'esbuild'))
const ROOT = path.resolve(__dirname, '..')

function load () {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'retarget-kernel-'))
  const out = path.join(dir, 'retarget.cjs')
  esbuild.buildSync({ entryPoints: [path.join(ROOT, 'desktop/film-suite/src/timeline/ops/timeline-retarget.js')], outfile: out,
    bundle: true, platform: 'node', format: 'cjs', logLevel: 'error' })
  try { return require(out) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

const { retarget } = load()
if (process.argv[2] === '--answer') {
  const requests = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'))
  fs.writeFileSync(process.argv[4], JSON.stringify(requests.map(r => retarget(r))))
  process.exit(0)
}
const suite = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/backend/fixtures/retarget/cases.json'), 'utf8'))
let failed = 0
for (const c of suite.cases) {
  const before = JSON.stringify(c.request)
  try {
    assert.deepStrictEqual(retarget(c.request), c.answer)
    assert.strictEqual(JSON.stringify(c.request), before, 'the request is never changed')
  } catch (error) {
    failed += 1
    console.log(`FAIL ${c.name}: ${error.message.split('\n')[0]}`)
  }
}
console.log(`retarget-kernel: ${suite.cases.length - failed}/${suite.cases.length} cases`)
process.exit(failed ? 1 : 0)
