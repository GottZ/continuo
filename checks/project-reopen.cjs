'use strict'

// Behaviour check: a backend that started again while the page stayed open holds no open project, and every project
// call of the page was refused as not open (project_not_open, image_film_unavailable, project_unavailable) until a
// reload. The page now opens the project it shows again (/projects/open-recent) and sends the refused call once more,
// unchanged. One opening serves the calls refused at the same time, a call is sent again at most once, nothing is
// opened for another project or after a switch, and an opening that fails shows its reason on Start.

const assert = require('assert')
const { importCandidate, mount, runSuite } = require('./lib/mount.cjs')

const target = process.argv[2]
const { hooks } = importCandidate(target)
const PID = 'prj_' + 'a'.repeat(32)
const OTHER = 'prj_' + 'b'.repeat(32)
const OWNER = 'film_owner:' + PID
const refusedThrown = code => Object.assign(new Error(`409: ${JSON.stringify({ error: { code, message: 'No project is open in this Continuo process' } })}`), { statusCode: 409 })
const refused = code => ({ error: { code, message: 'Project is unavailable' } })
const opened = id => ({ project: { project_id: id, name: 'Lighthouse', revision: 1 }, shoot: { revision: 1, state: {} } })

// A fake host rest: `answers(path, body)` decides; every call is recorded.
function fakeRest(answers) {
  const calls = []
  const raw = async (path, options = {}) => {
    calls.push({ path, body: options.body === undefined ? undefined : JSON.parse(JSON.stringify(options.body)) })
    const answer = await answers(path, options.body || {}, calls)
    if (answer instanceof Error) throw answer
    return answer
  }
  return { raw, calls, opens: () => calls.filter(c => c.path === '/projects/open-recent') }
}
const shownAs = (projectId, epoch = 1) => () => (projectId ? { projectId, epoch } : null)

// The page: a project tile on Start, one catalog workflow model, and a backend that "started again" on demand.
const descriptor = { descriptor_version: 1, target_id: 'test-picture-create', availability: 'runnable', request_schema: 'studio.image-workflow-request/1', controls: [],
  media_roles: [], capabilities: { create: true, edit: false, effective_prompt: true }, output: { kind: 'image', format: 'png', size_policy: 'explicit' } }
const catalog = { schema: 'studio.model-catalog/1', families: [{ id: 'never-seen-picture', label: 'Unseen Picture', kind: 'image', variants: [
  { id: 'create', label: 'Create', presets: [], files: {}, health: { state: 'ready', selectable: true }, suite_targets: ['test-picture-create'], workflow: descriptor }] }] }
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwyBNAMDAE/vB/k0W6CYAAAAAElFTkSuQmCC'
const backend = new Function('url', 'opts', `
  const S = window.__state, body = (opts && opts.body) || {}
  S.log = S.log || []
  S.log.push({ url, body: JSON.parse(JSON.stringify(body)) })
  const notOpen = S.restarted && JSON.stringify(body).includes('${PID}')
  if (url === '/projects/recent') return { projects: [{ project_id: '${PID}', name: 'Lighthouse', available: true, item_count: 0 }] }
  if (url === '/projects/open-recent') {
    if (S.restarted && S.reopenFails) return { error: { code: 'project_not_found', message: 'Project folder not found' } }
    S.restarted = S.imageDown ? S.restarted : false
    return S.imageDown ? { ...${JSON.stringify(opened(PID))}, modules: { image: { state: 'unavailable', code: 'image_film_unavailable', message: 'Image and Film state is unavailable' } } } : ${JSON.stringify(opened(PID))}
  }
  if (url === '/models/catalog') return ${JSON.stringify(catalog)}
  if (url === '/projects/image-producer/workflow-health') return { state: 'ready_static', inference_tested: false }
  if (url === '/projects/image-producer/workflow-submit') {
    if (notOpen) { const e = new Error('409: {"error":{"code":"project_not_open","message":"No project is open in this Continuo process"}}'); e.statusCode = 409; throw e }
    return { image_producer_job_id: 'imgjob_${'1'.repeat(32)}', target_id: body.target_id, state: 'queued', request_contract: body.schema, sent_prompt: null }
  }
  if (url === '/projects/image-producer/status') return notOpen ? { error: { code: 'project_unavailable', message: 'Project is unavailable' } }
    : { image_producer_job_id: body.image_producer_job_id, target_id: 'test-picture-create', state: 'published', request_contract: 'studio.image-workflow-request/1', sent_prompt: 'Sent', picture: 'available' }
  if (url === '/projects/image-producer/picture') return { mime_type: 'image/png', width: 2, height: 2, data_base64: '${PNG}' }
  return undefined
`)

