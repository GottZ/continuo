'use strict'
// Film Suite page-live section TlCut (run alone with --only TlCut): the Cut page to board E5-A (lane w3-cut).
// Item 1, the edit ops made usable: Lift / Extract of IN-OUT (; ' and the clip menu), Slide (tool U + drag),
// copy / paste of clips (Ctrl+C / Ctrl+V), Match frame (F opens the clip on the viewer's Source side at the
// frame the cut shows). Fixture: short-film-like cut (checks/fixtures/timeline/sample-cut.json); the fake apply
// runs the REAL ops twin (timeline-fake.cjs), so every step reads the document the algebra produced. The op
// lists are pinned in checks/fixtures/timeline/artist-ops/cut-*.json; tests/backend/test_timeline_artist_parity.py
// sends them through the agent tool continuo_timeline_apply and must get the same documents (agent parity).
// TLC_RECORD=1 rewrites those pins from this run (never in the gate).
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const FIX = path.join(__dirname, '..', 'fixtures', 'timeline')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(FIX, 'sample-cut.json'), 'utf8'))
  const RECORD = process.env.TLC_RECORD === '1'
  const PROJECT = { project_id: 'prj_' + '7'.repeat(32), name: 'Night Drive', revision: 1, shoot: { revision: 1, state: {} } }
  const LENS = SAMPLE_CUT.state.timelines[0].tracks[0].items.map(i => i.duration_frames)
  const STARTS = LENS.reduce((a, d, i) => (a.push(i ? a[i - 1] + LENS[i - 1] : 0), a), [])
  const TOTAL = LENS.reduce((a, b) => a + b, 0)
  const canon = v => JSON.stringify(sort(v))
  function sort(v) { if (Array.isArray(v)) return v.map(sort); if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])); return v }
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  // Every take of the sample cut plays (the resolver's stream_url form); the harness serves fsh.local media.
  const SOURCES = SAMPLE_CUT.state.timelines[0].tracks.flatMap(t => t.items || []).filter(i => i.source).map(i => ({ ref: i.source.ref, status: 'online', stream_url: 'hermes-media://stream/' + encodeURIComponent('C:\\Users\\artist\\renders\\' + i.id + '.webm') }))
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && url.startsWith('/projects/timeline/')) {
        T.calls.push({ url, body: JSON.parse(JSON.stringify(body)) })
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-10-20T12:00:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: T.sources || [] }
        if (url === '/projects/timeline/revisions' && body.revision === undefined) return { revisions: Object.keys(Object.assign({}, T.kept, { [T.revision]: 1 })).map(Number).map(r => ({ revision: r, label: (T.labels || {})[r] || '', by: r === T.revision ? (T.by || 'artist') : /^Hermes/.test((T.labels || {})[r] || '') ? 'hermes' : 'artist', updated_at: '2026-10-20T12:00:00Z' })) }
        if (url === '/projects/timeline/revisions') { const kept = T.kept && T.kept[body.revision]; return kept ? { exists: true, revision: body.revision, updated_at: '2026-10-20T11:00:00Z', label: (T.labels || {})[body.revision] || '', by: 'artist', state: kept } : { error: { code: 'revision_unknown', message: `revision ${body.revision} is not kept`, retryable: false, next: '' } } }
        if (url === '/projects/timeline/write') {
          if (body.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'the timeline is at revision ' + T.revision } }
          T.kept = T.kept || {}; T.kept[T.revision] = T.state; T.revision += 1; T.state = body.state; T.by = body.by; T.label = body.label
          ;(T.labels = T.labels || {})[T.revision] = body.label
          return { revision: T.revision, updated_at: '2026-10-20T12:00:00Z', created: [], removed: [], changed: [] }
        }
        if (url === '/projects/timeline/apply') { const out = window.__tlApply(T, body); if (!out.error && !out.dry_run) (T.labels = T.labels || {})[T.revision] = out.label; return out }
        if (url === '/projects/timeline/peaks') {
          // Item 2: a take's own sound (studio:...) answers a loud/quiet pattern; the request is recorded.
          ;(T.peaks = T.peaks || []).push(body.ref)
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
  const boot = async (vp, extra = {}) => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = false
    await PL.install('full', { before: [INJECT, FAKE] })
    await page.evaluate(([state, sources, extra]) => { window.__tl = Object.assign({ calls: [], revision: 1, state, sources, kept: {}, applied: [] }, extra) }, [SAMPLE_CUT.state, SOURCES, extra])
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 913 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
    await page.waitForTimeout(500)
  }
  const geo = () => page.evaluate(s => {
    const l = document.querySelector(s + '[data-testid="tl-lanes"]'), r = l.getBoundingClientRect(), rows = {}
    let y = r.top
    for (const h of document.querySelectorAll(s + '.tlv-head')) { const hh = h.getBoundingClientRect().height; rows[h.dataset.row] = { y, h: hh, mid: y + hh / 2 }; y += hh }
    return { x: r.left, y: r.top, w: r.width, ppf: Number(l.dataset.ppf), start: Number(l.dataset.start), rows }
  }, TL)
  const T = () => page.evaluate(() => { const t = window.__tl; return { revision: t.revision, state: t.state, by: t.by, label: t.label, applied: t.applied.length } })
  const v1 = st => st.timelines[0].tracks[0].items
  const settle = async () => {
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="tl"]'); return e && e.dataset.revision === String(window.__tl.revision) && !e.dataset.busy }, TL, { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(150)
  }
  const appliedSince = n => page.evaluate(n => window.__tl.applied.slice(n), n)
  const note = () => page.evaluate(s => (document.querySelector(s + '[data-testid="tl-edit-note"]') || {}).textContent || '', TL)
  const seek = async f => { await page.evaluate(f => document.querySelector('[data-slot="timeline"] [data-testid="tl-frame"]').__timelineEngine.seek(f), f); await page.waitForTimeout(120) }
  const focusTl = () => page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl"]'); e.focus() }, TL)
  const undoBack = async () => { await page.keyboard.press('Control+z'); await settle(); return canon((await T()).state) === canon(SAMPLE_CUT.state) }
  const once = async fn => { const n = (await T()).applied; await fn(); await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 4000 }).catch(() => {}); await settle(); return appliedSince(n) }
  const pinOps = (name, ops, after) => {
    const file = path.join(FIX, 'artist-ops', name + '.json')
    if (RECORD) fs.writeFileSync(file, JSON.stringify({ name, before: 'sample-cut.json', ops, after }, null, 1) + '\n')
    const pinned = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
    return Boolean(pinned) && canon(pinned.ops) === canon(ops) && canon(pinned.after) === canon(after)
  }
  const sum = st => v1(st).reduce((k, i) => k + i.duration_frames, 0)
  const SIZES = [{ width: 1600, height: 1000 }, { width: 496, height: 1000 }]

  // TLC_ITEMS=2 runs item 2 alone (counter-checks on an older plugin that has no item 1).
  const ITEMS = process.env.TLC_ITEMS || '1,2,3'
  for (const vp of ITEMS.includes('1') ? SIZES : []) {
    const W = vp.width
    await boot(vp)
    let g = await geo()
    const x = f => g.x + (f - g.start) * g.ppf
    const yV1 = () => g.rows['track:V1'].mid
    await focusTl()
    // --- Lift IN-OUT (;): IN on Take 3's first frame, OUT on Take 4's last; V1 keeps a 44 f gap ---
    const IN = STARTS[2], OUT = STARTS[4] - 1
    await seek(IN); await page.keyboard.press('i'); await seek(OUT); await page.keyboard.press('o'); await page.waitForTimeout(100)
    const marks = await page.evaluate(s => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'); return [l.dataset.in, l.dataset.out] }, TL)
    let a = await once(() => page.keyboard.press(';'))
    let t = await T()
    const lift = v1(t.state)
    const liftOk = a.length === 1 && a[0].by === 'artist' && canon(a[0].ops) === canon([{ op: 'lift_range', in_frame: IN, out_frame: OUT + 1 }]) && lift.length === 11 && lift[2].type === 'gap' && lift[2].duration_frames === OUT + 1 - IN && sum(t.state) === TOTAL && !lift.some(i => i.id === 'c_3' || i.id === 'c_4')
    PL.step(liftOk && marks[0] === String(IN) && marks[1] === String(OUT), `TLC ${W}: ; with IN ${marks[0]} / OUT ${marks[1]} sends one lift_range {in ${IN}, out ${OUT + 1}} (label "${a[0] && a[0].label}"); V1 keeps a ${lift[2] && lift[2].duration_frames} f gap where Take 3 and Take 4 were, the cut stays ${sum(t.state)} f`)
    if (W === 1600) PL.step(pinOps('cut-lift-range', a[0] && a[0].ops, t.state), 'TLC: the lift equals the pinned agent-parity fixture artist-ops/cut-lift-range.json')
    await PL.shot(`timeline-cut-lift-${W}`)
    PL.step(await undoBack(), `TLC ${W}: Ctrl+Z restores the cut before the lift`)
    // --- Extract IN-OUT ('): the hole closes, the marks clear, the playhead parks on IN ---
    a = await once(() => page.keyboard.press("'"))
    t = await T()
    const after = await page.evaluate(s => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), ph = document.querySelector(s + '[data-testid="tl-playhead"]'); return { in: l.dataset.in, out: l.dataset.out, ph: ph && ph.getAttribute('aria-valuenow') } }, TL)
    const ext = v1(t.state)
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'extract_range', in_frame: IN, out_frame: OUT + 1 }]) && ext.length === 10 && ext[2].id === 'c_5' && sum(t.state) === TOTAL - (OUT + 1 - IN) && after.in === '' && after.out === '' && after.ph === String(IN), `TLC ${W}: ' extracts IN-OUT: V1 ${ext.length} clips, Take 5 follows Take 2, the cut is ${sum(t.state)} f (was ${TOTAL}); the marks clear and the playhead parks on IN (${JSON.stringify(after)})`)
    if (W === 1600) PL.step(pinOps('cut-extract-range', a[0] && a[0].ops, t.state), 'TLC: the extract equals the pinned agent-parity fixture artist-ops/cut-extract-range.json')
    PL.step(await undoBack(), `TLC ${W}: Ctrl+Z restores the cut before the extract`)
    // --- The clip menu offers both with their keys; without marks they are disabled with the reason ---
    await seek(IN); await page.keyboard.press('i'); await seek(OUT); await page.keyboard.press('o')
    g = await geo()
    await page.mouse.click(x(STARTS[6] + LENS[6] / 2), yV1(), { button: 'right' }); await page.waitForTimeout(200)
    const mi = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="tl-menu"]'); const q = c => { const e = m && m.querySelector(`[data-cmd="${c}"]`); return e ? { text: e.textContent, dis: e.getAttribute('aria-disabled') } : null }; return { lift: q('lift-range'), extract: q('extract-range'), copy: q('copy'), paste: q('paste'), match: q('match') } }, TL)
    a = await once(() => page.click(TL + '[data-testid="tl-menu"] [data-cmd="extract-range"]', { timeout: 2000 }).catch(() => page.keyboard.press('Escape')))
    t = await T()
    PL.step(mi.lift && /;$/.test(mi.lift.text) && mi.extract && /'$/.test(mi.extract.text) && !mi.extract.dis && a.length === 1 && a[0].ops[0].op === 'extract_range' && sum(t.state) === TOTAL - (OUT + 1 - IN), `TLC ${W}: the clip menu has "${mi.lift && mi.lift.text}" and "${mi.extract && mi.extract.text}"; its Extract sends the same extract_range (${sum(t.state)} f)`)
    PL.step(await undoBack(), `TLC ${W}: Ctrl+Z restores the cut after the menu's extract`)

    // --- Slide (U, then drag Take 3's body right): Take 2 grows, Take 4 shrinks, the cut keeps its length ---
    await page.keyboard.press('Escape'); await focusTl()
    await page.keyboard.press('u'); await page.waitForTimeout(100)
    const toolNow = await page.evaluate(s => ({ row: document.querySelector(s + '[data-testid="tl-tools"]').dataset.tool, pressed: document.querySelector(s + '[data-testid="tl-tool-slide"]').getAttribute('aria-pressed') }), TL)
    g = await geo()
    const k = g.ppf * 2 >= 3.5 ? 2 : 3
    const sx = x(STARTS[2] + LENS[2] / 2)
    const n0 = (await T()).applied
    await page.mouse.move(sx, yV1()); await page.mouse.down()
    for (const px of [sx + k * g.ppf / 2, sx + k * g.ppf]) await page.mouse.move(px, yV1(), { steps: 4 })
    await page.waitForTimeout(100)
    const during = await page.evaluate(s => ({ text: document.querySelector(s + '[data-testid="tl-selection"]').textContent, writes: window.__tl.applied.length }), TL)
    await page.mouse.up()
    await page.waitForFunction(n => window.__tl.applied.length > n, n0, { timeout: 3000 }).catch(() => {}); await settle()
    a = await appliedSince(n0); t = await T()
    const sl = v1(t.state)
    PL.step(toolNow.row === 'slide' && toolNow.pressed === 'true' && during.writes === n0 && /slide \+\d f/.test(during.text) && a.length === 1 && canon(a[0].ops) === canon([{ op: 'slide', clip: 'c_3', delta: k }]) && sl[1].duration_frames === LENS[1] + k && sl[3].duration_frames === LENS[3] - k && sl[3].source_in_frame === 3 + k && sl[2].source_in_frame === 3 && sum(t.state) === TOTAL, `TLC ${W}: with Slide (U, ${JSON.stringify(toolNow)}) a drag of Take 3 sends one slide +${k} f on release (readout "${during.text}"); Take 2 ${sl[1].duration_frames} f, Take 4 ${sl[3].duration_frames} f (in ${sl[3].source_in_frame}), Take 3 keeps its source, the cut stays ${sum(t.state)} f`)
    if (W === 1600) PL.step(pinOps('cut-slide', a[0] && a[0].ops, t.state), 'TLC: the slide equals the pinned agent-parity fixture artist-ops/cut-slide.json')
    PL.step(await undoBack(), `TLC ${W}: Ctrl+Z restores the cut before the slide`)
    await page.keyboard.press('a'); await page.waitForTimeout(80)

    // --- Copy / paste: Take 2 copied (Ctrl+C), pasted at the cut 5|6 (Ctrl+V) = an insert of the same source ---
    g = await geo()
    await page.mouse.click(x(STARTS[1] + LENS[1] / 2), yV1()); await page.waitForTimeout(100)
    await page.keyboard.press('Control+c'); await page.waitForTimeout(100)
    const copied = await note()
    await seek(STARTS[5])
    a = await once(() => page.keyboard.press('Control+v'))
    t = await T()
    const pv = v1(t.state), pasted = pv[5], src = v1(SAMPLE_CUT.state)[1]
    const sel = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-selection"]').textContent, TL)
    PL.step(/^Copied Take 2/.test(copied) && a.length === 1 && a[0].ops.length === 1 && a[0].ops[0].op === 'insert' && a[0].ops[0].at_frame === STARTS[5] && pv.length === 13 && pasted && pasted.id !== 'c_2' && pasted.source.ref === src.source.ref && pasted.source_in_frame === src.source_in_frame && pasted.duration_frames === src.duration_frames && pasted.label === 'Take 2' && sum(t.state) === TOTAL + src.duration_frames && /^Take 2 · V1/.test(sel), `TLC ${W}: Ctrl+C on Take 2 says "${copied}"; Ctrl+V at frame ${STARTS[5]} inserts a copy (${pasted && pasted.id}, same take, in ${pasted && pasted.source_in_frame}, ${pasted && pasted.duration_frames} f) as V1 clip 6, the cut grows to ${sum(t.state)} f and the copy is selected ("${sel}")`)
    if (W === 1600) PL.step(pinOps('cut-paste', a[0] && a[0].ops, t.state), 'TLC: the paste equals the pinned agent-parity fixture artist-ops/cut-paste.json')
    PL.step(await undoBack(), `TLC ${W}: Ctrl+Z removes the pasted clip`)

    // --- Match frame (F): the clip under the playhead opens on the Source side at the frame the cut shows ---
    const at = STARTS[5] + 5 // Take 6 (V2's Insert ends before it)
    await seek(at); await focusTl()
    await page.keyboard.press('f'); await page.waitForTimeout(400)
    const mf = await page.evaluate(s => {
      const v = document.querySelector(s + '[data-testid="tl-viewer"]'), src = document.querySelector(s + '[data-testid="tl-source"]'), mon = document.querySelector(s + '[data-testid="src-monitor"]'), vid = src && src.querySelector('video')
      const seg = [...document.querySelectorAll(s + '[data-testid="tl-viewer-switch"] button')].map(b => [b.dataset.viewer, b.getAttribute('aria-pressed')])
      return { viewer: v && v.dataset.viewer, ref: src && src.dataset.ref, at: src && src.dataset.at, frame: mon && mon.dataset.frame, video: vid ? decodeURIComponent(vid.currentSrc || vid.src) : '', info: (document.querySelector(s + '[data-testid="tl-viewer-info"]') || {}).textContent, seg, tc: (document.querySelector(s + '[data-testid="src-monitor-tc"]') || {}).textContent }
    }, TL)
    const take6 = v1(SAMPLE_CUT.state)[5]
    PL.step(mf.viewer === 'source' && mf.ref === take6.source.ref && mf.at === String(take6.source_in_frame + 5) && mf.frame === String(take6.source_in_frame + 5) && /c_6\.webm/.test(mf.video) && JSON.stringify(mf.seg) === '[["timeline","false"],["source","true"]]' && /^Take 6/.test(mf.info) && mf.tc === '00:00:00:08', `TLC ${W}: F at record frame ${at} opens Take 6 on the Source side (viewer ${mf.viewer}, ref …${String(mf.ref).slice(-4)}) at source frame ${mf.frame} = in ${take6.source_in_frame} + 5 (tc ${mf.tc}; ${mf.info}; ${mf.video.split(/[\\/]/).pop()})`)
    await PL.shot(`timeline-cut-match-${W}`)
    await page.keyboard.press('Escape'); await page.waitForTimeout(150)
    const back = await page.evaluate(s => ({ viewer: document.querySelector(s + '[data-testid="tl-viewer"]').dataset.viewer, src: Boolean(document.querySelector(s + '[data-testid="tl-source"]')), ph: document.querySelector(s + '[data-testid="tl-playhead"]').getAttribute('aria-valuenow') }), TL)
    PL.step(back.viewer === 'timeline' && !back.src && back.ph === String(at), `TLC ${W}: Esc goes back to the Timeline with the playhead where it was ${JSON.stringify(back)}`)
  }
  // ---- Item 2: the clip's own sound under it (A1 band) and the rate badge (a 48 fps take on the 24 fps cut) ----
  const RATED = JSON.parse(JSON.stringify(SAMPLE_CUT.state))
  RATED.timelines[0].tracks[0].items[5].source_rate = { num: 48, den: 1 } // Take 6: 30 record frames = 60 source frames
  RATED.timelines[0].tracks[0].items[0].audio = 'on' // Take 1's sound is on, the others are off (the default under music)
  for (const vp of ITEMS.includes('2') ? SIZES : []) {
    const W = vp.width
    await boot(vp, { state: RATED, withPeaks: true })
    await page.waitForFunction(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return c && c.dataset.clipWaves && JSON.parse(c.dataset.clipWaves).length > 0 }, TL, { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(200)
    const g = await geo()
    const c = await page.evaluate(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return { waves: JSON.parse(c.dataset.clipWaves || 'null'), rates: JSON.parse(c.dataset.rates || 'null'), tiles: JSON.parse(c.dataset.tiles || '[]') } }, TL)
    const asked = await page.evaluate(() => [...new Set(window.__tl.peaks || [])].sort())
    const refs = [...new Set(v1(RATED).map(i => i.source.ref))].sort()
    const wide = c.tiles.filter(tl => tl.w >= 24 && /^c_/.test(tl.id) && v1(RATED).some(i => i.id === tl.id))
    const waves = c.waves || []
    const byId = Object.fromEntries(waves.map(w => [w.id, w]))
    const full = wide.every(tl => byId[tl.id] && byId[tl.id].cols >= Math.floor(Math.min(tl.w, g.w - (tl.x)) - 3))
    // w4-cutdel items 1 + 3 (board E5-A, replaced behaviour): the bands live on the A1 row under V1, which is
    // hidden at 496: there no band is drawn (the peaks are still read for the A1 row of the wide Cut).
    if (W === 496) {
      PL.step(Array.isArray(c.waves) && waves.length === 0 && refs.every(r => asked.includes(r)) && !g.rows.clipsound, `TLC 496: the A1 row is hidden (board E5-A): no clip-sound band is drawn (${waves.length}); peaks asked for ${asked.length}/${refs.length} takes`)
    } else
    PL.step(Array.isArray(c.waves) && refs.every(r => asked.includes(r)) && wide.length >= (W === 1600 ? 12 : 4) && full && byId.c_1 && byId.c_1.audio === 'on' && waves.filter(w => w.id !== 'c_1').every(w => w.audio === 'off'), `TLC ${W}: every V1 clip >= 24 px with sound carries its take's waveform along its foot (${waves.length} bands, peaks asked for ${asked.length}/${refs.length} takes; Take 1 sound ${byId.c_1 && byId.c_1.audio}, the others ${[...new Set(waves.filter(w => w.id !== 'c_1').map(w => w.audio))]}) ${JSON.stringify(waves.slice(0, 4))}`)
    // Pixels: inside Take 1's band (sound on: full colour) most columns carry the palette's waveform colour;
    // the poster area above it carries none.
    const probe = W === 496 ? null : byId.c_1
    const px = probe ? await page.evaluate(([s, b]) => {
      const cv = document.querySelector(s + '[data-testid="tl-canvas"]'), k = cv.width / cv.getBoundingClientRect().width, gx = cv.getContext('2d')
      const pal = JSON.parse(cv.dataset.palette || '{}'), probeEl = document.createElement('span'); probeEl.style.color = pal.wave; document.body.appendChild(probeEl)
      const want = getComputedStyle(probeEl).color.match(/\d+/g).map(Number); probeEl.remove()
      const count = (y0, y1) => { let n = 0, tot = 0; for (let x = b.x + 3; x < b.x + b.w - 3; x += 1) { tot += 1; let hit = false; for (let y = y0; y < y1; y += 1) { const d = gx.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data; if (Math.abs(d[0] - want[0]) + Math.abs(d[1] - want[1]) + Math.abs(d[2] - want[2]) <= 30) { hit = true; break } } if (hit) n += 1 } return { n, tot } }
      return { band: count(b.y + 1, b.y + b.h - 1), strip: count(b.y - 22, b.y - 4), want }
    }, [TL, probe]) : null
    if (W !== 496) PL.step(Boolean(px) && px.band.n >= px.band.tot * 0.8 && px.strip.n <= px.strip.tot * 0.2, `TLC ${W}: the canvas pixels of ${probe && probe.id}'s sound band hold the waveform colour on ${px && px.band.n}/${px && px.band.tot} columns, the name area above it on ${px && px.strip.n}`)
    const rates = c.rates || []
    // At 496 the first view is 2x Fit (w4-cutdel item 1): Take 6's tile is wide enough for "48 fps".
    PL.step(Array.isArray(c.rates) && rates.length === 1 && rates[0].id === 'c_6' && rates[0].text === (W === 1600 || c.tiles.find(tl => tl.id === 'c_6').w >= 72 ? '48 fps' : '48') && rates[0].h >= 16, `TLC ${W}: only Take 6 (48 fps on the 24 fps cut) carries a rate badge ${JSON.stringify(rates)}`)
    // Real time, never converted: at record frame STARTS[5] + 12 the monitor's element plays Take 6 at
    // source second (3 + 24 + 0.5) / 48 (12 record frames at 24 fps = 24 source frames at 48 fps).
    await seek(STARTS[5] + 12); await page.waitForTimeout(300)
    const t6 = await page.evaluate(s => { const e = [...document.querySelectorAll(s + '.tlp-media')].find(v => v.dataset.clip === 'c_6'); return e ? Math.round(e.currentTime * 10000) / 10000 : null }, TL)
    PL.step(t6 !== null && Math.abs(t6 - (3 + 24 + 0.5) / 48) < 0.0005, `TLC ${W}: the 48 fps take plays in real time: at record frame ${STARTS[5] + 12} its element is at ${t6} s = (3 + 24 + 0.5) / 48 = ${((3 + 24.5) / 48).toFixed(4)} s`)
    await PL.shot(`timeline-cut-wave-rate-${W}`)
  }
  // ---- Item 3: layout to board E5-A at 1600x1000, 1280x800, 1024x768, 496x790, dark and light ----
  // Viewer head (Timeline | Source) > monitor > readouts > ONE tool row > Hermes line > tracks (Markers, V2,
  // V1, A1-A3, Music); the inspector Clip · Audio · History on the right when the pane is >= 900 px, else
  // a clip strip under the tracks (Swap take, Sound, Details). Every text >= the type floor at AA contrast,
  // controls >= 24 px, no horizontal page scroll.
  const LAYOUT = JSON.parse(JSON.stringify(SAMPLE_CUT.state))
  LAYOUT.slots = [{ id: 'slot_1', name: 'Shot 1', shot_id: 'shot_1', takes: [v1(SAMPLE_CUT.state)[0].source.ref, 'studio:11111111-2222-3333-4444-555555555555', 'studio:22222222-2222-3333-4444-555555555555'], selected: v1(SAMPLE_CUT.state)[0].source.ref }]
  LAYOUT.timelines[0].tracks[0].items[0].source.slot = 'slot_1'
  const HERMES = JSON.parse(JSON.stringify(LAYOUT)); HERMES.timelines[0].tracks[0].items[1].duration_frames = 24
  const fg = '#1f2328', primary = '#0053fd', seed = '#ffffff'
  const LIGHT = `:root{--theme-fg:${fg};--ui-base:${fg};--ui-accent:${primary};--dt-primary-solid:${primary};--dt-ring:${primary};--dt-primary-solid-foreground:#fcfcfc;--ui-bg-chrome:color-mix(in srgb,${seed} 92%,#f3f3f3);--ui-bg-sidebar:#f6f8fa;--ui-bg-secondary:color-mix(in srgb,${primary} 11%,color-mix(in srgb,${fg} 7%,transparent));--ui-bg-tertiary:color-mix(in srgb,${primary} 8%,color-mix(in srgb,${fg} 5%,transparent));--ui-text-primary:color-mix(in srgb,${fg} 94%,transparent);--ui-text-secondary:color-mix(in srgb,${fg} 74%,transparent);--ui-text-tertiary:color-mix(in srgb,${fg} 54%,transparent);--ui-text-quaternary:color-mix(in srgb,${fg} 36%,transparent);--ui-stroke-primary:color-mix(in srgb,${primary} 24%,color-mix(in srgb,${fg} 10%,transparent));--ui-stroke-secondary:color-mix(in srgb,${primary} 16%,color-mix(in srgb,${fg} 7%,transparent));--ui-stroke-tertiary:color-mix(in srgb,${primary} 10%,color-mix(in srgb,${fg} 5%,transparent));--ui-bg-elevated:#ffffff;--ui-bg-primary:#ffffff}`
  const theme = css => page.evaluate(c => { document.querySelectorAll('style[data-tl-theme]').forEach(e => e.remove()); if (c) { const st = document.createElement('style'); st.dataset.tlTheme = 'x'; st.textContent = c; document.head.appendChild(st) } }, css)
  const LSIZES = [{ width: 1600, height: 1000 }, { width: 1280, height: 800 }, { width: 1024, height: 768 }, { width: 496, height: 790 }]
  if (ITEMS.includes('3')) for (const [name, css, base] of [['dark', '', [23, 25, 27]], ['light', LIGHT, [255, 255, 255]]]) for (const vp of LSIZES) {
    const W = vp.width
    await boot(vp, { state: HERMES, revision: 2, by: 'hermes', label: 'Hermes: extend Take 2 by one beat', kept: { 1: LAYOUT }, labels: { 1: 'booth', 2: 'Hermes: extend Take 2 by one beat' } }); await theme(css); await page.waitForTimeout(300)
    await page.waitForSelector(TL + '[data-testid="tl-hermes"]', { timeout: 6000 }).catch(() => {})
    const g = await geo()
    await page.mouse.click(g.x + (STARTS[0] + 10 - g.start) * g.ppf, g.rows['track:V1'].mid); await page.waitForTimeout(200)
    const L = await page.evaluate(([s, base, floor]) => {
      const q = sel => document.querySelector(s + sel), box = e => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), b: Math.round(b.bottom), r: Math.round(b.right) } }
      const parse = c => { let m = c.match(/rgba?\(([^)]+)\)/); if (m) { const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
        m = c.match(/color\(srgb ([^)]+)\)/); if (m) { const p = m[1].split(/[ /]+/).filter(Boolean).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1] } return null }
      const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]))
      const contrast = el => { const layers = []; for (let n = el; n; n = n.parentElement) { const bg = parse(getComputedStyle(n).backgroundColor); if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break } }
        let b0 = base; for (const l of layers.reverse()) b0 = over(l, b0); const fgc = over(parse(getComputedStyle(el).color), b0); const a = lum(fgc), b = lum(b0); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100 }
      const scope = [q('[data-testid="tl-viewer"] .tlv-vhead'), q('[data-testid="tl-tools"]'), q('[data-testid="tl-hermes"]'), q('[data-testid="tl-inspector"]'), q('[data-testid="tl-clipstrip"]')].filter(Boolean)
      const texts = scope.flatMap(r => [...r.querySelectorAll('*')]).filter(e => e.getClientRects().length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
      const ctl = scope.flatMap(r => [...r.querySelectorAll('button,input')]).filter(e => e.getClientRects().length && !e.closest('.fw-num')).map(e => ({ t: e.getAttribute('aria-label') || e.textContent.trim(), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height), title: Boolean(e.title || e.closest('[title]') || (e.classList.contains('fw-sec-h') && e.hasAttribute('aria-expanded') && e.querySelector('.fw-sec-t') && e.querySelector('.fw-sec-t').textContent.trim())), r: parseFloat(getComputedStyle(e).borderTopLeftRadius), take: e.classList.contains('tli-take') }))
      return { vhead: box(q('.tlv-vhead')), monitor: box(q('[data-testid="tl-monitor"]')), bar: box(q('[data-testid="tl-bar"]')), tools: box(q('[data-testid="tl-tools"]')), hermes: box(q('[data-testid="tl-hermes"]')), tracks: box(q('[data-testid="tl-tracks"]')), insp: box(q('[data-testid="tl-inspector"]')), strip: box(q('[data-testid="tl-clipstrip"]')), tl: box(q('[data-testid="tl"]')),
        toolIds: [...document.querySelectorAll(s + '[data-testid="tl-tools"] [data-tool]')].map(b => b.dataset.tool), heads: [...document.querySelectorAll(s + '.tlv-head')].map(h => h.dataset.row),
        tabs: [...document.querySelectorAll(s + '[data-testid="tl-inspector"] [role="tab"]')].map(t => t.textContent), hbtn: [...document.querySelectorAll(s + '[data-testid="tl-hermes"] button')].map(b => b.textContent || b.getAttribute('aria-label')),
        title: [...document.querySelectorAll(s + '[data-testid="tl-insp-title"] > span')].map(e => e.textContent).join(' · '), takesV: (q('[data-testid="tl-insp-sec-takes"] .fw-sec-h .fw-sec-sum') || {}).textContent || '', takes: [...document.querySelectorAll(s + '[data-testid="tl-insp-takes"] button')].map(b => b.getAttribute('aria-pressed')), stripT: (q('[data-testid="tl-clipstrip"]') || {}).textContent || '',
        small: texts.filter(e => parseFloat(getComputedStyle(e).fontSize) < floor && !(e.classList.contains('fw-ins-meta') && e.parentElement.classList.contains('fw-ins-head') && parseFloat(getComputedStyle(e).fontSize) === 11)).map(e => e.textContent.slice(0, 16) + ' ' + getComputedStyle(e).fontSize), low: texts.map(e => ({ t: e.textContent.trim().slice(0, 16), c: contrast(e) })).filter(x => x.c < 4.5), minC: texts.length ? Math.min(...texts.map(contrast)) : 0, ctl }
    }, [TL, base, __typeFloor])
    const nh = await PL.noHScroll()
    // w33-design (DESIGN.md Shared components 1, approved): the page bar is the top row of the work column, then the viewer
    // head, monitor, transport, tool row (Undo / Redo moved from it into the bar), Hermes line, tracks.
    const order = Boolean(L.vhead && L.monitor && L.bar && L.tools && L.hermes && L.tracks) && L.bar.b <= L.vhead.y + 1 && L.vhead.b <= L.monitor.y + 1 && L.monitor.b <= L.tools.y + 1 && L.tools.b <= L.hermes.y + 1 && L.hermes.b <= L.tracks.y + 1
    const wideInsp = Boolean(L.tl) && L.tl.w + (L.insp ? L.insp.w : 0) >= 900
    PL.step(order && JSON.stringify(L.toolIds) === '["select","trim","blade","slip","slide","snap","linked","beats","fit-beats","zoom-out","zoom-in","zoom-fit"]' && JSON.stringify(L.heads) === (W === 496 ? '["ruler","markers","track:V1","music"]' : '["ruler","markers","track:V2","track:V1","clipsound","music"]') && L.hbtn.join('|') === 'Show change|Undo|Dismiss', `TLC ${W} ${name}: viewer head, monitor, readouts, ONE tool row (${L.toolIds.join(' ')}), the Hermes line (${L.hbtn.join(' · ')}), then the tracks ${L.heads.join(' ')} ${JSON.stringify({ vhead: L.vhead, monitor: L.monitor, bar: L.bar, tools: L.tools, hermes: L.hermes, tracks: L.tracks })}`)
    PL.step(wideInsp ? (Boolean(L.insp) && L.insp.w >= 260 && L.tabs.join('|') === 'Clip|Audio|History' && /^Take 1 · V1$/.test(L.title) && L.takesV === '1 of 3' && JSON.stringify(L.takes) === '["true","false","false"]' && !L.strip) : (!L.insp && Boolean(L.strip) && /^Take 1 · take 1 of 3 · 1 s 00 fSwap takeSound offDetails$/.test(L.stripT)), `TLC ${W} ${name}: ${wideInsp ? `inspector ${L.insp && L.insp.w} px on the right with ${L.tabs.join(' · ')}, "${L.title}", takes ${L.takesV} ${JSON.stringify(L.takes)}` : `clip strip "${L.stripT}"`}`)
    const badCtl = L.ctl.filter(c => c.h < 24 || c.w < 24 || !c.title || (c.r > 4 && !c.take) || (c.take && c.r !== 0))
    PL.step(!L.small.length && !L.low.length && !badCtl.length && nh.scroll && !nh.offenders.length, `TLC ${W} ${name}: every text >= ${__typeFloor} px at >= 4.5:1 (min ${L.minC}), ${L.ctl.length} controls >= 24 px with a title, radius <= 4 (take pictures 0), no horizontal scroll${L.small.length ? ' small ' + JSON.stringify(L.small) : ''}${L.low.length ? ' low ' + JSON.stringify(L.low.slice(0, 4)) : ''}${badCtl.length ? ' ctl ' + JSON.stringify(badCtl.slice(0, 4)) : ''}${nh.offenders.length ? ' scroll ' + JSON.stringify(nh.offenders.slice(0, 3)) : ''}`)
    await PL.shot(`timeline-cut-layout-${W}-${name}`)
    // p14-sam (HER-050): the Hermes line carries Hermes' own mark (the Nous Girl, this theme's variant, a decorative
    // img 14 px inside the line, before its text) instead of the letter H; the text's tooltip holds the whole text.
    const HM = await page.evaluate(s => { const l = document.querySelector(s + '[data-testid="tl-hermes"]'); const e = l && l.querySelector('.tlv-hmark'); const t = l && l.querySelector('[data-testid="tl-hermes-text"]'); if (!e) return null; const R = x => x.getBoundingClientRect(); const a = R(e), b = R(l), c = R(t); return { tag: e.tagName, variant: e.dataset.variant, hidden: e.getAttribute('aria-hidden'), loaded: e.complete && e.naturalWidth >= 36, w: a.width, h: a.height, inside: a.left >= b.left && a.right <= c.left && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5, text: t.textContent, title: t.title } }, TL)
    PL.step(Boolean(HM) && HM.tag === 'IMG' && HM.variant === name && HM.hidden === 'true' && HM.loaded && Math.abs(HM.w - 14) <= 0.5 && Math.abs(HM.h - 14) <= 0.5 && HM.inside && HM.title.split('\n')[0] === HM.text.split(': ')[0] && HM.title.includes('length 314 f → 326 f') && HM.title.includes('Take 12 starts'), `TLC ${W} ${name}: the Hermes line shows Hermes' mark (${name} variant, 14 px, before the text) and the text's tooltip holds the whole change ${JSON.stringify(HM)}`)
    if (name !== 'dark') continue
    // Show change selects what Hermes changed.
    await page.click(TL + '[data-testid="tl-hermes-show"]', { timeout: 2000 }).catch(() => {}); await page.waitForTimeout(200)
    const shown = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-selection"]').textContent, TL)
    // Hermes made Take 2 12 f longer: Take 2 and the 10 clips after it changed (describeChange), so 11 clips.
    PL.step(shown === '11 clips · 302 f', `TLC ${W}: Show change selects what Hermes changed ("${shown}")`)
    await focusTl(); await page.keyboard.press('Shift+Z'); await page.waitForTimeout(150)
    const g2 = await geo()
    await page.mouse.click(g2.x + (STARTS[0] + 10 - g2.start) * g2.ppf, g2.rows['track:V1'].mid); await page.waitForTimeout(150)
    // Inspector actions are agent verbs: Clip sound On (inspector) / Sound (strip) sends set_audio.
    const n0 = (await T()).applied
    // w16-cut (Tafel 4 D4.cutAudio): Clip sound lives in the Audio tab.
    if (wideInsp) await page.click(TL + '[data-testid="tl-insp-tab-audio"]')
    await page.click(TL + (wideInsp ? '[data-testid="tl-insp-sound"] [data-v="on"]' : '[data-testid="tl-strip-sound"]')); await settle()
    const a = await appliedSince(n0), t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'set_audio', clip: 'c_1', audio: 'on' }]) && v1(t.state)[0].audio === 'on', `TLC ${W}: ${wideInsp ? "the inspector's Clip sound On" : "the strip's Sound off"} sends set_audio on (the agent verb); Take 1's sound is ${v1(t.state)[0].audio}`)
    if (wideInsp && W === 1600) {
      await page.click(TL + '[data-testid="tl-insp-tab-history"]'); await page.waitForTimeout(400)
      const hist = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="tl-insp-history"] li')].map(l => l.dataset.by + ':' + l.querySelector('.tli-hl').textContent), TL)
      PL.step(hist.length >= 2 && hist.some(h => /^hermes:extend Take 2/.test(h)) && hist.some(h => /^artist:/.test(h)), `TLC ${W}: History lists you and Hermes ${JSON.stringify(hist)}`)
      // p14-sam (HER-050) + w14-scr (GEM-086/CUT-118, board D-1 Tafel 1 H1): Hermes' rows carry Hermes' mark (img titled
      // "Hermes", dark, 14 px), yours the user-round icon in the same 14 px box; no "You" word; the text starts at one x.
      const who = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="tl-insp-history"] li')].map(l => { const w = l.querySelector('.fw-hrow-who'), i = w.querySelector('img'), g = w.querySelector('svg'), r = (i || g).getBoundingClientRect(), row = l.getBoundingClientRect(); return { by: l.dataset.by, img: Boolean(i), svg: Boolean(g), variant: i ? i.dataset.variant : '', title: i ? i.getAttribute('title') : g.getAttribute('aria-label'), text: w.textContent, row: l.textContent, x: l.querySelector('.tli-hl').getBoundingClientRect().left, w: r.width, h: r.height, inside: r.top >= row.top - 0.5 && r.bottom <= row.bottom + 0.5 } }), TL)
      PL.step(who.some(x => x.by === 'hermes') && who.some(x => x.by === 'artist') && new Set(who.map(x => x.x.toFixed(2))).size === 1 && who.every(x => Math.abs(x.w - 14) <= 0.5 && Math.abs(x.h - 14) <= 0.5 && x.inside && !/(Hermes|You)/.test(x.row) && (x.by === 'hermes' ? x.img && x.variant === 'dark' && x.title === 'Hermes' && x.text === '' : !x.img && x.svg && x.title === 'You')), `TLC ${W}: History marks Hermes' rows with Hermes' mark, yours with the user icon (both 14 px), text at one x, no words ${JSON.stringify(who)}`)
      await PL.shot('timeline-cut-history-1600')
      await page.click(TL + '[data-testid="tl-insp-tab-clip"]')
    }
  }
  await theme('')
  PL.frame = null
  await page.setViewportSize({ width: 1600, height: 1000 })
  PL.step(PL.errors.length === 0, 'TLC: no page errors' + (PL.errors.length ? ': ' + PL.errors.slice(0, 2).join(' | ') : ''))
}
