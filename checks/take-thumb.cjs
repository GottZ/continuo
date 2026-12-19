'use strict'
// Thumbnail cache, the page side: a take tile (Media grid, Video take list, planning boards: mediaThumbQuery) asks the
// backend's kept preview first (POST /media/feed/thumb) and reads nothing else when it answers; without one (an
// older backend, a preview that could not be made, an item of another scope) the tile reads the take its old way
// (/media/feed/poster for a clip, the picture route for a picture), so a tile never shows less than before. A backend
// that does not know the route is not asked again for a while; a refusal of one item does not switch it off.
// Runs the real modules (esbuild bundle of src/); only the REST door shared/api/runtime.js, React and the SDK are
// stand-ins.
// usage: node checks/take-thumb.cjs [src dir]   (the gate passes plugin.js, which is not a directory: default src)
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const NM = require('../tools/node-packages.cjs').checkModules()
const esbuild = require(path.join(NM, 'esbuild'))
const ARG = process.argv[2] && fs.existsSync(process.argv[2]) && fs.statSync(process.argv[2]).isDirectory() ? process.argv[2] : null
const SRC = path.resolve(ARG || path.join(__dirname, '..', 'desktop', 'film-suite', 'src'))

// Every name shared/api/runtime.js exports; only rest answers (globalThis.__rest), the host doors are closed.
const RUNTIME = [
  'export const rest = (...a) => globalThis.__rest(...a)',
  'export const store = { get: (k, f) => f, set: () => {}, remove: () => {} }',
  'export const os = null',
  'export const canRequestFolder = () => false', 'export const canRevealPath = () => false', 'export const canRunAppAction = () => false',
  'export const contribute = () => null', 'export const grantFor = () => null', 'export const pickOpenFile = async () => null',
  "export const readGrantedDataUrl = async () => ''", 'export const refreshGrants = async () => []',
  'export const requestFolder = async () => null', 'export const revealPath = async () => false', 'export const runAppAction = () => false'
].join('\n')
const entry = `export { mediaThumbQuery } from ${JSON.stringify(path.join(SRC, 'media/feed/normalize-media-item.js').split(path.sep).join('/'))}`
const built = esbuild.build({
  stdin: { contents: entry, resolveDir: SRC, loader: 'js' }, bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
  external: ['@hermes/plugin-sdk', 'react', 'react/jsx-runtime', 'react-dom', '@codemirror/*', '@lezer/*', 'three'], loader: { '.json': 'json' },
  plugins: [{ name: 'runtime', setup(b) {
    b.onResolve({ filter: /runtime\.js$/ }, a => (path.resolve(a.resolveDir, a.path).split(path.sep).join('/').endsWith('shared/api/runtime.js') ? { path: 'runtime', namespace: 'stub' } : undefined))
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: RUNTIME, loader: 'js' }))
  } }]
})

