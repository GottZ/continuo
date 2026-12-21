'use strict'
// Capture the registered page's wire body, not the queue draft or a hand-built argument list.
const assert = require('node:assert/strict')
const { mount, runSuite, enterShoot, decideNoProject, catalogs } = require('./lib/mount.cjs')
const { paidCatalogs } = require('./lib/paid-fixture.cjs')
const candidate = process.argv[2]
const path = require('node:path')
const shot = (m, name) => process.env.SHOTS ? m.page.screenshot({ path: path.join(process.env.SHOTS, name + '.png') }) : Promise.resolve()
const submit = async url => { if (url === '/submit') return new Promise(() => {}) }
const ready = (page, selector) => page.locator(selector).waitFor({ state: 'visible' })
const boot = async (module, fixture) => {
  const m = await mount(candidate, { catalogs: fixture, seed: { 'filmSuite.page.module': module } })
  try {
    const begin = await m.page.evaluate(() => performance.now())
    const gate = m.page.getByTestId('project-loose')
    if (await gate.count()) await gate.click()
    const route = module === 'shoot' ? '/generation/health' : '/models/catalog'
    await m.page.waitForFunction(url => window.__requests.some(r => r.url === url), route)
    await ready(m.page, module === 'shoot' ? '[data-testid="fsh-generate"]' : '[data-testid="fim-generate"]')
    return await m.page.evaluate(start => ({ ms: Math.round(performance.now()-start), calls: window.__requests.map(r => r.url) }), begin)
  } finally { await m.close() }
}
void runSuite('knob-switch', async check => {
  for (const module of ['shoot', 'image']) await check(`opens ${module} on the existing catalog`, async () => {
    const used = module === 'shoot' ? ['/generation/catalog', '/generation/catalog', '/generation/health'] : ['/models/catalog', '/projects/image-producer/catalog']
    const samples = []
    for (let i = 0; i < 3; i++) samples.push(await boot(module, catalogs()))
    console.log('OPEN', module, JSON.stringify(samples.map(s => ({ ms: s.ms, total: s.calls.length, catalog: s.calls.filter(x => used.includes(x)) }))))
    for (const { calls } of samples) {
      assert.deepEqual(calls.filter(r => used.includes(r)).sort(), used.sort())
      assert(!calls.includes('/generation/controls'))
    }
  })
  const fixture = paidCatalogs()
  const directed = fixture.generation.providers.find(p => p.id === 'flux3-managed').targets.find(t => t.id === 'text-to-video')
  assert(directed.capabilities.generated_audio)
  // Output may always contain audio even when there is no optional input knob.
  directed.controls = directed.controls.filter(c => c.id !== 'generate_audio')
  const m = await mount(candidate, { catalogs: fixture, seed: {
    console: { queueSchemaVersion: 2, outputFolder: 'D:/takes', filename: 'knobs', approvedRoots: ['D:/takes'], selectedProviderId: 'flux3-managed', selectedTargetId: 'text-to-video', mode: 'text_to_video', prompt: 'A moving camera', audio: false },
    'filmSuite.shoot.sections': { generation: true }
  }, rest: submit })
  try {
    await enterShoot(m)
    await check('directed Video without the input knob hides it and omits the saved audio value', async () => {
      const shown = await m.page.getByRole('switch', { name: 'Audio', exact: true }).isVisible()
      await m.page.getByTestId('fsh-generate').click()
      await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/submit'))
      const body = (await m.sentRequests()).find(r => r.url === '/submit').body
      assert.equal(body.mode, 'text_to_video')
      assert.equal(body.args.prompt, 'A moving camera')
      assert.deepEqual({ shown, hasAudio: Object.hasOwn(body.args, 'generate_audio') }, { shown: false, hasAudio: false })
    })
  } finally { await m.close() }

  await check('Video hides the audio switch on the local model and restores the edited value on return', async () => {
    const fixture = paidCatalogs()
    const interval = fixture.generation.providers.find(p => p.id === 'flux3-managed').targets[0].admission.min_submit_interval_seconds
    const video = await mount(candidate, { clock: true, catalogs: fixture, seed: {
      console: { queueSchemaVersion: 2, outputFolder: 'D:/takes', filename: 'knobs', approvedRoots: ['D:/takes'], selectedProviderId: 'flux3-managed', selectedTargetId: 'text-to-video', mode: 'text_to_video', prompt: 'A moving camera', h3Prompt: 'Local test' },
      'filmSuite.shoot.sections': { generation: true }
    }, rest: async url => { if (url === '/submit') return { error: 'Fixture response' } } })
    try {
      await enterShoot(video)
      const model = video.page.getByTestId('fsh-target')
      const audio = video.page.getByRole('switch', { name: 'Audio', exact: true })
      assert.equal(await audio.isChecked(), true)
      await audio.uncheck()
      await shot(video, 'knobs-video-audio-on')
      const local = await model.locator('option[data-provider="comfyui-local"]').first().getAttribute('value')
      await model.selectOption(local)
      await audio.waitFor({ state: 'detached' })
      await shot(video, 'knobs-video-audio-off')
      await video.page.getByTestId('fsh-generate').click()
      await video.page.waitForFunction(() => window.__requests.filter(r => r.url === '/submit').length === 1)
      const managed = await model.locator('option[data-provider="flux3-managed"]').getAttribute('value')
      await model.selectOption(managed)
      await audio.waitFor({ state: 'visible' })
      assert.equal(await audio.isChecked(), false)
      await video.page.getByTestId('fsh-prompt-input').fill('Return to the directed target')
      await video.page.waitForFunction(() => window.__requests.filter(r => r.url === '/generation/health').at(-1)?.body.provider_id === 'flux3-managed')
      const generate = video.page.getByTestId('fsh-generate')
      assert.notEqual(await generate.getAttribute('aria-disabled'), 'true', await video.page.getByTestId('fsh-generate-why').textContent())
      await generate.click()
      // The directed target's queue interval also counts the preceding local submission. Advance the test clock, not the wait.
      assert.equal((await video.sentRequests()).filter(r => r.url === '/submit').length, 1)
      await video.page.clock.fastForward((interval + 1) * 1000)
      await video.page.waitForFunction(() => window.__requests.filter(r => r.url === '/submit').length === 2)
      const [without, withAudio] = (await video.sentRequests()).filter(r => r.url === '/submit').map(r => r.body)
      assert.equal(without.provider_id, 'comfyui-local')
      assert(!Object.hasOwn(without.args, 'generate_audio'))
      assert.equal(withAudio.args.generate_audio, false)
    } finally { await video.close() }
  })

  await check('Image hides CFG on the model without guidance and restores the edited value on return', async () => {
    const make = (id, label, controls) => ({ id, label, kind: 'image', variants: [{ id: 'create', label: 'Create', presets: [], files: {},
      health: { state: 'ready', selectable: true }, suite_targets: [id], workflow: { target_id: id, availability: 'runnable',
        request_schema: 'studio.image-workflow-request/1', controls, media_roles: [], capabilities: { create: true, edit: false } } }] })
    const imageCatalog = { schema: 'studio.model-catalog/1', families: [
      make('with-guidance', 'With guidance', [{ id: 'cfg', label: 'Guidance', kind: 'number', default: 1, min: 0.1, max: 20, step: 0.1 }]),
      make('without-guidance', 'Without guidance', [])
    ] }
    const image = await mount(candidate, { seed: { 'filmSuite.page.module': 'image' }, rest: new Function('url', `
      if (url === '/models/catalog') return ${JSON.stringify(imageCatalog)};
      if (url === '/projects/image-producer/workflow-health') return { state: 'ready_static' };
      if (url === '/projects/image-producer/workflow-submit') return { error: 'Fixture response' };
    `) })
    try {
      await decideNoProject(image)
      const pick = async id => { await image.page.getByTestId('fim-family').click(); await image.page.locator('[data-family="' + id + '"]').click() }
      const cfg = image.page.getByRole('spinbutton', { name: 'CFG', exact: true })
      await pick('with-guidance')
      await cfg.fill('3.7'); await cfg.press('Tab')
      await image.page.getByTestId('fim-prompt').locator('textarea').fill('A paper boat')
      await shot(image, 'knobs-image-cfg-on')
      await pick('without-guidance')
      await cfg.waitFor({ state: 'detached' })
      await shot(image, 'knobs-image-cfg-off')
      await image.page.getByTestId('fim-generate').click()
      await image.page.waitForFunction(() => window.__requests.filter(r => r.url.endsWith('/workflow-submit')).length === 1)
      await pick('with-guidance')
      assert.equal(await cfg.inputValue(), '3.7')
      await image.page.getByTestId('fim-generate').click()
      await image.page.waitForFunction(() => window.__requests.filter(r => r.url.endsWith('/workflow-submit')).length === 2)
      const [without, withCfg] = (await image.sentRequests()).filter(r => r.url.endsWith('/workflow-submit')).map(r => r.body)
      assert.equal(without.target_id, 'without-guidance')
      assert(!Object.hasOwn(without.controls, 'cfg'))
      assert.equal(withCfg.target_id, 'with-guidance')
      assert.equal(withCfg.controls.cfg, 3.7)
    } finally { await image.close() }
  })
})
