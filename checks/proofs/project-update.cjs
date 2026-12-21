// node checks/proofs/project-update.cjs — real session, in-memory storage and controlled REST.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const source = file => fs.readFileSync(path.join(__dirname, '../../desktop/film-suite/src/project', file), 'utf8')
const keys = source('context/project-state-keys.js')
const session = source('session/project-session.js').replace(/^(import |export ).*$/gm, '')
const start = source('start/project-start-screen.js')
const tick = () => new Promise(setImmediate)
const project = { project_id: 'p', name: 'Film', revision: 1 }
const success = { project, shoot: { revision: 1 }, subtitle_binding: 'a'.repeat(64) }
const validation = new Error('HTTP 422: {"detail":[{"input":"PRIVATE"}]}')
function fixture() {
  const calls = [], waits = []
  let saved = JSON.stringify({ kind: 'project', project_id: 'p' })
  const storage = { getItem: () => saved, setItem: (_, value) => { saved = value }, removeItem: () => { saved = null } }
  const atom = value => ({ get: () => value, set: next => { value = next } })
  const env = {
    atom, $shootContext: atom(null), onProjectReopenFailed() {}, nextContextEpoch: () => 1,
    window: { sessionStorage: storage }, pickPaths: async () => ['/film'],
    shootWorkState: { savePending: true }, activeWorkBlocker: () => false,
    setTimeout: fn => waits.push(fn), Button: 'button', Input: 'input', Tip: 'tip', FwIcon: 'icon',
    jsx: (_, props) => props, jsxs: (_, props) => props,
    rest(route, options) {
      if (route === '/projects/recent') return Promise.resolve({ projects: [] })
      return new Promise((resolve, reject) => calls.push({ route, ...options, resolve, reject }))
    }
  }
  const api = new Function(...Object.keys(env), [
    keys.slice(keys.indexOf('const SHOOT_SESSION_STORAGE_KEY'), keys.indexOf('const projectContextKey')),
    session, start.slice(start.indexOf('const guarded ='), start.indexOf('const START_NARROW_PX')),
    `return { createProject, openDirectory, openRecent, startRestore, cancelCreateProject, setProjectName,
      state: $projectChooser.get, decision: $projectDecision, form: () => CreateStep({ chooser: $projectChooser.get() }) }`
  ].join('\n'))(...Object.values(env))
  return { ...api, calls, waits, work: env.shootWorkState, context: env.$shootContext,
    async select() { await api.openDirectory(true); api.setProjectName('Film') } }
}
function hint(f) {
  assert.match(f.state().hint || '', /^After a Continuo update, Hermes and the desktop app may need a restart$/)
  assert.doesNotMatch(JSON.stringify(f.state()), /PRIVATE|detail|extra_forbidden/)
}
async function opening(route, answer) {
  const f = fixture()
  assert.ok(!f.state().hint)
  if (route === 'restore') f.startRestore()
  else if (route === 'open') void f.openDirectory()
  else void f.openRecent(project)
  await tick()
  const call = f.calls[0]
  assert.equal(call.route, route === 'open' ? '/projects/open' : '/projects/open-recent')
  assert.equal(call.body.bind_subtitles, true)
  if (answer instanceof Error) call.reject(answer)
  else call.resolve(answer)
  await tick()
  assert.equal(f.calls.length, 1)
  if (answer === success) {
    assert.equal(f.context.get().subtitleBinding(), success.subtitle_binding)
    assert.ok(!f.state().hint)
  } else if (answer?.error?.code === 'project_not_found') {
    assert.equal(f.state().error, route === 'restore' ? '' : 'Project folder not found')
    assert.ok(!f.state().hint)
  } else {
    hint(f)
    if (answer?.error?.code === 'new_code') assert.equal(f.state().errorCode, 'new_code')
  }
}
async function create(answer) {
  const f = fixture()
  await f.select()
  const pending = f.createProject()
  void f.createProject()
  assert.equal(f.calls.length, 1, 'parallel create')
  const call = f.calls[0]
  assert.equal(call.route, '/projects/create')
  assert.deepEqual(call.body, { directory: '/film', name: 'Film', copy_state: null, bind_subtitles: true })
  if (answer instanceof Error) call.reject(answer)
  else call.resolve(answer)
  await pending
  if (answer === success) {
    assert.equal(f.context.get().subtitleBinding(), success.subtitle_binding)
    assert.ok(!f.state().hint)
  } else if (answer?.error?.code === 'project_exists') {
    assert.equal(f.state().error, 'A project already exists in this folder')
    assert.ok(!f.state().hint)
  } else {
    hint(f)
    assert.match(f.state().error, /^The project may already exist — you can check the selected folder$/)
    assert.equal(f.state().name, 'Film')
    void f.createProject()
    f.form().onSubmit()
    await tick()
  }
  assert.equal(f.calls.length, 1)
}
async function delayed(cancel) {
  const f = fixture()
  f.decision.set({ project })
  await f.select()
  const submit = f.form().onSubmit
  submit(); submit(); f.form().onSubmit()
  assert.equal(f.waits.length, 1, 'only one work check')
  if (cancel) { f.cancelCreateProject(); await f.select() }
  f.work.savePending = false
  f.waits.shift()(); await tick()
  assert.equal(f.calls.length, cancel ? 0 : 1)
  if (!cancel) {
    submit(); f.form().onSubmit(); await tick()
    assert.equal(f.calls.length, 1)
    f.calls[0].reject(validation); await tick()
    submit(); await tick()
    assert.equal(f.calls.length, 1)
    f.cancelCreateProject(); await f.select()
  }
  assert.ok(!f.state().hint)
  submit(); await tick()
  assert.equal(f.calls.length, cancel ? 0 : 1)
  f.form().onSubmit(); await tick()
  assert.equal(f.calls.length, cancel ? 1 : 2)
  f.calls.at(-1).resolve(success); await tick()
  assert.equal(f.decision.get().created, true)
}
async function main() {
  const unknown = [{ status: 422 }, validation, { detail: [{ type: 'extra_forbidden', input: 'PRIVATE' }] },
    { error: { code: 'new_code' } }, { error: { code: '/PRIVATE/path' } }, new Error('timeout'), null]
  for (const route of ['open', 'recent', 'restore']) {
    for (const answer of [...unknown, success, { error: { code: 'project_not_found' } }]) await opening(route, answer)
  }
  for (const answer of [...unknown, { project }, success, { error: { code: 'project_exists' } }]) await create(answer)
  await delayed(true); await delayed(false)
  const stale = fixture()
  stale.decision.set({ project })
  await stale.select()
  stale.form().onSubmit()
  stale.cancelCreateProject(); await stale.select()
  stale.work.saveIssue = true
  stale.waits.shift()(); await tick()
  assert.equal(stale.state().error, '', 'a cancelled check cannot change the new form')
  assert.equal(stale.calls.length, 0)
  const known = fixture()
  const openingKnown = known.openRecent(project)
  known.calls[0].reject(new Error('409: {"error":{"code":"project_busy","message":"PRIVATE"}}'))
  await openingKnown
  assert.equal(known.state().error, 'The project is busy in another window')
  assert.ok(!known.state().hint)
  const blocked = fixture()
  blocked.decision.set({ project })
  await blocked.select()
  blocked.form().onSubmit()
  blocked.work.saveIssue = true
  blocked.waits.shift()(); await tick()
  assert.equal(blocked.calls.length, 0)
  assert.equal(blocked.state().error, 'Finish active work before changing projects.')
  blocked.work.savePending = false
  blocked.form().onSubmit(); await tick()
  assert.equal(blocked.calls.length, 1)
  blocked.calls[0].resolve(success); await tick()
  console.log('project update: open, recent, restore, create, delayed submit and cancel OK')
}
process.exitCode = 1
main().then(() => { process.exitCode = 0 }).catch(console.error)
