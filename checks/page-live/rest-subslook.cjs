'use strict'
// Film Suite page-live section W24RestSubsLook (--only W24RestSubsLook), lane w24-rest, subtitles look (owner review of
// the w23 bench shots): (b) a cue shows its words on ST1 (two lines) like Resolve's subtitle clips; (c) a rule breach
// marks the whole cue and the inspector says it whole (what, by how much); (d) at 496 px the subtitle inspector is a
// sheet at most half the pane, the tracks stay visible; (e) the head names "Subtitle n" (not the
// truncated text) and Box colour is not offered at opacity 0. Boot and fake copied from W24RestSubs. Former header:
// Film Suite page-live section W24RestSubs (--only W24RestSubs), lane w24-rest, CUT-181: switching the shown cut
// (Active cut picker) shows THAT cut's subtitles on ST1 at once. Base: the Cut page read /projects/subtitles/read
// without timeline_id (the stored active cut), so ST1 kept the first cut's cues after a switch until a later poll.
// Reference: Resolve - each timeline carries its own subtitle tracks; switching the timeline switches them.
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const fs = PL.fs, page = PL.page, at = 'W24RestSubsLook'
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
    const style = { preset: 'classic', font: 'sans', size: 5, color: '#FFFFFF', highlight: '#FFFFFF', background: '#000000', background_opacity: 0, outline: 0, outline_color: '#000000', x: 50, y: 92, uppercase: false, active_word: false }
    const rules = { max_chars: 20, lines: 2, min_seconds: 1, max_seconds: 7, cps: 17, gap_frames: 2, max_words: 0, pause_seconds: 0.7, linger_seconds: 0.5, chain_seconds: 0.5 }
    const CUES = { tl_1: [{ id: 'st-00000001', start: 30, end: 54, text: 'Nobody saw who cut it' }, { id: 'st-00000003', start: 120, end: 150, text: 'Where is the ferry log tonight, then, before the tide turns' }], tl_2: [{ id: 'st-00000002', start: 100, end: 160, text: 'Second cut line' }] }
    window.__subsReads = []
    window.__subsApplies = []
    window.__subsLocked = false
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if ((url === '/projects/subtitles/read' || url === '/projects/subtitles/apply') && body.subtitle_binding !== 'a'.repeat(64)) throw new Error('Unbound ST1 request')
      if (url === '/projects/subtitles/read') {
        window.__subsReads.push(body.timeline_id || null)
        const id = body.timeline_id || T.state.active
        const cues = (CUES[id] || []).map(c => ({ ...c, lines: [c.text], words: [], qc: c.text.length > 20 * 2 ? ['chars', 'cps'] : [], edited: false, by: 'transcription' }))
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
        const cues = (CUES[id] || []).map(c => ({ ...c, lines: [c.text], words: [], qc: c.text.length > 20 * 2 ? ['chars', 'cps'] : [], edited: false, by: 'transcription' }))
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
  const boot = async (vp, frame) => {
  PL.frame = frame
  await page.setViewportSize(vp)
  await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
  PL.shootLive = false
  await PL.install('full', { before: [INJECT, FAKE] })
  await page.evaluate(state => { window.__tl = { calls: [], revision: 1, state, sources: [], kept: {}, applied: [], jobs: [], exports: [] } }, STATE)
  await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 2401 }) }, PROJECT)
  await page.waitForSelector(TL + '[data-testid="tl"][data-state="ready"]', { timeout: 8000 })
  }
  const canvasSubs = () => page.evaluate(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return c ? JSON.parse(c.dataset.subs || '[]') : [] }, TL)
  const cuePoint = id => page.evaluate(([s, id]) => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); const sub = JSON.parse(c.dataset.subs || '[]').find(x => x.id === id); const lanes = document.querySelector(s + '[data-testid="tl-lanes"]').getBoundingClientRect(); const hr = [...document.querySelectorAll(s + '.tlv-head')].find(h => h.dataset.row === 'subs').getBoundingClientRect(); return sub ? { x: lanes.left + sub.x + Math.min(sub.w / 2, 30), y: hr.top + hr.height / 2 } : null }, [TL, id])
  for (const [tag, vp, frame] of [['1600', { width: 1600, height: 1000 }, null], ['496', { width: 496, height: 790 }, { w: 496, h: 790 }]]) {
    await boot(vp, frame)
    await page.waitForFunction(s => { const c = document.querySelector(s + '[data-testid="tl-canvas"]'); return c && JSON.parse(c.dataset.subs || '[]').length === 2 }, TL, { timeout: 6000 }).catch(() => {})
    // Zoom so the first cue (80 f) is about 160 px wide, as the owner's cut view.
    const ppf0 = await page.evaluate(s => document.querySelector(s + '[data-testid="tl-lanes"]').dataset.ppf, TL)
    await page.evaluate(s => { const f = document.querySelector(s + '[data-testid="tl-frame"]'); const v = f && f.__timelineEngine; if (v && v.zoomTo) v.zoomTo(0, 400) }, TL).catch(() => {})
    // The zoom landed: the lanes' scale changed and the canvas published its cues at that scale.
    await page.waitForFunction(([s, p]) => { const l = document.querySelector(s + '[data-testid="tl-lanes"]'), c = document.querySelector(s + '[data-testid="tl-canvas"]'); const subs = c ? JSON.parse(c.dataset.subs || '[]') : []; return l && l.dataset.ppf !== p && subs.length === 2 && subs.every(x => x.w > 0) }, [TL, ppf0], { timeout: 4000 }).catch(() => {})
    const subs = await canvasSubs()
    const first = subs.find(x => x.id === 'st-00000001')
    // A short cue (24 f, about 5 words) at cut zoom: one 12 px line held one word and an ellipsis; two lines hold them all.
    if (tag === '1600') PL.step(Boolean(first) && first.w < 110 && first.drawn === 'Nobody saw who cut it', `${at} b ${tag}: a short cue shows all its words on ST1 (two lines), not "No…" (${JSON.stringify(first && { w: first.w, drawn: first.drawn })})`)
    const pt = await cuePoint('st-00000003')
    if (pt) await page.mouse.click(pt.x, pt.y)
    await page.waitForSelector(TL + '[data-testid="tl-subs-insp-head"]', { timeout: 4000 }).catch(() => {})
    const m = await page.evaluate(s => {
      const q = document.querySelector(s + '[data-testid="tl-subs-qc"]'), t = q && q.querySelector('.fw-ins-val-t')
      const head = document.querySelector(s + '[data-testid="tl-subs-insp-head"] .fw-ins-name')
      const insp = document.querySelector(s + '[data-testid="tl-inspector"][data-tab="subtitles"]'), lanes = document.querySelector(s + '[data-testid="tl-lanes"]'), tl = document.querySelector(s + '[data-testid="tl"]')
      const r = e => e ? e.getBoundingClientRect() : null
      const ir = r(insp), lr = r(lanes), tr = r(tl)
      return { qc: q ? q.textContent : null, qcWhole: t ? t.scrollWidth <= t.clientWidth + 0.5 && getComputedStyle(t).whiteSpace !== 'nowrap' : false, head: head ? head.textContent : null,
        bg: Boolean(document.querySelector(s + '[data-testid="tl-subs-bg"]')), bgOpacity: Boolean(document.querySelector(s + '[data-testid="tl-subs-bg-opacity"]')),
        inspH: ir ? Math.round(ir.height) : 0, tlH: tr ? Math.round(tr.height) : 0, lanesShown: lr && ir ? Math.round(Math.max(0, lr.bottom - Math.max(lr.top, ir.bottom))) : 0 }
    }, TL)
    const qcSub = (await canvasSubs()).find(x => x.id === 'st-00000003')
    PL.step(Boolean(qcSub) && qcSub.qc.includes('chars') && /line of \d+ chars over the 20-char rule/.test(m.qc || '') && m.qcWhole, `${at} c ${tag}: the breaching cue is flagged and the inspector says it whole ${JSON.stringify({ qc: m.qc, whole: m.qcWhole, flags: qcSub && qcSub.qc })}`)
    PL.step(m.head === 'Subtitle 2' && !m.bg && m.bgOpacity, `${at} e ${tag}: the head names "Subtitle 2", Box colour hidden at opacity 0 ${JSON.stringify({ head: m.head, bg: m.bg })}`)
    if (tag === '496') PL.step(m.inspH > 0 && m.inspH <= m.tlH * 0.5 + 1 && m.lanesShown >= 60, `${at} d ${tag}: the subtitle inspector is a sheet of at most half the pane; ${m.lanesShown} px of the tracks stay visible ${JSON.stringify(m)}`)
    // The ST1 head (w24-rest ST1 lock added a toggle): name, Lock and Show / Hide all inside the head, as V1's.
    const hd = await page.evaluate(s => { const h = [...document.querySelectorAll(s + '.tlv-head')].find(x => x.dataset.row === 'subs'), r = h.getBoundingClientRect(); return { headR: Math.round(r.right), kids: [...h.children].map(k => { const c = getComputedStyle(k); return [k.className, Math.round(k.getBoundingClientRect().width), k.scrollWidth, c.padding, c.border, c.font, c.letterSpacing] }), pad: getComputedStyle(h).padding, btns: [...h.querySelectorAll('button')].map(b => { const q = b.getBoundingClientRect(); return [b.dataset.testid, Math.round(q.left), Math.round(q.right)] }) } }, TL)
    PL.step(hd.btns.length === 3 && hd.btns.every(([, l, r]) => r <= hd.headR + 0.5 && r - l >= 24), `${at} head ${tag}: ST1's name, Lock and Show / Hide sit whole inside its head ${JSON.stringify(hd)}`)
    await PL.shot(`w24-rest-subslook-${tag}`)
  }
  PL.step(PL.errors.length === 0, `${at}: no page errors` + (PL.errors.length ? ': ' + PL.errors.slice(0, 2).join(' | ') : ''))
}
