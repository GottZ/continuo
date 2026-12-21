'use strict'

// Behaviour check: renderer project context — helpers, the pre-choice
// chooser, project create/open, guarded context changes, CAS conflicts and
// payload ownership. Runs against any candidate (plugin.js or its bundle)
// through the __filmSuiteTestHooks seam and the mounted pane in Chromium with
// a fake rest. No source text is read.

const assert = require('assert')
const { importCandidate, mount, enterShoot, runSuite } = require('./lib/mount.cjs')

const target = process.argv[2]
const { hooks } = importCandidate(target)
const fn = name => { assert.equal(typeof hooks[name], 'function', `missing exported hook: ${name}`); return hooks[name] }
const plain = value => JSON.parse(JSON.stringify(value))
const PID = 'prj_' + 'd'.repeat(32)
const H3 = { selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-t2v', h3Prompt: 'local words', queueSchemaVersion: 2 }
const buttons = m => m.page.evaluate(() => [...document.querySelectorAll('button')].map(b => ({ text: b.textContent.trim(), label: b.getAttribute('aria-label') || '', disabled: b.disabled })))
const waitText = (m, re, timeout = 8000) => m.page.waitForFunction(src => new RegExp(src).test(document.body.innerText), re.source, { timeout })

// One fake project backend for the mounted flows. window.__state.conflict
// switches /projects/state PUT to a CAS conflict.
const projectRest = new Function('url', 'opts', `
  const S = window.__state
  const body = (opts && opts.body) || {}
  const P = { project_id: '${PID}', name: 'Dock', revision: 1 }
  if (url === '/projects/recent') return { projects: [{ project_id: 'prj_' + 'e'.repeat(32), name: 'Recent One' }] }
  if (url === '/projects/open') return { subtitle_binding: 'a'.repeat(64), project: P, shoot: { revision: 3, state: { h3Prompt: 'from project', selectedProviderId: 'comfyui-local', selectedTargetId: 'minimax-h3-t2v' } } }
  if (url === '/projects/open-recent') return { subtitle_binding: 'a'.repeat(64), project: { ...P, project_id: body.project_id, name: 'Recent One' }, shoot: { revision: 2, state: {} } }
  if (url === '/projects/create') return { subtitle_binding: 'a'.repeat(64), project: { ...P, name: body.name }, shoot: { revision: 1, state: body.copy_state || {} } }
  if (url === '/projects/state' && opts.method === 'PUT') { S.puts = (S.puts || 0) + 1; return S.conflict ? { error: { code: 'project_conflict' } } : { revision: 10 + S.puts } }
  if (url === '/projects/state') return { revision: 42 }
  if (url === '/projects/metadata') return { project_id: '${PID}', revision: 2, approved_roots: body.approved_roots }
  if (url === '/submit') return new Promise(() => {})
`)

void runSuite('project-context', async check => {
  // ---- 1. project state allowlist / global UI prefs ------------------------
  await check('project state is an explicit allowlist; global UI preferences are separate', () => {
    const input = { prompt: 'p', jobs: [1], mediaView: 'grid', mediaType: 'video', mediaContinuationFilter: 'usable', receipts: [1], junk: 1 }
    const state = plain(fn('sanitizeProjectState')(input))
    assert.equal(state.prompt, 'p')
    assert.deepEqual(state.jobs, [1])
    for (const key of ['mediaView', 'mediaType', 'mediaContinuationFilter', 'receipts', 'junk']) assert.ok(!(key in state), key)
    assert.deepEqual(plain(fn('separateGlobalUiPreferences')(input)), { mediaView: 'grid', mediaType: 'video', mediaContinuationFilter: 'usable' })
    assert.deepEqual(plain(fn('sanitizeProjectState')(null)), {})
  })

  // ---- 2. pre-choice shell -------------------------------------------------
  await check('pre-choice shell permits only the recent-project read', () => {
    const shell = plain(fn('preChoiceShell')([{ name: 'r' }]))
    assert.deepEqual(shell, { kind: 'project-choice-shell', recent: [{ name: 'r' }], allowedRead: '/projects/recent', allowedAction: 'recent-read' })
    assert.deepEqual(plain(fn('preChoiceShell')('bad')).recent, [])
  })

  // ---- 3. copy setup -------------------------------------------------------
  await check('copy setup is allowlisted and drops all work state, never adds receipts', () => {
    const copy = plain(fn('copyProjectSetup')({ prompt: 'x', jobs: [1], pending: [1], outgoing: { a: 1 }, heldQueue: [1], receipts: [1], mediaView: 'grid' }))
    assert.equal(copy.prompt, 'x')
    assert.deepEqual(copy.jobs, [])
    assert.deepEqual(copy.pending, [])
    assert.equal(copy.outgoing, null)
    assert.deepEqual(copy.heldQueue, [])
    assert.ok(!('receipts' in copy))
    assert.ok(!('mediaView' in copy))
  })

  // ---- 4. context keys, epochs, active-work blocker ------------------------
  await check('context key and monotonic context epoch', () => {
    assert.equal(fn('projectContextKey')({ project_id: PID }), `project:${PID}`)
    assert.equal(fn('projectContextKey')(null), 'no-project')
    assert.equal(fn('projectContextKey')({ project_id: '  ' }), 'no-project')
    const a = fn('nextContextEpoch')(), b = fn('nextContextEpoch')()
    assert.ok(Number.isInteger(a) && a >= 1 && b === a + 1)
  })
  await check('active work blocks a context switch; a held queue alone does not', () => {
    const blocker = fn('activeWorkBlocker'), blocked = fn('contextSwitchBlocked')
    assert.equal(blocker({}), false)
    for (const work of [{ submitting: true }, { sending: true }, { outgoing: { key: 'o' } }, { pending: [{}] }, { jobs: [{ status: 'running', startedAt: Date.now() }] }]) {
      assert.equal(blocker(work), true, JSON.stringify(work))
      assert.equal(blocked(work), true, JSON.stringify(work))
    }
    assert.equal(blocker({ jobs: [{ status: 'running', startedAt: Date.now() - 365 * 24 * 3600_000 }] }), false, 'an abandoned job does not block forever')
    assert.equal(blocked({}, [{ key: 'held' }]), false, 'held queue alone does not block')
    assert.equal(blocked({ savePending: true }), true, 'waits for the debounced save')
    assert.equal(blocked({ saveIssue: true }), true, 'unresolved save issue blocks')
  })

  // ---- 5. payload ownership ------------------------------------------------
  await check('projectless payload keeps empty save_to/requested_basename for the backend default', () => {
    const payload = plain(fn('buildGenerationPayload')({ providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', clientRequestId: 'c', args: { prompt: 'p' } }, null))
    assert.equal(payload.save_to, '')
    assert.equal(payload.requested_basename, '')
    assert.deepEqual(payload.approved_roots, [])
    assert.ok(!('project_id' in payload) && !('project_ref' in payload))
  })
  await check('project payload carries a project reference and submit-time approved roots', () => {
    const payload = plain(fn('buildGenerationPayload')({ providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', clientRequestId: 'c', args: {}, saveTo: 'D:\\o', requestedBasename: 'a.mp4', approvedRoots: ['D:\\o'] }, { project_id: PID, directory: 'D:\\p' }))
    assert.equal(payload.project_id, PID)
    assert.deepEqual(payload.project_ref, { project_id: PID, directory: 'D:\\p' })
    assert.deepEqual(payload.approved_roots, ['D:\\o'])
  })
  await check('a path-free recent project omits directory instead of sending an empty string', () => {
    assert.deepEqual(plain(fn('projectRefForContext')({ project_id: PID, directory: '' })), { project_id: PID })
    assert.deepEqual(plain(fn('projectRefForContext')({ project_id: PID })), { project_id: PID })
    assert.equal(fn('projectRefForContext')(null), null)
  })

  // ---- 6. managed entries + held resume ------------------------------------
  await check('new Studio entries carry Contract 4, a stable client id, the expected project and basename', () => {
    const entry = plain(fn('managedEntryForContext')({ providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', filename: ' shot ' }, { project_id: PID }))
    assert.equal(entry.rowContract, 4)
    assert.ok(entry.clientRequestId.length >= 16)
    assert.equal(entry.expectedProjectId, PID)
    assert.equal(entry.requestedBasename, 'shot')
    const again = plain(fn('managedEntryForContext')(entry, { project_id: PID }))
    assert.equal(again.clientRequestId, entry.clientRequestId, 'stable across re-freezing')
    assert.equal(fn('managedEntryForContext')({ providerId: 'flux3-managed', mode: 'text_to_video' }, null).rowContract, undefined, 'FLUX entries stay legacy')
  })
  await check('held resume makes a separate V4 copy with a fresh client id and reports the original key', () => {
    const { copy, originalKey } = fn('resumeHeldEntry')({ key: 'held-1', providerId: 'comfyui-local', targetId: 'minimax-h3-t2v', clientRequestId: 'old-id', attempts: 3 }, null)
    assert.equal(originalKey, 'held-1')
    assert.equal(copy.rowContract, 4)
    assert.notEqual(copy.clientRequestId, 'old-id')
    assert.notEqual(copy.key, 'held-1')
    assert.equal(copy.attempts, 0)
    assert.equal(copy.expectedProjectId, null)
  })

  // ---- 7. poll / cancel bodies ---------------------------------------------
  await check('Contract-4 poll/cancel send the job project field; no-row cancel is unsupported', () => {
    const v4 = { id: 'studio:a', rowContract: 4, expectedProjectId: PID, providerId: 'comfyui-local', targetId: 'minimax-h3-t2v' }
    assert.deepEqual(plain(fn('pollRequestBody')(v4)), { id: 'studio:a', expected_project_id: PID })
    assert.deepEqual(plain(fn('cancelRequestBody')(v4)), { id: 'studio:a', expected_project_id: PID })
    assert.deepEqual(plain(fn('cancelRequestBody')({ ...v4, expectedProjectId: undefined })), { id: 'studio:a', expected_project_id: null })
    assert.deepEqual(plain(fn('cancelRequestBody')({ id: 'c3', rowContract: 3 })), { id: 'c3' })
    assert.equal(fn('cancelRequestBody')({ id: 'flux-old' }), null)
    assert.equal(fn('cancelRequestBody')({ id: '  ', rowContract: 4 }), null)
  })
  await check('restored no-row FLUX polls send exactly the id (no historical saveTo)', () => {
    assert.deepEqual(plain(fn('pollRequestBody')({ id: 'f', providerId: 'flux3-managed', restoredNoRowFlux: true, saveTo: 'D:\\old' })), { id: 'f' })
  })

  // ---- 8. mounted: pre-choice chooser is inert ------------------------------
  {
    const m = await mount(target, { classic: true, statusBar: true, seed: { console: { ...H3, jobs: [{ id: 'x', status: 'Ready' }] } }, rest: projectRest })
    try {
      await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="project-start"]'))) // start screen (was the "Choose a project" dialog title)
      await m.page.waitForTimeout(1200)
      await check('before a choice: exactly one /projects/recent read, no storage, no workspace', async () => {
        // B-S1 (w1-frame): Recent is a picture grid; each tile reads its cover with the read-only POST /media/feed
        // (one per tile scope: Recent One + Loose work). Nothing else is asked before the choice (was: only /projects/recent).
        // Changed by w39-regress: since 98c33043 ("Bootstrap verified Desktop session for agent image calls") the plugin's
        // register() sends one body-less POST /projects/image-producer/session, the host-verified Desktop bootstrap
        // (answers {ok: true}, returns no identifier, reads no project and no storage; W38Session pins "one POST on
        // mount"). It is pinned here exactly: once, POST, empty body, and still nothing else before the choice.
        // Changed by w41 (lane safe, MED-102): register() also reports the host's folder grants once, so the backend
        // stops reading a folder taken back in Hermes Settings. Pinned exactly: once, PUT, the granted paths only
        // (none here); it reads no project and no storage.
        const sent = await m.sentRequests()
        assert.deepEqual(sent.map(r => r.url).sort(), ['/media/feed', '/media/feed', '/projects/folder-grants', '/projects/image-producer/session', '/projects/recent'])
        assert.deepEqual(sent.filter(r => r.url === '/projects/folder-grants').map(r => ({ method: r.method, body: r.body })), [{ method: 'PUT', body: { granted: [] } }], 'the grant report is one PUT with the granted paths')
        assert.deepEqual(sent.filter(r => r.url === '/projects/image-producer/session').map(r => ({ method: r.method, body: r.body })), [{ method: 'POST', body: {} }], 'the session bootstrap is one body-less POST')
        assert.deepEqual(sent.filter(r => r.url === '/projects/recent').length, 1, 'exactly one /projects/recent read')
        assert.deepEqual(sent.filter(r => r.url === '/media/feed').map(r => r.body.owner_scope).sort(), ['film_owner:prj_' + 'e'.repeat(32), 'film_owner:scratch'])
        assert.deepEqual(await m.page.evaluate(() => window.__reads), [], 'Shoot storage is not read before the choice')
        assert.ok(!(await m.page.locator('textarea').count()), 'the workspace is not rendered')
      })
      await check('chooser keeps the fixed actions and lists recent projects', async () => {
        const text = (await buttons(m)).map(b => b.text)
        // Labels of the suite project dialog (was the inline Shoot chooser: Open Project / Create Project).
        // B-S1 (w1-frame): Loose work is the last Recent tile (was the button "Continue without a project").
        for (const label of ['Open folder…', 'New project…']) assert.ok(text.includes(label), label)
        assert.ok(text.some(t => t.startsWith('Recent One')), 'Recent One')
        assert.ok(text.some(t => t.startsWith('Loose work')), 'Loose work tile')
      })
      // R2 / B3 revised (w1-frame): Hermes' status bar shows no Film Suite project chip in any
      // chat any more (was: the chip read No Project and opened an SDK menu); the project lives in the suite bar.
      await check('no Film Suite project chip in the Hermes status bar', async () => {
        assert.equal(await m.page.locator('[data-statusbar^="statusBar.left"]').count(), 0)
        assert.equal(await m.page.locator('[data-testid="film-suite-context-chip"]').count(), 0)
      })
      await check('picker cancellation is a no-op', async () => {
        await m.page.evaluate(() => { window.__picked = [] })
        await m.page.getByRole('button', { name: 'Open folder…', exact: true }).click() // dialog label (was Open Project)
        await m.page.waitForTimeout(300)
        // Changed by w39-regress (98c33043, see above): the one register-time session bootstrap is the only other request; the cancelled picker adds none.
        // Changed by w41 (MED-102, see above): plus the one register-time grant report; a cancelled picker grants nothing, so no second report.
        assert.deepEqual((await m.sentRequests()).map(r => r.url).filter(u => u !== '/media/feed').sort(), ['/projects/folder-grants', '/projects/image-producer/session', '/projects/recent']) // B-S1: cover reads only (see above)
        assert.ok(await m.page.locator('[data-testid="project-start"]').count(), 'start screen still shown') // start screen (was the "Choose a project" dialog title)
      })
      await check('Create uses the native directory picker and an inline dialog with Copy current setup', async () => {
        await m.page.evaluate(() => { window.__picked = ['D:\\projects\\dock'] })
        await m.page.getByRole('button', { name: 'New project…', exact: true }).click() // dialog label (was Create Project); the name step stays in the same dialog
        await m.page.getByRole('button', { name: 'Create', exact: true }).waitFor()
        assert.ok(await m.page.getByRole('button', { name: 'Cancel', exact: true }).count())
        assert.equal(await m.page.locator('input[type="checkbox"][aria-label="Copy current setup"]').isChecked(), false)
      })
      await check('unchecked: create sends copy_state null', async () => {
        await m.page.locator('input[aria-label="Project name"], input[placeholder="Project name"]').first().fill('Dock')
        await m.page.getByRole('button', { name: 'Create', exact: true }).click()
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/projects/create'))
        const body = (await m.sentRequests()).find(r => r.url === '/projects/create').body
        assert.deepEqual(body, { bind_subtitles: true, directory: 'D:\\projects\\dock', name: 'Dock', copy_state: null })
      })
      await check('after create the start screen gives way to the work, still no status bar chip', async () => {
        await m.page.waitForFunction(() => !document.querySelector('[data-testid="project-start"]'))
        assert.equal(await m.page.locator('[data-statusbar^="statusBar.left"]').count(), 0)
      })
    } finally { await m.close() }
  }
  {
    const m = await mount(target, { classic: true, seed: { console: { ...H3, jobs: [{ id: 'x', status: 'Ready' }], mediaView: 'grid' } }, rest: projectRest })
    try {
      await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="project-start"]'))) // start screen (was the "Choose a project" dialog title)
      await check('checked: create copies only the allowlisted setup, with work state cleared', async () => {
        await m.page.evaluate(() => { window.__picked = ['D:\\projects\\dock'] })
        await m.page.getByRole('button', { name: 'New project…', exact: true }).click() // dialog label (was Create Project)
        await m.page.locator('input[aria-label="Project name"], input[placeholder="Project name"]').first().fill('Copy')
        await m.page.locator('input[type="checkbox"][aria-label="Copy current setup"]').check()
        await m.page.getByRole('button', { name: 'Create', exact: true }).click()
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/projects/create'))
        const copy = (await m.sentRequests()).find(r => r.url === '/projects/create').body.copy_state
        assert.ok(copy && typeof copy === 'object')
        assert.deepEqual(copy.jobs, [])
        assert.ok(!('mediaView' in copy) && !('receipts' in copy))
        assert.deepEqual(copy, plain(fn('copyProjectSetup')({ ...H3, jobs: [{ id: 'x', status: 'Ready' }], mediaView: 'grid' })))
      })
    } finally { await m.close() }
  }

  // ---- 9. mounted: open, save with revision, CAS conflict, guarded change --
  {
    const m = await mount(target, { classic: true, seed: { console: H3 }, rest: projectRest })
    try {
      await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="project-start"]'))) // start screen (was the "Choose a project" dialog title)
      await m.page.evaluate(() => { window.__picked = ['D:\\projects\\dock'] })
      await m.page.getByRole('button', { name: 'Open folder…', exact: true }).click() // dialog label (was Open Project)
      await waitText(m, /Project: Dock/)
      await check('native open goes through /projects/open with the picked directory', async () => {
        assert.deepEqual((await m.sentRequests()).find(r => r.url === '/projects/open').body, { bind_subtitles: true, directory: 'D:\\projects\\dock' })
      })
      await check('the workspace is remounted with the project state', async () => {
        await m.page.waitForFunction(() => document.querySelector('textarea') && document.querySelector('textarea').value === 'from project')
      })
      await check('the Shoot header shows the active project and an accessible Change project action', async () => {
        // Opening schedules one debounced save; switching is allowed once it settled.
        await m.page.waitForFunction(() => [...document.querySelectorAll('button[aria-label="Change project"]')].some(b => !b.disabled), null, { timeout: 10000 })
        const change = (await buttons(m)).find(b => b.label === 'Change project')
        assert.ok(change, 'Change project button')
        assert.equal(change.text, 'Project: Dock')
        assert.equal(change.disabled, false)
      })
      await check('project state persists through /projects/state with its revision and the allowlist', async () => {
        await m.page.locator('textarea').first().fill('edited in project')
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/projects/state' && r.method === 'PUT' && r.body.state && r.body.state.h3Prompt === 'edited in project'), null, { timeout: 10000 })
        const puts = (await m.sentRequests()).filter(r => r.url === '/projects/state' && r.method === 'PUT').map(r => r.body)
        const put = puts.at(-1)
        // CAS chain: the first write carries the opened revision, each next one the revision the backend returned.
        assert.equal(puts[0].expected_revision, 3)
        puts.slice(1).forEach((p, i) => assert.equal(p.expected_revision, 11 + i))
        assert.deepEqual(put.project_ref, { project_id: PID, directory: 'D:\\projects\\dock' })
        assert.deepEqual(Object.keys(put.state).sort(), Object.keys(plain(fn('sanitizeProjectState')(put.state))).sort())
      })
      await check('a CAS conflict is an action point: Reload and Retry, no silent overwrite', async () => {
        await m.page.evaluate(() => { window.__state.conflict = true })
        await m.page.locator('textarea').first().fill('conflicting edit')
        await waitText(m, /Project changed elsewhere\. Your local changes are kept\./, 10000)
        const puts = (await m.sentRequests()).filter(r => r.url === '/projects/state' && r.method === 'PUT').length
        await m.page.locator('textarea').first().fill('more local edits')
        await m.page.waitForTimeout(1500)
        assert.equal((await m.sentRequests()).filter(r => r.url === '/projects/state' && r.method === 'PUT').length, puts, 'background writes pause during a conflict')
        assert.ok(await m.page.getByRole('button', { name: 'Reload', exact: true }).count())
        assert.ok(await m.page.getByRole('button', { name: 'Retry', exact: true }).count())
      })
      await check('the unresolved save issue blocks changing project', async () => {
        const change = (await buttons(m)).find(b => b.label === 'Change project')
        assert.equal(change.disabled, true)
      })
      await check('Reload refreshes only the revision; Retry publishes the local state with it', async () => {
        await m.page.getByRole('button', { name: 'Reload', exact: true }).click()
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/projects/state' && r.method === 'POST'))
        assert.equal(await m.page.locator('textarea').first().inputValue(), 'more local edits')
        await m.page.evaluate(() => { window.__state.conflict = false })
        await m.page.getByRole('button', { name: 'Retry', exact: true }).click()
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/projects/state' && r.method === 'PUT' && r.body.expected_revision === 42 && r.body.state.h3Prompt === 'more local edits'))
        await m.page.waitForFunction(() => !/Project changed elsewhere/.test(document.body.innerText))
      })
      await check('active work disables Change project; the header reuses the guarded chooser', async () => {
        // PRJ-001 / VID-061 (p13-prj item 2a, supersedes w11-video M-1): in a project Video has no output folder of its
        // own; takes go to the project's output folder, so there is no Folder control and Generate needs no pick.
        assert.equal(await m.page.getByRole('button', { name: 'Folder', exact: true }).count(), 0)
        await m.page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => /^Generate/.test(b.textContent.trim()) && !b.disabled))
        await m.page.getByRole('button', { name: /^Generate/ }).first().click()
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/submit'))
        await m.page.waitForFunction(() => [...document.querySelectorAll('button[aria-label="Change project"]')].every(b => b.disabled))
        const change = (await buttons(m)).find(b => b.label === 'Change project')
        assert.equal(change.disabled, true)
      })
    } finally { await m.close() }
  }
  {
    const m = await mount(target, { classic: true, seed: { console: H3 }, rest: projectRest })
    try {
      await m.page.waitForFunction(() => Boolean(document.querySelector('[data-testid="project-start"]'))) // start screen (was the "Choose a project" dialog title)
      await m.page.locator('[data-testid="project-recent"]', { hasText: 'Recent One' }).click() // B-S1 tile (name + item line; was a button named exactly Recent One)
      await waitText(m, /Project: Recent One/)
      await check('a recent project re-resolves through /projects/open-recent', async () => {
        assert.deepEqual((await m.sentRequests()).find(r => r.url === '/projects/open-recent').body, { bind_subtitles: true, project_id: 'prj_' + 'e'.repeat(32) })
      })
      await check('Change project with no active work returns to the chooser', async () => {
        await m.page.getByRole('button', { name: 'Change project' }).click()
        await m.page.waitForSelector('[data-testid="project-start"]', { timeout: 8000 }) // start screen (was the "Choose a project" dialog title)
      })
    } finally { await m.close() }
  }

  // ---- 10. projectless save failure ----------------------------------------
  {
    const m = await mount(target, { classic: true, seed: { console: H3 } })
    try {
      await enterShoot(m)
      await check('a projectless storage failure surfaces with Retry and blocks switching', async () => {
        await m.page.evaluate(() => { window.__storageError = true })
        await m.page.locator('textarea').first().fill('cannot be stored')
        await waitText(m, /Video save failed\. Your local changes are kept\./, 10000)
        assert.ok(await m.page.getByRole('button', { name: 'Retry', exact: true }).count())
        assert.equal((await buttons(m)).find(b => b.label === 'Change project').disabled, true)
      })
      await check('projectless Retry stores the local state and clears the issue', async () => {
        await m.page.evaluate(() => { window.__storageError = false })
        await m.page.getByRole('button', { name: 'Retry', exact: true }).click()
        await m.page.waitForFunction(() => window.__storage.console && window.__storage.console.h3Prompt === 'cannot be stored')
        await m.page.waitForFunction(() => !/Video save failed/.test(document.body.innerText))
      })
      await check('project context flows have no runtime errors', () => assert.deepEqual(m.errors, []))
    } finally { await m.close() }
  }
})