async function openedPage(before = '') {
  const m = await mount(target, { seed: { 'filmSuite.page.module': 'image' }, rest: backend })
  if (before) await m.page.evaluate(before)
  await m.page.locator(`[data-testid="project-recent"][data-project="${PID}"]`).click()
  await m.page.getByTestId('fim-family').click()
  await m.page.locator('[data-family="never-seen-picture"]').click()
  await m.page.getByTestId('fim-prompt').locator('textarea').fill('A lighthouse at dusk')
  await m.page.waitForFunction(() => document.querySelector('[data-testid="fim-generate"]')?.getAttribute('aria-disabled') === null)
  return m
}
const log = m => m.page.evaluate(() => window.__state.log || [])

void runSuite('project-reopen', async check => {
  await check('Generate after the backend started again: the shown project opens once, the same call goes again', async () => {
    const m = await openedPage()
    try {
      await m.page.evaluate(() => { window.__state.restarted = true; window.__state.log = [] })
      await m.page.getByTestId('fim-generate').click()
      await m.page.waitForFunction(() => (window.__state.log || []).some(r => r.url === '/projects/image-producer/picture'), null, { timeout: 15000 })
      const calls = await log(m)
      const submits = calls.filter(r => r.url === '/projects/image-producer/workflow-submit')
      assert.deepEqual(calls.filter(r => r.url === '/projects/open-recent').map(r => r.body.project_id), [PID])
      assert.equal(submits.length, 2)
      assert.deepEqual(submits[1].body, submits[0].body)  // same operation_id: the backend's idempotency holds
      assert.equal(await m.page.locator('[data-testid="fim-issue"]').count(), 0)
      assert.deepEqual(m.errors, [])
    } finally { await m.close() }
  })

  await check('an opening that fails leaves the project on Start with its reason; the refused call is not sent again', async () => {
    const m = await openedPage()
    try {
      await m.page.evaluate(() => { window.__state.restarted = true; window.__state.reopenFails = true; window.__state.log = [] })
      await m.page.getByTestId('fim-generate').click()
      await m.page.locator('[data-testid="project-start"] .fss-error').waitFor({ timeout: 10000 })
      assert.match(await m.page.locator('[data-testid="project-start"] .fss-error').innerText(), /Project folder not found/)
      assert.equal(await m.page.locator(`[data-testid="project-recent"][data-project="${PID}"]`).count(), 1)
      const calls = await log(m)
      assert.equal(calls.filter(r => r.url === '/projects/open-recent').length, 1)
      assert.equal(calls.filter(r => r.url === '/projects/image-producer/workflow-submit').length, 1)
    } finally { await m.close() }
  })

  await check('a project whose Image state does not come up stays open, and nothing is opened again for it', async () => {
    const m = await openedPage('window.__state.imageDown = true; window.__state.restarted = true')
    try {
      await m.page.evaluate(() => { window.__state.log = [] })
      await m.page.getByTestId('fim-generate').click()
      await m.page.locator('[data-testid="fim-issue"]').waitFor({ timeout: 10000 })
      const calls = await log(m)
      assert.equal(calls.filter(r => r.url === '/projects/open-recent').length, 0)
      assert.equal(calls.filter(r => r.url === '/projects/image-producer/workflow-submit').length, 1)
      assert.equal(await m.page.locator('[data-testid="project-start"][data-decided="false"]').count(), 0)
    } finally { await m.close() }
  })

  await check('when an opening answers that the Image state is down, the call is not sent again and nothing more is opened', async () => {
    const host = fakeRest(path => (path === '/projects/open-recent'
      ? { ...opened(PID), modules: { image: { state: 'unavailable', code: 'image_film_unavailable', message: 'Image and Film state is unavailable' } } }
      : refused('image_film_unavailable')))
    const rest = hooks.withProjectReopen(host.raw, shownAs(PID))
    for (let i = 0; i < 3; i += 1) assert.deepEqual(await rest('/c', { method: 'POST', body: { owner_scope: OWNER } }), refused('image_film_unavailable'))
    assert.equal(host.opens().length, 1)
    assert.equal(host.calls.filter(c => c.path === '/c').length, 3)
  })

  await check('calls refused at the same time share one opening, and each goes again once', async () => {
    let open = false
    const host = fakeRest(path => {
      if (path === '/projects/open-recent') { open = true; return opened(PID) }
      return open ? { ok: path } : (path === '/a' ? refusedThrown('project_not_open') : refused(path === '/b' ? 'project_unavailable' : 'image_film_unavailable'))
    })
    const rest = hooks.withProjectReopen(host.raw, shownAs(PID))
    const answers = await Promise.all(['/a', '/b', '/c'].map(path => rest(path, { method: 'POST', body: { owner_scope: OWNER, operation_id: 'imgop_' + path.slice(1).repeat(32) } })))
    assert.deepEqual(answers, [{ ok: '/a' }, { ok: '/b' }, { ok: '/c' }])
    assert.equal(host.opens().length, 1)
    for (const path of ['/a', '/b', '/c']) {
      const sent = host.calls.filter(c => c.path === path)
      assert.equal(sent.length, 2)
      assert.deepEqual(sent[1].body, sent[0].body)
    }
  })

  await check('no loop: a backend that keeps refusing gets one opening and each call twice, then the refusal', async () => {
    const host = fakeRest(path => (path === '/projects/open-recent' ? opened(PID) : refused('project_unavailable')))
    const rest = hooks.withProjectReopen(host.raw, shownAs(PID))
    for (let i = 0; i < 3; i += 1) assert.deepEqual(await rest(`/status?scope=film_owner%3A${PID}`, { method: 'GET' }), refused('project_unavailable'))
    assert.equal(host.opens().length, 1)
    assert.equal(host.calls.filter(c => c.path.startsWith('/status')).length, 6)
  })

  await check('nothing is opened for another project, for loose work, for an answer that is not a refusal, or by the opening routes', async () => {
    const host = fakeRest(path => (path === '/projects/open-recent' ? opened(PID) : path === '/ok' ? { ok: true } : refused('project_not_open')))
    const rest = hooks.withProjectReopen(host.raw, shownAs(PID))
    assert.deepEqual(await rest('/x', { method: 'POST', body: { owner_scope: 'film_owner:' + OTHER } }), refused('project_not_open'))
    assert.deepEqual(await rest('/x', { method: 'POST', body: { owner_scope: 'film_owner:scratch' } }), refused('project_not_open'))
    assert.deepEqual(await rest('/ok', { method: 'POST', body: { owner_scope: OWNER, operation_id: 'imgop_' + 'c'.repeat(32) } }), { ok: true })
    await rest('/projects/open', { method: 'POST', body: { project_id: PID } })
    assert.equal(host.opens().length, 0)
    assert.equal(host.calls.filter(c => c.path === '/ok').length, 1)  // an accepted call is never sent again
    const none = hooks.withProjectReopen(host.raw, shownAs(null))
    assert.deepEqual(await none('/x', { method: 'POST', body: { owner_scope: OWNER } }), refused('project_not_open'))
    assert.equal(host.opens().length, 0)
  })

  await check('after a switch or close the refused call is answered as it came and nothing is opened again', async () => {
    let shown = { projectId: PID, epoch: 1 }
    const host = fakeRest(path => {
      if (path === '/projects/open-recent') { shown = { projectId: PID, epoch: 2 }; return opened(PID) }  // switched meanwhile
      return refused('project_not_open')
    })
    const rest = hooks.withProjectReopen(host.raw, () => shown)
    assert.deepEqual(await rest('/x', { method: 'POST', body: { owner_scope: OWNER } }), refused('project_not_open'))
    assert.equal(host.calls.filter(c => c.path === '/x').length, 1)
    shown = null
    assert.deepEqual(await rest('/y', { method: 'POST', body: { project_id: PID } }), refused('project_not_open'))
    assert.equal(host.opens().length, 1)
  })
})
