'use strict'
// Unit check (lane w20-plan2, architecture review finding 3):
// the REAL planning hooks (shot-plan-store.js, elements-ui.js useElements, previz-view.js usePreviz) bundled with esbuild,
// run over small fake React hooks and a fake REST, no browser.
// * a conflict retry never drops another writer's picture: a picture add is an op; a whole-list patch whose list changed
//   meanwhile is NOT sent again and the conflict is surfaced ($planNotice);
// * doc => changes writers (elements addPicture/addVersion, previz box writes) are derived again from the fresh read;
// * a late read of project A never shows in project B (and a late write answer of A reports project_changed);
// * an older read answered after a newer one is not shown;
// * a retryable refusal (shot_marks_unavailable) is shown in the route's words and never sent again on its own;
// * the optional marks warning lasts as long as the answers carry it and never crosses to another project.
//   node checks/plan-sync.cjs
const path = require('path')
const assert = require('assert')
const os = require('os')
const modules = require('../tools/node-packages.cjs').checkModules()
let esbuild
esbuild = require(path.join(modules, 'esbuild'))
const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'desktop/film-suite/src')
const clone = v => JSON.parse(JSON.stringify(v))

// --- fake runtime ----------------------------------------------------------------------------------------------------
const R = { rest: null, slots: [], deps: [], effects: [], cursor: 0, atoms: [] }
const fake = {
  react: { useState: init => { const i = R.cursor++; if (!(i in R.slots)) R.slots[i] = init; return [R.slots[i], v => { R.slots[i] = typeof v === 'function' ? v(R.slots[i]) : v }] },
    useRef: init => { const i = R.cursor++; if (!(i in R.slots)) R.slots[i] = { current: init }; return R.slots[i] },
    useEffect: (fn, next) => { const i = R.cursor++; if (!R.deps[i] || next.some((v, k) => v !== R.deps[i][k])) { R.deps[i] = next; R.effects.push(fn) } },
    useLayoutEffect: () => {}, useMemo: f => f(), useCallback: f => f },
  sdk: { atom: v => { const a = { v, get: () => a.v, set: x => { a.v = x } }; R.atoms.push(a); return a }, useValue: a => a.v, cn: (...a) => a.filter(Boolean).join(' ') },
}
const stub = {
  name: 'stub',
  setup(b) {
    b.onResolve({ filter: /.*/ }, a => {
      if (a.path === '@hermes/plugin-sdk') return { path: 'sdk', namespace: 'stub' }
      if (a.path === 'react/jsx-runtime') return { path: 'jsx', namespace: 'stub' }
      if (/shared\/util\/react\.js$/.test(a.path)) return { path: 'react', namespace: 'stub' }
      if (/shared\/api\/runtime\.js$/.test(a.path)) return { path: 'runtime', namespace: 'stub' }
      if (/shared\/api\/plugin-events\.js$/.test(a.path)) return { path: 'events', namespace: 'stub' }
      if (a.path.startsWith('.') && /plan-sync|shot-plan-store|elements-ui|previz-view/.test(a.path)) return null
      if (a.path.startsWith('.') || a.path === 'three') return { path: a.path, namespace: 'stub' }
      return null
    })
    b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ loader: 'js', contents: {
      sdk: 'module.exports = globalThis.__fake.sdk', react: 'module.exports = globalThis.__fake.react', jsx: 'module.exports = { jsx: (t, p) => ({ t, p }), jsxs: (t, p) => ({ t, p }), Fragment: "f" }',
      runtime: 'module.exports = { rest: (...a) => globalThis.__fake.rest(...a) }', events: 'module.exports = { usePluginEvent: () => {} }' }[a.path]
      || 'module.exports = new Proxy({}, { get: (_t, k) => (k === "__esModule" ? false : function stub() { return null }) })' }))
  },
}
globalThis.__fake = { ...fake, rest: (...a) => R.rest(...a) }
const entry = `export { useShotPlan } from './planning/shot-plan-store.js'; export { useElements } from './planning/elements-ui.js'; export { usePreviz } from './planning/previz-view.js'; export { $planNotice } from './planning/plan-sync.js'`
let useShotPlan, useElements, usePreviz, $planNotice

