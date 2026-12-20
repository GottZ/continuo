'use strict'
// The REAL useShootJobs ticker: a take older than the auto-poll cap that this page has not read yet (a reload, a window
// opened again) is read once, so a take the backend followed to its end shows how it ended; after that read the cap
// holds. A take inside the cap keeps its cadence, a waiting take is read past the cap, and a hidden window reads none.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const src = fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/shoot/parts/use-shoot-jobs.js'), 'utf8').replace(/^import .*;\s*$/gm, '').replace('export function useShootJobs', 'function useShootJobs')
const CAP = 45 * 60 * 1000, CADENCE = 20_000
let tick, clock = 10_000_000_000
class Clock extends Date { static now() { return clock } }
const doc = { hidden: false }
const box = { Date: Clock, Math, String, Number, Array, Boolean, Object, RegExp, Error, Set, Map,
  useCallback: f => f, useEffect: f => f(), useRef: value => ({ current: value }), usePluginEvent() {}, setInterval: f => { tick = f; return 1 }, clearInterval() {}, document: doc,
  generationIdentityState: () => 'complete', normaliseRememberedJob: j => j, receiptFields: () => ({}), outcomeFor: () => 'accepted',
  HISTORICAL_PROVIDER_ID: 'comfyui-local', HISTORICAL_TARGET_ID: 'minimax-h3-t2v', isActive: j => ['waiting', 'queued', 'running'].includes(j.status),
  pollCadence: () => CADENCE, MAX_AUTO_POLL_MS: CAP, canCancelJob: () => true, cancelRequestBody: j => ({ id: j.id }), pollRequestBody: j => ({ id: j.id }),
  rest: async () => ({}), host: { notifyError() {}, notify() {} }, haptic() {} }
vm.createContext(box)
vm.runInContext(fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/shared/jobs/job-state.js'), 'utf8').replace(/^export .*$/gm, ''), box)
const hook = vm.runInContext(src + '\nuseShootJobs', box)
const job = (id, status, ageMs) => ({ id, status, startedAt: clock - ageMs, providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', rowContract: 4 })
const ctx = { jobsRef: { current: [] }, setJobs: f => { ctx.jobsRef.current = f(ctx.jobsRef.current) }, approvedRoots: [], activeProject: null, note() {},
  inFlight: { current: new Set() }, cancellingRef: { current: new Set() }, lastPolled: { current: new Map() }, pollRef: { current: null }, setPollingIds() {}, setCancellingIds() {}, catalogRef: { current: [] } }
hook(ctx)
const polled = []
// What pollJob does before it asks: it notes the time of the read.
ctx.pollRef.current = j => { polled.push(j.id); ctx.lastPolled.current.set(j.id, clock) }
ctx.jobsRef.current = [job('studio:long', 'running', CAP + 10 * 60_000), job('studio:young', 'running', 60_000),
  job('studio:line', 'waiting', CAP + 60 * 60_000), job('studio:done', 'ready', CAP + 60_000)]
ctx.jobsRef.current[3].savedPath = 'take.mp4'

doc.hidden = true
tick()
assert.deepEqual(polled, [], 'a hidden window reads nothing')
doc.hidden = false
tick()
assert.deepEqual(polled.sort(), ['studio:line', 'studio:long', 'studio:young'], 'the first tick after a reload reads every live take once')
for (let n = 0; n < 6; n++) { clock += CADENCE; polled.length = 0; tick()
  assert.ok(!polled.includes('studio:long'), 'a take past the cap is read on a timer again')
  assert.ok(polled.includes('studio:young') && polled.includes('studio:line'), 'a take inside the cap or waiting lost its cadence') }
// A take that ended while the page was closed and is past the cap when the page opens again.
ctx.lastPolled.current.clear()
ctx.jobsRef.current = [job('studio:reopened', 'running', CAP + 2 * 3_600_000)]
polled.length = 0
tick()
assert.deepEqual(polled, ['studio:reopened'])
clock += 10 * CADENCE; polled.length = 0; tick()
assert.deepEqual(polled, [], 'read once, then the cap holds')
console.log('long take past the cap read once: passed')