built.then(async result => {
  const code = result.outputFiles[0].text
  const deep = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : deep()), apply: () => deep(), construct: () => deep() })
  const atom = v => { const l = new Set(); return { get: () => v, set: n => { v = n; l.forEach(f => f(v)) }, listen: f => { l.add(f); return () => l.delete(f) } } }
  const calls = []
  let answer = () => { throw new Error('no answer set') }
  let clock = 1_000_000
  class FakeDate extends Date { static now() { return clock } }
  const ctx = {
    console, Date: FakeDate, Math, JSON, Promise, Map, Set, WeakMap, Array, Object, String, Number, Boolean, Error, RegExp, Symbol, Uint8Array, TextEncoder, TextDecoder,
    setTimeout, clearTimeout, queueMicrotask, btoa: globalThis.btoa, atob: globalThis.atob,
    __rest: async (route, opts) => { calls.push({ route, body: opts && opts.body }); return answer(route, opts) }
  }
  ctx.globalThis = ctx; ctx.window = ctx; ctx.document = deep(); ctx.navigator = {}; ctx.addEventListener = () => {}; ctx.removeEventListener = () => {}
  ctx.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vm.createContext(ctx)
  const react = { createElement: () => null, Fragment: 'f', forwardRef: f => f, memo: f => f, createContext: v => ({ _v: v }), useContext: c => c && c._v,
    useRef: v => ({ current: v }), useEffect: () => {}, useState: v => [typeof v === 'function' ? v() : v, () => {}], useMemo: f => f(), useCallback: f => f, useLayoutEffect: () => {}, useSyncExternalStore: () => null }
  const req = name => name === 'react' ? { ...react, default: react } : name === 'react/jsx-runtime' ? { jsx: () => null, jsxs: () => null, Fragment: 'f' }
    : name === '@hermes/plugin-sdk' ? new Proxy({ atom, useValue: a => (a && a.get ? a.get() : null), useQuery: () => ({}) }, { get: (o, k) => (k in o ? o[k] : deep()) }) : deep()
  const mod = { exports: {} }
  vm.runInContext('(function (require, module, exports) {' + code + '\n})', ctx)(req, mod, mod.exports)
  const { mediaThumbQuery } = mod.exports
  assert.equal(typeof mediaThumbQuery, 'function', 'normalize-media-item.js exports mediaThumbQuery')

  const scope = 'film_owner:prj_' + 'a'.repeat(32)
  const clip = { id: 'studio:' + '1'.repeat(32), kind: 'video' }
  const picture = { id: 'imgjob_' + '2'.repeat(32), kind: 'image' }
  const kept = { schema: 'studio.media-feed/1', mime_type: 'image/jpeg', data_base64: '/9j/a2VwdA==' }
  const poster = { schema: 'studio.media-feed/1', mime_type: 'image/jpeg', data_base64: '/9j/cG9zdGVy' }
  const routes = () => calls.splice(0).map(call => call.route)
  const results = []
  const step = (ok, text) => { results.push(ok); console.log((ok ? 'PASS ' : 'FAIL ') + text) }

  // 1. The kept preview answers: one request per tile, nothing else read (no ffmpeg frame, no full picture).
  answer = route => (route === '/media/feed/thumb' ? kept : poster)
  const fromCache = await mediaThumbQuery(scope, clip).queryFn()
  const asked = calls[0]
  step(fromCache === 'data:image/jpeg;base64,/9j/a2VwdA==' && routes().join() === '/media/feed/thumb'
    && asked.body.kind === 'media_feed_thumb' && asked.body.owner_scope === scope && asked.body.item_id === clip.id && asked.body.size === 320,
  'a clip tile reads the kept preview only (POST /media/feed/thumb, size 320)')
  const pictureFromCache = await mediaThumbQuery(scope, picture).queryFn()
  step(pictureFromCache === 'data:image/jpeg;base64,/9j/a2VwdA==' && routes().join() === '/media/feed/thumb',
    'a picture tile reads the kept preview, never the whole picture')

  // 2. This item has no preview (409, or 404 for another scope's item): the old read; the route stays in use.
  answer = route => {
    if (route === '/media/feed/thumb') throw new Error('409: {"error":{"code":"thumb_unavailable","message":"No preview could be made for this item."}}')
    return poster
  }
  const fallback = await mediaThumbQuery(scope, clip).queryFn()
  step(fallback === 'data:image/jpeg;base64,/9j/cG9zdGVy' && routes().join() === '/media/feed/thumb,/media/feed/poster',
    'no kept preview: the clip tile reads its poster as before')
  answer = route => {
    if (route === '/media/feed/thumb') throw new Error('404: {"error":{"code":"media_not_found","message":"That item is not in this project."}}')
    return poster
  }
  await mediaThumbQuery(scope, clip).queryFn().catch(() => null)
  answer = route => (route === '/media/feed/thumb' ? kept : poster)
  await mediaThumbQuery(scope, clip).queryFn()
  step(routes().join() === '/media/feed/thumb,/media/feed/poster,/media/feed/thumb', 'one refused item does not switch the route off')

  // 3. A backend without the route (window reloaded, backend not restarted): asked once, then never again.
  answer = route => {
    if (route === '/media/feed/thumb') throw new Error('404: {"detail":"Not Found"}')
    return poster
  }
  await mediaThumbQuery(scope, clip).queryFn()
  await mediaThumbQuery(scope, clip).queryFn()
  step(routes().join() === '/media/feed/thumb,/media/feed/poster,/media/feed/poster', 'a backend without the route is not asked again right away')
  clock += 5 * 60_000
  answer = route => (route === '/media/feed/thumb' ? kept : poster)
  const back = await mediaThumbQuery(scope, clip).queryFn()
  step(back === 'data:image/jpeg;base64,/9j/a2VwdA==' && routes().join() === '/media/feed/thumb', 'after the pause the route is asked again and used')
  // The host's answer for a 2xx body that is not JSON pauses the route the same way.
  answer = route => {
    if (route === '/media/feed/thumb') throw new Error('Invalid JSON from http://127.0.0.1/api/plugins/film-suite/media/feed/thumb (status 200): <html>')
    return poster
  }
  await mediaThumbQuery(scope, clip).queryFn()
  await mediaThumbQuery(scope, clip).queryFn()
  step(routes().join() === '/media/feed/thumb,/media/feed/poster,/media/feed/poster', 'a body that is not JSON pauses the route too')

  if (results.some(ok => !ok)) process.exit(1)
  console.log('take-thumb: ' + results.length + ' checks passed')
}).catch(error => { console.error(error); process.exit(1) })
