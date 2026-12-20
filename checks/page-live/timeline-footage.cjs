'use strict'
// Film Suite page-live section TlFoot (run alone with --only TlFoot): the artist's own footage in the
// cut (lane fs-t4). Item 2: a file of the artist's folders has a real "Add to cut" in pick mode; the
// Timeline registers it (/projects/timeline/footage/add -> file:<sha256>, the path never enters the
// document) and places it with the agent's verbs; picks span Results and Your folders; a file drags
// onto V1. Item 3: a clip opened in pick mode plays in a source monitor (Space J K L , . I O Enter),
// and only IN-OUT goes in, appended or inserted at the playhead. Item 4: job tiles say why they cannot
// go in; no "Select…", no "Add folder…" once folders exist, one exit (Back to Cut), a picked
// counter, the banner says where it lands and how long a still is; after the add the Timeline bar
// states "Added N clips to V1 · Ctrl+Z undoes". Item 5 (replaced by lane w14-cut item 3, GEM-001 / Resolve): the monitor
// over nothing is black with no sentence (data-nothing="1"), the transport shows the timecode; the music lane header has lock / mute like V1 / V2 (mute = enabled:false).
// Op lists are pinned in checks/fixtures/timeline/footage-ops/*.json and replayed through the
// agent tool by tests/backend/test_timeline_footage.py (P12).
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] ', MD = '[data-testid="film-suite-media"] ', LB = '[data-testid="lightbox"] '
  const ROOT = path.join(__dirname, '..', '..')
  const FIX = path.join(__dirname, '..', 'fixtures', 'timeline')
  const RECORD = process.env.TL_RECORD === '1'
  const PROJECT = { project_id: 'prj_' + '7'.repeat(32), name: 'Night Drive', revision: 1, shoot: { revision: 1, state: {} } }
  const HEX = 'studio:' + 'a1b2c3d4'.repeat(4)
  const VIDEO = 'D:/footage/street walk.mp4', STILL = 'D:/footage/title card 2.png'
  // The fake registration answers what the backend answers for these two files (probe facts).
  const REF = { [VIDEO]: 'file:' + '5e'.repeat(32), [STILL]: 'file:' + '7c'.repeat(32) }
  const FACTS = { [VIDEO]: { kind: 'video', frames: 120, rate: { num: 24, den: 1 }, width: 320, height: 180, has_audio: false, codec: 'vp8', vfr: false },
    [STILL]: { kind: 'still', frames: null, rate: null, width: 800, height: 600, has_audio: false, codec: 'png', vfr: false } }
  const TAKE_INFO = { media_info: { frames: 48, width: 1280, height: 704, has_audio: true }, source_rate: { num: 24, den: 1 } }
  const EMPTY = { active: 'tl_1', slots: [], timelines: [{ id: 'tl_1', name: 'Cut 1', rate: { num: 24, den: 1 }, format: { width: 1280, height: 704, fit: 'fit' }, start_tc_frame: 86400, transitions: [], markers: [],
    tracks: [{ id: 'V1', kind: 'video', role: 'storyline', enabled: true, locked: false, items: [] }, { id: 'V2', kind: 'video', role: 'overlay', enabled: true, locked: false, items: [] }, { id: 'M1', kind: 'music', enabled: true, locked: false, music: null }] }] }
  const canon = v => JSON.stringify(sort(v))
  function sort(v) { if (Array.isArray(v)) return v.map(sort); if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])); return v }
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && url === '/projects/timeline/footage/add') {
        T.footCalls.push(JSON.parse(JSON.stringify(body)))
        const footage = [], errors = []
        ;(body.paths || []).forEach((p, index) => {
          const ref = window.__footRef[p], f = window.__footFacts[p]
          if (!ref) { errors.push({ index, code: 'outside_roots', message: 'The file is outside the project\'s folders.' }); return }
          T.resolve[ref] = { media_info: { frames: f.frames, width: f.width, height: f.height, has_audio: f.has_audio }, source_rate: f.rate }
          footage.push({ ref, name: p.split('/').pop(), ...f, duration_seconds: f.frames ? f.frames * f.rate.den / f.rate.num : null })
        })
        return { footage, errors }
      }
      if (T && url.startsWith('/projects/timeline/')) {
        T.calls.push({ url, body: JSON.parse(JSON.stringify(body)) })
        if (url === '/projects/timeline/read') return T.state ? { exists: true, revision: T.revision, updated_at: '2026-10-20T12:00:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: [] } : { exists: false, revision: 0, updated_at: null, label: '', by: 'artist', state: null, sources: [] }
        if (url === '/projects/timeline/revisions') { const kept = T.kept && T.kept[body.revision]; return kept ? { exists: true, revision: body.revision, updated_at: '2026-10-20T11:00:00Z', label: '', by: 'artist', state: kept } : { error: { code: 'revision_unknown', message: 'not kept', retryable: false, next: '' } } }
        if (url === '/projects/timeline/write') {
          if (body.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'the timeline is at revision ' + T.revision } }
          T.kept = T.kept || {}; T.kept[T.revision] = T.state; T.revision += 1; T.state = body.state; T.by = body.by; T.label = body.label; T.writes.push(JSON.parse(JSON.stringify(body)))
          return { revision: T.revision, updated_at: '2026-10-20T12:00:00Z', created: [], removed: [], changed: [] }
        }
        if (url === '/projects/timeline/apply') { if (!T.state) T.state = window.__tlEmpty; return window.__tlApply(T, body) }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
  }
  const boot = async (vp, state) => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = true
    await PL.install('full', { before: [INJECT, FAKE] })
    await page.evaluate(([state, empty, refs, facts, hex, takeInfo]) => {
      window.__tlEmpty = empty; window.__footRef = refs; window.__footFacts = facts
      window.__tl = { calls: [], footCalls: [], writes: [], revision: state ? 1 : 0, state, kept: {}, applied: [], resolve: { [hex]: takeInfo } }
      const now = Date.now() / 1000
      window.__fake.feedExtra = [{ kind: 'video', module: 'shoot', item_id: hex, label: 'Rain on the bus window', prompt: 'Rain on the bus window', settings: { duration_seconds: 2, seed: 9, fps: 24 }, target_id: 'comfy-wan-t2v', finished_at: now - 20, has_file: true, kept: false, kept_name: null, kept_at: null }]
      window.__fake.extraJobs = [
        { module: 'shoot', job_id: 'studio:job-running', state: 'running', raw_state: 'running', label: 'Harbour at dusk', created_at: now - 60, started_at: now - 50, finished_at: null, error: null },
        { module: 'shoot', job_id: 'studio:job-queued', state: 'queued', raw_state: 'queued', label: 'Night tram', created_at: now - 30, started_at: null, finished_at: null, error: null },
        { module: 'shoot', job_id: 'studio:job-failed', state: 'failed', raw_state: 'failed', label: 'Rooftop run', created_at: now - 900, started_at: now - 880, finished_at: now - 700, error: 'ComfyUI: out of VRAM at frame 61' }]
      window.__fake.mediaFiles = { 'D:/footage': [{ path: 'D:/footage/street walk.mp4', name: 'street walk.mp4', kind: 'video', bytes: 3 * 1048576, modified: now - 10, duration: 5, fps: 24, frame_count: 120, stream_count: 1 }, { path: 'D:/footage/title card 2.png', name: 'title card 2.png', kind: 'image', bytes: 20000, modified: now - 20 }] }
      window.__pickNext = 'D:/footage'
      window.hermesDesktop = Object.assign(window.hermesDesktop || {}, { selectPaths: async () => [window.__pickNext], readFileDataUrl: async () => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' })
    }, [state, EMPTY, REF, FACTS, HEX, TAKE_INFO])
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 921 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"], ' + TL + '[data-testid="tl"][data-state="empty"]', { timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(500)
  }
  const T = () => page.evaluate(() => { const t = window.__tl; return { revision: t.revision, state: t.state, applied: t.applied.length, foot: t.footCalls.length, writes: t.writes.length } })
  const v1 = st => (st ? st.timelines[0].tracks[0].items : [])
  const screen = () => page.evaluate(() => document.querySelector('[data-testid="film-suite-page"]').dataset.screen)
  const settle = async () => {
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="tl"]'); return e && e.dataset.revision === String(window.__tl.revision) && !e.dataset.busy }, TL, { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(200)
  }
  const once = async fn => { const n = (await T()).applied; await fn(); await page.waitForFunction(n => window.__tl.applied.length > n, n, { timeout: 5000 }).catch(() => {}); await settle(); return page.evaluate(n => window.__tl.applied.slice(n), n) }
  const pin = (name, ops, after, before) => {
    const file = path.join(FIX, 'footage-ops', name + '.json')
    const resolve = {}
    for (const o of ops || []) { const ref = o.clip && o.clip.source.ref; const p = Object.keys(REF).find(k => REF[k] === ref); if (p) resolve[ref] = { ...FACTS[p], name: p.split('/').pop() }; else if (ref === HEX) resolve[ref] = TAKE_INFO }
    if (RECORD) fs.writeFileSync(file, JSON.stringify({ name, before: 'inline', before_state: before, resolve, ops, after }, null, 1) + '\n')
    const pinned = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
    return Boolean(pinned) && canon(pinned.ops) === canon(ops) && canon(pinned.after) === canon(after) && canon(pinned.before_state) === canon(before)
  }
  const R = sel => page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), text: e.textContent, title: e.title || '', off: e.getAttribute('aria-disabled') === 'true', font: parseFloat(cs.fontSize), radius: parseFloat(cs.borderTopLeftRadius), shown: r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden' } }, sel)
  const openFiles = async () => {
    // Pick mode from the empty editor or the bar's "+", then the folder (Add folder… only while there is none).
    // Lane w14-cut item 4: pick mode is the head's + on the empty cut too (V1's primary shows the Media column in Cut).
    await page.click(TL + '[data-testid="tl-add-media"]')
    await page.waitForTimeout(500)
    // w36-media: the folder is the sidebar's row (at 496 an option of the place select; Add folder… there too).
    if (await page.locator(MD + '[data-testid="media-bins"]').count()) {
      if (await page.locator(MD + '[data-testid="media-add-folder"]').count() && !(await page.locator(MD + '[data-testid="media-source-files"]').count())) { await page.click(MD + '[data-testid="media-add-folder"]'); await page.waitForSelector(MD + '[data-testid="media-source-files"]', { timeout: 4000 }).catch(() => {}) }
      if (await page.locator(MD + '[data-testid="media-source-files"]').count()) await page.click(MD + '[data-testid="media-source-files"]')
    } else {
      const SEL = MD + 'select[data-testid="media-lib-bin"]'
      const opt = () => page.evaluate(q => { const o = [...((document.querySelector(q) || {}).options || [])].find(x => x.value.startsWith('folder:')); return o ? o.value : null }, SEL)
      if (!(await opt()) && await page.locator(SEL + ' option[value="+folder"]').count()) { await page.selectOption(SEL, '+folder'); await page.waitForFunction(q => [...document.querySelector(q).options].some(x => x.value.startsWith('folder:')), SEL, { timeout: 4000 }).catch(() => {}) }
      const v = await opt(); if (v) await page.selectOption(SEL, v)
    }
    await page.waitForTimeout(200)
    if (await page.locator(MD + '[data-testid="media-show-files"]').count()) await page.click(MD + '[data-testid="media-show-files"]')
    await page.waitForSelector(MD + '[data-testid="media-file-tile"]', { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(300)
  }
  const fileCell = (p, testid = 'media-file-add-cut') => `${MD}[data-testid="media-file-tile"][data-id="${p}"]`
  const fileBtn = p => page.evaluate(([s, p]) => { const t = [...document.querySelectorAll(s + '[data-testid="media-file-tile"]')].find(x => x.dataset.id === p); const b = t && t.closest('li').querySelector('[data-testid="media-file-add-cut"]'); if (!b) return null; const r = b.getBoundingClientRect(), cs = getComputedStyle(b); return { text: b.textContent, off: b.getAttribute('aria-disabled') === 'true', title: b.title, h: Math.round(r.height), font: parseFloat(cs.fontSize), radius: parseFloat(cs.borderTopLeftRadius), drag: t.getAttribute('draggable') } }, [MD, p])
  const clickFile = p => page.evaluate(([s, p]) => { const t = [...document.querySelectorAll(s + '[data-testid="media-file-tile"]')].find(x => x.dataset.id === p); t.closest('li').querySelector('[data-testid="media-file-add-cut"]').click() }, [MD, p])
  const SIZES = [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]

  for (const vp of SIZES) {
    const W = vp.width
    // --- 5a: the empty monitor says why it is black. ---
    await boot(vp, EMPTY)
    const nothing = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="tl-monitor"]'); if (!m) return null; return { flag: m.dataset.nothing || '', text: m.innerText.trim(), sentence: Boolean(document.querySelector(s + '[data-testid="tl-monitor-nothing"]')), tc: (document.querySelector(s + '[data-testid="tl-tc"]') || {}).textContent || '' } }, TL)
    PL.step(nothing && nothing.flag === '1' && !nothing.sentence && !/No clip|playhead/.test(nothing.text) && /^\d\d:\d\d:\d\d:\d\d$/.test(nothing.tc), `TLF ${W}: the black monitor over nothing carries no sentence (GEM-001, Resolve: black + timecode) and says so in data-nothing (${JSON.stringify(nothing)})`)

    // --- 4: pick mode chrome; 2: the folder file's real Add to cut. ---
    await openFiles()
    const chrome = await page.evaluate(s => {
      const q = x => document.querySelector(s + x), vis = e => Boolean(e && e.getClientRects().length)
      const back = q('[data-testid="media-back"]'), r = back && back.getBoundingClientRect(), chev = Boolean(back && back.querySelector('svg.fw-ic path'))
      return { where: (q('[data-testid="media-cutwhere"]') || {}).textContent || '', select: vis(q('[data-testid="media-select"]')), addFolder: vis(q('[data-testid="media-add-folder"]')), cancel: vis(q('[data-testid="media-cut-cancel"]')),
        back: back ? { text: back.textContent.trim(), chev, h: Math.round(r.height), w: Math.round(r.width) } : null, files: document.querySelectorAll(s + '[data-testid="media-file-tile"]').length }
    }, MD)
    PL.step(chrome.where === 'Adds at the end of the picture track (V1) · a picture lands 3 s long' && !chrome.select && !chrome.addFolder && !chrome.cancel && chrome.back && chrome.back.text === 'Back to Cut' && chrome.back.chev /* R2: the bar names Timeline "Cut" (was Back to Timeline); w39-p2-wins d7259947: the typed ‹ is the chev-l svg glyph, so the text is "Back to Cut" and the glyph is pinned */ && chrome.back.h >= 24 && chrome.files === 2,
      `TLF ${W}: pick mode says where it lands and how long a still lands, has one exit (‹ Back to Cut, chev-l glyph, ${chrome.back && chrome.back.w + 'x' + chrome.back.h}) and no Select… / Add folder… / Cancel ${JSON.stringify(chrome)}`)
    const vb = await fileBtn(VIDEO), sb = await fileBtn(STILL)
    PL.step([vb, sb].every(b => b && b.text === 'Add to cut' && !b.off && b.title === 'Add to cut: append at the end of V1' && b.h >= 24 && b.font >= __typeFloor && b.radius >= 2 && b.radius <= 4 && b.drag === 'true'),
      `TLF ${W}: every file of your folders has an enabled "Add to cut" (title says where) and drags ${JSON.stringify({ vb, sb })}`)
    await PL.shot(`t4-pick-folder-files-${W}`)
    let a = await once(() => clickFile(VIDEO))
    let t = await T()
    const foot = await page.evaluate(() => window.__tl.footCalls.slice(-1)[0])
    const note = await R(TL + '[data-testid="tl-edit-note"]')
    PL.step((await screen()) === 'module' && foot && canon(foot.paths) === canon([VIDEO]) && foot.project_ref.project_id === PROJECT.project_id && a.length === 1 && a[0].by === 'artist'
      && canon(a[0].ops) === canon([{ op: 'append', clip: { source: { kind: 'media', ref: REF[VIDEO] }, label: 'street walk.mp4' }, track: 'V1' }]) && v1(t.state).length === 1 && v1(t.state)[0].duration_frames === 120 && !JSON.stringify(t.state).includes('D:/footage'),
      `TLF ${W}: Add to cut on a folder file registers it (footage/add with its path), then ONE append of file:<sha256> on V1; no path in the cut (${JSON.stringify(a.map(x => x.ops))})`)
    PL.step(note && note.text === 'Added 1 clip to V1 · Ctrl+Z undoes' && note.shown && !(await page.locator(TL + '[data-testid="tl-edit-note"] button:has-text("Undo")').count()), `TLF ${W}: after the add the Timeline bar states "${note && note.text}" (a statement, no Undo button)`)
    const after = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="tl-monitor"]'); return Boolean(m) && !m.dataset.nothing && !document.querySelector(s + '[data-testid="tl-monitor-nothing"]') }, TL)
    PL.step(after, `TLF ${W}: with a clip under the playhead the monitor is no longer marked empty (data-nothing gone)`)
    await PL.shot(`t4-after-footage-${W}`)
    if (W === 1600) PL.step(pin('footage-append', a[0] && a[0].ops, t.state, EMPTY), 'TLF: the folder-file append equals the pinned agent-parity fixture footage-ops/footage-append.json')

    // --- 5b: the music lane header has lock / mute like V1 / V2. ---
    const togs = await page.evaluate(s => ['tl-locked-M1', 'tl-enabled-M1', 'tl-locked-V1', 'tl-enabled-V1'].map(id => { const b = document.querySelector(s + `[data-testid="${id}"]`); if (!b) return null; const r = b.getBoundingClientRect(), h = b.closest('.tlv-head'), t = h && h.querySelector('.tlv-head-t'); return { id, h: Math.round(r.height), w: Math.round(r.width), title: b.title, row: h ? h.dataset.row : '', label: t ? t.textContent : '', whole: Boolean(t && t.scrollWidth <= t.clientWidth + 1) } }), TL)
    const w0 = (await T()).writes
    await page.click(TL + '[data-testid="tl-enabled-M1"]'); await settle()
    t = await T()
    const muted = t.state.timelines[0].tracks.find(x => x.id === 'M1')
    PL.step(togs.every(Boolean) && togs[0].row === 'music' && togs[1].row === 'music' && togs.slice(0, 2).every(b => b.h >= 24 && b.w >= 24) && togs[1].title === 'Mute the music (M1) in the monitor and the film' && togs[0].label === 'Music' && togs.every(b => b.whole) && t.writes === w0 + 1 && muted.enabled === false && muted.locked === false,
      `TLF ${W}: the music lane header has lock and mute like V1 / V2; mute writes enabled:false (${JSON.stringify(togs)})`)
    await page.keyboard.press('Control+z'); await settle()
    if (W !== 1600) continue

    // --- 4: running / waiting / failed tiles say why they cannot go in. ---
    await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(500)
    if (await page.locator(MD + '[data-testid="media-bin"][data-bin="all"]').count()) await page.click(MD + '[data-testid="media-bin"][data-bin="all"]') // w36-media: the All bin (was the Results switch)
    await page.waitForSelector(MD + '[data-testid="media-job-tile"]', { timeout: 6000 }).catch(() => {})
    await page.waitForTimeout(300)
    const jobs = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="media-job-tile"]')].map(tile => { const b = tile.closest('li').querySelector('[data-testid="media-job-add-cut"]'); if (b) b.focus(); const w = b && b.parentElement.querySelector('[data-testid="media-job-add-cut-why"]'); return { state: tile.dataset.state, off: b ? b.getAttribute('aria-disabled') : null, title: b ? b.title : '', why: w ? w.textContent : '', h: b ? Math.round(b.getBoundingClientRect().height) : 0 } }), MD)
    const want = { running: 'Still running', queued: 'Waiting', failed: 'Failed — nothing to add' }
    const n0 = (await T()).applied
    await page.evaluate(s => document.querySelectorAll(s + '[data-testid="media-job-add-cut"]').forEach(b => b.click()), MD); await page.waitForTimeout(300)
    // The harness feed has its own running job besides the three added here: one of each state at least.
    PL.step(['running', 'queued', 'failed'].every(st => jobs.some(j => j.state === st)) && jobs.every(j => j.off === 'true' && j.title === want[j.state] && j.why === want[j.state] && j.h >= 24) && (await T()).applied === n0 && (await screen()) === 'media', `TLF: running / waiting / failed tiles show a disabled "Add to cut" with the reason; clicking adds nothing ${JSON.stringify(jobs)}`)
    await PL.shot('t4-pick-jobs-1600')

    // --- 2 + 4: one way to pick several, across Results and Your folders; counter; one add. ---
    await page.click(MD + `[data-testid="media-tile"][data-id="${HEX}"]`, { modifiers: ['Control'] }); await page.waitForTimeout(100)
    await page.click(MD + '[data-testid="media-source-files"]'); await page.waitForTimeout(300)
    await page.click(fileCell(STILL), { modifiers: ['Control'] }); await page.waitForTimeout(100)
    await page.click(fileCell(VIDEO), { modifiers: ['Control'] }); await page.waitForTimeout(150)
    const count = await R(MD + '[data-testid="media-cut-count"]'), addN = await R(MD + '[data-testid="media-add-cut-selection"]')
    const selbar = await page.locator(MD + '[data-testid="media-selbar"]').count()
    await PL.shot('t4-pick-several-1600')
    const before = (await T()).state
    a = await once(() => page.click(MD + '[data-testid="media-add-cut-selection"]'))
    t = await T()
    const foot2 = await page.evaluate(() => window.__tl.footCalls.slice(-1)[0])
    const note2 = await R(TL + '[data-testid="tl-edit-note"]')
    PL.step(count && count.text === '3 picked · 1 in All media' /* w36-media: the place is All media (was Results) */ && addN && addN.text === 'Add 3 to cut' && selbar === 0 && foot2 && canon(foot2.paths) === canon([STILL, VIDEO]) && a.length === 1
      && a[0].ops.map(o => o.op + ':' + o.clip.source.kind + ':' + o.clip.source.ref).join(',') === `append:take:${HEX},append:media:${REF[STILL]},append:media:${REF[VIDEO]}` && a[0].ops[1].clip.duration_frames === 72
      && note2 && note2.text === 'Added 3 clips to V1 · Ctrl+Z undoes',
      `TLF: Ctrl+click picks a take and two files across Results and Your folders ("${count && count.text}", "${addN && addN.text}", no second selection bar); one footage/add, ONE apply in the order picked, the still 3 s; "${note2 && note2.text}"`)
    PL.step(pin('footage-mixed', a[0] && a[0].ops, t.state, before), 'TLF: the mixed take + footage add equals the pinned agent-parity fixture footage-ops/footage-mixed.json')
    await page.keyboard.press('Control+z'); await settle()

    // --- 2: drag a folder file onto V1 (registered on drop, inserted at the nearest edit point). ---
    await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(400)
    await page.click(MD + '[data-testid="media-source-files"]'); await page.waitForTimeout(300)
    const payload = await page.evaluate(([s, p]) => { const t = [...document.querySelectorAll(s + '[data-testid="media-file-tile"]')].find(x => x.dataset.id === p), dt = new DataTransfer(); t.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); return dt.getData('application/x-fs-footage') }, [MD, STILL])
    await page.click(MD + '[data-testid="media-back"]'); await page.waitForTimeout(400)
    const geo = await page.evaluate(s => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), r = l.getBoundingClientRect(); let y = r.top; const rows = {}; for (const e of document.querySelectorAll(s + '.tlv-head')) { const hh = e.getBoundingClientRect().height; rows[e.dataset.row] = y + hh / 2; y += hh } return { x: r.left, ppf: Number(l.dataset.ppf), start: Number(l.dataset.start), v1: rows['track:V1'] } }, TL)
    const dnd = (type, f) => page.evaluate(([s, type, cx, cy, data]) => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), dt = new DataTransfer(); dt.setData('application/x-fs-footage', data); l.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: cx, clientY: cy, dataTransfer: dt })) }, [TL, type, geo.x + (f - geo.start) * geo.ppf + 0.5, geo.v1, payload])
    await dnd('dragover', 2)
    const hl = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-lanes"]').dataset.drop, TL)
    const beforeDrop = (await T()).state
    a = await once(() => dnd('drop', 2))
    t = await T()
    PL.step(JSON.parse(payload || '{}').path === STILL && !(await screen() !== 'module') && hl === '1' && a.length === 1 && canon(a[0].ops) === canon([{ op: 'insert', clip: { source: { kind: 'media', ref: REF[STILL] }, label: 'title card 2.png', duration_frames: 72 }, at_frame: 0, track: 'V1' }]) && v1(t.state)[0].source.ref === REF[STILL],
      `TLF: a folder file dragged onto V1 is registered and inserted at the nearest edit point (highlight ${hl}) ${JSON.stringify(a.map(x => x.ops))}`)
    void beforeDrop
    await page.keyboard.press('Control+z'); await settle()

    const SRCV = TL + '[data-testid="tl-source"] '
    // --- 3: the source monitor. Playhead inside the cut (frame 10): IN 10 .. OUT 30, Insert at playhead. ---
    await page.evaluate(() => document.querySelector('[data-slot="timeline"] [data-testid="tl-frame"]').__timelineEngine.seek(10)); await page.waitForTimeout(150)
    await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(400)
    await page.click(MD + '[data-testid="media-source-files"]'); await page.waitForTimeout(300)
    // Lane w11-cut M-100: on Cut a folder clip opens on the Cut viewer's Source side (registered first), not the lightbox.
    await page.dblclick(fileCell(VIDEO))
    await page.waitForSelector(SRCV + '[data-testid="src-monitor"]', { timeout: 5000 }).catch(() => {})
    await page.waitForFunction(s => { const v = document.querySelector(s + '[data-testid="src-monitor"] video'); return v && v.readyState >= 1 }, SRCV, { timeout: 6000 }).catch(() => {})
    await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
    const mon = sel => page.evaluate(s => { const m = document.querySelector(s); return m ? { frame: Number(m.dataset.frame), in: m.dataset.in, out: m.dataset.out, frames: Number(m.dataset.frames) } : null }, SRCV + '[data-testid="src-monitor"]')
    for (let i = 0; i < 10; i++) await page.keyboard.press('.')
    await page.keyboard.press('i')
    for (let i = 0; i < 20; i++) await page.keyboard.press('.')
    await page.keyboard.press('o')
    await page.waitForTimeout(150)
    const m1 = await mon()
    const len = await R(SRCV + '[data-testid="src-monitor-len"]'), addBtn = await R(SRCV + '[data-testid="lb-add-cut"]'), range = await R(SRCV + '[data-testid="src-monitor-range"]')
    const ctl = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="src-monitor"] button')].map(b => { const r = b.getBoundingClientRect(); return { id: b.dataset.testid || b.dataset.where, h: Math.round(r.height), w: Math.round(r.width), font: parseFloat(getComputedStyle(b).fontSize), title: b.title } }), SRCV)
    const whereSeg = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="src-where"] button')].map(b => ({ where: b.dataset.where, on: b.getAttribute('aria-pressed') })), SRCV)
    PL.step(m1 && m1.frames === 120 && m1.in === '10' && m1.out === '30' && len && len.text === 'IN–OUT 21 f · 00:00:00:21' && range && range.w > 0 && addBtn && addBtn.text === 'Add IN–OUT to cut' && /21 frames/.test(addBtn.title),
      `TLF: the source monitor steps frames with , . and sets IN / OUT with I / O; it shows the IN–OUT length (${JSON.stringify(m1)} "${len && len.text}", "${addBtn && addBtn.text}")`)
    PL.step(ctl.length >= 7 && ctl.every(b => b.h >= 24 && b.font >= __typeFloor && b.title) && canon(whereSeg) === canon([{ where: 'playhead', on: 'true' }, { where: 'end', on: 'false' }]) && ctl.some(b => /\(Space or L\)/.test(b.title)) && ctl.some(b => /\(I\)/.test(b.title)),
      `TLF: every monitor control is >= 24 px with its key in the title; "Insert at playhead" / "Append" choice (playhead inside the cut) ${JSON.stringify({ ctl, whereSeg })}`)
    await PL.shot('t4-source-monitor-1600')
    // fs-inout (E17): the monitor's IN-OUT is the shared sign (was a 2 px-bordered accent bar): tint, dimmed outside, two 12 px
    // grab areas with the |◀ / ▶| cursors; dragging OUT shows "OUT 0:01.292 · 0.875 s" and moves OUT by whole frames.
    const sm = () => page.evaluate(s => { const q = x => document.querySelector(s + x), R = e => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height } }
      const io = q('[data-testid="src-monitor-io"]'), gi = q('[data-testid="src-monitor-io-in"]'), go = q('[data-testid="src-monitor-io-out"]')
      return { state: io && io.dataset.state, start: io && io.dataset.start, end: io && io.dataset.end, band: R(q('[data-testid="src-monitor-range"]')), dimL: R(q('[data-testid="src-monitor-io-dim-l"]')), gi: R(gi), go: R(go), scrub: R(q('[data-testid="src-monitor-scrub"]')),
        ci: gi && getComputedStyle(gi).cursor, co: go && getComputedStyle(go).cursor, border: getComputedStyle(q('[data-testid="src-monitor-range"]')).borderLeftWidth, cls: io && io.className } }, SRCV)
    const s1 = await sm()
    PL.step(s1.gi && s1.go && s1.state === 'range' && s1.start === (10 / 24).toFixed(3) && s1.end === (31 / 24).toFixed(3) && /\bio\b/.test(s1.cls) && s1.border === '0px' && s1.dimL && s1.dimL.w > 0 && Math.round(s1.gi.w) === 12 && Math.round(s1.go.w) === 12 && /^image-set\(.* 8 12, ew-resize$/.test(s1.ci) && /^image-set\(.* 16 12, ew-resize$/.test(s1.co),
      `fs-inout: the source monitor's IN 10 / OUT 30 is the shared sign (${s1.state}, ${s1.start}-${s1.end} s, band ${s1.band && Math.round(s1.band.w)} px, dim left ${s1.dimL && Math.round(s1.dimL.w)} px, grabs ${s1.gi && Math.round(s1.gi.w)}/${s1.go && Math.round(s1.go.w)} px, |◀ ▶| cursors, no bordered bar)`)
    if (s1.go) { const x = s1.go.l + s1.go.w / 2, y = s1.scrub.t + s1.scrub.h / 2
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 2, y, { steps: 2 }); await page.mouse.move(x - (s1.scrub.w / 120) * 9, y, { steps: 4 })
      const tip = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="src-monitor-io-tip"]'); return t ? t.textContent : null }, SRCV)
      await page.mouse.up(); await page.waitForTimeout(150)
      const m2 = await mon()
      PL.step(m2.in === '10' && Number(m2.out) >= 20 && Number(m2.out) <= 22 && tip === `OUT ${'0:0' + ((Number(m2.out) + 1) / 24).toFixed(3)} · ${((Number(m2.out) + 1 - 10) / 24).toFixed(3)} s`,
        `fs-inout: dragging the monitor's OUT edge moves OUT by whole frames (30 -> ${m2.out}) with the tooltip "${tip}"`)
      // O at the current frame (30) puts OUT back, so the add below is unchanged.
      await page.keyboard.press('o'); await page.waitForTimeout(100)
      PL.step((await mon()).out === '30', 'fs-inout: O puts the monitor OUT back at the current frame (30)') }
    const beforeMon = (await T()).state
    a = await once(() => page.keyboard.press('Enter'))
    t = await T()
    PL.step(a.length === 1 && canon(a[0].ops) === canon([{ op: 'insert', clip: { source: { kind: 'media', ref: REF[VIDEO] }, label: 'street walk.mp4', source_in_frame: 10, duration_frames: 21 }, at_frame: 10, track: 'V1' }]) && v1(t.state)[1].source_in_frame === 10 && v1(t.state)[1].duration_frames === 21 && (await page.locator(SRCV + '[data-testid="src-monitor"]').count()) === 0 && (await page.locator(LB).count()) === 0,
      `TLF: Enter adds only IN–OUT (source 10..30 = 21 f) at the playhead 01:00:00:10 ${JSON.stringify(a.map(x => x.ops))}`)
    PL.step(pin('footage-in-out', a[0] && a[0].ops, t.state, beforeMon), 'TLF: the source-monitor IN–OUT insert equals the pinned agent-parity fixture footage-ops/footage-in-out.json')
    await page.keyboard.press('Control+z'); await settle()
    // J K L: L plays, K pauses (the NLE meaning in the monitor), Space toggles; "Append" sends append.
    await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(400)
    await page.click(MD + '[data-testid="media-source-files"]'); await page.waitForTimeout(300)
    await page.dblclick(fileCell(VIDEO))
    await page.waitForFunction(() => { const v = document.querySelector('[data-slot="timeline"] [data-testid="tl-source"] [data-testid="src-monitor"] video'); return v && v.readyState >= 2 }, null, { timeout: 6000 }).catch(() => {})
    await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
    await page.keyboard.press('l'); await page.waitForTimeout(500)
    const playing = await page.evaluate(() => { const v = document.querySelector('[data-slot="timeline"] [data-testid="tl-source"] [data-testid="src-monitor"] video'); return { paused: v.paused, t: v.currentTime } })
    await page.keyboard.press('k'); await page.waitForTimeout(150)
    const paused = await page.evaluate(() => document.querySelector('[data-slot="timeline"] [data-testid="tl-source"] [data-testid="src-monitor"] video').paused)
    await page.click(SRCV + '[data-testid="src-where"] [data-where="end"]')
    // Lane w11-cut M-100: the Source side names its keys in the control tooltips (no hint paragraph, BRIEF §4).
    const keys = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="src-monitor"] button')].map(b => b.title).join(' | '), SRCV)
    a = await once(() => page.click(SRCV + '[data-testid="lb-add-cut"]'))
    t = await T()
    PL.step(!playing.paused && playing.t > 0.1 && paused && /\(Space or L\)/.test(keys) && /IN at this frame \(I\)/.test(keys) && /OUT at this frame \(O\)/.test(keys) && a.length === 1 && a[0].ops[0].op === 'append' && !('source_in_frame' in a[0].ops[0].clip),
      `TLF: L plays (${playing.t.toFixed(2)} s), K pauses; without IN / OUT "Append" adds the whole clip at the end (${JSON.stringify(a.map(x => x.ops))}); keys "${keys}"`)
    await page.keyboard.press('Control+z'); await settle()
    // A Shoot take opens in the same monitor in pick mode.
    await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(400)
    if (await page.locator(MD + '[data-testid="media-bin"][data-bin="all"]').count()) await page.click(MD + '[data-testid="media-bin"][data-bin="all"]') // w36-media: the All bin
    await page.waitForTimeout(200)
    await page.dblclick(MD + `[data-testid="media-tile"][data-id="${HEX}"]`)
    await page.waitForSelector(LB + '[data-testid="src-monitor"]', { timeout: 5000 }).catch(() => {})
    const takeMon = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="src-monitor"]'), b = document.querySelector(s + '[data-testid="lb-add-cut"]'); return { mon: Boolean(m), add: b ? b.dataset.ref : '' } }, LB)
    PL.step(takeMon.mon && takeMon.add === HEX, `TLF: a Shoot take opens in the same source monitor in pick mode ${JSON.stringify(takeMon)}`)
    await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  }

  // --- 1: the Deliver sheet says how a phone (VFR) clip is handed over (resolver facts: footage.vfr). ---
  {
    const PH = 'file:' + '9a'.repeat(32)
    const VFR_CUT = JSON.parse(JSON.stringify(EMPTY))
    VFR_CUT.timelines[0].tracks[0].items = [{ id: 'c_1', type: 'clip', duration_frames: 45, source: { kind: 'media', ref: PH }, source_in_frame: 0, source_rate: { num: 24000, den: 1001 }, media_info: { frames: 45, width: 640, height: 352, has_audio: false }, audio: 'off', enabled: true, label: 'Phone', note: '', anchors: { in: null, out: null } }]
    await boot({ width: 1600, height: 1000 }, VFR_CUT)
    await page.evaluate(ph => { const base = window.fakeRest; window.fakeRest = async (url, opts = {}) => { const out = await base(url, opts); if (url === '/projects/timeline/read' && out && out.state) out.sources = [{ ref: ph, kind: 'media', status: 'online', reason: null, media_info: { frames: 45, width: 640, height: 352, has_audio: false }, source_rate: { num: 24000, den: 1001 }, footage: { name: 'phone.mp4', codec: 'h264', vfr: true } }]; return out } }, PH)
    await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="tl"]'); t.focus() }, TL)
    await page.waitForTimeout(4500)
    // Deliver page (lane w3-deliver): the phone clip is named by Check before render, the backend's
    // /projects/timeline/export/check (variable_rate, export_check.py; faked here with its documented answer).
    await page.evaluate(() => { const base = window.fakeRest; window.__checkBodies = []; window.fakeRest = async (url, opts = {}) => { if (url === '/projects/timeline/export/check') { window.__checkBodies.push(opts.body); return { schema: 'studio.timeline-export-check/1', ok: true, blocking: 0, warnings: 1, rate: { num: 24, den: 1 }, items: [{ code: 'variable_rate', severity: 'warn', clips: ['c_1'], fix: 'transcode', message: '1 clip with a variable frame rate, conformed by frame at 23.976 fps.', hint: 'Every recorded frame plays once at 24000/1001 fps; for exact sound sync transcode the file to a constant rate and relink it.' }] } } return base(url, opts) } })
    // p5e-cut item 3 (cut decision 6): no Deliver button in the Cut head; Ctrl+M (or the frame bar) opens Deliver.
    await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
    await page.keyboard.press('Control+m')
    await page.waitForSelector(TL + '[data-testid="tl-deliver-check"] li[data-sev="warn"]', { timeout: 5000 }).catch(() => {})
    const vline = await R(TL + '[data-testid="tl-deliver-check"] li[data-sev="warn"] .tld-ct')
    const sentCheck = await page.evaluate(() => (window.__checkBodies || []).map(b => b.document && b.document.state && b.document.state.timelines[0].tracks[0].items.map(i => i.source.ref)))
    PL.step(vline && vline.text === '1 clip with a variable frame rate, conformed by frame at 23.976 fps.' && vline.shown && vline.font >= __typeFloor && sentCheck.length >= 1 && sentCheck[0][0] === PH, `TLF: Deliver's Check before render names the phone (VFR) clip: "${vline && vline.text}" (the check was asked for the cut holding ${JSON.stringify(sentCheck[0])})`)
    await PL.shot('t4-deliver-vfr-1600')
  }

  // --- The 496 split pane and light theme: the monitor + pick mode for the record (measured above at 1600). ---
  await boot({ width: 496, height: 790 }, EMPTY)
  await openFiles()
  await page.dblclick(fileCell(VIDEO))
  await page.waitForSelector(TL + '[data-testid="tl-source"] [data-testid="src-monitor"]', { timeout: 5000 }).catch(() => {})
  await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
  await page.waitForTimeout(400)
  for (let i = 0; i < 6; i++) await page.keyboard.press('.')
  await page.keyboard.press('i'); for (let i = 0; i < 12; i++) await page.keyboard.press('.'); await page.keyboard.press('o')
  const small = await page.evaluate(s => { const m = document.querySelector(s + '[data-testid="src-monitor"]'); if (!m) return null; const r = m.getBoundingClientRect(); const frame = document.querySelector('[data-slot="timeline"] [data-testid="tl-source"]').getBoundingClientRect(); return { w: Math.round(r.width), right: Math.round(r.right), lb: Math.round(frame.right), btns: [...m.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(); return { h: Math.round(q.height), r: Math.round(q.right) } }) } }, TL + '[data-testid="tl-source"] ')
  PL.step(small && small.btns.length >= 6 && small.btns.every(b => b.h >= 24 && b.r <= small.lb + 1), `TLF 496: the source monitor fits the split pane: every control >= 24 px and inside (${JSON.stringify(small)})`)
  await PL.shot('t4-source-monitor-496')
  await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  // --- Record shots (TLF_SHOTS=1, not part of the gate): dark + light (Hermes' nous-light token formulas,
  // as TlHand TLT) at 1600 / 1280 / 496: pick mode with folder files, the source monitor with IN / OUT,
  // the Timeline after adding footage. ---
  if (process.env.TLF_SHOTS === '1') {
    const fg = '#1f2328', primary = '#0053fd', seed = '#ffffff'
    const LIGHT = `:root{--theme-fg:${fg};--ui-base:${fg};--ui-accent:${primary};--dt-primary-solid:${primary};--dt-ring:${primary};--dt-primary-solid-foreground:#fcfcfc;--ui-bg-chrome:color-mix(in srgb,${seed} 92%,#f3f3f3);--ui-bg-sidebar:#f6f8fa;--ui-bg-secondary:color-mix(in srgb,${primary} 11%,color-mix(in srgb,${fg} 7%,transparent));--ui-bg-tertiary:color-mix(in srgb,${primary} 8%,color-mix(in srgb,${fg} 5%,transparent));--ui-text-primary:color-mix(in srgb,${fg} 94%,transparent);--ui-text-secondary:color-mix(in srgb,${fg} 74%,transparent);--ui-text-tertiary:color-mix(in srgb,${fg} 54%,transparent);--ui-text-quaternary:color-mix(in srgb,${fg} 36%,transparent);--ui-stroke-primary:color-mix(in srgb,${primary} 24%,color-mix(in srgb,${fg} 10%,transparent));--ui-stroke-secondary:color-mix(in srgb,${primary} 16%,color-mix(in srgb,${fg} 7%,transparent));--ui-stroke-tertiary:color-mix(in srgb,${primary} 10%,color-mix(in srgb,${fg} 5%,transparent));--ui-red:#cf2d56;--ui-yellow:#c08532;--ui-green:#1f8a65;--ui-cyan:#4c7f8c;--ui-blue:#0053fd;--ui-purple:#9e94d5}html,body,#root{background:${seed};color:${fg}}`
    const theme = css => page.evaluate(c => { document.querySelectorAll('style[data-tl-theme]').forEach(e => e.remove()); if (c) { const st = document.createElement('style'); st.dataset.tlTheme = 'x'; st.textContent = c; document.head.appendChild(st) } }, css)
    for (const [name, css] of [['dark', ''], ['light', LIGHT]]) {
      for (const vp of [{ width: 1600, height: 1000 }, { width: 1280, height: 800 }, { width: 496, height: 790 }]) {
        await boot(vp, EMPTY); await theme(css)
        await openFiles(); await theme(css)
        await page.click(fileCell(STILL), { modifiers: ['Control'] }); await page.waitForTimeout(150)
        await PL.shot(`t4-rec-pick-${name}-${vp.width}`)
        await page.click(fileCell(STILL), { modifiers: ['Control'] }); await page.waitForTimeout(100)
        await once(() => clickFile(VIDEO)); await theme(css)
        await page.evaluate(() => document.querySelector('[data-slot="timeline"] [data-testid="tl-frame"]').__timelineEngine.seek(10)); await page.waitForTimeout(250)
        await PL.shot(`t4-rec-after-${name}-${vp.width}`)
        await page.click(TL + '[data-testid="tl-add-media"]'); await page.waitForTimeout(400)
        await page.click(MD + '[data-testid="media-source-files"]'); await page.waitForTimeout(300)
        await page.dblclick(fileCell(VIDEO))
        await page.waitForFunction(() => { const v = document.querySelector('[data-testid="lightbox"] [data-testid="src-monitor"] video'); return v && v.readyState >= 2 }, null, { timeout: 6000 }).catch(() => {})
        for (let i = 0; i < 24; i++) await page.keyboard.press('.')
        await page.keyboard.press('i'); for (let i = 0; i < 36; i++) await page.keyboard.press('.'); await page.keyboard.press('o')
        await page.waitForTimeout(300)
        await PL.shot(`t4-rec-monitor-${name}-${vp.width}`)
        await page.keyboard.press('Escape')
      }
    }
    await theme('')
  }
  PL.frame = null
}
