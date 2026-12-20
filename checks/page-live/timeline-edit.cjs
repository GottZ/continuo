'use strict'
// Film Suite page-live section TlEdit (run alone with --only TlEdit): hand editing on the Timeline
// (BUILD-SPEC fs-tl2 §3-§5, §9). Fixture: short-film-like cut (checks/fixtures/timeline/sample-cut.json,
// 12 V1 clips of 8-54 f, one overlay, a song with a beat every 12 f and a downbeat every 48 f).
// The fake /projects/timeline/apply runs the REAL ops twin in the page (page-live/timeline-fake.cjs),
// so every gesture is read back from the document the algebra produced. Every gesture runs at
// 1600x1000 and in the 496 px split pane (P10). The op lists of the gestures are pinned in
// checks/fixtures/timeline/artist-ops/*.json; tests/backend/test_timeline_artist_parity.py sends
// the same lists through the agent tool and must get the same documents (P12).
// TL_RECORD=1 rewrites those fixture files from this run (never in the gate).
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const FIX = path.join(__dirname, '..', 'fixtures', 'timeline')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(FIX, 'sample-cut.json'), 'utf8'))
  const RECORD = process.env.TL_RECORD === '1'
  const PROJECT = { project_id: 'prj_' + '7'.repeat(32), name: 'Night Drive', revision: 1, shoot: { revision: 1, state: {} } }
  const SHA = 'c'.repeat(64)
  const LENS = SAMPLE_CUT.state.timelines[0].tracks[0].items.map(i => i.duration_frames)
  const STARTS = LENS.reduce((a, d, i) => (a.push(i ? a[i - 1] + LENS[i - 1] : 0), a), [])
  const canon = v => JSON.stringify(sort(v))
  function sort(v) { if (Array.isArray(v)) return v.map(sort); if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])); return v }
  const BUNDLE = opsBundle(PL.NM, ROOT)
  const INJECT = new Function(BUNDLE)
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && url.startsWith('/projects/timeline/')) {
        T.calls.push({ url, body: JSON.parse(JSON.stringify(body)) })
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-10-20T12:00:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: [] }
        if (url === '/projects/timeline/revisions') { const kept = T.kept && T.kept[body.revision]; return kept ? { exists: true, revision: body.revision, updated_at: '2026-10-20T11:00:00Z', label: (T.labels || {})[body.revision] || '', by: 'artist', state: kept } : { error: { code: 'revision_unknown', message: `revision ${body.revision} is not kept`, retryable: false, next: '' } } }
        if (url === '/projects/timeline/write') {
          if (body.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'the timeline is at revision ' + T.revision } }
          T.kept = T.kept || {}; T.kept[T.revision] = T.state; T.revision += 1; T.state = body.state; T.by = body.by; T.label = body.label
          ;(T.labels = T.labels || {})[T.revision] = body.label
          return { revision: T.revision, updated_at: '2026-10-20T12:00:00Z', created: [], removed: [], changed: [] }
        }
        if (url === '/projects/timeline/apply' && T.agentBefore && body.by === 'artist') { const ops = T.agentBefore; T.agentBefore = null; const a = window.__tlApply(T, { expected_revision: T.revision, ops, by: 'hermes' }); if (!a.error) (T.labels = T.labels || {})[T.revision] = a.label }
        if (url === '/projects/timeline/apply') { const out = window.__tlApply(T, body); if (!out.error && !out.dry_run) (T.labels = T.labels || {})[T.revision] = out.label; return out }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      if (T && body.track_sha256 === 'c'.repeat(64)) {
        if (url === '/music/evidence/import-v6') return { ok: true, evidence_id: 'e'.repeat(64) }
        if (url === '/music/waveform') return { ok: true, waveform: { schema: 'studio.music-waveform/1', track_sha256: body.track_sha256, estimated_effective_bucket_rate_hz: 50, requested_bucket_rate_hz: 200, bucket_count: 1500, duration_seconds: 30, buckets: Array.from({ length: 1500 }, (_, i) => { const a = 0.12 + 0.75 * Math.abs(Math.sin(i / 23)); return [-a, a * 0.9] }) } }
        if (url === '/music/map/resolve') return { ok: true, map: window.__tlMap }
      }
      if (T && url === '/media/feed/poster') { const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.fillStyle = '#6a8'; g.fillRect(0, 0, 64, 36); return { mime_type: 'image/png', data_base64: c.toDataURL('image/png').split(',')[1] } }
      return base(url, opts)
    }
  }
  // w4-cutdel item 1 (board E5-A, replaced behaviour): the Cut at 496 opens at 2x Fit with V2 and A1 hidden
  // (measured in TlCutDel); these edit steps work on the fitted view, so a 496 boot presses Shift+Z (Fit) first.
  const boot = async (vp, extra = {}, keepStorage = false) => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(keep => { if (!keep) for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false }, keepStorage)
    PL.shootLive = false
    await PL.install('full', { before: [INJECT, FAKE] })
    await page.evaluate(([state, map, extra]) => { window.__tlMap = map; window.__tl = Object.assign({ calls: [], revision: 1, state, kept: {}, applied: [] }, extra) }, [SAMPLE_CUT.state, SAMPLE_CUT.map, extra])
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 911 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
    await page.waitForTimeout(500)
    if (vp.width === 496) { await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL); await page.keyboard.press('Shift+Z'); await page.waitForTimeout(200) }
  }
  const geo = () => page.evaluate(s => {
    const l = document.querySelector(s + '[data-testid="tl-lanes"]'), r = l.getBoundingClientRect(), rows = {}
    let y = r.top
    for (const h of document.querySelectorAll(s + '.tlv-head')) { const hh = h.getBoundingClientRect().height; rows[h.dataset.row] = { y, h: hh, mid: y + hh / 2 }; y += hh }
    return { x: r.left, y: r.top, w: r.width, r: r.right, ppf: Number(l.dataset.ppf), start: Number(l.dataset.start), rows }
  }, TL)
  const T = () => page.evaluate(() => { const t = window.__tl; return { revision: t.revision, state: t.state, by: t.by, label: t.label, applied: t.applied.length, calls: t.calls.length } })
  const v1 = st => st.timelines[0].tracks[0].items
  const settle = async () => {
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="tl"]'); return e && e.dataset.revision === String(window.__tl.revision) && !e.dataset.busy }, TL, { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(120)
  }
  const appliedSince = n => page.evaluate(n => window.__tl.applied.slice(n), n)
  const callsSince = n => page.evaluate(n => window.__tl.calls.slice(n).filter(c => c.url !== '/projects/timeline/read').map(c => ({ url: c.url.replace('/projects/timeline/', ''), body: c.body })), n)
  const readout = () => page.evaluate(s => (document.querySelector(s + '[data-testid="tl-selection"]') || {}).textContent || '', TL)
  const note = () => page.evaluate(s => (document.querySelector(s + '[data-testid="tl-edit-note"]') || {}).textContent || '', TL)
  // One pointer drag on the lanes; reports what showed during it and how many writes happened before release.
  const drag = async (x0, y, xs, { alt = false, ctrl = false, shot = '', markAt = null, farAt = null } = {}) => {
    const n0 = (await T()).applied
    if (ctrl) await page.keyboard.down('Control')
    await page.mouse.move(x0, y); await page.mouse.down()
    if (alt) await page.keyboard.down('Alt')
    for (const x of xs) await page.mouse.move(x, y, { steps: 4 })
    await page.waitForTimeout(80)
    const during = await page.evaluate(s => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'); return { text: document.querySelector(s + '[data-testid="tl-selection"]').textContent, snap: l.dataset.snap, limit: l.dataset.limit, drag: l.dataset.drag } }, TL)
    during.writes = (await T()).applied - n0
    if (shot) {
      // Mid-drag evidence (button still down): the snap line in the canvas pixels at the snap frame
      // (every lane row: ruler, V1, music) and the readout in the bar, then the screenshot.
      during.line = await page.evaluate(s => {
        const l = document.querySelector(s + '[data-testid="tl-lanes"]'), c = document.querySelector(s + '[data-testid="tl-canvas"]'), k = c.width / c.getBoundingClientRect().width
        if (l.dataset.snap === '') return null
        const px = (Number(l.dataset.snap) - Number(l.dataset.start)) * Number(l.dataset.ppf), g = c.getContext('2d')
        const heads = [...document.querySelectorAll(s + '.tlv-head')], top = heads[0].getBoundingClientRect().top
        return heads.map(h => { const r = h.getBoundingClientRect(), d = g.getImageData(Math.round(px * k), Math.round((r.top - top + r.height / 2) * k), 1, 1).data; return [h.dataset.row, d[0] > 200 && d[1] > 160 && d[2] < 120] })
      }, TL)
      // t3-0: the edited edge is a bracket in the trim colour (--ui-green token, not the selection
      // white) while the drag runs: columns just inside the edge(s) at markAt are trim-coloured over
      // the V1 row (top tick, middle bar, bottom tick); the far edge of the clip (`farAt`) is not.
      during.mark = markAt === null ? null : await page.evaluate(([s, f, far]) => {
        const l = document.querySelector(s + '[data-testid="tl-lanes"]'), c = document.querySelector(s + '[data-testid="tl-canvas"]'), k = c.width / c.getBoundingClientRect().width, g = c.getContext('2d')
        const heads = [...document.querySelectorAll(s + '.tlv-head')], top = heads[0].getBoundingClientRect().top, v1 = heads.find(h => h.dataset.row === 'track:V1').getBoundingClientRect()
        const tok = getComputedStyle(document.querySelector(s + '[data-testid="tl"]')).getPropertyValue('--ui-green').trim()
        const want = [parseInt(tok.slice(1, 3), 16), parseInt(tok.slice(3, 5), 16), parseInt(tok.slice(5, 7), 16)]
        const at = (px, y) => { const d = g.getImageData(Math.round(px * k), Math.round(y * k), 1, 1).data; return [d[0], d[1], d[2]] }
        const isTrim = p => Math.abs(p[0] - want[0]) + Math.abs(p[1] - want[1]) + Math.abs(p[2] - want[2]) <= 24
        const y0 = v1.top - top, h = v1.height, ys = [y0 + 2.5, y0 + h / 2, y0 + h - 2.5]
        const X = fr => (fr - Number(l.dataset.start)) * Number(l.dataset.ppf)
        // 2 px inside the 3 px bar, clear of the 2 px snap line drawn on the edge.
        const px = X(f), side = dx => ys.map(y => (isTrim(at(px + dx, y)) ? 1 : 0)).join('')
        const farPx = far === null ? null : X(far)
        const farHit = farPx === null ? null : ys.map(y => (isTrim(at(farPx + (far < f ? 1.5 : -1.5), y)) ? 1 : 0)).join('')
        const farColor = farPx === null ? null : at(farPx + (far < f ? 1.5 : -1.5), y0 + h / 2)
        return { at: f, px: Math.round(px * 10) / 10, token: tok, left: side(-2), right: side(2), far: farHit, farColor, brackets: JSON.parse(c.dataset.brackets || 'null') }
      }, [TL, markAt, farAt])
      during.bar = await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl-selection"]'), fr = document.querySelector(s + '[data-testid="tl-frame-no"]'); const r = e.getBoundingClientRect(), f = fr.getBoundingClientRect(), cs = getComputedStyle(e)
        const range = document.createRange(); range.selectNodeContents(e); const tr = range.getBoundingClientRect()
        return { visible: r.width > 0 && r.height > 0, text: e.textContent, frame: fr.textContent, gap: Math.round((tr.left - f.right) * 10) / 10, rule: cs.borderLeftStyle === 'solid' && parseFloat(cs.borderLeftWidth) >= 1 ? cs.borderLeftColor : '' } }, TL)
      await PL.shot(shot)
    }
    await page.mouse.up()
    if (alt) await page.keyboard.up('Alt')
    if (ctrl) await page.keyboard.up('Control')
    await page.waitForFunction(n => window.__tl.applied.length > n, n0, { timeout: 3000 }).catch(() => {})
    await settle()
    return during
  }
  // Ctrl+Z after a gesture: the document is the sample fixture again (deep-equal).
  const undoBack = async (want = SAMPLE_CUT.state) => {
    const c0 = (await T()).calls
    await page.keyboard.press('Control+z'); await settle()
    const t = await T()
    return { same: canon(t.state) === canon(want), calls: (await callsSince(c0)).map(c => c.url), note: await note() }
  }
  // `start` (T2c): { state, resolve } when the gesture starts from another cut than sample-cut.json;
  // resolve = the media facts the route's resolver adds to a take op (swap_take, insert).
  const pinOps = (name, ops, after, start = null) => {
    const file = path.join(FIX, 'artist-ops', name + '.json')
    const head = start ? { name, before: 'inline', before_state: start.state, resolve: start.resolve } : { name, before: 'sample-cut.json' }
    if (RECORD) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...head, ops, after }, null, 1) + '\n') }
    const pinned = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
    return Boolean(pinned) && canon(pinned.ops) === canon(ops) && canon(pinned.after) === canon(after) && canon(pinned.before_state || null) === canon(start ? start.state : null)
  }

  // Grab points: the edge zone is min(7 px, clip/3) per side, the roll zone min(2.5 px, cut zone).
  const edgeOff = (g, frames) => (2.5 + Math.min(7, frames * g.ppf / 3)) / 2 + 0.25
  const SIZES = [{ width: 1600, height: 1000 }, { width: 496, height: 1000 }]
  // A drag starts after 3 px (no edit from a click's jitter): at 1.4 px/f (496 px) the small drags use 3 f.
  const small = g => (g.ppf * 2 >= 3.5 ? 2 : 3)

  for (const vp of SIZES) {
    const W = vp.width
    await boot(vp)
    let g = await geo()
    const x = f => g.x + (f - g.start) * g.ppf
    const yV1 = () => g.rows['track:V1'].mid
    // --- F1: the default zoom fits the cut, not the song behind it (D8) ---
    const lastEnd = x(STARTS[11] + LENS[11])
    const fit0 = { lastEnd: Math.round(lastEnd), lanesRight: Math.round(g.r), ppf: g.ppf }
    await page.keyboard.press('='); await page.keyboard.press('Shift+Z'); await page.waitForTimeout(150)
    g = await geo()
    const fit1 = Math.round(x(STARTS[11] + LENS[11]))
    PL.step(Math.abs(fit0.lastEnd - fit0.lanesRight) <= 8 && Math.abs(fit1 - fit0.lanesRight) <= 8, `TLE ${W}: the default zoom and Shift+Z fit the cut: the last V1 clip ends within 8 px of the lanes' right edge (${JSON.stringify({ ...fit0, afterShiftZ: fit1 })})`)
    // --- F1: monitor splitter (D9) ---
    const lay = await page.evaluate(s => { const r = q => document.querySelector(s + q).getBoundingClientRect(); const sp = document.querySelector(s + '[data-testid="tl-split"]'); return { tl: r('[data-testid="tl"]').height, tracks: r('[data-testid="tl-tracks"]').height, monitor: r('[data-testid="tl-monitor"]').height, split: sp ? { h: sp.getBoundingClientRect().height, role: sp.getAttribute('role'), y: sp.getBoundingClientRect().top } : null } }, TL)
    const share = W === 496 ? 0.45 : 0.35
    PL.step(lay.split && lay.split.role === 'separator' && lay.split.h >= 24 && lay.tracks >= share * lay.tl - 1, `TLE ${W}: a splitter (separator, ${lay.split && lay.split.h} px hit height) gives the tracks block ${Math.round(lay.tracks)} px of ${Math.round(lay.tl)} (>= ${share * 100} %) ${JSON.stringify(lay)}`)
    if (lay.split) {
      const sy = lay.split.y + lay.split.h / 2, sx = g.x + 200
      await page.mouse.move(sx, sy); await page.mouse.down(); await page.mouse.move(sx, sy - 50, { steps: 3 }); await page.mouse.move(sx, sy - 100, { steps: 3 }); await page.mouse.up(); await page.waitForTimeout(200)
    }
    const up = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-tracks"]').getBoundingClientRect().height, TL)
    await boot(vp, {}, true)
    const kept = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-tracks"]').getBoundingClientRect().height, TL)
    PL.step(Math.abs(up - lay.tracks - 100) <= 2 && Math.abs(kept - up) <= 1, `TLE ${W}: dragging the splitter 100 px up raises the tracks by ${Math.round(up - lay.tracks)} px; a reload keeps it (${Math.round(kept)} px)`)
    await page.evaluate(s => { const sp = document.querySelector(s + '[data-testid="tl-split"]'); if (sp) sp.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })) }, TL); await page.waitForTimeout(200)
    g = await geo()
    // --- F1: no label on a clip tile narrower than 40 px (D10) ---
    const lab = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-canvas"]').dataset.labelMin, TL)
    PL.step(lab !== undefined && (lab === '' || Number(lab) >= 40), `TLE ${W}: clip labels are drawn only on tiles >= 40 px (narrowest labelled tile ${lab === undefined ? 'unmeasured' : lab || 'none'} px; Take 4 = ${(8 * g.ppf).toFixed(1)} px)`)
    // --- t2b 1: every V1/V2 tile >= 40 px carries its name (the artist's median clip is 24 f) ---
    const NAMES = Object.fromEntries(SAMPLE_CUT.state.timelines[0].tracks.flatMap(tr => tr.items || []).filter(i => i.id).map(i => [i.id, i.label]))
    const tiles = await page.evaluate(s => JSON.parse(document.querySelector(s + '[data-testid="tl-canvas"]').dataset.tiles || 'null'), TL)
    const named = tl => { const t = tl.text.replace(/…$/, ''); return t.length > 0 && String(NAMES[tl.id] || '').startsWith(t) }
    const wide = (tiles || []).filter(tl => tl.w >= 40), narrow = (tiles || []).filter(tl => tl.w < 40)
    const missing = wide.filter(tl => !named(tl)).map(tl => `${tl.id}:${tl.w}px`), spoken = narrow.filter(tl => tl.text).map(tl => tl.id)
    // w3-cut: the inspector narrows the lanes at 1600; the expected count is every V1/V2 tile the measured zoom makes >= 40 px (was a fixed 12).
    const expectWide = SAMPLE_CUT.state.timelines[0].tracks.flatMap(tr => tr.items || []).filter(i => i.duration_frames * g.ppf >= 40).length
    PL.step(Array.isArray(tiles) && wide.length === expectWide && wide.length >= (W === 1600 ? 9 : 4) && wide.some(tl => tl.w < 150) && !missing.length && !spoken.length, `TLE ${W}: every clip tile >= 40 px shows a prefix of its name, none below (${wide.length} tiles >= 40 px, ${narrow.length} below; unnamed ${JSON.stringify(missing)}, text on slivers ${JSON.stringify(spoken)}; ${JSON.stringify((tiles || []).map(tl => [tl.id, tl.w, tl.text]))})`)
    // The same from the pixels alone (no hook): text-white pixels in the top strip of every V1 tile >= 40 px.
    const inked = await page.evaluate(([s, boxes]) => {
      const c = document.querySelector(s + '[data-testid="tl-canvas"]'), k = c.width / c.getBoundingClientRect().width, g = c.getContext('2d')
      return boxes.map(b => { const d = g.getImageData(Math.round((b.x + 4) * k), Math.round((b.y + 3) * k), Math.max(1, Math.round((b.w - 8) * k)), Math.round(17 * k)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) n += 1; return [b.n, Math.round(b.w), n] })
    }, [TL, LENS.map((d, i) => ({ n: i + 1, x: (STARTS[i] - g.start) * g.ppf, y: g.rows['track:V1'].y - g.y, w: d * g.ppf })).filter(b => b.w >= 40 && b.x >= 0 && b.x + b.w <= g.w)])
    PL.step(inked.length === LENS.filter(d => d * g.ppf >= 40).length && inked.length >= (W === 1600 ? 9 : 4) && inked.every(([, , n]) => n >= 6), `TLE ${W}: the canvas has name text in the top strip of every V1 tile >= 40 px ([take, px, white pixels]: ${JSON.stringify(inked)})`)
    // The name over the poster of a 100-150 px tile reads against what is under it (WCAG 4.5:1), from the canvas pixels.
    const probe = (tiles || []).find(tl => tl.strip && tl.w >= 100 && tl.w <= 150) || (tiles || []).find(tl => tl.strip && tl.w >= 40)
    const contrast = probe ? await page.evaluate(([s, tl]) => {
      const c = document.querySelector(s + '[data-testid="tl-canvas"]'), k = c.width / c.getBoundingClientRect().width
      const d = c.getContext('2d').getImageData(Math.round((tl.x + 2) * k), Math.round((tl.y + 3) * k), Math.round((tl.w - 4) * k), Math.round(15 * k)).data
      const lum = (r, g, b) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      const ls = []; for (let i = 0; i < d.length; i += 4) ls.push(lum(d[i], d[i + 1], d[i + 2]))
      ls.sort((a, b) => a - b)
      const bg = ls[Math.floor(ls.length / 2)], fg = ls[ls.length - 1]
      return { id: tl.id, w: tl.w, ratio: Math.round((fg + 0.05) / (bg + 0.05) * 100) / 100, bgMax: Math.round(ls[Math.floor(ls.length * 0.6)] * 1000) / 1000 }
    }, [TL, probe]) : null
    PL.step(Boolean(contrast) && contrast.ratio >= 4.5, `TLE ${W}: the name strip over a ${probe ? probe.w : '?'} px tile's poster has text/background contrast ${contrast ? contrast.ratio : 'unmeasured'}:1 (>= 4.5) ${JSON.stringify(contrast)}`)
    // --- t2b 4: with the playhead at frame 0 its handle leaves the first ruler timecode readable,
    // and the last timecode keeps clear of the pane edge (canvas pixels of the label text + DOM handle) ---
    const ruler = await page.evaluate(s => {
      const c = document.querySelector(s + '[data-testid="tl-canvas"]'), cr = c.getBoundingClientRect(), k = c.width / cr.width
      const ph = document.querySelector(s + '[data-testid="tl-playhead"]'), lanes = document.querySelector(s + '[data-testid="tl-lanes"]').getBoundingClientRect()
      const head = ph ? ph.getBoundingClientRect() : null
      const d = c.getContext('2d').getImageData(0, Math.round(6 * k), c.width, Math.round(15 * k)).data, cols = new Set()
      for (let i = 0; i < d.length; i += 4) if (d[i] > 150 && d[i + 1] > 150 && d[i + 2] > 150) cols.add(((i / 4) % c.width) / k)
      const xs = [...cols].sort((a, b) => a - b)
      return { frame: ph && ph.getAttribute('aria-valuenow'), headRight: head ? Math.round((Math.min(head.right, lanes.right) - cr.left) * 10) / 10 : null, firstText: xs.length ? Math.round(xs[0] * 10) / 10 : null, lastText: xs.length ? Math.round(xs[xs.length - 1] * 10) / 10 : null, width: Math.round(cr.width) }
    }, TL)
    PL.step(ruler.frame === '0' && ruler.firstText !== null && ruler.headRight !== null && ruler.firstText - ruler.headRight >= 4 && ruler.width - ruler.lastText >= 6, `TLE ${W}: at frame 0 the playhead handle ends ${ruler.headRight} px and the first timecode starts at ${ruler.firstText} px (>= 4 px air); the last timecode ends ${ruler.width - ruler.lastText} px before the pane edge (>= 6) ${JSON.stringify(ruler)}`)
    // --- T2b 11: cursor over an edge zone / the body ---
    await page.mouse.move(x(STARTS[1]) - edgeOff(g, LENS[0]), yV1()); await page.waitForTimeout(60)
    const cEdge = await page.evaluate(s => getComputedStyle(document.querySelector(s + '[data-testid="tl-lanes"]')).cursor, TL)
    await page.mouse.move(x(STARTS[2] + LENS[2] / 2), yV1()); await page.waitForTimeout(60)
    const cBody = await page.evaluate(s => getComputedStyle(document.querySelector(s + '[data-testid="tl-lanes"]')).cursor, TL)
    await page.mouse.move(x(STARTS[2]), yV1()); await page.waitForTimeout(60)
    const cCut = await page.evaluate(s => getComputedStyle(document.querySelector(s + '[data-testid="tl-lanes"]')).cursor, TL)
    PL.step(cEdge === 'ew-resize' && cBody === 'default' && cCut === 'col-resize', `TLE ${W}: the cursor says what a drag does: edge ew-resize, cut col-resize, body default (${cEdge}, ${cCut}, ${cBody})`)

    // --- T2b 1 + 10 + 9: drag the tail of Take 1 left by 3 f (Alt: no snapping) ---
    const t1 = await drag(x(STARTS[1]) - edgeOff(g, LENS[0]), yV1(), [x(STARTS[1]) - edgeOff(g, LENS[0]) - 3 * g.ppf], { alt: true })
    let a = await appliedSince(0), t = await T()
    const ok1 = a.length === 1 && canon(a[0].ops) === canon([{ op: 'trim', clip: 'c_1', edge: 'out', delta: -3 }]) && a[0].by === 'artist' && v1(t.state)[0].duration_frames === 21 && a[0].label === 'Trim Take 1 end −3 f'
    PL.step(ok1 && t1.writes === 0 && /Take 1 · end −3 f · 21 f/.test(t1.text), `TLE ${W}: dragging Take 1's tail 3 f left sends one trim (by artist, label "${a[0] && a[0].label}"), none while dragging (${t1.writes}); V1[0] is ${v1(t.state)[0].duration_frames} f and the cut ripples; the readout showed "${t1.text}"`)
    if (W === 1600) PL.step(pinOps('trim-tail', a[0] && a[0].ops, t.state), `TLE: the trim's op list and document equal the pinned agent-parity fixture artist-ops/trim-tail.json`)
    await PL.shot(`timeline-edit-trim-${W}`)
    let u = await undoBack()
    const undoWrite = await page.evaluate(() => window.__tl.label)
    PL.step(u.same && JSON.stringify(u.calls) === '["revisions","write"]' && /^Undone: Trim Take 1 end −3 f$/.test(u.note) && undoWrite === 'Undo Trim Take 1 end −3 f', `TLE ${W}: Ctrl+Z restores the document before the trim (one kept read + one write: ${JSON.stringify(u.calls)}); the note says what happened ("${u.note}"), the revision label stays "${undoWrite}"`)

    // --- T2b 2: beyond the media head: the stored delta is the clamp; the readout says why ---
    let n = (await T()).applied
    const t2 = await drag(x(0) + edgeOff(g, LENS[0]), yV1(), [x(0) - 6 * g.ppf, x(0) - 10 * g.ppf])
    a = await appliedSince(n); t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'trim', clip: 'c_1', edge: 'in', delta: -3 }]) && /no more frames/.test(t2.text) && t2.limit === String(-3) && v1(t.state)[0].source_in_frame === 0, `TLE ${W}: a drag past the media head stores the clamp (-3 f, source in 0); during it the readout said "${t2.text}" and the limit edge was drawn at frame ${t2.limit}`)
    u = await undoBack()
    PL.step(u.same, `TLE ${W}: Ctrl+Z restores the head trim`)

    // --- T2b 3: a drag that starts exactly on cut 2|3 rolls it; the cut length stays ---
    n = (await T()).applied
    const k = small(g)
    const t3 = await drag(x(STARTS[2]), yV1(), [x(STARTS[2]) + k * g.ppf], { alt: true, shot: `timeline-edit-roll-middrag-${W}`, markAt: STARTS[2] + k })
    a = await appliedSince(n); t = await T()
    const sum = s => v1(s).reduce((k, i) => k + i.duration_frames, 0)
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'roll', left: 'c_2', right: 'c_3', delta: k }]) && sum(t.state) === 314 && v1(t.state)[1].duration_frames === 12 + k && v1(t.state)[2].source_in_frame === 3 + k && t3.text.startsWith(`Cut Take 2 → Take 3 · +${k} f`), `TLE ${W}: a drag on cut 2|3 rolls it +${k} f (Take 2 ${v1(t.state)[1].duration_frames} f, Take 3 in ${v1(t.state)[2].source_in_frame}); the cut stays ${sum(t.state)} f ("${t3.text}")`)
    PL.step(t3.drag === '1' && t3.writes === 0 && t3.bar.visible && t3.bar.text.startsWith(`Cut Take 2 → Take 3 · +${k} f`) && t3.mark && t3.mark.left === '111' && t3.mark.right === '111' && JSON.stringify(t3.mark.brackets) === '[{"id":"c_2","edge":"out"},{"id":"c_3","edge":"in"}]', `TLE ${W}: mid roll (button down, ${t3.writes} writes) both sides of the cut are bracketed in the trim colour where it goes ${JSON.stringify(t3.mark)} and the bar reads "${t3.bar && t3.bar.text}" (shot timeline-edit-roll-middrag-${W})`)
    if (W === 1600) PL.step(pinOps('roll-cut', a[0] && a[0].ops, t.state), `TLE: the roll equals the pinned agent-parity fixture artist-ops/roll-cut.json`)
    await PL.shot(`timeline-edit-roll-${W}`)
    u = await undoBack(); PL.step(u.same, `TLE ${W}: Ctrl+Z restores the roll`)

    // --- T2b 4: Ctrl+drag on a body slips: start and length stay, the source in moves ---
    n = (await T()).applied
    const mid6 = x(STARTS[5] + LENS[5] / 2)
    const t4 = await drag(mid6, yV1(), [mid6 + k * g.ppf], { ctrl: true })
    a = await appliedSince(n); t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'slip', clip: 'c_6', delta: -k }]) && v1(t.state)[5].duration_frames === 30 && v1(t.state)[5].source_in_frame === 3 - k && sum(t.state) === 314, `TLE ${W}: Ctrl+drag on Take 6 slips it (source in 3 → ${v1(t.state)[5].source_in_frame}, ${v1(t.state)[5].duration_frames} f, cut ${sum(t.state)} f; "${t4.text}")`)
    if (W === 1600) PL.step(pinOps('slip-body', a[0] && a[0].ops, t.state), `TLE: the slip equals the pinned agent-parity fixture artist-ops/slip-body.json`)
    u = await undoBack(); PL.step(u.same, `TLE ${W}: Ctrl+Z restores the slip`)

    // --- T2b 5: snapping to the downbeat at 48 (2 s); Alt bypasses; N switches it off ---
    const tail3 = x(STARTS[3]) - edgeOff(g, LENS[2])
    n = (await T()).applied
    const t5 = await drag(tail3, yV1(), [tail3 + (49 - STARTS[3]) * g.ppf], { shot: `timeline-edit-snap-middrag-${W}`, markAt: 48, farAt: STARTS[2] })
    // t2b 5: the mid-drag screenshot shows the snap line through every row and the readout "→ downbeat 2".
    PL.step(t5.drag === '1' && t5.writes === 0 && Array.isArray(t5.line) && t5.line.length >= (g.rows['track:V2'] ? 5 : 4) && t5.line.every(([, on]) => on) && t5.bar.visible && /→ downbeat 2$/.test(t5.bar.text) && t5.mark && t5.mark.left === '111' && t5.mark.right === '000' && t5.mark.far === '000' && JSON.stringify(t5.mark.brackets) === '[{"id":"c_3","edge":"out"}]', `TLE ${W}: mid snapped trim (button down, ${t5.writes} writes) Take 3's end is a trim-colour bracket at the downbeat and its start is not ${JSON.stringify(t5.mark)}, the snap line is in the canvas on every row ${JSON.stringify(t5.line)} and the bar reads "${t5.bar && t5.bar.text}" (shot timeline-edit-snap-middrag-${W})`)
    // t3-0: the playhead frame ("N f") and the edit readout are separate fields: a rule and >= 12 px air between them.
    PL.step(Boolean(t5.bar) && /^\d+ f$/.test(t5.bar.frame) && t5.bar.gap >= 12 && Boolean(t5.bar.rule), `TLE ${W}: mid drag the bar shows the playhead frame "${t5.bar && t5.bar.frame}" and the readout "${t5.bar && t5.bar.text}" ${t5.bar && t5.bar.gap} px apart with a rule (${t5.bar && t5.bar.rule})`)
    a = await appliedSince(n); t = await T()
    const end3 = s => STARTS[2] + v1(s)[2].duration_frames
    const snapped = { end: end3(t.state), during: t5 }
    if (W === 1600) PL.step(pinOps('trim-snap-downbeat', a[0] && a[0].ops, t.state), `TLE: the snapped trim equals the pinned agent-parity fixture artist-ops/trim-snap-downbeat.json`)
    await undoBack()
    n = (await T()).applied
    await drag(tail3, yV1(), [tail3 + (49 - STARTS[3]) * g.ppf], { alt: true })
    t = await T(); const altEnd = end3(t.state)
    await undoBack()
    await page.keyboard.press('n'); await page.waitForTimeout(80)
    const snapAttr = await page.evaluate(s => ({ snap: document.querySelector(s + '[data-testid="tl"]').dataset.snap, off: (document.querySelector(s + '[data-testid="tl-snap-off"]') || {}).textContent }), TL)
    await drag(tail3, yV1(), [tail3 + (49 - STARTS[3]) * g.ppf])
    t = await T(); const offEnd = end3(t.state)
    await undoBack()
    await page.keyboard.press('n'); await page.waitForTimeout(80)
    PL.step(snapped.end === 48 && snapped.during.snap === '48' && /→ downbeat 2$/.test(snapped.during.text) && altEnd === 49 && offEnd === 49 && snapAttr.snap === 'off' && snapAttr.off === 'Snap off', `TLE ${W}: a tail dragged to 1 f past the downbeat snaps to it (end ${snapped.end}, snap line at ${snapped.during.snap}, "${snapped.during.text}"); Alt keeps the pointer frame (${altEnd}); with N snapping is off (${offEnd}, ${JSON.stringify(snapAttr)})`)
    await PL.shot(`timeline-edit-snap-${W}`)

    // --- T2b 6: the snap cap: an 8 f clip never jumps 2 f to a beat ---
    n = (await T()).applied
    const tail4 = x(STARTS[4]) - edgeOff(g, LENS[3])
    // Take 4 ends at 80, the next beat is 84. Released 2 f past its end the beat is 2 f away = the cap
    // (⌊8/3⌋ = 2 f, strict): no jump. (Past the 3 px drag start first, then back to +2 f.)
    const t6 = await drag(tail4, yV1(), [tail4 + 5 * g.ppf, tail4 + 2 * g.ppf])
    a = await appliedSince(n); t = await T()
    PL.step(a.length === 1 && a[0].ops[0].delta === 2 && v1(t.state)[3].duration_frames === 10 && !t6.snap, `TLE ${W}: Take 4 (8 f) dragged 2 f toward the beat 4 f away stops at the pointer (+${a[0] && a[0].ops[0].delta} f, cap ⌊8/3⌋ = 2 f; "${t6.text}")`)
    u = await undoBack(); PL.step(u.same, `TLE ${W}: Ctrl+Z restores the capped trim`)

    // --- T2b 7: the middle third of the 8 f clip selects the clip; [ and Alt+→ ×2 trim its head ---
    await page.mouse.click(x(STARTS[3] + 4), yV1()); await page.waitForTimeout(100)
    const sel7 = await readout()
    n = (await T()).applied
    await page.keyboard.press('['); await page.waitForTimeout(60)
    const sel7e = await readout()
    await page.keyboard.press('Alt+ArrowRight'); await page.keyboard.press('Alt+ArrowRight')
    await page.waitForFunction(n => window.__tl.applied.length >= n + 2, n, { timeout: 3000 }).catch(() => {}); await settle()
    a = await appliedSince(n); t = await T()
    PL.step(/Take 4 · V1 · 8 f/.test(sel7) && /Take 4 start/.test(sel7e) && a.length === 2 && a.every(x => canon(x.ops) === canon([{ op: 'trim', clip: 'c_4', edge: 'in', delta: 1 }])) && v1(t.state)[3].duration_frames === 6 && v1(t.state)[3].source_in_frame === 5, `TLE ${W}: a click in the middle of Take 4 (${(8 * g.ppf).toFixed(1)} px) selects the clip ("${sel7}"); [ selects its start ("${sel7e}"); Alt+→ ×2 trims it +1 f twice (${v1(t.state)[3].duration_frames} f, in ${v1(t.state)[3].source_in_frame})`)
    await page.keyboard.press('Control+z'); await settle()
    u = await undoBack(); PL.step(u.same, `TLE ${W}: two Ctrl+Z restore both key trims`)
    await page.keyboard.press('Control+Shift+z'); await settle()
    t = await T()
    const redoNote = await note()
    PL.step(v1(t.state)[3].duration_frames === 7 && /^Redone: Trim Take 4 start \+1 f$/.test(redoNote) && t.label === 'Redo Trim Take 4 start +1 f', `TLE ${W}: Ctrl+Shift+Z redoes the first key trim (${v1(t.state)[3].duration_frames} f; note "${redoNote}", revision label "${t.label}")`)
    u = await undoBack(); PL.step(u.same, `TLE ${W}: Ctrl+Z undoes the redo`)

    // --- T2b 8: Q / W trim the edit before / after the playhead to it ---
    const seek = async f => { await page.evaluate(f => document.querySelector('[data-slot="timeline"] [data-testid="tl-frame"]').__timelineEngine.seek(f), f); await page.waitForTimeout(120) }
    await seek(STARTS[4] + 5)
    n = (await T()).applied
    await page.keyboard.press('q')
    await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 3000 }).catch(() => {}); await settle()
    a = await appliedSince(n); t = await T()
    const ph = Number(await page.evaluate(s => document.querySelector(s + '[data-testid="tl-playhead"]').getAttribute('aria-valuenow'), TL))
    const s5 = v1(t.state).slice(0, 4).reduce((k, i) => k + i.duration_frames, 0)
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'trim', clip: 'c_5', edge: 'in', delta: 5 }]) && s5 === ph && v1(t.state)[4].duration_frames === 13, `TLE ${W}: Q with the playhead 5 f into Take 5 ripple-trims its start to the playhead; Take 5 starts at the playhead (${s5} = ${ph}), 13 f`)
    if (W === 1600) PL.step(pinOps('q-trim', a[0] && a[0].ops, t.state), `TLE: Q's trim equals the pinned agent-parity fixture artist-ops/q-trim.json`)
    u = await undoBack(); PL.step(u.same, `TLE ${W}: Ctrl+Z restores Q`)
    await seek(STARTS[4] + 5)
    n = (await T()).applied
    await page.keyboard.press('w')
    await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 3000 }).catch(() => {}); await settle()
    a = await appliedSince(n); t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'trim', clip: 'c_5', edge: 'out', delta: -13 }]) && v1(t.state)[4].duration_frames === 5, `TLE ${W}: W trims Take 5's end to the playhead (${v1(t.state)[4].duration_frames} f)`)
    u = await undoBack(); PL.step(u.same, `TLE ${W}: Ctrl+Z restores W`)

    // --- M: a marker at the playhead (the agent's add_marker) ---
    await seek(100)
    n = (await T()).applied
    await page.keyboard.press('m')
    await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 3000 }).catch(() => {}); await settle()
    a = await appliedSince(n); t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'add_marker', frame: 100, by: 'artist' }]) && t.state.timelines[0].markers.length === 1 && t.state.timelines[0].markers[0].frame === 100, `TLE ${W}: M adds a marker at the playhead (${JSON.stringify(t.state.timelines[0].markers.map(m => m.frame))})`)
    if (W === 1600) PL.step(pinOps('marker', a[0] && a[0].ops, t.state), `TLE: M's marker equals the pinned agent-parity fixture artist-ops/marker.json`)
    u = await undoBack(); PL.step(u.same, `TLE ${W}: Ctrl+Z removes the marker`)

    // --- F1: "Selected:" readout + the monitor names the clip under the playhead (D11) ---
    await page.mouse.click(x(STARTS[1] + LENS[1] / 2), yV1()); await page.waitForTimeout(80)
    await seek(STARTS[4] + 3)
    const d11 = await page.evaluate(s => ({ sel: document.querySelector(s + '[data-testid="tl-selection"]').textContent, mon: (document.querySelector(s + '[data-testid="tl-monitor-label"]') || {}).textContent }), TL)
    PL.step(/^Selected: Take 2 · /.test(d11.sel) && /Take 5/.test(d11.mon || ''), `TLE ${W}: with Take 2 selected and the playhead in Take 5 the readout says "${d11.sel}" and the monitor names "${d11.mon}"`)
    // --- Z: zoom to the selected 8 f clip (the C3 amendment: small clips by zoom and keys) ---
    await page.mouse.click(x(STARTS[3] + 4), yV1()); await page.waitForTimeout(80)
    await page.keyboard.press('z'); await page.waitForTimeout(150)
    const gz = await geo()
    const zw = 8 * gz.ppf
    PL.step(zw >= 36 && zw >= g.ppf * 8 * 2, `TLE ${W}: Z zooms to the selected 8 f clip (${(8 * g.ppf).toFixed(1)} px → ${zw.toFixed(1)} px; its edge zones are 7 px each)`)
    await page.keyboard.press('Shift+Z'); await page.waitForTimeout(150)
    await PL.shot(`timeline-edit-selected-${W}`)
  }

  // --- T2c (BUILD-SPEC §6 tests 1-8): razor, ripple delete, move, marquee + fit to beats, swap take,
  // drop from Media, lock / hide. The same cut with Take 1 in a Shoot slot of two takes. Every
  // gesture: one apply (by artist) read back from the document, then Ctrl+Z restores it. ---
  const ALT = 'studio:11111111-2222-3333-4444-555555555555', NEW = 'studio:22222222-3333-4444-5555-666666666666'
  const ST = JSON.parse(JSON.stringify(SAMPLE_CUT.state))
  const REF1 = v1(ST)[0].source.ref
  v1(ST)[0].source.slot = 'slot_1'
  ST.slots = [{ id: 'slot_1', name: 'Shot 1', shot_id: 'shot_1', takes: [REF1, ALT], selected: REF1 }]
  const INFO = frames => ({ media_info: { frames, width: 1280, height: 704, has_audio: true }, source_rate: { num: 24, den: 1 } })
  const total = st => v1(st).reduce((n, i) => n + i.duration_frames, 0)
  const ids = st => v1(st).map(i => i.id)
  const START = { state: ST, resolve: { [ALT]: INFO(361), [NEW]: INFO(48) } }
  for (const vp of SIZES) {
    const W = vp.width
    await boot(vp, { state: ST, resolve: START.resolve })
    let g = await geo()
    const x = f => g.x + (f - g.start) * g.ppf
    const yV1 = () => g.rows['track:V1'].mid, yV2 = () => g.rows['track:V2'].mid
    const seek = async f => { await page.evaluate(f => document.querySelector('[data-slot="timeline"] [data-testid="tl-frame"]').__timelineEngine.seek(f), f); await page.waitForTimeout(120) }
    const once = async (fn, wait = true) => { const n = (await T()).applied; await fn(); if (wait) await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 3000 }).catch(() => {}); await settle(); return appliedSince(n) }
    const artist = a => a.length === 1 && a[0].by === 'artist' && !a[0].dry
    // 1. Razor: playhead 10 f into Take 3, Ctrl+Shift+K (lane w11-cut M-101: Ctrl+K is Hermes' palette).
    await seek(STARTS[2] + 10)
    let a = await once(() => page.keyboard.press('Control+Shift+K'))
    let t = await T()
    const [l3, r3] = [v1(t.state)[2], v1(t.state)[3]]
    PL.step(artist(a) && canon(a[0].ops) === canon([{ op: 'split', at_frame: STARTS[2] + 10 }]) && v1(t.state).length === 13 && l3.duration_frames + r3.duration_frames === 36 && r3.source_in_frame === l3.source_in_frame + l3.duration_frames && total(t.state) === 314, `TLC ${W}: Ctrl+Shift+K with the playhead 10 f into Take 3 cuts it in two (${l3.duration_frames} + ${r3.duration_frames} f, right half in ${r3.source_in_frame}; "${a[0] && a[0].label}")`)
    if (W === 1600) PL.step(pinOps('razor', a[0] && a[0].ops, t.state, START), 'TLC: the razor equals the pinned agent-parity fixture artist-ops/razor.json')
    let u = await undoBack(ST); PL.step(u.same, `TLC ${W}: Ctrl+Z joins the halves again`)
    // 2. Shift+click Takes 2 and 4, Shift+Delete.
    await page.mouse.click(x(STARTS[1] + LENS[1] / 2), yV1()); await page.waitForTimeout(60)
    await page.keyboard.down('Shift'); await page.mouse.click(x(STARTS[3] + LENS[3] / 2), yV1()); await page.keyboard.up('Shift'); await page.waitForTimeout(80)
    const sel2 = await readout()
    a = await once(() => page.keyboard.press('Shift+Delete'))
    t = await T()
    PL.step(sel2 === '2 clips · 20 f' && artist(a) && canon(a[0].ops) === canon([{ op: 'delete', clips: ['c_2', 'c_4'], ripple: true }]) && !ids(t.state).includes('c_2') && !ids(t.state).includes('c_4') && v1(t.state).every(i => i.type === 'clip') && total(t.state) === 314 - 20, `TLC ${W}: Shift+click selects Takes 2 and 4 ("${sel2}"); Shift+Delete removes both and closes the gap (${total(t.state)} f)`)
    if (W === 1600) PL.step(pinOps('ripple-delete', a[0] && a[0].ops, t.state, START), 'TLC: the ripple delete equals the pinned agent-parity fixture artist-ops/ripple-delete.json')
    u = await undoBack(ST); PL.step(u.same, `TLC ${W}: Ctrl+Z brings both back`)
    // 3. Drag Take 5 before Take 2 (insert line during the drag).
    const d3 = await drag(x(STARTS[4] + LENS[4] / 2), yV1(), [x(STARTS[1] + 2)])
    a = await appliedSince((await T()).applied - 1); t = await T()
    const insertDuring = await page.evaluate(() => 0)
    PL.step(canon(ids(t.state).slice(0, 5)) === canon(['c_1', 'c_5', 'c_2', 'c_3', 'c_4']) && total(t.state) === 314 && d3.writes === 0 && /^Move Take 5 to /.test(d3.text) && t.label.startsWith('Move Take 5 to ') && t.by === 'artist' && canon(a[0].ops) === canon([{ op: 'move', clips: ['c_5'], to_index: 1 }]), `TLC ${W}: dragging Take 5 onto Take 2 moves it there (${JSON.stringify(ids(t.state).slice(0, 5))}, ${total(t.state)} f; no write during the drag, readout "${d3.text}")`)
    void insertDuring
    if (W === 1600) PL.step(pinOps('move-reorder', a[0] && a[0].ops, t.state, START), 'TLC: the reorder equals the pinned agent-parity fixture artist-ops/move-reorder.json')
    u = await undoBack(ST); PL.step(u.same, `TLC ${W}: Ctrl+Z puts Take 5 back`)
    // 4. Marquee from an empty spot of V2 over Takes 6-8, then "Fit to beats" from the clip menu. At 496 V2 is
    // hidden (board E5-A, w4-cutdel): Shift+click selects the same three clips there.
    if (g.rows['track:V2']) {
      await page.mouse.move(x(STARTS[5] + 3), yV2()); await page.mouse.down()
      await page.mouse.move(x(STARTS[7] + LENS[7] - 3), yV1(), { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(100)
    } else {
      await page.mouse.click(x(STARTS[5] + LENS[5] / 2), yV1()); await page.waitForTimeout(60)
      await page.keyboard.down('Shift'); for (const i of [6, 7]) await page.mouse.click(x(STARTS[i] + LENS[i] / 2), yV1()); await page.keyboard.up('Shift'); await page.waitForTimeout(100)
    }
    const sel4 = await readout()
    await page.waitForTimeout(400)
    await page.mouse.click(x(STARTS[6] + LENS[6] / 2), yV1(), { button: 'right' })
    await page.waitForSelector(TL + '[data-testid="tl-menu"] [data-cmd="fit"]:not([aria-disabled="true"])', { timeout: 3000 }).catch(() => {})
    a = await once(() => page.click(TL + '[data-testid="tl-menu"] [data-cmd="fit"]'))
    t = await T()
    const ends = v1(t.state).slice(5, 8).map(i => STARTS[5] + 0).length ? (() => { let f = 0; return v1(t.state).map(i => (f += i.duration_frames)) })().slice(5, 8) : []
    PL.step(sel4 === '3 clips · 66 f' && artist(a) && a[0].ops[0].op === 'fit_to_beats' && canon(a[0].ops[0].clips) === canon(['c_6', 'c_7', 'c_8']) && ends.every(f => f % 12 === 0), `TLC ${W}: ${g.rows['track:V2'] ? 'a marquee from an empty spot' : 'Shift+click (V2 hidden at 496)'} selects Takes 6-8 ("${sel4}"); Fit to beats puts their cuts on the beat grid (${JSON.stringify(ends)})`)
    if (W === 1600) PL.step(pinOps('fit-selection', a[0] && a[0].ops, t.state, START), 'TLC: fit to beats equals the pinned agent-parity fixture artist-ops/fit-selection.json')
    u = await undoBack(ST); PL.step(u.same, `TLC ${W}: Ctrl+Z restores the three clips`)
    // 5. Right click Take 1: "Swap take" lists the other take of its shot.
    await page.mouse.click(x(STARTS[0] + LENS[0] / 2), yV1(), { button: 'right' })
    await page.waitForSelector(TL + `[data-testid="tl-menu"] [data-cmd="swap:${ALT}"]`, { timeout: 3000 }).catch(() => {})
    await page.waitForTimeout(300)
    const m5 = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="tl-menu"] [role="menuitem"]')].map(b => b.dataset.cmd + '=' + b.textContent), TL)
    a = await once(() => page.click(TL + `[data-testid="tl-menu"] [data-cmd="swap:${ALT}"]`))
    t = await T()
    const c1 = v1(t.state)[0]
    PL.step(m5.some(m => m.startsWith('swap:' + ALT + '=The diver turns to camera')) && artist(a) && canon(a[0].ops) === canon([{ op: 'swap_take', clip: 'c_1', ref: ALT }]) && c1.source.ref === ALT && c1.duration_frames === 24 && total(t.state) === 314 && t.state.slots[0].selected === ALT, `TLC ${W}: right click on Take 1 lists the other take of its shot (${JSON.stringify(m5.slice(0, 3))}); choosing it swaps the source (duration ${c1.duration_frames} f, position unchanged; ${JSON.stringify(a.map(x => x.ops))} ref ${c1.source.ref} note "${await note()}")`)
    if (W === 1600) PL.step(pinOps('swap-take', a[0] && a[0].ops, t.state, START), 'TLC: the swap equals the pinned agent-parity fixture artist-ops/swap-take.json (the route adds the media facts)')
    u = await undoBack(ST); PL.step(u.same, `TLC ${W}: Ctrl+Z swaps back`)
    if (W === 1600) {
      // 5b. The other take of the place deleted (shoot/takes/take-delete.js; POST /takes/removed names it): it stays listed
      // in Swap take, marked Deleted with the reason, and cannot be selected (the route refuses it too, test_take_delete.py).
      await page.evaluate(alt => { const base = window.fakeRest; window.__tleRemoved = { base, alt, served: 0 }; window.fakeRest = async (u, o) => (u === '/takes/removed' ? (window.__tleRemoved.served += 1, { owner_scope: (o && o.body || {}).owner_scope, take_ids: [alt] }) : base(u, o)); window.__emit('media.changed', {}) }, ALT)
      // The page has read the removed takes (the answer lands within the same task, before the next frame).
      await page.waitForFunction(() => window.__tleRemoved.served > 0, null, { timeout: 3000 }).catch(() => {})
      await page.mouse.click(x(STARTS[0] + LENS[0] / 2), yV1(), { button: 'right' })
      await page.waitForSelector(TL + `[data-testid="tl-menu"] [data-cmd="swap:${ALT}"]`, { timeout: 3000 }).catch(() => {})
      const m5b = await page.evaluate(([s, alt]) => { const b = document.querySelector(s + `[data-testid="tl-menu"] [data-cmd="swap:${alt}"]`); return b ? { off: b.getAttribute('aria-disabled'), why: b.getAttribute('title'), hint: (b.querySelector('.fw-menu-k') || {}).textContent || '' } : null }, [TL, ALT])
      if (m5b) await page.evaluate(([s, alt]) => document.querySelector(s + `[data-testid="tl-menu"] [data-cmd="swap:${alt}"]`).click(), [TL, ALT])
      await settle()
      const t5b = await T()
      await page.keyboard.press('Escape')
      await page.evaluate(() => { window.fakeRest = window.__tleRemoved.base; window.__emit('media.changed', {}) })
      PL.step(Boolean(m5b && m5b.off === 'true' && m5b.why === 'Swap take · The take was deleted' && m5b.hint === 'Deleted') && v1(t5b.state)[0].source.ref === REF1,
        `TLC ${W}: a deleted take stays listed in Swap take, marked Deleted with the reason, and is not selected ${JSON.stringify({ m5b, ref: v1(t5b.state)[0].source.ref })}`)
    }
    // 6. A Media tile dropped on V1 at the cut 3|4 (synthetic DnD with application/x-fs-take).
    const dnd = (type, f, y) => page.evaluate(([s, type, cx, cy, ref]) => {
      const l = document.querySelector(s + '[data-testid="tl-lanes"]'), dt = new DataTransfer()
      dt.setData('application/x-fs-take', JSON.stringify({ ref, label: 'Take 13' }))
      l.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: dt }))
    }, [TL, type, x(f), y, NEW])
    await dnd('dragover', STARTS[3] + 1, yV1()); await page.waitForTimeout(100)
    const hl = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-lanes"]').dataset.drop, TL)
    a = await once(() => dnd('drop', STARTS[3] + 1, yV1()))
    t = await T()
    const n6 = v1(t.state)[3]
    PL.step(hl === '1' && artist(a) && canon(a[0].ops) === canon([{ op: 'insert', clip: { source: { kind: 'take', ref: NEW }, label: 'Take 13' }, at_frame: STARTS[3], track: 'V1' }]) && n6 && n6.source.ref === NEW && n6.duration_frames === 48 && v1(t.state).length === 13, `TLC ${W}: during the drag the lanes show the drop highlight (${hl}); a take dropped on the cut 3|4 is inserted at index 3 (${n6 && n6.source.ref}, ${n6 && n6.duration_frames} f)`)
    if (W === 1600) PL.step(pinOps('drop-insert', a[0] && a[0].ops, t.state, START), 'TLC: the drop equals the pinned agent-parity fixture artist-ops/drop-insert.json')
    u = await undoBack(ST); PL.step(u.same, `TLC ${W}: Ctrl+Z removes the dropped take`)
    // 7. Lock V1: a trim drag sends nothing and says why. Hide V2: the monitor stops showing it.
    let c0 = (await T()).calls
    await page.click(TL + '[data-testid="tl-locked-V1"]'); await settle()
    t = await T()
    let calls = await callsSince(c0)
    const lockOk = t.state.timelines[0].tracks[0].locked === true && calls.length === 1 && calls[0].url === 'write' && calls[0].body.by === 'artist' && calls[0].body.label === 'Lock V1'
    const pressed = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-locked-V1"]').getAttribute('aria-pressed'), TL)
    const box = await page.evaluate(s => { const r = document.querySelector(s + '[data-testid="tl-locked-V1"]').getBoundingClientRect(); return [r.width, r.height] }, TL)
    const n7 = (await T()).applied
    await page.mouse.move(x(STARTS[1]) - 2, yV1()); await page.mouse.down(); await page.mouse.move(x(STARTS[1]) - 2 - 20, yV1(), { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(250)
    const lockedNote = await note()
    PL.step(lockOk && pressed === 'true' && box[0] >= 24 && box[1] >= 24 && (await T()).applied === n7 && /V1 is locked/.test(lockedNote), `TLC ${W}: the V1 lock toggle (${box.map(Math.round).join('x')} px, aria-pressed ${pressed}) writes locked:true (by artist); a trim drag on V1 then sends nothing and says "${lockedNote}"`)
    // w4-cutdel item 1 (board E5-A, replaced behaviour): at 496 the V2 row and its toggles are hidden; Hide V2 is
    // proven at 1600, at 496 the step asserts that no V2 row or toggle is drawn and one Ctrl+Z unlocks V1.
    if (W === 496) {
      const v2row = await page.evaluate(s => ({ head: Boolean(document.querySelector(s + '.tlv-head[data-row="track:V2"]')), toggle: Boolean(document.querySelector(s + '[data-testid="tl-enabled-V2"]')) }), TL)
      PL.step(!v2row.head && !v2row.toggle, `TLC ${W}: V2 is hidden at 496 (board E5-A): no V2 row, no V2 toggle ${JSON.stringify(v2row)}`)
      u = await undoBack(ST); PL.step(u.same, `TLC ${W}: Ctrl+Z unlocks V1 again`)
    } else {
    await page.click(TL + '[data-testid="tl-enabled-V2"]'); await settle()
    await seek(45); await page.waitForTimeout(250)
    t = await T()
    const v2shown = await page.evaluate(s => { const l = document.querySelector(s + '.tlp-layer[data-track="V2"]'); return l ? [...l.querySelectorAll('.tlp-media')].filter(e => e.style.visibility === 'visible').length : -1 }, TL)
    PL.step(t.state.timelines[0].tracks[1].enabled === false && v2shown === 0, `TLC ${W}: Hide V2 writes enabled:false and the monitor shows nothing of V2 at frame 45 (${v2shown} visible elements)`)
    await page.keyboard.press('Control+z'); await settle()
    u = await undoBack(ST); PL.step(u.same, `TLC ${W}: two Ctrl+Z show V2 and unlock V1 again`)
    }
    await PL.shot(`timeline-edit-t2c-${W}`)
    // The clip menu at this width: on screen, keyboard reachable, Esc closes it.
    await page.mouse.click(x(STARTS[2] + LENS[2] / 2), yV1(), { button: 'right' }); await page.waitForTimeout(200)
    const m8 = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="tl-menu"]'); if (!m) return null; const r = m.getBoundingClientRect(), root = document.querySelector(s + '[data-testid="tl"]').getBoundingClientRect(); return { inside: r.left >= root.left && r.right <= root.right + 1 && r.bottom <= root.bottom + 1, focus: document.activeElement && document.activeElement.getAttribute('role') } }, TL)
    await PL.shot(`timeline-edit-menu-${W}`)
    // t2b 3: Take 3 has no other takes: "Swap take" is one disabled item with the reason (no bold
    // heading over nothing); the destructive items keep their shortcut in the system's danger tone.
    const m9 = await page.evaluate(s => {
      const m = document.querySelector(s + '[data-testid="tl-menu"]'); if (!m) return null
      const st = e => e ? { text: e.textContent, dis: e.getAttribute('aria-disabled'), weight: getComputedStyle(e).fontWeight, color: getComputedStyle(e).color, title: e.title || '', role: e.getAttribute('role'), cursor: getComputedStyle(e).cursor } : null
      const tok = v => { const p = document.createElement('span'); p.style.color = `var(${v})`; m.appendChild(p); const c = getComputedStyle(p).color; p.remove(); return c }
      const err = tok('--fw-err'), t3 = tok('--fw-t3')
      const enabled = m.querySelector('[data-cmd="lift"]')
      return { heads: [...m.querySelectorAll('.fw-menu-h')].map(h => h.textContent), swap: st(m.querySelector('[data-cmd="swap"]')), lift: st(enabled), ripple: st(m.querySelector('[data-cmd="ripple"]')), err, t3 }
    }, TL)
    const sw = m9 && m9.swap
    PL.step(Boolean(m9) && !m9.heads.includes('Swap take') && sw && sw.role === 'menuitem' && sw.dis === 'true' && /^Swap take/.test(sw.text) && Number(sw.weight) < 600 && sw.cursor === 'not-allowed' && /No other takes/.test(sw.title) && sw.color === m9.t3, `TLC ${W}: with no other takes "Swap take" is a disabled item (aria-disabled, weight ${sw && sw.weight}, ${sw && sw.color}, cursor ${sw && sw.cursor}) whose hint says why ("${sw && sw.title}"), not a heading (${JSON.stringify(m9 && m9.heads)})`)
    PL.step(Boolean(m9) && m9.ripple && m9.ripple.color === m9.err && m9.lift.color === m9.err && /Shift\+Delete$/.test(m9.ripple.text) && /Delete$/.test(m9.lift.text), `TLC ${W}: Lift and Delete and close gap keep their shortcuts in the danger tone --fw-err (${m9 && m9.ripple && m9.ripple.color} = ${m9 && m9.err}; "${m9 && m9.ripple && m9.ripple.text}")`)
    await page.keyboard.press('Escape'); await page.waitForTimeout(100)
    const gone = await page.evaluate(s => !document.querySelector(s + '[data-testid="tl-menu"]'), TL)
    PL.step(m8 && m8.inside && m8.focus === 'menuitem' && gone, `TLC ${W}: the clip menu opens inside the pane with focus on its first item, and Esc closes it ${JSON.stringify(m8)}`)
  }

  // --- T2a: undo/redo through revisions, including Hermes' edits; conflicts; focus ---
  const hermesState = JSON.parse(JSON.stringify(SAMPLE_CUT.state)); hermesState.timelines[0].tracks[0].items[1].duration_frames = 24
  await boot(SIZES[0], { revision: 3, state: hermesState, by: 'hermes', label: 'Hermes: extend Take 2 by one beat', kept: { 2: SAMPLE_CUT.state }, labels: { 3: 'Hermes: extend Take 2 by one beat' } })
  await page.waitForSelector(TL + '[data-testid="tl-hermes"]', { timeout: 6000 }).catch(() => {})
  let c0 = (await T()).calls
  await page.keyboard.press('Control+z'); await settle()
  let t = await T(), calls = await callsSince(c0)
  const nt = await note()
  PL.step(JSON.stringify(calls.map(c => c.url)) === '["revisions","write"]' && calls[0].body.revision === 2 && calls[1].body.expected_revision === 3 && calls[1].body.by === 'artist' && canon(t.state) === canon(SAMPLE_CUT.state) && nt === 'Undone: Hermes: extend Take 2 by one beat' && calls[1].body.label === 'Undo Hermes: extend Take 2 by one beat', `TLE: Ctrl+Z on a Hermes edit (revision 3) reads revision 2 and writes it back with expected 3 (${JSON.stringify(calls.map(c => [c.url, c.body.revision || c.body.expected_revision]))}); the note says "${nt}"`)
  c0 = (await T()).calls
  await page.keyboard.press('Control+Shift+z'); await settle()
  t = await T(); calls = await callsSince(c0)
  PL.step(canon(t.state) === canon(hermesState) && t.revision === 5 && calls.length === 2 && calls[0].body.revision === 3, `TLE: Ctrl+Shift+Z writes revision 3's state back as revision ${t.revision}`)
  await page.keyboard.press('Control+z'); await settle()
  await page.keyboard.press('Control+y'); await settle()
  t = await T()
  PL.step(canon(t.state) === canon(hermesState) && t.revision === 7, `TLE: Ctrl+Y redoes too (revision ${t.revision})`)
  // An undo after a new edit never brings back what was undone before it.
  await page.keyboard.press('Control+z'); await settle()
  let g0 = await geo()
  const xx = f => g0.x + (f - g0.start) * g0.ppf
  await drag(xx(STARTS[1]) - edgeOff(g0, 24), g0.rows['track:V1'].mid, [xx(STARTS[1]) - edgeOff(g0, 24) - 3 * g0.ppf], { alt: true })
  await page.keyboard.press('Control+z'); await settle()
  t = await T()
  const afterUndo = canon(t.state) === canon(SAMPLE_CUT.state)
  await page.keyboard.press('Control+z'); await settle()
  t = await T()
  const n2 = await note()
  PL.step(afterUndo && canon(t.state) !== canon(hermesState) && canon(t.state) === canon(SAMPLE_CUT.state) && n2 === 'Nothing older to undo (that cut is no longer kept).', `TLE: undo after a new edit returns to the state before that edit; a second undo goes on into the older history (here not kept) and never brings back the undone Hermes edit (note "${n2}")`)
  // --- lane w8-agent item 5 (replaces the old "refused because the cut changed" step): the artist's
  // gesture survives a concurrent agent write. The fake lands a Hermes apply between the gesture's
  // read and its write; the session re-reads once and applies the same gesture on the new revision.
  const LIGHT = (fg, primary, seed = '#ffffff', sidebar = '#f6f8fa') => `:root{--theme-fg:${fg};--ui-base:${fg};--ui-accent:${primary};--dt-primary-solid:${primary};--dt-ring:${primary};--dt-primary-solid-foreground:#fcfcfc;--ui-bg-chrome:color-mix(in srgb,${seed} 92%,#f3f3f3);--ui-bg-sidebar:${sidebar};--ui-bg-secondary:color-mix(in srgb,${primary} 11%,color-mix(in srgb,${fg} 7%,transparent));--ui-bg-tertiary:color-mix(in srgb,${primary} 8%,color-mix(in srgb,${fg} 5%,transparent));--ui-text-primary:color-mix(in srgb,${fg} 94%,transparent);--ui-text-secondary:color-mix(in srgb,${fg} 74%,transparent);--ui-text-tertiary:color-mix(in srgb,${fg} 54%,transparent);--ui-text-quaternary:color-mix(in srgb,${fg} 36%,transparent);--ui-stroke-primary:color-mix(in srgb,${primary} 24%,color-mix(in srgb,${fg} 10%,transparent));--ui-stroke-secondary:color-mix(in srgb,${primary} 16%,color-mix(in srgb,${fg} 7%,transparent));--ui-stroke-tertiary:color-mix(in srgb,${primary} 10%,color-mix(in srgb,${fg} 5%,transparent));--ui-red:#cf2d56;--ui-yellow:#c08532;--ui-green:#1f8a65;--ui-cyan:#4c7f8c;--ui-blue:#0053fd;--ui-purple:#9e94d5}html,body,#root{background:${seed};color:${fg}}`
  const THEME_CSS = { dark: '', light: LIGHT('#1f2328', '#0053fd') }
  // The note: inside the Timeline pane, not covered, text >= 4.5:1 on what is behind it (computed
  // colours composited over the ancestors' backgrounds, as the browser paints them).
  const noteSeen = () => page.evaluate(s => {
    const e = document.querySelector(s + '[data-testid="tl-edit-note"]')
    if (!e) return null
    const parse = c => { let m = /^rgba?\(([^)]+)\)$/.exec(c); if (m) { const v = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [v[0], v[1], v[2], v.length > 3 ? v[3] : 1] }
      m = /^color\(srgb ([^)]+)\)$/.exec(c); if (m) { const v = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [v[0] * 255, v[1] * 255, v[2] * 255, v.length > 3 ? v[3] : 1] } return [0, 0, 0, 0] }
    const over = (top, under) => { const a = top[3]; return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1] }
    const chain = []; for (let n = e; n; n = n.parentElement) chain.unshift(n)
    let bg = [255, 255, 255, 1]; for (const n of chain) { const c = parse(getComputedStyle(n).backgroundColor); if (c[3] > 0) bg = over(c, bg) }
    const textNode = e.querySelector('span') || e, fg = over(parse(getComputedStyle(textNode).color), bg)
    const lum = p => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }; return 0.2126 * f(p[0]) + 0.7152 * f(p[1]) + 0.0722 * f(p[2]) }
    const x = lum(fg), y = lum(bg), ratio = Math.round((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) * 100) / 100
    const r = e.getBoundingClientRect(), pane = document.querySelector(s + '[data-testid="tl"]').getBoundingClientRect()
    const top = document.elementFromPoint(r.left + Math.min(20, r.width / 2), r.top + r.height / 2)
    const whole = textNode.scrollWidth <= textNode.clientWidth + 1 && textNode.scrollHeight <= textNode.clientHeight + 1
    return { kind: e.dataset.kind, text: e.textContent, show: Boolean(e.querySelector('[data-testid="tl-edit-note-show"]')), ratio, size: parseFloat(getComputedStyle(textNode).fontSize), whole, w: Math.round(textNode.clientWidth),
      inside: r.left >= pane.left - 0.5 && r.right <= pane.right + 0.5 && r.top >= pane.top - 0.5 && r.bottom <= pane.bottom + 0.5 && r.width > 0 && r.height >= 24, covered: !(top && e.contains(top)) }
  }, TL)
  // Every apply and read since `since` (callsSince leaves reads out).
  const artistCalls = since => page.evaluate(n => window.__tl.calls.slice(n).filter(c => c.url === '/projects/timeline/apply' || c.url === '/projects/timeline/read').map(c => ({ url: c.url.replace('/projects/timeline/', ''), body: c.body })), since)
  const raceTrim = async (vp, theme, agentOps) => {
    await boot(vp, { revision: 4, kept: { 3: SAMPLE_CUT.state }, labels: { 4: 'Trim Take 1' } })
    if (THEME_CSS[theme]) await page.evaluate(css => { const st = document.createElement('style'); st.dataset.tlTheme = 'light'; st.textContent = css; document.head.appendChild(st) }, THEME_CSS[theme])
    // the theme is painted when the pane's computed text colour follows it (a condition, not a fixed wait)
    if (THEME_CSS[theme]) await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="tl"]'); return e && getComputedStyle(e).color !== 'rgb(255, 255, 255)' && document.querySelector('style[data-tl-theme]') }, TL, { timeout: 3000 }).catch(() => {})
    await settle()
    const g = await geo(), X = f => g.x + (f - g.start) * g.ppf
    await page.evaluate(ops => { window.__tl.agentBefore = ops }, agentOps)
    const c0 = (await T()).calls, a0 = (await T()).applied
    await drag(X(STARTS[1]) - edgeOff(g, 24), g.rows['track:V1'].mid, [X(STARTS[1]) - edgeOff(g, 24) - 3 * g.ppf], { alt: true })
    await settle()
    return { t: await T(), calls: await artistCalls(c0), applied: await appliedSince(a0), labels: await page.evaluate(() => window.__tl.labels), note: await noteSeen() }
  }
  const AGENT_MOVE = [{ op: 'move', clips: ['c_30'], delta: 12 }] // Hermes moves the V2 overlay (clip A)
  const ARTIST_TRIM = { op: 'trim', clip: 'c_1', edge: 'out', delta: -3 } // the artist trims Take 1's tail (clip B)
  for (const vp of SIZES) {
    const W = vp.width
    const r = await raceTrim(vp, 'dark', AGENT_MOVE)
    const want = await page.evaluate(([st, a, b]) => { const O = window.__tlOps; return O.applyOps(O.applyOps(st, a).state, [b]).state }, [SAMPLE_CUT.state, AGENT_MOVE, ARTIST_TRIM])
    const applies = r.calls.filter(c => c.url === 'apply')
    const by = r.applied.map(a => `${a.by}:${a.ops.map(o => o.op).join('+')}@${a.expected}`)
    PL.step(canon(r.t.state) === canon(want) && r.t.revision === 6 && JSON.stringify(by) === JSON.stringify(['hermes:move@4', 'artist:trim@5']) && canon(r.applied[1].ops) === canon([ARTIST_TRIM]) && r.note === null,
      `TLE ${W} w8-agent: Hermes moves the overlay between the artist's read and write: both edits are in the document (rev ${r.t.revision}), Hermes' revision first and then the artist's (${JSON.stringify(by)}), no conflict note (${JSON.stringify(r.note)})`)
    PL.step(applies.length === 2 && applies[0].body.expected_revision === 4 && applies[1].body.expected_revision === 5 && r.calls.findIndex(c => c.url === 'read') > r.calls.indexOf(applies[0]) && r.calls.findIndex(c => c.url === 'read') < r.calls.indexOf(applies[1]) && /* w39-words: the editor's phrase */ r.labels[5] === 'Hermes: Move' && r.labels[6] === r.applied[1].label,
      `TLE ${W} w8-agent: one refused write (expected 4), one re-read, the same gesture once more on revision 5; the history reads "${r.labels[5]}" then "${r.labels[6]}" (${JSON.stringify(r.calls.map(c => c.url + (c.body.expected_revision !== undefined ? '@' + c.body.expected_revision : '')))})`)
    if (W === 1600) await PL.shot('timeline-edit-agent-race-1600')
    // Ctrl+Z undoes the artist's trim only: Hermes' move stays.
    const c1 = (await T()).calls
    await page.keyboard.press('Control+z'); await settle()
    const u = await T(), uc = await callsSince(c1)
    const agentOnly = await page.evaluate(([st, a]) => window.__tlOps.applyOps(st, a).state, [SAMPLE_CUT.state, AGENT_MOVE])
    PL.step(canon(u.state) === canon(agentOnly) && uc.length === 2 && uc[0].body.revision === 5 && uc[1].body.expected_revision === 6,
      `TLE ${W} w8-agent: Ctrl+Z then undoes the artist's trim and keeps Hermes' move (restores revision ${uc[0] && uc[0].body.revision} with expected ${uc[1] && uc[1].body.expected_revision})`)
  }
  // A gesture that no longer applies (Hermes deleted the clip being trimmed): the note, nothing changed.
  for (const vp of SIZES) for (const theme of ['dark', 'light']) {
    const W = vp.width
    const AGENT_DELETE = [{ op: 'delete', clips: ['c_1'] }]
    const r = await raceTrim(vp, theme, AGENT_DELETE)
    const afterAgent = await page.evaluate(([st, a]) => window.__tlOps.applyOps(st, a).state, [SAMPLE_CUT.state, AGENT_DELETE])
    const by = r.applied.map(a => `${a.by}:${a.ops.map(o => o.op).join('+')}@${a.expected}`)
    const n = r.note
    PL.step(n && n.kind === 'conflict' && /The cut changed meanwhile \(Hermes edited it\)\. Your edit was not applied\./.test(n.text) && n.show && canon(r.t.state) === canon(afterAgent) && r.t.revision === 5 && JSON.stringify(by) === JSON.stringify(['hermes:delete@4']) && r.calls.filter(c => c.url === 'apply').length === 1,
      `TLE ${W} ${theme} w8-agent: Hermes deleted the clip being trimmed: the conflict note with "Show change", the document is Hermes' (rev ${r.t.revision}), the artist wrote nothing (${JSON.stringify(by)})`)
    PL.step(n && n.inside && !n.covered && n.ratio >= 4.5 && n.size >= 11 && n.whole,
      `TLE ${W} ${theme} w8-agent: the note is inside the Timeline, not covered, shown whole (not cut off: ${n && n.whole}, ${n && n.w} px wide), text ${n && n.size} px at ${n && n.ratio}:1 (>= 4.5)`)
    await PL.shot(`timeline-edit-conflict-${W}-${theme}`)
    await page.evaluate(() => { for (const st of document.querySelectorAll('style[data-tl-theme]')) st.remove() })
  }
  await boot(SIZES[0])
  // Ctrl+Z while typing in a text field does nothing to the timeline.
  c0 = (await T()).calls
  await page.evaluate(() => { const i = document.createElement('input'); i.id = 'tle-input'; document.querySelector('[data-slot="timeline"]').appendChild(i); i.focus() })
  await page.keyboard.press('Control+z'); await page.waitForTimeout(300)
  calls = await callsSince(c0)
  await page.evaluate(() => document.getElementById('tle-input').remove())
  PL.step(calls.length === 0, `TLE: Ctrl+Z inside a focused text field sends nothing (${calls.length} calls)`)
  PL.frame = null
  await page.setViewportSize({ width: 1600, height: 1000 })
  PL.step(PL.errors.length === 0, 'TLE: no page errors' + (PL.errors.length ? ': ' + PL.errors.slice(0, 2).join(' | ') : ''))
}
