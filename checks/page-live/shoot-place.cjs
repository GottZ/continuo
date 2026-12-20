'use strict'
// Film Suite page-live section ShootPlace (lane fs-obvb, run alone with --only ShootPlace): a
// continuation take's "Place with its parent" (Shoot Take tab) puts it into the cut joined to its
// parent at the frames its continuation data names, in ONE /projects/timeline/apply with the agent's
// own verb place_with_parent (the fake runs the REAL ops twin, page-live/timeline-fake.cjs). Extend:
// the parent (missing from V1) is appended and cut at its exit frame 120, the take follows; prepend
// onto a cut that already holds its parent: the take goes before it, the parent enters at frame 5;
// a root take offers no place. The Timeline selects the take and says where it joins. 1600x1000 and
// 496x790; /submit and /poll are fakes; nothing is rendered.
const path = require('path')
const { opsBundle } = require('./timeline-fake.cjs')
module.exports = PL => async () => {
  const page = PL.page, SH = '[data-slot="shoot"] ', TL = '[data-slot="timeline"] '
  const ROOT = path.join(__dirname, '..', '..')
  const PROJECT = { project_id: 'prj_' + '6'.repeat(32), name: 'Night Walk', revision: 1, shoot: { revision: 1, state: {} } }
  const EMPTY = { active: 'tl_1', slots: [], timelines: [{ id: 'tl_1', name: 'Cut 1', rate: { num: 24, den: 1 }, format: { width: 960, height: 544, fit: 'fit' }, start_tc_frame: 86400, transitions: [], markers: [],
    tracks: [{ id: 'V1', kind: 'video', role: 'storyline', enabled: true, locked: false, items: [] }, { id: 'V2', kind: 'video', role: 'overlay', enabled: true, locked: false, items: [] }, { id: 'M1', kind: 'music', enabled: true, locked: false, music: null }] }] }
  const INJECT = new Function(opsBundle(PL.NM, ROOT))
  // w3-video: Shot · Take · History are exclusive tabs; a control is reached on the tab that holds it.
  const toTab = async t => { await page.click('[data-slot="shoot"] [data-testid="fw-dock-tab-' + t + '"]', { timeout: 1500 }).catch(() => null); await page.waitForTimeout(120) }
  const reveal = async sel => { if (await page.$(sel)) return; for (const t of ['shot', 'take']) { await toTab(t); if (await page.$(sel)) return } }
  const tap = async sel => { await reveal(sel); return page.click(sel, { timeout: 3000 }).catch(() => null) }
  const choose = async (sel, v) => { await reveal(sel); return require('./video-pick.cjs')(() => page, '[data-slot="shoot"] ').choose(sel, v) } // lane w10-video: Model + Mode
  const fillIn = async (sel, v) => { await reveal(sel); return page.fill(sel, v, { timeout: 3000 }).catch(() => null) }
  const settle = () => page.waitForTimeout(600)
  const shot = async name => { await PL.vocabRecord(name); if (PL.SHOTS) { PL.fs.mkdirSync(PL.SHOTS, { recursive: true }); await page.screenshot({ path: PL.path.join(PL.SHOTS, name + '.png') }) } }
  const done = () => page.waitForFunction(() => Object.values(window.__fake.shootJobs).every(j => j.state !== 'running'), null, { timeout: 25000 }).catch(() => {})
  const generate = async () => { await done(); const n = await page.evaluate(() => window.__fake.shootSubmits.length); await page.waitForFunction(s => { const g = document.querySelector(s + '[data-testid="fsh-generate"]'); return g && !(g.disabled || g.getAttribute('aria-disabled') === 'true') }, SH, { timeout: 5000 }).catch(() => {}); await tap(SH + '[data-testid="fsh-generate"]'); await page.waitForFunction(k => window.__fake.shootSubmits.length > k, n, { timeout: 8000 }).catch(() => {}); await done(); await settle() } /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
  // The Continuo bar's Video page (lane w1-frame) replaced the header's Shoot button; older bundles keep it.
  const toShoot = async () => { await page.evaluate(() => { const b = document.querySelector('[data-testid="frame-page-shoot"]') || [...document.querySelectorAll('[data-testid="film-suite-page"] button')].find(x => x.textContent.trim() === 'Shoot'); if (b) b.click() }); await settle() }
  const applies = () => page.evaluate(() => window.__tl.applied.map(a => a.ops))
  const errors0 = PL.errors.length

  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'shoot'; window.__storage['filmSuite.page.jobsOpen'] = false; window.__storage['filmSuite.shoot.dockTab'] = 'take'; if (window.__fake) { window.__fake.shootJobs = {}; window.__fake.shootSubmits = [] } })
  PL.shootLive = true
  const FAKE = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}, T = window.__tl
      if (T && url.startsWith('/projects/timeline/')) {
        if (url === '/projects/timeline/read') return T.state ? { exists: true, revision: T.revision, updated_at: '2026-10-21T12:00:00Z', label: T.label || '', by: T.by || 'artist', state: T.state, sources: [] } : { exists: false, revision: 0, updated_at: null, label: '', by: 'artist', state: null, sources: [] }
        if (url === '/projects/timeline/apply') { if (!T.state) T.state = window.__tlEmpty; return window.__tlApply(T, body) }
        return { error: { code: 'invalid_op', message: 'not faked' } }
      }
      return base(url, opts)
    }
  }
  await PL.install('full', { before: [INJECT, FAKE] })
  await PL.decideNoProject()
  await page.evaluate(([empty]) => {
    window.__tlEmpty = empty
    window.__tl = { calls: [], writes: [], revision: 0, state: null, kept: {}, applied: [], resolve: {} }
    const hex = n => String(n).repeat(64).slice(0, 64)
    window.__cont = { n: 0, sha: {}, idByN: {}, bySub: {} }
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}
      if (url === '/submit' && body.provider_id === 'comfyui-local') {
        const r = await base(url, opts)
        if (r && r.details && window.__fake.shootJobs[r.details.id]) { window.__fake.shootJobs[r.details.id].fail = false; window.__cont.bySub[r.details.id] = { n: ++window.__cont.n, body: JSON.parse(JSON.stringify(body)) } }
        return r
      }
      const r = await base(url, opts)
      if (url === '/poll' && r && r.details && r.details.status === 'ready') {
        const rec = window.__cont.bySub[body.id]
        if (rec) {
          const p = r.details.saved_path, self = hex(rec.n), a = rec.body.args || {}
          window.__cont.sha[p] = self; window.__cont.idByN[rec.n] = body.id
          const role = { 'minimax-h3-extend-mctx-v1': 'extends', 'minimax-h3-prepend-mctx-v1': 'prepends' }[rec.body.target_id] || 'root'
          const parent = a.source ? window.__cont.sha[a.source] : ''
          const frames = role === 'root' ? 124 : role === 'extends' ? 55 : 56
          // The resolver's facts for the route's enrichment (frames of the take's mp4).
          window.__tl.resolve[body.id] = { media_info: { frames, width: 960, height: 544, has_audio: true }, source_rate: { num: 24, den: 1 } }
          const seams = role === 'extends' ? { exit: { frame: 120, source_id: parent } } : role === 'prepends' ? { entry: { frame: 5, source_id: parent } } : {}
          const mctx = { self_id: self, parent_id: parent || '', parents: parent ? [parent] : [], relation: role, pins: [], width: 960, height: 544, delivered_frames: frames, seams }
          return { ...r, details: { ...r.details, mctx_state: 'paired', mctx, motion_activity: 4, frozen: false, ...(role === 'root' ? {} : { barely_moves: false }) } }
        }
      }
      return r
    }
  }, [EMPTY])
  await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, subtitleBinding: () => 'a'.repeat(64), contextEpoch: 931 }) }, PROJECT); await settle()
  await page.waitForSelector(SH + '[data-testid="fsh"]', { timeout: 8000 }).catch(() => {})
  await choose(SH + '[data-testid="fsh-provider"]', 'comfyui-local'); await page.waitForTimeout(400)
  await choose(SH + '[data-testid="fsh-target"]', 'minimax-h3-t2v-sampling-v2'); await page.waitForTimeout(300)
  await fillIn(SH + '[data-testid="fsh-prompt-input"]', '[Shot 1] A woman in a red coat walks along a rainy street at night.')
  await generate()
  await toTab('take'); const rootPlace = await page.$(SH + '[data-testid="fsh-cont-place"]')
  PL.step(!rootPlace, 'ShootPlace: a root take offers no "Place with its parent"')

  // Extend Take 1, then place the extension: the parent is not in the cut yet.
  await tap(SH + '[data-testid="fsh-cont-extend"]'); await settle()
  await fillIn(SH + '[data-testid="fsh-prompt-input"]', '[Shot 1] She keeps walking and turns the corner.')
  await generate()
  await toTab('take'); const btn = await page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fsh-cont-place"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { text: b.textContent, disabled: b.disabled, title: b.title, h: Math.round(r.height), fs: parseFloat(getComputedStyle(b).fontSize) } }, SH)
  PL.step(btn && btn.text === 'Place with its parent' && !btn.disabled && btn.h >= 24 && btn.fs >= __typeFloor, `ShootPlace: the extension (Take 2) offers "Place with its parent", >= 24 px, text >= floor ${JSON.stringify(btn)}`)
  await shot('shoot-place-1600')
  const ids = await page.evaluate(() => window.__cont.idByN)
  await tap(SH + '[data-testid="fsh-cont-place"]')
  await page.waitForFunction(() => window.__tl.applied.length >= 1, null, { timeout: 6000 }).catch(() => {}); await settle()
  const a1 = await applies()
  const want1 = [{ op: 'append', track: 'V1', clip: { id: 'c1', source: { kind: 'take', ref: ids[1] }, label: 'Take 1', audio: 'on' } },
    { op: 'place_with_parent', clip: 'c1', take: { id: 'c2', source: { kind: 'take', ref: ids[2] }, label: 'Take 2' }, relation: 'extends', seams: { exit: 120 } }]
  PL.step(a1.length === 1 && JSON.stringify(a1[0]) === JSON.stringify(want1), `ShootPlace: one apply appends the parent and joins the extension at its exit frame with place_with_parent ${JSON.stringify(a1)}`)
  const v1 = await page.evaluate(() => window.__tl.state.timelines[0].tracks[0].items.map(i => ({ id: i.id, ref: i.source.ref, in: i.source_in_frame, d: i.duration_frames, audio: i.audio })))
  PL.step(v1.length === 2 && v1[0].d === 120 && v1[0].in === 0 && v1[1].d === 55 && v1[1].in === 0 && v1.every(c => c.audio === 'on'),
    `ShootPlace: V1 = Take 1 frames 0-119 then Take 2 frames 0-54 (no gap, no repeated frame), both with their sound ${JSON.stringify(v1)}`)
  const tl = await page.evaluate(s => ({ module: document.querySelector('[data-testid="film-suite-page"]').dataset.module, note: (document.querySelector(s + '[data-testid="tl-edit-note"]') || document.querySelector(s + '.tlv-note') || {}).textContent || '', selected: [...document.querySelectorAll(s + '[data-selected="true"], ' + s + '.is-selected')].map(e => e.dataset.id || e.dataset.clip || '').filter(Boolean) }), TL)
  PL.step(tl.module === 'timeline' && /joins at 01:00:05:00/.test(tl.note), `ShootPlace: the Timeline opens and says where the take joins (record 120 = 01:00:05:00 from the cut's 01:00:00:00 start) ${JSON.stringify(tl)}`)
  await shot('shoot-place-timeline-1600')

  // Prepend Take 1 (already in the cut); the place is measured and clicked at 496x790.
  await toShoot()
  await tap(SH + '[data-testid="fsh-take"][data-label="Take 1"]'); await settle()
  await tap(SH + '[data-testid="fsh-cont-prepend"]'); await settle()
  await fillIn(SH + '[data-testid="fsh-prompt-input"]', '[Shot 1] She steps out of a doorway.')
  await generate()
  await page.setViewportSize({ width: 496, height: 790 }); await settle()
  const sheet2 = await page.evaluate(s => (document.querySelector(s + '[data-testid="fsh"]') || {}).dataset.sheet || '', SH)
  if (sheet2 !== 'dock') { await tap(SH + '[data-testid="fsh-sheet-btn-take"]'); await settle() }
  await toTab('take'); const nb = await page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fsh-cont-place"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { x: Math.round(r.x), w: Math.round(r.width), h: Math.round(r.height), disabled: b.disabled } }, SH)
  PL.step(nb && !nb.disabled && nb.x >= 0 && nb.x + nb.w <= 496 && nb.h >= 24, `ShootPlace: at 496x790 the prepend take (Take 3) offers "Place with its parent" inside the pane ${JSON.stringify(nb)}`)
  await shot('shoot-place-496')
  await tap(SH + '[data-testid="fsh-cont-place"]')
  await page.waitForFunction(() => window.__tl.applied.length >= 2, null, { timeout: 6000 }).catch(() => {}); await settle()
  const a2 = (await applies())[1]
  const ids2 = await page.evaluate(() => window.__cont.idByN)
  PL.step(a2 && a2.length === 1 && JSON.stringify(a2[0]) === JSON.stringify({ op: 'place_with_parent', clip: 'c1', take: { id: 'c3', source: { kind: 'take', ref: ids2[3] }, label: 'Take 3' }, relation: 'prepends', seams: { entry: 5 } }),
    `ShootPlace: a parent already in the cut is used where it is: one place_with_parent, no append ${JSON.stringify(a2)}`)
  const v2 = await page.evaluate(() => window.__tl.state.timelines[0].tracks[0].items.map(i => ({ id: i.id, in: i.source_in_frame, d: i.duration_frames })))
  PL.step(JSON.stringify(v2) === JSON.stringify([{ id: 'c3', in: 0, d: 56 }, { id: 'c1', in: 5, d: 115 }, { id: 'c2', in: 0, d: 55 }]),
    `ShootPlace: V1 = Take 3 whole, Take 1 from its frame 5 to the extend seam, Take 2 ${JSON.stringify(v2)}`)
  await shot('shoot-place-timeline-496')
  await page.setViewportSize({ width: 1600, height: 1000 }); await settle()
  PL.step(PL.errors.length === errors0, `ShootPlace: no page errors ${JSON.stringify(PL.errors.slice(errors0))}`)
}
