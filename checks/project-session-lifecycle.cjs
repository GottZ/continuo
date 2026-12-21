'use strict'

// Behaviour check: project-session lifecycle. The pure session helpers run
// through __filmSuiteTestHooks (two independent module loads model a pane
// unmount + Desktop plugin hot-reload); reload, re-resolution, fail-closed
// re-prompt, the native directory picker and stale save responses are proven
// on the mounted pane in Chromium with a fake rest. No source text is read.

const assert = require('assert')
const { importCandidate, mount, runSuite } = require('./lib/mount.cjs')

const target = process.argv[2]
const KEY = 'hermes.film-suite.shoot-context/v1'
const projectId = 'prj_0123456789abcdef0123456789abcdef'
const plain = v => JSON.parse(JSON.stringify(v))

function fakeSessionStorage(initial = {}) {
  const values = new Map(Object.entries(initial))
  return { values, getItem: k => (values.has(k) ? values.get(k) : null), setItem: (k, v) => values.set(k, String(v)), removeItem: k => values.delete(k) }
}

const openRecentRest = new Function('url', 'opts', `
  const S = window.__state
  const P = { project_id: '${projectId}', name: 'Editorial cut', directory: 'C:\\\\Projects\\\\Editorial-cut', revision: 7, manifest: { project_id: '${projectId}', name: 'Editorial cut', revision: 7 } }
  if (url === '/projects/open-recent') return { subtitle_binding: 'a'.repeat(64), project: P, shoot: { revision: 7, state: { h3Prompt: 'restored' } } }
  if (url === '/projects/open') return { subtitle_binding: 'a'.repeat(64), project: { ...P, name: 'Picked' }, shoot: { revision: 2, state: {} } }
  if (url === '/projects/state' && opts.method === 'PUT') {
    const n = (S.puts = (S.puts || 0) + 1)
    if (S.hold) return new Promise(res => { (S.release = S.release || []).push({ revision: 100 + n, body: opts.body, resolve: r => res({ revision: r ?? 100 + n }) }) })
    return { revision: 100 + n }
  }
  if (url === '/submit') return new Promise(() => {})
`)
const failingRest = async url => (url === '/projects/open-recent' ? { error: { code: 'project_missing', message: 'Project folder is gone.' } } : url === '/submit' ? new Promise(() => {}) : undefined)
const puts = m => m.page.evaluate(() => window.__requests.filter(r => r.url === '/projects/state' && r.method === 'PUT').map(r => r.body))

