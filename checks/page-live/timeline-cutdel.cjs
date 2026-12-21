'use strict'
// Film Suite page-live section TlCutDel (run alone with --only TlCutDel): lane w4-cutdel, boards E5-A / E7.
// 1. Cut at 496 (E5-A): V2 and the A1 clip-sound row hidden, the tracks zoomed (taller V1 / music, 2x Fit),
//    the clip strip below the tracks. 2. Hermes changes dashed: the clips Hermes changed carry a dashed
//    outline in the Hermes colour besides the Nous mark (w39-p2-mark: pixels vs the DOM mark); Dismiss clears both (canvas pixels). 3. A1 as its own row
//    under V1 ("off under music"): the clip-sound bands live there, not at the foot of the V1 tile.
// 4. Deliver at 496: the viewer, transport and render range stay visible while the column scrolls (sticky).
// 5. Source request from Media: $cutSourceRequest {ref, label} opens the clip on the viewer's Source side;
//    IN / OUT + Enter inserts at the playhead, Append appends (the agent's insert / append); the atom clears.
// 6. Export push: jobs.changed for an export (tlexp_..., the project's scope) makes this window read the
//    queue once and the frame's job chip follow it; no queue polling while Deliver is closed in event mode.
// Fixture: checks/fixtures/timeline/sample-cut.json; the fake apply runs the REAL ops twin (timeline-fake.cjs).
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
const badgePixels = require('./hermes-badge-pixels.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const FIX = path.join(__dirname, '..', 'fixtures', 'timeline')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(FIX, 'sample-cut.json'), 'utf8'))
  const PROJECT = { project_id: 'prj_' + '7'.repeat(32), name: 'Night Drive', revision: 1, shoot: { revision: 1, state: {} } }
  const SCOPE = 'film_owner:' + PROJECT.project_id
  const v1 = st => st.timelines[0].tracks[0].items
  const LENS = v1(SAMPLE_CUT.state).map(i => i.duration_frames)
  const STARTS = LENS.reduce((a, d, i) => (a.push(i ? a[i - 1] + LENS[i - 1] : 0), a), [])
  const TOTAL = LENS.reduce((a, b) => a + b, 0)
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  const SOURCES = SAMPLE_CUT.state.timelines[0].tracks.flatMap(t => t.items || []).filter(i => i.source).map(i => ({ ref: i.source.ref, status: 'online', stream_url: 'hermes-media://stream/' + encodeURIComponent('C:\\Users\\artist\\renders\\' + i.id + '.webm') }))
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && url.startsWith('/projects/timeline/export')) {
        ;(T.exportCalls = T.exportCalls || []).push({ url, at: Date.now() })
        const jobs = T.jobs || []
        if (url === '/projects/timeline/export/queue') return { schema: 'studio.timeline-export-queue/1', action: body.action || 'list', jobs: jobs.map(j => ({ ...j })), running: (jobs.find(j => j.state === 'running') || {}).job_id || null, waiting: jobs.filter(j => j.state === 'waiting').length }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      if (T && url.startsWith('/projects/timeline/')) {
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-10-20T12:00:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: T.sources || [] }
        if (url === '/projects/timeline/revisions' && body.revision === undefined) return { revisions: [] }
        if (url === '/projects/timeline/revisions') { const kept = T.kept && T.kept[body.revision]; return kept ? { exists: true, revision: body.revision, updated_at: '2026-10-20T11:00:00Z', label: '', by: 'artist', state: kept } : { error: { code: 'revision_unknown', message: 'not kept' } } }
        if (url === '/projects/timeline/apply') return window.__tlApply(T, body)
        if (url === '/projects/timeline/peaks') {
          if (!T.withPeaks) return { error: { code: 'no_sound', message: 'not faked' } }
          const n = 100 * 20
          return { ref: body.ref, buckets_per_second: 100, samples: n * 480, sample_rate: 48000, channels: 1, loudness: null, peaks: Array.from({ length: n }, (_, i) => { const a = 0.2 + 0.7 * Math.abs(Math.sin(i / 9)); return [-a, a] }) }
        }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      if (T && url === '/media/feed/poster') { const c = document.createElement('canvas'); c.width = 64; c.height = 36; const g = c.getContext('2d'); g.fillStyle = '#6a8'; g.fillRect(0, 0, 64, 36); return { mime_type: 'image/png', data_base64: c.toDataURL('image/png').split(',')[1] } }
      return base(url, opts)
    }
  }
  const boot = async (vp, extra = {}, { push = false } = {}) => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = false
    PL.pushEvents = push
    await PL.install('full', { before: [INJECT, FAKE] })
    PL.pushEvents = false
    await page.evaluate(([state, sources, extra]) => { window.__tl = Object.assign({ calls: [], revision: 1, state, sources, kept: {}, applied: [], jobs: [] }, extra) }, [SAMPLE_CUT.state, SOURCES, extra])
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 914 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
    await page.waitForTimeout(500)
  }
  const geo = () => page.evaluate(s => {
    const l = document.querySelector(s + '[data-testid="tl-lanes"]'), r = l.getBoundingClientRect(), rows = {}
    let y = r.top
    for (const h of document.querySelectorAll(s + '.tlv-head')) { const hh = h.getBoundingClientRect().height; rows[h.dataset.row] = { y, h: hh, mid: y + hh / 2, text: h.textContent }; y += hh }
    const c = document.querySelector(s + '[data-testid="tl-canvas"]')
    return { x: r.left, y: r.top, w: r.width, ppf: Number(l.dataset.ppf), start: Number(l.dataset.start), rows, heads: [...document.querySelectorAll(s + '.tlv-head')].map(h => h.dataset.row), tiles: JSON.parse(c.dataset.tiles || '[]'), hermes: c.dataset.hermes === undefined ? null : JSON.parse(c.dataset.hermes), waves: JSON.parse(c.dataset.clipWaves || '[]') }
  }, TL)
  const settle = async () => { await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="tl"]'); return e && e.dataset.revision === String(window.__tl.revision) && !e.dataset.busy }, TL, { timeout: 5000 }).catch(() => {}); await page.waitForTimeout(150) }
  const seek = async f => { await page.evaluate(f => document.querySelector('[data-slot="timeline"] [data-testid="tl-frame"]').__timelineEngine.seek(f), f); await page.waitForTimeout(120) }
  // Two frames after a condition: the canvas has painted what the condition announced.
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const focusTl = () => page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
  const box = sel => page.evaluate(q => { const e = document.querySelector(q); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), b: Math.round(b.bottom), r: Math.round(b.right) } }, sel)
  // Canvas pixels in the colour `css` along a horizontal line (x0..x1 at y, CSS px): { hit, tot, runs }.
  const pixels = (css, x0, x1, y) => page.evaluate(([s, css, x0, x1, y]) => {
    const cv = document.querySelector(s + '[data-testid="tl-canvas"]'), cr = cv.getBoundingClientRect(), k = cv.width / cr.width, g = cv.getContext('2d')
    x0 -= cr.left; x1 -= cr.left; y -= cr.top
    const p = document.createElement('span'); p.style.color = css; document.body.appendChild(p); const want = getComputedStyle(p).color.match(/\d+/g).map(Number); p.remove()
    let hit = 0, tot = 0, runs = 0, prev = false
    for (let x = x0; x < x1; x += 1) { const d = g.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; const on = Math.abs(d[0] - want[0]) + Math.abs(d[1] - want[1]) + Math.abs(d[2] - want[2]) <= 40; tot += 1; if (on) hit += 1; if (on && !prev) runs += 1; prev = on }
    return { hit, tot, runs, want }
  }, [TL, css, x0, x1, y])
  const palette = () => page.evaluate(s => JSON.parse(document.querySelector(s + '[data-testid="tl-canvas"]').dataset.palette || '{}'), TL)
  const theme = css => page.evaluate(c => { document.querySelectorAll('style[data-tl-theme]').forEach(e => e.remove()); if (c) { const st = document.createElement('style'); st.dataset.tlTheme = 'x'; st.textContent = c; document.head.appendChild(st) } }, css)
  const fg = '#1f2328', primary = '#0053fd'
  const LIGHT = `:root{--theme-fg:${fg};--ui-base:${fg};--ui-accent:${primary};--dt-primary-solid:${primary};--ui-bg-chrome:#f3f3f3;--ui-bg-sidebar:#f6f8fa;--ui-bg-secondary:#eef1f6;--ui-bg-tertiary:#f2f4f8;--ui-text-primary:${fg};--ui-text-secondary:#4b5057;--ui-text-tertiary:#62676e;--ui-stroke-primary:#d0d6e0;--ui-stroke-secondary:#dde2ea;--ui-stroke-tertiary:#e7ebf0;--ui-bg-elevated:#ffffff;--ui-bg-primary:#ffffff}`
  const ITEMS = process.env.TLCD_ITEMS || '1,2,3,4,5,6'

  // ---- Item 1: Cut at 496 per E5-A (V2 and A1 hidden, tracks zoomed, clip strip below) ----
  if (ITEMS.includes('1')) for (const [name, css] of [['dark', ''], ['light', LIGHT]]) for (const vp of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = vp.width
    await boot(vp); await theme(css); await page.waitForTimeout(250)
    const g = await geo()
    await page.mouse.click(g.x + (STARTS[g.ppf * LENS[1] > 30 ? 1 : 0] + 3 - g.start) * g.ppf, g.rows['track:V1'].mid); await page.waitForTimeout(200)
    const fitPpf = (g.w - 8) / TOTAL
    const tracks = await box(TL + '[data-testid="tl-tracks"]'), strip = await box(TL + '[data-testid="tl-clipstrip"]'), monitor = await box(TL + '[data-testid="tl-monitor"]')
    const nh = await PL.noHScroll()
    if (W === 496) {
      PL.step(JSON.stringify(g.heads) === '["ruler","markers","track:V1","music"]' && g.rows['track:V1'].h >= 96 && g.rows.music.h >= 88 && g.ppf >= fitPpf * 1.9 && Boolean(strip) && strip.y >= tracks.b - 1 && monitor && monitor.h >= 120 && nh.scroll && !nh.offenders.length,
        `TLCD 496 ${name}: E5-A: rows ${g.heads.join(' ')} (V2 and A1 hidden), V1 ${Math.round(g.rows['track:V1'].h)} px, music ${Math.round(g.rows.music.h)} px, zoom ${g.ppf.toFixed(3)} px/f = ${(g.ppf / fitPpf).toFixed(2)}x Fit; the clip strip (y ${strip && strip.y}) below the tracks (bottom ${tracks && tracks.b}); monitor ${monitor && monitor.h} px; no horizontal scroll`)
      // Fit (Shift+Z) still shows the whole cut.
      await focusTl(); await page.keyboard.press('Shift+Z'); await page.waitForTimeout(200)
      const g2 = await geo()
      PL.step(Math.abs(g2.ppf - fitPpf) < 0.01 && g2.start === 0, `TLCD 496 ${name}: Shift+Z fits the whole cut (${g2.ppf.toFixed(3)} px/f, start ${g2.start})`)
    } else {
      PL.step(JSON.stringify(g.heads) === '["ruler","markers","track:V2","track:V1","clipsound","music"]' && Math.abs(g.ppf - fitPpf) < 0.01, `TLCD 1600 ${name}: the wide Cut keeps V2 and A1 (${g.heads.join(' ')}) and opens fitted (${g.ppf.toFixed(3)} px/f)`)
    }
    await PL.shot(`w4-cut-${W}-${name}`)
  }
  await theme('')

  // ---- Item 2: Hermes changes dashed (outline + Nous mark), cleared when the line is dismissed ----
  const HERMES = JSON.parse(JSON.stringify(SAMPLE_CUT.state)); v1(HERMES)[1].duration_frames = 24
  // Lane w39-p2-mark: a marker Hermes set on the Cut ruler (frame 60) carries the Nous mark before its name.
  HERMES.timelines[0].markers = [...(HERMES.timelines[0].markers || []), { id: 'mh1', frame: 60, duration_frames: 0, name: 'Hermes beat', note: '', kind: 'note', color: '', shot_id: null, by: 'hermes' }]
  if (ITEMS.includes('2')) for (const [name, css] of [['dark', ''], ['light', LIGHT]]) for (const vp of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = vp.width
    await boot(vp, { state: HERMES, revision: 2, by: 'hermes', label: 'Hermes: extend Take 2 by one beat', kept: { 1: SAMPLE_CUT.state } }); await theme(css)
    await page.waitForSelector(TL + '[data-testid="tl-hermes"]', { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(300)
    let g = await geo()
    const pal = await palette()
    const t2 = g.tiles.find(t => t.id === 'c_2')
    const row = g.rows['track:V1']
    const lx = t2 ? g.x + t2.x + 4 : 0, rx = t2 ? g.x + t2.x + Math.min(t2.w, 400) - 22 : 0
    const top = t2 ? await pixels(pal.hermes, lx, rx, row.y + 3) : null, bot = t2 ? await pixels(pal.hermes, lx, rx, row.y + row.h - 4) : null
    const drawn = (g.hermes || []).map(h => h.id)
    PL.step(Boolean(t2) && drawn.includes('c_2') && drawn.length >= 3 && top.hit >= top.tot * 0.4 && top.hit <= top.tot * 0.8 && top.runs >= 3 && bot.runs >= 3,
      `TLCD ${W} ${name}: what Hermes changed carries a dashed outline in the Hermes colour (${(g.hermes || []).length} clips drawn: ${drawn.slice(0, 4).join(' ')}…); on Take 2's top edge ${top && top.hit}/${top && top.tot} px are the colour in ${top && top.runs} dashes, bottom ${bot && bot.runs} dashes`)
    // Lane w39-p2-mark: the badge is the Nous mark (pixels against the DOM mark at the same size), never the letter;
    // at device pixel ratio 1 here and 2 below. The decode fallback is no badge: 'pending', never a glyph.
    await page.waitForFunction(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return c && /"badge":"mark"/.test(c.dataset.hermes || '') }, TL, { timeout: 4000 }).catch(() => {})
    g = await geo()
    const marked = (g.hermes || []).filter(h => h.badge === 'mark'), narrow = (g.hermes || []).filter(h => h.w < 18)
    const mk = marked.find(h => h.id === 'c_2') || marked[0]
    const bp = mk ? await badgePixels(page, TL, mk, pal.hermes) : { ok: false }
    PL.step(Boolean(mk) && bp.ok && (g.hermes || []).every(h => h.w >= 18 ? h.badge === 'mark' : h.badge === false) && marked.length >= 3,
      `TLCD ${W} ${name}: Hermes' clip badge is the Nous mark, not a box with a letter (${marked.length} marks, ${narrow.length} clips too narrow; ${mk && mk.id} vs the Hermes line's mark: ${JSON.stringify(bp)})`)
    if (PL.SHOTS && mk) { const cr = await box(TL + '[data-testid="tl-canvas"]'); await page.screenshot({ path: path.join(PL.SHOTS, `w39-badge-${W}-${name}.png`), clip: { x: cr.x + mk.bx - 30, y: cr.y + mk.by - 8, width: 48, height: 30 } }) }
    if (W === 1600) {
      const hmk = await page.evaluate(s => JSON.parse(document.querySelector(s + '[data-testid="tl-canvas"]').dataset.hermesMarkers || '[]'), TL)
      const fm = hmk.find(m => m.id === 'mh1' && m.badge === 'mark')
      const fp = fm ? await badgePixels(page, TL, fm, pal.hermes) : { ok: false }
      PL.step(Boolean(fm) && fp.ok, `TLCD ${W} ${name}: a marker Hermes set on the Cut ruler carries the Nous mark before its name (${JSON.stringify(hmk)} ${JSON.stringify(fp)})`)
      if (PL.SHOTS && fm) { const cr = await box(TL + '[data-testid="tl-canvas"]'); await page.screenshot({ path: path.join(PL.SHOTS, `w39-cut-marker-${name}.png`), clip: { x: cr.x + fm.bx - 14, y: cr.y + fm.by - 5, width: 110, height: 24 } }) }
    }
    if (W === 1600) {
      // Device pixel ratio 2 (CDP override, the same page): the canvas backs 2x and the mark stays crisp against the DOM mark.
      // The scale to come back to, read before the override.
      const dpr0 = await page.evaluate(() => window.devicePixelRatio)
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: vp.width, height: vp.height, deviceScaleFactor: 2, mobile: false })
      await page.evaluate(() => window.dispatchEvent(new Event('resize'))); await theme(css + ' ')
      // The canvas backs 2x once the override is in effect (its bitmap is twice its CSS box), then two frames for the paint.
      await page.waitForFunction(s => { const cv = document.querySelector(s + '[data-testid="tl-canvas"]'); return window.devicePixelRatio === 2 && cv && Math.round(cv.width / cv.getBoundingClientRect().width) === 2 }, TL, { timeout: 5000 }).catch(() => {}); await frames()
      const g2 = await geo(), mk2 = (g2.hermes || []).find(h => h.id === (mk && mk.id) && h.badge === 'mark')
      const bp2 = mk2 ? await badgePixels(page, TL, mk2, pal.hermes, cdp) : { ok: false }
      PL.step(Boolean(mk2) && bp2.ok && bp2.dpr === 2, `TLCD ${W} ${name} @2x: the mark on the canvas matches the DOM mark at device pixel ratio 2 (${JSON.stringify(bp2)})`)
      if (PL.SHOTS && mk2) { const cr = await box(TL + '[data-testid="tl-canvas"]'); const shot = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: cr.x + mk2.bx - 30, y: cr.y + mk2.by - 8, width: 48, height: 30, scale: 1 } }); fs.writeFileSync(path.join(PL.SHOTS, `w39-badge-${W}-${name}-2x.png`), Buffer.from(shot.data, 'base64')) }
      await cdp.send('Emulation.clearDeviceMetricsOverride'); await cdp.detach(); await page.setViewportSize(vp)
      await page.waitForFunction(([s, d]) => { const cv = document.querySelector(s + '[data-testid="tl-canvas"]'); return window.devicePixelRatio === d && cv && Math.round(cv.width / cv.getBoundingClientRect().width) === Math.round(d) }, [TL, dpr0], { timeout: 5000 }).catch(() => {}); await frames()
    }
    await PL.shot(`w4-cut-hermes-${W}-${name}`)
    await page.click(TL + '[data-testid="tl-hermes-dismiss"]', { timeout: 2000 }).catch(() => {}); await page.waitForTimeout(300)
    g = await geo()
    const after = t2 ? await pixels(pal.hermes, lx, rx, row.y + 3) : null
    const line = await box(TL + '[data-testid="tl-hermes"]')
    PL.step(!line && Array.isArray(g.hermes) && g.hermes.length === 0 && after && after.hit === 0, `TLCD ${W} ${name}: Dismiss clears the line, the outlines and the mark (${JSON.stringify(g.hermes)}, Take 2's edge ${after && after.hit} px in the colour)`)
  }
  await theme('')

  // ---- Item 3: A1 as its own row ("off under music"); the clip-sound band moved there ----
  const RATED = JSON.parse(JSON.stringify(SAMPLE_CUT.state)); v1(RATED)[0].audio = 'on'
  if (ITEMS.includes('3')) for (const vp of [{ width: 1600, height: 1000 }]) {
    const W = vp.width
    await boot(vp, { state: RATED, withPeaks: true })
    await page.waitForFunction(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return c && c.dataset.clipWaves && JSON.parse(c.dataset.clipWaves).length > 3 }, TL, { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(200)
    let g = await geo()
    const a1 = g.rows.clipsound, vr = g.rows['track:V1']
    const inRow = a1 && g.waves.length >= 12 && g.waves.every(w => g.y + w.y >= a1.y - 0.5 && g.y + w.y + w.h <= a1.y + a1.h + 0.5)
    const atClip = g.waves.every(w => { const i = v1(RATED).findIndex(c => c.id === w.id); return i >= 0 && Math.abs(w.x - (STARTS[i] - g.start) * g.ppf) <= 1 })
    PL.step(Boolean(a1) && a1.text === 'A1' && g.heads.indexOf('clipsound') === g.heads.indexOf('track:V1') + 1 && inRow && atClip && g.waves.find(w => w.id === 'c_1').audio === 'on' && g.waves.filter(w => w.id !== 'c_1').every(w => w.audio === 'off'),
      `TLCD ${W}: A1 is its own row under V1 ("${a1 && a1.text}", ${a1 && Math.round(a1.h)} px); ${g.waves.length} clip-sound bands lie in it at their clips' x; Take 1 on, the others off ${JSON.stringify(g.waves.slice(0, 3))}`)
    const pal = await palette()
    const w1 = g.waves.find(w => w.id === 'c_1')
    const inA1 = await pixels(pal.wave, g.x + w1.x + 3, g.x + w1.x + w1.w - 3, a1.y + a1.h / 2)
    const foot = await pixels(pal.wave, g.x + w1.x + 3, g.x + w1.x + w1.w - 3, vr.y + vr.h - 6)
    PL.step(inA1.hit >= inA1.tot * 0.8 && foot.hit <= foot.tot * 0.1, `TLCD ${W}: pixels: Take 1's waveform colour on ${inA1.hit}/${inA1.tot} columns of the A1 row's middle, on ${foot.hit}/${foot.tot} at the foot of its V1 tile`)
    // "off" is written on the off bands; a click on Take 3's band selects Take 3 (its clip).
    const w3 = g.waves.find(w => w.id === 'c_3')
    await page.mouse.click(g.x + w3.x + w3.w / 2, a1.mid); await page.waitForTimeout(200)
    const sel = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-selection"]').textContent, TL)
    PL.step(/^(Selected: )?Take 3 · V1/.test(sel), `TLCD ${W}: a click on Take 3's band in A1 selects Take 3 ("${sel}")`)
    // Levels unchanged: the inspector's Clip sound On still sends set_audio and the band turns full colour.
    const n0 = await page.evaluate(() => window.__tl.applied.length)
    await page.click(TL + '[data-testid="tl-insp-tab-audio"]', { timeout: 2000 }).catch(() => {}) // w16-cut (Tafel 4 D4.cutAudio): Clip sound lives in the Audio tab
    await page.click(TL + '[data-testid="tl-insp-sound"] [data-v="on"]', { timeout: 2000 }).catch(() => {}); await settle(); await page.waitForTimeout(300)
    const a = await page.evaluate(n => window.__tl.applied.slice(n), n0)
    g = await geo()
    PL.step(a.length === 1 && JSON.stringify(a[0].ops) === '[{"op":"set_audio","clip":"c_3","audio":"on"}]' && g.waves.find(w => w.id === 'c_3').audio === 'on', `TLCD ${W}: Clip sound On sends set_audio on for Take 3 and its A1 band is now on ${JSON.stringify(a.map(x => x.ops))}`)
    await PL.shot(`w4-cut-a1-${W}`)
  }

  // ---- Item 4: Deliver at 496: the viewer stays visible while the settings scroll ----
  if (ITEMS.includes('4')) for (const [name, css] of [['dark', ''], ['light', LIGHT]]) {
    await boot({ width: 496, height: 790 }); await theme(css)
    await page.click(TL + '[data-testid="tl-lanes"]', { position: { x: 30, y: 10 } })
    await page.keyboard.press('Control+m'); await page.waitForSelector(TL + '[data-testid="tl-deliver"]', { timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400)
    const D = TL + '[data-testid="tl-deliver"]'
    // Lane w16-dlv (CUT-087): without the 104 px preset tile row the closed column no longer scrolls 60 px at 790; the
    // render settings are opened (the 496 summary row) so the column scrolls under the sticky block as before.
    await page.click(D + ' [data-testid="tl-deliver-summary"]'); await page.waitForSelector(D + ' [data-testid="tl-deliver-tabpanel"]')
    const measure = () => page.evaluate(s => {
      const d = document.querySelector(s), r = e => { if (!e) return null; const b = e.getBoundingClientRect(); return { y: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height) } }
      return { top: d.scrollTop, max: d.scrollHeight - d.clientHeight, box: r(d), viewer: r(d.querySelector('.tldp-viewer')), bar: r(d.querySelector('[data-testid="tl-deliver-renderbar"]')), transport: r(d.querySelector('[data-testid="tl-deliver-transport"]')), go: r(d.querySelector('[data-testid="tl-deliver-go"]')), queue: r(d.querySelector('[data-testid="tl-deliver-queue"]')) }
    }, D)
    const m0 = await measure()
    await page.evaluate(s => { const d = document.querySelector(s); d.scrollTop = d.scrollHeight }, D); await page.waitForTimeout(250)
    const m1 = await measure()
    // Nothing scrolled under it paints over the sticky block: the element at the left of the transport and of the
    // range row (where the track heads pass under) belongs to the sticky block.
    m1.onTop = await page.evaluate(s => { const d = document.querySelector(s), st = d.querySelector('[data-testid="tl-deliver-stick"]'); if (!st) return false
      return ['[data-testid="tl-deliver-transport"]', '[data-testid="tl-deliver-renderbar"]'].every(q => { const r = d.querySelector(q).getBoundingClientRect(); return [12, 40, 70].every(dx => st.contains(document.elementFromPoint(r.left + dx, r.top + r.height / 2))) }) }, D)
    const vis = (e, b) => e && e.y >= b.y - 1 && e.b <= b.b + 1
    PL.step(m1.onTop && m1.max >= 60 && m1.top === m1.max && vis(m1.viewer, m1.box) && m1.viewer.h >= 200 && vis(m1.transport, m1.box) && vis(m1.bar, m1.box) && vis(m1.queue, m1.box) && Math.abs(m1.viewer.y - m0.viewer.y) <= 40,
      `TLCD 496 ${name}: Deliver scrolled to the end (${m1.top} of ${m1.max} px): the viewer (${m1.viewer && m1.viewer.y}..${m1.viewer && m1.viewer.b}, ${m1.viewer && m1.viewer.h} px), transport and range (${m1.bar && m1.bar.y}..${m1.bar && m1.bar.b}) stay inside the page (${m1.box.y}..${m1.box.b}) and on top of what scrolls under them (${m1.onTop}) with the queue (${m1.queue && m1.queue.y}); before: viewer at ${m0.viewer && m0.viewer.y}`)
    await PL.shot(`w4-deliver-496-scrolled-${name}`)
  }
  await theme('')

  // ---- Item 5: Source request from Media ($cutSourceRequest) ----
  if (ITEMS.includes('5')) for (const vp of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = vp.width
    // The resolver's facts the apply route fills in (routes/projects/timeline_1.py _timeline_enrich).
    const resolve = Object.fromEntries(v1(SAMPLE_CUT.state).map(i => [i.source.ref, { media_info: i.media_info, source_rate: i.source_rate }]))
    await boot(vp, { resolve })
    const take6 = v1(SAMPLE_CUT.state)[5]
    const at = STARTS[3]
    await seek(at)
    const set = v => page.evaluate(([s, v]) => { const e = document.querySelector(s + '[data-testid="tl"]'); if (!e.__cutSourceRequest) return false; e.__cutSourceRequest.set(v); return true }, [TL, v])
    const hooked = await set({ ref: take6.source.ref, label: 'Harbour at dawn' })
    await page.waitForTimeout(500)
    const s1 = await page.evaluate(s => {
      const v = document.querySelector(s + '[data-testid="tl-viewer"]'), src = document.querySelector(s + '[data-testid="tl-source"]'), vid = src && src.querySelector('video'), e = document.querySelector(s + '[data-testid="tl"]')
      return { viewer: v && v.dataset.viewer, ref: src && src.dataset.ref, from: src && src.dataset.origin, at: src && src.dataset.at, video: vid ? decodeURIComponent(vid.currentSrc || vid.src) : '', info: (document.querySelector(s + '[data-testid="tl-viewer-info"]') || {}).textContent, atom: e.__cutSourceRequest ? e.__cutSourceRequest.get() : 'none', where: [...document.querySelectorAll(s + '[data-testid="src-where"] button')].map(b => b.dataset.where + ':' + b.getAttribute('aria-pressed')) }
    }, TL)
    const addBox = await box(TL + '[data-testid="tl-source"] [data-testid="lb-add-cut"]'), split = await box(TL + '[data-testid="tl-split"]')
    s1.addFree = Boolean(addBox && split && addBox.b <= split.y)
    PL.step(s1.addFree && hooked && s1.viewer === 'source' && s1.ref === take6.source.ref && s1.from === 'media' && s1.at === '0' && /c_6\.webm/.test(s1.video) && /^Harbour at dawn · take/.test(s1.info) && s1.atom === null && s1.where.join() === 'playhead:true,end:false',
      `TLCD ${W}: $cutSourceRequest {ref, label} opens "${s1.info}" on the Source side (viewer ${s1.viewer}, from ${s1.from}, frame ${s1.at}, ${String(s1.video).split(/[\\/]/).pop()}), Insert / Append offered ${JSON.stringify(s1.where)}, Add above the splitter (${addBox && addBox.b} <= ${split && split.y}); the atom is cleared (${JSON.stringify(s1.atom)})`)
    // IN at source frame 5, OUT at 15, Enter: one insert at the playhead with that range.
    await focusTl()
    for (let k = 0; k < 5; k += 1) await page.keyboard.press('.')
    await page.keyboard.press('i')
    for (let k = 0; k < 10; k += 1) await page.keyboard.press('.')
    await page.keyboard.press('o'); await page.waitForTimeout(150)
    const n0 = await page.evaluate(() => window.__tl.applied.length)
    await page.keyboard.press('Enter')
    await page.waitForFunction(n => window.__tl.applied.length > n, n0, { timeout: 4000 }).catch(() => {}); await settle()
    let a = await page.evaluate(n => window.__tl.applied.slice(n), n0)
    let st = await page.evaluate(() => window.__tl.state)
    const ins = v1(st).find(i => i.id !== 'c_6' && i.source && i.source.ref === take6.source.ref)
    const back = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-viewer"]').dataset.viewer, TL)
    PL.step(a.length === 1 && a[0].ops.length === 1 && a[0].ops[0].op === 'insert' && a[0].ops[0].at_frame === at && a[0].ops[0].clip.source.ref === take6.source.ref && a[0].ops[0].clip.source_in_frame === 5 && a[0].ops[0].clip.duration_frames === 11 && Boolean(ins) && ins.duration_frames === 11 && v1(st).length === 13 && back === 'timeline',
      `TLCD ${W}: IN 5 / OUT 15 and Enter insert 11 f of it at the playhead (${a[0] && JSON.stringify(a[0].ops[0])}); V1 has ${v1(st).length} clips, the viewer is back on the Timeline (${back})`)
    // Append: the same request again, Append chosen, Add.
    await set({ ref: take6.source.ref, label: 'Harbour at dawn' }); await page.waitForTimeout(400)
    await page.click(TL + '[data-testid="src-where"] [data-where="end"]', { timeout: 2000 }).catch(() => {})
    const n1 = await page.evaluate(() => window.__tl.applied.length)
    await page.click(TL + '[data-testid="tl-source"] [data-testid="lb-add-cut"]', { timeout: 2000 }).catch(() => {})
    await page.waitForFunction(n => window.__tl.applied.length > n, n1, { timeout: 4000 }).catch(() => {}); await settle()
    a = await page.evaluate(n => window.__tl.applied.slice(n), n1)
    st = await page.evaluate(() => window.__tl.state)
    PL.step(a.length === 1 && a[0].ops[0].op === 'append' && a[0].ops[0].track === 'V1' && a[0].ops[0].clip.source.ref === take6.source.ref && v1(st)[v1(st).length - 1].source.ref === take6.source.ref, `TLCD ${W}: Append adds the whole clip at the end of V1 (${a[0] && JSON.stringify(a[0].ops[0])})`)
    // A ref that is no cut source is refused with words; the viewer stays on the Timeline.
    await set({ ref: 'C:/Users/artist/x.mov', label: 'x.mov' }); await page.waitForTimeout(300)
    const r = await page.evaluate(s => ({ viewer: document.querySelector(s + '[data-testid="tl-viewer"]').dataset.viewer, note: (document.querySelector(s + '[data-testid="tl-edit-note"]') || {}).textContent || '', atom: document.querySelector(s + '[data-testid="tl"]').__cutSourceRequest.get() }), TL)
    PL.step(r.viewer === 'timeline' && /x\.mov cannot go into the cut/.test(r.note) && r.atom === null, `TLCD ${W}: a path is no source: "${r.note}", the viewer stays ${r.viewer}`)
    if (W === 1600) await PL.shot('w4-cut-source-request-1600')
  }

  // ---- Item 6: export push event -> the frame's job chip, no polling while Deliver is closed ----
  if (ITEMS.includes('6')) {
    await boot({ width: 1600, height: 1000 }, {}, { push: true })
    await page.waitForTimeout(2500)
    const exportCalls = () => page.evaluate(() => (window.__tl.exportCalls || []).filter(c => c.url === '/projects/timeline/export/queue').length)
    const chip = () => page.evaluate(() => { const b = document.querySelector('[data-testid="film-suite-jobs-toggle"]'); return b ? { running: b.dataset.running, title: b.title } : null })
    const c0 = await exportCalls(); await page.waitForTimeout(3000); const c1 = await exportCalls(), k0 = await chip()
    const id = 'tlexp_' + 'a'.repeat(32)
    await page.evaluate(id => { window.__tl.jobs = [{ job_id: id, kind: 'film', state: 'running', number: 1, progress: 0.25, stage: 'film', elapsed_ms: 2000, label: 'Cut 1 · film · review', position: null }] }, id)
    // Another project's export is not this window's: no read.
    await page.evaluate(id => window.__emit('jobs.changed', { job_ids: [id], reason: 'submitted', owner_scope: 'film_owner:prj_' + '9'.repeat(32) }), id); await page.waitForTimeout(400)
    const c2 = await exportCalls()
    await page.evaluate(([id, scope]) => window.__emit('jobs.changed', { job_ids: [id], reason: 'submitted', owner_scope: scope }), [id, SCOPE])
    await page.waitForFunction(n => { const b = document.querySelector('[data-testid="film-suite-jobs-toggle"]'); return b && Number(b.dataset.running) === n }, Number(k0.running) + 1, { timeout: 3000 }).catch(() => {})
    const c3 = await exportCalls(), k1 = await chip()
    PL.step(c1 === c0 && c2 === c1 && c3 === c2 + 1 && k1 && Number(k1.running) === Number(k0.running) + 1,
      `TLCD 1600: in event mode with Deliver closed the queue is not polled (${c1 - c0} reads in 3 s); another project's jobs.changed reads nothing (${c2 - c1}); this project's jobs.changed for Hermes' export reads the queue once (${c3 - c2}) and the frame's job chip counts it (running ${k0 && k0.running} -> ${k1 && k1.running}, "${k1 && k1.title}")`)
    await page.evaluate(() => { const j = window.__tl.jobs[0]; j.state = 'done'; j.progress = 1; j.stage = 'done'; j.result = { folder: 'exports/timeline/x', files: {}, total_frames: 314 } })
    await page.evaluate(([id, scope]) => window.__emit('jobs.changed', { job_ids: [id], reason: 'state', owner_scope: scope }), [id, SCOPE])
    await page.waitForFunction(n => { const b = document.querySelector('[data-testid="film-suite-jobs-toggle"]'); return b && Number(b.dataset.running) === n }, Number(k0.running), { timeout: 3000 }).catch(() => {})
    const k2 = await chip(), c4 = await exportCalls()
    await page.waitForTimeout(5000)
    const c5 = await exportCalls()
    PL.step(k2 && Number(k2.running) === Number(k0.running) && c4 - c3 <= 2 && c5 === c4, `TLCD 1600: the "done" event takes the export off the chip's running count (${k2 && k2.running}); afterwards no queue reads in 5 s (${c5 - c4})`)
    await PL.shot('w4-export-push-1600')
    // w4-fix 6: the listener lives in the frame. With Image open and Cut never opened in this window, the same
    // events move the chip +1 and "done" takes it off again.
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'image'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = false; PL.pushEvents = true
    await PL.install('full', { before: [INJECT, FAKE] })
    PL.pushEvents = false
    await page.evaluate(([state, sources]) => { window.__tl = { calls: [], revision: 1, state, sources, kept: {}, applied: [], jobs: [] } }, [SAMPLE_CUT.state, SOURCES])
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 915 }) }, PROJECT)
    await page.waitForSelector('[data-slot="image"]', { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(2500)
    const onImg = await page.evaluate(() => ({ image: Boolean(document.querySelector('[data-slot="image"]:not([hidden])')), cut: document.querySelectorAll('[data-slot="timeline"] [data-testid="tl"]').length }))
    const i0 = await chip(), ic0 = await exportCalls()
    await page.evaluate(id => { window.__tl.jobs = [{ job_id: id, kind: 'film', state: 'running', number: 1, progress: 0.25, stage: 'film', elapsed_ms: 2000, label: 'Cut 1 · film · review', position: null }] }, id)
    await page.evaluate(([id, scope]) => window.__emit('jobs.changed', { job_ids: [id], reason: 'submitted', owner_scope: scope }), [id, SCOPE])
    await page.waitForFunction(n => { const b = document.querySelector('[data-testid="film-suite-jobs-toggle"]'); return b && Number(b.dataset.running) === n }, Number(i0 && i0.running) + 1, { timeout: 3000 }).catch(() => {})
    const i1 = await chip(), ic1 = await exportCalls()
    await page.evaluate(() => { const j = window.__tl.jobs[0]; j.state = 'done'; j.progress = 1; j.stage = 'done'; j.result = { folder: 'exports/timeline/x', files: {}, total_frames: 314 } })
    await page.evaluate(([id, scope]) => window.__emit('jobs.changed', { job_ids: [id], reason: 'state', owner_scope: scope }), [id, SCOPE])
    await page.waitForFunction(n => { const b = document.querySelector('[data-testid="film-suite-jobs-toggle"]'); return b && Number(b.dataset.running) === n }, Number(i0 && i0.running), { timeout: 3000 }).catch(() => {})
    const i2 = await chip()
    PL.step(onImg.image && onImg.cut === 0 && i0 && i1 && i2 && Number(i1.running) === Number(i0.running) + 1 && ic1 === ic0 + 1 && Number(i2.running) === Number(i0.running),
      `TLCD 1600: with Image open and Cut never opened, Hermes' export event moves the frame's job chip +1 (${i0 && i0.running} -> ${i1 && i1.running}, ${ic1 - ic0} queue read) and "done" takes it off (${i2 && i2.running}) ${JSON.stringify(onImg)}`)
  }
  PL.frame = null
  await page.setViewportSize({ width: 1600, height: 1000 })
  PL.step(PL.errors.length === 0, 'TLCD: no page errors' + (PL.errors.length ? ': ' + PL.errors.slice(0, 2).join(' | ') : ''))
}
