'use strict'

// Behaviour check: the model Image opens on when nothing was picked.
// The default family is shown unless the engine's answer says it cannot run the default but can run another family;
// then a family it can run is shown: never one served by a subscription or paid provider (provider_group), and one with
// a render on record before the others. A pick (a stored target, the default picked last, the default picked while
// Image is open, or one of its presets chosen before the engine answers) always wins, the choice is never saved, and
// nothing moves once the artist has typed or clicked, or after the first catalog answer: a later read (window focus)
// keeps the family shown, also when the first answer was the default ready or no engine.

const assert = require('assert')
const { mount, runSuite, decideNoProject } = require('./lib/mount.cjs')

const ENGINE = { reachable: true, address: '192.0.2.10:8188', tried: ['192.0.2.10:8188'], reason: null }
const kreaVariant = (id, runnable) => ({
  id, label: id === 'turbo' ? 'Turbo' : 'Raw', operations: ['create'], inputs: [], notes: [], stages: [], lora_max: 0,
  presets: [{ id, label: id === 'turbo' ? 'Turbo' : 'Raw', values: { steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple' } }],
  files: { diffusion_model: [{ name: `krea2_${id}_int8_convrot.safetensors`, present: runnable }] },
  health: runnable ? { state: 'ready', selectable: true, missing_files: [] }
    : { state: 'missing', selectable: false, missing_files: [`krea2_${id}_int8_convrot.safetensors`] },
  evidence: runnable ? { availability: 'runnable', reason: 'Ready' } : { availability: 'unavailable', reason: `The engine does not list krea2_${id}_int8_convrot.safetensors` },
  suite_targets: runnable ? ['krea2-turbo-t2i-create'] : []
})
const descriptor = target => ({ descriptor_version: 1, target_id: target, availability: 'runnable', request_schema: 'studio.image-workflow-request/1',
  controls: [{ id: 'steps', kind: 'integer', label: 'Steps', min: 1, max: 50, step: 1, default: 8 }], media_roles: [],
  capabilities: { create: true, edit: false, effective_prompt: false }, output: { kind: 'image', format: 'png', size_policy: 'explicit' } })
// `rendered`: a render through the Suite on record (the catalog's evidence state), else unproven.
const workflowFamily = (id, label, runnable, { rendered = false, group = null } = {}) => ({ id, label, kind: 'image', variants: [{
  id: 'create', label: 'Create', presets: [], files: {}, health: { state: runnable ? 'ready' : 'missing', selectable: runnable },
  evidence: runnable ? { state: rendered ? 'rendered' : 'unproven', availability: 'runnable', reason: 'Ready' } : { state: 'unproven', availability: 'unavailable', reason: 'The engine does not list a file' },
  suite_targets: runnable ? [`${id}-create`] : [], workflow: { ...descriptor(`${id}-create`), availability: runnable ? 'runnable' : 'unavailable' }
}], ...(group ? { provider_group: group } : {}) })
const SUBSCRIPTION = { id: 'chatgpt-codex', label: 'ChatGPT (Codex)', billing: 'subscription', connected: true }
const catalog = ({ krea = false, first = true, second = true, engine = ENGINE, families = null } = {}) => ({
  schema: 'studio.model-catalog/1',
  families: [{ id: 'krea2', label: 'Krea 2', kind: 'image', variants: [kreaVariant('turbo', krea), kreaVariant('raw', krea)] },
    ...(families || [workflowFamily('first-picture', 'First Picture', first), workflowFamily('second-picture', 'Second Picture', second)])],
  ...(engine ? { engine } : {})
})
// The page reads the catalog on mount and again when the window comes back into focus; `window.__catalog`, once set,
// is the engine's next answer.
const rest = (answer, hold = false) => new Function('url', `
  if (url === '/models/catalog') return ${hold} ? new Promise(done => { window.__releaseCatalog = () => done(${JSON.stringify(answer)}) }) : (window.__catalog || ${JSON.stringify(answer)})
  if (url === '/projects/image-producer/workflow-health') return { state: 'ready_static', inference_tested: false }
`)

async function opened(answer, seed = {}, hold = false) {
  const m = await mount(process.argv[2], { seed: { 'filmSuite.page.module': 'image', ...seed }, rest: rest(answer, hold) })
  await decideNoProject(m)
  return m
}
// The model row once the catalog's answer is in (the health dot leaves loading).
async function shown(m) {
  await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/models/catalog'))
  await m.page.waitForFunction(() => { const dot = document.querySelector('[data-testid="fim-health"]'); return dot && !['loading', 'unknown'].includes(dot.getAttribute('data-state')) })
  return (await m.page.getByTestId('fim-family').innerText()).trim()
}

// The engine answers anew and the window comes back into focus until the page has read it (at most once per 3 s).
async function readAgain(m, answer, landed) {
  const before = await m.page.evaluate(() => window.__requests.filter(r => r.url === '/models/catalog').length)
  await m.page.evaluate(a => { window.__catalog = a }, answer)
  await m.page.waitForFunction(n => { if (window.__requests.filter(r => r.url === '/models/catalog').length > n) return true; window.dispatchEvent(new Event('focus')); return false },
    before, { polling: 250, timeout: 10000 })
  await m.page.waitForFunction(landed, null, { timeout: 10000 })
}
// The new answer is on the page: its health shows, or the family moved (what the cases below rule out).
const moved = () => (document.querySelector('[data-testid="fim-family"]') || {}).textContent.trim() !== 'Krea 2'
const DOWN = { reachable: false, address: '192.0.2.10:8188', tried: ['192.0.2.10:8188'], reason: 'No ComfyUI answers at 192.0.2.10:8188' }

void runSuite('image-default-model', async check => {
  await check('an engine that cannot run the default but runs another opens on the first one it runs, not saved', async () => {
    const m = await opened(catalog())
    try {
      assert.equal(await shown(m), 'First Picture')
      assert.equal('filmSuite.image.target' in await m.storage(), false)
      await m.page.getByTestId('fim-prompt').locator('textarea').fill('A lighthouse at dusk')
      await m.page.waitForFunction(() => document.querySelector('[data-testid="fim-generate"]')?.getAttribute('aria-disabled') === null)
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('the first family that runs is taken, in the catalog order', async () => {
    const m = await opened(catalog({ first: false }))
    try { assert.equal(await shown(m), 'Second Picture') } finally { await m.close() }
  })
  await check('a stored pick stays', async () => {
    const m = await opened(catalog(), { 'filmSuite.image.target': { familyId: 'second-picture', variantId: 'create' } })
    try { assert.equal(await shown(m), 'Second Picture') } finally { await m.close() }
  })
  await check('the default picked last stays', async () => {
    const m = await opened(catalog(), { 'filmSuite.image.modelRecents': ['krea2', 'first-picture'] })
    try { assert.equal(await shown(m), 'Krea 2') } finally { await m.close() }
  })
  await check('typing before the engine answers keeps the default', async () => {
    const m = await opened(catalog(), {}, true)
    try {
      await m.page.getByTestId('fim-prompt').locator('textarea').fill('Already typing')
      await m.page.waitForFunction(() => typeof window.__releaseCatalog === 'function')
      await m.page.evaluate(() => window.__releaseCatalog())
      assert.equal(await shown(m), 'Krea 2')
    } finally { await m.close() }
  })
  await check('decided with the first answer: the default ready, then a catalog without it, the page stays on the default', async () => {
    const m = await opened(catalog({ krea: true }))
    try {
      assert.equal(await shown(m), 'Krea 2')
      await readAgain(m, catalog(), `(${moved})() || document.querySelector('[data-testid="fim-health"]')?.getAttribute('data-state') === 'missing'`)
      assert.equal((await m.page.getByTestId('fim-family').innerText()).trim(), 'Krea 2')
    } finally { await m.close() }
  })
  await check('decided with the first answer: no engine first, then an engine without the default, the page stays on the default', async () => {
    const m = await opened(catalog({ engine: DOWN }))
    try {
      assert.equal(await shown(m), 'Krea 2')
      await readAgain(m, catalog(), `(${moved})() || !/No ComfyUI answers/.test(document.querySelector('[data-testid="fim-health-row"]')?.textContent || 'No ComfyUI answers')`)
      assert.equal((await m.page.getByTestId('fim-family').innerText()).trim(), 'Krea 2')
    } finally { await m.close() }
  })
  await check('a family served by a subscription or paid provider is never taken; with only such families the default stays', async () => {
    const paidFirst = catalog({ families: [workflowFamily('gpt-picture', 'Subscription Picture', true, { group: SUBSCRIPTION, rendered: true }),
      workflowFamily('first-picture', 'First Picture', true)] })
    const paidOnly = catalog({ families: [workflowFamily('gpt-picture', 'Subscription Picture', true, { group: SUBSCRIPTION, rendered: true }),
      workflowFamily('paid-picture', 'Paid Picture', true, { group: { id: 'paid-api', label: 'Paid API', billing: 'paid', connected: true } })] })
    for (const [answer, family] of [[paidFirst, 'First Picture'], [paidOnly, 'Krea 2']]) {
      const m = await opened(answer)
      try { assert.equal(await shown(m), family) } finally { await m.close() }
    }
  })
  await check('a family with a render on record comes before one without, whatever the catalog order', async () => {
    const m = await opened(catalog({ families: [workflowFamily('first-picture', 'First Picture', true),
      workflowFamily('second-picture', 'Second Picture', true, { rendered: true })] }))
    try { assert.equal(await shown(m), 'Second Picture') } finally { await m.close() }
  })
  await check('a pick of the default once a later catalog lets the engine run it ends the fallback: the default stays, also after the next read', async () => {
    const m = await opened(catalog())
    try {
      assert.equal(await shown(m), 'First Picture')
      // The engine gains the default's files (a model download), the page reads the catalog again and stays put.
      await readAgain(m, catalog({ krea: true }), `(${moved})()`)
      await m.page.getByTestId('fim-family').click()
      await m.page.locator('[data-testid="fim-family-option"][data-family="krea2"][data-runnable="true"]').click()
      await m.page.waitForFunction(() => (document.querySelector('[data-testid="fim-family"]') || {}).textContent.trim() === 'Krea 2', null, { timeout: 10000 })
      assert.equal((await m.storage())['filmSuite.image.modelRecents'][0], 'krea2')
      // The next answer misses the default's files again: the pick stays, the page names what is missing.
      await readAgain(m, catalog(), `(${moved})() || document.querySelector('[data-testid="fim-health"]')?.getAttribute('data-state') === 'missing'`)
      assert.equal((await m.page.getByTestId('fim-family').innerText()).trim(), 'Krea 2')
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('a preset chosen from the palette before the engine answers keeps the default', async () => {
    const m = await opened(catalog(), {}, true)
    try {
      await m.page.waitForFunction(() => typeof window.__releaseCatalog === 'function')
      assert.ok(await m.page.evaluate(() => window.__runPalette('Image: Preset: Raw')), 'Image: Preset: Raw is a palette row')
      await m.page.waitForFunction(() => document.querySelector('[data-testid="fim-presets"] [data-preset="raw"]')?.getAttribute('aria-pressed') === 'true')
      await m.page.evaluate(() => window.__releaseCatalog())
      assert.equal(await shown(m), 'Krea 2')
    } finally { await m.close() }
  })
  await check('the default stays when it runs, when nothing runs and without the engine answer', async () => {
    for (const answer of [catalog({ krea: true }), catalog({ first: false, second: false }), catalog({ engine: null }),
      catalog({ engine: { reachable: false, address: '192.0.2.10:8188', tried: ['192.0.2.10:8188'], reason: 'No ComfyUI answers at 192.0.2.10:8188' } })]) {
      const m = await opened(answer)
      try { assert.equal(await shown(m), 'Krea 2', JSON.stringify(answer.engine)) } finally { await m.close() }
    }
  })
})
