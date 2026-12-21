'use strict'
// Film Suite page-live section W23Subs (--only W23Subs), lane w23-subs (CUT-173 / CUT-011). Reference
// (a design study): Resolve's subtitle track ST1 above the picture + Create Subtitles from Audio, FCP's
// inline caption editor and red over-limit captions, Premiere's split / merge, CapCut / Descript active word, Resolve
// Deliver > Subtitle Settings (SRT / WebVTT / burn in).
// 1. One click (Subtitles menu > Create subtitles from audio > Dialogue) sends /projects/subtitles/transcribe, shows the
//    job in Jobs, and the ST1 row appears above V2 with every cue painted.
// 2. By hand: double-click types into a cue (set_text), a body drag moves it (move, frame delta from the drag), the
//    inspector's In field retimes it (set_times), S splits at the playhead, Merge joins; every write is one apply with
//    the read revision; the fake refuses like the route (subtitles_conflict, overlap).
// 3. Style: Film (preset classic) | Social, font, size, colour in the inspector (set_track); the viewer shows the rasteriser's PNG of
//    the state at the playhead (the PNG the route answers for that cue and active word), nothing between cues.
// 4. Hermes changes the track (by hermes, revision + 1, subtitles.changed): the open Cut shows it without a reload.
// 5. Deliver: the Subtitles row (films: SRT + WebVTT files | Burn in + files | Off), the export body carries the choice,
//    Writes lists <name>.srt and <name>.vtt.
// 6. 1600 dark and 496 light: ST1's head, the menu and the inspector are whole; nothing clipped.
// The fake answers like routes/projects/subtitles_1.py (verbs, revision, refusals, states); the bench proves the real
// route. No fixed waits: every step waits for a request, a DOM attribute or a painted canvas hook.
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
const { theme } = require('../lib/frame-measure.cjs')

