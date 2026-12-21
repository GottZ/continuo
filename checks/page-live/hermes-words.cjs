'use strict'
// Continuo page-live section W39Words (lane w39-words; --only W39Words). What Hermes did, in the editor's words.
// 1. The "Hermes did" line under the Cut viewer, for the six-op write of the hero picture (stored with the old raw
//    label "Hermes: fit_to_fill, freeze_frame, link_sound, place_audio, trim_to_picture, add_marker"), at 1456 and 496,
//    dark and light: no op name, the label in phrases, the visible text ends on a whole " · " segment (no value cut),
//    scrollWidth <= clientWidth, the tooltip holds the whole line.
// 1b. Ctrl+Z on that write: the note and the undo label read in phrases.
// 3. Guard (lane w39-p2-detail): no raw text, no number without its unit, in the line and the History rows (1456, 496).
// 2. History rows (1456 and 1024, dark and light): a stored old label reads in the same phrases, a long label shows whole
//    phrases (+N) or whole words (…) and never overflows; the tooltip holds the whole label.
// Fixture checks/fixtures/timeline/sample-cut.json; the fake apply runs the REAL ops twin (timeline-fake.cjs). W39_SHOTS=DIR
// keeps a crop of the line at 1456 dark (w39-line-<W39_TAG>.png).
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
const { theme } = require('../lib/frame-measure.cjs')

