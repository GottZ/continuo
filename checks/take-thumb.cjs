'use strict'
// Thumbnail cache, the page side: a take tile (Media grid, Video take list, planning boards: mediaThumbQuery) asks the
// backend's kept preview first (POST /media/feed/thumb) and reads nothing else when it answers; without one (an
// older backend, a preview that could not be made, an item of another scope) the tile reads the take its old way
// (/media/feed/poster for a clip, the picture route for a picture), so a tile never shows less than before. A backend
// that does not know the route is not asked again for a while; a refusal of one item does not switch it off.
// A preview the backend still makes ("pending": its job waits for a worker) is asked for again and never read the old
// way meanwhile, which would decode the same take a second time; a caller that stops wanting it (the tile went away,
// the Image list moved on, the Cut timeline closed) reads nothing more, also not after the preview request it was
// waiting for.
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
const slash = rel => JSON.stringify(path.join(SRC, rel).split(path.sep).join('/'))
const entry = [`export { mediaThumbQuery } from ${slash('media/feed/normalize-media-item.js')}`,
  `export * as thumbs from ${slash('shared/api/take-thumb.js')}`,
  `export { useTimelinePosters } from ${slash('timeline/view/timeline-posters.js')}`].join('\n')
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
    setTimeout, clearTimeout, queueMicrotask, btoa: globalThis.btoa, atob: globalThis.atob, AbortController, AbortSignal,
    Image: class { set src(v) { setTimeout(() => this.onload && this.onload()) } },
    __rest: async (route, opts) => { calls.push({ route, body: opts && opts.body }); return answer(route, opts) }
  }
  ctx.globalThis = ctx; ctx.window = ctx; ctx.document = deep(); ctx.navigator = {}; ctx.addEventListener = () => {}; ctx.removeEventListener = () => {}
  ctx.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  vm.createContext(ctx)
  // Hooks run in a small host while one renders (the Cut timeline's poster hook below), else as inert stand-ins.
  let host = null
  const hookHost = () => {
    const slots = [], cleanups = new Map(), due = []
    let at = 0
    const self = {
      sets: 0,
      slot: init => { const k = at++; if (!(k in slots)) slots[k] = init(); return [k, slots[k]] },
      effect: (fn, deps) => { const [k, box] = self.slot(() => ({ deps: null })); if (!box.deps || !deps || deps.some((d, j) => d !== box.deps[j])) { box.deps = deps; due.push([k, fn]) } },
      render: fn => { at = 0; host = self; try { fn() } finally { host = null } for (const [k, run] of due.splice(0)) { const stop = cleanups.get(k); if (typeof stop === 'function') stop(); cleanups.set(k, run()) } },
      unmount: () => { for (const stop of cleanups.values()) if (typeof stop === 'function') stop(); cleanups.clear() }
    }
    return self
  }
  const react = { createElement: () => null, Fragment: 'f', forwardRef: f => f, memo: f => f, createContext: v => ({ _v: v }), useContext: c => c && c._v,
    useRef: v => (host ? host.slot(() => ({ current: v }))[1] : { current: v }),
    useEffect: (fn, deps) => { if (host) host.effect(fn, deps) },
    useState: v => { if (!host) return [typeof v === 'function' ? v() : v, () => {}]; const [, box] = host.slot(() => ({ value: typeof v === 'function' ? v() : v })); const owner = host; return [box.value, n => { owner.sets += 1; box.value = typeof n === 'function' ? n(box.value) : n }] },
    useMemo: f => f(), useCallback: f => f, useLayoutEffect: () => {}, useSyncExternalStore: () => null }
  const req = name => name === 'react' ? { ...react, default: react } : name === 'react/jsx-runtime' ? { jsx: () => null, jsxs: () => null, Fragment: 'f' }
    : name === '@hermes/plugin-sdk' ? new Proxy({ atom, useValue: a => (a && a.get ? a.get() : null), useQuery: () => ({}) }, { get: (o, k) => (k in o ? o[k] : deep()) }) : deep()
  const mod = { exports: {} }
  vm.runInContext('(function (require, module, exports) {' + code + '\n})', ctx)(req, mod, mod.exports)
  const { mediaThumbQuery, thumbs, useTimelinePosters } = mod.exports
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

  // 4. The backend still makes the preview (202 thumb_pending, its job waits for a worker): the tile asks again and
  //    never reads the poster meanwhile, which would decode the same clip a second time.
  clock += 5 * 60_000
  const pending = { error: { code: 'thumb_pending', message: 'The preview is still being made.', retryable: true }, retry_after_ms: 1 }
  let asks = 0
  answer = route => (route === '/media/feed/thumb' ? (++asks < 3 ? pending : kept) : poster)
  const waited = await mediaThumbQuery(scope, clip).queryFn({}).catch(error => error)
  step(waited === 'data:image/jpeg;base64,/9j/a2VwdA==' && routes().join() === '/media/feed/thumb,/media/feed/thumb,/media/feed/thumb',
    'a pending preview is asked for again; the poster is not read meanwhile')
  asks = 0
  answer = route => {
    if (route !== '/media/feed/thumb') return poster
    if (++asks === 1) throw new Error('202: {"error":{"code":"thumb_pending","message":"The preview is still being made.","retryable":true}}')
    if (asks === 2) throw new Error('Request timed out after 60000ms')
    return kept
  }
  const thrown = await mediaThumbQuery(scope, picture).queryFn({}).catch(error => error)
  step(thrown === 'data:image/jpeg;base64,/9j/a2VwdA==' && routes().join() === '/media/feed/thumb,/media/feed/thumb,/media/feed/thumb',
    'pending as a thrown answer, and a host timeout, are asked again; the whole picture is not read')

  // 4b. A host's own deadline, in each host's wording. Hermes Desktop: "Timed out connecting to Hermes backend after
  //     <ms>ms" (main.ts fetchJson's socket timer, later also api-transport.ts withRequestDeadline), as main throws it
  //     and as the IPC bridge hands it to the page. The Webapp: "Request timed out after <ms>ms: <path>"
  //     (browser-transport.ts BrowserTimeoutError, Hermes since commit 230ed822d3f); before it, as at the pinned Hermes
  //     commit, the browser's AbortError from browserFetch's controller.abort(). After each, a clip tile and a picture
  //     tile ask again and read neither the poster nor the whole picture. A refusal (through the IPC bridge) and a
  //     missing route (preload hands a 404 over as a plain "404: <body>") still take the old read.
  const ipc = text => "Error invoking remote method 'hermes:api': Error: " + text
  const deadlines = {
    'Hermes Desktop': () => new Error('Timed out connecting to Hermes backend after 60000ms'),
    'Hermes Desktop through IPC': () => new Error(ipc('Timed out connecting to Hermes backend after 60000ms')),
    'the Webapp': () => new Error('Request timed out after 60000ms: /api/plugins/film-suite/media/feed/thumb'),
    'an older Webapp (AbortError)': () => new DOMException('signal is aborted without reason', 'AbortError')
  }
  for (const item of [clip, picture]) {
    const tile = item.kind === 'video' ? 'clip' : 'picture'
    for (const [host, deadline] of Object.entries(deadlines)) {
      asks = 0
      answer = route => {
        if (route !== '/media/feed/thumb') return poster
        if (++asks === 1) throw deadline()
        return kept
      }
      const afterDeadline = await mediaThumbQuery(scope, item).queryFn({}).catch(error => error)
      const seen = routes().join()
      step(afterDeadline === 'data:image/jpeg;base64,/9j/a2VwdA==' && seen === '/media/feed/thumb,/media/feed/thumb',
        `a ${tile} tile asks again after a deadline of ${host} and reads nothing else`)
    }
    const oldRead = item.kind === 'video' ? '/media/feed/poster' : '/projects/image-producer/picture'
    const controls = []
    for (const refusal of [ipc('409: {"error":{"code":"thumb_unavailable","message":"No preview could be made for this item."}}'), '404: {"detail":"Not Found"}']) {
      answer = route => {
        if (route !== '/media/feed/thumb') return poster
        throw new Error(refusal)
      }
      await mediaThumbQuery(scope, item).queryFn({}).catch(() => null)
      controls.push(routes().join())
      clock += 5 * 60_000  // a missing route's pause ends
    }
    step(controls.every(seen => seen === '/media/feed/thumb,' + oldRead),
      `a refusal and a missing route still take the ${tile} tile's old read`)
  }

  // 5. The tile goes away while its preview is pending: nothing more is read, and the query ends.
  const away = new AbortController()
  answer = route => {
    if (route !== '/media/feed/thumb') return poster
    away.abort()
    return { ...pending, retry_after_ms: 5000 }
  }
  const leftAt = Date.now()  // the real clock (the page under test reads its own fake clock)
  const gone = await mediaThumbQuery(scope, clip).queryFn({ signal: away.signal }).then(() => 'answered', () => 'stopped')
  step(gone === 'stopped' && routes().join() === '/media/feed/thumb' && Date.now() - leftAt < 1000,
    'a tile that went away while pending reads nothing more and does not wait for the next ask')

  // 6. A refusal arrives after the tile went away: the old read is not started for nobody.
  const late = new AbortController()
  answer = route => {
    if (route !== '/media/feed/thumb') return poster
    late.abort()
    throw new Error('409: {"error":{"code":"thumb_unavailable","message":"No preview could be made for this item."}}')
  }
  const lateRead = await mediaThumbQuery(scope, clip).queryFn({ signal: late.signal }).then(() => 'answered', () => 'stopped')
  step(lateRead === 'stopped' && routes().join() === '/media/feed/thumb', 'after the preview request, a cancelled tile does not read the poster')

  // 7. The Image kept list (takeThumbOr with its own read): the whole picture only when the list still wants it.
  const takeThumbOr = thumbs && thumbs.takeThumbOr
  if (typeof takeThumbOr !== 'function') step(false, 'shared/api/take-thumb.js exports takeThumbOr')
  else {
    const reads = []
    const read = async () => { reads.push(1); return 'data:image/png;base64,c21hbGw=' }
    answer = () => { throw new Error('409: {"error":{"code":"thumb_unavailable","message":"No preview could be made for this item."}}') }
    const own = await takeThumbOr(ctx.__rest, scope, picture.id, 320, read)
    const moved = new AbortController()
    answer = () => { moved.abort(); throw new Error('409: {"error":{"code":"thumb_unavailable","message":"x"}}') }
    const after = await takeThumbOr(ctx.__rest, scope, picture.id, 320, read, moved.signal).then(() => 'answered', () => 'stopped')
    step(own === 'data:image/png;base64,c21hbGw=' && after === 'stopped' && reads.length === 1 && routes().join() === '/media/feed/thumb,/media/feed/thumb',
      'the kept list reads the whole picture only while it still wants it')
  }

  // 8. A preview pending past the page's patience: the tile shows it as unavailable, still without a second read.
  answer = route => {
    if (route !== '/media/feed/thumb') return poster
    clock += 301_000
    return pending
  }
  const tired = await mediaThumbQuery(scope, clip).queryFn({}).then(() => 'answered', () => 'stopped')
  const tiredRoutes = routes()
  step(tired === 'stopped' && tiredRoutes.length >= 2 && tiredRoutes.length <= 5 && tiredRoutes.every(route => route === '/media/feed/thumb'),
    'a backend that stays pending past the guard ends the tile\'s wait without reading the poster')

  // 9. The Cut timeline's posters (useTimelinePosters, no query of its own): a timeline that closes while a poster is
  //    pending stops asking and remembers no failure, so it is asked for again when the timeline opens again.
  if (typeof useTimelinePosters !== 'function') step(false, 'timeline-posters.js exports useTimelinePosters')
  else {
    const take = { ref: 'studio:' + '3'.repeat(32), kind: 'take' }
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
    answer = route => (route === '/media/feed/thumb' ? { ...pending, retry_after_ms: 20 } : poster)
    const first = hookHost()
    first.render(() => useTimelinePosters(scope, [take]))
    await sleep(120)
    first.unmount()
    await sleep(60)
    const whileOpen = routes()
    await sleep(200)
    const afterClose = routes()
    answer = route => (route === '/media/feed/thumb' ? kept : poster)
    const again = hookHost()
    let shown = null
    again.render(() => { shown = useTimelinePosters(scope, [take]) })
    await sleep(80)
    again.render(() => { shown = useTimelinePosters(scope, [take]) })
    again.unmount()
    step(whileOpen.length >= 2 && whileOpen.every(route => route === '/media/feed/thumb') && afterClose.length === 0
      && routes().join() === '/media/feed/thumb' && shown.urls.get(take.ref) === 'data:image/jpeg;base64,/9j/a2VwdA==',
    'a closed timeline stops asking for a pending poster, and asks for it again when it opens again')

    // 10. A poster read by an earlier run (the clips changed meanwhile) still shows when it ends: the newer run skipped
    //     it while it was busy, so its end must make the timeline draw again.
    const late = { ref: 'studio:' + '4'.repeat(32), kind: 'take' }, other = { ref: 'studio:' + '5'.repeat(32), kind: 'take' }
    let lateReady = false
    answer = (route, opts) => (route !== '/media/feed/thumb' ? poster
      : opts.body.item_id === late.ref && lateReady ? kept : { ...pending, retry_after_ms: 20 })
    const changing = hookHost()
    changing.render(() => useTimelinePosters(scope, [late]))
    await sleep(60)
    changing.render(() => useTimelinePosters(scope, [late, other]))  // a clip added: a new run, the late poster is busy
    await sleep(60)
    const before = changing.sets
    lateReady = true
    await sleep(150)
    const drawnAgain = changing.sets > before
    let lateShown = null
    changing.render(() => { lateShown = useTimelinePosters(scope, [late, other]) })
    changing.unmount()
    routes()
    step(drawnAgain && lateShown.urls.get(late.ref) === 'data:image/jpeg;base64,/9j/a2VwdA==',
      'a poster that an earlier run finished after the clips changed still makes the timeline draw again')
  }

  if (results.some(ok => !ok)) process.exit(1)
  console.log('take-thumb: ' + results.length + ' checks passed')
}).catch(error => { console.error(error); process.exit(1) })
