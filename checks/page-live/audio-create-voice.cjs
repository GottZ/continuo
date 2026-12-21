'use strict'
// Film Suite page-live section W18Acre (--only W18Acre), lane w18-acre. Audio Create as boards 2c (voice, kit D2.s2c1)
// and 2d (music, kit D2.s2d1-3). Item 1: the no-line state is an empty sheet (no button, no sentence; the bar's "+"
// adds a line, typing into Text starts Line 1, as an empty ElevenLabs Studio / Descript document); Text composer and
// the Voice rows Character · From · Voice · Clip · Words in the inspector; one "Generate" + "× n"; a disabled
// Generate marks the missing field, never prose. Item 2: YuE2 notes as fields (Key, Tempo − / +, Meter, Notes, From),
// raw ABC only under "Edit notes"; Stages in words; Length with unit and "Model length"; footer place + time.
// Item 3: Bars, Sections and the chord row over the YuE2 takes from the note plan. Every step is red on 9bc9514f.
// The YuE2 note plan is the one YuE2 wrote on the bench (wave 17, take mtake_856f3b220877, seed 831054), copied here.
module.exports = (PL, stopOnly = false) => async () => {
  const page = PL.page
  const SH = '[data-slot="shoot"] '
  const AU = SH + '[data-testid="fmu-create"] '
  const PROJECT = { project_id: 'prj_' + '8'.repeat(32), name: 'Harbour', revision: 1, approved_roots: ['C:/film'], shoot: { revision: 1, state: {} } }
  const THEMES = require('./music-themes.cjs')
  const paint = mode => page.evaluate(vars => { document.querySelectorAll('style[data-au-theme]').forEach(e => e.remove()); if (!vars) return; const st = document.createElement('style'); st.dataset.auTheme = 'x'; st.textContent = ':root{' + Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';') + '}html,body,#root{background:' + vars['--ui-bg-chrome'] + '!important}'; document.head.appendChild(st) }, mode ? THEMES[mode] : null)
  const ABC = "X:1\nT:\nM:4/4\nL:1/16\nQ:1/4=71\nV: Vocal clef=treble name=\"Vocal Melody\" snm=\"Vocal\"\nV: Ins clef=treble name=\"Ins Melody\" snm=\"Inst.\"\nK:Bb\n% intro\nV: Vocal\n\"Bb\"z16|\"Eb\"z16|\"Bb\"z16|\"Eb\"z12z3B|\nV: Ins\nB2F2B2F2c4d4|E2G2B2f6c4|B2F2B2F2c4d4|E2G2B2f8z2|\n% verse\nV: Vocal\n\"Bb\"d4f2f4z4zB|\"F/A\"c4f2f4z4zB|\"Gm\"B4d2d4z6|\"Eb\"e4d2cB3z6|\nV: Ins\nZ4|\nV: Vocal\n\"Bb\"z2d2f2f4b6|\"F/A\"c'2a2agf4z4a2|\"Gm\"b6b2\"F\"a2f2f2g2-|\"Eb\"g12-g2f2-|\nV: Ins\nZ4|\nV: Vocal\n\"F\"f6z8z2|\"Bb\"z16|\"Bb\"z16|\nV: Ins\nZ3|\n"

  const FAKE = abc => {
    const ok = { ready: true, reasons: [] }
    const V = window.__v18 = { calls: [], writes: [], generated: [], music: [], abc,
      state: { revision: 1, characters: { Fisher: 'voice_aaaaaaaaaaaa' }, voices: [{ id: 'voice_aaaaaaaaaaaa', name: 'Fisher Ref', source: 'clip', clip: { ref: 'file:' + 'f'.repeat(64), name: 'fisher_ref.wav', in: 0, out: null }, words: "The tide's turning.", description: '', seed: null, profile: {} }], lines: [], takes: {} } }
    const keys = ['C major', 'D major', 'Eb major', 'F major', 'G major', 'A major', 'Bb major', 'C minor', 'D minor', 'E minor', 'G minor', 'A minor']
    const seed = d => ({ id: 'seed', label: 'Seed', kind: 'integer', default: d, min: 0, max: 2147483647, step: 1 })
    V.targets = [
      { id: 'sa3-small-music-v1', label: 'Stable Audio 3 Small Music', engine: 'sa3', engine_label: 'Stable Audio 3', stages: [{ id: 'main', label: 'Music', output: 'audio' }], health: ok,
        controls: [{ id: 'prompt', label: 'Prompt', kind: 'text', default: '', max_chars: 600, required: true }, { id: 'length', label: 'Length', kind: 'integer', default: 30, min: 1, max: 120, step: 1 },
          { id: 'bpm', label: 'BPM', kind: 'integer', default: 100, min: 40, max: 220, step: 1 }, { id: 'key', label: 'Key', kind: 'choice', default: '', options: ['', ...keys] }, seed(1004)] },
      { id: 'yue2-song-v1', label: 'YuE2 Song', engine: 'yue2', engine_label: 'YuE2', stages: [{ id: 'notes', label: 'Notes', output: 'text' }, { id: 'song', label: 'Song', output: 'audio' }], health: ok,
        controls: [{ id: 'prompt', label: 'Style', kind: 'text', default: '', max_chars: 600, required: true }, { id: 'lyrics', label: 'Lyrics', kind: 'text', default: '', max_chars: 8000, required: true },
          { id: 'notes', label: 'Notes', kind: 'text', default: '', max_chars: 40000 }, { id: 'stages', label: 'Stages', kind: 'choice', default: 'both', options: ['both', 'notes', 'song'] },
          { id: 'length', label: 'Length', kind: 'integer', default: 0, min: 0, max: 900, step: 1 }, { id: 'max_length', label: 'Max length', kind: 'number', default: 360.0, min: 1.0, max: 900.0, step: 0.04 }, seed(831054)] }]
    const sj = n => 'studio:' + String(n).padStart(8, '0') + '-0000-4000-8000-' + String(n).padStart(12, '0')
    const row = (n, o) => ({ take_id: 'mtake_' + String(n).padStart(12, '0'), target_id: 'sa3-small-music-v1', state: 'ready', stage: 'main', progress: 1.0, seed: 4100 + n, by: 'artist', stages: ['main'], values: {}, notes: null,
      seconds: 12.0, expected_seconds: 12.0, length_exact: true, peak: 0.5, clipped_samples: 0, loudness: { integrated_lufs: -20 + n, true_peak_dbtp: -5, lra_lu: 3 }, sample_rate: 44100, channels: 2,
      file: 'C:/film/output/Music/take' + n + '.flac', took_seconds: 2.65, recipe: null, studio_job_id: sj(n), error: null, code: null, created_at: 1790000000 + n * 60, ...o })
    V.takes = [row(1), row(2), row(3, { target_id: 'yue2-song-v1', stages: ['notes', 'song'], seconds: 30.0, notes: abc, seed: 831054, took_seconds: 13.65, loudness: { integrated_lufs: -23.7, true_peak_dbtp: -11.3 } }),
      row(4, { target_id: 'yue2-song-v1', stages: ['notes', 'song'], seconds: 30.0, notes: abc, seed: 831054, took_seconds: 14.2, loudness: { integrated_lufs: -22.9, true_peak_dbtp: -10 } })]
    const peaks = Array.from({ length: 96 }, (_, i) => { const a = Math.abs(Math.sin(i / 5)) * 0.6 + 0.05; return [-a, a] })
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url.startsWith('/voice/') || url.startsWith('/music/gen/')) V.calls.push({ url, body: JSON.parse(JSON.stringify(b)) })
      if (url === '/voice/targets') return { schema: 'studio.voice-targets/1', targets: [{ id: 'omnivoice-clone-v1', label: 'OmniVoice · Clip', engine: 'omnivoice', engine_label: 'OmniVoice', voice_from: 'clip', words: { required: false }, cues: [], controls: [{ id: 'seed', label: 'Seed', section: 'delivery', kind: 'integer', default: 4711, min: 1, max: 2147483647, step: 1 }], media_label: 'OmniVoice', health: ok }] }
      if (url.startsWith('/voice/') && !b.project_ref) return { detail: [{ msg: 'Field required', loc: ['body', 'project_ref'] }] }
      if (url === '/voice/state/read') return { schema: 'studio.voice-project/1', ...JSON.parse(JSON.stringify(V.state)) }
      if (url === '/voice/state/write') {
        if (b.expected_revision !== V.state.revision) return { error: { code: 'voice_state_conflict', message: 'changed' } }
        V.writes.push(JSON.parse(JSON.stringify(b.state))); V.state = { ...b.state, revision: V.state.revision + 1 }; return { schema: 'studio.voice-project/1', ...JSON.parse(JSON.stringify(V.state)) }
      }
      if (url === '/jobs/list' && V.voiceTakes) {
        const t = V.voiceTakes.find(t => t.studio_job_id)
        return { schema: 'studio.jobs-list/1', owner_scope: b.owner_scope, jobs: [{
          module: 'shoot', job_id: t.studio_job_id, raw_state: t.state, state: t.state, label: 'Voice take',
          audio_stop: { family: 'voice', take_id: t.studio_job_id }
        }], sources: { image: 'ok', shoot: 'ok' } }
      }
      if (url === '/voice/takes') return { takes: V.voiceTakes || [], revision: V.state.revision }
      if (url === '/voice/stop' || url === '/music/gen/stop') {
        const takes = url === '/voice/stop' ? V.voiceTakes : V.takes
        const t = takes.find(t => (t.take_id || t.studio_job_id || t.request_id) === b.take_id)
        if (!t || !['waiting', 'running'].includes(t.state) || b.project_ref.project_id !== 'prj_' + '8'.repeat(32)) throw new Error('Wrong take or project')
        Object.assign(t, { state: 'cancelled', progress: null, error: 'The take was stopped' })
        return { state: 'cancelled', engine_stopped: true, message: 'The take was stopped' }
      }
      if (url === '/voice/generate') { V.generated.push(b); return { line_id: b.line_id, target_id: b.target_id, batch: 'b1', planned: [], warnings: [] } }
      if (url === '/voice/history/read') return { entries: [] }
      if (url === '/voice/history/add') return { entry: { by: 'artist', text: b.text, at: 1 } }
      if (url.startsWith('/voice/')) return { error: { code: 'invalid_voice_request', message: 'not faked' } }
      if (url === '/music/gen/targets') return { schema: 'studio.music-targets/1', targets: JSON.parse(JSON.stringify(V.targets)) }
      if (url.startsWith('/music/gen/') && !b.project_ref) return { detail: [{ msg: 'Field required', loc: ['body', 'project_ref'] }] }
      if (url === '/music/gen/takes') return { schema: 'studio.music-takes/1', takes: JSON.parse(JSON.stringify(V.takes)) }
      if (url === '/music/gen/generate') {
        const t = V.targets.find(x => x.id === b.target_id)
        const unknown = Object.keys(b.values || {}).filter(k => !t.controls.some(c => c.id === k))
        if (unknown.length) return { error: { code: 'unknown_setting', message: `${t.engine_label} has no setting ${unknown[0]}` } }
        V.music.push(JSON.parse(JSON.stringify(b))); return { target_id: b.target_id, stages: ['song'], takes: [{ take_id: 'mtake_00000000bbbb', seed: 1, state: 'waiting' }], by: 'artist' }
      }
      if (url.startsWith('/music/gen/')) return { error: { code: 'not_faked', message: 'not faked' } }
      if (url === '/media/peaks') return { schema: 'studio.media-peaks/1', buckets: 96, peaks, duration_seconds: 12, item_id: null }
      if (url === '/media/marks/read') return { schema: 'studio.media-marks/1', owner_scope: b.owner_scope, exists: true, revision: 1, updated_at: null, items: {} }
      if (url === '/projects/timeline/read') return { exists: true, revision: 1, updated_at: null, label: '', by: 'artist', state: {}, sources: [] }
      return prev(url, opts)
    }
  }
  const boot = async (vp, extra = '') => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'music'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = true
    PL.savedStorage = { 'filmSuite.page.module': 'music', 'filmSuite.page.jobsOpen': false }
    await PL.install('full', { before: `(${FAKE.toString()})(${JSON.stringify(ABC)});${extra}` })
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 978 }) }, PROJECT)
    await page.click(SH + '[data-testid="aud-mode"] button:has-text("Create")', { timeout: 6000 })
    await page.waitForSelector(AU + '[data-testid="aud"][data-state="ready"]', { timeout: 6000 })
    await page.waitForFunction(() => window.__v18.calls.some(c => c.url === '/voice/state/read'), null, { timeout: 6000 })
    await page.waitForSelector(AU + '[data-testid="aud-model"] option[value="omnivoice-clone-v1"]', { state: 'attached', timeout: 6000 })
  }
  if (stopOnly) {
    const denied = []
    const blockEngine = async route => { denied.push(route.request().url()); await route.abort() }
    const engine = /^https?:\/\/[^/]+:(8188|8000)(?:\/|$)/
    await page.route(engine, blockEngine)
    try {
      await boot({ width: 1456, height: 900 }, `
        const V = window.__v18;
        V.state.lines = [{ id: 'line_000000000001', character: 'Fisher', text: 'The tide is turning.', direction: '' }];
        V.voiceTakes = [
          { line_id: V.state.lines[0].id, request_id: 'voice-' + '1'.repeat(32), state: 'waiting', seed: 1 },
          { line_id: V.state.lines[0].id, studio_job_id: 'studio:00000000-0000-4000-8000-000000000002', state: 'running', progress: .4, seed: 2 }
        ];
        V.takes[0] = { ...V.takes[0], state: 'running', seconds: null, file: null, progress: .4 };`)
      const stopIn = async (testid, path, state) => {
        const row = page.locator(AU + `[data-testid="${testid}"][data-state="${state}"]`)
        await row.waitFor({ timeout: 6000 })
        const stop = row.getByRole('button', { name: /^Stop Take/ })
        const id = await row.getAttribute('data-id')
        const visible = await stop.isVisible()
        PL.step(visible, `AudioStop: ${path} has Stop in its existing ${state} row`)
        if (!visible) return
        const box = await row.boundingBox(), button = await stop.boundingBox()
        PL.step(button.height >= 24 && button.x >= box.x && button.x + button.width <= box.x + box.width &&
          button.y >= box.y && button.y + button.height <= box.y + box.height, `AudioStop: ${path} Stop fits its row`)
        if (PL.SHOTS) await page.screenshot({ path: `${PL.SHOTS}/audio-stop-${testid}-before.png` })
        await stop.focus()
        await stop.press('Enter')
        const cancelled = page.locator(AU + `[data-testid="${testid}"][data-id="${id}"][data-state="cancelled"]`)
        await cancelled.waitFor({ timeout: 6000 })
        const sent = await page.evaluate(path => window.__v18.calls.filter(c => c.url === path), path)
        PL.step(sent.length === 1 && sent[0].body.project_ref.project_id === PROJECT.project_id && sent[0].body.take_id === id &&
          !(await cancelled.getByRole('button', { name: /^Stop Take/ }).count()), `AudioStop: ${path} stops only ${id} and clears its action`)
        if (PL.SHOTS) await page.screenshot({ path: `${PL.SHOTS}/audio-stop-${testid}-after.png` })
      }
      await stopIn('aud-take', '/voice/stop', 'waiting')
      PL.step(await page.locator(AU + '[data-testid="aud-take"][data-state="running"]').count() === 1,
        'AudioStop: the other voice take is still running')
      await page.selectOption(AU + '[data-testid="aud-model"]', 'sa3-small-music-v1')
      await stopIn('mus-take', '/music/gen/stop', 'running')
      PL.step(await page.locator(AU + '[data-testid="mus-take"][data-state="ready"]').count() === 1,
        'AudioStop: the completed music take stays ready')
      await page.getByTestId('film-suite-jobs-toggle').click()
      const job = page.locator('[data-testid="film-suite-job"][data-job-id="studio:00000000-0000-4000-8000-000000000002"]')
      await job.locator('[data-testid="film-suite-job-cancel"]').click({ timeout: 6000 })
      await page.waitForSelector('[data-testid="film-suite-job"][data-state="cancelled"][data-job-id="studio:00000000-0000-4000-8000-000000000002"]', { timeout: 6000 })
      const voiceStops = await page.evaluate(() => window.__v18.calls.filter(c => c.url === '/voice/stop'))
      PL.step(voiceStops.length === 2 && voiceStops[1].body.take_id === 'studio:00000000-0000-4000-8000-000000000002',
        'AudioStop: Jobs stops the existing voice job by its ledger ID')
      PL.step(denied.length === 0, 'AudioStop: no request to a protected engine port')
    } finally { await page.unroute(engine, blockEngine); PL.frame = null }
    return
  }
  const facts = () => page.evaluate(s => {
    const q = sel => document.querySelector(s + sel), all = sel => [...document.querySelectorAll(s + sel)]
    const r = e => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right) } }
    const vis = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
    const body = q('.aud-body'), head = q('.aud-head'), foot = q('.aud-foot')
    const gen = q('[data-testid="aud-generate"]') || q('[data-testid="mus-generate"]')
    const probe = document.createElement('i'); probe.style.background = 'var(--fw-accent)'; (q('[data-testid="aud"]') || document.body).appendChild(probe); const acc = getComputedStyle(probe).backgroundColor; probe.remove()
    const prow = sec => all(`[data-testid="${sec}"] .fw-prow`).filter(vis).map(p => ({ l: (p.querySelector('.fw-lbl, label') || {}).textContent || '', v: (p.querySelector('.fw-pctl') || p).innerText.trim(), miss: p.dataset.missing === 'true' }))
    const secVal = id => { const e = q(`[data-testid="${id}"] .fw-sec-sum`); return e ? e.textContent : null }
    const secOpen = id => { const e = q(`[data-testid="${id}"]`); return e ? !e.classList.contains('is-collapsed') : null }
    const lane = id => { const e = q(`[data-testid="${id}"]`); return e ? { ...r(e), items: [...e.querySelectorAll('[data-x]')].map(i => ({ t: i.textContent, x: Math.round(i.getBoundingClientRect().left - e.querySelector('.mus-lane').getBoundingClientRect().left), at: Number(i.dataset.x) })), laneW: Math.round(e.querySelector('.mus-lane').getBoundingClientRect().width) } : null }
    return {
      noLineBtn: all('[data-testid="aud-add-line-empty"]').length, bodyText: body ? body.innerText.trim() : null, bodyButtons: body ? [...body.querySelectorAll('button')].filter(vis).length : null,
      status: (q('[data-testid="aud-status"]') || q('[data-testid="mus-status"]') || {}).textContent || '',
      plus: (() => { const b = q('[data-testid="aud-add-line"]'); return b ? { text: b.textContent.trim(), label: b.getAttribute('aria-label'), icon: b.classList.contains('fw-btn-icon'), inHead: !!(head && head.contains(b)), w: r(b).w, h: r(b).h } : null })(),
      line: q('[data-testid="aud-line"] select') ? q('[data-testid="aud-line"] select').selectedOptions[0].textContent : '',
      text: (() => { const t = q('[data-testid="aud-text"]'); return t ? { v: t.value, inv: t.getAttribute('aria-invalid'), dis: t.disabled } : null })(),
      textVal: secVal('aud-sec-text'), voiceVal: secVal('aud-sec-voice'), voiceRows: prow('aud-sec-voice'), from: all('[data-testid="aud-voice-source"] button').map(b => b.textContent),
      why: all('[data-testid="aud-why"], [data-testid="mus-why"]').length, footText: foot ? foot.innerText.replace(/\s+/g, ' ').trim() : '', footI: foot && foot.querySelector('.aud-foot-i') ? [...foot.querySelector('.aud-foot-i').children].map(e => e.textContent.trim()).filter(Boolean).join(' ') : '',
      // Design change w36-disabled 1 Audio (not a weakened check): an off Generate is aria-disabled, focusable, and names why.
      gen: gen ? { text: gen.textContent.trim(), dis: gen.disabled || gen.getAttribute('aria-disabled') === 'true', title: gen.title, accent: getComputedStyle(gen).backgroundColor === acc } : null,
      count: (() => { const c = q('[data-testid="aud-count"]') || q('[data-testid="mus-count"]'); return c ? c.selectedOptions[0].textContent : null })(),
      primaries: all('.fw-btn-primary').filter(vis).length, missing: all('[data-missing="true"]').filter(vis).map(e => e.dataset.testid || e.className),
      notesRows: prow('mus-sec-notes'), notesVal: secVal('mus-sec-notes'), notesTa: vis(q('[data-testid="mus-sec-notes"] textarea')), editNotes: !!q('[data-testid="mus-edit-notes"]'),
      stagesVal: secVal('mus-sec-stages'), stagesOpen: secOpen('mus-sec-stages'), musicVal: secVal('mus-sec-music'), musicRows: prow('mus-sec-music'),
      sums: all('.fw-sec-sum').filter(vis).map(e => e.textContent),
      lengthField: (() => { const e = q('[data-testid="mus-ctl-length"]'); if (!e) return null; const i = e.querySelector('input'); return { v: i && i.value, ph: i && i.placeholder, unit: (e.querySelector('.fw-num-u') || {}).textContent || '', steppers: e.querySelectorAll('.fw-num button').length } })(),
      tempo: (() => { const e = q('[data-testid="mus-notes-tempo"]'); return e ? { v: e.querySelector('input').value, unit: (e.querySelector('.fw-num-u') || {}).textContent || '', steppers: e.querySelectorAll('button').length } : null })(),
      bars: lane('mus-bars-lane'), sections: lane('mus-sections-lane'), notes: lane('mus-notes-lane'),
      laneOrder: all('.mus-sheet > .mus-row').map(e => e.dataset.testid), takeRows: all('[data-testid="mus-take"]').length
    }
  }, AU)
  const V = () => page.evaluate(() => window.__v18)

  for (const vp of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = vp.width
    await boot(vp)
    await paint(null)
    await page.selectOption(AU + '[data-testid="aud-model"]', 'omnivoice-clone-v1')
    let f = await facts()
    // ---- Item 1 (audit 1): no line = an empty sheet; the bar's "+" (icon, Add a line) is the one way in; no status prose.
    PL.step(f.noLineBtn === 0 && f.bodyButtons === 0 && f.bodyText === '' && f.status === '' && f.plus && f.plus.icon && f.plus.text === '' && f.plus.label === 'Add a line' && f.plus.inHead && f.plus.w === f.plus.h,
      `W18Acre ${W}: no line: the work area is an empty sheet (no button, no sentence), the bar holds one square "+" Add a line, no status text ${JSON.stringify({ btn: f.noLineBtn, bb: f.bodyButtons, body: f.bodyText, status: f.status, plus: f.plus })}`)
    // ---- Item 1 (audit 2, 3): Text composer always there; Voice rows; one Generate + "× 3"; the missing field marked, no footer prose.
    PL.step(f.text && !f.text.dis && f.text.inv === 'true' && f.why === 0 && !/No line|Line empty|No voice/.test(f.footText) && f.gen && f.gen.text === 'Generate' && f.gen.dis && /^Generate · /.test(f.gen.title) && f.count === '× 3' && f.primaries === 1,
      `W18Acre ${W}: no line: Text is a live composer marked missing, Generate (one primary, text "Generate", "× 3" beside it) is disabled with its reason in the tooltip, no footer prose ${JSON.stringify({ text: f.text, why: f.why, foot: f.footText, gen: f.gen, count: f.count, p: f.primaries })}`)
    if (f.text) { // the base has no Text field without a line: the steps below are red there without driving it
      await page.fill(AU + '[data-testid="aud-text"]', '[softer] The tide turns. {cue:sigh}')
      await page.locator(AU + '[data-testid="aud-text"]').blur()
      await page.waitForFunction(() => window.__v18.writes.length >= 1, null, { timeout: 4000 })
      await page.waitForSelector(AU + '[data-testid="aud-line"] select', { timeout: 4000 })
    }
    f = await facts()
    const w1 = ((await V()).writes[0] || { lines: [] }).lines
    PL.step(w1.length === 1 && w1[0].text === 'The tide turns. {cue:sigh}' && w1[0].direction === 'softer' && w1[0].character === 'Fisher' && f.line === 'Line 1 · Fisher' && f.text && f.text.inv !== 'true',
      `W18Acre ${W}: typing into Text starts Line 1 (one /voice/state/write, Fisher, direction kept apart) and the bar's line selector reads Line 1 · Fisher ${JSON.stringify({ w1, line: f.line })}`)
    PL.step(JSON.stringify(f.voiceRows.map(x => x.l)) === '["Character","From","Voice","Clip","Words"]' && JSON.stringify(f.from) === '["Clip","Text","Seed"]' && f.voiceRows[3].v === 'fisher_ref.wav' && f.voiceVal === 'Fisher · Clip' && f.textVal === '3 words',
      `W18Acre ${W}: Voice section rows Character · From (Clip | Text | Seed) · Voice · Clip · Words as board 2c, headers "Fisher · Clip" and "4 words" ${JSON.stringify({ rows: f.voiceRows, from: f.from, v: f.voiceVal, t: f.textVal })}`)
    PL.step(f.gen && !f.gen.dis && f.gen.accent && f.gen.text === 'Generate' && f.status === '0 takes' && /^Local( · about \d:\d\d)? Takes 1–3$/.test(f.footI),
      `W18Acre ${W}: with a line and a voice Generate is the accent primary; bar "0 takes"; footer "Local · Take 1" ${JSON.stringify({ gen: f.gen, status: f.status, foot: f.footI })}`)
    const tp = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="aud-transport"]'); if (!t) return null; const b = t.getBoundingClientRect(), tot = t.querySelector('[data-testid="aud-total"]'); return { h: Math.round(b.height), btns: [...t.querySelectorAll('.mus-tp-btns button')].map(x => x.getAttribute('aria-label')), ghosts: [...t.querySelectorAll('.mus-tp-btns button')].every(x => x.classList.contains('fw-btn-ghost') && x.classList.contains('fw-btn-icon')), clock: (t.querySelector('[data-testid="aud-clock"]') || {}).textContent, totalR: tot ? Math.round(b.right - tot.getBoundingClientRect().right) : null } }, AU)
    PL.step(tp && tp.h === 36 && JSON.stringify(tp.btns) === '["To start","Play","Play all takes in turn","Loop"]' && tp.ghosts && tp.clock === '0:00.000' && tp.totalR !== null && tp.totalR <= 16,
      `W18Acre ${W}: voice transport as board 2c: 36 px, time left, To start · Play · Play all takes in turn · Loop as ghost icons, the length at the right end ${JSON.stringify(tp)}`)
    if (PL.SHOTS) await page.screenshot({ path: `${PL.SHOTS}/w18acre-voice-${W}-dark.png` })
    await paint('light'); if (PL.SHOTS) await page.screenshot({ path: `${PL.SHOTS}/w18acre-voice-${W}-light.png` }); await paint(null)

    // ---- Item 2 (AUD-078/079/081): YuE2 fields.
    await page.selectOption(AU + '[data-testid="aud-model"]', 'yue2-song-v1')
    await page.waitForSelector(AU + '[data-testid="mus-create"][data-target="yue2-song-v1"] [data-testid="mus-take"]', { timeout: 6000 }).catch(() => {})
    f = await facts()
    const nr = f.notesRows
    PL.step(JSON.stringify(nr.map(x => x.l)) === '["Key","Tempo","Meter","Notes","From"]' && /^Bb major/.test(nr[0].v) && f.tempo && f.tempo.v === '71' && f.tempo.unit === 'BPM' && f.tempo.steppers === 2 && nr[2].v === '4/4' && /^\d+ notes · \d+ chords$/.test(nr[3].v) && nr[4].v === 'YuE2 · seed 831054' && !f.notesTa && f.editNotes && f.notesVal === 'Bb · 71 BPM · 4/4',
      `W18Acre ${W}: YuE2 notes as fields Key · Tempo (− / + BPM) · Meter · Notes · From, header "Bb · 71 BPM · 4/4", raw ABC only under Edit notes ${JSON.stringify({ nr, tempo: f.tempo, ta: f.notesTa, edit: f.editNotes, val: f.notesVal })}`)
    PL.step(f.stagesVal === 'Notes, then song' && f.stagesOpen === false && f.lengthField && f.lengthField.v === '' && f.lengthField.ph === 'Model' && f.lengthField.unit === '' && f.musicVal === 'Model length' && f.sums.every(t => !/\bboth\b|(^| · )0$|360\b/.test(t)),
      `W18Acre ${W}: Stages reads "Notes, then song" (collapsed), Length 0 reads "Model length" with unit s, no raw values in headers ${JSON.stringify({ st: f.stagesVal, open: f.stagesOpen, len: f.lengthField, sums: f.sums })}`)
    PL.step(f.gen && f.gen.dis && f.why === 0 && f.missing.length >= 1 && /^Local · about 0:14 Take 3$/.test(f.footI) && f.gen.text === 'Generate',
      `W18Acre ${W}: empty Style: Generate disabled, the field marked (${JSON.stringify(f.missing)}), footer "Local · about 0:14 · Take 3", no prose ${JSON.stringify({ gen: f.gen, why: f.why, foot: f.footText })}`)
    // ---- Item 3 (AUD-080): Bars, Sections and the chord row over the YuE2 takes, from the note plan.
    const bar = 16 * 60 / 71 / 4 // L:1/16, Q:1/4=71, M:4/4: 16 sixteenths a bar
    const b2 = f.bars && f.bars.items.find(i => i.t === '2' || i.at === 2)
    const sec = f.sections ? f.sections.items.map(i => i.t) : []
    const verseX = f.sections && f.sections.items[1] ? f.sections.items[1].x : -1
    const chords = f.notes ? f.notes.items.map(i => i.t) : []
    PL.step(f.bars && f.bars.h === 22 && f.sections && f.sections.h === 22 && f.notes && f.notes.h === 32 && JSON.stringify(f.laneOrder.slice(0, 3)) === '["mus-bars-lane","mus-sections-lane","mus-notes-lane"]' && f.takeRows === 2,
      `W18Acre ${W}: YuE2 lanes Bars 22 · Sections 22 · Notes 32 over the two takes ${JSON.stringify({ order: f.laneOrder, b: f.bars && f.bars.h, s: f.sections && f.sections.h, n: f.notes && f.notes.h })}`)
    const want2 = Math.round(bar / 30 * (f.bars ? f.bars.laneW : 0)), wantV = Math.round(4 * bar / 30 * (f.sections ? f.sections.laneW : 0))
    const lbl = f.bars ? f.bars.items.map(i => i.x) : []
    PL.step(f.bars && f.bars.items[0] && f.bars.items[0].t === '1' && (W === 496 || (b2 && Math.abs(b2.x - want2) <= 2)) && lbl.slice(1).every((x, i) => x - lbl[i] >= 20) && JSON.stringify(sec) === '["Intro","Verse"]' && Math.abs(verseX - wantV) <= 2,
      `W18Acre ${W}: bar numbers from the plan's bars (bar 2 at ${want2} px, labels >= 20 px apart), sections Intro | Verse from its % marks (Verse at ${wantV} px) ${JSON.stringify({ bars: f.bars && f.bars.items.slice(0, 6), sec: f.sections && f.sections.items })}`)
    PL.step(chords.length >= 3 && chords.every((c, i) => i === 0 || c !== chords[i - 1]) && chords[0] === 'Bb' && chords.includes('F/A') && chords.includes('Gm'),
      `W18Acre ${W}: the chord row names each chord where it changes, from the vocal voice (no Ins rests) ${JSON.stringify(chords)}`)
    if (W === 1600 && f.tempo) { // the base has no Tempo field: the steps above are red there
      // Tempo + rewrites Q: in the plan; Generate sings it (values.notes, stages song).
      await page.fill(AU + '[data-testid="mus-ctl-prompt"] textarea', 'folk ballad, female vocal')
      await page.fill(AU + '[data-testid="mus-ctl-lyrics"] textarea', '[verse]\nThe harbour lights are low tonight')
      await page.click(AU + '[data-testid="mus-notes-tempo"] button[aria-label="Raise Tempo"]')
      await page.click(AU + '[data-testid="mus-generate"]')
      await page.waitForFunction(() => window.__v18.music.length >= 1, null, { timeout: 4000 }).catch(() => {})
      const g = (await V()).music[0] || {}
      PL.step(g.values && /\nQ:1\/4=72\n/.test(g.values.notes || '') && g.values.stages === 'song' && /K:Bb/.test(g.values.notes),
        `W18Acre ${W}: Tempo + writes Q:1/4=72 into the plan and Generate sings it (values.notes, stages song) ${JSON.stringify(g.values || {}).slice(0, 160)}`)
      await page.click(AU + '[data-testid="mus-edit-notes"]')
      const ta = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="mus-sec-notes"] textarea'); return t && t.getClientRects().length ? t.value : null }, AU)
      PL.step(ta && /^X:1/.test(ta) && /Q:1\/4=72/.test(ta), `W18Acre ${W}: Edit notes shows the raw ABC (with the new tempo) ${String(ta).slice(0, 60)}`)
      await page.click(AU + '[data-testid="mus-edit-notes"]')
    }
    if (PL.SHOTS) await page.screenshot({ path: `${PL.SHOTS}/w18acre-yue2-${W}-dark.png` })
    await paint('light'); if (PL.SHOTS) await page.screenshot({ path: `${PL.SHOTS}/w18acre-yue2-${W}-light.png` }); await paint(null)
    // ---- Board 2d take lane: the wave in the Time view's sound colour, the loudness caption top-left above it.
    const lane = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="mus-take"][data-state="ready"]'); if (!t) return null; const w = t.querySelector('.fsp-snd-wave'), cap = t.querySelector('[data-testid="mus-take-cap"]'); const probe = document.createElement('i'); probe.style.color = 'var(--ui-cyan, #6f9ba6)'; t.appendChild(probe); const cyan = getComputedStyle(probe).color; probe.remove()
      return w && cap ? { wave: getComputedStyle(w).color, cyan, capBottom: Math.round(cap.getBoundingClientRect().bottom), waveTop: Math.round(w.getBoundingClientRect().top) } : null }, AU)
    PL.step(lane && lane.wave === lane.cyan && lane.capBottom <= lane.waveTop + 1, `W18Acre ${W}: a YuE2 take's wave is drawn in the sound colour with the loudness caption above it (board 2d) ${JSON.stringify(lane)}`)
    // ---- Item 2: Stable Audio 3 Music header and units.
    await page.selectOption(AU + '[data-testid="aud-model"]', 'sa3-small-music-v1')
    await page.waitForSelector(AU + '[data-testid="mus-create"][data-target="sa3-small-music-v1"] [data-testid="mus-take"]', { timeout: 6000 }).catch(() => {})
    f = await facts()
    PL.step(f.musicVal === '30 s · 100 BPM' && f.lengthField && f.lengthField.v === '30' && f.lengthField.unit === 's' && f.lengthField.steppers === 2 && /^Local · about 0:03 Take 3$/.test(f.footI),
      `W18Acre ${W}: Stable Audio 3 Music header "30 s · 100 BPM", Length 30 s with − / +, footer "Local · about 0:03 · Take 3" ${JSON.stringify({ v: f.musicVal, len: f.lengthField, foot: f.footText })}`)
  }
  // ---- w18-acre2 (owner review of 7cea034e): inspector fidelity, notes-only takes, take selection, the Edit tool row on
  // Create. Red on 7cea034e. A project with no character yet, and a notes-only YuE2 take (stage 1) after the two songs.
  const NO_CHAR = "window.__v18.targets.push({ id: 'foundation1-loop-v1', label: 'Foundation-1 Loop', engine: 'foundation1', engine_label: 'Foundation-1', stages: [{ id: 'loop', label: 'Loop', output: 'audio' }], health: { ready: true, reasons: [] }, controls: [{ id: 'instrument', label: 'Instrument', kind: 'text', default: '', max_chars: 120, required: true }, { id: 'bpm', label: 'BPM', kind: 'integer', default: 100, min: 40, max: 220, step: 1 }] });window.__v18.state.characters = {}; window.__v18.state.voices = []; window.__v18.takes.push(Object.assign({}, window.__v18.takes[2], { take_id: 'mtake_00000000aaaa', stages: ['notes'], stage: 'notes', seconds: null, expected_seconds: null, loudness: {}, peak: null, studio_job_id: null, file: null, created_at: 1790009999 }))"
  for (const vp of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = vp.width
    await boot(vp, NO_CHAR)
    await paint(null)
    await page.selectOption(AU + '[data-testid="aud-model"]', 'omnivoice-clone-v1')
    await page.fill(AU + '[data-testid="aud-text"]', 'The tide turns.')
    await page.locator(AU + '[data-testid="aud-text"]').blur()
    await page.waitForFunction(() => window.__v18.writes.length >= 1, null, { timeout: 4000 })
    await page.waitForSelector(AU + '[data-testid="aud-line"] select', { timeout: 4000 })
    const insp = () => page.evaluate(s => {
      const q = sel => document.querySelector(s + sel), all = sel => [...document.querySelectorAll(s + sel)]
      const vis = e => e && e.getClientRects().length && getComputedStyle(e).display !== 'none'
      const sec = id => { const e = q(`[data-testid="${id}"]`); if (!e) return null; const h = e.querySelector('.fw-sec-h'); return { btn: h && h.tagName === 'BUTTON', exp: h && h.getAttribute('aria-expanded'), caret: !!e.querySelector('.fw-sec-chev:not(.is-blank)') } }
      const files = q('[data-testid="aud-model-files"]')
      const ch = q('[data-testid="aud-character"]')
      return { titles: all('.aud-insp .fw-sec-t').filter(vis).map(e => e.textContent), model: !!q('[data-testid="aud-model"]'), filesBtn: !!q('[data-testid="aud-model-files-btn"]'), files: vis(files) ? files.textContent : '',
        line: q('[data-testid="aud-line"] select') ? q('[data-testid="aud-line"] select').selectedOptions[0].textContent : '', character: ch ? { v: ch.value, ph: ch.placeholder } : null,
        text: sec('aud-sec-text'), voice: sec('aud-sec-voice'), style: sec('mus-sec-prompt'), lyrics: sec('mus-sec-lyrics'), notes: sec('mus-sec-notes') }
    }, AU)
    let g = await insp()
    // Item 4: no "Model" heading over the bare dropdown + folder; the files row only when files are missing; no placeholder leak.
    PL.step(g.model && g.filesBtn && !g.titles.includes('Model') && g.files === '' && g.line === 'Line 1' && g.character && g.character.v === '' && g.character.ph === 'Character',
      `W18Acre2 ${W}: voice inspector: bare Model dropdown + folder (no "Model" heading), no "Model files Installed" row when installed, a line without character reads "Line 1" ${JSON.stringify({ t: g.titles, files: g.files, line: g.line, ch: g.character })}`)
    PL.step(g.text && g.text.btn && g.text.caret && g.text.exp === 'true' && g.voice && g.voice.btn && g.voice.caret && g.voice.exp === 'true',
      `W18Acre2 ${W}: Text and Voice carry a collapse caret (open) as board 2c ${JSON.stringify({ text: g.text, voice: g.voice })}`)
    if (g.voice && g.voice.btn) { await page.click(AU + '[data-testid="aud-sec-voice"] .fw-sec-h'); g = await insp() }
    PL.step(g.voice && g.voice.exp === 'false' && !(await page.$(AU + '[data-testid="aud-voice"]')), `W18Acre2 ${W}: the Voice caret collapses its rows ${JSON.stringify(g.voice)}`)
    // Item 6: the Edit tool row (View: Lanes, zoom −/+, Whole) above the ruler, Create-only tools out.
    const tools = () => page.evaluate(s => {
      const q = sel => document.querySelector(s + sel)
      const row = q('[data-testid="aud-toolrow"]'), ruler = q('[data-testid="aud-ruler"]') || q('[data-testid="mus-ruler"]')
      if (!row) return null
      const b = row.getBoundingClientRect()
      const shown = [...row.querySelectorAll('.atr-b')].filter(e => e.getClientRects().length).map(e => e.dataset.tool || e.dataset.testid)
      const body = q('.aud-body')
      return { h: Math.round(b.height), above: ruler ? Math.round(b.bottom) <= Math.round(ruler.getBoundingClientRect().top) : false, shown, scroll: body ? body.scrollWidth > body.clientWidth + 1 : null }
    }, AU)
    let t = await tools()
    PL.step(t && t.h === 36 && t.above && ['lanes', 'zoom-out', 'zoom-in', 'whole'].every(id => t.shown.includes(id)) && !t.shown.some(id => ['select', 'range', 'marker', 'beat', 'snap', 'snap-beats'].includes(id)) && t.scroll === false,
      `W18Acre2 ${W}: voice Create has the Edit tool row (36 px, above the ruler, Lanes · Zoom − / + · Whole; no Edit-only tools) ${JSON.stringify(t)}`)
    // ---- music: YuE2 with Style, Lyrics filled (like board 2d).
    await page.selectOption(AU + '[data-testid="aud-model"]', 'yue2-song-v1')
    await page.waitForSelector(AU + '[data-testid="mus-create"][data-target="yue2-song-v1"] [data-testid="mus-take"]', { timeout: 6000 })
    await page.fill(AU + '[data-testid="mus-ctl-prompt"] textarea', 'folk ballad, female vocal')
    await page.fill(AU + '[data-testid="mus-ctl-lyrics"] textarea', '[Verse]\nThe harbour lights are low tonight\n[Chorus]\nHold on')
    g = await insp()
    PL.step(!g.titles.includes('Model') && g.files === '' && [g.style, g.lyrics, g.notes].every(x => x && x.btn && x.caret && x.exp === 'true'),
      `W18Acre2 ${W}: music inspector: no "Model" heading, no files row, Style · Lyrics · Notes carry collapse carets ${JSON.stringify({ t: g.titles, s: g.style, l: g.lyrics, n: g.notes })}`)
    const from = await page.evaluate(s => { const e = [...document.querySelectorAll(s + '[data-testid="mus-sec-notes"] .fw-prow')].find(p => /From/.test(p.textContent)); if (!e) return null; const v = e.querySelector('.mus-lock'), txt = v.querySelector('.mus-lock-t') || v; const lh = parseFloat(getComputedStyle(v).lineHeight) || 16; return { h: Math.round(v.getBoundingClientRect().height), lh, clip: txt.scrollWidth > txt.clientWidth + 1, sw: txt.scrollWidth, cw: txt.clientWidth, vw: Math.round(v.getBoundingClientRect().width), pw: Math.round(v.parentElement.getBoundingClientRect().width), rw: Math.round(e.getBoundingClientRect().width), pad: getComputedStyle(v).paddingLeft + '/' + getComputedStyle(e.parentElement).padding, title: v.title, text: txt.textContent } }, AU)
    PL.step(from && from.text === 'YuE2 · seed 831054' && from.h <= Math.ceil(from.lh * 1.5) && (W === 496 ? (!from.clip || /YuE2 · seed 831054/.test(from.title)) : !from.clip),
      `W18Acre2 ${W}: From "YuE2 · seed 831054" on one line (${W === 496 ? 'may truncate with a tooltip' : 'not clipped'}) ${JSON.stringify(from)}`)
    if (W === 1600) {
      await page.setViewportSize({ width: 1456, height: 1000 })
      await page.waitForFunction(() => document.getAnimations().length === 0)
      const f2 = await page.evaluate(s => { const v = [...document.querySelectorAll(s + '[data-testid="mus-sec-notes"] .mus-lock')][0]; if (!v) return null; const txt = v.querySelector('.mus-lock-t') || v; return { h: Math.round(v.getBoundingClientRect().height), clip: txt.scrollWidth > txt.clientWidth + 1 } }, AU)
      PL.step(f2 && f2.h <= 24 && !f2.clip, `W18Acre2 1456: From stays on one line, not clipped ${JSON.stringify(f2)}`)
      await page.setViewportSize(vp)
    }
    // Item 2: the notes-only take draws its melody as the Notes lane's dashes, head "Take 3 · Notes", meta "Notes only".
    const no = await page.evaluate(s => {
      const row = [...document.querySelectorAll(s + '[data-testid="mus-take"]')].find(r => r.dataset.id === 'mtake_00000000aaaa'), lane = document.querySelector(s + '[data-testid="mus-bars-lane"] .mus-lane')
      if (!row || !lane) return null
      const L = row.querySelector('.mus-lane').getBoundingClientRect()
      const xs = [...row.querySelectorAll('.mus-note')].map(n => n.getBoundingClientRect().left - L.left)
      const plan = [...document.querySelectorAll(s + '[data-testid="mus-notes-lane"] .mus-note')].map(n => n.getBoundingClientRect().left - document.querySelector(s + '[data-testid="mus-notes-lane"] .mus-lane').getBoundingClientRect().left)
      return { head: (row.querySelector('[data-testid="mus-take-head"] b') || {}).textContent || '', cap: (row.querySelector('[data-testid="mus-take-cap"]') || {}).textContent || '', xs, plan, w: L.width, h: Math.round(row.getBoundingClientRect().height) }
    }, AU)
    const per = 16 * 60 / 71 / 4 / 30
    const soundingBars = no ? [...new Set(no.plan.map(x => Math.floor(x / no.w / per + 1e-6)))] : []
    const drawnBars = no ? new Set(no.xs.map(x => Math.floor(x / no.w / per + 1e-6))) : new Set()
    PL.step(no && no.head === 'Take 3 · Notes' && no.cap === 'Notes only' && no.h === 52 && soundingBars.length >= 3 && soundingBars.every(b => drawnBars.has(b)) && no.xs.length === no.plan.length,
      `W18Acre2 ${W}: a notes-only take draws its notes (>= 1 per sounding bar, ${soundingBars.length} bars) as the Notes lane's dashes, head "Take 3 · Notes", meta "Notes only" ${JSON.stringify(no && { head: no.head, cap: no.cap, n: no.xs.length, plan: no.plan.length, bars: soundingBars, drawn: [...drawnBars] })}`)
    // Item 5: the selected take keeps the sound colour; selection = the neutral row fill; meta LUFS only, peak in the tooltip.
    await page.click(AU + '[data-testid="mus-take"][data-state="ready"] [data-testid="mus-take-head"]')
    const sel = await page.evaluate(s => {
      const row = document.querySelector(s + '[data-testid="mus-take"][data-selected="true"]'); if (!row) return null
      const w = row.querySelector('.fsp-snd-wave'), cap = row.querySelector('[data-testid="mus-take-cap"]')
      const probe = document.createElement('i'); probe.style.color = 'var(--ui-cyan, #6f9ba6)'; probe.style.background = 'var(--fw-row-sel)'; row.appendChild(probe); const cs = getComputedStyle(probe); const cyan = cs.color, fill = cs.backgroundColor; probe.remove()
      return { wave: w ? getComputedStyle(w).color : '', cyan, bg: getComputedStyle(row).backgroundColor, fill, cap: cap ? cap.textContent : '', title: cap ? cap.title : '' }
    }, AU)
    PL.step(sel && sel.wave === sel.cyan && sel.bg === sel.fill && /^−?\d+\.\d LUFS$/.test(sel.cap) && /peak/.test(sel.title),
      `W18Acre2 ${W}: the selected take keeps the sound colour on the neutral row fill; meta "LUFS" only, peak in the tooltip ${JSON.stringify(sel)}`)
    t = await tools()
    PL.step(t && t.h === 36 && t.above && ['lanes', 'zoom-out', 'zoom-in', 'whole'].every(id => t.shown.includes(id)) && !t.shown.some(id => ['select', 'range', 'marker', 'beat', 'snap', 'snap-beats'].includes(id)) && t.scroll === false,
      `W18Acre2 ${W}: music Create has the Edit tool row above the ruler ${JSON.stringify(t)}`)
    if (t) {
      await page.click(AU + '[data-testid="mpro-zoom-in"]')
      await page.waitForFunction(s => { const b = document.querySelector(s + '.aud-body'); return b && b.scrollWidth > b.clientWidth + 1 }, AU, { timeout: 3000 }).catch(() => {})
      const zin = await tools()
      await page.click(AU + '[data-testid="mpro-whole"]')
      const zw = await tools()
      await page.click(AU + '[data-testid="aud-lanes"]')
      await page.click('[data-testid="aud-lane-bars"]')
      await page.keyboard.press('Escape')
      const bars = await page.$(AU + '[data-testid="mus-bars-lane"]')
      PL.step(zin.scroll === true && zw.scroll === false && !bars, `W18Acre2 ${W}: Zoom in widens the time (scrolls), Whole fits it again, the Lanes menu hides Bars ${JSON.stringify({ zin: zin.scroll, whole: zw.scroll, bars: !!bars })}`)
    }
    if (PL.SHOTS) await page.screenshot({ path: `${PL.SHOTS}/w18acre2-yue2-${W}-dark.png` })
    // Bench finding (w18-acre2): Foundation-1's empty Instrument (a short text in Sound) carries the mark like Style.
    await page.selectOption(AU + '[data-testid="aud-model"]', 'foundation1-loop-v1')
    await page.waitForSelector(AU + '[data-testid="mus-create"][data-target="foundation1-loop-v1"]', { timeout: 6000 })
    const f1 = await page.evaluate(s => { const i = document.querySelector(s + '[data-testid="mus-ctl-instrument"] input'), g = document.querySelector(s + '[data-testid="mus-generate"]'); return { inv: i && i.getAttribute('aria-invalid'), lbl: i ? getComputedStyle(i.closest('.mus-prow').querySelector('label')).color : '', gen: g && [g.disabled || g.getAttribute('aria-disabled') === 'true', g.title] } /* Design change w36-disabled 1 Audio (not a weakened check) */ }, AU)
    PL.step(f1.inv === 'true' && f1.gen && f1.gen[0] && f1.gen[1] === 'Generate · Instrument is empty', `W18Acre2 ${W}: Foundation-1 with no Instrument: the Instrument field is marked, Generate off with the reason in its tooltip ${JSON.stringify(f1)}`)
  }
  PL.frame = null
}
