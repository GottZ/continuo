'use strict'
// The REAL useShootJobs with controlled answers for /poll and /cancel: a jobs.changed that names a take while this page
// reads it (or cancels it) is kept, one per take, and read once when that read settles, also when the read failed. Past
// the auto-poll cap no later read comes by itself, so a dropped event left the take "running" although it was published.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const src = fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/shoot/parts/use-shoot-jobs.js'), 'utf8').replace(/^import .*;\s*$/gm, '').replace('export function useShootJobs', 'function useShootJobs')
const CAP = 45 * 60 * 1000, CADENCE = 20_000
let tick, clock = 10_000_000_000
class Clock extends Date { static now() { return clock } }
const events = {}
const sent = [] // every /poll and /cancel this page sent, answered by the test: { path, id, answer(value), fail(error) }
const rest = (where, { body }) => new Promise((resolve, reject) => sent.push({ path: where, id: body.id, answer: resolve, fail: reject }))
const box = { Date: Clock, Math, String, Number, Array, Boolean, Object, RegExp, Error, Set, Map, Promise,
  useCallback: f => f, useEffect: f => f(), useRef: value => ({ current: value }), usePluginEvent: (name, handler) => { events[name] = handler },
  setInterval: f => { tick = f; return 1 }, clearInterval() {}, document: { hidden: false },
  generationIdentityState: () => 'complete', normaliseRememberedJob: j => j, receiptFields: () => ({}), tidyError: text => String(text),
  outcomeFor: (status, savedPath) => (status === 'ready' ? (savedPath ? 'ready' : 'saved_failed') : 'accepted'), basename: p => String(p).split('/').pop(),
  HISTORICAL_PROVIDER_ID: 'comfyui-local', HISTORICAL_TARGET_ID: 'minimax-h3-t2v',
  isActive: j => (j.status === 'ready' ? !j.savedPath : ['waiting', 'queued', 'running'].includes(j.status)), // as normalize-status.js
  pollCadence: () => CADENCE, MAX_AUTO_POLL_MS: CAP, canCancelJob: () => true, cancelRequestBody: j => ({ id: j.id }), pollRequestBody: j => ({ id: j.id }),
  rest, host: { notifyError() {}, notify() {} }, haptic() {}, providerLabelFromCatalog: () => '' }
