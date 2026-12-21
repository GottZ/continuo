'use strict'
// Capture the registered page's wire body, not the queue draft or a hand-built argument list.
const assert = require('node:assert/strict')
const { mount, runSuite, enterShoot, catalogs } = require('./lib/mount.cjs')
const { paidCatalogs } = require('./lib/paid-fixture.cjs')
const candidate = process.argv[2]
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
})
