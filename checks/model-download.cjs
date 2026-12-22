'use strict'

// Behaviour check: Download in the Image picker for a model the engine cannot run for want of files.
// The row under "Not available" offers Download with the size of the files Continuo can load; the dialog names each
// file with size, licence and the folder it goes into, the files to put in place by hand and the nodes still missing; Download
// sends the family and the file keys only (never an address), all files or one; progress per file, Stop with what is
// kept and Resume, a failure with its reason and Retry; when a file arrives the model list is read again and the
// model can be picked; a reload finds a running download; an engine on another computer shows the button off with
// the reason.

const assert = require('assert')
const { mount, runSuite, decideNoProject } = require('./lib/mount.cjs')

const ENGINE = { reachable: true, address: '127.0.0.1:8188', tried: ['127.0.0.1:8188'], reason: null }
const kreaVariant = id => ({
  id, label: id === 'turbo' ? 'Turbo' : 'Raw', operations: ['create'], inputs: [], notes: [], stages: [], lora_max: 0,
  presets: [{ id, label: id === 'turbo' ? 'Turbo' : 'Raw', values: { steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple' } }],
  files: { diffusion_model: [{ name: `krea2_${id}_int8_convrot.safetensors`, present: true }] },
  health: { state: 'ready', selectable: true, missing_files: [] }, evidence: { availability: 'runnable', reason: 'Ready' },
  suite_targets: ['krea2-turbo-t2i-create']
})
const descriptor = target => ({ descriptor_version: 1, target_id: target, availability: 'runnable', request_schema: 'studio.image-workflow-request/1',
  controls: [{ id: 'steps', kind: 'integer', label: 'Steps', min: 1, max: 50, step: 1, default: 8 }], media_roles: [],
  capabilities: { create: true, edit: false, effective_prompt: false }, output: { kind: 'image', format: 'png', size_policy: 'explicit' } })
const pictureFamily = runnable => ({ id: 'first-picture', label: 'First Picture', kind: 'image', variants: [{
  id: 'create', label: 'Create', presets: [], files: {}, health: { state: runnable ? 'ready' : 'missing', selectable: runnable, missing_files: runnable ? [] : ['first_picture.safetensors'] },
  evidence: runnable ? { availability: 'runnable', reason: 'Ready' } : { availability: 'unavailable', reason: 'ComfyUI 0.45.1 does not list first_picture.safetensors' },
  suite_targets: runnable ? ['first-picture-create'] : [], workflow: { ...descriptor('first-picture-create'), availability: runnable ? 'runnable' : 'unavailable' }
}] })
const catalog = runnable => ({ schema: 'studio.model-catalog/1', engine: ENGINE,
  families: [{ id: 'krea2', label: 'Krea 2', kind: 'image', variants: [kreaVariant('turbo'), kreaVariant('raw')] }, pictureFamily(runnable)] })

const MAIN = 'diffusion_models/first_picture.safetensors'
const ENC = 'text_encoders/first_encoder.safetensors'
const LORA = 'loras/first/first_style.safetensors'
const GATED = 'text_encoders/first_upsampler.safetensors'
const MODELS = 'C:\\ComfyUI\\models\\'
const FILES = {
  [MAIN]: { name: 'first_picture.safetensors', folder: 'diffusion_models', bytes: 4_200_000_000, license: 'apache-2.0', gated: false, state: 'missing', can: true, why: null, into: MODELS + 'diffusion_models' },
  [ENC]: { name: 'first_encoder.safetensors', folder: 'text_encoders', bytes: 1_200_000_000, license: 'first-community-license', gated: false, state: 'missing', can: true, why: null, into: MODELS + 'text_encoders' },
  [LORA]: { name: 'first/first_style.safetensors', folder: 'loras', bytes: 300_000_000, license: 'apache-2.0', gated: false, state: 'missing', can: true, why: null, into: MODELS + 'loras\\first' },
  [GATED]: { name: 'first_upsampler.safetensors', folder: 'text_encoders', bytes: 9_000_000_000, license: 'other', gated: true, state: 'missing', can: false,
    why: { code: 'gated', text: 'Gated at Hugging Face: the file needs a sign-in and an accepted licence there' }, url: 'https://huggingface.co/x/y/resolve/' + 'a'.repeat(40) + '/first_upsampler.safetensors' }
}
const ELSEWHERE_WHY = { code: 'elsewhere', text: 'ComfyUI runs on 192.0.2.10; Continuo loads model files only for a ComfyUI on this computer' }

// The backend as the page sees it, all of its state in the page (it survives a remount, as the backend's file does).
const backend = ({ elsewhere = false, tasks = {}, gone = [], nodes = ['FirstPictureNode'] } = {}) => new Function('url', 'opts', `
  const d = window.__dl || (window.__dl = { elsewhere: ${elsewhere}, tasks: ${JSON.stringify(tasks)}, gone: ${JSON.stringify(gone)}, files: ${JSON.stringify(FILES)}, nodes: ${JSON.stringify(nodes)}, arrived: false, n: 0 })
  if (d.elsewhere) for (const f of Object.values(d.files)) if (f.can) { Object.assign(f, { can: false, why: ${JSON.stringify(ELSEWHERE_WHY)} }); delete f.into }
  const answer = plan => {
    const missing = Object.keys(d.files).filter(key => !(d.tasks[key] && d.tasks[key].state === 'done') || d.gone.includes(key))
    const out = { schema: 'studio.model-download/1', engine: d.elsewhere ? { reachable: true, address: '192.0.2.10:8188', on: '192.0.2.10' } : { reachable: true, address: '127.0.0.1:8188', on: 'this computer' },
      check: d.elsewhere ? null : 'sha256', tasks: JSON.parse(JSON.stringify(d.tasks)) }
    if (plan) Object.assign(out, { families: missing.length ? { 'first-picture': { missing, nodes_missing: d.nodes } } : {}, files: Object.fromEntries(missing.map(k => [k, d.files[k]])) })
    return out
  }
  if (url === '/models/catalog') return d.arrived ? ${JSON.stringify(catalog(true))} : ${JSON.stringify(catalog(false))}
  if (url === '/projects/image-producer/workflow-health') return { state: 'ready_static', inference_tested: false }
  if (url === '/models/download' || url === '/models/download?plan=1') {
    d.n += 1
    if (window.__step) window.__step(d)
    return answer(url.endsWith('plan=1'))
  }
  if (url === '/models/download/start') {
    opts.body.files.forEach((key, i) => { d.tasks[key] = { state: i ? 'waiting' : 'running', bytes: d.files[key].bytes, done_bytes: 0, family: opts.body.family, how: 'here' } })
    return { ...answer(true), started: opts.body.files }
  }
  if (url === '/models/download/stop') {
    for (const key of opts.body.files) d.tasks[key] = { ...d.tasks[key], state: 'stopped' }
    return answer(true)
  }
`)

async function opened(options = {}) {
  const m = await mount(process.argv[2], { seed: { 'filmSuite.page.module': 'image' }, rest: backend(options) })
  await decideNoProject(m)
  await m.page.waitForFunction(() => { const dot = document.querySelector('[data-testid="fim-health"]'); return dot && !['loading', 'unknown'].includes(dot.getAttribute('data-state')) })
  return m
}
async function unavailableRow(m) {
  await m.page.getByTestId('fim-family').click()
  await m.page.getByTestId('fim-model-unavailable').click()
  const button = m.page.locator('.fim-model-row[data-family="first-picture"] [data-testid="fim-model-dl"]')
  await button.waitFor()
  return button
}
const posts = async (m, url) => (await m.sentRequests()).filter(r => r.url === url).map(r => r.body)

void runSuite('model-download', async check => {
  await check('a model without its files offers Download with the size of the files Continuo can load', async () => {
    const m = await opened()
    try {
      const button = await unavailableRow(m)
      assert.equal((await button.innerText()).trim(), 'Download 5.7 GB')
      assert.equal(await button.getAttribute('data-state'), 'ready')
      assert.ok((await m.sentRequests()).some(r => r.url === '/models/download?plan=1'))
      assert.equal(await m.page.locator('.fim-model-row[data-family="krea2"]').count(), 0, 'a model that runs has no Download')
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('the dialog names files, size, licence, where, the check, what goes in by hand and the missing nodes; Download sends keys only', async () => {
    const m = await opened()
    try {
      await (await unavailableRow(m)).click()
      const dialog = m.page.getByTestId('fim-dl-dialog')
      await dialog.waitFor()
      assert.equal((await m.page.getByTestId('fim-dl-where').innerText()).trim(), '3 files · 5.7 GB · on this computer')
      const rows = dialog.locator('[data-testid="fim-dl-file"]')
      assert.deepEqual(await rows.evaluateAll(els => els.map(el => [el.getAttribute('data-key'), el.getAttribute('data-state')])),
        [[MAIN, 'missing'], [ENC, 'missing'], [LORA, 'missing'], [GATED, 'by_hand']])
      const text = await dialog.innerText()
      for (const part of ['first_picture.safetensors', '4.2 GB', 'apache-2.0', 'first-community-license', 'By hand', 'Gated at Hugging Face', 'FirstPictureNode',
        'Each file is put in place only with the size and sha256 on record'])
        assert.ok(text.includes(part), `dialog names ${part}`)
      assert.equal(await dialog.locator(`[data-testid="fim-dl-file"][data-key="${GATED}"] [data-testid="fim-dl-copy-link"]`).count(), 1)
      // Each file Continuo loads names the folder it goes into; a file by hand names none.
      assert.deepEqual(await rows.evaluateAll(els => els.map(el => { const into = el.querySelector('[data-testid="fim-dl-into"]'); return into ? into.textContent : null })),
        ['Into C:\\ComfyUI\\models\\diffusion_models', 'Into C:\\ComfyUI\\models\\text_encoders', 'Into C:\\ComfyUI\\models\\loras\\first', null])
      await m.page.getByTestId('fim-dl-start').click()
      await m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"][data-state="running"]`).waitFor()
      assert.equal(await dialog.locator(`[data-testid="fim-dl-file"][data-key="${ENC}"]`).getAttribute('data-state'), 'waiting')
      assert.equal((await dialog.locator(`[data-testid="fim-dl-file"][data-key="${ENC}"] [data-testid="fim-dl-file-state"]`).innerText()).trim(), 'Waiting')
      assert.deepEqual(await posts(m, '/models/download/start'), [{ family: 'first-picture', files: [MAIN, ENC, LORA] }])
      assert.ok(!JSON.stringify(await posts(m, '/models/download/start')).includes('http'), 'no address leaves the page')
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('one file can be loaded on its own', async () => {
    const m = await opened()
    try {
      await (await unavailableRow(m)).click()
      const enc = m.page.locator(`[data-testid="fim-dl-file"][data-key="${ENC}"]`)
      await enc.waitFor()
      assert.equal((await enc.getByTestId('fim-dl-one').innerText()).trim(), 'Download')
      await enc.getByTestId('fim-dl-one').click()
      await m.page.locator(`[data-testid="fim-dl-file"][data-key="${ENC}"][data-state="running"]`).waitFor()
      assert.deepEqual(await posts(m, '/models/download/start'), [{ family: 'first-picture', files: [ENC] }])
      assert.equal(await m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"]`).getAttribute('data-state'), 'missing')
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('progress per file, Stop with what is kept, Resume, a failure with its reason and Retry', async () => {
    const m = await opened({ tasks: {
      [MAIN]: { state: 'running', bytes: FILES[MAIN].bytes, done_bytes: 1_050_000_000, family: 'first-picture', how: 'here' },
      [ENC]: { state: 'failed', code: 'refused', reason: 'Hugging Face refused the download (HTTP 401): the file needs a sign-in or an accepted licence', bytes: FILES[ENC].bytes, done_bytes: 0, family: 'first-picture', how: 'here' },
      [LORA]: { state: 'stopped', bytes: FILES[LORA].bytes, done_bytes: 120_000_000, family: 'first-picture', how: 'here' } } })
    try {
      const button = await unavailableRow(m)
      assert.equal((await button.innerText()).trim(), 'Downloading 25 %')
      await button.click()
      const main = m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"]`)
      await main.waitFor()
      assert.equal((await main.getByTestId('fim-dl-file-state').innerText()).trim(), '1.1 of 4.2 GB')
      assert.equal(await main.locator('[role="progressbar"]').getAttribute('aria-valuenow'), '25')
      const lora = m.page.locator(`[data-testid="fim-dl-file"][data-key="${LORA}"]`)
      assert.equal((await lora.getByTestId('fim-dl-file-state').innerText()).trim(), 'Stopped · 120 of 300 MB on disk')
      assert.equal((await lora.getByTestId('fim-dl-one').innerText()).trim(), 'Resume')
      const enc = m.page.locator(`[data-testid="fim-dl-file"][data-key="${ENC}"]`)
      assert.ok((await enc.innerText()).includes('Failed · Hugging Face refused the download (HTTP 401)'))
      assert.equal((await enc.getByTestId('fim-dl-one').innerText()).trim(), 'Retry')
      await enc.getByTestId('fim-dl-one').click()
      await m.page.locator(`[data-testid="fim-dl-file"][data-key="${ENC}"][data-state="running"]`).waitFor()
      assert.deepEqual(await posts(m, '/models/download/start'), [{ family: 'first-picture', files: [ENC] }])
      await m.page.getByTestId('fim-dl-stop').click()
      await m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"][data-state="stopped"]`).waitFor()
      assert.deepEqual(await posts(m, '/models/download/stop'), [{ files: [MAIN, ENC] }])
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('while a kept part is read back for its sha256 the row says so, with the bytes read', async () => {
    const m = await opened({ tasks: { [MAIN]: { state: 'running', bytes: FILES[MAIN].bytes, done_bytes: 0, checking_bytes: 1_050_000_000, family: 'first-picture', how: 'here' } } })
    try {
      await (await unavailableRow(m)).click()
      const main = m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"]`)
      await main.waitFor()
      assert.equal((await main.getByTestId('fim-dl-file-state').innerText()).trim(), 'Checking what is on disk · 1.1 of 4.2 GB')
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('a reload finds the running download, and when the files arrive the model can be picked', async () => {
    const running = { state: 'running', bytes: FILES[MAIN].bytes, done_bytes: 0, family: 'first-picture', how: 'here' }
    const m = await opened({ tasks: { [MAIN]: running, [ENC]: { ...running, state: 'waiting', bytes: FILES[ENC].bytes } } })
    try {
      await m.page.waitForFunction(() => window.__dl && window.__dl.n >= 1)
      const catalogReads = (await m.sentRequests()).filter(r => r.url === '/models/catalog').length
      await m.page.evaluate(() => { window.__step = d => { if (d.n >= 2) { for (const [k, t] of Object.entries(d.tasks)) { t.state = 'done'; t.done_bytes = t.bytes; t.checked = 'sha256' } for (const k of Object.keys(d.files)) if (d.files[k].can) d.tasks[k] = { state: 'done', bytes: d.files[k].bytes, done_bytes: d.files[k].bytes, checked: 'sha256', family: 'first-picture' }; delete d.files['text_encoders/first_upsampler.safetensors']; d.arrived = true; window.__step = null } } })
      await m.page.waitForFunction(n => window.__requests.filter(r => r.url === '/models/catalog').length > n, catalogReads, { timeout: 8000 })
      await m.page.getByTestId('fim-family').click()
      await m.page.locator('[data-testid="fim-family-option"][data-family="first-picture"][data-runnable="true"]').waitFor()
      assert.equal(await m.page.locator('[data-testid="fim-model-dl"]').count(), 0)
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('an engine on another computer: the button is there, off, and says why', async () => {
    const m = await opened({ elsewhere: true })
    try {
      const button = await unavailableRow(m)
      assert.equal(await button.getAttribute('aria-disabled'), 'true')
      assert.equal(await button.getAttribute('data-state'), 'off')
      await button.click({ force: true })
      assert.equal(await m.page.getByTestId('fim-dl-dialog').count(), 0, 'an off button opens nothing')
      assert.deepEqual(await posts(m, '/models/download/start'), [])
      const why = await button.getAttribute('title')
      assert.ok(why.startsWith('Download · ') && why.includes('192.0.2.10'), why)
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  await check('a file loaded earlier and deleted since is offered again', async () => {
    const m = await opened({ gone: [MAIN], tasks: { [MAIN]: { state: 'done', bytes: FILES[MAIN].bytes, done_bytes: FILES[MAIN].bytes, checked: 'sha256', family: 'first-picture', how: 'here' } } })
    try {
      const button = await unavailableRow(m)
      assert.equal((await button.innerText()).trim(), 'Download 5.7 GB')
      await button.click()
      const main = m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"]`)
      await main.waitFor()
      assert.equal((await main.getByTestId('fim-dl-file-state').innerText()).trim(), 'Missing')
      assert.equal((await main.getByTestId('fim-dl-one').innerText()).trim(), 'Download')
      await main.getByTestId('fim-dl-one').click()
      await m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"][data-state="running"]`).waitFor()
      assert.deepEqual(await posts(m, '/models/download/start'), [{ family: 'first-picture', files: [MAIN] }])
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })
  for (const [side, share] of [['left', 0.2], ['right', 0.8]]) {
    await check(`a double click on the ${side} of Download neither stops the download nor closes the dialog`, async () => {
      const m = await opened()
      try {
        await (await unavailableRow(m)).click()
        const start = m.page.getByTestId('fim-dl-start')
        const row = m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"]`)
        await start.waitFor()
        const box = await start.boundingBox()
        await m.page.mouse.move(box.x + box.width * share, box.y + box.height / 2)
        await m.page.mouse.down(); await m.page.mouse.up()
        // The fast engine: Stop and Close stand where Download was before the second click comes.
        await start.waitFor({ state: 'detached' })
        await m.page.mouse.down({ clickCount: 2 }); await m.page.mouse.up({ clickCount: 2 })
        // The click is handled and drawn.
        await m.page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
        assert.equal(await row.getAttribute('data-state', { timeout: 1000 }), 'running')
        assert.equal((await posts(m, '/models/download/start')).length, 1)
        assert.equal((await posts(m, '/models/download/stop')).length, 0)
        // A click of its own still works.
        await m.page.getByTestId('fim-dl-stop').click()
        await m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"][data-state="stopped"]`).waitFor()
      } finally { await m.close() }
    })
  }
  await check('a double click starts each file once', async () => {
    const m = await opened()
    try {
      await (await unavailableRow(m)).click()
      await m.page.getByTestId('fim-dl-start').dblclick()
      await m.page.locator(`[data-testid="fim-dl-file"][data-key="${MAIN}"][data-state="running"]`).waitFor()
      // Once the files run the dialog offers no second start: the count below is final.
      await m.page.getByTestId('fim-dl-start').waitFor({ state: 'detached' })
      assert.equal((await posts(m, '/models/download/start')).length, 1)
    } finally { await m.close() }
  })
})
