// node checks/proofs/subtitle-opening.cjs — no browser, storage or backend.
// Exercise the real chooser and subtitle hook. Hold the *answer* to a saved
// edit, not its request. No render is allowed between switching and release.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const source = file => fs.readFileSync(path.join(__dirname, '../../desktop/film-suite/src', file), 'utf8')
const atom = value => ({ get: () => value, set: next => { value = next } })
const project = { project_id: 'prj_' + 'a'.repeat(32) }
const token = 'a'.repeat(64), other = 'b'.repeat(64)
const answer = revision => ({ ok: true, timeline_id: 't', revision, track: {}, cues: [] })
function fixture(recover = false) {
  const calls = [], jobs = [], updates = []
  let denied = false
  const reads = [], refetches = [], writes = [], opens = [], frames = []
  let memo, active, cleanup, options, snapshot, epoch = 0
  const env = {
    atom, useValue: store => store.get(), $shootContext: atom(null), onProjectReopenFailed() {},
    shootSessionStorage: () => ({}), writeShootSession() {}, resolveShootSession: (_, p) => p ? { kind: 'project', project: p.project } : { kind: 'project', project_id: project.project_id },
    nextContextEpoch: () => ++epoch, SHOOT_CONTEXT_PROJECT: 'project', pickPaths: async () => ['copy'],
    usePollInterval: () => null, ID: 'test', usePluginEvent() {}, useState: v => [v, next => updates.push(next)],
    putFrameJob: job => jobs.push(job),
    useQuery: config => { options = config; return { data: snapshot, refetch() { refetches.push(true) } } },
    useMemo(make, [key]) {
      if (memo?.key !== key) memo = { key, lane: make() }
      return memo.lane
    },
    useLayoutEffect(fn, [lane]) {
      if (active !== lane) { cleanup?.(); cleanup = fn(); active = lane }
    },
    musicProjectRef: p => ({ project_id: p.project_id }),
    rest(route, { body }) {
      if (route.endsWith('/read')) {
        reads.push(body)
        if (denied === 'throw') throw new Error('409: {"error":{"code":"subtitle_binding_changed"}}')
        return Promise.resolve(denied ? { error: { code: 'subtitle_binding_changed' } } : answer(9))
      }
      if (route.endsWith('/frame')) { frames.push(body); return Promise.resolve({ ok: true, png_base64: 'AA==' }) }
      return new Promise((resolve, reject) => {
        if (route.includes('/transcribe')) calls.push({ route, body, resolve, reject })
        else if (route.endsWith('/apply')) writes.push({ body, resolve })
        else opens.push({ route, body, resolve })
      })
    }
  }
  if (recover) {
    const { withProjectReopen, shownProjectOf } = new Function(
      source('shared/api/project-reopen.js').replace(/^export .*$/gm, '') + '\nreturn { withProjectReopen, shownProjectOf }')()
    env.rest = withProjectReopen(env.rest, () => shownProjectOf(env.$shootContext.get()))
  }
  const modules = ['project/session/project-session.js', 'timeline/subtitles/subtitles-source.js']
    .map(file => source(file).replace(/^(import |export ).*$/gm, '')).join('\n')
  const api = new Function(...Object.keys(env), modules + `
    return { startRestore, commitDecision, openDirectory, openRecent, createProject, patchChooser, applyProjectName,
      useSubtitles, subtitleFrame }`)(...Object.values(env))
  api.commitDecision({ kind: 'project', project }, token)
  function render(revision, timelineId = 't') {
    snapshot = { revision, timelineId, cues: [] }
    const view = api.useSubtitles(env.$shootContext.get().project, timelineId, true)
    return { ...view, read: options.queryFn, key: options.queryKey, edit: () => view.apply([{ op: 'set_track', style: { size: 7 } }], 'Style') }
  }
  return { ...api, calls, jobs, updates, render, reads, refetches, refuseRead(mode) { denied = mode }, writes, opens, frames, context: env.$shootContext }
}
// A copy can own the same ID before its chooser answer changes the visible context.
async function recovery(when) {
  const f = fixture(true), save = f.render(9).edit()
  assert.equal(f.writes.length, 1)
  const refuse = () => f.writes[0].resolve({ error: { code: 'project_unavailable' } })
  const turn = () => new Promise(setImmediate)
  if (when === 'pending') {
    const opening = f.openDirectory(); await turn()
    assert.equal(f.opens[0].route, '/projects/open')
    refuse(); await turn()
    assert.equal(f.opens.length, 1, 'recovery started during explicit open')
    assert.equal(await save, null)
    f.opens[0].resolve({ kind: 'project', project, subtitle_binding: other }); await opening
    return
  }
  refuse(); await turn()
  assert.equal(f.opens[0].route, '/projects/open-recent')
  const opening = when === 'recovering' ? f.openDirectory() : null
  await turn()
  if (opening) assert.equal(f.opens[1].route, '/projects/open')
  f.opens[0].resolve({ project, subtitle_binding: other }); await turn()
  if (opening) {
    assert.equal(f.writes.length, 1, 'recovery resent a write while switching folders')
    assert.equal(await save, null)
    f.opens[1].resolve({ kind: 'project', project, subtitle_binding: other }); await opening
  } else {
    assert.equal(f.writes.length, 2)
    assert.equal(f.opens[0].body.bind_subtitles, true)
    assert.equal(f.writes[1].body.subtitle_binding, token)
    assert.deepEqual(f.writes[1].body, f.writes[0].body)
    f.writes[1].resolve(answer(10)); assert.equal((await save).next.revision, 10)
  }
}
async function workspaceOpening() {
  const f = fixture()
  f.commitDecision({ kind: 'no-project', project: null })
  f.context.set({ kind: 'project', project, subtitleBinding: () => token, contextEpoch: 2301 })
  const view = f.render(9), saved = view.edit()
  assert.equal(f.writes.length, 1, 'subtitles must follow the project mounted in the workspace')
  f.writes[0].resolve(answer(10)); await saved
  f.context.set({ kind: 'project', project, subtitleBinding: () => other, contextEpoch: 2302 })
  const stale = view.edit()
  assert.equal(f.writes.length, 1); assert.equal(await stale, null)
  assert.equal(f.render(9).data.revision, 9)
}
async function copiedProject() {
  const f = fixture(), a = f.render(9), saved = a.edit()
  f.writes[0].resolve(answer(10)); await saved
  f.applyProjectName(project.project_id, 'Renamed')
  assert.equal(f.render(9).data.revision, 10)
  const opening = f.openDirectory(); await Promise.resolve()
  assert.equal(f.opens[0].route, '/projects/open')
  f.opens[0].resolve({ project, subtitle_binding: other }); await opening
  const b = f.render(9)
  await a.read(); await b.read()
  assert.deepEqual(f.reads.map(r => r.subtitle_binding), [other])
  assert.equal(f.writes[0].body.subtitle_binding, token)
  assert.deepEqual([b.data.revision, JSON.stringify(a.key) !== JSON.stringify(b.key)], [9, true])
  assert.ok(!JSON.stringify(b.key).includes('copy'))
  const edit = b.edit()
  assert.equal(f.writes[1].body.subtitle_binding, other)
  assert.equal(f.writes[1].body.expected_revision, 9)
  assert.deepEqual(f.writes[1].body.project_ref, project)
  f.writes[1].resolve(answer(10)); await edit
  assert.equal(f.render(2, 'other').data.revision, 2)
}
async function delayed(route) {
  const f = fixture(), a = f.render(9), first = a.edit(), queued = a.edit()
  assert.equal(f.writes.length, 1)
  f.patchChooser({ create: { directory: 'copy' }, name: 'New' })
  const opening = route === 'open' ? f.openDirectory() : route === 'create' ? f.createProject() : f.openRecent(project)
  await Promise.resolve()
  assert.equal(f.opens[0].route, '/projects/' + route)
  assert.equal(f.opens[0].body.bind_subtitles, true)
  if (route === 'create') { f.opens[0].resolve({ error: {} }); await opening }
  f.writes[0].resolve(answer(10)); await first
  assert.equal(f.writes.length, 1, 'queued edit crossed ' + route)
  assert.equal(await queued, null)
  if (route !== 'create') { f.opens[0].resolve({ project, subtitle_binding: other }); await opening }
  const stale = a.edit()
  assert.equal(f.writes.length, 1); assert.equal(await stale, null)
  const fresh = f.render(10).edit()
  assert.equal(f.writes[1].body.subtitle_binding, route === 'create' ? token : other)
  assert.equal(f.writes.length, 2); f.writes[1].resolve(answer(11)); await fresh
}
async function frames() {
  const f = fixture()
  const draw = () => f.subtitleFrame(project, 't', 9, 'cue', null, f.render(9).scope)
  await draw(); await draw(); assert.equal(f.frames.length, 1)
  assert.ok(!('subtitle_binding' in f.frames[0]))
  f.commitDecision({ project }, other); await draw(); assert.equal(f.frames.length, 2)
}
async function bindingGuard() {
  const f = fixture(true), view = f.render(9)
  await view.read()
  assert.deepEqual(f.reads[0], { project_ref: project, timeline_id: 't', subtitle_binding: token })
  const save = view.edit(), queued = view.edit()
  assert.equal(f.writes[0].body.subtitle_binding, token)
  f.writes[0].resolve({ ok: false, reason_code: 'subtitle_binding_changed' })
  assert.deepEqual(await Promise.all([save, queued]), [null, null])
  await view.read(); await view.edit()
  assert.deepEqual([f.opens.length, f.reads.length, f.writes.length, f.refetches.length], [0, 1, 1, 0])
  assert.match(f.render(9).note.text, /reopen/i)
  for (const invalid of [undefined, 'A'.repeat(64), token.slice(1), token + '0']) {
    f.commitDecision({ kind: 'project', project }, invalid)
    const blocked = f.render(9)
    await blocked.read(); await blocked.edit()
    assert.deepEqual([f.reads.length, f.writes.length], [1, 1])
  }
}
async function readRefused(mode = true) {
  const f = fixture(), view = f.render(9)
  f.refuseRead(mode)
  assert.equal(await view.read(), null)
  assert.match(f.render(9).note.text, /reopen/i)
  await view.read(); await view.edit()
  assert.deepEqual([f.reads.length, f.writes.length], [1, 0])
}
async function createAndRestore() {
  for (const restore of [true, false]) {
    const f = fixture()
    f.patchChooser({ create: { directory: 'copy' }, name: 'New' })
    const pending = restore ? f.startRestore() : f.createProject()
    const request = f.opens[0]
    assert.equal(request.route, restore ? '/projects/open-recent' : '/projects/create')
    assert.equal(request.body.bind_subtitles, true)
    request.resolve({ project, subtitle_binding: other }); await pending
    const view = f.render(9)
    await view.read(); await view.read()
    assert.deepEqual(f.reads.map(r => r.subtitle_binding), [other, other])
    assert.ok(!JSON.stringify([view.key, view.scope, f.context.get()]).includes(other))
  }
}
// Render the open ruler menu without a DOM. Keep its original click closures.
function actions(subs) {
  const element = (_, props) => props
  const env = { atom, jsx: element, jsxs: element, FwIcon: null, formatTimecode: () => '0',
    useState: () => [true, () => {}], useRef: () => ({}), useEffect() {} }
  const menu = new Function(...Object.keys(env),
    source('timeline/subtitles/subtitles-track.js').replace(/^(import |export ).*$/gm, '') + '\nreturn SubsMenu')(...Object.values(env))
  const items = menu({ subs, model: { total: 100, fps: 24, startTc: 0 }, playhead: 0 }).children[1].children
  return ['add', 'create:dialogue', 'create:all'].map(cmd => items.find(i => i['data-cmd'] === cmd))
}
async function blockedActions(switching) {
  const f = fixture(), view = f.render(9), held = actions(view)
  assert.ok(held.every(i => !i['aria-disabled']))
  if (switching) { void f.openDirectory(); await Promise.resolve() }
  else { f.refuseRead(true); await view.read() }
  const disabled = actions(f.render(9))
  assert.ok(disabled.every(i => i['aria-disabled'] === 'true'), 'all subtitle writes disabled')
  for (const i of [...held, ...disabled]) i.onClick()
  void view.transcribe()
  assert.deepEqual([f.calls.length, f.jobs.length, f.writes.length], [0, 0, 0])
}
async function transcription(poll, reply, stale = false) {
  const f = fixture(), view = f.render(9), pending = view.transcribe({ source: 'all' })
  assert.deepEqual(f.calls[0].body, { project_ref: project, timeline_id: 't', subtitle_binding: token, source: 'all', wait_ms: 20000 })
  if (stale) {
    f.commitDecision({ kind: 'project', project }, other)
    if (poll) f.render(9) // start replies also exercise the gap before React commits B
    f.updates.length = 0
  }
  if (poll) {
    f.calls[0].resolve({ state: 'running', job_id: 'job' }); await Promise.resolve()
    assert.equal(f.calls[1].route, '/projects/subtitles/transcribe/status')
    assert.deepEqual(f.calls[1].body, { job_id: 'job', wait_ms: 20000 })
  }
  const call = f.calls.at(-1)
  if (reply instanceof Error) call.reject(reply); else call.resolve(reply)
  await pending
  assert.equal(f.jobs.at(-1).state, reply.state === 'done' ? 'done' : 'failed')
  assert.ok(f.jobs.at(-1).finishedAt)
  assert.equal(f.refetches.length, !stale && reply.state === 'done' ? 1 : 0)
  if (stale) {
    assert.deepEqual(f.updates, [])
    await f.render(9).read(); assert.equal(f.reads[0].subtitle_binding, other)
  } else if (reply.state !== 'done') {
    assert.match(f.render(9).note.text, /reopen/i)
    void view.transcribe(); assert.equal(f.calls.length, poll ? 2 : 1)
  }
}
const changed = 'subtitle_binding_changed'
const replies = [{ reason_code: changed }, { state: 'failed', error: { code: changed } },
  new Error('409: {"error":{"code":"subtitle_binding_changed"}}'), { state: 'done', result: { cues: 1, words: 2 } }]
process.exitCode = 1 // unresolved promises must not pass
Promise.allSettled([blockedActions(false), blockedActions(true),
  ...replies.flatMap(reply => [false, true].flatMap(poll => [transcription(poll, reply), transcription(poll, reply, true)])),
  bindingGuard(), readRefused(), readRefused('throw'), createAndRestore(), recovery('unchanged'), recovery('pending'), recovery('recovering'),
  workspaceOpening(), copiedProject(), delayed('open'), delayed('open-recent'), delayed('create'), frames()]).then(results => {
  process.exitCode = 0
  for (const r of results) if (r.status === 'rejected') { console.error(r.reason); process.exitCode = 1 }
  if (!process.exitCode) console.log('PASS: subtitle menu, transcription, binding, restore, recovery, workspace, copy, pending folder/recent, refused create, frame cache')
})
