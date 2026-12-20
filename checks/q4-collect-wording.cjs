'use strict'
// Lane w47-q4 item 2: the Jobs row says which wait a stuck picture is in, from the code the backend recorded
// (routes/generation/jobs_1.py collect_code): an overdue publication is "Still saving into Media"; a fetch cut by the
// list deadline says the picture was slow to arrive and is tried again. Real normalizeListedJob + FilmSuiteJobRow.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/page/jobs/film-suite-path.js'), 'utf8')
  .replace(/^import .*;\s*$/gm, '').replace(/^export .*;\s*$/gm, '')
const element = (type, props) => ({ type, props })
const context = { Map, Number, String, Boolean, Array, Object, Date, Set, ID: 'test',
  useValue: () => ({}), $shootTakeLabels: {}, shootTakeOf: () => '',
  cn: (...xs) => xs.filter(Boolean).join(' '), jobState: () => ({ word: 'Done', glyph: 'spinner' }),
  elapsedClock: () => '0:01', relativeTime: () => '', jsx: element, jsxs: element, Spinner: () => null }
vm.createContext(context)
const { normalizeListedJob, FilmSuiteJobRow } = vm.runInContext(source + '\n({normalizeListedJob, FilmSuiteJobRow})', context)
const text = node => Array.isArray(node) ? node.map(text).join(' ') : node && typeof node === 'object' ? text(node.props && node.props.children) : String(node || '')
const render = raw => text(FilmSuiteJobRow({ job: normalizeListedJob(raw), now: 10000 }))
const base = { job_id: 'picture-1', module: 'image', state: 'done', raw_state: 'ingested', label: 'a picture', collect_error: 'TimeoutError' }
const SAVING = /Still saving into Media/, FETCH = /Image delayed · Automatic fetch on next check/

const overdue = render({ ...base, collect_code: 'publication-overdue' })
assert.match(overdue, SAVING)
assert.doesNotMatch(overdue, FETCH)
const deadline = render({ ...base, raw_state: 'ready', collect_code: 'collect-deadline' })
assert.match(deadline, FETCH)
assert.doesNotMatch(deadline, SAVING, 'a cut fetch is not saving anything')
for (const other of [{ ...base, collect_code: null }, { ...base, collect_code: 'other' }, { ...base, collect_error: 'ValueError', collect_code: 'collect-deadline' },
  { ...base, module: 'shoot', collect_code: 'publication-overdue' }, { job_id: 'p', module: 'image', state: 'done', label: 'x' }]) {
  const shown = render(other)
  assert.doesNotMatch(shown, SAVING, JSON.stringify(other))
  assert.doesNotMatch(shown, FETCH, JSON.stringify(other))
}
console.log('w47-q4 collect wording: passed')