void runSuite('project session lifecycle', async check => {
  const first = importCandidate(target).hooks
  const shared = fakeSessionStorage()

  await check('a fresh desktop window prompts; no-project is stored as a bare marker', () => {
    assert.strictEqual(first.readShootSession(shared), null)
    assert.deepEqual(plain(first.writeShootSession(shared, { kind: 'no-project' })), { kind: 'no-project' })
    assert.deepEqual([...shared.values], [[KEY, 'no-project']])
    assert.deepEqual(plain(first.resolveShootSession(shared)), { kind: 'no-project', project: null })
  })
  await check('a separately loaded module (unmount + hot-reload) resolves the same session without prompting', () => {
    const hotReload = importCandidate(target).hooks
    assert.notStrictEqual(hotReload, first)
    assert.deepEqual(plain(hotReload.resolveShootSession(shared)), { kind: 'no-project', project: null })
  })

  const project = { project_id: projectId, name: 'Editorial cut', directory: 'C:\\Projects\\Editorial-cut', revision: 7, manifest: { project_id: projectId, name: 'Editorial cut', revision: 7 } }
  const projectStore = fakeSessionStorage()
  await check('project persistence stores only the namespaced project id', () => {
    assert.deepEqual(plain(first.writeShootSession(projectStore, { kind: 'project', project_id: projectId })), { kind: 'project', project_id: projectId })
    assert.deepEqual([...projectStore.values], [[KEY, JSON.stringify({ kind: 'project', project_id: projectId })]])
    assert.deepEqual(plain(first.resolveShootSession(projectStore)), { kind: 'project', project_id: projectId })
  })
  await check('resolved project identity and directory are re-validated', () => {
    assert.deepEqual(plain(first.validateProjectSession(project, projectId)), project)
    assert.strictEqual(first.validateProjectSession({ ...project, project_id: 'prj_wrong' }, projectId), null)
    assert.strictEqual(first.validateProjectSession({ ...project, directory: 'not-a-local-directory' }, projectId), null)
  })
  await check('the stored id is re-resolved from open-recent and carries the shoot state', () => {
    assert.deepEqual(plain(first.resolveShootSession(projectStore, { project, shoot: { revision: 7, state: {} } })), { kind: 'project', project: { ...project, shoot: { revision: 7, state: {} } } })
  })
  await check('manifest and Shoot revisions are independent CAS domains; Shoot revision stays required and positive', () => {
    const p6 = { ...project, revision: 6, manifest: { ...project.manifest, revision: 6 } }
    assert.deepEqual(plain(first.resolveShootSession(projectStore, { project: p6, shoot: { revision: 7, state: {} } })), { kind: 'project', project: { ...p6, shoot: { revision: 7, state: {} } } })
    assert.strictEqual(first.resolveShootSession(projectStore, { project, shoot: { state: {} } }), null)
    assert.strictEqual(first.resolveShootSession(projectStore, { project, shoot: { revision: 0, state: {} } }), null)
  })
  await check('fail-closed clears the stored context so a reload re-prompts', () => {
    const failed = fakeSessionStorage({ [KEY]: JSON.stringify({ kind: 'project', project_id: projectId }) })
    assert.strictEqual(first.failClosedShootSession(failed), null)
    assert.strictEqual(failed.getItem(KEY), null)
    assert.strictEqual(first.resolveShootSession(failed), null)
  })

  // ---- mounted: reload with a stored project re-resolves it ---------------
  {
    const m = await mount(target, { classic: true, session: JSON.stringify({ kind: 'project', project_id: projectId }), seed: { console: { selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-t2v', queueSchemaVersion: 2 } }, rest: openRecentRest })
    try {
      await m.page.waitForFunction(() => /Project: Editorial cut/.test(document.body.innerText), null, { timeout: 10000 })
      await check('reload re-resolves the stored project via /projects/open-recent without prompting', async () => {
        const reqs = await m.sentRequests()
        assert.deepEqual(reqs.find(r => r.url === '/projects/open-recent').body, { bind_subtitles: true, project_id: projectId })
        assert.equal(await m.page.locator('[data-testid="project-start"]').count(), 0, 'no start screen') // start screen (was the "Choose a project" dialog title)
      })
      await check('the first save after reload carries the re-resolved Shoot revision', async () => {
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/projects/state' && r.method === 'PUT'), null, { timeout: 10000 })
        const [put] = await puts(m)
        assert.equal(put.expected_revision, 7)
        assert.equal(put.state.h3Prompt, 'restored')
      })
      await check('a stale out-of-order save response never regresses the revision', async () => {
        // Lane p8-vid item 1 (VID-107, charter video 13) replaced two saves in flight with one: a change made while a
        // save runs saves after it, on the revision that save returned. A late answer still never lowers the revision.
        await m.page.waitForTimeout(600)
        await m.page.evaluate(() => { window.__state.hold = true; window.__state.release = [] })
        const ta = m.page.locator('textarea').first()
        const held = n => m.page.waitForFunction(n => window.__state.release.length >= n, n, { timeout: 10000 })
        await ta.fill('one')
        await held(1)
        await ta.fill('two')
        await ta.fill('three')
        // Exactly one save in flight while the first is held; release it with its revision.
        const first = await m.page.evaluate(() => { const [a] = window.__state.release; return { n: window.__state.release.length, revision: a.revision, expected: a.body.expected_revision } })
        assert.equal(first.n, 1, 'one save in flight')
        await m.page.evaluate(() => window.__state.release[0].resolve())
        await held(2)
        const second = await m.page.evaluate(() => { const r = window.__state.release; return { n: r.length, revision: r[1].revision, expected: r[1].body.expected_revision, prompt: r[1].body.state.h3Prompt } })
        assert.equal(second.n, 2, 'the waiting change is the only next save')
        assert.equal(second.expected, first.revision, 'the next save carries the revision the first returned')
        assert.equal(second.prompt, 'three', 'the newest waiting change replaces the older one')
        // A late answer lower than the newest revision seen (out of order): the following save stays on the max.
        await ta.fill('four')
        const stale = first.revision - 50
        await m.page.evaluate(r => window.__state.release[1].resolve(r), stale)
        await held(3)
        const third = await m.page.evaluate(() => { const r = window.__state.release[2]; return { expected: r.body.expected_revision, prompt: r.body.state.h3Prompt } })
        assert.ok(stale < first.revision && first.revision > first.expected)
        assert.equal(third.expected, first.revision, `the newest revision wins over the late stale one (${stale})`)
        assert.equal(third.prompt, 'four')
        await m.page.evaluate(() => { window.__state.hold = false; window.__state.release[2].resolve() })
      })
      await check('no runtime errors (reload)', () => assert.deepEqual(m.errors, []))
    } finally { await m.close() }
  }

  // ---- mounted: reload failure re-prompts ----------------------------------
  {
    const m = await mount(target, { classic: true, session: JSON.stringify({ kind: 'project', project_id: projectId }), seed: { console: {} }, rest: failingRest })
    try {
      await check('a failed re-resolution fails closed: chooser shown and stored context cleared', async () => {
        await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="project-start"]')), null, { timeout: 10000 }) // start screen (was the "Choose a project" dialog title)
        assert.strictEqual(await m.page.evaluate(k => sessionStorage.getItem(k), KEY), null)
        const labels = await m.page.evaluate(() => [...document.querySelectorAll('button')].map(b => b.textContent.trim()))
        assert.ok(labels.includes('Continue without a project') || await m.page.locator('[data-testid="project-loose"]').count() === 1) // B-S1: the Loose work tile (was the button)
        assert.ok(labels.includes('Open folder…')) // suite project dialog label (was Open Project)
      })
      await check('Open Project asks the desktop for a directory picker', async () => {
        await m.page.evaluate(() => { window.__pickerArgs = []; window.hermesDesktop.selectPaths = async opts => { window.__pickerArgs.push(opts); return [] } })
        await m.page.getByRole('button', { name: 'Open folder…', exact: true }).click() // dialog label (was Open Project)
        await m.page.waitForFunction(() => window.__pickerArgs.length === 1)
        const [opts] = await m.page.evaluate(() => window.__pickerArgs)
        assert.equal(opts.directories, true)
      })
      await check('Continue without a project stores the no-project marker for later reloads', async () => {
        await m.page.locator('[data-testid="project-loose"]').or(m.page.getByRole('button', { name: 'Continue without a project', exact: true })).click()
        await m.page.waitForFunction(k => sessionStorage.getItem(k) === 'no-project', KEY)
      })
    } finally { await m.close() }
  }
  {
    const m = await mount(target, { classic: true, session: 'no-project', seed: { console: {} } })
    try {
      await check('a stored no-project session does not prompt again on reload', async () => {
        await m.page.waitForSelector('textarea', { timeout: 10000 })
        assert.equal(await m.page.locator('[data-testid="project-start"]').count(), 0, 'no start screen') // start screen (was the "Choose a project" dialog title)
        assert.ok(!(await m.sentRequests()).some(r => r.url.startsWith('/projects/open')))
      })
    } finally { await m.close() }
  }
})
