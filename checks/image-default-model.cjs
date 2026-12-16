'use strict'

// Behaviour check: the model Image opens on when nothing was picked.
// The default family is shown unless the engine's answer says it cannot run the default but can run another family;
// then the first family it can run is shown. A pick (a stored target, or the default picked last) always wins, the
// choice is never saved, and nothing moves once the artist has typed or clicked, or while the engine's answer is out.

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
const workflowFamily = (id, label, runnable) => ({ id, label, kind: 'image', variants: [{
  id: 'create', label: 'Create', presets: [], files: {}, health: { state: runnable ? 'ready' : 'missing', selectable: runnable },
  evidence: runnable ? { availability: 'runnable', reason: 'Ready' } : { availability: 'unavailable', reason: 'The engine does not list a file' },
  suite_targets: runnable ? [`${id}-create`] : [], workflow: { ...descriptor(`${id}-create`), availability: runnable ? 'runnable' : 'unavailable' }
}] })
const catalog = ({ krea = false, first = true, second = true, engine = ENGINE } = {}) => ({
  schema: 'studio.model-catalog/1',
  families: [{ id: 'krea2', label: 'Krea 2', kind: 'image', variants: [kreaVariant('turbo', krea), kreaVariant('raw', krea)] },
    workflowFamily('first-picture', 'First Picture', first), workflowFamily('second-picture', 'Second Picture', second)],
  ...(engine ? { engine } : {})
})
const rest = (answer, hold = false) => new Function('url', `
  if (url === '/models/catalog') return ${hold} ? new Promise(done => { window.__releaseCatalog = () => done(${JSON.stringify(answer)}) }) : ${JSON.stringify(answer)}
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
  await check('the default stays when it runs, when nothing runs and without the engine answer', async () => {
    for (const answer of [catalog({ krea: true }), catalog({ first: false, second: false }), catalog({ engine: null }),
      catalog({ engine: { reachable: false, address: '192.0.2.10:8188', tried: ['192.0.2.10:8188'], reason: 'No ComfyUI answers at 192.0.2.10:8188' } })]) {
      const m = await opened(answer)
      try { assert.equal(await shown(m), 'Krea 2', JSON.stringify(answer.engine)) } finally { await m.close() }
    }
  })
})