module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const at = 'W23Subs'
  const TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'timeline', 'sample-cut.json'), 'utf8'))
  const STATE = JSON.parse(JSON.stringify(SAMPLE_CUT.state))
  const PROJECT = { project_id: 'prj_' + '6'.repeat(32), name: 'Harbour', revision: 1, shoot: { revision: 1, state: {} } }
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  // What the recognizer hears in the sample cut (record frames at 24 fps): two sentences.
  const WORDS = [...'Where is the ferry log tonight?'.split(' ').map((w, i) => ({ w, start: 30 + 7 * i, end: 36 + 7 * i })),
    ...'Nobody saw who cut the cable.'.split(' ').map((w, i) => ({ w, start: 120 + 7 * i, end: 126 + 7 * i }))]
  const FAKE = () => {
    const base = window.fakeRest
    const classic = { style: { preset: 'classic', font: 'sans', size: 5, color: '#FFFFFF', highlight: '#FFFFFF', background: '#000000', background_opacity: 0.6, outline: 0, outline_color: '#000000', x: 50, y: 92, uppercase: false, active_word: false },
      rules: { max_chars: 42, lines: 2, min_seconds: 1, max_seconds: 7, cps: 17, gap_frames: 2, max_words: 0, pause_seconds: 0.7, linger_seconds: 0.5, chain_seconds: 0.5 } }
    const social = { style: { ...classic.style, preset: 'social', font: 'sans_bold', size: 8, highlight: '#FFD60A', background_opacity: 0, outline: 14, y: 72, uppercase: true, active_word: true },
      rules: { ...classic.rules, max_chars: 20, lines: 1, min_seconds: 0.4, max_seconds: 3, cps: 25, gap_frames: 0, max_words: 3, pause_seconds: 0.5, linger_seconds: 0.2 } }
    const S = window.__subs = { revision: 0, track: { enabled: true, ...JSON.parse(JSON.stringify(classic)) }, cues: [], calls: [], applies: [], frames: [], n: 0, transcribing: null }
    const id = () => 'st-' + (0x10000000 + (S.n += 1)).toString(16).slice(-8)
    const split = words => {
      const groups = []; let cur = []
      for (const w of words) {
        if (cur.length && (w.start - cur[cur.length - 1].end >= 12 || /[.?!]$/.test(cur[cur.length - 1].w) || (S.track.rules.max_words && cur.length >= S.track.rules.max_words))) { groups.push(cur); cur = [] }
        cur.push(w)
      }
      if (cur.length) groups.push(cur)
      return groups.map(g => ({ id: id(), start: g[0].start, end: g[g.length - 1].end + 6, text: g.map(w => w.w).join(' '), words: g.map(w => ({ ...w })), edited: false, by: 'transcription' }))
    }
    const states = () => S.cues.flatMap(c => (!S.track.style.active_word || !c.words.length) ? [{ start: c.start, end: c.end, cue: c.id, active: null }]
      : c.words.map((w, k) => ({ start: k ? Math.max(c.start, Math.min(w.start, c.end)) : c.start, end: k + 1 < c.words.length ? Math.max(c.start, Math.min(c.words[k + 1].start, c.end)) : c.end, cue: c.id, active: k })).filter(s => s.end > s.start))
    const answer = extra => ({ ok: true, reason_code: null, revision: S.revision, timeline_id: 'tl_1', rate: { num: 24, den: 1 }, total_frames: 314, format: { width: 1280, height: 704 }, cuts: [],
      track: JSON.parse(JSON.stringify(S.track)), cues: S.cues.map(c => ({ ...JSON.parse(JSON.stringify(c)), lines: [S.track.style.uppercase ? c.text.toUpperCase() : c.text], qc: (c.end - c.start) < 24 ? ['short'] : [] })), states: states(), ...(extra || {}) })
    const refuse = (code, message) => ({ ok: false, reason_code: code, message, error: { code, message } })
    const overlap = cues => { const s = [...cues].sort((a, b) => a.start - b.start); return s.some((c, i) => i && s[i - 1].end > c.start) }
    window.__subsApply = (body, by) => {
      if (body.expected_revision !== S.revision) return refuse('subtitles_conflict', `The subtitles are at revision ${S.revision}.`)
      const cues = JSON.parse(JSON.stringify(S.cues)), track = JSON.parse(JSON.stringify(S.track)), results = []
      for (const op of body.ops) {
        const i = cues.findIndex(c => c.id === op.id), c = cues[i]
        if (op.op === 'set_track') { if (op.preset) Object.assign(track, JSON.parse(JSON.stringify(op.preset === 'social' ? social : classic))); if ('enabled' in op) track.enabled = op.enabled; Object.assign(track.style, op.style || {}); Object.assign(track.rules, op.rules || {}); results.push({ op: op.op }); continue }
        if (op.op === 'resplit') { const words = cues.filter(x => !x.edited).flatMap(x => x.words); const kept = cues.filter(x => x.edited); cues.length = 0; cues.push(...kept, ...split(words).filter(n => !kept.some(k => n.start < k.end && k.start < n.end))); cues.sort((a, b) => a.start - b.start); results.push({ op: op.op }); continue }
        if (op.op === 'add') { const n = { id: id(), start: op.start, end: op.end, text: op.text, words: [], edited: true, by }; cues.push(n); results.push({ op: 'add', id: n.id }); continue }
        if (op.op === 'merge') { const k = op.ids.map(x => cues.findIndex(c => c.id === x)).sort((a, b) => a - b); if (k.some(x => x < 0)) return refuse('cue_unknown', 'No cue'); const parts = k.map(x => cues[x]); cues.splice(k[0], k.length, { id: parts[0].id, start: parts[0].start, end: parts[parts.length - 1].end, text: parts.map(p => p.text).join(' '), words: parts.flatMap(p => p.words), edited: true, by }); results.push({ op: 'merge', id: parts[0].id }); continue }
        if (!c) return refuse('cue_unknown', `ops: no cue ${op.id}`)
        if (op.op === 'delete') { cues.splice(i, 1); results.push({ op: 'delete', id: op.id }); continue }
        if (op.op === 'set_text') { c.text = op.text; const t = op.text.split(/\s+/); if (t.length === c.words.length) c.words = c.words.map((w, k) => ({ ...w, w: t[k] })) }
        else if (op.op === 'move') { c.start += op.delta; c.end += op.delta; c.words = c.words.map(w => ({ ...w, start: w.start + op.delta, end: w.end + op.delta })) }
        else if (op.op === 'set_times') { if (op.start != null) c.start = op.start; if (op.end != null) c.end = op.end; if (c.end <= c.start) return refuse('invalid_op', 'end must be after start') }
        else if (op.op === 'split') { if (!(c.start < op.at_frame && op.at_frame < c.end)) return refuse('split_outside', 'at_frame must lie inside the cue'); const k = Math.max(1, c.words.filter(w => (w.start + w.end) / 2 < op.at_frame).length); const r = { id: id(), start: op.at_frame, end: c.end, text: c.words.slice(k).map(w => w.w).join(' '), words: c.words.slice(k), edited: true, by }; Object.assign(c, { end: op.at_frame, text: c.words.slice(0, k).map(w => w.w).join(' '), words: c.words.slice(0, k) }); cues.splice(i + 1, 0, r); results.push({ op: 'split', id: c.id, created: r.id }) }
        if (op.op !== 'split') results.push({ op: op.op, id: c.id })
        c.edited = true; c.by = by
        if (overlap(cues)) return refuse('overlap', 'ops: two cues would overlap')
      }
      S.cues = cues.sort((a, b) => a.start - b.start); S.track = track; S.revision += 1
      setTimeout(() => window.__emit('subtitles.changed', { project_id: 'prj_' + '6'.repeat(32), revision: S.revision, by }), 0)
      return answer({ results })
    }
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (url.startsWith('/projects/subtitles/')) S.calls.push({ url, body: JSON.parse(JSON.stringify(body)) })
      if ((url === '/projects/subtitles/read' || url === '/projects/subtitles/apply') && body.subtitle_binding !== 'a'.repeat(64)) throw new Error('Unbound ST1 request')
      if (url === '/projects/subtitles/read') return answer()
      if (url === '/projects/subtitles/apply' && S.gate) await S.gate
      if (url === '/projects/subtitles/apply') { const out = window.__subsApply(body, 'artist'); S.applies.push({ body: JSON.parse(JSON.stringify(body)), out: out.ok ? 'ok' : out.reason_code }); return out }
      if (url === '/projects/subtitles/transcribe') { S.transcribing = { job_id: 'subtx_' + 'a'.repeat(32), body }; return { ok: true, reason_code: null, job_id: S.transcribing.job_id, state: 'running', progress: 0.3, stage: 'transcribe', result: null, error: null } }
      if (url === '/projects/subtitles/transcribe/status') {
        const WORDS = window.__subsWords; const fresh = split(WORDS); const kept = S.cues.filter(c => c.edited); S.cues = [...kept, ...fresh.filter(n => !kept.some(k => n.start < k.end && k.start < n.end))].sort((a, b) => a.start - b.start); S.revision += 1
        return { ok: true, reason_code: null, job_id: body.job_id, state: 'done', progress: 1, stage: 'done', error: null, result: { revision: S.revision, words: WORDS.length, cues: S.cues.length, replaced: 0, added: fresh.length, kept_edited: kept.length, language: 'en' } }
      }
      if (url === '/projects/subtitles/frame') {
        const c = S.cues.find(x => x.id === body.cue); if (!c) return refuse('cue_unknown', 'No cue')
        const cv = document.createElement('canvas'); cv.width = 128; cv.height = 70; const g = cv.getContext('2d')
        g.fillStyle = S.track.style.color; g.fillRect(10, 50, 108, 12); if (Number.isInteger(body.active)) { g.fillStyle = S.track.style.highlight; g.fillRect(10 + 10 * body.active, 50, 10, 12) }
        const key = `${c.id}:${body.active ?? '-'}:${S.track.style.preset}:${c.text}`
        S.frames.push(key)
        return { ok: true, reason_code: null, key, width: 1280, height: 704, png_base64: cv.toDataURL('image/png').split(',')[1], revision: S.revision }
      }
      if (url === '/projects/subtitles/export') return S.cues.length ? { ok: true, reason_code: null, file: `output/Cut-1.${body.format}`, format: body.format, cues: S.cues.length, revision: S.revision, text: '' } : refuse('no_subtitles', 'The cut has no subtitles in the range.')
      if (T && url === '/projects/timeline/export/check') return { schema: 'studio.timeline-export-check/1', ok: true, blocking: 0, warnings: 0, rate: { num: 24, den: 1 }, items: [] }
      if (T && url === '/projects/timeline/export/queue') return { schema: 'studio.timeline-export-queue/1', action: body.action || 'list', jobs: T.jobs, running: null, waiting: 0 }
      if (T && url === '/projects/timeline/export') { T.exports.push(JSON.parse(JSON.stringify(body))); const j = { job_id: 'tlexp_' + String(T.exports.length).padStart(32, 'c'), kind: body.kind, number: T.exports.length, state: 'waiting', progress: 0, stage: '', elapsed_ms: 0, label: 'Cut 1 · film', position: 1 }; T.jobs.push(j); return { schema: 'studio.timeline-export-job/1', ...j } }
      if (T && url.startsWith('/projects/timeline/')) {
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-11-06T12:00:00Z', label: '', by: 'artist', state: T.state, sources: [] }
        if (url === '/projects/timeline/apply') return window.__tlApply(T, body)
        if (url === '/projects/timeline/revisions') return { revisions: [] }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
  }
  const boot = async (vp, mode, frame = null) => {
    PL.frame = frame
    await page.setViewportSize(vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = false
    await PL.install('full', { before: [INJECT, FAKE] })
    await page.evaluate(([state, words]) => { window.__tl = { calls: [], revision: 1, state, sources: [], kept: {}, applied: [], jobs: [], exports: [] }; window.__subsWords = words }, [STATE, WORDS])
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 2301 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
    await theme(page, mode)
  }
  const canvas = () => page.evaluate(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return c ? { rows: JSON.parse(c.dataset.rows || '[]'), subs: JSON.parse(c.dataset.subs || '[]'), draws: Number(c.dataset.draws || 0) } : null }, TL)
  const subs = () => page.evaluate(() => window.__subs ? { revision: window.__subs.revision, cues: window.__subs.cues, track: window.__subs.track, calls: window.__subs.calls.map(c => c.url), applies: window.__subs.applies, frames: window.__subs.frames } : null)
  const painted = (fn, arg) => page.waitForFunction(([s, f, a]) => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); if (!c) return false; const subs = JSON.parse(c.dataset.subs || '[]'), rows = JSON.parse(c.dataset.rows || '[]'); return new Function('subs', 'rows', 'a', 'return ' + f)(subs, rows, a) }, [TL, fn, arg], { timeout: 6000 }).then(() => true, () => false)
  const lanePoint = async (frame, rowKey) => page.evaluate(([s, f, k]) => {
    const lanes = document.querySelector(s + '[data-testid="tl-lanes"]'), r = lanes.getBoundingClientRect(), c = lanes.querySelector('[data-testid="tl-canvas"]')
    const head = [...document.querySelectorAll(s + '.tlv-head')].find(h => h.dataset.row === k), hr = head.getBoundingClientRect()
    return { x: r.left + (f - Number(lanes.dataset.start)) * Number(lanes.dataset.ppf), y: hr.top + hr.height / 2 }
  }, [TL, frame, rowKey])
  const seek = async frame => {
    await page.evaluate(([s, f]) => document.querySelector(s + '[data-testid="tl-frame"]').__timelineEngine.seek(f), [TL, frame])
    await page.waitForFunction(([s, f]) => document.querySelector(s + '[data-testid="tl-frame"]').dataset.frame === String(f), [TL, frame], { timeout: 4000 }).catch(() => {})
  }

  // ---- 1. One click: Create subtitles from audio ----
  await boot({ width: 1600, height: 1000 }, 'dark')
  await page.waitForFunction(() => window.__subs && window.__subs.calls.some(c => c.url === '/projects/subtitles/read'), null, { timeout: 6000 }).catch(() => {})
  const before = await canvas()
  PL.step(before && !before.rows.includes('subs'), `${at} 1: a cut without subtitles has no ST1 row ${JSON.stringify(before && before.rows)}`)
  const menuBtn = TL + '[data-testid="tl-subs-menu-btn"]'
  const hasMenu = await page.$(menuBtn)
  PL.step(Boolean(hasMenu), `${at} 1: the ruler head carries the Subtitles menu (Create subtitles from audio, add, SRT / WebVTT)`)
  if (hasMenu) {
    await page.click(menuBtn)
    await page.click(TL + '[data-testid="tl-subs-menu"] [data-cmd="create:dialogue"]')
  }
  const made = await painted("rows.indexOf('subs') === 2 && subs.length === 2")
  const s1 = await subs()
  const tx = s1 ? (await page.evaluate(() => window.__subs.calls.find(c => c.url === '/projects/subtitles/transcribe'))) : null
  const c1 = await canvas()
  PL.step(made && tx && tx.body.source === 'dialogue' && s1.calls.includes('/projects/subtitles/transcribe/status') && JSON.stringify(c1.rows.slice(0, 4)) === JSON.stringify(['ruler', 'markers', 'subs', 'track:V2']),
    `${at} 1 CUT-173: one click transcribes (source dialogue, polled to done) and ST1 appears above V2 with both lines painted ${JSON.stringify({ rows: c1 && c1.rows, subs: c1 && c1.subs.map(x => x.text), body: tx && tx.body })}`)
  await page.click(TL + '[data-testid="film-suite-jobs-toggle"]').catch(() => page.click('[data-testid="film-suite-jobs-toggle"]'))
  const job = await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="film-suite-job"]')].find(j => /Subtitles from audio/.test(j.textContent)), null, { timeout: 4000 }).then(h => h.evaluate(j => ({ state: j.dataset.state, module: j.dataset.module, text: j.textContent })), () => null)
  PL.step(job && job.state === 'done' && job.module === 'timeline', `${at} 1: the transcription is a job in Jobs (Cut · Subtitles from audio, done) ${JSON.stringify(job)}`)
  await page.keyboard.press('Escape')
  await PL.shot('w23-subs-1-created-1600-dark')

  // ---- 2. By hand: type, move, retime, split, merge ----
  const first = (await canvas()).subs[0]
  const p1 = await lanePoint(first.start + Math.round((first.end - first.start) / 2), 'subs')
  await page.mouse.dblclick(p1.x, p1.y)
  await page.waitForSelector(TL + '[data-testid="tl-subs-edit"]', { timeout: 3000 }).catch(() => {})
  const edited = Boolean(await page.$(TL + '[data-testid="tl-subs-edit"]'))
  if (edited) { await page.fill(TL + '[data-testid="tl-subs-edit"]', 'Where is the ferry logbook tonight?'); await page.keyboard.press('Enter') }
  const typed = await painted("subs[0] && subs[0].text === 'Where is the ferry logbook tonight?'")
  let s2 = await subs()
  const setText = s2.applies.find(a => a.body.ops[0].op === 'set_text')
  PL.step(edited && typed && setText && setText.out === 'ok' && setText.body.expected_revision === 1 && s2.cues[0].by === 'artist' && s2.cues[0].edited,
    `${at} 2: double-click types into the cue (FCP inline editor); Enter writes set_text with the read revision ${JSON.stringify({ edited, typed, setText })}`)
  // A body drag moves it by whole frames (one write on release).
  const c2 = (await canvas()).subs[0]
  const ppf = await page.evaluate(s => Number(document.querySelector(s + '[data-testid="tl-lanes"]').dataset.ppf), TL)
  const from = await lanePoint(c2.start + Math.round((c2.end - c2.start) / 2), 'subs')
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + 12 * ppf, from.y, { steps: 4 }); await page.mouse.up()
  const moved = await painted('subs[0] && subs[0].start === a', c2.start + 12)
  s2 = await subs()
  const mv = s2.applies.find(a => a.body.ops[0].op === 'move')
  PL.step(moved && mv && mv.body.ops[0].delta === 12 && mv.out === 'ok', `${at} 2: a body drag moves the cue 12 frames (one move write) ${JSON.stringify({ mv, start: s2.cues[0].start, was: c2.start })}`)
  // The inspector: selected cue -> In field (set_times), S splits at the playhead, Merge joins.
  const INSP = TL + '[data-testid="tl-inspector"][data-tab="subtitles"] '
  await page.waitForSelector(INSP + '[data-testid="tl-subs-in"]', { timeout: 4000 }).catch(() => {})
  const hasInsp = Boolean(await page.$(INSP + '[data-testid="tl-subs-in"]'))
  if (hasInsp) { await page.fill(INSP + '[data-testid="tl-subs-in"]', String(s2.cues[0].start - 4)); await page.keyboard.press('Enter') }
  const retimed = await painted('subs[0] && subs[0].start === a', s2.cues[0].start - 4)
  PL.step(hasInsp && retimed, `${at} 2: the inspector's In field retimes the cue (set_times start) ${JSON.stringify({ hasInsp, retimed })}`)
  s2 = await subs()
  const mid = s2.cues[0].words[2].start + 1
  await seek(mid)
  await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
  await page.keyboard.press('s')
  const splitOk = await painted("subs.length === 3 && subs[0].text === 'Where is'")
  PL.step(splitOk, `${at} 2: S splits the selected cue at the playhead word-wise ("Where is" | the rest) ${JSON.stringify((await canvas()).subs.map(x => x.text))}`)
  await page.waitForSelector(INSP + '[data-testid="tl-subs-merge"]:not([disabled])', { timeout: 3000 }).catch(() => {})
  if (await page.$(INSP + '[data-testid="tl-subs-merge"]')) await page.click(INSP + '[data-testid="tl-subs-merge"]')
  const merged = await painted("subs.length === 2 && subs[0].text === 'Where is the ferry logbook tonight?'")
  PL.step(merged, `${at} 2: Merge joins the cue with the next ${JSON.stringify((await canvas()).subs.map(x => x.text))}`)
  // A stale write is refused like the route and the page reads again (nothing lost silently).
  await page.evaluate(() => { window.__subs.revision += 1 })
  await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
  await page.keyboard.press('Alt+ArrowRight')
  const conflict = await page.waitForFunction(s => { const n = document.querySelector(s + '[data-testid="tl-edit-note"]'); return n && n.dataset.kind === 'error' && /changed meanwhile/.test(n.textContent) }, TL, { timeout: 4000 }).then(() => true, () => false)
  PL.step(conflict, `${at} 2: a stale write is refused (subtitles_conflict) and named; the page reads again`)
  await PL.shot('w23-subs-2-hand-1600-dark')

  // ---- 3. Style + the viewer shows the route's PNG ----
  await page.waitForSelector(INSP + '[data-testid="tl-subs-preset"]', { timeout: 4000 }).catch(() => {})
  const s3a = await subs()
  await seek(s3a.cues[0].start + 1)
  const ovClassic = await page.waitForFunction(([s, cue]) => { const o = document.querySelector(s + '[data-testid="tl-subs-overlay"]'); return o && o.dataset.cue === cue && o.dataset.active === '' && o.complete && o.naturalWidth === 128 ? o.dataset.key : false }, [TL, s3a.cues[0].id], { timeout: 5000 }).then(h => h.jsonValue(), () => null)
  const box = await page.evaluate(s => { const o = document.querySelector(s + '[data-testid="tl-subs-overlay"]'), f = document.querySelector(s + '[data-testid="tl-frame"]'); if (!o) return null; const a = o.getBoundingClientRect(), b = f.getBoundingClientRect(); return [Math.round(a.left - b.left), Math.round(a.top - b.top), Math.round(a.width - b.width), Math.round(a.height - b.height)] }, TL)
  PL.step(Boolean(ovClassic) && ovClassic.startsWith(s3a.cues[0].id + ':-:classic') && JSON.stringify(box) === '[0,0,0,0]',
    `${at} 3 CUT-011: the viewer lays the route's PNG of the cue at the playhead over the whole frame (the burn-in picture) ${JSON.stringify({ ovClassic, box })}`)
  if (await page.$(INSP + '[data-testid="tl-subs-preset"] [data-preset="social"]')) await page.click(INSP + '[data-testid="tl-subs-preset"] [data-preset="social"]')
  const social = await page.waitForFunction(() => window.__subs.track.style.preset === 'social', null, { timeout: 4000 }).then(() => true, () => false)
  const s3 = await subs()
  const presetWrite = s3.applies.find(a => a.body.ops[0].op === 'set_track' && a.body.ops[0].preset === 'social')
  const w1 = s3.cues[0].words[1]
  await seek(w1.start)
  const ovSocial = await page.waitForFunction(([s, cue]) => { const o = document.querySelector(s + '[data-testid="tl-subs-overlay"]'); return o && o.dataset.cue === cue && o.dataset.active === '1' && o.complete ? o.dataset.key : false }, [TL, s3.cues[0].id], { timeout: 5000 }).then(h => h.jsonValue(), () => null)
  PL.step(social && presetWrite && presetWrite.body.ops[1].op === 'resplit' && Boolean(ovSocial) && /:1:social:/.test(ovSocial),
    `${at} 3: Social (set_track preset + resplit): the viewer shows the spoken word's state (active word 1) ${JSON.stringify({ presetWrite: presetWrite && presetWrite.body.ops, ovSocial })}`)
  if (await page.$(INSP + '[data-testid="tl-subs-font"]')) await page.selectOption(INSP + '[data-testid="tl-subs-font"]', 'serif')
  await page.waitForFunction(() => window.__subs.track.style.font === 'serif', null, { timeout: 3000 }).catch(() => {})
  const size = INSP + '[data-testid="tl-subs-size"] input'
  if (await page.$(size)) { await page.fill(size, '9'); await page.keyboard.press('Tab') }
  await page.waitForFunction(() => window.__subs.track.style.size === 9, null, { timeout: 3000 }).catch(() => {})
  const hex = INSP + '[data-testid="tl-subs-highlight"] input[type="text"]'
  if (await page.$(hex)) { await page.fill(hex, '#00E0FF'); await page.keyboard.press('Enter') }
  await page.waitForFunction(() => window.__subs.track.style.highlight === '#00E0FF', null, { timeout: 3000 }).catch(() => {})
  const st = (await subs()).track.style
  PL.step(st.font === 'serif' && st.size === 9 && st.highlight === '#00E0FF', `${at} 3: font, size and highlight colour are set_track writes from the inspector ${JSON.stringify(st)}`)
  // Hold the real inspector writes before the fake transaction, not after its revision check.
  const holdWrites = () => page.evaluate(() => {
    const S = window.__subs
    S.gate = new Promise(resolve => { S.release = resolve })
    return { from: S.applies.length, calls: S.calls.length, rev: S.revision }
  })
  const releaseWrites = start => page.evaluate(({ calls, rev }) => {
    const S = window.__subs
    const pending = S.calls.slice(calls).filter(c => c.url === '/projects/subtitles/apply')
    S.gate = null
    S.release()
    return pending.length === 1 && pending[0].body.expected_revision === rev
  }, start)
  const well = INSP + '[data-testid="tl-subs-highlight"] input[type="color"]'
  const renderedStyle = (n, colour) => page.waitForFunction(([s, h, w, n, colour]) =>
    document.querySelector(s)?.dataset.v === String(n) && document.querySelector(h)?.value === colour &&
    document.querySelector(w)?.value === colour.toLowerCase(), [size, hex, well, n, colour], { timeout: 3000 }).then(() => true, () => false)
  const styleWrite = (a, rev, patch, result) => a && a.out === result && a.body.expected_revision === rev &&
    a.body.ops.length === 1 && a.body.ops[0].op === 'set_track' && JSON.stringify(a.body.ops[0].style) === JSON.stringify(patch)
  const ready = await renderedStyle(9, '#00E0FF')
  const burst = await holdWrites()
  await page.fill(size, '7'); await page.keyboard.press('Tab')
  await page.fill(hex, '#12AB34'); await page.keyboard.press('Enter')
  const serialized = await releaseWrites(burst)
  const shown = await renderedStyle(7, '#12AB34')
  const saved = await subs(), burstWrites = saved.applies.slice(burst.from)
  PL.step(ready && serialized && shown && saved.revision === burst.rev + 2 && saved.track.style.size === 7 &&
    saved.track.style.highlight === '#12AB34' && burstWrites.length === 2 && styleWrite(burstWrites[0], burst.rev, { size: 7 }, 'ok') &&
    styleWrite(burstWrites[1], burst.rev + 1, { highlight: '#12AB34' }, 'ok'),
    `${at} 3: overlapping size and highlight both persist on consecutive revisions ${JSON.stringify({ serialized, burstWrites, style: saved.track.style })}`)

  // A second writer wins while the colour is pending. Neither retry it nor replay the queued size.
  const race = await holdWrites()
  await page.fill(hex, '#ABCDEF'); await page.keyboard.press('Enter')
  await page.fill(size, '6'); await page.keyboard.press('Tab')
  const external = await page.evaluate(rev => window.__subsApply({ expected_revision: rev, ops: [{ op: 'set_track', style: { size: 9 } }] }, 'hermes').ok, race.rev)
  const onePending = await releaseWrites(race)
  const refused = await page.waitForFunction(s => /changed meanwhile/.test(document.querySelector(s + '[data-testid="tl-edit-note"]')?.textContent),
    TL, { timeout: 4000 }).then(() => true, () => false)
  const restored = await renderedStyle(9, '#12AB34')
  const winner = await subs(), rejected = winner.applies.slice(race.from)
  PL.step(external && onePending && refused && restored && winner.revision === race.rev + 1 && winner.track.style.size === 9 &&
    winner.track.style.highlight === '#12AB34' && rejected.length === 1 && styleWrite(rejected[0], race.rev, { highlight: '#ABCDEF' }, 'subtitles_conflict'),
    `${at} 3: foreign edit wins; refused hex resets to the unchanged well, no replay ${JSON.stringify({ rejected, style: winner.track.style })}`)
  // Between two cues nothing is shown.
  await seek(100)
  const none = await page.waitForFunction(s => !document.querySelector(s + '[data-testid="tl-subs-overlay"]'), TL, { timeout: 4000 }).then(() => true, () => false)
  PL.step(none, `${at} 3: between two subtitles the viewer shows no subtitle picture`)
  await PL.shot('w23-subs-3-style-1600-dark')

  // ---- 4. Hermes changes the same track ----
  const hermes = await page.evaluate(() => { const S = window.__subs; const c = S.cues[S.cues.length - 1]; return window.__subsApply({ expected_revision: S.revision, ops: [{ op: 'set_text', id: c.id, text: 'Nobody saw who cut the anchor cable.' }] }, 'hermes').ok })
  const shownHermes = await painted("subs.some(x => x.by === 'hermes' && /ANCHOR/i.test(x.text))")
  PL.step(hermes && shownHermes, `${at} 4: Hermes' edit (subtitles.changed) shows in the open Cut without a reload, outlined as Hermes' ${JSON.stringify((await canvas()).subs.map(x => [x.text, x.by]))}`)

  // ---- 5. Deliver: SRT / VTT / burn-in ----
  await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
  await page.keyboard.press('Control+m')
  const D = TL + '[data-testid="tl-deliver"] '
  await page.waitForSelector(D + '[data-testid="tl-deliver-subs"]', { timeout: 6000 }).catch(() => {})
  const opts = await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="tl-deliver-subs"]'); return e ? [...e.options].map(o => o.value) : null }, D)
  if (opts) await page.selectOption(D + '[data-testid="tl-deliver-subs"]', 'burn')
  // Design change w39-face 1 (not a weakened check): Writes starts closed (b34fc136); open it, then the same .srt/.vtt rows.
  await page.click(D + '[data-testid="tl-deliver-writes-sec"] button[aria-expanded="false"]')
  const writes = await page.waitForFunction(s => { const l = [...document.querySelectorAll(s + '[data-testid="tl-deliver-wfile"]')].map(e => e.title); return l.some(t => t.endsWith('.srt')) && l.some(t => t.endsWith('.vtt')) ? l : false }, D, { timeout: 4000 }).then(h => h.jsonValue(), () => null)
  await page.waitForSelector(D + '[data-testid="tl-deliver-check"][data-state="ok"]', { timeout: 6000 }).catch(() => {})
  await page.click(D + '[data-testid="tl-deliver-go"]').catch(() => {})
  const sent = await page.waitForFunction(() => window.__tl.exports.length ? window.__tl.exports[0] : false, null, { timeout: 5000 }).then(h => h.jsonValue(), () => null)
  PL.step(JSON.stringify(opts) === JSON.stringify(['files', 'burn', 'off']) && Array.isArray(writes) && sent && sent.subtitles === 'burn' && sent.kind === 'film',
    `${at} 5 CUT-011: Deliver offers SRT + WebVTT files | Burn in + files | Off; Writes lists the .srt and .vtt; the export carries subtitles burn ${JSON.stringify({ opts, writes, subtitles: sent && sent.subtitles })}`)
  await PL.shot('w23-subs-5-deliver-1600-dark')

  // ---- 6. 1600 dark and 496 light: whole and unclipped ----
  for (const [tag, vp, mode, frame] of [['1600-dark', { width: 1600, height: 1000 }, 'dark', null], ['496-light', { width: 496, height: 790 }, 'light', { w: 496, h: 790 }]]) {
    await boot(vp, mode, frame)
    await page.evaluate(() => { const S = window.__subs; S.cues = [{ id: 'st-0000aaa1', start: 30, end: 72, text: 'Where is the ferry log tonight?', words: [], edited: false, by: 'transcription' }, { id: 'st-0000aaa2', start: 120, end: 170, text: 'Nobody saw who cut the cable.', words: [], edited: false, by: 'transcription' }]; S.revision = 2; window.__emit('subtitles.changed', { project_id: 'prj_' + '6'.repeat(32), revision: 2, by: 'hermes' }) })
    await painted('subs.length === 2')
    const c = (await canvas()).subs[0]
    const pt = await lanePoint(c.start + 2, 'subs')
    await page.mouse.click(pt.x, pt.y)
    await page.waitForSelector(TL + '[data-testid="tl-subs-insp-head"]', { timeout: 4000 }).catch(() => {})
    const m = await page.evaluate(s => {
      const r = e => e ? e.getBoundingClientRect() : null
      const head = document.querySelector(s + '[data-testid="tl-subs-head"]'), btn = document.querySelector(s + '[data-testid="tl-subs-menu-btn"]'), tog = document.querySelector(s + '[data-testid="tl-subs-enabled"]')
      const insp = document.querySelector(s + '[data-testid="tl-inspector"][data-tab="subtitles"]')
      const clipped = insp ? [...insp.querySelectorAll('.fw-lbl,.fw-sec-t,.fw-seg button,.fw-btn-t')].filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth + 0.5 && getComputedStyle(e).textOverflow !== 'ellipsis').map(e => e.textContent) : null
      const ir = r(insp)
      return { head: head ? head.textContent : null, headW: head ? Math.round(head.scrollWidth - head.clientWidth) : null, btn: btn ? Math.round(r(btn).width) : 0, tog: tog ? Math.round(r(tog).width) : 0,
        insp: Boolean(insp), inView: ir ? ir.left >= -0.5 && ir.right <= innerWidth + 0.5 : false, clipped, hscroll: document.documentElement.scrollWidth > innerWidth }
    }, TL)
    // The cue is a tinted block on its lane (Resolve's coloured subtitle clips), not an outline that vanishes on light:
    // the painted canvas pixels inside the cue (away from its text and edge) against the empty lane beside it.
    const tint = await page.evaluate(([s, cue]) => {
      const cv = document.querySelector(s + '[data-testid="tl-canvas"]'), g = cv.getContext('2d'), dpr = cv.width / cv.getBoundingClientRect().width
      const head = [...document.querySelectorAll(s + '.tlv-head')].find(h => h.dataset.row === 'subs').getBoundingClientRect()
      const cr = cv.getBoundingClientRect(), y = (head.top + 6 - cr.top) * dpr
      const px = x => { const d = g.getImageData(Math.round(x * dpr), Math.round(y), 1, 1).data; return 0.2126 * d[0] + 0.7152 * d[1] + 0.0722 * d[2] }
      return { cue: Math.round(px(cue.x + cue.w - 3)), lane: Math.round(px(cue.x + cue.w + 12)) }
    }, [TL, c])
    PL.step(Math.abs(tint.cue - tint.lane) >= 18, `${at} 6 ${tag}: a cue is a tinted block on its lane (luma ${tint.cue} vs lane ${tint.lane}, >= 18 apart)`)
    // Every number field of the subtitle inspector reads valid (a unit typed into the value made it read invalid, red).
    const invalid = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="tl-inspector"][data-tab="subtitles"] .fw-num input')].filter(i => i.getAttribute('aria-invalid') === 'true').map(i => i.getAttribute('aria-label') + '=' + i.value), TL)
    PL.step(invalid.length === 0, `${at} 6 ${tag}: no subtitle inspector number reads invalid (units in the row labels) ${JSON.stringify(invalid)}`)
    PL.step(m.head === 'ST1' && m.headW <= 0 && m.btn >= 24 && m.tog >= 24 && m.insp && m.inView && m.clipped && !m.clipped.length && !m.hscroll,
      `${at} 6 ${tag}: ST1's head and toggle, the Subtitles menu button (>= 24 px) and the subtitle inspector are whole, nothing clipped, no page scroll ${JSON.stringify(m)}`)
    await PL.shot(`w23-subs-6-${tag}`)
  }
  await theme(page, 'dark')
}
