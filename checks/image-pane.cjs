'use strict'

// Behaviour check: the Image module contract on the Film Suite page.
// Runs against any candidate (plugin.js or its bundle) through the
// __filmSuiteTestHooks seam and the mounted page in Chromium with a fake
// producer rest. No source text is read.
//
// The pane talks to the project-owned producer routes, so what must hold are
// ownership rules, not cosmetics: the operation id is the idempotency key, the
// owner scope comes from the opened project, the local storage path is never
// shown, and generation never starts without an explicit user action.

const assert = require('assert')
const { importCandidate, mount, catalogs, runSuite, decideNoProject } = require('./lib/mount.cjs')

const target = process.argv[2]
const { plugin, hooks } = importCandidate(target)
const fn = name => { assert.equal(typeof hooks[name], 'function', `missing exported hook: ${name}`); return hooks[name] }
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwyBNAMDAE/vB/k0W6CYAAAAAElFTkSuQmCC'
// Pin one real registry projection per run; repeated mounts receive fresh copies.
const FIXTURES = catalogs()
const SEED = { 'filmSuite.page.module': 'image' }
const PROJECT = { project_id: 'prj_' + 'c'.repeat(32), name: 'Owner Project', revision: 1, directory: 'D:\\projects\\owner' }

// Fake producer. window.__state.script controls the status sequence:
//   states: list of status payload overrides, the last one repeats
//   submitError: first submit answers with an error
//   pictureHold: the picture route never answers until released
const producer = new Function('url', 'opts', `
  const S = window.__state
  const body = (opts && opts.body) || {}
  const script = S.script || {}
  if (url === '/projects/open-recent' || url === '/projects/open') return { project: ${JSON.stringify(PROJECT)}, shoot: { revision: 1, state: {} } }
  if (url === '/projects/image-producer/submit') {
    S.submits = (S.submits || 0) + 1
    if (script.submitError && S.submits === 1) return { error: { code: 'busy', message: 'Producer busy' } }
    return { image_producer_job_id: 'imgjob_' + String(S.submits).padStart(32, '0'), state: 'queued', render_spec: body.render_spec }
  }
  if (url === '/projects/image-producer/cancel') {
    S.cancels = (S.cancels || 0) + 1
    S.cancelled = body.image_producer_job_id
    return { schema: 'studio.image-producer-operation/1', kind: 'image_producer_cancel_result', owner_scope: body.owner_scope, image_producer_job_id: body.image_producer_job_id, state: 'cancelled' }
  }
  if (url === '/jobs/list') {
    const jobs = script.attach ? [{ module: 'image', job_id: script.attach, state: 'running', raw_state: 'running', label: 'An attached pear', created_at: 1, started_at: 1, finished_at: null, error: null }] : []
    return { schema: 'studio.jobs-list/1', owner_scope: body.owner_scope, jobs, sources: { image: 'ok', shoot: 'ok' } }
  }
  if (url === '/projects/image-producer/status') {
    S.polls = (S.polls || 0) + 1
    if (S.cancelled === body.image_producer_job_id) return { image_producer_job_id: body.image_producer_job_id, state: 'cancelled' }
    if (script.statusFail && S.polls >= script.statusFail[0] && S.polls < script.statusFail[1]) { const e = new Error('503: {"error":{"code":"backend_busy","message":"Backend busy"}}'); e.statusCode = 503; throw e }
    if (script.statusUnknown) { const e = new Error('404: {"error":{"code":"job_unknown","message":"Generation job is unknown"}}'); e.statusCode = 404; throw e }
    const states = (script.perJob && script.perJob[body.image_producer_job_id]) || (script.perJob ? [{ state: 'published', picture: 'available' }] : null) || script.states || [{ state: 'running' }, { state: 'published', picture: 'available' }]
    const step = states[Math.min(S.polls - 1, states.length - 1)]
    return { image_producer_job_id: body.image_producer_job_id, render_spec: { schema: 'studio.krea2-render-spec/1', profile: 'turbo', prompt: 'A red pear', seed: 42, steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple', width: 1024, height: 1024, loras: [] }, publication_path: 'C:/secret/publication/pear.png', ...step }
  }
  if (url === '/projects/image-producer/picture') {
    S.pictureCalls = (S.pictureCalls || 0) + 1
    if (script.pictureFail && S.pictureCalls <= script.pictureFail) { const e = new Error('500: {"error":{"code":"picture_unavailable","message":"Picture unavailable"}}'); e.statusCode = 500; throw e }
    if (script.pictureHold) return new Promise(resolve => { S.releasePicture = () => resolve({ mime_type: 'image/png', width: 2, height: 2, data_base64: '${PNG}' }) })
    return { mime_type: 'image/png', width: 2, height: 2, data_base64: '${PNG}' }
  }
`)

