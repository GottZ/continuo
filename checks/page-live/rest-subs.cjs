'use strict'
// Film Suite page-live section W24RestSubs (--only W24RestSubs), lane w24-rest, CUT-181: switching the shown cut
// (Active cut picker) shows THAT cut's subtitles on ST1 at once. Base: the Cut page read /projects/subtitles/read
// without timeline_id (the stored active cut), so ST1 kept the first cut's cues after a switch until a later poll.
// Reference: Resolve - each timeline carries its own subtitle tracks; switching the timeline switches them.
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page, at = 'W24RestSubs'
  const TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const SAMPLE_CUT = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'timeline', 'sample-cut.json'), 'utf8'))
  const STATE = JSON.parse(JSON.stringify(SAMPLE_CUT.state))
  const second = JSON.parse(JSON.stringify(STATE.timelines[0])); second.id = 'tl_2'; second.name = 'Cut 2'
  STATE.timelines.push(second)
  const PROJECT = { project_id: 'prj_' + '8'.repeat(32), name: 'Harbour', revision: 1, shoot: { revision: 1, state: {} } }
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  const FAKE = () => {
    const base = window.fakeRest
    const style = { preset: 'classic', font: 'sans', size: 5, color: '#FFFFFF', highlight: '#FFFFFF', background: '#000000', background_opacity: 0.6, outline: 0, outline_color: '#000000', x: 50, y: 92, uppercase: false, active_word: false }
    const rules = { max_chars: 42, lines: 2, min_seconds: 1, max_seconds: 7, cps: 17, gap_frames: 2, max_words: 0, pause_seconds: 0.7, linger_seconds: 0.5, chain_seconds: 0.5 }
    const CUES = { tl_1: [{ id: 'st-00000001', start: 30, end: 70, text: 'First cut line' }], tl_2: [{ id: 'st-00000002', start: 100, end: 160, text: 'Second cut line' }] }
    window.__subsReads = []
    window.__subsApplies = []
    window.__subsLocked = false
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if ((url === '/projects/subtitles/read' || url === '/projects/subtitles/apply') && body.subtitle_binding !== 'a'.repeat(64)) throw new Error('Unbound ST1 request')
      if (url === '/projects/subtitles/read') {
        window.__subsReads.push(body.timeline_id || null)
        const id = body.timeline_id || T.state.active
        const cues = (CUES[id] || []).map(c => ({ ...c, lines: [c.text], words: [], qc: [], edited: false, by: 'transcription' }))
        return { ok: true, reason_code: null, revision: 1, timeline_id: id, rate: { num: 24, den: 1 }, total_frames: 314, format: { width: 1280, height: 704 }, cuts: [],
          track: { enabled: true, locked: window.__subsLocked, style, rules }, cues, states: cues.map(c => ({ start: c.start, end: c.end, cue: c.id, active: null })) }
      }
      // As routes/projects/subtitles_1.py (w24-rest ST1 lock): set_track {locked} locks; a locked ST1 refuses other edits.
      if (url === '/projects/subtitles/apply') {
        window.__subsApplies.push(JSON.parse(JSON.stringify(body.ops)))
        const op = body.ops[0]
        if (window.__subsLocked && !(op.op === 'set_track' && Object.keys(op).every(k => ['op', 'locked', 'enabled'].includes(k)))) return { ok: false, reason_code: 'locked', message: 'ops[0]: track ST1 is locked', error: { code: 'locked', message: 'ops[0]: track ST1 is locked' } }
        if (op.op === 'set_track' && typeof op.locked === 'boolean') window.__subsLocked = op.locked
        const id = body.timeline_id || T.state.active
        const cues = (CUES[id] || []).map(c => ({ ...c, lines: [c.text], words: [], qc: [], edited: false, by: 'transcription' }))
        return { ok: true, reason_code: null, revision: 2, timeline_id: id, rate: { num: 24, den: 1 }, total_frames: 314, format: { width: 1280, height: 704 }, cuts: [],
          track: { enabled: true, locked: window.__subsLocked, style, rules }, cues, states: cues.map(c => ({ start: c.start, end: c.end, cue: c.id, active: null })), results: [] }
      }
      if (url.startsWith('/projects/subtitles/')) return { ok: false, reason_code: 'not_faked', message: 'not faked' }
      if (T && url.startsWith('/projects/timeline/')) {
        if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, updated_at: '2026-11-07T12:00:00Z', label: '', by: 'artist', state: T.state, sources: [] }
        if (url === '/projects/timeline/apply') return window.__tlApply(T, body)
        if (url === '/projects/timeline/revisions') return { revisions: [] }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
  }
  PL.frame = null
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
  PL.shootLive = false
  await PL.install('full', { before: [INJECT, FAKE] })
  await page.evaluate(state => { window.__tl = { calls: [], revision: 1, state, sources: [], kept: {}, applied: [], jobs: [], exports: [] } }, STATE)
  await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 2401 }) }, PROJECT)
  await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
  const painted = text => page.waitForFunction(([s, t]) => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); const subs = c ? JSON.parse(c.dataset.subs || '[]') : []; return subs.length === 1 && subs[0].text === t }, [TL, text], { timeout: 6000 }).then(() => true, () => false)
  const shown = () => page.evaluate(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return c ? JSON.parse(c.dataset.subs || '[]').map(x => [x.id, x.text]) : null }, TL)
  const first = await painted('First cut line')
  PL.step(first, `${at}: Cut 1 shows its own cue on ST1 ${JSON.stringify(await shown())}`)
  const openSheet = async () => { if (!(await page.$(TL + '[data-testid="tl-cut"]'))) await page.click(TL + '[data-testid="tl-cut-select"]'); await page.waitForSelector(TL + '[data-testid="tl-cut-pick"]', { timeout: 4000 }) }
  await openSheet()
  await page.selectOption(TL + '[data-testid="tl-cut-pick"]', 'tl_2')
  // The polls are 4 s apart: the cue must follow the switch well before the next poll, by the switch itself.
  const t0 = Date.now()
  const switched = await page.waitForFunction(([s, t]) => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); const subs = c ? JSON.parse(c.dataset.subs || '[]') : []; return subs.length === 1 && subs[0].text === t }, [TL, 'Second cut line'], { timeout: 2500 }).then(() => true, () => false)
  const reads = await page.evaluate(() => window.__subsReads.slice())
  PL.step(switched && reads.includes('tl_2'), `${at}: switching to Cut 2 shows Cut 2's cue at once (${Date.now() - t0} ms), the read names the shown cut ${JSON.stringify({ shown: await shown(), reads })}`)
  await openSheet()
  await page.selectOption(TL + '[data-testid="tl-cut-pick"]', 'tl_1')
  const back = await page.waitForFunction(([s, t]) => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); const subs = c ? JSON.parse(c.dataset.subs || '[]') : []; return subs.length === 1 && subs[0].text === t }, [TL, 'First cut line'], { timeout: 2500 }).then(() => true, () => false)
  PL.step(back, `${at}: and back to Cut 1 ${JSON.stringify(await shown())}`)
  // ST1 lock (owner decision, parity with V/A): the head's Lock sends set_track {locked}; a locked ST1 drags nothing.
  const lockBtn = await page.$(TL + '[data-testid="tl-locked-ST1"]')
  if (lockBtn) await lockBtn.click()
  const lockedOk = await page.waitForFunction(s => { const b = document.querySelector(s + '[data-testid="tl-locked-ST1"]'); return b && b.getAttribute('aria-pressed') === 'true' }, TL, { timeout: 3000 }).then(() => true, () => false)
  const cueAt = await page.evaluate(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); const sub = JSON.parse(c.dataset.subs || '[]')[0]; const lanes = document.querySelector(s + '[data-testid="tl-lanes"]').getBoundingClientRect(); const head = [...document.querySelectorAll(s + '.tlv-head')].find(h => h.dataset.row === 'subs'); const hr = head.getBoundingClientRect(); return sub ? { x: lanes.left + sub.x + sub.w / 2, y: hr.top + hr.height / 2 } : null }, TL)
  const n0 = await page.evaluate(() => window.__subsApplies.length)
  if (cueAt) { await page.mouse.move(cueAt.x, cueAt.y); await page.mouse.down(); await page.mouse.move(cueAt.x + 60, cueAt.y, { steps: 5 }); await page.mouse.up() }
  const after = await page.evaluate(() => window.__subsApplies.slice())
  PL.step(Boolean(lockBtn) && lockedOk && JSON.stringify(after.slice(0, n0)) === JSON.stringify([[{ op: 'set_track', locked: true }]]) && after.length === n0 && Boolean(cueAt),
    `${at}: ST1's Lock sends set_track {locked: true} and a locked ST1 drags nothing (applies ${JSON.stringify(after)})`)
}
