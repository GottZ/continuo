'use strict'
// Film Suite page-live section W29Fix2 (--only W29Fix2): lane w29-fix2.
// Item 0 (P2 CUT-184, maintainer window: Cut on the Teaser at a 1456 px window with the inspector docked):
// "Fit to beats" in the tool row and the Undo button both apply, but neither "Fitted N clips to beats" nor "Undone: …"
// was ever seen. Reference: Premiere's Automate to Sequence and Resolve keep the report of what an edit did on screen
// until the next action. The step drives it like the artist: a REAL mouse click (page.mouse at the button's centre) on
// the tool-row button at 1456 x 791 with the inspector docked, then samples the note on every animation frame for 9 s:
// it must be in the DOM, inside the viewport and the page, not covered (elementFromPoint at its text hits the note),
// with its text, and stay so for at least 8 s. Fixture: checks/fixtures/timeline/sample-cut.json (12 V1 clips, 120 BPM map);
// the fake apply runs the REAL ops twin (timeline-fake.cjs). No fixed waits.
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
const { FRAME_FAKE, frameData, scriptViews, seedScript } = require('../lib/frame-fake.cjs')

module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'timeline', 'sample-cut.json'), 'utf8'))
  const PROJECT = { project_id: 'prj_' + '29'.repeat(16), name: 'Teaser', revision: 1, shoot: { revision: 1, state: {} } }
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && body.track_sha256 === 'c'.repeat(64)) {
        if (url === '/music/evidence/import-v6') return { ok: true, evidence_id: 'e'.repeat(64) }
        if (url === '/music/waveform') return { ok: true, waveform: { schema: 'studio.music-waveform/1', track_sha256: body.track_sha256, estimated_effective_bucket_rate_hz: 50, requested_bucket_rate_hz: 50, bucket_count: 1500, duration_seconds: 30, buckets: Array.from({ length: 1500 }, (_, i) => { const a = 0.2 + 0.7 * Math.abs(Math.sin(i / 7)); return [-a, a] }) } }
        if (url === '/music/map/resolve') return { ok: true, map: window.__tlMap }
      }
      if (T && url.startsWith('/projects/timeline/')) {
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-11-08T13:20:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: T.sources || [] }
        if (url === '/projects/timeline/revisions') {
          if (Number.isInteger(body.revision)) { const st = T.revision === body.revision ? T.state : (T.kept || {})[body.revision]; return st ? { revision: body.revision, label: (T.labels || {})[body.revision] || '', by: 'artist', state: st } : { error: { code: 'revision_not_found', message: 'no such revision' } } }
          return { revisions: [] }
        }
        if (url === '/projects/timeline/write') {
          if (body.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'the timeline is at revision ' + T.revision } }
          T.kept = T.kept || {}; T.kept[T.revision] = T.state; T.revision += 1; T.state = JSON.parse(JSON.stringify(body.state)); T.label = body.label || ''; T.by = 'artist'
          ;(T.labels = T.labels || {})[T.revision] = T.label
          // The real route announces the write (film_events.timeline_changed), as the app's gateway does.
          setTimeout(() => window.__emit('timeline.changed', { project_id: window.__tlProject, revision: T.revision, by: 'artist' }), 0)
          return { revision: T.revision, updated_at: '2026-11-08T13:21:00Z', state: T.state }
        }
        if (url === '/projects/timeline/apply') {
          const out = window.__tlApply(T, body)
          if (!out.error && !out.dry_run) { (T.labels = T.labels || {})[T.revision] = out.label; setTimeout(() => window.__emit('timeline.changed', { project_id: window.__tlProject, revision: T.revision, by: 'artist' }), 0) }
          return out
        }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
  }
  const boot = async vp => {
    PL.frame = null
    await page.setViewportSize(vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false; window.__storage['filmSuite.cut.inspectorShown'] = true })
    PL.shootLive = false
    await PL.install('full', { before: [INJECT, FAKE] })
    await page.evaluate(([map, id]) => { window.__tlMap = map; window.__tlProject = id }, [SAMPLE_CUT.map, PROJECT.project_id])
    await page.evaluate(state => { window.__tl = { calls: [], revision: 1, state, sources: [], kept: {}, applied: [] } }, SAMPLE_CUT.state)
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 2901 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
  }
  // Samples the note on every animation frame for `ms`: shown = in the DOM, inside the viewport and the Cut, not covered.
  const sample = (ms, re) => page.evaluate(([s, ms, re]) => new Promise(done => {
    const t0 = performance.now(), log = []
    const tick = () => {
      const e = document.querySelector(s + '[data-testid="tl-edit-note"]'), root = document.querySelector(s + '[data-testid="tl"]')
      let shown = false, text = ''
      if (e && root) {
        const r = e.getBoundingClientRect(), R = root.getBoundingClientRect(), t = e.querySelector('.tlv-htext'), tr = t ? t.getBoundingClientRect() : r
        text = e.textContent
        const cx = tr.left + Math.min(20, tr.width / 2), cy = tr.top + tr.height / 2, hit = document.elementFromPoint(cx, cy)
        shown = r.height >= 20 && r.top >= R.top && r.bottom <= R.bottom + 0.5 && r.bottom <= innerHeight && r.right <= innerWidth + 0.5 && tr.width > 40 && Boolean(hit && e.contains(hit)) && new RegExp(re).test(text) && getComputedStyle(e).visibility !== 'hidden' && Number(getComputedStyle(e).opacity) > 0.5
      }
      log.push({ t: Math.round(performance.now() - t0), shown, text })
      if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(log)
    }
    tick()
  }), [TL, ms, re])
  const span = log => { let first = -1, last = -1; for (const x of log) if (x.shown) { if (first < 0) first = x.t; last = x.t } else if (first >= 0 && last >= 0 && x.t > last) break; return { first, last, held: first < 0 ? 0 : last - first, texts: [...new Set(log.map(x => x.text))].slice(0, 4) } }
  const click = async sel => { const b = await page.locator(sel).boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.up(); return b }


  // W29F_ITEMS (default all): run some items alone (W29F_ITEMS=0,1).
  const ITEMS = (process.env.W29F_ITEMS || '0,1,2,3,4').split(',')
  // W29F-0 (CUT-184): Fit to beats from the tool row at the artist's 1456 x 791 window, inspector docked.
  if (ITEMS.includes('0')) {
    await boot({ width: 1456, height: 791 })
    const ins = await page.evaluate(s => Boolean(document.querySelector(s + '[data-testid="tl-inspector"], ' + s + '.tli')), TL)
    const btn = TL + '[data-testid="tl-tool-fit-beats"]'
    await page.waitForSelector(btn + ':not([disabled])', { timeout: 8000 })
    const n = await page.evaluate(() => window.__tl.applied.length)
    const b = await click(btn)
    const watch = sample(9000, '^Fitted \\d+ clips? to beats')
    await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 6000 })
    const s = span(await watch)
    const fitted = await page.evaluate(() => window.__tl.state.timelines[0].tracks[0].items.filter(i => i.anchors && i.anchors.out).length)
    PL.step(fitted > 0 && s.first >= 0 && s.first < 1500 && s.held >= 8000,
      `W29F-0a 1456x791 (inspector docked ${ins}): a real click on Fit to beats (${JSON.stringify(b)}) fits ${fitted} clips; the note "Fitted N clips to beats" shows from ${s.first} ms and stays ${s.held} ms (>= 8000) ${JSON.stringify(s.texts)}`)
    await PL.shot('w29-fix2-fit-note-1456')
    // Undo in the tool row: "Undone: Fit … to beats", the same way.
    const undo = TL + '[data-testid="tl-tool-undo"]'
    await page.waitForSelector(undo + ':not([disabled]):not([aria-disabled="true"])', { timeout: 6000 })
    const r0 = await page.evaluate(() => window.__tl.revision)
    await click(undo)
    const watch2 = sample(9000, '^Undone: Fit')
    await page.waitForFunction(r0 => window.__tl.revision > r0, r0, { timeout: 6000 })
    const s2 = span(await watch2)
    PL.step(s2.first >= 0 && s2.first < 1500 && s2.held >= 8000,
      `W29F-0b 1456x791: a real click on Undo restores (rev ${r0} -> ${await page.evaluate(() => window.__tl.revision)}); the note "Undone: Fit …" shows from ${s2.first} ms and stays ${s2.held} ms (>= 8000) ${JSON.stringify(s2.texts)}`)
    await PL.shot('w29-fix2-undo-note-1456')
  }

  // W29F-1 (P2 VID-166; reference: the M-84 prompt and M-197 length already live in shoot state; Resolve / Premiere keep
  // a clip's audio in the project file): on the exact fresh Sample film state (W27RowsVid's FRESH, H3 Frames, the pad as
  // the Music track) opening Video writes nothing (VID-154), then "From Music" in Sound track writes ONE shoot-state PUT
  // whose catalogDrafts hold that track for the selected target. Old plugin-storage drafts are read, never written on open.
  if (ITEMS.includes('1')) {
    const SROOT = 'D:\\Sample film 10', PAD = SROOT + '\\sound\\harbour-pad.mp3'
    const W27 = fs.readFileSync(path.join(__dirname, 'video-rows.cjs'), 'utf8')
    const FRESH = { ...JSON.parse(W27.match(/const FRESH = (\{.*\})\r?\n/)[1]), approvedRoots: [SROOT], musicTrack: PAD }
    const SPROJECT = { project_id: 'prj_' + '2a'.repeat(16), name: 'Sample film 10', revision: 2, approved_roots: [SROOT] }
    const SH = '[data-slot="shoot"] '
    const SEED = () => {
      const base = window.fakeRest
      const P = window.__w29v = { rev: 3, state: null, puts: [] }
      const beats = Array.from({ length: 47 }, (_, i) => (i + 1) * 0.5), downbeats = Array.from({ length: 12 }, (_, i) => i * 2)
      window.fakeRest = async (url, opts = {}) => {
        const b = opts.body || {}
        if (url === '/music/analyze' && /harbour-pad/.test(String(b.path || ''))) return { proxy_path: 'C:/proxy/harbour-pad.webm', source_sha256: 'f'.repeat(64), decoded_audio: { duration_seconds: 5.2 }, beats, downbeats,
          sections: [{ time: 0, label: 'A' }], accents: [], tempo_global: { bpm: 120, confidence: 0.9, status: 'fixed' }, meter: { value: 4, status: 'fixed' } }
        if (url === '/music/peaks' && /harbour-pad/.test(String(b.path || ''))) return { peaks: Array.from({ length: 260 }, (_, i) => { const a = 0.3 + 0.3 * Math.abs(Math.sin(i / 17)); return [-a, a] }), buckets_per_sec: 50 }
        if (url === '/projects/state' && opts.method === 'PUT') {
          const st = JSON.parse(JSON.stringify(b.state || {}))
          P.puts.push({ rev: b.expected_revision, state: st })
          if (b.expected_revision !== P.rev) return { error: { code: 'project_conflict', message: 'Project changed since this revision' } }
          P.rev += 1; P.state = st
          return { project_id: b.project_ref && b.project_ref.project_id, revision: P.rev, updated_at: '2026-11-08T13:40:00Z', state: st }
        }
        if (url === '/projects/state' && (!opts.method || opts.method === 'POST')) return { project_id: b.project_ref && b.project_ref.project_id, revision: P.rev, updated_at: '2026-11-08T13:40:00Z', state: JSON.parse(JSON.stringify(P.state || {})) }
        if (url === '/projects/metadata' && opts.method === 'PUT') { (P.meta = P.meta || []).push(b); return { revision: (b.expected_revision || 2) + 1 } }
        return base(url, opts)
      }
    }
    PL.frame = null
    await page.goto('about:blank')
    await page.setViewportSize({ width: 1600, height: 1000 })
    PL.shootLive = true
    // An old plugin-storage draft of another target: read, never written into the project on open.
    PL.savedStorage = { 'filmSuite.page.module': 'timeline', 'filmSuite.page.jobsOpen': false, 'filmSuite.shoot.targetDrafts': { 'comfyui-local|minimax-h3-references-v1': { prompt: 'old', values: {}, media: {} } } }
    await PL.install('full', { before: [seedScript(frameData({ views: scriptViews(SPROJECT.name) })), FRAME_FAKE, `(${SEED})()`] })
    const shoot = { revision: 3, state: FRESH }
    await page.evaluate(([p, shoot]) => {
      window.__w29v.state = JSON.parse(JSON.stringify(shoot.state))
      const session = new Map()
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { getItem: k => session.has(k) ? session.get(k) : null, setItem: (k, v) => session.set(k, String(v)), removeItem: k => session.delete(k) } })
      const before = window.fakeRest
      window.fakeRest = (url, opts) => url === '/projects/open' ? Promise.resolve({ project: { ...p, shoot }, shoot }) : before(url, opts)
      window.__pickList = [p.approved_roots[0]]; window.hermesDesktop.selectPaths = async () => [p.approved_roots[0]]
      window.__changeShootContext('open-project')
    }, [SPROJECT, shoot])
    const chooser = page.locator('[data-testid="project-start"] button', { hasText: /^Open folder…$/ })
    await chooser.waitFor({ timeout: 8000 })
    await chooser.click()
    await page.waitForSelector('[data-testid="frame-bar"]', { timeout: 8000 })
    await page.click('[data-testid="frame-bar"] [data-testid="frame-page-shoot"]')
    await page.waitForSelector(SH + '[data-testid="fsh"]', { timeout: 8000 })
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="fsh-target"]'); const o = e && e.options[e.selectedIndex]; return Boolean(o && o.dataset.provider) }, SH, { timeout: 8000 })
    const fromMusic = SH + '[data-testid="fsh-track-from-music"]'
    const found = await page.waitForSelector(fromMusic, { timeout: 8000 }).then(() => true, () => false)
    const before = await page.evaluate(() => window.__w29v.puts.length)
    if (found) { await page.locator(fromMusic).scrollIntoViewIfNeeded(); await page.click(fromMusic) }
    const saved = await page.waitForFunction(() => { const st = window.__w29v.state; return Boolean(st && st.catalogDrafts) }, null, { timeout: 8000 }).then(() => true, () => false)
    const r = await page.evaluate(() => ({ puts: window.__w29v.puts.map(p => Object.keys(p.state.catalogDrafts || {})), state: window.__w29v.state, legacy: (window.__storage || {})['filmSuite.shoot.targetDrafts'] || null,
      shown: (document.querySelector('[data-slot="shoot"] [data-testid="fsh-sound-track"]') || {}).textContent || '' }))
    const draft = r.state && r.state.catalogDrafts && r.state.catalogDrafts['comfyui-local|minimax-h3-frames-v1']
    const track = draft && draft.sound && draft.sound.track
    PL.step(found && before === 0 && saved && r.puts.length === 1 && track && track.source === PAD && JSON.stringify(Object.keys(r.state.catalogDrafts)) === '["comfyui-local|minimax-h3-frames-v1"]'
      && r.legacy && r.legacy['comfyui-local|minimax-h3-references-v1'] && /harbour-pad\.mp3/.test(r.shown),
      `W29F-1 1600 (VID-166): opening Video writes nothing (${before} PUTs), From Music writes one shoot-state PUT holding the Sound track in catalogDrafts (puts ${JSON.stringify(r.puts)}, track ${JSON.stringify(track)}, shown "${r.shown.slice(0, 60)}"); the other target's old draft stays in plugin storage ${JSON.stringify(Object.keys(r.legacy || {}))}`)
    await PL.shot('w29-fix2-vid166-sound-track-1600')
  }
}
