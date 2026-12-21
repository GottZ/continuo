'use strict'
// Film Suite page-live section TlSound (run alone with --only TlSound): sound tracks A1-A3 in the
// Timeline (lane fs-a3). Headers (role, M / S / lock, gain), sound clips with waveform, name and
// gain readout, the gain line and fade handles, detach / unlink take sound, Add sound… with a role
// choice, the Web Audio preview mix (rendered offline and compared with the export's mix.wav levels,
// pinned by tests/backend/test_timeline_sound_ui.py), meters, and the Deliver sheet's sound lines.
// Every gesture sends ONE agent verb; the op lists are pinned in checks/fixtures/timeline/sound-ops
// and replayed through the backend algebra by tests/backend/test_timeline_sound_ui.py (P12).
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] ', MD = '[data-testid="film-suite-media"] '
  const ROOT = path.join(__dirname, '..', '..')
  const FIX = path.join(__dirname, '..', 'fixtures', 'timeline', 'sound')
  const OPS = path.join(__dirname, '..', 'fixtures', 'timeline', 'sound-ops')
  const RECORD = process.env.TL_RECORD === '1'
  const PROJECT = { project_id: 'prj_' + '5'.repeat(32), name: 'Night Bus', revision: 1, shoot: { revision: 1, state: {} } }
  const DOCS = JSON.parse(fs.readFileSync(path.join(FIX, 'docs.json'), 'utf8'))
  const PEAKS = JSON.parse(fs.readFileSync(path.join(FIX, 'peaks.json'), 'utf8'))
  const LEVELS = JSON.parse(fs.readFileSync(path.join(FIX, 'mix-levels.json'), 'utf8'))
  const FLAC = Object.fromEntries(Object.keys(PEAKS).map(k => [DOCS.refs[k], fs.readFileSync(path.join(FIX, k + '.flac')).toString('base64')]))
  const PEAK_BY_REF = Object.fromEntries(Object.keys(PEAKS).map(k => [DOCS.refs[k], PEAKS[k]]))
  const SOUND_FILE = 'D:/sound/door slam.wav'
  const LISTED = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'media-sound', 'listed.json'), 'utf8'))
  const SOUND_REF = DOCS.refs.hit
  const canon = v => JSON.stringify(sort(v))
  function sort(v) { if (Array.isArray(v)) return v.map(sort); if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])); return v }
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && url === '/projects/timeline/peaks') {
        T.peaks.push(JSON.parse(JSON.stringify(body)))
        const p = window.__peaks[body.ref]
        if (!p) return { error: { code: 'source_offline', message: body.ref + ' is offline', retryable: false, next: '' } }
        return { ref: body.ref, buckets_per_second: p.buckets_per_second, samples: p.samples, sample_rate: p.sample_rate, channels: p.channels, peaks: p.peaks, loudness: null,
          ...(body.sound ? { sound: { format: 'flac', data_base64: window.__flac[body.ref] } } : {}) }
      }
      if (T && url === '/projects/timeline/audio/add') {
        T.adds.push(JSON.parse(JSON.stringify(body)))
        const place = body.place || {}
        if (place.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'the timeline is at revision ' + T.revision } }
        const audio = body.paths.map(p => ({ ref: window.__soundRef, name: p.split('/').pop(), kind: 'audio', samples: 48000, sample_rate: 48000, channels: 1, duration_seconds: 1, codec: 'flac', loudness: null }))
        const op = { op: 'place_audio', clip: { source: { kind: 'media', ref: window.__soundRef }, media_info: { frames: 24, sample_rate: 48000, channels: 1 }, source_rate: { num: 24, den: 1 }, label: audio[0].name }, at_frame: place.at_frame, ...(place.track ? { track: place.track } : { role: place.role }) }
        const out = window.__tlApply(T, { expected_revision: place.expected_revision, ops: [op], by: 'artist', label: `Add ${audio[0].name}` })
        if (out.error) return out
        return { audio, errors: [], placed: { track: (out.results[0] || {}).track, revision: out.revision, label: out.label, created: out.created, placed_refs: [window.__soundRef] } }
      }
      if (T && url.startsWith('/projects/timeline/export')) {
        T.exports.push({ url, body: JSON.parse(JSON.stringify(body)) })
        if (url === '/projects/timeline/export') return { schema: 'studio.timeline-export-job/1', job_id: 'tlexp_' + 'b'.repeat(32), kind: body.kind, state: 'running', progress: 0.1, stage: 'write', elapsed_ms: 10 }
        if (url === '/projects/timeline/export/status') return { schema: 'studio.timeline-export-job/1', job_id: body.job_id, kind: 'film', state: 'done', progress: 1, stage: 'done', elapsed_ms: 900, result: window.__exportResult }
        return { ok: true }
      }
      if (T && url.startsWith('/projects/timeline/')) {
        T.calls.push({ url, body: JSON.parse(JSON.stringify(body)) })
        if (url === '/projects/timeline/read') return T.state ? { exists: true, revision: T.revision, updated_at: '2026-10-21T12:00:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: T.sources || [] } : { exists: false, revision: 0, updated_at: null, label: '', by: 'artist', state: null, sources: [] }
        if (url === '/projects/timeline/revisions') { const kept = T.kept && T.kept[body.revision]; return kept ? { exists: true, revision: body.revision, updated_at: '2026-10-21T11:00:00Z', label: '', by: 'artist', state: kept } : { error: { code: 'revision_unknown', message: 'not kept', retryable: false, next: '' } } }
        if (url === '/projects/timeline/write') {
          if (body.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'the timeline is at revision ' + T.revision } }
          T.kept = T.kept || {}; T.kept[T.revision] = T.state; T.revision += 1; T.state = body.state; T.by = body.by; T.label = body.label; T.writes.push(JSON.parse(JSON.stringify(body)))
          return { revision: T.revision, updated_at: '2026-10-21T12:00:00Z', created: [], removed: [], changed: [] }
        }
        if (url === '/projects/timeline/apply') return window.__tlApply(T, body)
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
  }
  const boot = async (vp, state, extra = {}) => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = true
    await PL.install('full', { before: [INJECT, FAKE, ...(extra.before || [])] })
    await page.evaluate(([state, peaks, flac, soundRef, take]) => {
      window.__peaks = peaks; window.__flac = flac; window.__soundRef = soundRef
      window.__tl = { calls: [], writes: [], peaks: [], adds: [], exports: [], revision: 1, state, kept: {}, applied: [],
        resolve: { [take]: { media_info: { frames: 480, width: 1280, height: 704, has_audio: true }, source_rate: { num: 24, den: 1 } } } }
      window.__pickNext = ['D:/sound/door slam.wav']
      window.hermesDesktop = Object.assign(window.hermesDesktop || {}, { selectPaths: async () => window.__pickNext })
    }, [state, PEAK_BY_REF, FLAC, SOUND_REF, DOCS.take])
    if (extra.route) { await page.unroute(extra.route[0]).catch(() => {}); await page.route(extra.route[0], extra.route[1]) }
    if (extra.sources) await page.evaluate(src => { window.__tl.sources = src }, extra.sources)
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 931 }) }, extra.project || PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 }).catch(() => {})
    await page.waitForFunction(() => window.__tl.peaks.length >= 3, null, { timeout: 4000 }).catch(() => {})
    await page.waitForTimeout(500)
    // w4-cutdel item 1 (board E5-A, replaced behaviour): the Cut at 496 opens at 2x Fit; these sound steps
    // measure the fitted view, so a 496 boot presses Shift+Z (Fit) first.
    if (vp.width === 496) { await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl"]'); if (e) e.focus() }, TL); await page.keyboard.press('Shift+Z'); await page.waitForTimeout(200) }
  }
  const T = () => page.evaluate(() => { const t = window.__tl; return { revision: t.revision, state: t.state, applied: t.applied.length } })
  const trackOf = (st, id) => st.timelines[0].tracks.find(t => t.id === id)
  const settle = async () => {
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="tl"]'); return e && e.dataset.revision === String(window.__tl.revision) && !e.dataset.busy }, TL, { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(200)
  }
  const once = async fn => { const n = (await T()).applied; await fn(); await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 5000 }).catch(() => {}); await settle(); return page.evaluate(n => window.__tl.applied.slice(n), n) }
  const pinned = []
  const pin = (name, ops, before, after) => {
    const file = path.join(OPS, name + '.json')
    if (RECORD) fs.writeFileSync(file, JSON.stringify({ name, before_state: before, ops, after }, null, 1) + '\n')
    const p = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
    pinned.push(name)
    return Boolean(p) && canon(p.ops) === canon(ops) && canon(p.after) === canon(after) && canon(p.before_state) === canon(before)
  }
  // Lane geometry: rows by header, the canvas's painted-sound hook.
  const geo = () => page.evaluate(s => {
    const l = document.querySelector(s + '[data-testid="tl-lanes"]'), r = l.getBoundingClientRect(), c = document.querySelector(s + '[data-testid="tl-canvas"]')
    const rows = {}; let y = r.top
    for (const e of document.querySelectorAll(s + '.tlv-head')) { const h = e.getBoundingClientRect().height; rows[e.dataset.row] = { top: y, h, mid: y + h / 2 }; y += h }
    return { x: r.left, top: r.top, w: r.width, ppf: Number(l.dataset.ppf), start: Number(l.dataset.start), rows, sounds: JSON.parse(c.dataset.sounds || '[]'), links: JSON.parse(c.dataset.links || '[]') }
  }, TL)
  const head = id => page.evaluate(([s, id]) => {
    const h = document.querySelector(s + `[data-testid="tl-shead-${id}"]`); if (!h) return null
    const box = e => { if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), text: e.textContent, font: parseFloat(cs.fontSize), whole: e.scrollWidth <= e.clientWidth + 1, pressed: e.getAttribute('aria-pressed'), title: e.title } }
    const q = t => h.querySelector(`[data-testid="${t}-${id}"]`)
    return { head: box(h.closest('.tlv-head')), role: box(q('tl-role')), mute: box(q('tl-mute')), solo: box(q('tl-solo')), lock: box(q('tl-locked')), gain: box(q('tl-gain')) }
  }, [TL, id])
  const SIZES = [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]
  const MIX = DOCS.mix

  for (const vp of SIZES) {
    const W = vp.width
    await boot(vp, JSON.parse(JSON.stringify(MIX)))
    // --- 1. Headers: A1 Dialogue / A2 Music / A3 Effects, M S lock, the gain value; all whole, >= 24 px. ---
    const heads = await Promise.all(['A1', 'A2', 'A3'].map(head))
    const okHead = h => h && h.role.whole && h.role.font >= __typeFloor && [h.mute, h.solo, h.lock].every(b => b && b.h >= 24 && b.w >= 24) && h.gain && h.gain.h >= 24 && h.gain.whole
    PL.step(heads.every(okHead) && heads.map(h => h.role.text).join('|') === 'A1 Dialogue|A2 Music|A3 Effects' && heads.map(h => h.gain.text).join('|') === '0 dB|−4 dB|0 dB',
      `TLS ${W}: sound headers read A1 Dialogue / A2 Music / A3 Effects with M / S / lock (>= 24 px) and the track gain, all whole ${JSON.stringify(heads.map(h => h && { role: h.role.text, font: h.role.font, gain: h.gain && h.gain.text, gh: h.gain && h.gain.h, gwhole: h.gain && h.gain.whole, m: h.mute && h.mute.w + 'x' + h.mute.h, s: h.solo && h.solo.w + 'x' + h.solo.h, l: h.lock && h.lock.w + 'x' + h.lock.h, whole: h.role.whole }))}`)
    // --- 2. Sound clips: waveform drawn from the route's peaks, name and gain readout, gain line, fades. ---
    let g = await geo()
    const by = Object.fromEntries(g.sounds.map(s => [s.id, s]))
    const peaksAsked = await page.evaluate(() => window.__tl.peaks.filter(p => !p.sound).map(p => p.ref).sort())
    PL.step(['a_1', 'a_2', 'a_3'].every(id => by[id] && by[id].wave > 10) && by.a_1.name === 'voice.flac' && by.a_1.gain === '−2 dB' && by.a_3.gain === '−6 dB' && by.a_1.fadeIn > by.a_1.x && by.a_2.fadeOut < by.a_2.x + by.a_2.w && canon(peaksAsked) === canon([...new Set([...Object.values(DOCS.refs), ...MIX.timelines.flatMap(tl => tl.tracks).filter(tr => tr.kind === 'video').flatMap(tr => tr.items || []).filter(i => i.type === 'clip' && i.media_info && i.media_info.has_audio && i.media_info.frames !== null).map(i => i.source.ref)])].sort()),
      `TLS ${W}: each sound clip draws its waveform (columns from /timeline/peaks), its name and gain readout, and fade ramps ${JSON.stringify(g.sounds)}`)
    if (W === 1600) {
      // Pixels: the canvas's own pixels inside the A1 clip body (below the name strip) hold the waveform colour
      // on most columns, while the same band left of the clip (empty lane) holds none.
      const a1 = g.rows['track:A1'], s1 = by.a_1
      const px = !a1 || !s1 ? { inClip: { cols: 0, w: 0 }, before: { cols: -1 }, missing: true } : await page.evaluate(([s, clip, rowTop, rowH]) => {
        const c = document.querySelector(s + '[data-testid="tl-canvas"]'), g = c.getContext('2d'), d = devicePixelRatio || 1
        const band = (x0, x1) => { const y0 = Math.round((rowTop + 22) * d), y1 = Math.round((rowTop + rowH - 4) * d), img = g.getImageData(Math.round(x0 * d), y0, Math.max(1, Math.round((x1 - x0) * d)), y1 - y0); let cols = 0
          for (let x = 0; x < img.width; x++) { let hit = false; for (let y = 0; y < img.height && !hit; y++) { const i = (y * img.width + x) * 4; const r = img.data[i], gg = img.data[i + 1], b = img.data[i + 2]; if (Math.max(r, gg, b) - Math.min(r, gg, b) > 40 && r + gg + b > 200) hit = true } if (hit) cols++ } return { cols, w: img.width } }
        return { inClip: band(clip.x + 12, clip.x + clip.w - 12), before: band(Math.max(0, clip.x - 40), clip.x - 4) }
      }, [TL, s1, a1.top - g.top, a1.h])
      PL.step(px.inClip.cols >= px.inClip.w * 0.8 && px.before.cols === 0, `TLS: canvas pixels: the A1 clip body is coloured on ${px.inClip.cols}/${px.inClip.w} columns, the empty lane before it on ${px.before.cols}`)
      await PL.shot('a3-sound-tracks-1600')
    }

    // A bundle without sound headers has already failed above; the gestures below need them, so stop cleanly.
    if (!heads.every(Boolean)) return

    // --- 3. Header gestures: mute (set_track), solo, lock, gain drag (one set_track on release). ---
    let before = (await T()).state
    let a = await once(() => page.click(TL + '[data-testid="tl-mute-A2"]'))
    let t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'set_track', track: 'A2', mute: true }]) && a[0].by === 'artist' && trackOf(t.state, 'A2').mute === true,
      `TLS ${W}: M on A2 sends ONE set_track {mute:true} (${JSON.stringify(a.map(x => x.ops))})`)
    if (W === 1600) PL.step(pin('track-mute', a[0] && a[0].ops, before, t.state), 'TLS: mute equals the pinned agent op list sound-ops/track-mute.json')
    await page.keyboard.press('Control+z'); await settle()
    before = (await T()).state
    const gb = await head('A1')
    a = await once(async () => { await page.mouse.move(gb.gain.x + gb.gain.w / 2, gb.gain.y + gb.gain.h / 2); await page.mouse.down(); await page.mouse.move(gb.gain.x + gb.gain.w / 2, gb.gain.y + gb.gain.h / 2 - 6, { steps: 3 }); await page.mouse.up() })
    t = await T()
    PL.step(a.length === 1 && a[0].ops.length === 1 && a[0].ops[0].op === 'set_track' && a[0].ops[0].track === 'A1' && a[0].ops[0].gain_db === 3 && trackOf(t.state, 'A1').gain_db === 3,
      `TLS ${W}: dragging the A1 gain value up 6 px sends ONE set_track gain_db +3 (${JSON.stringify(a.map(x => x.ops))})`)
    if (W === 1600) PL.step(pin('track-gain', a[0] && a[0].ops, before, t.state), 'TLS: track gain equals sound-ops/track-gain.json')
    await page.keyboard.press('Control+z'); await settle()

    // --- 4. Clip gain line: drag up (0.5 dB / px), Shift fine, double-click = 0 dB. ---
    g = await geo()
    const sg = g.sounds.find(s => s.id === 'a_1'), row1 = g.rows['track:A1']
    const gx = g.x + sg.x + sg.w / 2, gy = g.top + sg.gainY
    await page.mouse.move(gx, gy); await page.waitForTimeout(120)
    const cursor = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-lanes"]').style.cursor, TL)
    before = (await T()).state
    a = await once(async () => { await page.mouse.move(gx, gy); await page.mouse.down(); await page.mouse.move(gx, gy - 4, { steps: 2 }); await page.mouse.move(gx, gy - 8, { steps: 2 }); await page.mouse.up() })
    t = await T()
    const clipA1 = st => trackOf(st, 'A1').items[0]
    PL.step(cursor === 'ns-resize' && a.length === 1 && canon(a[0].ops) === canon([{ op: 'set_gain', clip: 'a_1', gain_db: 2 }]) && clipA1(t.state).gain_db === 2,
      `TLS ${W}: the gain line (cursor ${cursor}) dragged up 8 px sends ONE set_gain −2 → +2 dB (${JSON.stringify(a.map(x => x.ops))})`)
    if (W === 1600) PL.step(pin('clip-gain', a[0] && a[0].ops, before, t.state), 'TLS: clip gain equals sound-ops/clip-gain.json')
    g = await geo()
    const s1b = g.sounds.find(s => s.id === 'a_1')
    a = await once(async () => { await page.keyboard.down('Shift'); await page.mouse.move(gx, g.top + s1b.gainY); await page.mouse.down(); await page.mouse.move(gx, g.top + s1b.gainY + 5, { steps: 3 }); await page.mouse.up(); await page.keyboard.up('Shift') })
    PL.step(a.length === 1 && a[0].ops[0].op === 'set_gain' && a[0].ops[0].gain_db === 1.5, `TLS ${W}: Shift drags fine: 5 px down = −0.5 dB → ${a[0] && a[0].ops[0].gain_db} dB (0.1 dB steps)`)
    g = await geo()
    const s1c = g.sounds.find(s => s.id === 'a_1')
    a = await once(() => page.mouse.dblclick(gx, g.top + s1c.gainY))
    PL.step(a.length >= 1 && canon(a[a.length - 1].ops) === canon([{ op: 'set_gain', clip: 'a_1', gain_db: 0 }]), `TLS ${W}: double-click on the gain line sets 0 dB (${JSON.stringify(a.map(x => x.ops))})`)
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Control+z'); await settle() }
    t = await T()
    PL.step(clipA1(t.state).gain_db === -2, `TLS ${W}: three Ctrl+Z bring the clip back to −2 dB (${clipA1(t.state).gain_db})`)

    // --- 5. Fade handles: drag the in-handle right 6 frames (set_fades). ---
    g = await geo()
    const s1d = g.sounds.find(s => s.id === 'a_1')
    const fx = g.x + s1d.fadeIn + 4, fy = row1.top + 6
    before = (await T()).state
    a = await once(async () => { await page.mouse.move(fx, fy); await page.mouse.down(); await page.mouse.move(fx + 6 * g.ppf / 2, fy, { steps: 2 }); await page.mouse.move(fx + 6 * g.ppf, fy, { steps: 2 }); await page.mouse.up() })
    t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'set_fades', clip: 'a_1', fade_in_frames: 12 }]) && clipA1(t.state).fade_in_frames === 12,
      `TLS ${W}: the fade-in handle dragged right 6 frames (${g.ppf.toFixed(2)} px/f) sends ONE set_fades 6 → 12 (${JSON.stringify(a.map(x => x.ops))})`)
    if (W === 1600) PL.step(pin('clip-fade', a[0] && a[0].ops, before, t.state), 'TLS: fade equals sound-ops/clip-fade.json')
    await page.keyboard.press('Control+z'); await settle()

    // --- 6. Move a sound clip to another A track (move with to_track). ---
    g = await geo()
    const s3 = g.sounds.find(s => s.id === 'a_3'), rowA1 = g.rows['track:A1'], rowA3 = g.rows['track:A3']
    before = (await T()).state
    const mx = g.x + s3.x + s3.w / 2, my = rowA3.top + rowA3.h - 6
    a = await once(async () => { await page.mouse.move(mx, my); await page.mouse.down(); await page.mouse.move(mx, my - 20, { steps: 3 }); await page.mouse.move(mx, rowA1.top + rowA1.h - 6, { steps: 4 }); await page.mouse.up() })
    t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'move', clips: ['a_3'], to_track: 'A1' }]) && trackOf(t.state, 'A1').items.some(i => i.id === 'a_3') && !trackOf(t.state, 'A3').items.length,
      `TLS ${W}: a sound clip dragged from A3 onto A1 sends ONE move {to_track:A1} (${JSON.stringify(a.map(x => x.ops))})`)
    if (W === 1600) PL.step(pin('move-to-track', a[0] && a[0].ops, before, t.state), 'TLS: move to track equals sound-ops/move-to-track.json')
    await page.keyboard.press('Control+z'); await settle()
    if (W !== 1600) {
      await PL.shot(`a3-sound-tracks-${W}`)
      continue
    }

    // --- 7. Detach take sound (link_sound) and unlink (unlink_sound). ---
    g = await geo()
    const rowV1 = g.rows['track:V1']
    before = (await T()).state
    await page.mouse.click(g.x + (24 - g.start) * g.ppf, rowV1.mid, { button: 'right' }); await page.waitForTimeout(200)
    const menu = await page.evaluate(s => [...document.querySelectorAll(s + '[role="menu"] [role="menuitem"], ' + s + '[role="menu"] .fw-menu-h')].map(e => e.textContent + (e.getAttribute('aria-disabled') === 'true' ? '·off' : '')), TL)
    // c_1 holds frames 0-48: A1 (voice 12-60) and A2 (bed 0-72) have sound there and are offered off, A3 (hit 72-96) is free.
    const offered = menu.includes('Detach sound to') && menu.some(x => /^A1 Dialogue.*·off$/.test(x)) && menu.some(x => /^A2 Music.*·off$/.test(x)) && menu.some(x => /^A3 Effects/.test(x) && !/·off$/.test(x))
    a = offered ? await once(() => page.click(TL + '[role="menu"] [data-cmd="link:A3"]')) : []
    if (!offered) await page.keyboard.press('Escape')
    t = await T()
    const linked = offered && trackOf(t.state, 'A3').items.find(i => i.link && i.link.clip === 'c_1')
    PL.step(offered && a.length === 1 && canon(a[0].ops) === canon([{ op: 'link_sound', clip: 'c_1', track: 'A3' }]) && Boolean(linked),
      `TLS: the take's menu offers "Detach sound to" A1-A3 (A1 / A2 off: sound there); A3 sends ONE link_sound and the sound lands linked (${JSON.stringify({ menu, ops: a.map(x => x.ops) })})`)
    if (offered) { await page.keyboard.press('Control+z'); await settle() }

    // --- 8. Add sound…: the ruler header's + menu, a role choice, then audio/add with place.role. ---
    await page.click(TL + '[data-testid="tl-add-sound"]'); await page.waitForTimeout(150)
    const sm = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="tl-sound-menu"]'); if (!m) return null; const r = m.getBoundingClientRect(); return { items: [...m.querySelectorAll('[data-cmd]')].map(b => b.dataset.cmd + (b.getAttribute('aria-disabled') === 'true' ? '·off' : '')), inside: r.right <= innerWidth && r.bottom <= innerHeight } }, TL)
    const n0 = (await T()).applied, rev0 = (await T()).revision
    await page.click(TL + '[data-testid="tl-sound-menu"] [data-cmd="files:effects"]')
    await page.waitForFunction(n => window.__tl.applied.length > n, n0, { timeout: 5000 }).catch(() => {}); await settle()
    const add = await page.evaluate(() => window.__tl.adds.slice(-1)[0])
    t = await T()
    const note = await page.evaluate(s => (document.querySelector(s + '[data-testid="tl-edit-note"]') || {}).textContent || '', TL)
    PL.step(sm && canon(sm.items) === canon(['files:dialogue', 'files:music', 'files:effects', 'track:dialogue·off', 'track:music·off', 'track:effects·off']) && add && canon(add.paths) === canon([SOUND_FILE]) && add.place.role === 'effects' && add.place.expected_revision === rev0 && trackOf(t.state, 'A3').items.length === 2 && !JSON.stringify(t.state).includes('D:/sound'),
      `TLS: + Sound → Effects picks a file and sends ONE audio/add {place.role:effects} at the playhead; the file lands on A3 by ref, no path in the cut (${JSON.stringify({ sm, place: add && add.place, note })})`)
    await page.keyboard.press('Control+z'); await settle()
    PL.step(trackOf((await T()).state, 'A3').items.length === 1, 'TLS: Ctrl+Z takes the added sound out again (one undo step)')

    // --- 9. The preview mix, rendered offline from the same graph, against the export's mix.wav. ---
    const hasMix = await page.evaluate(s => Boolean(document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine.mix), TL)
    PL.step(hasMix, 'TLS: the monitor engine carries the sound mix of A1-A3 (one Web Audio graph)')
    if (!hasMix) return
    const levels = await page.evaluate(async ([s, probes]) => {
      const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine
      await e.mix.whenReady()
      const [L, R] = await e.mix.renderOffline(0, 96)
      return probes.map(p => { const a = p.from_frame * 2000, b = (p.from_frame + p.frames) * 2000; let sum = 0; for (let i = a; i < b; i++) sum += (L[i] * L[i] + R[i] * R[i]) / 2; const rms = Math.sqrt(sum / (b - a)); return rms > 0 ? Math.round(2000 * Math.log10(rms)) / 100 : -120 })
    }, [TL, LEVELS.probes])
    const diff = levels.map((v, i) => +(v - LEVELS.probes[i].rms_dbfs).toFixed(2))
    PL.step(diff.length === 5 && diff.every(d => Math.abs(d) <= 1), `TLS: the preview mix (OfflineAudioContext render of the monitor's graph) matches the export's mix.wav within 1 dB at 5 probes: preview ${JSON.stringify(levels)} vs export ${JSON.stringify(LEVELS.probes.map(p => p.rms_dbfs))} (Δ ${JSON.stringify(diff)})`)
    // Solo A3: only A3 sounds (A1 / A2 out), as the export.
    await once(() => page.click(TL + '[data-testid="tl-solo-A3"]'))
    const solo = await page.evaluate(async s => { const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine; const [L] = await e.mix.renderOffline(0, 96); const rms = (a, b) => { let x = 0; for (let i = a; i < b; i++) x += L[i] * L[i]; return Math.sqrt(x / (b - a)) }; return { bed: rms(4000, 8000), hit: rms(160000, 164000) } }, TL)
    PL.step(solo.bed === 0 && solo.hit > 0.01, `TLS: with A3 solo the mix holds only A3 (bed window ${solo.bed}, hit window ${solo.hit.toFixed(3)})`)
    await page.keyboard.press('Control+z'); await settle()

    // --- 10. Playing: the picture follows the mix clock; the meters move. ---
    await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine; e.seek(0); e.play(1) }, TL)
    await page.waitForTimeout(1500)
    // Read both clocks in one animation frame, after the engine's own tick of that frame: e.current is set from the
    // mix clock on every tick, so comparing it with frameNow() read later (a delayed evaluate under load) measured
    // the wait between tick and read, not the clock.
    const play = await page.evaluate(s => new Promise(done => requestAnimationFrame(() => {
      const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine, m = document.querySelector(s + '[data-testid="tl-meters-canvas"]')
      const r = m ? m.getBoundingClientRect() : null
      done({ frame: e.current, mix: e.mix.frameNow(), levels: m ? JSON.parse(m.dataset.levels || '{}') : null, w: r ? Math.round(r.width) : 0, ctx: e.mix.ctx ? e.mix.ctx.state : null })
    })), TL)
    await page.evaluate(s => document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine.pause(), TL)
    PL.step(play.ctx === 'running' && play.mix !== null && Math.abs(play.frame - play.mix) <= 1 && play.levels && play.levels.master && play.levels.master.db !== null && play.w >= 24,
      `TLS: while playing the picture clock is the mix clock (frame ${play.frame && play.frame.toFixed(2)} vs mix ${play.mix && play.mix.toFixed(2)}); the meters move (${JSON.stringify(play.levels)}, ${play.w} px wide)`)
    await PL.shot('a3-sound-meters-1600')

    // --- 11. Deliver: the sound files, the loudness line, a solo warning shown as such. ---
    await page.evaluate(() => { window.__exportResult = { folder: 'exports/timeline/Cut-1-film-20261021-120000', files: { film: 'Cut-1.mp4', 'audio:mix': 'audio/mix.wav', 'audio:dialogue': 'audio/dialogue.wav', 'audio:music': 'audio/music.wav', 'audio:effects': 'audio/effects.wav' }, media_files: 3, total_frames: 96, verification: null,
      audio: { sample_rate: 48000, bit_depth: 24, samples: 192000, loudness: { target: { integrated_lufs: -14, true_peak_dbtp: -1.5 }, before: { integrated_lufs: -18.9, true_peak_dbtp: -6.2 }, after: { integrated_lufs: -14.0, true_peak_dbtp: -1.5 } } },
      warnings: ['A sound track is solo: the mix holds only the solo tracks (no song lane, no clip sound).'] } })
    await page.click(TL + '[data-testid="tl-lanes"]', { position: { x: 30, y: 10 } })
    await page.keyboard.press('Control+m'); await page.waitForTimeout(150)
    await page.waitForSelector(TL + '[data-testid="tl-deliver-format"]', { timeout: 5000 }); await page.selectOption(TL + '[data-testid="tl-deliver-format"]', 'mp4') // Deliver page (w3-deliver): Format MP4 = the film
    await page.click(TL + '[data-testid="tl-deliver-go"]')
    // Changed by w22-cut (CUT-006 polish): the done card's details open on its chevron; wait for the done card, open, then read.
    await page.waitForSelector(TL + '[data-testid="tl-deliver-job"][data-state="done"] [data-testid="tl-deliver-details"]', { timeout: 5000 }).catch(() => {})
    await page.$$eval(TL + '[data-testid="tl-deliver-details"][aria-expanded="false"]', bs => bs.forEach(b => b.click())).catch(() => {})
    await page.waitForSelector(TL + '[data-testid="tl-deliver-loudness"]', { timeout: 5000 }).catch(() => {})
    const dl = await page.evaluate(s => ({ loud: (document.querySelector(s + '[data-testid="tl-deliver-loudness"]') || {}).textContent || '', files: [...document.querySelectorAll(s + '[data-testid="tl-deliver-sound"] li')].map(e => e.textContent),
      warn: (document.querySelector(s + '[data-testid="tl-deliver-warnings"]') || {}).textContent || '', kind: (document.querySelector(s + '[data-testid="tl-deliver-warnings"]') || { dataset: {} }).dataset.kind || '' }), TL)
    PL.step(dl.loud === '−18.9 LUFS → −14.0 LUFS · −1.5 dBTP' && canon(dl.files) === canon(['audio/mix.wav', 'audio/dialogue.wav', 'audio/music.wav', 'audio/effects.wav']) && /solo/.test(dl.warn) && dl.kind === 'sound',
      `TLS: the Deliver result lists mix + stems and states the loudness "${dl.loud}"; the solo warning is shown as a sound warning ${JSON.stringify(dl)}`)
    await PL.shot('a3-deliver-sound-1600')
    await page.keyboard.press('Escape')

  }

  // --- 10b. A 60 s cut (30 picture clips, sound on A1-A3 all along) played for 60 s at x1: the mix is the
  // master clock; every animation frame the engine clock is read against mix.frameNow() and the frame
  // number V1 really shows (8 bits in the picture's top band, read from a canvas) against the mix clock.
  // Same measure as the TL preview drift step, here against the sound clock. Then the meters at 496. ---
  {
    const FIXT = path.join(__dirname, '..', 'fixtures', 'timeline')
    const COL = ['tl-red', 'tl-green'], REFS = { 'tl-red': 'studio:' + 'ad01'.repeat(8), 'tl-green': 'studio:' + 'ad02'.repeat(8) }
    const long = JSON.parse(JSON.stringify(MIX)), tl0 = long.timelines[0]
    const v1 = tl0.tracks.find(t => t.id === 'V1'), base = v1.items[0]
    v1.items = Array.from({ length: 30 }, (_, i) => ({ ...JSON.parse(JSON.stringify(base)), id: 'c_' + (i + 1), source: { kind: 'take', ref: REFS[COL[i % 2]] }, duration_frames: 48, source_in_frame: 0, media_info: { frames: 48, width: 1280, height: 704, has_audio: true }, audio: 'off', label: 'Shot ' + (i + 1) }))
    for (const [id, step] of [['A1', 240], ['A2', 120], ['A3', 96]]) {
      const tr = tl0.tracks.find(t => t.id === id), proto = tr.items[0]
      tr.items = []
      for (let at = 0, k = 1; at + proto.duration_frames <= 1440; at += step, k++) tr.items.push({ ...JSON.parse(JSON.stringify(proto)), id: proto.id + '_' + k, record_start_frame: at })
    }
    const sources = Object.entries(REFS).map(([n, ref]) => ({ ref, status: 'online', stream_url: 'hermes-media://stream/' + encodeURIComponent('C:/Users/artist/renders/' + n + '.mp4') }))
    const RX = /http:\/\/fsh\.local\/stream\/.*tl-(red|green)\.mp4/
    const serve = route => {
      const name = /tl-(red|green)\.mp4/.exec(decodeURIComponent(route.request().url()))[0], body = fs.readFileSync(path.join(FIXT, name))
      const m = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '')
      const h = { 'accept-ranges': 'bytes', 'access-control-allow-origin': '*' }
      if (!m) return route.fulfill({ status: 200, contentType: 'video/mp4', headers: h, body })
      const st = Number(m[1]), en = m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1
      return route.fulfill({ status: 206, contentType: 'video/mp4', headers: { ...h, 'content-range': `bytes ${st}-${en}/${body.length}` }, body: body.subarray(st, en + 1) })
    }
    const CORS = () => { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src'); Object.defineProperty(HTMLMediaElement.prototype, 'src', { configurable: true, get() { return d.get.call(this) }, set(v) { if (/tl-(red|green).mp4/.test(decodeURIComponent(String(v)))) this.crossOrigin = 'anonymous'; d.set.call(this, v) } }) }
    await boot({ width: 1600, height: 1000 }, long, { sources, route: [RX, serve], before: [CORS] })
    const ready = await page.evaluate(async s => { const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine; await e.mix.whenReady(); e.seek(0); return { active: e.mix.active, sounds: e.mix.model.tracks.filter(t => t.role === 'sound').map(t => t.items.length) } }, TL)
    await page.waitForTimeout(800)
    await page.evaluate(s => {
      const box = document.querySelector(s + '[data-testid="tl-frame"]'), e = box.__timelineEngine
      window.__drift = []
      const loop = () => {
        const mix = e.mix.frameNow(), layer = box.querySelector('.tlp-layer[data-track="V1"]'), el = layer && [...layer.querySelectorAll('video')].find(v => v.style.visibility === 'visible')
        let bits = null
        if (el) { const c = window.__dc || (window.__dc = document.createElement('canvas')); c.width = 128; c.height = 72; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(el, 0, 0, 128, 72); const d = g.getImageData(0, 0, 128, 72).data; bits = 0; for (let k = 0; k < 8; k++) if (d[(12 * 128 + 16 * k + 8) * 4] > 128) bits |= 1 << k }
        window.__drift.push({ clock: e.current, mix, clip: layer ? layer.dataset.clip : null, presented: bits })
        if (e.playing !== false && window.__drift.length < 20000) window.__driftRaf = requestAnimationFrame(loop)
      }
      e.play(1); window.__driftRaf = requestAnimationFrame(loop)
    }, TL)
    await page.waitForTimeout(61500)
    const run = await page.evaluate(s => { cancelAnimationFrame(window.__driftRaf); const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine; e.pause(); return window.__drift }, TL)
    const playing = run.filter(r => r.mix !== null && r.clock > 2 && r.clock < 1436)
    const clockVsMix = playing.map(r => Math.abs(r.clock - Math.floor(r.mix)))
    // Picture: the source frame V1 presented vs the frame the mix clock asks for (clip i starts at 48 i, in 0);
    // samples within 2 frames after a cut are left out as in the TL preview step.
    const pic = playing.filter(r => r.presented !== null && r.presented !== undefined && r.clip && (r.mix % 48) >= 2 && (r.mix % 48) < 46).map(r => r.presented - Math.floor(r.mix - 48 * (Number(r.clip.split('_')[1]) - 1)))
    const hist = [0, 1, 2, 3].map(d => pic.filter(x => Math.abs(x) === d).length).concat([pic.filter(x => Math.abs(x) > 3).length])
    const maxClock = clockVsMix.length ? Math.max(...clockVsMix) : null, maxPic = pic.length ? Math.max(...pic.map(Math.abs)) : null
    const last = playing.length ? playing[playing.length - 1] : null
    console.log('TLS 60 s drift: ' + JSON.stringify({ ready, samples: run.length, playing: playing.length, lastMix: last && last.mix, maxClock, maxPic, hist, pic: pic.slice(0, 40), picN: pic.length }))
    PL.step(playing.length > 1000 && last && last.mix > 1400 && maxClock !== null && maxClock <= 1 && maxPic !== null && maxPic <= 2 && pic.length > 500,
      `TLS: a 60 s cut with A1-A3 played 60 s: the picture clock stays on the mix clock (max ${maxClock && maxClock.toFixed(3)} f over ${playing.length} frames) and V1's presented frame (frame bits read from the picture, same tolerance as the TL preview step) is within ${maxPic} f of it over ${pic.length} samples (|Δ| 0/1/2/3/>3: ${hist.join('/')})`)
    // Meters at the split pane: visible with sound tracks, >= 24 px wide in total.
    await boot({ width: 496, height: 790 }, JSON.parse(JSON.stringify(MIX)))
    await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine; e.seek(12); e.play(1) }, TL)
    await page.waitForTimeout(1200)
    const m496 = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="tl-meters-canvas"]'), mon = document.querySelector(s + '[data-testid="tl-monitor"]'); if (!m) return null; const r = m.getBoundingClientRect(), b = mon.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= b.left - 1 && r.right <= b.right + 1, levels: JSON.parse(m.dataset.levels || '{}') } }, TL)
    await page.evaluate(s => document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine.pause(), TL)
    PL.step(m496 && m496.w >= 24 && m496.h >= 40 && m496.inside && m496.levels.master && m496.levels.master.db !== null, `TLS 496: the meters show while playing, ${m496 && m496.w} px wide, inside the monitor ${JSON.stringify(m496)}`)
    await PL.shot('a3-sound-meters-496')
  }

  // --- 12. A cut without sound tracks: + Sound track (add_audio_track), then detach to it. ---
  const bare = JSON.parse(JSON.stringify(MIX))
  bare.timelines[0].tracks = bare.timelines[0].tracks.filter(t => t.kind !== 'audio')
  await boot({ width: 1600, height: 1000 }, bare)
  let before = (await T()).state
  await page.click(TL + '[data-testid="tl-add-sound"]'); await page.waitForTimeout(150)
  let a = await once(() => page.click(TL + '[data-testid="tl-sound-menu"] [data-cmd="track:music"]'))
  let t = await T()
  PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'add_audio_track', role: 'music' }]) && trackOf(t.state, 'A1') && trackOf(t.state, 'A1').role === 'music', `TLS: + Sound track → Music sends ONE add_audio_track {role:music}, A1 Music appears (${JSON.stringify(a.map(x => x.ops))})`)
  PL.step(pin('add-track', a[0] && a[0].ops, before, t.state), 'TLS: add track equals sound-ops/add-track.json')
  before = t.state
  const g = await geo()
  await page.mouse.click(g.x + (24 - g.start) * g.ppf, g.rows['track:V1'].mid, { button: 'right' }); await page.waitForTimeout(200)
  a = await once(() => page.click(TL + '[role="menu"] [role="menuitem"]:has-text("A1 Music")'))
  t = await T()
  const lk = trackOf(t.state, 'A1').items[0]
  PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'link_sound', clip: 'c_1', track: 'A1' }]) && lk && lk.link && lk.link.clip === 'c_1', `TLS: Detach sound to A1 sends ONE link_sound; the sound clip is linked to c_1 (${JSON.stringify(a.map(x => x.ops))})`)
  PL.step(pin('link-sound', a[0] && a[0].ops, before, t.state), 'TLS: detach equals sound-ops/link-sound.json')
  await settle()
  const g2 = await geo()
  PL.step(g2.links.includes('c_1') && g2.sounds.some(s => s.link), `TLS: the picture and its linked sound both carry the link mark (${JSON.stringify({ links: g2.links, sounds: g2.sounds.map(s => [s.id, s.link]) })})`)
  await PL.shot('a3-linked-1600')
  before = t.state
  const ls = g2.sounds.find(s => s.link), rowA = g2.rows['track:A1']
  await page.mouse.click(g2.x + ls.x + ls.w / 2, rowA.top + rowA.h - 6, { button: 'right' }); await page.waitForTimeout(200)
  a = await once(() => page.click(TL + '[role="menu"] [role="menuitem"]:has-text("Unlink from picture")'))
  t = await T()
  PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'unlink_sound', clip: lk.id }]) && !trackOf(t.state, 'A1').items[0].link, `TLS: Unlink from picture sends ONE unlink_sound (${JSON.stringify(a.map(x => x.ops))})`)
  PL.step(pin('unlink-sound', a[0] && a[0].ops, before, t.state), 'TLS: unlink equals sound-ops/unlink-sound.json')

  // --- 13. Media pick mode: a sound file of the artist's folders offers "Add to cut as" Dialogue / Music /
  // Effects (one audio/add with place.role at the playhead); dragged onto A2 it lands on A2 at the drop frame.
  // /media/list answers the REAL backend listing of real sound files (lane fs-msnd: checks/fixtures/media-sound/
  // listed.json, recorded from /media/list), so "rain bed.wav" is a listed kind-audio file with its facts and id. ---
  for (const vp of SIZES) {
    const W = vp.width
    await boot(vp, JSON.parse(JSON.stringify(MIX)))
    await page.evaluate(listed => { const now = Date.now() / 1000; window.__fake.mediaFiles = { 'D:/sound': listed.assets.map(a => ({ ...a, modified: now + a.modified })) }; window.__pickNext = ['D:/sound'] }, LISTED)
    await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine; e.seek(76) }, TL); await page.waitForTimeout(150)
    await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(500)
    // Design change w36-media place select (not a weakened check): at 496 the sidebar is the one place select, where
    // Add folder… and the folder are options (was the media-add-folder / media-source-files buttons at every width).
    await require('../lib/media-filter.cjs').libToFolder(page, MD)
    if (await page.locator(MD + '[data-testid="media-show-files"]').count()) await page.click(MD + '[data-testid="media-show-files"]')
    await page.waitForSelector(MD + '[data-testid="media-file-tile"]', { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(300)
    const listedKind = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="media-file-tile"][data-id="D:/sound/rain bed.wav"]'); return t ? t.dataset.kind + '|' + (t.dataset.item || '') : '' }, MD)
    PL.step(listedKind === 'audio|' + LISTED.assets.find(a => a.name === 'rain bed.wav').item_id, `TLS ${W}: the sound file is the real listing's kind-audio item with its file id (${listedKind})`)
    const roles = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="media-file-tile"][data-id="D:/sound/rain bed.wav"]'); if (!t) return null
      return [...t.closest('li').querySelectorAll('[data-testid="media-file-add-cut"]')].map(b => { const r = b.getBoundingClientRect(), cs = getComputedStyle(b); return { role: b.dataset.role || '', text: b.textContent, h: Math.round(r.height), w: Math.round(r.width), font: parseFloat(cs.fontSize), whole: b.scrollWidth <= b.clientWidth + 1, title: b.title } }) }, MD)
    PL.step(Array.isArray(roles) && roles.map(r => r.role + ':' + r.text).join('|') === 'dialogue:Dialogue|music:Music|effects:Effects' && roles.every(r => r.h >= 24 && r.font >= __typeFloor && r.whole && /track at the playhead/.test(r.title)),
      `TLS ${W}: a sound file in Media pick mode offers "Add to cut as" Dialogue / Music / Effects (>= 24 px, whole) ${JSON.stringify(roles)}`)
    if (!roles || !roles.length) continue
    await PL.shot('a3-media-sound-' + W)
    const n0 = (await page.evaluate(() => window.__tl.adds.length)), rev0 = (await T()).revision
    await page.locator(MD + 'li:has([data-id="D:/sound/rain bed.wav"]) [data-testid="media-file-add-cut"][data-role="music"]').click()
    await page.waitForFunction(n => window.__tl.adds.length > n, n0, { timeout: 5000 }).catch(() => {}); await settle()
    const add = await page.evaluate(n => window.__tl.adds.slice(n), n0)
    PL.step(add.length === 1 && canon(add[0].paths) === canon(['D:/sound/rain bed.wav']) && add[0].place.role === 'music' && add[0].place.at_frame === 76 && add[0].place.expected_revision === rev0 && trackOf((await T()).state, 'A2').items.length === 2,
      `TLS ${W}: Music sends ONE audio/add {place.role:music, at_frame:76} and the file lands on A2 (${JSON.stringify(add.map(a => a.place))})`)
    if (W !== 1600) continue
    await page.keyboard.press('Control+z'); await settle()
    // Drag the same tile onto the A2 lane: registered on drop and placed on A2 at the drop frame.
    await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(400)
    if (await page.locator(MD + '[data-testid="media-source-files"]').count()) await page.click(MD + '[data-testid="media-source-files"]')
    await page.waitForSelector(MD + '[data-testid="media-file-tile"]', { timeout: 6000 }).catch(() => {})
    const payload = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="media-file-tile"][data-id="D:/sound/rain bed.wav"]'), dt = new DataTransfer(); t.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); return dt.getData('application/x-fs-footage') }, MD)
    await page.click(MD + '[data-testid="media-back"]'); await page.waitForTimeout(400)
    const gd = await geo(), rowA2 = gd.rows['track:A2']
    const dnd = (type, f) => page.evaluate(([s, type, cx, cy, data]) => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), dt = new DataTransfer(); dt.setData('application/x-fs-footage', data); l.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: dt })) }, [TL, type, gd.x + (f - gd.start) * gd.ppf + 0.5, rowA2.mid, payload])
    const n1 = await page.evaluate(() => window.__tl.adds.length)
    await dnd('dragover', 80)
    await dnd('drop', 80)
    await page.waitForFunction(n => window.__tl.adds.length > n, n1, { timeout: 5000 }).catch(() => {}); await settle()
    const drop = await page.evaluate(n => window.__tl.adds.slice(n), n1)
    PL.step(JSON.parse(payload || '{}').audio === true && drop.length === 1 && drop[0].place.track === 'A2' && drop[0].place.at_frame === 80 && !drop[0].place.role && trackOf((await T()).state, 'A2').items.some(i => i.record_start_frame === 80),
      `TLS: a sound file dragged from Media onto A2 sends ONE audio/add {place.track:A2, at_frame:80} (${JSON.stringify(drop.map(a => a.place))})`)
    // --- 13b. Outside pick mode (Media opened from its tab): the sound's detail offers "Add to cut as"
    // Dialogue / Music / Effects; Effects sends ONE audio/add {place.role: effects, at_frame: the playhead}. ---
    await page.keyboard.press('Control+z'); await settle()
    await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine; e.seek(40) }, TL); await page.waitForTimeout(150)
    await page.click('[data-testid="film-suite-media-tab"]'); await page.waitForTimeout(500)
    if (await page.locator(MD + '[data-testid="media-source-files"][aria-pressed="true"]').count() === 0) await page.click(MD + '[data-testid="media-source-files"]')
    if (await page.locator(MD + '[data-testid="media-show-files"]').count()) await page.click(MD + '[data-testid="media-show-files"]')
    await page.waitForSelector(MD + '[data-testid="media-file-tile"][data-id="D:/sound/rain bed.wav"]', { timeout: 6000 }).catch(() => {})
    await page.click(MD + '[data-testid="media-file-tile"][data-id="D:/sound/rain bed.wav"]'); await page.waitForTimeout(300)
    const plain = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="media-detail"] [data-testid="media-sound-add-cut"]')].map(b => { const r = b.getBoundingClientRect(); return { role: b.dataset.role, text: b.textContent, h: Math.round(r.height), whole: b.scrollWidth <= b.clientWidth + 1 } }), MD)
    const n2 = await page.evaluate(() => window.__tl.adds.length), rev2 = (await T()).revision
    if (plain.length) await page.click(MD + '[data-testid="media-detail"] [data-testid="media-sound-add-cut"][data-role="effects"]')
    await page.waitForFunction(n => window.__tl.adds.length > n, n2, { timeout: 5000 }).catch(() => {}); await settle()
    const fx = await page.evaluate(n => window.__tl.adds.slice(n), n2)
    const back = await page.evaluate(() => document.querySelector('[data-testid="film-suite-page"]').dataset.screen)
    PL.step(plain.map(r => r.role + ':' + r.text).join('|') === 'dialogue:Dialogue|music:Music|effects:Effects' && plain.every(r => r.h >= 24 && r.whole) && fx.length === 1 && fx[0].place.role === 'effects' && fx[0].place.at_frame === 40 && fx[0].place.expected_revision === rev2 && back === 'module' && trackOf((await T()).state, 'A3').items.length >= 1,
      `TLS: from Media's own tab a sound's detail offers "Add to cut as" (>= 24 px); Effects sends ONE audio/add {role: effects, at_frame: 40} and returns to the Timeline (${JSON.stringify({ plain, place: fx.map(a => a.place), back })})`)
  }

  // --- 14. Dark and light (Hermes' nous-light token formulas, as TlFoot): every sound header text >= the type
  // floor at AA contrast (4.5:1), M / S / lock >= 24 px, at 1600 and 496; record shots of both themes. ---
  {
    const fg = '#1f2328', primary = '#0053fd', seed = '#ffffff'
    const LIGHT = `:root{--theme-fg:${fg};--ui-base:${fg};--ui-accent:${primary};--dt-primary-solid:${primary};--dt-ring:${primary};--dt-primary-solid-foreground:#fcfcfc;--ui-bg-chrome:color-mix(in srgb,${seed} 92%,#f3f3f3);--ui-bg-sidebar:#f6f8fa;--ui-bg-secondary:color-mix(in srgb,${primary} 11%,color-mix(in srgb,${fg} 7%,transparent));--ui-bg-tertiary:color-mix(in srgb,${primary} 8%,color-mix(in srgb,${fg} 5%,transparent));--ui-text-primary:color-mix(in srgb,${fg} 94%,transparent);--ui-text-secondary:color-mix(in srgb,${fg} 74%,transparent);--ui-text-tertiary:color-mix(in srgb,${fg} 54%,transparent);--ui-text-quaternary:color-mix(in srgb,${fg} 36%,transparent);--ui-stroke-primary:color-mix(in srgb,${primary} 24%,color-mix(in srgb,${fg} 10%,transparent));--ui-stroke-secondary:color-mix(in srgb,${primary} 16%,color-mix(in srgb,${fg} 7%,transparent));--ui-stroke-tertiary:color-mix(in srgb,${primary} 10%,color-mix(in srgb,${fg} 5%,transparent));--ui-red:#cf2d56;--ui-yellow:#c08532;--ui-green:#1f8a65;--ui-cyan:#4c7f8c;--ui-blue:#0053fd;--ui-purple:#9e94d5}html,body,#root{background:${seed};color:${fg}}`
    const theme = css => page.evaluate(c => { document.querySelectorAll('style[data-tl-theme]').forEach(e => e.remove()); if (c) { const st = document.createElement('style'); st.dataset.tlTheme = 'x'; st.textContent = c; document.head.appendChild(st) } }, css)
    for (const [name, css, base] of [['dark', '', [23, 25, 27]], ['light', LIGHT, [255, 255, 255]]]) {
      for (const vp of SIZES) {
        await boot(vp, JSON.parse(JSON.stringify(MIX))); await theme(css); await page.waitForTimeout(250)
        const m = await page.evaluate(([s, base]) => {
          const parse = c => { let m = c.match(/rgba?\(([^)]+)\)/); if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
            m = c.match(/color\(srgb ([^)]+)\)/); if (m) { const p = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1] } return null }
          const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
          const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]))
          const contrast = el => { const layers = []; for (let n = el; n; n = n.parentElement) { const bg = parse(getComputedStyle(n).backgroundColor); if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break } }
            let b0 = base; for (const l of layers.reverse()) b0 = over(l, b0); const fg = over(parse(getComputedStyle(el).color), b0); const a = lum(fg), b = lum(b0); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100 }
          const heads = [...document.querySelectorAll(s + '[data-testid^="tl-shead-"]')]
          const texts = heads.flatMap(h => [...h.querySelectorAll('*')].filter(e => e.getClientRects().length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())))
          const ctl = heads.flatMap(h => [...h.querySelectorAll('button')].map(b => { const r = b.getBoundingClientRect(); return Math.min(Math.round(r.width), Math.round(r.height)) }))
          return { heads: heads.length, texts: texts.map(e => ({ t: e.textContent.trim().slice(0, 14), px: parseFloat(getComputedStyle(e).fontSize), c: contrast(e) })), ctlMin: ctl.length ? Math.min(...ctl) : 0 }
        }, [TL, base])
        const bad = m.texts.filter(x => x.px < __typeFloor || x.c < 4.5)
        PL.step(m.heads === 3 && m.texts.length >= 6 && bad.length === 0 && m.ctlMin >= 24,
          `TLS ${vp.width} ${name}: every sound header text >= ${__typeFloor} px at >= 4.5:1, M / S / lock >= 24 px (${m.texts.length} texts, min contrast ${Math.min(...m.texts.map(x => x.c))}, min control ${m.ctlMin} px${bad.length ? ' bad ' + JSON.stringify(bad) : ''})`)
        await PL.shot(`a3-theme-${name}-${vp.width}`)
        if (!m.heads) break
      }
    }
    await theme('')
  }
  // --- 15. Record (TLS_REAL=1, not part of the gate: it needs ffmpeg and a real backend): one real film
  // export through the rendered Deliver sheet. Every /projects/timeline/* call of the page goes to the real
  // routes (scratch bridge = the agent tools' in-process dispatch) for a cut with a take, voice 1.wav on A1
  // Dialogue, whoosh.wav on A2 Effects and song.mp3 on A3 Music; the sheet's loudness line and sound files
  // must equal the package's manifest.json. ---
  if (process.env.TLS_REAL) {
    const real = JSON.parse(fs.readFileSync(process.env.TLS_REAL, 'utf8'))
    const http = require('http')
    const post = (p, b) => new Promise((res, rej) => { const raw = JSON.stringify({ path: p, body: b }); const rq = http.request({ host: '127.0.0.1', port: real.port, path: '/call', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) } }, r => { let d = ''; r.on('data', c => { d += c }); r.on('end', () => { try { res(JSON.parse(d)) } catch (e) { rej(e) } }) }); rq.on('error', rej); rq.end(raw) })
    await page.exposeFunction('__realCall', post).catch(() => {})
    const REAL = () => { const base = window.fakeRest; window.fakeRest = async (url, opts = {}) => (url.startsWith('/projects/timeline/') ? window.__realCall(url, opts.body || {}) : base(url, opts)) }
    await boot({ width: 1600, height: 1000 }, null, { before: [REAL], project: { ...PROJECT, project_id: real.project_id } })
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 20000 }).catch(() => {})
    await page.waitForTimeout(1500)
    await PL.shot('a3-real-cut-1600')
    await page.click(TL + '[data-testid="tl-lanes"]', { position: { x: 30, y: 10 } })
    await page.keyboard.press('Control+m'); await page.waitForTimeout(200)
    await page.waitForSelector(TL + '[data-testid="tl-deliver-format"]', { timeout: 5000 }); await page.selectOption(TL + '[data-testid="tl-deliver-format"]', 'mp4') // Deliver page (w3-deliver): Format MP4 = the film
    await page.click(TL + '[data-testid="tl-deliver-go"]')
    // Changed by w22-cut (CUT-006 polish): wait for the finished card (done or failed), open its details, then read.
    await page.waitForSelector(TL + '[data-testid="tl-deliver-job"][data-state="done"], ' + TL + '[data-testid="tl-deliver-error"]', { timeout: 240000 }).catch(() => {})
    await page.$$eval(TL + '[data-testid="tl-deliver-details"][aria-expanded="false"]', bs => bs.forEach(b => b.click())).catch(() => {})
    await page.waitForSelector(TL + '[data-testid="tl-deliver-loudness"], ' + TL + '[data-testid="tl-deliver-error"]', { timeout: 5000 }).catch(() => {})
    const shown = await page.evaluate(s => { const q = x => document.querySelector(s + x); return { loud: (q('[data-testid="tl-deliver-loudness"]') || {}).textContent || '', files: [...document.querySelectorAll(s + '[data-testid="tl-deliver-sound"] li')].map(e => e.textContent), folder: (q('[data-testid="tl-deliver-out"]') || {}).textContent || '', error: (q('[data-testid="tl-deliver-error"]') || {}).textContent || '', warn: (q('[data-testid="tl-deliver-warnings"]') || {}).textContent || '' } }, TL)
    await PL.shot('a3-real-deliver-1600')
    let manifest = null
    try { manifest = JSON.parse(fs.readFileSync(path.join(real.work, 'project', shown.folder, 'manifest.json'), 'utf8')) } catch { /* no package */ }
    const dbt = v => `${v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}`
    const L = manifest && manifest.audio && manifest.audio.loudness
    const want = L ? `${dbt(L.before.integrated_lufs)} LUFS → ${dbt(L.after.integrated_lufs)} LUFS · ${dbt(L.after.true_peak_dbtp)} dBTP` : null
    const onDisk = shown.files.map(f => fs.existsSync(path.join(real.work, 'project', shown.folder, f)))
    console.log('TLS real export: ' + JSON.stringify({ shown, want, loudness: L, onDisk, manifestFiles: manifest && manifest.files }))
    PL.step(Boolean(want) && shown.loud === want && canon(shown.files) === canon(['audio/mix.wav', 'audio/dialogue.wav', 'audio/music.wav', 'audio/effects.wav']) && onDisk.every(Boolean),
      `TLS real: one film export through the rendered Deliver sheet (2 sound files + the song, no GPU): the sheet says "${shown.loud}", the manifest "${want}"; mix + 3 stems listed and on disk ${JSON.stringify(onDisk)}`)
  }

  console.log('TLS pinned: ' + pinned.join(', '))
}
