'use strict'
// Film Suite page-live section Ace129 (--only Ace129). Audio Create with a fourth local music target whose
// controls the renderer has never seen by name: a long caption, lyrics, a score and a plan written back by the take
// (take_text), a maximum length with its hint, and sampling values in groups (`group`) that form their own collapsed
// sections with a reset. Model-agnostic: the fake target is drawn from its own `controls`, exactly as the backend
// answers /music/gen/targets (routes/music/generate_1.py, music_gen/targets.py public_target). Checks by hand what
// Hermes sends through continuo_music_gen_generate: the same body. No fixed waits: every step waits for a state.
module.exports = PL => async () => {
  const page = PL.page
  const SH = '[data-slot="shoot"] '
  const AU = SH + '[data-testid="fmu-create"] '
  const PROJECT = { project_id: 'prj_' + '9'.repeat(32), name: 'Harbour', revision: 1, approved_roots: ['C:/film'], shoot: { revision: 1, state: {} } }
  const THEMES = require('./music-themes.cjs')
  const paint = mode => page.evaluate(vars => { document.querySelectorAll('style[data-au-theme]').forEach(e => e.remove()); if (!vars) return; const st = document.createElement('style'); st.dataset.auTheme = 'x'; st.textContent = ':root{' + Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';') + '}html,body,#root{background:' + vars['--ui-bg-chrome'] + '!important}'; document.head.appendChild(st) }, mode ? THEMES[mode] : null)
  const ID = 'ace-music-flash-v1'

  const FAKE = () => {
    const M = window.__ace = { generated: [] }
    const ok = { ready: true, reasons: [] }
    const num = (id, label, group, kind, d, min, max, step) => ({ id, label, kind, default: d, min, max, step, group })
    const sampling = (stage, group, t, k, p, r, w) => [num(`${stage}_temperature`, 'Temperature', group, 'number', t, 0.05, 2, 0.05), num(`${stage}_top_k`, 'Top K', group, 'integer', k, 1, 1000, 1),
      num(`${stage}_top_p`, 'Top P', group, 'number', p, 0.01, 1, 0.01), { ...num(`${stage}_repetition_penalty`, 'Penalty', group, 'number', r, 1, 2, 0.005), hint: 'Repetition penalty: 1 is none' },
      { ...num(`${stage}_penalty_window`, 'Window', group, 'integer', w, 0, 100, 1), hint: 'Recent tokens checked for repetition: 0 is none' }]
    M.target = { id: 'ace-music-flash-v1', label: 'ACE Music V1 Flash', engine: 'ace_flash', engine_label: 'ACE Music Flash', headroom_db: -6, media_label: 'ACE Music Flash', health: ok,
      audio_format: { sample_rate: 48000, channels: 2 }, incompatible_flags: [{ flag: '--use-ck-attention', reason: 'Comfy Kitchen attention stops ACE Music Flash at the sampler' }],
      stages: [{ id: 'song', label: 'Song', output: 'audio' }, { id: 'notes', label: 'Score', output: 'text' }, { id: 'notes_plan', label: 'Score on the plan', output: 'text' }, { id: 'music', label: 'Song from the score', output: 'audio' }, { id: 'music_free', label: 'Song without a score', output: 'audio' }],
      controls: [{ id: 'caption', label: 'Caption', kind: 'text', default: '', max_chars: 4096, required: true }, { id: 'lyrics', label: 'Lyrics', kind: 'text', default: '', max_chars: 4096 },
        { id: 'notes', label: 'Score', kind: 'text', default: '', max_chars: 40000, take_text: true }, { id: 'plan', label: 'Plan', kind: 'text', default: '', max_chars: 4000, take_text: true },
        { id: 'stages', label: 'Stages', kind: 'choice', default: 'both', options: ['both', 'notes', 'song'] },
        { id: 'max_length', label: 'Max length', kind: 'number', default: 60, min: 0.08, max: 600, step: 0.04, hint: 'A ceiling: the model ends the song when it is done' },
        { id: 'seed', label: 'Seed', kind: 'integer', default: 42, min: 0, max: 2147483647, step: 1 },
        ...sampling('plan', 'Plan sampling', 1, 30, 0.9, 1, 0), ...sampling('abc', 'Score sampling', 0.7, 30, 0.9, 1.005, 100), ...sampling('music', 'Music sampling', 1, 100, 0.95, 1.2, 50),
        num('loop_depth', 'Loop depth', 'Language model', 'integer', 2, 1, 20, 1), num('max_abc_tokens', 'Score tokens', 'Language model', 'integer', 8192, 1, 8192, 1)] }
    const SCORE = 'X:1\nM:4/4\nL:1/8\nQ:1/4=92\nK:Am\n% verse\nV:1\n"Am"A2 c2 e2 c2|"F"F2 A2 c2 A2|"C"G2 c2 e2 c2|"G"B2 d2 g2 d2|]\nV:2\nA,4 E,4|F,4 C,4|C,4 G,4|G,4 D,4|]'
    const PLAN = 'bpm: 92\nkeyscale: A minor\ntimesignature: 4\nlanguage: en\nduration: 54.36'
    M.score = SCORE; M.plan = PLAN
    const sj = n => 'studio:' + String(n).padStart(8, '0') + '-0000-4000-8000-' + String(n).padStart(12, '0')
    const row = (n, o) => ({ take_id: 'mtake_' + String(n).padStart(12, '0'), target_id: 'ace-music-flash-v1', state: 'ready', stage: 'song', progress: 1, seed: 42 + n, by: 'artist', stages: ['song'],
      values: { caption: 'Warm acoustic folk' }, notes: SCORE, plan: PLAN, seconds: 54.36, expected_seconds: null, length_exact: true, max_seconds: 60, model_seconds: 54.36, peak: 0.49, clipped_samples: 0,
      loudness: { integrated_lufs: -18.2, true_peak_dbtp: -6.1, lra_lu: 4 }, sample_rate: 48000, channels: 2, file: 'C:/film/output/Music/ACE-Music-Flash/take' + n + '.flac', took_seconds: 31,
      recipe: null, studio_job_id: sj(n), error: null, code: null, created_at: 1790000000 + n * 60, warnings: [], ...o })
    M.takes = [row(1), row(2, { lyrics: '', warnings: [{ code: 'instrumental', message: 'No sung words: instrumental' }] }),
      row(3, { state: 'failed', progress: null, seconds: null, loudness: {}, studio_job_id: null, notes: null, plan: null, code: 'engine_flag_incompatible',
        error: 'The engine runs with --use-ck-attention: Comfy Kitchen attention stops ACE Music Flash at the sampler. ACE Music V1 Flash runs on an engine started without it' })]
    const peaks = Array.from({ length: 96 }, (_, i) => { const a = Math.abs(Math.sin(i / 6)) * 0.5 + 0.05; return [-a, a] })
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url.startsWith('/music/gen/')) {
        if (url === '/music/gen/targets') return { schema: 'studio.music-targets/1', targets: [JSON.parse(JSON.stringify(M.target))] }
        if (!b.project_ref) return { detail: [{ msg: 'Field required', loc: ['body', 'project_ref'] }] }
        if (url === '/music/gen/takes') return { schema: 'studio.music-takes/1', takes: JSON.parse(JSON.stringify(M.takes)) }
        if (url === '/music/gen/generate') {
          const unknown = Object.keys(b.values || {}).filter(k => !M.target.controls.some(c => c.id === k))
          if (unknown.length) return { error: { code: 'unknown_setting', message: `ACE Music Flash has no setting ${unknown[0]}` } }
          M.generated.push(JSON.parse(JSON.stringify(b)))
          return { target_id: 'ace-music-flash-v1', stages: ['song'], takes: [{ take_id: 'mtake_00000000beef', seed: 42, state: 'waiting' }], by: 'artist', warnings: [] }
        }
        return { error: { code: 'not_faked', message: 'not faked' } }
      }
      if (url.startsWith('/voice/')) {
        if (url === '/voice/targets') return { schema: 'studio.voice-targets/1', targets: [] }
        if (url === '/voice/state/read') return { schema: 'studio.voice-project/1', revision: 1, characters: {}, voices: [], lines: [], takes: {} }
        if (url === '/voice/takes') return { takes: [], revision: 1 }
        if (url === '/voice/history/read') return { entries: [] }
        return { error: { code: 'invalid_voice_request', message: 'not faked' } }
      }
      if (url === '/media/peaks') return { schema: 'studio.media-peaks/1', buckets: 96, peaks, duration_seconds: 54.36, item_id: null }
      if (url === '/media/marks/read') return { schema: 'studio.media-marks/1', owner_scope: b.owner_scope, exists: true, revision: 1, updated_at: null, items: {} }
      return prev(url, opts)
    }
  }
  const boot = async vp => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'music'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = true
    PL.savedStorage = { 'filmSuite.page.module': 'music', 'filmSuite.page.jobsOpen': false }
    await PL.install('full', { before: FAKE })
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 978 }) }, PROJECT)
    await page.click(SH + '[data-testid="aud-mode"] button:has-text("Create")', { timeout: 6000 })
    await page.waitForSelector(AU + '[data-testid="aud"][data-state="ready"]', { timeout: 6000 })
    await page.waitForSelector(AU + `[data-testid="aud-model"] option[value="${ID}"]`, { state: 'attached', timeout: 6000 })
    await page.selectOption(AU + '[data-testid="aud-model"]', ID)
    await page.waitForSelector(AU + `[data-testid="mus-create"][data-target="${ID}"] [data-testid="mus-take"]`, { timeout: 6000 })
  }
  const facts = () => page.evaluate(s => {
    const q = sel => document.querySelector(s + sel), all = sel => [...document.querySelectorAll(s + sel)]
    const vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
    const root = q('[data-testid="aud"]'), box = root ? root.getBoundingClientRect() : null
    const ctl = root ? [...root.querySelectorAll('button, select, textarea, input')].filter(vis) : []
    const sec = id => { const e = q(`[data-testid="mus-sec-${id}"]`); if (!e) return null; const v = e.querySelector('.fw-sec-val')
      return { open: !e.classList.contains('is-collapsed'), value: (v || {}).textContent || '', reset: !!e.querySelector('.fw-sec-reset'), clipped: v ? v.scrollWidth > v.clientWidth + 1 : false,
        rows: [...e.querySelectorAll('.mus-prow')].map(r => (r.dataset.testid || '').slice(8)) } }
    const body = q('.aud-insp-b')
    return {
      options: [...(q('[data-testid="aud-model"]') || { querySelectorAll: () => [] }).querySelectorAll('option')].map(o => o.textContent),
      controls: all('[data-testid^="mus-ctl-"]').filter(vis).map(e => e.dataset.testid.slice(8)),
      secs: { caption: sec('caption'), lyrics: sec('lyrics'), notes: sec('notes'), plan: sec('plan'), plans: sec('plan-sampling'), score: sec('score-sampling'), music: sec('music-sampling'), lm: sec('language-model'), stages: sec('stages') },
      planText: (q('[data-testid="mus-ctl-plan"] textarea') || {}).value || '',
      maxTip: (q('[data-testid="mus-ctl-max_length"] label') || {}).title || '',
      maxVal: (q('#mus-in-max_length') || {}).value || '', maxUnit: (q('[data-testid="mus-ctl-max_length"] .fw-num-u') || {}).textContent || '',
      takes: all('[data-testid="mus-take"]').map(t => ({ state: t.dataset.state, title: (t.querySelector('[data-testid="mus-take-head"]') || { title: '' }).title, dur: (t.querySelector('[data-testid="mus-take-dur"]') || {}).textContent || '' })),
      kv: all('[data-testid="mus-take-kv"] > span').map(e => e.textContent),
      stagesOpts: [...(q('#mus-in-stages') || { options: [] }).options].map(o => o.textContent),
      primaries: all('.fw-btn-primary').filter(vis).length,
      over: ctl.filter(e => { const b = e.getBoundingClientRect(); return b.right > box.right + 1 || b.left < box.left - 1 }).map(e => e.textContent || e.getAttribute('aria-label')),
      tiny: ctl.filter(e => e.type !== 'checkbox' && e.getBoundingClientRect().height < 24).map(e => `${e.textContent || e.getAttribute('aria-label')} ${Math.round(e.getBoundingClientRect().height)}`),
      hscroll: root ? root.scrollWidth > root.clientWidth + 1 : true,
      inspScroll: body ? { y: getComputedStyle(body).overflowY, more: body.scrollHeight > body.clientHeight } : null
    }
  }, AU)
  const A = () => page.evaluate(() => window.__ace)

  for (const vp of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = vp.width
    await boot(vp)
    await paint(null)
    let f = await facts()
    PL.step(f.options.includes('ACE Music Flash') && f.primaries === 1,
      `Ace129 ${W}: the fourth target is in the Model select under its engine label, one primary Generate ${JSON.stringify(f.options)}`)
    // Long texts first (caption, lyrics, score, plan), then Music (max length, seed), then one collapsed section per group.
    PL.step(['caption', 'lyrics', 'notes', 'plan', 'max_length', 'seed'].every(id => f.controls.includes(id)) && !f.controls.includes('music_temperature')
      && f.secs.plans && !f.secs.plans.open && f.secs.plans.value === 'Default' && f.secs.score && f.secs.music && f.secs.lm && !f.secs.lm.open
      && Object.values(f.secs).every(x => !x || !x.clipped),
      `Ace129 ${W}: caption, lyrics, score, plan, max length and seed shown; Plan, Score, Music sampling and Language model are collapsed sections reading Default ${JSON.stringify({ c: f.controls, s: f.secs })}`)
    PL.step(f.planText === (await A()).plan && f.secs.plan.value === '5 lines',
      `Ace129 ${W}: the Plan section shows the last take's plan (written by the model) ${JSON.stringify({ v: f.secs.plan, t: f.planText.slice(0, 40) })}`)
    PL.step(f.maxTip === 'Max length · double-click resets · A ceiling: the model ends the song when it is done' && f.maxVal === '60' && f.maxUnit === 's',
      `Ace129 ${W}: Max length 60 s carries its ceiling hint ${JSON.stringify({ tip: f.maxTip, v: f.maxVal, u: f.maxUnit })}`)
    PL.step(f.takes.length === 3 && f.takes[0].dur === '54.4 s' && /No sung words: instrumental/.test(f.takes[1].title) && f.takes[2].state === 'failed' && /--use-ck-attention/.test(f.takes[2].title),
      `Ace129 ${W}: takes show the model's length, the instrumental fact and the start-flag refusal in words ${JSON.stringify(f.takes)}`)
    PL.step(f.secs.stages && !f.secs.stages.open, `Ace129 ${W}: Stages is its own collapsed section ${JSON.stringify(f.secs.stages)}`)
    if (W === 1600) {
      await page.click(AU + '[data-testid="mus-tab-take"]')
      await page.waitForSelector(AU + '[data-testid="mus-take-kv"]', { timeout: 4000 })
      f = await facts()
      const kv = Object.fromEntries(f.kv.reduce((acc, v, i) => (i % 2 ? acc[acc.length - 1].push(v) : acc.push([v]), acc), []))
      PL.step(kv['Max length'] === '1:00.000' && kv.Format === '48 kHz · stereo' && kv.Length === '0:54.360',
        `Ace129 ${W}: the Take tab names the ceiling, the length the model chose and 48 kHz stereo ${JSON.stringify(kv)}`)
      if (PL.SHOTS) await page.screenshot({ path: PL.SHOTS + '/ace129-take-1600-dark.png' })
      await page.click(AU + '[data-testid="mus-tab-settings"]')
      await page.waitForSelector(AU + '[data-testid="mus-sec-music-sampling"]', { timeout: 4000 })
      // Open Music sampling, change Temperature: the section reads "1 changed" with its reset; Generate sends it.
      await page.click(AU + '[data-testid="mus-sec-music-sampling"] .fw-sec-h')
      await page.waitForSelector(AU + '#mus-in-music_temperature', { timeout: 4000 })
      await page.fill(AU + '#mus-in-music_temperature', '0.9')
      await page.waitForFunction(s => /^Edited$/.test((document.querySelector(s + '[data-testid="mus-sec-music-sampling"] .fw-sec-val') || {}).textContent || ''), AU, { timeout: 4000 })
      f = await facts()
      PL.step(f.secs.music.open && f.secs.music.value === 'Edited' && f.secs.music.reset && !f.secs.music.clipped
        && JSON.stringify(f.secs.music.rows) === '["music_temperature","music_top_k","music_top_p","music_repetition_penalty","music_penalty_window"]'
        && f.inspScroll && /auto|scroll/.test(f.inspScroll.y),
        `Ace129 ${W}: a changed sampling value marks its section (value whole, with a reset); its five rows are in the scrolling inspector ${JSON.stringify({ m: f.secs.music, s: f.inspScroll })}`)
      const labelsCut = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="mus-sec-music-sampling"] .mus-prow > label, ' + s + '[data-testid="mus-sec-language-model"] .mus-prow > label')].filter(l => l.scrollWidth > l.clientWidth + 1).map(l => l.textContent), AU)
      const planCut = await page.evaluate(s => { const a = document.querySelector(s + '[data-testid="mus-ctl-plan"] textarea'); return a ? a.scrollHeight > a.clientHeight + 1 : true }, AU)
      PL.step(labelsCut.length === 0 && !planCut, `Ace129 ${W}: every sampling label fits its column and the plan shows all its lines ${JSON.stringify({ labelsCut, planCut })}`)
      await page.evaluate(s => { const r = document.querySelector(s + '[data-testid="mus-ctl-music_penalty_window"]'); if (r) r.scrollIntoView({ block: 'end' }) }, AU)
      await page.waitForFunction(s => { const r = document.querySelector(s + '[data-testid="mus-ctl-music_penalty_window"]'), b = document.querySelector(s + '.aud-insp-b'); if (!r || !b) return false; const x = r.getBoundingClientRect(), y = b.getBoundingClientRect(); return x.bottom <= y.bottom + 1 && x.top >= y.top - 1 }, AU, { timeout: 4000 })
      if (PL.SHOTS) await page.screenshot({ path: PL.SHOTS + '/ace129-sampling-rows-1600-dark.png' })
      if (PL.SHOTS) await page.screenshot({ path: PL.SHOTS + '/ace129-sampling-1600-dark.png' })
      await page.fill(AU + '[data-testid="mus-ctl-caption"] textarea', 'Warm acoustic folk with a slow build')
      await page.fill(AU + '[data-testid="mus-ctl-lyrics"] textarea', '')
      await page.click(AU + '[data-testid="mus-generate"]')
      await page.waitForFunction(() => window.__ace.generated.length >= 1, null, { timeout: 4000 })
      const g = (await A()).generated[0]
      const keys = Object.keys(g.values).sort()
      // Untouched lyrics are left out: the target's default is the empty text (instrumental), the same value Hermes may send.
      PL.step(g.target_id === ID && g.values.caption === 'Warm acoustic folk with a slow build' && g.values.music_temperature === 0.9 && (g.values.lyrics || '') === '' && g.count === 1
        && keys.every(k => ['caption', 'lyrics', 'music_temperature'].includes(k)) && g.project_ref.project_id === PROJECT.project_id,
        `Ace129 ${W}: Generate posts the body Hermes sends (caption, no lyrics = instrumental, the changed sampling value; nothing else) ${JSON.stringify(g)}`)
      // Reset the group: every sampling value goes back to its default and the reset disappears.
      await page.click(AU + '[data-testid="mus-sec-music-sampling-reset"]')
      await page.waitForFunction(s => ((document.querySelector(s + '[data-testid="mus-sec-music-sampling"] .fw-sec-val') || {}).textContent || '') === 'Default', AU, { timeout: 4000 })
      f = await facts()
      PL.step(!f.secs.music.reset && f.secs.music.value === 'Default', `Ace129 ${W}: the group reset brings its values back to the defaults ${JSON.stringify(f.secs.music)}`)
      // Stages "song" without an edit sends the shown score and the plan it was written on.
      await page.click(AU + '[data-testid="mus-sec-stages"] .fw-sec-h')
      await page.waitForSelector(AU + '#mus-in-stages', { timeout: 4000 })
      f = await facts()
      PL.step(JSON.stringify(f.stagesOpts) === '["Score, then song","Score only","Song from the score"]', `Ace129 ${W}: the Stages words name the Score ${JSON.stringify(f.stagesOpts)}`)
      await page.selectOption(AU + '#mus-in-stages', 'song')
      await page.click(AU + '[data-testid="mus-generate"]')
      await page.waitForFunction(() => window.__ace.generated.length >= 2, null, { timeout: 4000 })
      const g2 = (await A()).generated[1]
      PL.step(g2.values.stages === 'song' && g2.values.notes === (await A()).score && g2.values.plan === (await A()).plan,
        `Ace129 ${W}: Song from the score sends the shown score and its plan ${JSON.stringify(g2.values).slice(0, 220)}`)
      // An edited plan goes as written; the section says Edited and offers the take's plan back.
      await page.fill(AU + '[data-testid="mus-ctl-plan"] textarea', 'bpm: 120\nkeyscale: A minor')
      await page.waitForFunction(s => ((document.querySelector(s + '[data-testid="mus-sec-plan"] .fw-sec-val') || {}).textContent || '') === 'Edited', AU, { timeout: 4000 })
      await page.click(AU + '[data-testid="mus-generate"]')
      await page.waitForFunction(() => window.__ace.generated.length >= 3, null, { timeout: 4000 })
      const g3 = (await A()).generated[2]
      PL.step(g3.values.plan === 'bpm: 120\nkeyscale: A minor', `Ace129 ${W}: an edited plan is sent as written ${JSON.stringify(g3.values.plan)}`)
      if (PL.SHOTS) await page.screenshot({ path: PL.SHOTS + '/ace129-1600-dark.png' })
      await paint('light'); if (PL.SHOTS) await page.screenshot({ path: PL.SHOTS + '/ace129-1600-light.png' }); await paint(null)
    }
    f = await facts()
    PL.step(f.over.length === 0 && f.tiny.length === 0 && !f.hscroll, `Ace129 ${W}: nothing outside the page, every control >= 24 px, no horizontal scroll ${JSON.stringify({ over: f.over, tiny: f.tiny, h: f.hscroll })}`)
    if (W === 496 && PL.SHOTS) { await page.screenshot({ path: PL.SHOTS + '/ace129-496-dark.png' }); await paint('light'); await page.screenshot({ path: PL.SHOTS + '/ace129-496-light.png' }); await paint(null) }
  }
  PL.frame = null
}
