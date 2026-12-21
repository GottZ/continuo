'use strict'
// Exercise the actual submission hook with a simulated backend validation refusal.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const source = fs.readFileSync(path.join(__dirname, '../desktop/film-suite/src/shoot/parts/use-shoot-submission.js'), 'utf8')
  .replace(/^import .*;\s*$/gm, '').replace('export function useShootSubmission', 'function useShootSubmission')
const samples = [
  ['passes[0].noise must be between 0 and 1', 'Pass 1: noise must be between 0 and 1'],
  ['passes[1].s_noise_end must be finite', 'Pass 2: end noise must be finite'],
  ['sigmas[3] must be nonnegative', 'Step 4: noise level must be nonnegative'],
  ['the first pass adds the noise: passes[0].noise must be true', 'The first pass must add noise.'],
  ['passes[0] must be {steps, sampler, noise, s_noise?, s_noise_end?}', 'The generation settings are invalid.'],
  ['sigmas must end at 0', 'The generation settings are invalid.'],
  // w47-q4 item 4 (cold review w47 L2): the pass total in the same words Hermes is answered.
  // Changed by w47-r2 item 4 (cold review M2): "steps is 6" named the parameter; now the shot's own words.
  ['the passes add up to 7 steps; steps is 6', 'The passes add up to 7 steps; the shot has 6'],
  ['A chosen path runs through a link', 'A chosen path runs through a link']
]
;(async () => {
  for (const [reason, expected] of samples) {
    let jobs = [], note = ''
    const payload = { error: `Generation request is invalid: ${reason}`, problem: 'args', reason_text: reason, reason_code: 'invalid_request' }
    const sandbox = { Date, Math, String, Number, Array, Boolean, Object, RegExp, Error, Set,
      useCallback: fn => fn, useEffect: () => {}, rest: async () => payload,
      generationSubmissionContract: () => 'studio_versioned', buildGenerationPayload: () => ({}), continuationSubmissionHash: () => null,
      receiptFields: p => ({ reasonText: p.reason_text, rawVendorDetail: p.error }), tidyError: String,
      providerLabelFromCatalog: () => 'Local', haptic: () => {}, RATE_LIMITED: /rate_limit_never/, BUSY: /busy_never/,
      generationHealthQueueDisposition: () => null }
    vm.createContext(sandbox)
    const hook = vm.runInContext(source + '\nuseShootSubmission', sandbox)
    const ctx = { heldQueue: [], setSubmitting() {}, setLastSubmitAt() {}, setJobs: fn => { jobs = fn(jobs) }, note: text => { note = text }, catalog: [], approvedRoots: [], activeProject: null }
    await hook(ctx).send({ key: 'one', args: {}, providerId: 'comfyui-local' })
    assert.equal(note, expected)
    assert.equal(jobs[0].reasonText, expected)
    assert.equal(jobs[0].rawMessage, payload.error)
    assert.equal(jobs[0].rawVendorDetail, payload.error)
  }
  console.log(`w47-l2 refusal: ${samples.length} cases passed`)
})().catch(error => { console.error(error); process.exitCode = 1 })
