'use strict'
// Lane w47-p2 items 1+3: the REAL useShootJobs keeps a waiting receipt as a job with its place, polls it past the
// age cap while it waits, starts its age when it leaves the line, and cancels it with the Jobs /cancel body.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const src = fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/shoot/parts/use-shoot-jobs.js'), 'utf8').replace(/^import .*;\s*$/gm, '').replace('export function useShootJobs', 'function useShootJobs')
;(async () => {
  let tick, clock = 1_000_000, requests = []
  class Clock extends Date { static now() { return clock } }
  const box = { Date: Clock, Math, String, Number, Array, Boolean, Object, RegExp, Error, Set, Map,
    useCallback: f => f, useEffect: f => f(), useRef: value => ({ current: value }), usePluginEvent() {}, setInterval: f => { tick = f; return 1 }, clearInterval() {}, document: { hidden: false },
    generationIdentityState: () => 'complete', normaliseRememberedJob: j => j, receiptFields: p => ({ providerJobId: p.details.provider_job_id }), outcomeFor: () => 'accepted',
    HISTORICAL_PROVIDER_ID: 'comfyui-local', HISTORICAL_TARGET_ID: 'minimax-h3-t2v', isActive: j => j.status !== 'cancelled', pollCadence: () => 5000, MAX_AUTO_POLL_MS: 1000,
    canCancelJob: j => j.status === 'waiting' && !j.providerJobId, cancelRequestBody: j => ({ id: j.id, expected_project_id: null }), pollRequestBody: j => ({ id: j.id }),
    rest: async (url, opts) => { requests.push({ url, body: opts.body }); return { details: { id: opts.body.id, status: 'cancelled', provider_job_id: null } } }, host: { notifyError() {}, notify() {} }, haptic() {} }
  vm.createContext(box)
  // The shared job vocabulary (src/shared/jobs/job-state.js, no imports) the hook reads a poll's place and length with.
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/shared/jobs/job-state.js'), 'utf8').replace(/^export .*$/gm, ''), box)
  const hook = vm.runInContext(src + '\nuseShootJobs', box)
  const ctx = { jobsRef: { current: [] }, setJobs: f => { ctx.jobsRef.current = f(ctx.jobsRef.current) }, approvedRoots: [], activeProject: null, note() {},
    inFlight: { current: new Set() }, cancellingRef: { current: new Set() }, lastPolled: { current: new Map() }, pollRef: { current: null }, setPollingIds() {}, setCancellingIds() {}, catalogRef: { current: [] } }
  const api = hook(ctx), entry = { providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', rowContract: 4, expectedProjectId: null }
  api.applyPayload('studio:1', { details: { status: 'waiting', position: 3, provider_job_id: null } }, { entry })
  assert.equal(ctx.jobsRef.current[0].position, 3)
  clock += 10_000
  let polled = 0; ctx.pollRef.current = () => { polled++ }; tick(); assert.equal(polled, 1, 'waiting is polled beyond maximum active age')
  api.applyPayload('studio:1', { details: { status: 'running', provider_job_id: 'p' } })
  assert.equal(ctx.jobsRef.current[0].startedAt, clock, 'running age starts on leaving the line')
  api.applyPayload('studio:2', { details: { status: 'waiting', position: 1, provider_job_id: null } }, { entry })
  await api.cancelJob(ctx.jobsRef.current.find(j => j.id === 'studio:2'))
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [{ url: '/cancel', body: { id: 'studio:2', expected_project_id: null } }])
  assert.equal(ctx.jobsRef.current.find(j => j.id === 'studio:2').status, 'cancelled')
  console.log('w47-p2 receipt polling and cancel: passed')
})().catch(e => { console.error(e); process.exitCode = 1 })