vm.createContext(box)
vm.runInContext(fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/shared/jobs/job-state.js'), 'utf8').replace(/^export .*$/gm, ''), box)
const hook = vm.runInContext(src + '\nuseShootJobs', box)
const ctx = { jobsRef: { current: [] }, setJobs: f => { ctx.jobsRef.current = f(ctx.jobsRef.current) }, approvedRoots: [], activeProject: null, note() {},
  inFlight: { current: new Set() }, cancellingRef: { current: new Set() }, lastPolled: { current: new Map() }, pollRef: { current: null },
  setPollingIds() {}, setCancellingIds() {}, catalogRef: { current: [] } }
const { cancelJob } = hook(ctx)
const settle = () => new Promise(resolve => setImmediate(resolve))
const job = id => ctx.jobsRef.current.find(item => item.id === id)
const polls = id => sent.filter(item => item.path === '/poll' && item.id === id)
const running = id => ({ details: { id, status: 'running' } })
const published = id => ({ details: { id, status: 'ready', saved_path: `/takes/${id}.mp4` } })
const changed = id => events['jobs.changed']({ job_ids: [id], reason: 'published' })
// A take older than the cap on a page opened again: not read yet by this page, so the first tick reads it once.
const reopened = id => {
  ctx.jobsRef.current = [{ id, status: 'running', startedAt: clock - CAP - 30 * 60_000, providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', rowContract: 4 }]
  ctx.lastPolled.current.clear()
  sent.length = 0
  tick()
  assert.equal(polls(id).length, 1, 'the page opened again does not read the take once')
}

async function main() {
  // The review's case: the one read after the reopen is held, the published event comes, then the older answer.
  reopened('studio:late')
  changed('studio:late')
  polls('studio:late')[0].answer(running('studio:late'))
  await settle()
  assert.equal(job('studio:late').status, 'running')
  assert.equal(polls('studio:late').length, 2, 'the event that came during the read was dropped')
  polls('studio:late')[1].answer(published('studio:late'))
  await settle()
  assert.equal(job('studio:late').savedPath, '/takes/studio:late.mp4', 'the published take is not shown')
  for (let n = 0; n < 5; n++) { clock += CADENCE; tick() }
  assert.equal(polls('studio:late').length, 2, 'a published take is read again')

  // Also when the read fails: it could not reach the backend, or the backend answered an error.
  for (const [id, end] of [['studio:lost', read => read.fail(new Error('Could not reach the generation provider.'))],
                           ['studio:error', read => read.answer({ error: 'Generation poll failed: the take could not be published' })]]) {
    reopened(id)
    changed(id)
    end(polls(id)[0])
    await settle()
    assert.equal(polls(id).length, 2, `${id}: the event that came during a failed read was dropped`)
    polls(id)[1].answer(published(id))
    await settle()
    assert.equal(job(id).status, 'ready', id)
  }

  // One read per take, however many events came during the read.
  reopened('studio:many')
  changed('studio:many'); changed('studio:many'); changed('studio:many')
  polls('studio:many')[0].answer(running('studio:many'))
  await settle()
  assert.equal(polls('studio:many').length, 2, 'the events during one read are not one read after it')
  polls('studio:many')[1].answer(running('studio:many'))
  await settle()
  assert.equal(polls('studio:many').length, 2, 'a kept event is read more than once')

  // The ticker keeps no read for later: a tick during a read of a young take adds nothing after it.
  ctx.jobsRef.current = [{ id: 'studio:young', status: 'running', startedAt: clock - 60_000, providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', rowContract: 4 }]
  ctx.lastPolled.current.clear()
  sent.length = 0
  tick()
  clock += CADENCE * 2
  tick()
  polls('studio:young')[0].answer(running('studio:young'))
  await settle()
  assert.equal(polls('studio:young').length, 1, 'a tick during a read is read again after it')

  // An event while the page cancels the take: the cancel answers an error (the take ended meanwhile), the take is read.
  ctx.jobsRef.current = [{ id: 'studio:stop', status: 'running', startedAt: clock - CAP - 60_000, providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', rowContract: 4 }]
  ctx.lastPolled.current.set('studio:stop', clock)
  sent.length = 0
  const cancelling = cancelJob(job('studio:stop'))
  changed('studio:stop')
  assert.equal(polls('studio:stop').length, 0, 'the take is read while its cancel runs')
  sent.find(item => item.path === '/cancel').answer({ error: 'Comfy cancellation failed: invalid_request' })
  await cancelling
  await settle()
  assert.equal(polls('studio:stop').length, 1, 'the event that came during the cancel was dropped')
  polls('studio:stop')[0].answer(published('studio:stop'))
  await settle()
  assert.equal(job('studio:stop').status, 'ready')

  // A take the page removed while it was read (the read then failed, so its answer did not bring the take back) is not
  // read again for the event kept meanwhile.
  reopened('studio:gone')
  changed('studio:gone')
  ctx.jobsRef.current = []
  polls('studio:gone')[0].answer({ error: 'Generation poll failed: no job with this id is in the ledger' })
  await settle()
  assert.equal(polls('studio:gone').length, 1, 'a removed take is read again')
  assert.deepEqual(ctx.jobsRef.current, [])

  // With no read running, an event reads the take at once, as before.
  ctx.jobsRef.current = [{ id: 'studio:idle', status: 'running', startedAt: clock - CAP - 60_000, providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', rowContract: 4 }]
  ctx.lastPolled.current.set('studio:idle', clock)
  sent.length = 0
  changed('studio:idle')
  assert.equal(polls('studio:idle').length, 1, 'an event with no read running is not read at once')
  console.log('an event during a read is read once after it: passed')
}

main().catch(error => { console.error(error); process.exit(1) })
