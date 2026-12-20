'use strict'
// Film Suite page-live section W20SongCut (run alone with --only W20SongCut): lane w20-song, the Cut side of song to cut.
// Fake backend and boot copied from W11Cut (lane w11-cut, not shared). Original header:
// Film Suite page-live section W11Cut: lane w11-cut.
// Items (W11C_ITEMS, default all): 3 = M-101 "Cut at playhead" on a chord that reaches the page.
// The stand-in host (film-suite-page-live.cjs) claims Ctrl+K; this section adds Hermes' Ctrl+B (view.toggleSidebar,
// apps/desktop/src/lib/keybinds/actions.ts) the same way (window, capture phase, preventDefault), so a shortcut the
// page advertises is proven to arrive. Fixture: checks/fixtures/timeline/sample-cut.json; the fake apply runs the REAL
// ops twin (timeline-fake.cjs). No fixed waits (wait ratchet: this file starts at 0).
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const FIX = path.join(__dirname, '..', 'fixtures', 'timeline')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(FIX, 'sample-cut.json'), 'utf8'))
  const PROJECT = { project_id: 'prj_' + '7'.repeat(32), name: 'Night Drive', revision: 1, shoot: { revision: 1, state: {} } }
  const v1 = st => st.timelines[0].tracks[0].items
  const LENS = v1(SAMPLE_CUT.state).map(i => i.duration_frames)
  const STARTS = LENS.reduce((a, d, i) => (a.push(i ? a[i - 1] + LENS[i - 1] : 0), a), [])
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
      if (T && url === '/projects/timeline/footage/add') { (T.footage = T.footage || []).push(body.paths); return { footage: body.paths.map((p, i) => ({ ref: 'file:' + String(i + 1).repeat(64), name: p.split('/').pop(), kind: 'video', frames: 144, rate: { num: 24, den: 1 } })), errors: [] } }
      if (T && url.startsWith('/projects/timeline/')) {
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-10-25T12:00:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: T.sources || [] }
        if (url === '/projects/timeline/revisions') return { revisions: [] }
        if (url === '/projects/timeline/apply') { const out = window.__tlApply(T, body); if (out.error) (T.errors = T.errors || []).push(out.error); return out }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
    // Hermes' sidebar chord, as its dispatcher claims it (window, capture, preventDefault; the page never acts on it).
    window.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && String(e.key).toLowerCase() === 'b') { e.preventDefault(); window.__appKeys.push('view.toggleSidebar') } }, true)
  }
  const boot = async (vp, shootLive = false, state = SAMPLE_CUT.state) => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = shootLive
    await PL.install('full', { before: [INJECT, FAKE] })
    await page.evaluate(map => { window.__tlMap = map }, SAMPLE_CUT.map)
    await page.evaluate(state => { window.__tl = { calls: [], revision: 1, state, sources: [], kept: {}, applied: [], resolve: { ['file:' + '1'.repeat(64)]: { media_info: { frames: 144, width: 1280, height: 720, has_audio: false }, source_rate: { num: 24, den: 1 } } } } }, state)
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 1110 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"], ' + TL + '[data-testid="tl"][data-state="empty"]', { timeout: 8000 }) // w20-song: an empty cut is "empty" (W20C-3)
    await page.waitForFunction(s => { const f = document.querySelector(s + '[data-testid="tl-frame"]'); return f && f.__timelineEngine && f.__timelineEngine.model }, TL, { timeout: 5000 }).catch(() => {})
  }
  const MD = '[data-testid="film-suite-media"] '
  const CLIP = 'D:/clips/harbour wide.mp4'
  {
    const W = 1600
    await boot({ width: 1600, height: 1000 }, true)
    await page.evaluate(clip => { const now = Date.now() / 1000; window.__fake.mediaFiles = { 'D:/clips': [{ path: clip, name: clip.split('/').pop(), kind: 'video', bytes: 2400000, modified: now - 60, duration: 6, fps: 24, frame_count: 144, width: 1280, height: 720 }] }; window.__pickNext = ['D:/clips']; window.hermesDesktop = Object.assign(window.hermesDesktop || {}, { selectPaths: async () => window.__pickNext }) }, CLIP)
    await page.click(TL + '[data-testid="tl-add-media"]').catch(() => {})
    await page.waitForSelector(MD, { timeout: 4000 }).catch(() => {})
    if (await page.locator(MD + '[data-testid="media-add-folder"]').count() && !(await page.locator(MD + '[data-testid="media-source-files"]').count())) { await page.click(MD + '[data-testid="media-add-folder"]'); await page.waitForFunction(m => document.querySelector(m + '[data-testid="media-source-files"]') || (window.__fake.mediaListCalls || []).length, MD, { timeout: 3000 }).catch(() => {}) }
    if (await page.locator(MD + '[data-testid="media-source-files"]').count()) await page.click(MD + '[data-testid="media-source-files"]')
    if (await page.locator(MD + '[data-testid="media-show-files"]').count()) await page.click(MD + '[data-testid="media-show-files"]')
    const tile = MD + `[data-testid="media-file-tile"][data-id="${CLIP}"]`
    await page.waitForSelector(tile, { timeout: 6000 }).catch(() => {})
    const listed = await page.locator(tile).count()
    await page.dblclick(tile, { timeout: 2000 }).catch(() => {})
    await page.waitForFunction(s => document.querySelector(s + '[data-testid="tl-source"] [data-testid="src-monitor"]') || document.querySelector('[data-testid^="lb-"]'), TL, { timeout: 4000 }).catch(() => {})
    const got = await page.evaluate(s => {
      const src = document.querySelector(s + '[data-testid="tl-source"]'), add = src && src.querySelector('[data-testid="lb-add-cut"]')
      return { lightbox: Boolean(document.querySelector('.fsp-lb, [data-testid="lb-video"], [data-testid="lb-poster"]')), media: Boolean(document.querySelector('[data-testid="film-suite-media"]:not([hidden])')),
        ref: src ? src.dataset.ref : null, io: Boolean(src && src.querySelector('[data-testid="src-in"]')), add: add ? add.textContent : null, footage: window.__tl.footage || [] }
    }, TL)
    const opened = listed === 1 && !got.lightbox && Boolean(got.ref) && got.io
    // W20C-1 (CUT-076; Resolve/Premiere: with the Source viewer active the arrows step the SOURCE): ArrowRight x12 on
    // the open Source moves the Source frame to 12, the Cut playhead stays; I at 12, more arrows, O -> IN-OUT 12..30.
    await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
    const cut0 = await page.evaluate(s => { const f = document.querySelector(s + '[data-testid="tl-frame"]'); return f && f.__timelineEngine ? f.__timelineEngine.current : null }, TL)
    const srcAt = (key, v) => page.waitForFunction(([s, key, v]) => (document.querySelector(s + '[data-testid="src-monitor"]') || { dataset: {} }).dataset[key] === v, [TL, key, v], { timeout: 2000 }).then(() => true, () => false)
    let stepped = opened && await srcAt('frame', '0')
    for (let k = 1; stepped && k <= 12; k++) { await page.keyboard.press('ArrowRight'); stepped = await srcAt('frame', String(k)) }
    if (stepped) { await page.keyboard.press('i'); stepped = await srcAt('in', '12') }
    for (let k = 13; stepped && k <= 30; k++) { await page.keyboard.press('ArrowRight'); stepped = await srcAt('frame', String(k)) }
    if (stepped) { await page.keyboard.press('ArrowLeft'); stepped = await srcAt('frame', '29') }
    if (stepped) { await page.keyboard.press('ArrowRight'); stepped = await srcAt('frame', '30') }
    if (stepped) { await page.keyboard.press('o'); stepped = await srcAt('out', '30') }
    const r = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="src-monitor"]'); const f = document.querySelector(s + '[data-testid="tl-frame"]'); return { frame: m && m.dataset.frame, in: m && m.dataset.in, out: m && m.dataset.out, cut: f && f.__timelineEngine ? f.__timelineEngine.current : null } }, TL)
    PL.step(opened && stepped && r.in === '12' && r.out === '30' && r.cut === cut0,
      `W20C-1 1600: with the Source open the arrows step the Source (frame ${r.frame}, IN ${r.in}, OUT ${r.out}), the Cut playhead stays (${cut0} -> ${r.cut}); opened ${JSON.stringify(got)}`)
    await PL.shot('w20-song-cut-source-arrows-1600')
  }
  // W20C-2 (CUT-027; Resolve/Premiere: a clip dropped on V1 behind the last clip appends there): a folder clip from the
  // library dropped on the empty V1 area after the last clip lands on V1 directly after it (one insert at the cut end).
  {
    await boot({ width: 1600, height: 1000 }, true)
    const payload = JSON.stringify({ kind: 'media', path: CLIP, still: false, label: 'harbour wide.mp4' })
    const geo = await page.evaluate(s => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), r = l.getBoundingClientRect(); let y = r.top; const rows = {}; for (const e of document.querySelectorAll(s + '.tlv-head')) { const hh = e.getBoundingClientRect().height; rows[e.dataset.row] = { mid: y + hh / 2, h: hh }; y += hh } return { x: r.left, w: r.width, ppf: Number(l.dataset.ppf), start: Number(l.dataset.start), rows } }, TL)
    const end = await page.evaluate(() => window.__tl.state.timelines[0].tracks[0].items.reduce((a, i) => a + i.duration_frames, 0))
    const v1 = geo.rows['track:V1']
    // 40 frames behind the last clip, or the right edge of the lanes when that is off screen.
    const fx = Math.min(geo.x + geo.w - 4, geo.x + (end + 40 - geo.start) * geo.ppf)
    const dnd = (type, cx, cy) => page.evaluate(([s, type, cx, cy, data]) => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), dt = new DataTransfer(); dt.setData('application/x-fs-footage', data); l.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: dt })) }, [TL, type, cx, cy, payload])
    const n = await page.evaluate(() => window.__tl.applied.length)
    if (v1) { await dnd('dragover', fx, v1.mid); await dnd('drop', fx, v1.mid) }
    const sent = v1 && await page.waitForFunction(k => window.__tl.applied.length > k, n, { timeout: 8000 }).then(() => true, () => false)
    const a = await page.evaluate(k => window.__tl.applied.slice(k).map(x => x.ops.map(o => ({ op: o.op, track: o.track, at: o.at_frame }))), n)
    const items = await page.evaluate(() => window.__tl.state.timelines[0].tracks.map(t => ({ id: t.id, n: (t.items || []).length, last: (t.items || []).slice(-1)[0] && (t.items || []).slice(-1)[0].source && (t.items || []).slice(-1)[0].source.ref })))
    PL.step(sent && a.length === 1 && a[0].length === 1 && a[0][0].track === 'V1' && a[0][0].at === end && items[0].last === 'file:' + '1'.repeat(64),
      `W20C-2 1600: a library clip dropped on V1 behind the last clip (cut end ${end}) lands on V1 at ${end} (${JSON.stringify(a)}; tracks ${JSON.stringify(items)}; V1 row ${JSON.stringify(v1)})`)
  }
  // W20C-3 (CUT-027, the first minute: an empty cut): the library clip dropped anywhere on the empty V1 row, also on
  // the drop hint, lands on V1 at frame 0 (nothing on V2).
  for (const where of ['hint', 'lane']) {
    const empty = JSON.parse(JSON.stringify(SAMPLE_CUT.state)); for (const t of empty.timelines[0].tracks) if (Array.isArray(t.items)) t.items = []
    await boot({ width: 1600, height: 1000 }, true, empty)
    const payload = JSON.stringify({ kind: 'media', path: CLIP, still: false, label: 'harbour wide.mp4' })
    const geo = await page.evaluate(s => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), r = l.getBoundingClientRect(); let y = r.top; const rows = {}; for (const e of document.querySelectorAll(s + '.tlv-head')) { const hh = e.getBoundingClientRect().height; rows[e.dataset.row] = { mid: y + hh / 2, h: hh }; y += hh }
      const hint = [...l.children].find(c => c.tagName !== 'CANVAS' && /drop|drag/i.test(c.className + ' ' + (c.getAttribute('data-testid') || '') + ' ' + c.textContent)); const hr = hint && hint.getBoundingClientRect()
      return { x: r.left, w: r.width, rows, hint: hr ? { x: hr.left + hr.width / 2, y: hr.top + hr.height / 2, testid: hint.getAttribute('data-testid'), cls: hint.className } : null } }, TL)
    const v1 = geo.rows['track:V1']
    const at = where === 'hint' && geo.hint ? geo.hint : v1 ? { x: geo.x + geo.w * 0.6, y: v1.mid } : null
    const target = where === 'hint' && geo.hint ? 'hint' : 'lanes'
    const dnd = (type, cx, cy) => page.evaluate(([s, type, cx, cy, data, target]) => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'); const el = target === 'hint' ? document.elementFromPoint(cx, cy) || l : l; const dt = new DataTransfer(); dt.setData('application/x-fs-footage', data); el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: dt })) }, [TL, type, cx, cy, payload, target])
    const n = await page.evaluate(() => window.__tl.applied.length)
    if (at) { await dnd('dragover', at.x, at.y); await dnd('drop', at.x, at.y) }
    const sent = at && await page.waitForFunction(k => window.__tl.applied.length > k, n, { timeout: 8000 }).then(() => true, () => false)
    const a = await page.evaluate(k => window.__tl.applied.slice(k).map(x => x.ops.map(o => ({ op: o.op, track: o.track, at: o.at_frame }))), n)
    const items = await page.evaluate(() => window.__tl.state.timelines[0].tracks.map(t => ({ id: t.id, n: (t.items || []).length })))
    PL.step(sent && a.length === 1 && a[0].length === 1 && a[0][0].track === 'V1' && a[0][0].at === 0 && items[0].n === 1 && items.slice(1).every(t => t.n === 0),
      `W20C-3 1600 (${where}): a library clip dropped on the empty cut lands on V1 at 0 (${JSON.stringify(a)}; tracks ${JSON.stringify(items)}; hint ${JSON.stringify(geo.hint)}; V1 ${JSON.stringify(v1)})`)
  }
  // W20C-4 (CUT-024; Premiere "Automate to Sequence" / Resolve name the result of a beat edit): "Fit to beats" in the
  // tool row on the sample cut (song on M1, 120 BPM map) fits every V1 clip in one apply, each cut lands exactly on a
  // beat frame, and the note after the run names the grid it used and the count ("… on beats").
  {
    await boot({ width: 1600, height: 1000 })
    const btn = TL + '[data-testid="tl-tool-fit-beats"]'
    await page.waitForSelector(btn + ':not([disabled])', { timeout: 8000 })
    const n = await page.evaluate(() => window.__tl.applied.length)
    await page.click(btn)
    await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 6000 })
    const note = await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="tl-edit-note"]'); return e && e.textContent }, TL, { timeout: 4000 }).then(h => h.jsonValue(), () => '')
    const r = await page.evaluate(([n, map]) => {
      const sent = window.__tl.applied.slice(n).map(x => x.ops.map(o => ({ op: o.op, grid: o.grid, clips: (o.clips || []).length })))
      const t = window.__tl.state.timelines[0], items = t.tracks[0].items, m = t.tracks.find(x => x.kind === 'music').music
      const beats = new Set(map.beats.map(b => Math.round(b.time_seconds * 24) + m.record_start_frame - m.source_in_frame))
      let at = 0; const cuts = []
      for (const it of items) { at += it.duration_frames; cuts.push(at) }
      const fitted = items.filter(i => i.anchors && i.anchors.out).length
      return { sent, cuts, offBeat: cuts.filter((c, i) => items[i].anchors && items[i].anchors.out && !beats.has(c)), fitted }
    }, [n, SAMPLE_CUT.map])
    PL.step(r.sent.length === 1 && r.sent[0][0].op === 'fit_to_beats' && r.sent[0][0].grid === 'beat' && r.fitted > 0 && r.offBeat.length === 0
      && new RegExp(`^Fitted ${r.fitted} clips? to beats`).test(note || ''),
      `W20C-4 1600: Fit to beats in the tool row fits ${r.fitted} clips on beat frames (off-beat ${JSON.stringify(r.offBeat)}; sent ${JSON.stringify(r.sent)}) and the note names the grid: "${note}"`)
    await PL.shot('w20-song-cut-fit-beats-1600')
  }
  // W20C-5 (CUT-025; Resolve/Premiere: a double-click in the bin opens the clip in the Source viewer): on Cut, the Media
  // COLUMN's folder clip double-clicked opens on the Source side and NO large view covers it (bench Harbour copy: the
  // column double-click opened Source and the lightbox on top of it).
  {
    await boot({ width: 1600, height: 1000 }, true)
    await page.evaluate(clip => { const now = Date.now() / 1000; window.__fake.mediaFiles = { 'D:/clips': [{ path: clip, name: clip.split('/').pop(), kind: 'video', bytes: 2400000, modified: now - 60, duration: 6, fps: 24, frame_count: 144, width: 1280, height: 720 }] } }, CLIP)
    // The column's clip tile (the fake column lists the take; on the bench the folder clip showed the same: Source and the
    // large view over it).
    const TAKE = 'studio:11111111-2222-3333-4444-555555555555'
    const cell = `[data-testid="media-column"] [data-testid="media-col-item"][data-kind="video"][data-job-id="${TAKE}"]`
    const listed = await page.waitForSelector(cell, { timeout: 8000 }).then(() => true, () => false)
    if (listed) await page.dblclick(cell)
    const src = listed && await page.waitForSelector(TL + '[data-testid="tl-source"] [data-testid="src-monitor"]', { timeout: 6000 }).then(() => true, () => false)
    const lb = await page.evaluate(() => Boolean(document.querySelector('[data-testid="lightbox"], .fsp-lb')))
    const ref = await page.evaluate(s => (document.querySelector(s + '[data-testid="tl-source"]') || { dataset: {} }).dataset.ref || null, TL)
    PL.step(listed && src && !lb && ref === TAKE, `W20C-5 1600: double-click on the Cut column's clip opens Source (${src}, ${ref}) and no large view covers it (lightbox ${lb})`)
    await PL.shot('w20-song-cut-column-dblclick-1600')
  }
  PL.frame = null
  await page.setViewportSize({ width: 1600, height: 1000 })
}
