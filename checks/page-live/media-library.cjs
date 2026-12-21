const { libSetTypes } = require('../lib/media-filter.cjs') // the library's one Type select
'use strict'
// Film Suite page-live section W36Media (--only W36Media), lane w36-media: the Media library redesign (GEM-232, the
// maintainer screenshots of Sample film 10). The seed is Sample film 10's shape: 9 results
// (6 imported shot pictures, 2 Video takes, 1 sound take) + 10 files in the project folder (6 clips, the harbour pad,
// a portrait video export with a long name, a Deliver export, a 1024 picture), 8 of them in the cut.
// Items (W36M_ITEMS, default all): counts, location, marks, toolbar, inspector, video, names, empty, chrome, compare,
// and the house handwriting (the house style notes): captions, lines, badges, hermes, controls, head,
// primary, scroll, list, loading; the approval's fixes: distinct, keepflag, emphasis, tips, wave, colhead.
// Measured at 1456 and 496 (the split tile), dark and light. W36M_SHOTS=<dir> writes full shots per state (W36M_TAG
// before|after|a|b); W36M_LAYOUT picks the library layout stored for the board (a | b). Conditions only, no fixed waits.
const path = require('path')
const { FRAME_FAKE, frameData, scriptViews, seedScript } = require('../lib/frame-fake.cjs')
const { theme } = require('../lib/frame-measure.cjs')