function harness(hook, rest) {
  const slots = [], deps = [], effects = []
  return {
    render(...args) {
      Object.assign(R, { rest, slots, deps, effects, cursor: 0 })
      const out = hook(...args)
      while (effects.length) effects.shift()()
      return out
    },
    slots,
  }
}
const tick = () => new Promise(r => setImmediate(r))
let n = 0
const ok = (cond, what) => { assert.ok(cond, what); n++; console.log('ok:', what) }

;(async () => {
  const built = await esbuild.build({ stdin: { contents: entry, resolveDir: SRC, loader: 'js' }, bundle: true, write: false, format: 'cjs', platform: 'node', plugins: [stub], logLevel: 'silent' })
  const m = { exports: {} }
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(m, m.exports, require)
  ;({ useShotPlan, useElements, usePreviz, $planNotice } = m.exports)
  // 1. picture add after a conflict keeps the other writer's picture (server applies ops as the backend does)
  let disk = { ok: true, revision: 1, shots: { 'sh-11111111': { pictures: [{ item: 'A', role: null }] } }, board_order: {} }
  const sent = []
  const server = async (url, { body }) => {
    if (url.endsWith('/read')) return clone(disk)
    sent.push(clone(body))
    if (body.expected_revision !== disk.revision) return { ok: false, reason_code: 'plan_conflict', revision: disk.revision }
    const c = body.changes[0]
    const pics = c.pictures ? c.pictures : [...disk.shots['sh-11111111'].pictures]
    for (const op of c.pictures_ops || []) if (op.op === 'add' && !pics.some(p => p.item === op.item)) pics.push({ item: op.item, role: op.role || null })
    disk = { ...disk, revision: disk.revision + 1, shots: { 'sh-11111111': { pictures: pics } } }
    return clone(disk)
  }
  let h = harness(useShotPlan, server)
  let hook = h.render({ project_id: 'prjA' }, true); await tick()
  disk = { ...disk, revision: 2, shots: { 'sh-11111111': { pictures: [{ item: 'A', role: null }, { item: 'B', role: null }] } } }
  const added = await hook.write([{ shot: 'sh-11111111', pictures_ops: [{ op: 'add', item: 'C' }] }])
  ok(added.ok && JSON.stringify(disk.shots['sh-11111111'].pictures.map(p => p.item)) === '["A","B","C"]', 'a picture op retried after plan_conflict keeps the other writer\'s picture (A, B, C)')

  // 2. a whole-list patch whose list changed meanwhile is not sent again; the conflict is surfaced
  disk = { ok: true, revision: 1, shots: { 'sh-11111111': { pictures: [{ item: 'A', role: null }] } }, board_order: {} }
  sent.length = 0
  h = harness(useShotPlan, server); hook = h.render({ project_id: 'prjA' }, true); await tick()
  disk = { ...disk, revision: 2, shots: { 'sh-11111111': { pictures: [{ item: 'A', role: null }, { item: 'B', role: null }] } } }
  const blind = await hook.write([{ shot: 'sh-11111111', pictures: [{ item: 'A', role: null }, { item: 'C', role: null }] }])
  ok(blind.ok === false && blind.conflict && sent.length === 1 && disk.revision === 2, 'a whole-list patch over a changed list is not re-sent (one attempt, disk unchanged)')
  ok(/Changed elsewhere/.test($planNotice.get()) && JSON.stringify(disk.shots['sh-11111111'].pictures.map(p => p.item)) === '["A","B"]', 'the conflict is surfaced ($planNotice) and B stays')
  // ...while a details patch on an unrelated field is sent again
  disk = { ok: true, revision: 5, shots: { 'sh-11111111': { details: { size: 'WS' }, pictures: [] } }, board_order: {} }
  const srv2 = async (url, { body }) => {
    if (url.endsWith('/read')) return clone(disk)
    if (body.expected_revision !== disk.revision) return { ok: false, reason_code: 'plan_conflict', revision: disk.revision }
    disk = { ...disk, revision: disk.revision + 1, shots: { 'sh-11111111': { ...disk.shots['sh-11111111'], details: { ...disk.shots['sh-11111111'].details, ...body.changes[0].details } } } }
    return clone(disk)
  }
  h = harness(useShotPlan, srv2); hook = h.render({ project_id: 'prjA' }, true); await tick()
  disk = { ...disk, revision: 6, shots: { 'sh-11111111': { details: { size: 'WS', angle: 'low' }, pictures: [] } } }
  const det = await hook.write([{ shot: 'sh-11111111', details: { lens: 85 } }])
  ok(det.ok && disk.shots['sh-11111111'].details.angle === 'low' && disk.shots['sh-11111111'].details.lens === 85, 'a details patch on another key is sent again and both survive')

  // 3. late read of project A never shows in project B; a late write of A answers project_changed
  const waiting = {}
  h = harness(useShotPlan, (url, { body }) => new Promise(resolve => { (waiting[body.project_ref.project_id] = waiting[body.project_ref.project_id] || []).push(resolve) }))
  hook = h.render({ project_id: 'prjA' }, true)
  const lateWrite = hook.write([{ shot: 'sh-11111111', details: { size: 'CU' } }])
  hook = h.render({ project_id: 'prjB' }, true)
  waiting.prjB[0]({ ok: true, revision: 1, shots: { B: {} }, board_order: {} }); await tick()
  waiting.prjA[0]({ ok: true, revision: 9, shots: { A: {} }, board_order: {} }); await tick()
  waiting.prjA[1]({ ok: true, revision: 10, shots: { A: {} }, board_order: {} }); await tick()
  const shown = h.slots[0]
  ok(shown.revision === 1 && JSON.stringify(Object.keys(shown.shots)) === '["B"]' && h.slots[1].current.revision === 1, 'a late project-A read does not replace project B')
  ok((await lateWrite).reason_code === 'project_changed', 'a late project-A write answer reports project_changed and is not shown')

  // 4. an older read answered after a newer one is not shown
  const q = []
  h = harness(useShotPlan, () => new Promise(resolve => q.push(resolve)))
  hook = h.render({ project_id: 'prjA' }, false)
  const r1 = hook.read(), r2 = hook.read()
  q[1]({ ok: true, revision: 7, shots: {}, board_order: {} }); await r2
  q[0]({ ok: true, revision: 6, shots: {}, board_order: {} }); await r1
  ok(h.slots[0].revision === 7, 'an older read answered late does not replace a newer one')

  // 5. elements: addPicture is derived from the fresh read after elements_conflict (another writer's picture stays)
  let edoc = { ok: true, revision: 1, elements: [{ id: 'el-0000000a', key: 'mara', name: 'MARA', kind: 'character', versions: [{ id: 'v-0000000a', name: '', pictures: ['A'] }] }] }
  const esrv = async (url, { body }) => {
    if (url.endsWith('/read')) return clone(edoc)
    if (body.expected_revision !== edoc.revision) return { ok: false, reason_code: 'elements_conflict', revision: edoc.revision }
    edoc = { ...edoc, revision: edoc.revision + 1, elements: edoc.elements.map(e => (e.id === body.changes[0].id ? { ...e, versions: body.changes[0].versions } : e)) }
    return clone(edoc)
  }
  h = harness(useElements, esrv); hook = h.render({ project_id: 'prjA' }, true); await tick()
  edoc = { ...edoc, revision: 2, elements: [{ ...edoc.elements[0], versions: [{ id: 'v-0000000a', name: '', pictures: ['A', 'B'] }] }] }
  const ep = await hook.addPicture('mara', 'v-0000000a', 'C')
  ok(ep.ok && JSON.stringify(edoc.elements[0].versions[0].pictures) === '["A","B","C"]', 'elements addPicture after a conflict keeps the other writer\'s picture')
  edoc = { ...edoc, revision: 4, elements: [{ ...edoc.elements[0], versions: [...edoc.elements[0].versions, { id: 'v-0000000b', name: 'Wet', pictures: [] }] }] }
  const ev = await hook.addVersion('mara')
  ok(ev.ok && edoc.elements[0].versions.length === 3 && edoc.elements[0].versions[1].name === 'Wet', 'elements addVersion after a conflict keeps the other writer\'s version')
  // a fixed change over an element that changed meanwhile is surfaced, not re-sent
  edoc = { ...edoc, revision: 9, elements: [{ ...edoc.elements[0], name: 'MARA K' }] }
  const fixed = await hook.write([{ id: 'el-0000000a', versions: [{ id: 'v-0000000a', name: '', pictures: [] }] }])
  ok(fixed.ok === false && fixed.conflict && edoc.revision === 9 && edoc.elements[0].versions.length === 3, 'a fixed element change over a changed element is surfaced, nothing re-sent')
  edoc = { ...edoc, revision: 11, elements: [...edoc.elements, { id: 'el-0000000b', key: 'lamp', name: 'LAMP', kind: 'prop', versions: [{ id: 'v-0000000c', name: '', pictures: [] }] }] }
  const other = await hook.write([{ id: 'el-0000000a', versions: edoc.elements[0].versions.map(v => ({ ...v, name: v.name || 'Dry' })) }])
  ok(other.ok && edoc.elements.length === 2 && edoc.elements[0].versions[0].name === 'Dry', 'a fixed change is re-sent when only other elements changed')

  // 7. A picture change the route refuses while the Media shot marks cannot be read (shot_marks_unavailable,
  //    retryable) reaches the artist in the route's words ($planNotice), is sent once (no retry of its own), shows nothing
  //    as saved; a stale one answers plan_conflict first, is sent once more after the fresh read and then says the same;
  //    a later saved change clears the notice.
  const SAID = 'The Media shot marks could not be read, so this picture change could come undone later; nothing was saved.'
  let pdoc = { ok: true, revision: 3, shots: { 'sh-11111111': { pictures: [{ item: 'A', role: 'storyboard' }] } }, board_order: {} }
  let unreadable = true
  const psent = []
  const psrv = async (url, { body }) => {
    if (url.endsWith('/read')) return clone(pdoc)
    psent.push(clone(body))
    if (body.expected_revision !== pdoc.revision) return { ok: false, reason_code: 'plan_conflict', message: 'The plan changed meanwhile.', revision: pdoc.revision }
    if (unreadable && body.changes.some(c => 'pictures' in c || 'pictures_ops' in c)) return { ok: false, reason_code: 'shot_marks_unavailable', retryable: true, revision: pdoc.revision, message: SAID }
    pdoc = { ...pdoc, revision: pdoc.revision + 1, shots: { 'sh-11111111': { pictures: [] } } }
    return clone(pdoc)
  }
  $planNotice.set('')
  h = harness(useShotPlan, psrv); hook = h.render({ project_id: 'prjA' }, true); await tick()
  const off = [{ shot: 'sh-11111111', pictures_ops: [{ op: 'remove', item: 'A' }] }]
  const refused = await hook.write(off)
  ok(refused.ok === false && refused.reason_code === 'shot_marks_unavailable' && psent.length === 1 && h.slots[0].revision === 3 &&
    h.slots[0].shots['sh-11111111'].pictures.length === 1, 'a picture change refused while the marks cannot be read is sent once and nothing shows as saved')
  ok($planNotice.get() === SAID, 'the refusal reaches the artist in the route\'s words ($planNotice)')
  pdoc = { ...pdoc, revision: 4 }
  psent.length = 0
  const stale = await hook.write(off)
  ok(stale.reason_code === 'shot_marks_unavailable' && JSON.stringify(psent.map(b => b.expected_revision)) === '[3,4]' && $planNotice.get() === SAID && pdoc.revision === 4,
    'a stale picture change answers plan_conflict first, is sent once more after the fresh read, then says the marks reason')
  unreadable = false
  const retried = await hook.write(off)
  ok(retried.ok && pdoc.revision === 5 && $planNotice.get() === '' && h.slots[0].shots['sh-11111111'].pictures.length === 0, 'the retry once the marks read again is saved and the notice goes')

  // 8. The optional warning (marks unreadable) is part of the answer shown: it stays through a saved
  //    write whose answer still carries it, goes with the first answer without it, and never carries over to another
  //    project, not even through a late answer of the first one.
  const WARNING = { code: 'shot_marks_unavailable', message: 'The Media shot marks could not be read, so pictures marked for a shot in Media may be missing here.' }
  let wdoc = { ok: true, revision: 1, shots: {}, board_order: {}, warning: WARNING }
  const wsrv = async (url, { body }) => (url.endsWith('/read') ? clone(wdoc) : (wdoc = { ...wdoc, revision: wdoc.revision + 1, shots: { 'sh-11111111': { details: body.changes[0].details } } }, clone(wdoc)))
  h = harness(useShotPlan, wsrv); hook = h.render({ project_id: 'prjA' }, true); await tick()
  ok(JSON.stringify(h.slots[0].warning) === JSON.stringify(WARNING), 'a read with the warning shows it')
  const saved = await hook.write([{ shot: 'sh-11111111', details: { size: 'CU' } }])
  ok(saved.ok && JSON.stringify(h.slots[0].warning) === JSON.stringify(WARNING), 'a saved write whose answer still carries it keeps it')
  wdoc = { ...wdoc }; delete wdoc.warning
  await hook.read()
  ok(h.slots[0].warning === undefined && h.slots[0].revision === 2, 'the first answer without it clears it (recovery)')
  const held = []
  h = harness(useShotPlan, (url, { body }) => new Promise(resolve => held.push([body.project_ref.project_id, resolve])))
  h.render({ project_id: 'prjA' }, true)
  h.render({ project_id: 'prjB' }, true)
  held.find(x => x[0] === 'prjB')[1]({ ok: true, revision: 1, shots: {}, board_order: {} }); await tick()
  held.find(x => x[0] === 'prjA')[1]({ ok: true, revision: 4, shots: { A: { pictures: [{ item: 'A' }] } }, board_order: {}, warning: WARNING }); await tick()
  ok(h.slots[0].warning === undefined && JSON.stringify(Object.keys(h.slots[0].shots)) === '[]', 'another project never shows the first project\'s warning or picture, not even from a late answer')

  // 6. previz: a late read of scene/project A is dropped after switching
  const pq = {}
  h = harness(usePreviz, (url, { body }) => new Promise(resolve => { pq[body.project_ref.project_id + body.scene] = resolve }))
  h.render({ project_id: 'prjA' }, 's-0000000a', true)
  h.render({ project_id: 'prjB' }, 's-0000000b', true)
  pq['prjBs-0000000b']({ ok: true, revision: 3, scenes: { 's-0000000b': {} } }); await tick()
  pq['prjAs-0000000a']({ ok: true, revision: 8, scenes: { 's-0000000a': {} } }); await tick()
  ok(h.slots[0].revision === 3 && Object.keys(h.slots[0].scenes)[0] === 's-0000000b', 'a late previz read of project A / scene A does not replace project B')
  console.log(`plan-sync: ${n} checks passed`)
})().catch(e => { console.error(e); process.exitCode = 1 })