module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page
  const TL = '[data-slot="timeline"] '
  const INSP = TL + '[data-testid="tl-inspector"]'
  const ROOT = path.join(__dirname, '..', '..')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'timeline', 'sample-cut.json'), 'utf8'))
  const PROJECT = { project_id: 'prj_' + '3'.repeat(32), name: 'One Sec', revision: 1, shoot: { revision: 1, state: {} } }
  const RAW = 'Hermes: fit_to_fill, freeze_frame, link_sound, place_audio, trim_to_picture, add_marker'
  const WORDED = 'Fit to fill, Freeze frame, Detach sound +3 edits'
  const before = JSON.parse(JSON.stringify(SAMPLE_CUT.state))
  const v1 = st => st.timelines[0].tracks[0].items
  v1(before)[3].label = '4 Arrival'; v1(before)[5].label = '6 One sec'
  const after = JSON.parse(JSON.stringify(before))
  v1(after)[3].duration_frames = 5; v1(after)[5].duration_frames = 29
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && url === '/projects/timeline/refs') return { refs: [] }
      if (T && url.startsWith('/projects/timeline/')) {
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-11-11T15:59:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: [] }
        if (url === '/projects/timeline/revisions' && body.revision === undefined) return { revisions: (T.hist || []).slice() }
        if (url === '/projects/timeline/revisions') { const kept = T.kept && T.kept[body.revision]; return kept ? { exists: true, revision: body.revision, updated_at: '2026-11-11T15:50:00Z', label: '', by: 'artist', state: kept } : { error: { code: 'revision_unknown', message: 'not kept' } } }
        if (url === '/projects/timeline/apply') return window.__tlApply(T, body)
        if (url === '/projects/timeline/write') {
          if (body.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'the timeline is at revision ' + T.revision } }
          T.kept[T.revision] = T.state; T.revision += 1; T.state = body.state; T.by = body.by; T.label = body.label
          return { revision: T.revision, updated_at: '2026-11-11T16:00:00Z', created: [], removed: [], changed: [] }
        }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
  }
  const boot = async (vp, extra) => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = false
    await PL.install('full', { before: [INJECT, FAKE] })
    await page.evaluate(x => { window.__tl = Object.assign({ calls: [], revision: 1, state: null, sources: [], kept: {}, applied: [], hist: [] }, x) }, extra)
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 3901 }) }, PROJECT)
    await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
  }
  const settled = () => page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'), null, { timeout: 3000 }).catch(() => {})

  // ---- 1. The line under the viewer ----
  for (const vp of [{ width: 1456, height: 900 }, { width: 496, height: 790 }]) for (const mode of ['dark', 'light']) {
    const at = `W39W line ${vp.width} ${mode}`
    await boot(vp, { state: after, revision: 2, by: 'hermes', label: RAW, kept: { 1: before } })
    await theme(page, mode)
    await page.waitForSelector(TL + '[data-testid="tl-hermes-text"]', { timeout: 8000 }).catch(() => {})
    await settled()
    const L = await page.evaluate(s => {
      const t = document.querySelector(s + '[data-testid="tl-hermes-text"]')
      if (!t) return null
      return { text: t.textContent, title: t.title, sw: t.scrollWidth, cw: t.clientWidth, whole: t.dataset.whole === undefined ? null : Number(t.dataset.whole) }
    }, TL)
    if (!L) { PL.step(false, `${at}: the Hermes line shows`); continue }
    const lines = L.title.split('\n'), head = lines[0]
    const m = /^Hermes \d\d:\d\d · (.*)$/.exec(head)
    PL.step(Boolean(m) && m[1] === WORDED && !/_/.test(L.text) && !/_/.test(L.title),
      `${at}: the line names the edit in phrases ("${m && m[1]}"), no op name in text or tooltip ${JSON.stringify(L.text)}`)
    // The visible text is the head, or the head and whole detail segments: each one a whole line of the tooltip, or
    // "+N more" counting the rest.
    const detail = L.text.startsWith(head + ': ') ? L.text.slice(head.length + 2).split(' · ') : null
    // Without detail the label alone, or its whole phrases with the count of the rest: "Fit to fill, Freeze frame +4"
    // (the six ops are six phrases), nothing cut.
    const ALL = ['Fit to fill', 'Freeze frame', 'Detach sound', 'Place sound', 'Trim song to picture', 'Add marker']
    const pre = head.slice(0, head.length - (m ? m[1].length : 0))
    const labelOnly = [...Array(ALL.length).keys()].map(k => pre + ALL.slice(0, k + 1).join(', ') + (k + 1 < ALL.length ? ` +${ALL.length - k - 1} edit${ALL.length - k - 1 === 1 ? '' : 's'}` : ''))
    const okDetail = detail ? detail.every((seg, i) => lines.includes(seg) || (/^\+\d+ more changes?$/.test(seg) && i === detail.length - 1)) : (L.text === head || labelOnly.includes(L.text))
    PL.step(okDetail && !/…/.test(detail ? detail.join('') : ''), `${at}: the visible text ends on a whole segment, no value cut ${JSON.stringify({ text: L.text, segs: detail })}`)
    PL.step(L.sw <= L.cw, `${at}: nothing hidden past the edge (scrollWidth ${L.sw} <= clientWidth ${L.cw})`)
    PL.step(lines.length >= 5 && lines.slice(1).every(x => x.length > 0) && lines.some(x => /^4 Arrival 8 f → 5 f$/.test(x)) && lines.some(x => /^length \d+ f → \d+ f$/.test(x)),
      `${at}: the tooltip holds the whole line (${lines.length} lines) ${JSON.stringify(lines.slice(0, 6))}`)
    if (vp.width === 496) PL.step(L.whole > 0, `${at}: at 496 the line drops whole segments to fit (form ${L.whole})`)
    if (vp.width === 1456 && mode === 'dark' && process.env.W39_SHOTS) {
      fs.mkdirSync(process.env.W39_SHOTS, { recursive: true })
      await page.locator(TL + '[data-testid="tl-hermes"]').screenshot({ path: path.join(process.env.W39_SHOTS, `w39-line-${process.env.W39_TAG || 'after'}.png`) }).catch(() => {})
    }
    await PL.shot(`w39-words-line-${vp.width}-${mode}`)
    await theme(page, 'dark')
  }

  // ---- 1b. Ctrl+Z on that stored old label: the note and the undo revision's label read in phrases ----
  {
    const at = 'W39W undo 1456 dark'
    await boot({ width: 1456, height: 900 }, { state: after, revision: 2, by: 'hermes', label: RAW, kept: { 1: before } })
    await page.waitForSelector(TL + '[data-testid="tl-hermes"]', { timeout: 8000 }).catch(() => {})
    await page.evaluate(s => document.querySelector(s + '[data-testid="tl"]').focus(), TL)
    await page.keyboard.press('Control+z')
    await page.waitForFunction(() => window.__tl.revision === 3, null, { timeout: 5000 }).catch(() => {})
    await page.waitForSelector(TL + '[data-testid="tl-edit-note"]', { timeout: 4000 }).catch(() => {})
    const u = await page.evaluate(s => ({ note: (document.querySelector(s + '[data-testid="tl-edit-note"]') || {}).textContent || '', label: window.__tl.label, rev: window.__tl.revision }), TL)
    PL.step(u.rev === 3 && u.note === `Undone: Hermes: ${WORDED}` && u.label === `Undo Hermes: ${WORDED}`, `${at}: Ctrl+Z on a stored raw-name write says what it undid in phrases ${JSON.stringify(u)}`)
  }

  // ---- 2. History rows ----
  const LONG = 'Hermes: extend Take 2 by one beat and move Take 12 to the downbeat of the second chorus'
  const OLDCUT = 'Hermes: trim, add_transition, add_marker, set_gain, set_fades, place_audio, link_sound, set_volume_key, move, roll, slip, slide, set_aud'
  const HIST = [
    { revision: 5, label: RAW, by: 'hermes', updated_at: '2026-11-11T15:59:00Z' },
    { revision: 4, label: OLDCUT, by: 'hermes', updated_at: '2026-11-11T15:40:00Z' },
    { revision: 3, label: LONG, by: 'hermes', updated_at: '2026-11-11T15:30:00Z' },
    { revision: 2, label: 'Hermes: Fit to fill, Freeze frame, Detach sound, Place sound, Trim song to picture +1', by: 'hermes', updated_at: '2026-11-11T15:20:00Z' },
    { revision: 1, label: 'Sound on: Take 1', by: 'artist', updated_at: '2026-11-11T15:00:00Z' }]
  for (const vp of [{ width: 1456, height: 900 }, { width: 1024, height: 768 }]) for (const mode of ['dark', 'light']) {
    const at = `W39W history ${vp.width} ${mode}`
    await boot(vp, { state: before, revision: 5, by: 'artist', label: '', hist: HIST })
    await theme(page, mode)
    if (!(await page.evaluate(s => Boolean(document.querySelector(s)), INSP))) { PL.step(false, `${at}: the inspector is docked`); continue }
    await page.click(TL + '[data-testid="tl-insp-tab-history"]')
    await page.waitForFunction(s => document.querySelectorAll(s + ' [data-testid="tl-insp-history"] li').length === 5, INSP, { timeout: 4000 }).catch(() => {})
    await settled()
    const rows = await page.evaluate(s => [...document.querySelectorAll(s + ' [data-testid="tl-insp-history"] li')].map(l => {
      const w = l.querySelector('[data-testid="tl-insp-history-what"]') || l.querySelector('.fw-hrow-what')
      return { rev: l.dataset.revision, text: w.textContent, sw: w.scrollWidth, cw: w.clientWidth, title: l.title.split('\n')[0] }
    }), INSP)
    const by = Object.fromEntries(rows.map(r => [r.rev, r]))
    PL.step(rows.length === 5 && rows.every(r => !/_/.test(r.text) && !/_/.test(r.title)), `${at}: no History row shows an op name, the stored old labels included ${JSON.stringify(rows.map(r => r.text))}`)
    PL.step(Boolean(by[5]) && by[5].title === `${WORDED} · Version 5` && Boolean(by[4]) && by[4].title === 'Trim, Add transition, Add marker +10 edits · Version 4',
      `${at}: a stored old label maps through the phrase table (the cut old list counts its fragment) ${JSON.stringify([by[5] && by[5].title, by[4] && by[4].title])}`)
    PL.step(rows.every(r => r.sw <= r.cw), `${at}: every row label fits its width (scrollWidth <= clientWidth) ${JSON.stringify(rows.map(r => [r.rev, r.sw, r.cw]))}`)
    // Shown text: the whole label, or a shorter form of whole parts: phrases with +N, or whole words with "…".
    const wholeForm = r => { const full = r.title.replace(/ · Version \d+$/, ''); if (r.text === full) return true
      if (/ \+\d+ edits?$/.test(r.text)) { const ps = r.text.replace(/ \+\d+ edits?$/, '').split(', '); return full.startsWith(ps.join(', ')) && full.slice(ps.join(', ').length).startsWith(',') }
      if (r.text.endsWith('…')) { const ws = r.text.slice(0, -1); return full.startsWith(ws) && /^[\s,;:·–-]/.test(full.slice(ws.length)) }
      return false }
    PL.step(rows.length === 5 && rows.every(wholeForm), `${at}: a row never ends in a cut word: whole phrases + N or whole words … ${JSON.stringify(rows.map(r => r.text))}`)
    PL.step(Boolean(by[3]) && by[3].title === LONG.replace(/^Hermes: /, '') + ' · Version 3', `${at}: the tooltip holds the whole label ${JSON.stringify(by[3] && by[3].title)}`)
    await PL.shot(`w39-words-history-${vp.width}-${mode}`)
    await theme(page, 'dark')
  }

  // ---- 3. Guard (lane w39-p2-detail): rules 3 and 1 on the change line and the History rows ----
  // Nothing raw (no underscores, ids, hashes, undefined/null/NaN, JSON) and no number without its unit: every number in
  // the line's text and tooltip and in every History row is a time (HH:MM), a frame count "N f", a percentage, a
  // version or a count that names what it counts ("+N edits", "+N more changes"). Red on 6c5dc76f: "starts 96 → 72",
  // a bare "+3" (the label) and "+4 more" (the line).
  const RAW_RE = /[a-z]+_[a-z]+|\b(?:undefined|null|NaN)\b|[{}"]|\b[0-9a-f]{12,}\b|\b(?:prj|job|imgjob|line|s)-?_[0-9a-z]+/
  const unitless = text => {
    const bad = []
    const re = /[+−-]?\d+(?:[.:]\d+)*/g
    let m
    while ((m = re.exec(text))) {
      const tok = m[0], rest = text.slice(m.index + tok.length), prev = text.slice(0, m.index)
      if (/^\d\d:\d\d$/.test(tok)) continue // a time of day
      if (/^ f\b/.test(rest) || /^ %/.test(rest) || /^ (?:edits?|more changes?)\b/.test(rest)) continue
      if (/Version $/.test(prev)) continue
      if (/^\d+$/.test(tok) && /^ [A-Z]/.test(rest) && /(^|[·:,] ?|\n)$/.test(prev)) continue // a clip named "4 Arrival"
      if (/[A-Za-z]$/.test(prev) || /\b[A-Z][a-z]+ $/.test(prev)) continue // part of a name ("V1", "Take 5", "Clip 2")
      bad.push(tok + rest.slice(0, 8))
    }
    return bad
  }
  for (const vp of [{ width: 1456, height: 900 }, { width: 496, height: 790 }]) {
    const at = `W39W guard ${vp.width}`
    await boot(vp, { state: after, revision: 2, by: 'hermes', label: RAW, kept: { 1: before }, hist: HIST })
    await page.waitForSelector(TL + '[data-testid="tl-hermes-text"]', { timeout: 8000 }).catch(() => {})
    await settled()
    const L = await page.evaluate(s => { const t = document.querySelector(s + '[data-testid="tl-hermes-text"]'); return t ? { text: t.textContent, title: t.title } : null }, TL)
    if (!L) { PL.step(false, `${at}: the Hermes line shows`); continue }
    const bad = [...unitless(L.text), ...unitless(L.title)]
    PL.step(!RAW_RE.test(L.text) && !RAW_RE.test(L.title), `${at}: the change line shows nothing raw ${JSON.stringify(L.text)}`)
    PL.step(bad.length === 0, `${at}: every number in the change line and its tooltip carries its unit or says what it counts ${JSON.stringify(bad)}`)
    if (vp.width === 1456) {
      await page.click(TL + '[data-testid="tl-insp-tab-history"]').catch(() => {})
      await page.waitForFunction(s => document.querySelectorAll(s + ' [data-testid="tl-insp-history"] li').length >= 5, INSP, { timeout: 4000 }).catch(() => {})
      const rows = await page.evaluate(s => [...document.querySelectorAll(s + ' [data-testid="tl-insp-history"] li')].map(l => ({ text: (l.querySelector('[data-testid="tl-insp-history-what"]') || l).textContent, title: l.title })), INSP)
      const rbad = rows.flatMap(r => [...unitless(r.text), ...unitless(r.title.split('\n')[0])])
      PL.step(rows.length >= 5 && rows.every(r => !RAW_RE.test(r.text) && !RAW_RE.test(r.title)), `${at}: no History row shows anything raw ${JSON.stringify(rows.map(r => r.text))}`)
      PL.step(rows.length >= 5 && rbad.length === 0, `${at}: every number in a History row carries its unit or says what it counts ${JSON.stringify(rbad)}`)
    }
  }
  PL.frame = null
}