module.exports = PL => async ({ lateThumb = false } = {}) => {
  const page = PL.page, fs = PL.fs, at = 'W36Media'
  const ITEMS = (process.env.W36M_ITEMS || 'counts,location,marks,toolbar,inspector,video,names,empty,chrome,compare,captions,lines,badges,hermes,controls,head,primary,scroll,list,loading,distinct,keepflag,emphasis,tips,wave,colhead').split(',')
  const has = k => ITEMS.includes(k)
  const SHOTS = process.env.W36M_SHOTS || null
  const TAG = process.env.W36M_TAG || 'after'
  const LAYOUT = process.env.W36M_LAYOUT || ''
  const SIZES = (process.env.W36M_SIZES || '1456,496').split(',').map(Number)
  const MODES = (process.env.W36M_MODES || 'dark,light').split(',')
  const wait = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false)
  const settle = () => page.waitForFunction(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))), null, { timeout: 4000 }).catch(() => {})
  const LIB = '[data-testid="film-suite-media"] '
  const FOLDER = 'D:/Sample film 10'
  const PROJECT = { project_id: 'prj_' + '36'.repeat(16), name: 'Sample film 10', revision: 1, approved_roots: [FOLDER], shoot: { revision: 1, state: { approvedRoots: [FOLDER] } } }
  const LONG = 'Sample-film-10_video_free_1_20261109_102315.mp4'
  const now = Date.now() / 1000
  const FILES = [
    ...[1, 2, 3, 4, 5, 6].map(n => ({ path: `${FOLDER}/clips/shot-0${n}.mp4`, name: `shot-0${n}.mp4`, kind: 'video', bytes: 50000 + n * 3000, modified: now - 86400 + n, duration: 4, fps: 24, frame_count: 96, stream_count: 1 })),
    { path: `${FOLDER}/sound/harbour-pad.mp3`, name: 'harbour-pad.mp3', kind: 'audio', bytes: 188000, modified: now - 86000, duration: 24, sample_rate: 44100, channels: 2 },
    { path: `${FOLDER}/sound/ambience-room.wav`, name: 'ambience-room.wav', kind: 'audio', bytes: 96000, modified: now - 85000, duration: 12, sample_rate: 48000, channels: 1 },
    { path: `${FOLDER}/output/${LONG}`, name: LONG, kind: 'video', bytes: 459000, modified: now - 14400, duration: 6, fps: 24, frame_count: 144, stream_count: 1 },
    { path: `${FOLDER}/exports/deliver/Sample-film-10_deliver_free_1_20261109_102315.mp4`, name: 'Sample-film-10_deliver_free_1_20261109_102315.mp4', kind: 'video', bytes: 1900000, modified: now - 10800, duration: 31.5, fps: 24, frame_count: 756, stream_count: 2 },
    { path: `${FOLDER}/exports/images/picture-0000aaaa-1024x1024.png`, name: 'picture-0000aaaa-1024x1024.png', kind: 'image', bytes: 2500000, modified: now - 10700 }
  ]
  const RESULTS = [
    ...[1, 2, 3, 4, 5, 6].map(n => ({ kind: 'image', module: 'image', item_id: 'imgjob_' + String(n).repeat(32), label: `shot-0${n}.png`, prompt: `shot-0${n}.png`, render_spec: null, width: 1280, height: 720, target_id: 'filmsuite-import-v1', finished_at: now - 80000 + n, kept: false, kept_name: null, kept_at: null })),
    { kind: 'video', module: 'shoot', item_id: 'studio:' + 'a1'.repeat(16), label: 'The red boat slips out of the harbour', prompt: 'The red boat slips out of the harbour', settings: { duration_seconds: 5, seed: 3 }, target_id: 'minimax-h3-t2v', finished_at: now - 3600, has_file: true, kept: false, kept_name: null, kept_at: null },
    { kind: 'video', module: 'shoot', item_id: 'studio:' + 'b2'.repeat(16), label: 'Ines at the window, night', prompt: 'Ines at the window, night', settings: { duration_seconds: 10, seed: 4 }, target_id: 'minimax-h3-t2v', finished_at: now - 3000, has_file: true, kept: false, kept_name: null, kept_at: null },
    { kind: 'audio', module: 'shoot', item_id: 'studio:' + 'c3'.repeat(16), label: 'Gulls over the harbour', prompt: 'gulls over the harbour', settings: { duration_seconds: 8 }, target_id: 'x', finished_at: now - 2000, kept: false, kept_name: null, kept_at: null }
  ]
  RESULTS[0].kept = true; RESULTS[0].kept_name = 'shot-01.png'; RESULTS[0].rating = 4
  RESULTS[6].by = 'hermes'
  // The cut uses 6 clips, the pad and the first take: 8 items.
  const CUT = [...FILES.slice(0, 7).map(f => ({ path: f.path, audio: f.kind === 'audio' })), { take: RESULTS[6].item_id }]
  const SEED = ([files, results, cut, folder, libraryScope]) => {
    const S = window.__fake
    S.mediaFiles = { [folder]: files }
    const refs = cut.map((c, i) => c.take ? { ref: c.take, kind: 'take', timelines: ['tl_1'], clips: 1 } : { ref: 'file:' + String(i + 1).repeat(64).slice(0, 64), kind: 'media', timelines: ['tl_1'], clips: 1 })
    const sources = cut.map((c, i) => c.take ? { ref: c.take, kind: 'take', status: 'online' } : { ref: refs[i].ref, kind: 'media', status: 'online', audio: c.audio, stream_url: 'hermes-media://stream/' + encodeURIComponent(c.path), footage: { name: c.path.split('/').pop() }, media_info: c.audio ? {} : { frames: 96 } })
    const canvas = (w, h, hue) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = `hsl(${hue},45%,42%)`; g.fillRect(0, 0, w, h); g.fillStyle = `hsl(${hue},55%,70%)`; g.fillRect(w * 0.1, h * 0.55, w * 0.8, h * 0.12); return c }
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url === '/media/feed' && !b.mark && window.__w36mHold) await new Promise(r => { (window.__w36mWaiting = window.__w36mWaiting || []).push(r) })
      if (url === '/media/feed' && (!b.mark || (libraryScope && b.mark === 'any'))) {
        const lib = b.limit && b.limit !== 1 && 'sort' in b
        // The race fixture gives the library only its selected kind; the column gets no fixture takes.
        const rows = !libraryScope ? results : !lib || b.owner_scope !== libraryScope ? []
          : results.filter(i => i.kind === b.kind && (i.kind === 'video' || window.__lateThumb.showPicture))
        const items = rows.filter(i => (b.kind && b.kind !== 'all' ? i.kind === b.kind : true))
        const counts = { all: results.length, image: results.filter(i => i.kind === 'image').length,
          video: results.filter(i => i.kind === 'video').length, audio: results.filter(i => i.kind === 'audio').length,
          mark_any: results.length, mark_kept: 0, mark_rated: 0, mark_rejected: 0, everything: results.length }
        return { schema: 'studio.media-feed/1', owner_scope: b.owner_scope, items: b.limit === 1 ? items.slice(0, 1) : items, sources: { image: 'ok', shoot: 'ok' },
          ...(lib ? { total: items.length, counts, has_more: false, next_before: null } : {}),
          bin_counts: { all: results.length, kept: 0, imported: 6, rejected: 0, running: 0, failed: 0 } }
      }
      if (url === '/media/feed' && b.mark === 'rejected') return { schema: 'studio.media-feed/1', owner_scope: b.owner_scope, items: [], sources: { image: 'ok', shoot: 'ok' } }
      if (url === '/media/feed/poster') { const tall = String(b.studio_job_id).includes('b2'); const c = canvas(tall ? 72 : 128, tall ? 128 : 72, tall ? 200 : 20); return { schema: 'studio.media-feed/1', mime_type: 'image/png', data_base64: c.toDataURL('image/png').split(',')[1] } }
      if (url === '/media/thumb' && String(b.path || '').startsWith(folder + '/')) {
        if (/\.mp3$/i.test(b.path)) { const e = new Error('404: {"error":"thumbnail unavailable"}'); e.statusCode = 404; throw e }
        const tall = /video_free/.test(b.path), sq = /\.png$/i.test(b.path)
        const c = canvas(sq ? 96 : tall ? 54 : 96, sq ? 96 : tall ? 96 : 54, tall ? 280 : 30 + (b.path.length * 7) % 200)
        return { data_url: c.toDataURL('image/jpeg'), width: c.width, height: c.height }
      }
      if (url === '/media/peaks') {
        const key = String(b.studio_job_id || b.path || '')
        if (/ambience-room/.test(key)) { const e = new Error('404: {"error":"peaks unavailable"}'); e.statusCode = 404; throw e }
        const n = b.buckets || 96
        return { schema: 'studio.media-peaks/1', buckets: n, duration_seconds: 8, item_id: null, peaks: Array.from({ length: n }, (_, i) => { const a = 0.15 + 0.7 * Math.abs(Math.sin(i / 7)); return [-a, a] }) }
      }
      if (url === '/projects/timeline/refs') return { revision: 2, refs, ...(b.resolve ? { sources } : {}) }
      if (url === '/jobs/list') { const out = await base(url, opts); return { ...out, jobs: [] } }
      return base(url, opts)
    }
  }

  if (!PL.__w36mErr) { PL.__w36mErr = []; page.on('pageerror', e => PL.__w36mErr.push(String(e).slice(0, 400))) }
  const LATE = ([clip, picture]) => {
    const jpeg = color => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 48, height: 32 })
      const g = canvas.getContext('2d')
      g.fillStyle = color; g.fillRect(0, 0, 48, 32)
      return canvas.toDataURL('image/jpeg')
    }
    const probe = window.__lateThumb = { clip: jpeg('#ce260e'), picture: jpeg('#1456cb'), calls: [], answered: [] }
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, id = body.item_id || body.studio_job_id || body.image_producer_job_id
      if (![clip, picture].includes(id)) return base(url, opts)
      if (!['/media/feed/thumb', '/media/feed/poster', '/projects/image-producer/picture'].includes(url)) return base(url, opts)
      probe.calls.push([url, id, body.owner_scope, body.size])
      if (url !== '/media/feed/thumb') throw new Error('Unexpected full-media fallback')
      if (id === clip) await new Promise(resolve => { probe.release = resolve })
      probe.answered.push(id)
      return { schema: 'studio.media-feed/1', mime_type: 'image/jpeg', data_base64: probe[id === clip ? 'clip' : 'picture'].split(',')[1] }
    }
  }
  const boot = async (size, hold = false) => {
    const narrow = size < 900
    PL.frame = narrow ? { w: size, h: 860 } : null
    await page.setViewportSize(narrow ? { width: size + 960, height: 860 } : { width: size, height: 900 })
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k] }).catch(() => {})
    PL.shootLive = true
    PL.savedStorage = { 'filmSuite.page.module': lateThumb ? 'shoot' : 'image', 'filmSuite.page.jobsOpen': false, ...(LAYOUT ? { 'filmSuite.media.libraryLayout': LAYOUT } : {}) }
    if (lateThumb) {
      PL.savedStorage = { ...PL.savedStorage, 'filmSuite.mediaColumn.visible': { shoot: false },
        'filmSuite.mediaColumn.view': { types: { shoot: ['video'], other: ['video'] } } }
    }
    const results = lateThumb ? [RESULTS[6], RESULTS[0]] : RESULTS
    const lateSeed = lateThumb ? [`(${LATE})(${JSON.stringify(results.map(r => r.item_id))})`] : []
    await PL.install('full', { before: [seedScript(frameData({ views: scriptViews(PROJECT.name) })), FRAME_FAKE, `(${SEED})(${JSON.stringify([lateThumb ? [] : FILES, results, lateThumb ? [] : CUT, FOLDER, lateThumb ? `film_owner:${PROJECT.project_id}` : null])})`, ...lateSeed, ...(hold ? ['window.__w36mHold = true'] : [])] })
    await page.evaluate(p => {
      const session = new Map()
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { getItem: k => session.has(k) ? session.get(k) : null, setItem: (k, v) => session.set(k, String(v)), removeItem: k => session.delete(k) } })
      const before = window.fakeRest
      window.fakeRest = (url, opts) => url === '/projects/open' ? Promise.resolve({ project: p, shoot: { revision: 1, state: { approvedRoots: p.approved_roots } } }) : before(url, opts)
      window.__pickList = [p.approved_roots[0]]; window.hermesDesktop.selectPaths = async () => [p.approved_roots[0]]
      window.__changeShootContext('open-project')
    }, PROJECT)
    const chooser = page.locator('[data-testid="project-start"] button', { hasText: /^Open folder…$/ })
    await chooser.waitFor({ timeout: 8000 }).catch(() => {})
    await chooser.click().catch(e => console.log('w36m chooser', String(e).slice(0, 200)))
    if (!(await page.waitForSelector('[data-testid="frame-bar"]', { timeout: 8000 }).then(() => true, () => false))) {
      await page.screenshot({ path: path.join(PL.work, 'w36m-boot.png') }); console.log('w36m boot shot', path.join(PL.work, 'w36m-boot.png'), await page.evaluate(() => document.body.innerText.slice(0, 300)))
      throw new Error('w36m: no frame bar') }
    await page.click('[data-testid="film-suite-media-tab"]')
    await page.waitForSelector(LIB.trim(), { timeout: 8000 }).catch(async e => { console.log('w36m library errors:', JSON.stringify(PL.__w36mErr.slice(-3)), await page.evaluate(() => document.body.innerText.slice(0, 200))); throw e })
    if (hold || lateThumb) return
    // The library shares its Type with the column (board E3-A): opened from Image it shows pictures; the artist picks
    // All types once, as here (every page's column then shows its own kinds again only through its own filter).
    await libSetTypes(page, ['image', 'video', 'audio'], LIB)
    // every result and file listed (19 tiles in All media, or the files once read)
    await wait(l => document.querySelectorAll(l + '[data-testid="media-tile"], ' + l + '[data-testid="media-file-tile"]').length >= 9, LIB, 9000)
    await settle()
  }
  const shot = async name => {
    if (!SHOTS) return
    fs.mkdirSync(SHOTS, { recursive: true })
    const box = PL.frame ? await page.evaluate(() => { const e = document.querySelector('[data-testid="film-suite-page"]'); const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } }) : null
    await page.screenshot({ path: path.join(SHOTS, `${name}-${TAG}.png`), ...(box ? { clip: box } : {}) })
  }
  const vis = e => { if (!e) return false; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' }

  // ---- facts of the library as the artist sees it ----
  const facts = () => page.evaluate(l => {
    const root = document.querySelector(l.trim())
    const seen = e => { if (!e) return false; const r = e.getBoundingClientRect(); const s = getComputedStyle(e); if (!(r.width > 0 && r.height > 0) || s.visibility === 'hidden' || s.display === 'none') return false
      const x = Math.min(innerWidth - 1, Math.max(0, r.left + Math.min(r.width / 2, 6))), y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)); const hit = document.elementFromPoint(x, y); return Boolean(hit && (e.contains(hit) || hit.contains(e))) }
    const all = (sel, scope = root) => [...scope.querySelectorAll(sel)].filter(seen)
    const text = e => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim()
    const rr = e => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), b: Math.round(r.bottom), r: Math.round(r.right) } }
    // every number that claims to count "everything here" (All media, All, n files, n items)
    const numbers = []
    for (const e of all('button, [role=menuitemradio], option, span, p, div')) {
      if (e.children.length > 3) continue
      const t = text(e)
      let m
      if ((m = /^All media\s*(\d+)$/.exec(t))) numbers.push({ what: 'All media', n: +m[1] })
      else if ((m = /^All\s+(\d+)$/.exec(t))) numbers.push({ what: 'All', n: +m[1] })
      else if ((m = /^(\d+) (files|items)\b/.exec(t)) && !/ of /.test(t)) numbers.push({ what: t, n: +m[1] })
    }
    const placeSel = all('select[data-testid="media-lib-bin"]')[0]
    if (placeSel) for (const o of placeSel.options) { const m = /^All media\s*(\d+)$/.exec(o.textContent.trim()); if (m) numbers.push({ what: 'All media', n: +m[1] }) }
    const binN = b => { const e = all(`[data-testid="media-bin"][data-bin="${b}"], [data-bin-row="${b}"]`)[0]; const o = !e && placeSel ? [...placeSel.options].find(x => x.value === b) : null; const m = e ? /(\d+)\s*$/.exec(text(e)) : o ? /(\d+)\s*$/.exec(o.textContent) : null; return m ? +m[1] : null }
    const bins = { all: binN('all'), cut: binN('cut'), uncut: binN('uncut') }
    const tiles = all('[data-testid="media-tile"], [data-testid="media-file-tile"]')
    // location indicators: pressed/current location controls + folder chips + tile lines repeating the folder name
    const locPressed = [...(placeSel ? [{ innerText: placeSel.options[placeSel.selectedIndex].textContent }] : []), ...all('[aria-pressed="true"], [aria-current="true"], [aria-current="page"]')].filter(e => /^(Results|Your folders|Local files|All media|Kept|In the cut|Not in the cut|Imported|Running|Failed|Rejected)\b/.test(text(e)) || (e.dataset && e.dataset.folder === 'true'))
    const chips = all('[data-testid="media-folder"], [data-testid="media-scope"]')
    const repeatLines = all('[data-testid="media-file-folder"]').filter(e => /Sample film 10/.test(text(e)))
    // Kept / Rejected filter controls (not tile badges)
    const markCtl = w => all('button, [role=menuitemradio], option, label').filter(e => !e.closest('[data-testid="media-tile"], [data-testid="media-file-tile"], [data-testid="media-detail"]') && new RegExp('^' + w + '\\b').test(text(e)))
    // toolbar: every visible control above the grid and outside the sidebar
    const grid = all('[data-testid="media-grid"]')[0]
    const gridTop = grid ? grid.getBoundingClientRect().top : 9999
    const side = root.querySelector('[data-testid="media-bins"]')
    const ctls = all('button, select, input').filter(e => e.getBoundingClientRect().bottom <= gridTop + 1 && !(side && side.contains(e)) && !e.closest('[data-testid="media-detail"], .fw-menu, [data-testid="media-tile"]'))
    const rows = [...new Set(ctls.map(e => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)))].sort((a, b) => a - b)
    const rowsMerged = rows.filter((y, i) => i === 0 || y - rows[i - 1] > 6)
    const styleKey = e => { const s = getComputedStyle(e); return [Math.round(e.getBoundingClientRect().height), s.borderTopWidth, s.borderRadius].join('/') }
    const styles = [...new Set(ctls.map(styleKey))]
    const sortEl = all('[data-testid="media-sort-select"], [data-testid="media-sort"] select')[0], layEl = all('[data-testid="media-layer-filter"] select, [data-testid="media-layer-filter"]')[0]
    const mid = e => { const r = e.getBoundingClientRect(); return r.top + r.height / 2 }
    // inspector
    const det = all('[data-testid="media-inspector"]')[0] || all('[data-testid="media-detail"]')[0]
    const inner = det ? (det.querySelector('[data-testid="media-detail"]') || det) : null
    const detail = det ? { ...rr(det), kind: inner.dataset.kind || '', actions: all('button', det).length, empty: det.dataset.empty === 'true' || det.classList.contains('is-empty') } : null
    const shell = root.querySelector('.fml-shell') || root
    // video tiles: fit and duration
    const videos = tiles.filter(t => t.dataset.kind === 'video').map(t => {
      const img = t.querySelector('img'), dur = t.querySelector('[data-testid="media-tile-duration"], [data-testid="media-file-duration"]')
      return { id: (t.dataset.id || '').split('/').pop(), fit: img ? getComputedStyle(img).objectFit : 'none', dur: dur ? text(dur) : '' }
    })
    // names: the long file name keeps its start and its end visible
    const nameOf = t => t.querySelector('[data-testid="media-tile-caption"], [data-testid="media-file-name"]')
    const longTile = tiles.find(t => (t.dataset.id || '').endsWith('102315.mp4') && /video_free/.test(t.dataset.id || ''))
    let longName = null
    if (longTile) {
      const n = nameOf(longTile)
      const parts = n ? [...n.querySelectorAll('[data-part]')] : []
      const tail = parts.find(p => p.dataset.part === 'tail')
      longName = { text: n ? n.textContent : '', parts: parts.length, tailWhole: Boolean(tail && /102315\.mp4$/.test(tail.textContent) && tail.getBoundingClientRect().right <= n.getBoundingClientRect().right + 1), headSeen: Boolean(parts.find(p => p.dataset.part === 'head' && p.getBoundingClientRect().width >= 16)),
        clipped: n ? n.scrollWidth > n.clientWidth + 1 : false, endVisible: n ? (n.scrollWidth <= n.clientWidth + 1) : false }
    }
    const viewSel = all('select[data-testid="media-lib-views"]')[0]
    const views = viewSel ? [...viewSel.options].map(o => ({ id: o.value, label: o.textContent.trim(), title: '' })) : all('[data-testid^="media-lib-view-"]').map(e => ({ id: e.dataset.view, label: text(e), title: e.getAttribute('title') || '' }))
    return { numbers, bins, tiles: tiles.length, locPressed: locPressed.map(text), chips: chips.length, repeatLines: repeatLines.length,
      kept: markCtl('Kept').map(text), rejected: markCtl('Rejected').map(text), rows: rowsMerged, ctlCount: ctls.length, styles,
      sortLayersSameRow: sortEl && layEl ? Math.abs(mid(sortEl) - mid(layEl)) <= 4 : null, detail, shellTop: Math.round(shell.getBoundingClientRect().top), gridTop: Math.round(gridTop), videos, longName, views }
  }, LIB)


  // ---- the house handwriting (the Media library's design rules) ----
  const house = () => page.evaluate(l => {
    const root = document.querySelector(l.trim())
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const tiles = [...root.querySelectorAll('[data-testid="media-tile"], [data-testid="media-file-tile"]')].filter(vis)
    const capH = tiles.map(t => { const n = t.querySelector('[data-testid="media-tile-caption"], [data-testid="media-file-name"]'); const sub = t.querySelectorAll('.fsp-m-sub'); const a = n ? n.getBoundingClientRect().top : 0; const last = sub.length ? sub[sub.length - 1].getBoundingClientRect().bottom : (n ? n.getBoundingClientRect().bottom : 0); return Math.round(last - a) })
    const lines = tiles.map(t => [...t.querySelectorAll('.fsp-m-sub')].map(e => e.textContent.trim()))
    const badge = (t, sel) => Boolean(t.querySelector(sel))
    const byId = id => tiles.find(t => (t.dataset.id || '') === id)
    const kept = byId('imgjob_' + '1'.repeat(32)), hermes = byId('studio:' + 'a1'.repeat(16))
    const inCutTiles = tiles.filter(t => t.querySelector('[data-testid="media-tile-cut"]')).length
    const mark = hermes ? hermes.querySelector('.fw-hmark') : null
    const mr = mark ? mark.getBoundingClientRect() : null, fr = hermes ? hermes.querySelector('[data-testid="media-tile-frame"]').getBoundingClientRect() : null
    // toolbar controls: height and radius of every field-like control (search, selects, segments, buttons with a frame)
    const bar = root.querySelector('[data-testid="media-lib-tools"]')
    const probe = v => { const i = document.createElement('i'); i.style.borderRadius = `var(${v})`; root.appendChild(i); const r = getComputedStyle(i).borderTopLeftRadius; i.remove(); return r }
    const want = { field: probe('--fw-r1'), seg: probe('--fw-r-track') }
    const ctl = bar ? [...bar.querySelectorAll('input, select, .fw-seg')].filter(vis).map(e => { const s = getComputedStyle(e); const kind = e.classList.contains('fw-seg') ? 'seg' : 'field'; return `${Math.round(e.getBoundingClientRect().height)}/${s.borderTopLeftRadius === want[kind] ? kind + ' token' : kind + ' ' + s.borderTopLeftRadius}` }) : []
    const labelled = bar ? [...bar.querySelectorAll('label, span')].filter(vis).map(e => (e.innerText || '').trim()).filter(t => /^(Layers|Rating|Type|Sort)\b/.test(t)) : []
    return { n: tiles.length, capH: [...new Set(capH)], lines, keptFlag: kept ? badge(kept, '[data-testid="media-tile-kept"]') : null, keptRate: kept ? (kept.querySelector('[data-testid="media-tile-rating"]') || {}).textContent || '' : null,
      inCutTiles, hermesMark: mr ? { w: Math.round(mr.width), h: Math.round(mr.height), right: Math.round(fr.right - mr.right), top: Math.round(mr.top - fr.top) } : null,
      othersMark: tiles.filter(t => t !== hermes && t.querySelector('.fw-hmark')).length, ctl: [...new Set(ctl)], labelled }
  }, LIB)
  const insp = () => page.evaluate(l => {
    const root = document.querySelector(l.trim())
    const d = root.querySelector('[data-testid="media-inspector"]')
    if (!d) return null
    const head = d.querySelector('.fw-ins-head')
    const prim = [...d.querySelectorAll('.fw-btn-primary, .is-primary')].filter(e => e.getBoundingClientRect().width > 0)
    return { head: head ? (head.querySelector('.fw-ins-name') || {}).textContent || '' : '', meta: head ? (head.querySelector('.fw-ins-meta') || {}).textContent || '' : '', prim: prim.map(e => e.textContent.trim()),
      text: d.innerText.replace(/\s+/g, ' ').slice(0, 600) }
  }, LIB)
  const scrollEnd = () => page.evaluate(l => {
    const g = document.querySelector(l + '[data-testid="media-grid"]')
    if (!g) return null
    g.scrollTop = g.scrollHeight
    const gr = g.getBoundingClientRect()
    const cells = [...g.querySelectorAll('[data-testid="media-tile"], [data-testid="media-file-tile"]')]
    const last = cells.reduce((m, e) => Math.max(m, e.closest('li').getBoundingClientRect().bottom), 0)
    // what paints at the last row's caption: the grid itself, never a footer or the Hermes chrome
    const lastCell = cells.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0]
    const cap = lastCell && lastCell.querySelector('.fsp-m-sub')
    const cr = cap ? cap.getBoundingClientRect() : null
    const hit = cr ? document.elementFromPoint(cr.left + 4, cr.top + cr.height / 2) : null
    return { gridBottom: Math.round(gr.bottom), last: Math.round(last), hitOwn: Boolean(hit && lastCell.contains(hit)), viewport: innerHeight }
  }, LIB)

  // ---- the approval's mandatory fixes 1-5 ----
  const fixes = () => page.evaluate(l => {
    const root = document.querySelector(l.trim())
    const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
    const tiles = [...root.querySelectorAll('[data-testid="media-tile"], [data-testid="media-file-tile"]')].filter(vis)
    // 1: the two Sample-film-10_… exports show the segment that tells them apart, whole
    const longs = tiles.filter(t => /Sample-film-10_(video|deliver)_free/.test(t.dataset.id || ''))
    const keys = longs.map(t => { const k = t.querySelector('[data-part="key"]'); const n = t.querySelector('.fml-name'); return k ? { key: k.textContent, whole: k.scrollWidth <= k.clientWidth + 1 && k.getBoundingClientRect().right <= n.getBoundingClientRect().right + 1 && k.getBoundingClientRect().left >= n.getBoundingClientRect().left - 1 } : null })
    // 4: every corner badge says what it means
    const tipOf = b => b.getAttribute('title') || (b.querySelector('[title]') || { getAttribute: () => '' }).getAttribute('title') || ''
    const badges = [...root.querySelectorAll('.fml-bdg')].filter(vis).map(b => tipOf(b))
    const badTips = badges.filter(t => !/^(Kept|Made by Hermes|In the cut|Rejected|Length \d|\d+ control layers?)/.test(t))
    // 5: waveforms where data exists; no flat line
    const wave = id => { const t = tiles.find(x => (x.dataset.id || '').includes(id)); if (!t) return null; const svg = t.querySelector('svg.fsp-snd-svg'); return { buckets: svg ? Number(svg.dataset.buckets) : 0, flat: Boolean(t.querySelector('.fsp-snd-flat')), glyph: Boolean(t.querySelector('[data-testid="media-sound-none"]')) } }
    // 2: Keep is the flag everywhere: the sidebar row, the tile badge (rating keeps the star)
    const FLAG = 'M6 21V4'
    const keptRow = root.querySelector('[data-bin-row="kept"]')
    return { keys, badges: badges.length, badTips, gulls: wave('c3c3'), pad: wave('harbour-pad'), room: wave('ambience-room'),
      // at 496 the sidebar is the bar's native place select (an <option> holds no icon): only where the sidebar is drawn
      sideFlag: keptRow ? keptRow.innerHTML.includes(FLAG) : Boolean(root.querySelector('select[data-testid="media-lib-bin"]')), tileFlag: Boolean(root.querySelector('[data-testid="media-tile-kept"]') && root.querySelector('[data-testid="media-tile-kept"]').innerHTML.includes(FLAG)) }
  }, LIB)
  const panelFacts = () => page.evaluate(l => {
    const d = document.querySelector(l + '[data-testid="media-inspector"]')
    if (!d) return null
    const FLAG = 'M6 21V4'
    const keep = d.querySelector('[data-testid="media-keep"]')
    const acts = [...d.querySelectorAll('[data-testid="media-actions"] button, [data-testid="media-actions"] [role="status"]')].filter(e => e.getBoundingClientRect().width > 0)
    const look = e => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderTopColor, s.fontWeight, Math.round(e.getBoundingClientRect().height)].join('|') }
    const prim = [...d.querySelectorAll('.fw-btn-primary, .is-primary')].filter(e => e.getBoundingClientRect().width > 0)
    return { keepFlag: Boolean(keep && keep.innerHTML.includes(FLAG)), keepStar: Boolean(keep && /[★☆]/.test(keep.textContent)), looks: [...new Set(acts.map(look))], acts: acts.map(e => e.textContent.trim()), prim: prim.map(e => e.textContent.trim()) }
  }, LIB)

  const chromeTest = () => page.evaluate(l => {
    // A Hermes surface above the window (a popover, a tooltip, the chat drawer) sits in the host's stacking order at
    // z-index 50 (Radix popovers, the desktop's drawers); the suite must never paint over it.
    const root = document.querySelector(l.trim()); const r = root.getBoundingClientRect()
    const host = document.createElement('div'); host.id = 'w36-host-pop'
    host.style.cssText = `position:fixed;z-index:50;left:${r.left + r.width / 2 - 60}px;top:${r.top + r.height / 2 - 30}px;width:120px;height:60px;background:#808080`
    document.body.appendChild(host)
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    const ok = hit === host
    host.remove()
    const z = getComputedStyle(root.closest('.fsp-slot') || root).zIndex
    return { ok, z, hit: hit ? (hit.dataset.testid || hit.className || hit.tagName) : null }
  }, LIB)

  if (lateThumb) {
    await boot(1456)
    const clip = RESULTS[6].item_id, picture = RESULTS[0].item_id
    const tile = id => `${LIB}[data-testid="media-tile"][data-id="${id}"]`
    await libSetTypes(page, ['video'], LIB)
    await page.locator(tile(clip)).waitFor({ state: 'visible', timeout: 8000 })
    await page.waitForFunction(() => typeof window.__lateThumb.release === 'function', null, { timeout: 8000 })
    await page.evaluate(() => { window.__lateThumb.showPicture = true })
    await libSetTypes(page, ['image'], LIB)
    await page.locator(tile(clip)).waitFor({ state: 'detached', timeout: 8000 })
    const pictureImg = `${tile(picture)} img`
    await page.locator(pictureImg).waitFor({ state: 'visible', timeout: 8000 })
    const painted = async (img) => {
      await img.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 })
      const g = canvas.getContext('2d'); g.drawImage(img, 0, 0, 1, 1)
      return { src: img.currentSrc, pixel: Array.from(g.getImageData(0, 0, 1, 1).data) }
    }
    await page.locator(tile(picture)).evaluate(tile => { window.__lateThumb.tile = tile })
    const before = await page.locator(pictureImg).evaluate(painted)
    const fixture = await page.evaluate(() => ({ src: window.__lateThumb.picture, answered: window.__lateThumb.answered.slice() }))
    PL.step(before.src === fixture.src && before.pixel[2] > before.pixel[0] && JSON.stringify(fixture.answered) === JSON.stringify([picture]),
      'Picture tile paints its own blue preview while the clip request is held', { id: 'picture-before-clip', observed: { pixel: before.pixel, matches: before.src === fixture.src, answered: fixture.answered } })
    await page.evaluate(() => window.__lateThumb.release())
    await page.waitForFunction(id => window.__lateThumb.answered.includes(id), clip, { timeout: 8000 })
    // Let the delivered promise and the renderer process the late response, then read the mounted tile again.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const after = await page.locator(pictureImg).evaluate(painted)
    const trace = await page.evaluate(selector => ({ calls: window.__lateThumb.calls, answered: window.__lateThumb.answered,
      filter: document.querySelector('[data-testid="media-lib-type"]').value,
      inspector: Boolean(document.querySelector('[data-testid="media-inspector"]')),
      mounted: window.__lateThumb.tile === document.querySelector(selector) }), tile(picture))
    const expectedCalls = [clip, picture].map(id => ['/media/feed/thumb', id, `film_owner:${PROJECT.project_id}`, 320])
    PL.step(trace.mounted && after.src === before.src && JSON.stringify(after.pixel) === JSON.stringify(before.pixel),
      'Late clip preview does not replace the mounted picture tile', { id: 'picture-after-clip', observed: { before: before.pixel, after: after.pixel } })
    PL.step(JSON.stringify(trace.answered) === JSON.stringify([picture, clip]) &&
      JSON.stringify(trace.calls) === JSON.stringify(expectedCalls) && trace.filter === 'image' && !trace.inspector,
      'Both thumbnail replies delivered in reverse order, with no poster or whole-picture fallback', { id: 'clip-delivery', observed: trace })
    if (PL.SHOTS) {
      fs.mkdirSync(PL.SHOTS, { recursive: true })
      await page.locator(tile(picture)).screenshot({ path: path.join(PL.SHOTS, 'late-take-thumb.png') })
    }
    return
  }

  for (const size of SIZES) {
    for (const mode of MODES) {
      await boot(size)
      await theme(page, mode); await settle()
      const tag = `${size}/${mode}`
      // The folder files are read with the project (the column's rule): show All media.
      const F = await facts()
      await shot(`w36m-grid-${size}-${mode}`)
      if (has('counts')) {
        const allNs = F.numbers.filter(x => x.what === 'All media' || x.what === 'All')
        const distinct = [...new Set(allNs.map(x => x.n))]
        PL.step(distinct.length === 1 && distinct[0] === FILES.length + RESULTS.length && F.bins.cut != null && F.bins.cut + F.bins.uncut === F.bins.all,
          `${at} counts ${tag} (GEM-232 1): one number for everything (${FILES.length + RESULTS.length}) wherever it is printed, In the cut + Not in the cut = All media ${JSON.stringify({ numbers: F.numbers, bins: F.bins })}`)
      }
      if (has('location')) PL.step(F.locPressed.length === 1 && F.chips === 0 && F.repeatLines === 0,
        `${at} location ${tag} (GEM-232 2): the current place is marked once (pressed ${JSON.stringify(F.locPressed)}, folder/scope chips ${F.chips}, tile lines repeating the project folder ${F.repeatLines})`)
      if (has('marks')) PL.step(F.kept.length <= 1 && F.rejected.length <= 1,
        `${at} marks ${tag} (GEM-232 3): Kept and Rejected are offered once each ${JSON.stringify({ kept: F.kept, rejected: F.rejected })}`)
      if (has('toolbar')) PL.step(F.rows.length === 1 && F.styles.length <= 3 && F.sortLayersSameRow !== false,
        `${at} toolbar ${tag} (GEM-232 4): one toolbar row (${F.rows.length} rows at y ${JSON.stringify(F.rows)}), at most 3 control styles (${JSON.stringify(F.styles)}), Sort and Layers on one line (${F.sortLayersSameRow})`)
      if (has('inspector')) PL.step(!F.detail || (F.detail.w === 0),
        `${at} inspector ${tag} (GEM-232 5): nothing selected shows no inspector (no empty "No file selected" panel) ${JSON.stringify(F.detail)}`)
      if (has('video')) {
        const bad = F.videos.filter(v => v.fit !== 'contain' || !/^\d+:\d\d$/.test(v.dur))
        PL.step(F.videos.length >= 4 && bad.length === 0,
          `${at} video ${tag} (GEM-232 6): every video tile is aspect-fit (contain) and shows its length m:ss (${F.videos.length} videos, wrong ${JSON.stringify(bad.slice(0, 4))})`)
      }
      if (has('names')) PL.step(Boolean(F.longName && F.longName.parts >= 2 && F.longName.tailWhole && F.longName.headSeen),
        `${at} names ${tag} (GEM-232 7): a long file name is cut in the middle: its start and its whole end (date, extension) stay visible ${JSON.stringify(F.longName)}`)
      if (has('compare') && !F.views.length) {
        // at 496 the View switch sits in View options: open it, read the views, close it
        const opts = await page.$(LIB + '[data-testid="media-lib-more"]')
        if (opts) { await opts.click().catch(() => {}); await wait(l => document.querySelector(l + '[data-testid="media-lib-more-menu"]'), LIB, 3000)
          F.views = await page.evaluate(l => [...document.querySelectorAll(l + '[data-testid^="media-lib-view-"]')].map(e => ({ id: e.dataset.view, label: (e.getAttribute('aria-label') || e.innerText || '').trim(), title: e.getAttribute('title') || '' })), LIB)
          await opts.click().catch(() => {}) }
      }
      if (has('compare')) PL.step(F.views.length > 0 && !F.views.some(v => /^Compare$/.test(v.label)) && F.views.some(v => v.id === 'compare' && /side by side/i.test(v.label + ' ' + v.title)),
        `${at} compare ${tag} (critic 3 #17): Media's two-picture view is named for what it does (Side by side), never the bare "Compare" Image and Video use for other things ${JSON.stringify(F.views)}`)

      if (has('captions') || has('lines') || has('badges') || has('hermes') || has('controls')) {
        const H = await house()
        if (has('captions')) PL.step(H.n >= 9 && H.capH.length === 1,
          `${at} captions ${tag} (HANDWRITING 6, GEM-213): every tile's caption has one height (heights ${JSON.stringify(H.capH)} over ${H.n} tiles)`)
        if (has('lines')) {
          const bad = H.lines.filter(l => l.length !== 1 || !/^(Picture|Video|Sound) · \S/.test(l[0]) || /\bago\b|minutes|seed|\d+(\.\d+)? s\b|›|KB|MB/.test(l[0]))
          PL.step(H.lines.length >= 9 && bad.length === 0, `${at} lines ${tag} (HANDWRITING 7, 8, 22): one sub line per tile, "Type · source", no time ago, seed, size, path or second length ${JSON.stringify(bad.slice(0, 5))}`)
        }
        if (has('badges')) PL.step(H.keptFlag === true && /4/.test(H.keptRate || '') && H.inCutTiles >= 8,
          `${at} badges ${tag} (HANDWRITING 9, GEM-232 marks): Kept, rating and In the cut are visible on the tiles (kept flag ${H.keptFlag}, rating "${H.keptRate}", in-cut tiles ${H.inCutTiles} of 8)`)
        if (has('hermes')) PL.step(Boolean(H.hermesMark && H.hermesMark.w <= 20 && H.hermesMark.h <= 20 && H.hermesMark.right <= 8 && H.hermesMark.top <= 8) && H.othersMark === 0,
          `${at} hermes ${tag} (GEM-231): the take Hermes made carries the shared 14 px mark top right, the artist's work none ${JSON.stringify({ mark: H.hermesMark, others: H.othersMark })}`)
        if (has('controls')) PL.step(H.ctl.length >= 1 && H.ctl.every(c => /^28\/(field|seg) token$/.test(c)) && H.labelled.length === 0,
          `${at} controls ${tag} (HANDWRITING 1, 3): search, selects and segments are 28 px with the house radius tokens (fields --fw-r1, segments --fw-r-track) (${JSON.stringify(H.ctl)}), no "Layers:"-style prefixes in the bar ${JSON.stringify(H.labelled)}`)
      }

      if (has('distinct') || has('tips') || has('wave') || has('keepflag')) {
        const X = await fixes()
        if (has('distinct')) PL.step(X.keys.length === 2 && X.keys.every(k => k && k.whole) && X.keys[0].key !== X.keys[1].key && X.keys.some(k => /video/.test(k.key)) && X.keys.some(k => /deliver/.test(k.key)),
          `${at} distinct ${tag} (approval 1): two names that end alike show, whole, the segment that tells them apart ${JSON.stringify(X.keys)}`)
        if (has('tips')) PL.step(X.badges >= 10 && X.badTips.length === 0, `${at} tips ${tag} (approval 4): every corner badge has a tooltip naming its meaning (${X.badges} badges, unclear ${JSON.stringify(X.badTips.slice(0, 4))})`)
        if (has('wave')) PL.step(Boolean(X.gulls && X.gulls.buckets >= 32 && X.pad && X.pad.buckets >= 32 && X.room && !X.room.flat && X.room.glyph && !X.gulls.flat && !X.pad.flat),
          `${at} wave ${tag} (approval 5): sounds with peaks draw their waveform, a sound without data its sound glyph, never a flat line ${JSON.stringify({ gulls: X.gulls, pad: X.pad, room: X.room })}`)
        if (has('keepflag')) PL.step(X.sideFlag && X.tileFlag, `${at} keepflag ${tag} (approval 2): Kept is the flag in the sidebar and on the tile ${JSON.stringify({ side: X.sideFlag, tile: X.tileFlag })}`)
      }
      if (has('scroll')) {
        const R = await scrollEnd()
        await shot(`w36m-end-${size}-${mode}`)
        PL.step(Boolean(R && R.last <= R.gridBottom + 1 && R.hitOwn), `${at} scroll ${tag} (HANDWRITING 12): scrolled to the end the last row is whole above every footer ${JSON.stringify(R)}`)
        await page.evaluate(l => { const g = document.querySelector(l + '[data-testid="media-grid"]'); if (g) g.scrollTop = 0 }, LIB)
      }
      if (has('chrome')) { const c = await chromeTest(); PL.step(c.ok, `${at} chrome ${tag} (GEM-232 8): a Hermes surface above the window stays above the library (hit ${c.hit}, slot z-index ${c.z})`) }

      // one selected item: the inspector shows it, aligned with the work area (never starting mid-bar)
      if (has('inspector') || has('empty')) {
        const pic = page.locator(LIB + '[data-testid="media-tile"][data-kind="image"]').first()
        await pic.click().catch(() => {})
        await wait(l => { const d = document.querySelector(l + '[data-testid="media-detail"]'); return d && d.getBoundingClientRect().width > 0 && d.dataset.kind }, LIB, 5000)
        const S = await facts()
        await shot(`w36m-selected-${size}-${mode}`)
        if (has('inspector')) PL.step(Boolean(S.detail && S.detail.kind === 'image' && (size < 900 || Math.abs(S.detail.y - S.shellTop) <= 1)),
          `${at} inspector ${tag} (GEM-232 5): a selected picture opens its inspector, its top on the work area's top (${S.detail && S.detail.y} vs ${S.shellTop}) ${JSON.stringify(S.detail)}`)
        if (has('head') || has('primary')) {
          const I = await insp()
          if (has('head')) PL.step(Boolean(I && /shot-0\d\.png/.test(I.head) && /^Picture · /.test(I.meta)),
            `${at} head ${tag} (HANDWRITING 16, Tafel 4): the inspector's head names the item and its type line ${JSON.stringify(I && { head: I.head, meta: I.meta })}`)
          if (has('primary')) PL.step(Boolean(I) && I.prim.length === 0 && !/not recorded/i.test(I.text),
            `${at} primary ${tag} (HANDWRITING 18): an imported picture (no recorded settings) offers no primary and prints no "not recorded" rows ${JSON.stringify(I && { prim: I.prim, text: I.text.slice(0, 160) })}`)
        }
        if (has('keepflag') || has('emphasis')) {
          await page.mouse.move(1, 1) // the resting look: no button under the pointer (a hover is not an emphasis)
          await wait(() => !document.querySelector('[data-testid="media-inspector"] button:hover'), '', 2000)
          // ... and no colour transition still running in the inspector (a mid-fade colour is not a look)
          await page.evaluate(() => Promise.all(document.getAnimations().filter(a => a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('[data-testid="media-inspector"]')).map(a => a.finished.catch(() => null))))
          const P = await panelFacts()
          if (has('keepflag')) PL.step(Boolean(P && P.keepFlag && !P.keepStar), `${at} keepflag ${tag} (approval 2): the inspector's Keep is the flag, no star ${JSON.stringify(P && { flag: P.keepFlag, star: P.keepStar })}`)
          if (has('emphasis')) PL.step(Boolean(P && P.looks.length === 1 && P.prim.length === 0 && P.acts.length >= 2), `${at} emphasis ${tag} (approval 3): the actions (Keep, Open large, Use in Video) look alike, none emphasized, no primary for an imported picture ${JSON.stringify(P && { looks: P.looks, acts: P.acts, prim: P.prim })}`)
        }
        if (has('empty')) {
          // critic run 3 #10: a filter that removes the selection clears the inspector
          const running = await page.$(LIB + '[data-testid="media-bin"][data-bin="running"], ' + LIB + '[data-bin-row="running"]')
          if (running) await running.click().catch(() => {})
          else { const sel = await page.$(LIB + '[data-testid="media-lib-bin"]'); if (sel) await sel.selectOption('running').catch(() => {}) }
          await wait(l => !document.querySelector(l + '[data-testid="media-tile"]'), LIB, 4000)
          await settle()
          const E = await facts()
          await shot(`w36m-empty-${size}-${mode}`)
          PL.step(E.tiles === 0 && (!E.detail || !E.detail.kind) && (!E.detail || E.detail.actions <= 1),
            `${at} empty ${tag} (critic 3 #10): a filter that hides the selected picture clears the inspector (no actions for a picture outside the filter) ${JSON.stringify({ tiles: E.tiles, detail: E.detail })}`)
        }
      }
    }
  }

  // List view (GEM-213: Resolve's grid / list switch) and calm loading (GEM-212), once at 1456 dark.
  if ((has('list') || has('loading') || has('emphasis') || has('colhead')) && SIZES.includes(1456)) {
    await boot(1456)
    await theme(page, MODES[0]); await settle()
    if (has('list')) {
      const sw = await page.$(LIB + '[data-testid="media-lib-view-list"]')
      if (sw) await sw.click().catch(() => {})
      await wait(l => document.querySelector(l + '[data-testid="media-grid"][data-view="list"]'), LIB, 4000)
      await settle()
      const L = await page.evaluate(l => { const rows = [...document.querySelectorAll(l + '[data-testid="media-grid"][data-view="list"] [data-testid="media-tile"], ' + l + '[data-testid="media-grid"][data-view="list"] [data-testid="media-file-tile"]')]
        return { rows: rows.length, h: [...new Set(rows.map(r => Math.round(r.getBoundingClientRect().height)))], view: (document.querySelector(l + '[data-testid="media-lib-view-list"]') || {}).getAttribute ? document.querySelector(l + '[data-testid="media-lib-view-list"]').getAttribute('aria-pressed') : null } }, LIB)
      await shot(`w36m-list-1456-${MODES[0]}`)
      PL.step(Boolean(sw) && L.rows === FILES.length + RESULTS.length && L.h.length === 1 && L.view === 'true',
        `${at} list (HANDWRITING 5, GEM-213): the View switch has a List; every item is one row of one height ${JSON.stringify(L)}`)
      const g = await page.$(LIB + '[data-testid="media-lib-view-grid"]'); if (g) await g.click().catch(() => {})
    }

    // approval 3: a take (Open in Video does something) has exactly one primary
    if (has('emphasis')) {
      await page.click(LIB + '[data-testid="media-tile"][data-id="studio:' + 'a1'.repeat(16) + '"]').catch(() => {})
      await wait(l => { const d = document.querySelector(l + '[data-testid="media-detail"]'); return d && d.dataset.kind === 'video' }, LIB, 4000)
      const P = await panelFacts()
      PL.step(Boolean(P && P.prim.length === 1 && /Open in Video/.test(P.prim[0])), `${at} emphasis take (approval 3): a take's inspector has one primary, Open in Video ${JSON.stringify(P && P.prim)}`)
    }
    // GEM-217 (approved): the Media column head is Media · Filter (search inside) · Open library · Hide; Import… in the library sidebar
    if (has('colhead')) {
      const imp = await page.$(LIB + '[data-testid="media-lib-import"]')
      await page.click('[data-testid="media-back"]').catch(() => {})
      await wait(() => document.querySelector('.fmc-head'), null, 6000)
      await settle()
      const C = await page.evaluate(() => { const h = document.querySelector('.fmc-head'); if (!h) return null
        const btns = [...h.querySelectorAll('button')].filter(b => b.getBoundingClientRect().width > 0)
        const lib = document.querySelector('[data-testid="frame-bar"] [data-testid="film-suite-media-tab"]'), tog = document.querySelector('[data-testid="frame-bar"] [data-testid="media-col-show"]')
        return { btns: btns.map(b => b.getAttribute('aria-label')), libGlyph: lib ? lib.innerHTML : '', togGlyph: tog ? tog.innerHTML : '' } })
      const flt = await page.$('[data-testid="media-col-filter"]')
      if (flt) await flt.click().catch(() => {})
      await wait(() => document.querySelector('[data-testid="media-col-filter-menu"]'), null, 3000)
      const search = await page.evaluate(() => Boolean(document.querySelector('[data-testid="media-col-filter-menu"] input[data-testid="media-col-search"]')))
      await shot(`w36m-colhead-1456-${MODES[0]}`)
      PL.step(Boolean(C && JSON.stringify(C.btns) === '["Filter"]' && C.libGlyph && C.togGlyph && C.libGlyph !== C.togGlyph && !/M14 4\.5h5\.5V10/.test(C.libGlyph) && search && imp) /* Design change w39-p2-chrome (maintainer review): the head is Filter only; the library and the column toggle are the bar's two buttons with different glyphs. Was Filter · Open library · Hide */,
        `${at} colhead (GEM-217): the column head is Filter (search inside); the bar's library (not the fullscreen arrows) and column toggle differ; Import… sits in the library sidebar ${JSON.stringify({ C: C && C.btns, search, libImport: Boolean(imp) })}`)
    }
    if (has('loading')) {
      // the first feed read is held: what shows while Media reads is skeletons at the final tile size
      await boot(1456, true)
      await theme(page, MODES[0])
      await wait(l => document.querySelector(l + '[data-testid="media-skeleton"], ' + l + '[data-testid="media-grid"]'), LIB, 6000)
      await settle()
      const S = await page.evaluate(l => { const sk = [...document.querySelectorAll(l + '[data-testid="media-skeleton"]')]; const frame = sk[0] && sk[0].querySelector('.fml-frame')
        return { skeletons: sk.length, w: frame ? Math.round(frame.getBoundingClientRect().width) : 0, h: frame ? Math.round(frame.getBoundingClientRect().height) : 0, words: (document.querySelector(l + '[data-testid="media-grid"]') || {}).innerText || '' } }, LIB)
      await shot(`w36m-loading-1456-${MODES[0]}`)
      await page.evaluate(() => { window.__w36mHold = false; for (const r of window.__w36mWaiting || []) r(); window.__w36mWaiting = [] })
      await wait(l => document.querySelectorAll(l + '[data-testid="media-tile"]').length >= 9, LIB, 8000)
      const T = await page.evaluate(l => { const f = document.querySelector(l + '[data-testid="media-tile-frame"]'); return f ? { w: Math.round(f.getBoundingClientRect().width), h: Math.round(f.getBoundingClientRect().height) } : null }, LIB)
      PL.step(S.skeletons >= 8 && !S.words.trim() && T && Math.abs(S.w - T.w) <= 1 && Math.abs(S.h - T.h) <= 1,
        `${at} loading (GEM-212): while Media reads, skeleton tiles at the final size and no sentence; the tiles take their place ${JSON.stringify({ S, T })}`)
    }
  }
  PL.frame = null
}