const openImage = async (options = {}) => {
  const m = await mount(target, { seed: SEED, rest: producer, catalogs: structuredClone(FIXTURES), ...options })
  await decideNoProject(m)  // suite-level project dialog is modal on first start
  if (options.script) await m.page.evaluate(script => { window.__state.script = script }, options.script)
  await m.page.getByTestId('fim-generate').waitFor()
  return m
}
const typePrompt = (m, text) => m.page.getByTestId('fim-prompt').locator('textarea').first().fill(text)
const producerCalls = async (m, route) => (await m.sentRequests()).filter(r => r.url === `/projects/image-producer/${route}`)
const waitCalls = (m, route, n, timeout = 15000) => m.page.waitForFunction(([u, k]) => window.__requests.filter(r => r.url === u).length >= k, [`/projects/image-producer/${route}`, n], { timeout })

void runSuite('image-pane', async check => {
  // ---- registration ---------------------------------------------------------
  await check('the candidate default export registers', () => assert.equal(typeof plugin.register, 'function'))
  {
    const m = await openImage()
    try {
      await check('the page offers Image as a module and no image side pane is registered', async () => {
        const reg = await m.page.evaluate(() => window.__registered.map(c => `${c.area}:${c.id}`))
        assert.ok(reg.includes('routes:film-suite-page'), JSON.stringify(reg))
        // No Image side pane (panes / sidebar pane rows). Image's commands are rows of Hermes' palette
        // (L8-02, 'palette:image-*'), registered while Image is on screen: those are wanted.
        assert.ok(!reg.some(r => /image/i.test(r) && !r.startsWith('routes:film-suite-page') && !r.startsWith('palette:image-')), JSON.stringify(reg))
        assert.ok(reg.includes('palette:image-generate') && reg.includes('palette:image-keep'), 'Image commands are Hermes palette rows ' + JSON.stringify(reg))
        assert.ok(await m.page.locator('[data-seg="image"]').count(), 'Image module segment')
      })

      // ---- money safety: no generation without an explicit action -------------
      await check('opening the module and typing a prompt never submits', async () => {
        await typePrompt(m, 'A red pear')
        await m.page.waitForTimeout(800)
        assert.deepEqual(await producerCalls(m, 'submit'), [])
      })

      // ---- submit through the public route with owner scope + operation id ---
      await check('Generate submits through the public route with scratch owner scope and an imgop_ id', async () => {
        await m.page.getByTestId('fim-generate').click()
        await waitCalls(m, 'submit', 1)
        const body = (await producerCalls(m, 'submit'))[0].body
        assert.equal(body.schema, 'studio.image-producer-operation/1')
        assert.equal(body.kind, 'image_producer_submit')
        assert.equal(body.owner_scope, 'film_owner:scratch')
        assert.match(body.operation_id, /^imgop_[0-9a-f]{32}$/)
        assert.equal(body.prompt, 'A red pear')
      })
      await check('status is read through the public route with the same owner scope', async () => {
        await waitCalls(m, 'status', 2)
        for (const r of await producerCalls(m, 'status')) {
          assert.equal(r.body.kind, 'image_producer_status')
          assert.equal(r.body.owner_scope, 'film_owner:scratch')
          assert.equal(r.body.image_producer_job_id, 'imgjob_' + '1'.padStart(32, '0'))
        }
      })
      await check('the picture arrives as bytes through the owner-scoped picture route and is shown', async () => {
        await waitCalls(m, 'picture', 1)
        const body = (await producerCalls(m, 'picture'))[0].body
        assert.equal(body.kind, 'image_producer_picture')
        assert.equal(body.owner_scope, 'film_owner:scratch')
        await m.page.waitForFunction(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('data:image/png;base64,')))
      })
      await check('the renderer never shows the publication path or builds a file URL', async () => {
        // Rendered output only: the injected harness script (React dev build) is not product DOM.
        const rendered = await m.page.evaluate(() => {
          const root = document.getElementById('root')
          const attrs = [...root.querySelectorAll('*')].flatMap(e => [...e.attributes].map(a => a.value))
          return { text: root.innerText, attrs }
        })
        assert.ok(!rendered.text.includes('C:/secret/publication'), 'publication path shown')
        assert.ok(!rendered.attrs.some(v => v.includes('C:/secret/publication')), 'publication path in an attribute')
        assert.ok(!rendered.attrs.some(v => /^(file|asset):/i.test(v)), 'file/asset URL in the rendered DOM')
      })
      await check('prompt and settings are shown, selectable, under the picture', async () => {
        const specs = await m.page.locator('.select-text').allTextContents()
        assert.ok(specs.some(t => t.includes('A red pear')), JSON.stringify(specs))
        assert.ok(specs.some(t => /Seed\s*42/.test(t)), JSON.stringify(specs))
      })
      await check('polling stops once the run is settled', async () => {
        const n = (await producerCalls(m, 'status')).length
        await m.page.waitForTimeout(4500)
        assert.equal((await producerCalls(m, 'status')).length, n)
      })
      await check('the picture flow has no runtime errors', () => assert.deepEqual(m.errors, []))
    } finally { await m.close() }
  }

  // ---- idempotency: a retry reuses the operation id ---------------------------
  {
    const m = await openImage({ script: { submitError: true } })
    try {
      await typePrompt(m, 'A blue plum')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'submit', 1)
      await m.page.waitForFunction(() => /Producer busy/.test(document.body.innerText))
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'submit', 2)
      await check('a retry of the same intent replays the same operation id', async () => {
        const ids = (await producerCalls(m, 'submit')).map(r => r.body.operation_id)
        assert.equal(ids[1], ids[0])
      })
      await check('a fresh intent after a finished run gets a fresh operation id', async () => {
        await waitCalls(m, 'picture', 1)
        await m.page.waitForFunction(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('data:image/png')))
        await typePrompt(m, 'A yellow quince')
        await m.page.getByTestId('fim-generate').click()
        await waitCalls(m, 'submit', 3)
        const ids = (await producerCalls(m, 'submit')).map(r => r.body.operation_id)
        assert.notEqual(ids[2], ids[0])
        assert.match(ids[2], /^imgop_[0-9a-f]{32}$/)
      })
    } finally { await m.close() }
  }

  // ---- owner scope follows the opened project ---------------------------------
  {
    const m = await openImage()
    try {
      // Open the project through the shared Shoot context the whole plugin follows.
      await m.page.evaluate(p => window.__hooks.$shootContext.set({ kind: 'project', project: p, contextEpoch: 900 }), PROJECT)
      await m.page.waitForFunction(() => /Owner Project/.test(document.body.innerText), null, { timeout: 15000 })
      await typePrompt(m, 'A project pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'submit', 1)
      await check('owner scope is built from the opened project id, never undefined', async () => {
        const body = (await producerCalls(m, 'submit'))[0].body
        assert.equal(body.owner_scope, `film_owner:${PROJECT.project_id}`)
      })
    } finally { await m.close() }
  }

  // ---- terminal states, including the ones that are not success ---------------
  for (const [state, label] of [['failed', 'Failed'], ['cancelled', 'Cancelled'], ['quarantined', 'Needs your OK']]) {
    const m = await openImage({ script: { states: [{ state: 'running' }, { state }] } })
    try {
      await typePrompt(m, `A ${state} pear`)
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'status', 2)
      await check(`terminal state handled: ${state} (${label}), polling stops, no picture fetched`, async () => {
        await m.page.waitForFunction(text => document.body.innerText.includes(text), label)
        const n = (await producerCalls(m, 'status')).length
        await m.page.waitForTimeout(4500)
        assert.equal((await producerCalls(m, 'status')).length, n)
        assert.deepEqual(await producerCalls(m, 'picture'), [])
      })
    } finally { await m.close() }
  }

  // ---- "ready" is not the end until the picture is home; retries are bounded ---
  await check('imageRunSettled: ready counts only once the picture is available', () => {
    const settled = fn('imageRunSettled')
    assert.equal(settled({ state: 'ready', picture: 'unavailable' }), false)
    assert.equal(settled({ state: 'ready', picture: 'available' }), true)
    assert.equal(settled({ state: 'published' }), true)
    assert.equal(settled({ state: 'running' }), false)
    for (const state of ['failed', 'cancelled', 'quarantined']) assert.equal(settled({ state }), true, state)
  })
  {
    const m = await openImage({ script: { states: [{ state: 'ready', picture: 'unavailable' }] } })
    try {
      await typePrompt(m, 'A missing pear')
      await m.page.getByTestId('fim-generate').click()
      await check('a missing picture is retried a bounded number of times, then reported', async () => {
        await m.page.waitForFunction(() => /picture could not be fetched/.test(document.body.innerText), null, { timeout: 20000 })
        const n = (await producerCalls(m, 'status')).length
        assert.ok(n >= 2 && n <= 6, `status polls: ${n}`)
        await m.page.waitForTimeout(4500)
        assert.equal((await producerCalls(m, 'status')).length, n, 'polling stopped after the bound')
      })
    } finally { await m.close() }
  }
  {
    const m = await openImage({ clock: true, script: { states: [{ state: 'running' }] } })
    try {
      await typePrompt(m, 'An endless pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'status', 1)
      await check('status polling is bounded for a run that never terminates', async () => {
        for (let i = 0; i < 400 && !(await m.page.evaluate(() => /taking longer than expected/.test(document.body.innerText))); i++) await m.page.clock.runFor(2100)
        assert.match(await m.renderedText(), /taking longer than expected/)
        const n = (await producerCalls(m, 'status')).length
        assert.ok(n > 20 && n <= 200, `status polls: ${n}`)
        await m.page.clock.runFor(60_000)
        assert.equal((await producerCalls(m, 'status')).length, n, 'no polls after the bound')
      })
    } finally { await m.close() }
  }

  // ---- WP1 job truth: a status error never drops the run; Stop; re-attach -----
  {
    // Polls 2..4 fail with 503; the 5th answers published.
    const m = await openImage({ script: { statusFail: [2, 5], states: [{ state: 'running' }, { state: 'running' }, { state: 'running' }, { state: 'running' }, { state: 'published', picture: 'available' }] } })
    try {
      await typePrompt(m, 'A flaky pear')
      await m.page.getByTestId('fim-generate').click()
      await check('a status poll 5xx does not lose the job: it is retried with backoff and the picture arrives', async () => {
        await waitCalls(m, 'picture', 1, 40000)
        await m.page.waitForFunction(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('data:image/png')))
        const ids = new Set((await producerCalls(m, 'status')).map(r => r.body.image_producer_job_id))
        assert.equal(ids.size, 1)
        assert.ok((await producerCalls(m, 'status')).length >= 5)
      })
    } finally { await m.close() }
  }
  {
    const m = await openImage({ script: { statusUnknown: true } })
    try {
      await typePrompt(m, 'A forgotten pear')
      await m.page.getByTestId('fim-generate').click()
      await check('job_unknown / 404 is final: following stops', async () => {
        await waitCalls(m, 'status', 1)
        await m.page.waitForTimeout(5000)
        assert.equal((await producerCalls(m, 'status')).length, 1)
      })
    } finally { await m.close() }
  }
  {
    const m = await openImage({ script: { states: [{ state: 'running' }] } })
    try {
      await typePrompt(m, 'A stoppable pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'status', 1)
      await check('while a run is in flight Generate stays Generate next to its own Stop, and Stop calls the owner-scoped cancel route', async () => {
        await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="fim-stop"]')))
        assert.match(await m.page.getByTestId('fim-generate').textContent(), /^Generate/)
        assert.equal(await m.page.getByTestId('fim-generate').getAttribute('aria-disabled'), null) /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
        await m.page.getByTestId('fim-stop').click()
        await waitCalls(m, 'cancel', 1)
        const body = (await producerCalls(m, 'cancel'))[0].body
        assert.equal(body.kind, 'image_producer_cancel')
        assert.equal(body.owner_scope, 'film_owner:scratch')
        assert.equal(body.image_producer_job_id, 'imgjob_' + '1'.padStart(32, '0'))
        await m.page.waitForFunction(() => !document.querySelector('[data-testid="fim-stop"]'))
        await m.page.waitForFunction(() => /Cancelled/.test(document.body.innerText))
        assert.equal((await producerCalls(m, 'submit')).length, 1, 'Stop never submits')
      })
    } finally { await m.close() }
  }
  {
    const m = await openImage({ script: { states: [{ state: 'running' }] } })
    try {
      await typePrompt(m, 'An escaped pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'status', 1)
      await check('Esc stops the running job', async () => {
        await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="fim-stop"]')))
        await m.page.getByTestId('fim-generate').focus()
        await m.page.keyboard.press('Escape')
        await waitCalls(m, 'cancel', 1)
      })
    } finally { await m.close() }
  }
  {
    const attach = 'imgjob_' + 'a'.repeat(32)
    const m = await openImage({ script: { attach, states: [{ state: 'running' }, { state: 'running' }, { state: 'published', picture: 'available' }] } })
    try {
      await check('on mount the stage re-attaches to the latest owned unfinished job (no submit)', async () => {
        // The fake's script is set after the first mount; opening a project is the next mount of its scope.
        await m.page.evaluate(p => window.__hooks.$shootContext.set({ kind: 'project', project: p, contextEpoch: 901 }), PROJECT)
        await m.page.waitForFunction(id => window.__requests.some(r => r.url === '/projects/image-producer/status' && r.body.image_producer_job_id === id), attach, { timeout: 15000 })
        await waitCalls(m, 'picture', 1, 20000)
        assert.equal((await producerCalls(m, 'picture'))[0].body.image_producer_job_id, attach)
        assert.deepEqual(await producerCalls(m, 'submit'), [])
      })
    } finally { await m.close() }
  }

  // ---- WP2 one stage status ----------------------------------------------------
  // Image surface text without the page's jobs pill (that one is global).
  const imageText = m => m.page.evaluate(() => { const r = document.querySelector('[data-testid="fim"]'); return r ? r.innerText : '' })
  {
    const m = await openImage({ script: { states: [{ state: 'queued' }, { state: 'running' }] } })
    try {
      await check('an empty prompt is not narrated: no "Type a prompt first" why-line', async () => {
        assert.ok(!/Type a prompt first/.test(await imageText(m)))
        assert.equal(((await m.page.getByTestId('fim-generate').isDisabled()) || (await m.page.getByTestId('fim-generate').getAttribute('aria-disabled')) === 'true'), true)
      })
      await typePrompt(m, 'A counted pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'status', 2)
      await check('during a run "Running"/"Waiting" appears exactly once in the Image surface (the stage centre)', async () => {
        await m.page.waitForFunction(() => /Running/.test(document.querySelector('[data-testid="fim"]').innerText))
        const text = await imageText(m)
        assert.equal((text.match(/Running|Waiting/g) || []).length, 1, text)
        assert.ok(!/settings not recorded|matches the controls|one run at a time/.test(text), text)
        assert.equal(await m.page.locator('[data-testid="fim-stage-status"]').count(), 1)
      })
    } finally { await m.close() }
  }
  {
    const m = await openImage({ script: { pictureFail: 99 } })
    try {
      await typePrompt(m, 'A broken pear')
      await m.page.getByTestId('fim-generate').click()
      await check('a /picture 500 is retried with backoff, then the stage says so within 15 s with Retry', async () => {
        const t0 = Date.now()
        await m.page.waitForFunction(() => { const s = document.querySelector('[data-testid="fim-stage-status"][data-stage="failed"]'); return s && /Couldn.t load the picture/.test(s.textContent) }, null, { timeout: 25000 })
        assert.ok(Date.now() - t0 < 25000)
        const calls = (await producerCalls(m, 'picture')).length
        assert.equal(calls, 5, `1 read + 4 retries (1/2/4/8 s): ${calls}`)
        assert.equal(await m.page.locator('[data-testid="fim-stage-retry"]').count(), 1)
        await m.page.evaluate(() => { window.__state.script.pictureFail = 0 })
        await m.page.getByTestId('fim-stage-retry').click()
        await m.page.waitForFunction(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('data:image/png')))
        assert.equal(await m.page.locator('[data-testid="fim-stage-status"]').count(), 0, 'no stage text outlives its problem')
      })
    } finally { await m.close() }
  }
  {
    // ready + picture pending for ~60 s, then published: the picture arrives on its own.
    const pending = Array.from({ length: 30 }, () => ({ state: 'ready', picture: 'pending' }))
    const m = await openImage({ clock: true, script: { states: [{ state: 'running' }, ...pending, { state: 'published', picture: 'available' }] } })
    try {
      await typePrompt(m, 'A slow pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'status', 1)
      await check('ready + pending for 60 s then published: the picture appears with no user action', async () => {
        for (let i = 0; i < 60 && !(await m.page.evaluate(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('data:image/png')))); i++) await m.page.clock.runFor(2100)
        assert.ok(await m.page.evaluate(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('data:image/png'))))
        assert.ok((await producerCalls(m, 'status')).length >= 31)
      })
    } finally { await m.close() }
  }

  // ---- Keep waits until the picture is actually shown --------------------------
  {
    const m = await openImage({ script: { pictureHold: true } })
    try {
      await typePrompt(m, 'A held pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'picture', 1)
      // Design change w36-disabled 1 Image (not a weakened check): an off control is aria-disabled and focusable.
      const keep = () => m.page.evaluate(() => [...document.querySelectorAll('[data-testid="fim-keep"]')].map(b => (b.disabled || b.getAttribute('aria-disabled') === 'true') === true))
      await check('Keep is not offered (or disabled) while the picture is still on its way', async () => {
        const k = await keep()
        assert.ok(k.every(Boolean), JSON.stringify(k))
      })
      await check('Keep becomes available once the picture is shown', async () => {
        await m.page.evaluate(() => window.__state.releasePicture())
        await m.page.waitForFunction(() => [...document.querySelectorAll('img')].some(i => i.src.startsWith('data:image/png')))
        // Design change w36-disabled 1 Image (not a weakened check): an off control is aria-disabled and focusable.
        await m.page.waitForFunction(() => [...document.querySelectorAll('[data-testid="fim-keep"]')].some(b => !(b.disabled || b.getAttribute('aria-disabled') === 'true')))
      })
    } finally { await m.close() }
  }
  // ---- E1 queue ----------------------------------------------------------------
  {
    // Job 1 runs until released; jobs 2 and 3 publish on their first read.
    const m = await openImage({ script: { perJob: { ['imgjob_' + '1'.padStart(32, '0')]: [{ state: 'running' }] } } })
    try {
      await typePrompt(m, 'A first pear')
      await m.page.getByTestId('fim-generate').click()
      await waitCalls(m, 'status', 1)
      await check('E1: Generate during a run sends the next run at once and queues it; the stage stays on the first', async () => {
        await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="fim-stop"]')))
        await typePrompt(m, 'A second pear')
        await m.page.getByTestId('fim-generate').click()
        await waitCalls(m, 'submit', 2)
        await m.page.waitForFunction(() => /^1 /.test((document.querySelector('[data-testid="fim-queued"]') || {}).textContent || ''))
        const badge1 = await m.page.getByTestId('fim-queued').textContent()
        await typePrompt(m, 'A third pear')
        await m.page.getByTestId('fim-generate').click()
        await waitCalls(m, 'submit', 3)
        await m.page.waitForFunction(() => /^2 /.test((document.querySelector('[data-testid="fim-queued"]') || {}).textContent || ''))
        const badge2 = await m.page.getByTestId('fim-queued').textContent()
        assert.match(await m.page.getByTestId('fim-generate').textContent(), /^Generate/)
        const statusIds = (await producerCalls(m, 'status')).map(r => r.body.image_producer_job_id)
        assert.ok(statusIds.every(id => id === 'imgjob_' + '1'.padStart(32, '0')), 'the stage only follows the run it shows: ' + JSON.stringify(statusIds))
        assert.deepEqual([badge1, badge2], ['1 waiting', '2 waiting'])
      })
      await check('E1: when the shown run is done the next queued run takes the stage, then the next', async () => {
        await m.page.evaluate(() => { window.__state.script.perJob['imgjob_' + '1'.padStart(32, '0')] = [{ state: 'published', picture: 'available' }] })
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/projects/image-producer/picture' && r.body.image_producer_job_id.endsWith('3')), null, { timeout: 20000 })
        await m.page.waitForFunction(() => !document.querySelector('[data-testid="fim-queued"]'))
        const pics = (await producerCalls(m, 'picture')).map(r => r.body.image_producer_job_id.slice(-1))
        assert.deepEqual([...new Set(pics)], ['1', '2', '3'])
        assert.equal((await producerCalls(m, 'submit')).length, 3, 'queueing never submits twice')
      })
    } finally { await m.close() }
  }
  {
    const attach = 'imgjob_' + 'b'.repeat(32)
    const m = await openImage({ script: { attach, states: [{ state: 'running' }] } })
    try {
      await check('E1: a running Image job in Jobs has its own Stop that cancels exactly that job', async () => {
        await m.page.evaluate(p => window.__hooks.$shootContext.set({ kind: 'project', project: p, contextEpoch: 902 }), PROJECT)
        if (!(await m.page.$('[data-testid="film-suite-jobs"]'))) await m.page.click('[data-testid="film-suite-jobs-toggle"]')
        const row = m.page.locator(`[data-testid="film-suite-job"][data-job-id="${attach}"]`)
        await row.waitFor({ timeout: 15000 })
        const button = row.getByTestId('film-suite-job-cancel')
        assert.equal(await button.getAttribute('title'), 'Stop this run')
        const box = await button.boundingBox()
        assert.ok(box && box.height >= 24 && box.width >= 24, 'Stop target is at least 24 px: ' + JSON.stringify(box))
        await row.hover()
        await button.click()
        await m.page.waitForFunction(id => window.__requests.some(r => r.url === '/projects/image-producer/cancel' && r.body.image_producer_job_id === id), attach, { timeout: 10000 })
        const body = (await producerCalls(m, 'cancel'))[0].body
        assert.equal(body.kind, 'image_producer_cancel')
        assert.equal(body.owner_scope, 'film_owner:' + PROJECT.project_id, 'the opened project owns the job')
        assert.equal((await producerCalls(m, 'submit')).length, 0, 'Stop in Jobs never submits')
      })
    } finally { await m.close() }
  }
})
