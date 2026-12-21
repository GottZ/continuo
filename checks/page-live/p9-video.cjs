'use strict'
// Lane p9-vid (charter Video decisions 6, 12, 13; rows VID-112/111/115/113/114), run with --only P9Video.
//  1. VID-112: one window rule, two places, proven equal. The page's rule (src/shoot/continuation/window-rule.js)
//     answers every (side, head, tail, delivered, OUT frame) of checks/fixtures/h3-window-rule.json exactly as the
//     backend (_window_at / used_source_frame, the fixture is asserted equal to it live by a backend test).
//  2. VID-112: Generate says it before it is pressed. Take 1 as an Extend child (35 head frames, 106 delivered, like
//     the Harbour Demo's Take 2) › Continue, OUT 40: Generate is disabled, its tooltip names action + bound ("Extend
//     Take 1: OUT must be at 00:00:02:06 or later"), the line under Generate names the same bound, the IN bar marks the
//     held part, pressing sends nothing. OUT at the bound (54): Generate on, the line reads "from 00:00:02:06".
//  3. VID-111: the Continue source slot shows its take: label directly above the poster (gap <= 8 px), the poster at
//     the slot's content width (±1 px) in the take's aspect, the name under it, no empty band; 496-1920 (40 px) + 840.
//  4. VID-115: no media slot renders its registry note as text (References; 840 + 1600); the Motion guide's
//     action keeps what the note told as its tooltip in action + trigger form.
//  5. VID-113: the line under Generate never ends or starts a visual line with "·" (496-1920, 840). VID-114: the take
//     strip scrolls the running take fully into view when it changes (840 + 1600).
// No waits for time: every step waits for its result.
const path = require('path')
const { pathToFileURL } = require('url')
const { FRAME_FAKE, frameData, scriptViews, seedScript } = require('../lib/frame-fake.cjs')

module.exports = PL => async () => {
  const at = 'P9Video'
  const page = PL.page

  // ---- Item 1 (VID-112): the page's window rule equals the backend's on the committed fixture.
  const fixture = JSON.parse(PL.fs.readFileSync(path.join(__dirname, '../fixtures/h3-window-rule.json'), 'utf8'))
  let rule = null
  try { rule = await import(pathToFileURL(path.join(__dirname, '../../desktop/film-suite/src/shoot/continuation/window-rule.js')).href) } catch (error) { rule = { error: String(error && error.message || error).slice(0, 160) } }
  const diffs = []
  let compared = 0, refused = 0
  for (const c of fixture.cases) {
    for (let f = 0; f < c.delivered; f += 1) {
      compared += 1
      if (c.window[f] === null) refused += 1
      const w = typeof rule.windowAt === 'function' ? rule.windowAt(c.head, c.tail, c.delivered, c.side, f) : 'missing'
      const u = typeof rule.usedFrameAt === 'function' ? rule.usedFrameAt(c.head, c.tail, c.delivered, c.side, f) : 'missing'
      if (JSON.stringify(w) !== JSON.stringify(c.window[f]) || JSON.stringify(u) !== JSON.stringify(c.used[f])) diffs.push({ side: c.side, head: c.head, tail: c.tail, delivered: c.delivered, f, page: [w, u], backend: [c.window[f], c.used[f]] })
    }
  }
  PL.step(!rule.error && compared === fixture.cases.reduce((n, c) => n + c.delivered, 0) && compared > 2000 && refused > 0 && diffs.length === 0, `${at} 1: the page's window rule equals the backend's on every fixture frame (verdict + snapped frame + used frame) ${JSON.stringify({ error: rule.error, cases: fixture.cases.length, compared, refused, n: diffs.length, diffs: diffs.slice(0, 3) })}`)
  // the bound the page names: Take 2 (Extend child, 35 head frames, 106 delivered) → earliest OUT 54; a root take
  // prepended (124 delivered) → latest OUT 85
  const b1 = typeof rule.windowBound === 'function' ? rule.windowBound({ head: 35, tail: 0, delivered: 106 }, 'tail') : null
  const b2 = typeof rule.windowBound === 'function' ? rule.windowBound({ head: 0, tail: 0, delivered: 124 }, 'head') : null
  PL.step(JSON.stringify([b1, b2]) === JSON.stringify([{ kind: 'min', frame: 54 }, { kind: 'max', frame: 85 }]), `${at} 1: the bound is the first (Extend) / last (Prepend) frame the backend accepts ${JSON.stringify([b1, b2])}`)

  // ---- Item 2 (VID-112): an OUT inside the held window is refused before Generate (840 + 1600).
  const SH = '[data-slot="shoot"] '
  const ROOT = 'D:/demo-project'
  const PROJECT = { project_id: 'prj_' + '9a'.repeat(16), name: 'Harbour Demo', revision: 3, approved_roots: [ROOT], shoot: { revision: 1, state: { approvedRoots: [ROOT] } } }
  const BAR = '[data-testid="frame-bar"]'
  const SEED = () => {
    window.__fake.mediaFiles = { 'D:/demo-project': [] }
    const base = window.fakeRest
    // The shot state exactly like routes/projects/state_1.py (CAS on expected_revision). Each PUT answer is held
    // (P.holdMs, the latency of a busy backend during a render) so the page keeps changing while a save is in flight.
    const P = window.__p8 = { rev: 1, state: null, puts: [], inflight: 0, maxInflight: 0, holdMs: 0 }
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url === '/media/thumb' && String(b.path || '').startsWith('D:/demo-project/')) {
        const c = document.createElement('canvas'); c.width = 64; c.height = 40; const g = c.getContext('2d'); g.fillStyle = '#a73'; g.fillRect(0, 0, 64, 40)
        return { data_url: c.toDataURL('image/jpeg'), width: 64, height: 40 }
      }
      if (url === '/projects/state' && opts.method === 'PUT') {
        P.inflight += 1; P.maxInflight = Math.max(P.maxInflight, P.inflight)
        try {
          const st = JSON.parse(JSON.stringify(b.state || {}))
          P.puts.push({ rev: b.expected_revision, stored: P.rev, text: st.h3Prompt || st.prompt })
          if (P.holdMs) await new Promise(r => setTimeout(r, P.holdMs))
          if (b.expected_revision !== P.rev) { P.conflicts = (P.conflicts || 0) + 1; return { error: { code: 'project_conflict', message: 'Project changed since this revision' } } }
          P.rev += 1; P.state = st
          return { project_id: b.project_ref && b.project_ref.project_id, revision: P.rev, updated_at: '2026-10-29T10:00:00Z', state: st }
        } finally { P.inflight -= 1 }
      }
      if (url === '/projects/state' && (!opts.method || opts.method === 'POST')) return { project_id: b.project_ref && b.project_ref.project_id, revision: P.rev, updated_at: '2026-10-29T10:00:00Z', state: JSON.parse(JSON.stringify(P.state || {})) }
      if (url === '/projects/metadata' && opts.method === 'PUT') return { revision: (b.expected_revision || 3) + 1 }
      return base(url, opts)
    }
  }
  const shot = async name => { if (PL.SHOTS) { PL.fs.mkdirSync(PL.SHOTS, { recursive: true }); await page.screenshot({ path: PL.path.join(PL.SHOTS, name + '.png') }) } }
  const pick = require('./video-pick.cjs')(() => PL.page, SH)
  const boot = async (shootState = null) => {
    PL.frame = null
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.goto('about:blank')
    PL.shootLive = true
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k] }).catch(() => {})
    PL.savedStorage = { 'filmSuite.page.module': 'image', 'filmSuite.page.jobsOpen': false, 'filmSuite.shoot.dockTab': 'shot' }
    await PL.install('full', { before: [seedScript(frameData({ views: scriptViews(PROJECT.name) })), FRAME_FAKE, `(${SEED})()`] })
    const shoot = { revision: 1, state: { approvedRoots: [ROOT], ...(shootState || {}) } }
    await page.evaluate(([p, shoot]) => {
      window.__p8.state = JSON.parse(JSON.stringify(shoot.state))
      const session = new Map()
      Object.defineProperty(window, 'sessionStorage', { configurable: true, value: { getItem: k => session.has(k) ? session.get(k) : null, setItem: (k, v) => session.set(k, String(v)), removeItem: k => session.delete(k) } })
      const before = window.fakeRest
      window.fakeRest = (url, opts) => url === '/projects/open' ? Promise.resolve({ project: p, shoot }) : before(url, opts)
      window.__pickList = ['D:/demo-project']; window.hermesDesktop.selectPaths = async () => ['D:/demo-project']
      window.__changeShootContext('open-project')
    }, [PROJECT, shoot])
    const chooser = page.locator('[data-testid="project-start"] button', { hasText: /^Open folder…$/ })
    await chooser.waitFor({ timeout: 8000 })
    await chooser.click()
    await page.waitForSelector(BAR, { timeout: 8000 })
    await page.click(`${BAR} [data-testid="frame-page-shoot"]`)
    await page.waitForSelector(SH + '[data-testid="fsh"]', { timeout: 8000 })
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="fsh-target"]'); const o = e && e.options[e.selectedIndex]; return Boolean(o && o.dataset.provider) }, SH, { timeout: 8000 })
  }
  const banner = () => page.evaluate(s => (document.querySelector(s + '.fsh-banner[role="alert"]') || {}).textContent || '', SH)
  const PROMPT = SH + '[data-testid="fsh-prompt-input"]'

  const pairTakes = async on => page.evaluate(on => {
    window.__p8c = { bySub: {}, on }; window.__p9mctx = window.__p9mctx || { delivered: 124, head: 0, tail: 0 }
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}
      if (url === '/submit' && body.provider_id === 'comfyui-local') {
        const r = await base(url, opts)
        if (r && r.details && window.__fake.shootJobs[r.details.id]) { window.__fake.shootJobs[r.details.id].fail = false; window.__p8c.bySub[r.details.id] = true }
        return r
      }
      const r = await base(url, opts)
      if (url === '/poll' && window.__p8c.on && r && r.details && r.details.status === 'ready' && window.__p8c.bySub[body.id]) {
        const mctx = { self_id: 'a'.repeat(64), parent_id: '', parents: [], relation: 'root', pins: [], width: 960, height: 544, delivered_frames: window.__p9mctx.delivered, pinned_head_frames: window.__p9mctx.head, pinned_tail_frames: window.__p9mctx.tail, seams: {} }
        return { ...r, details: { ...r.details, mctx_state: 'paired', mctx, motion_activity: 4.3, frozen: false } }
      }
      return r
    }
  }, on)
  const renderTake = async () => {
    await page.fill(PROMPT, '[Shot 1] The gull lifts off the harbour wall.')
    await page.waitForFunction(s => { const g = document.querySelector(s + '[data-testid="fsh-generate"]'); return g && !(g.disabled || g.getAttribute('aria-disabled') === 'true') }, SH, { timeout: 5000 }) /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
    const n = await page.evaluate(() => window.__fake.shootSubmits.length)
    await page.click(SH + '[data-testid="fsh-generate"]')
    await page.waitForFunction(n => window.__fake.shootSubmits.length > n && Object.values(window.__fake.shootJobs).every(j => j.state !== 'running'), n, { timeout: 25000 })
    await page.waitForSelector(SH + '[data-testid="fsh-take"]', { timeout: 6000 })
  }
  const gen = () => page.evaluate(s => {
    const g = document.querySelector(s + '[data-testid="fsh-generate"]'), line = document.querySelector(s + '[data-testid="fsh-foot-line"]')
    const held = document.querySelector(s + '[data-testid="fsh-in-held"]'), scrub = document.querySelector(s + '[data-testid="fsh-in-scrub"]')
    const hr = held && held.getBoundingClientRect(), sr = scrub && scrub.getBoundingClientRect()
    return { disabled: g ? (g.disabled || g.getAttribute('aria-disabled') === 'true') /* Design change w36-disabled 1 Video (not a weakened check): an off Generate is aria-disabled */ : null, title: g ? g.title : '', line: line ? line.textContent : '', out: (document.querySelector(s + '[data-testid="fsh-in"]') || { dataset: {} }).dataset.out,
      held: held && sr ? { from: Number(held.dataset.first), to: Number(held.dataset.last), w: Math.round(hr.width), left: Math.round(hr.left - sr.left), sw: Math.round(sr.width), shown: hr.width > 0 && hr.height > 0 } : null }
  }, SH)
  const setOut = async frame => {
    await page.evaluate(([s, f]) => {
      const r = document.querySelector(s + '[data-testid="fsh-in-scrub"]')
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(r, String(f))
      r.dispatchEvent(new Event('input', { bubbles: true }))
    }, [SH, frame])
    await page.waitForFunction(([s, f]) => (document.querySelector(s + '[data-testid="fsh-in"]') || { dataset: {} }).dataset.pos === String(f), [SH, frame], { timeout: 3000 })
    await page.click(SH + '[data-testid="fsh-in-set-out"]', { timeout: 3000 })
    await page.waitForFunction(([s, f]) => (document.querySelector(s + '[data-testid="fsh-in"]') || { dataset: {} }).dataset.out === String(f), [SH, frame], { timeout: 3000 })
  }
  const showFoot = async w => {
    await page.setViewportSize({ width: w, height: 1000 })
    await page.waitForFunction(ww => Math.abs(window.innerWidth - ww) < 2, w, { timeout: 3000 })
    const visible = () => page.evaluate(s => { const e = document.querySelector(s + '[data-testid="fsh-generate"]'); return Boolean(e && e.getClientRects().length) }, SH)
    if (await page.$(SH + '[data-testid="fsh-sheet-btn-controls"]') && !(await visible())) {
      await page.click(SH + '[data-testid="fsh-sheet-btn-controls"]', { timeout: 3000 })
      await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="fsh-generate"]'); return Boolean(e && e.getClientRects().length) }, SH, { timeout: 3000 })
    }
    await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 3000 })
  }
  // One item's thrown wait (a missing control on the base) is that item's FAIL step; the next items still run.
  const guarded = async (name, fn) => { try { await fn() } catch (error) { PL.step(false, `${at} ${name}: the item stopped: ${String(error && error.message || error).split(String.fromCharCode(10))[0]}`); await page.setViewportSize({ width: 1600, height: 1000 }) } }
  await guarded('2', async () => {
  await boot()
  await pick.pickTarget('minimax-h3-frames-v1')
  await page.evaluate(() => { window.__p9mctx = { delivered: 106, head: 35, tail: 0 } })
  await pairTakes(true)
  await renderTake()
  await page.click(SH + '[data-testid="fw-dock-tab-take"]', { timeout: 3000 })
  await page.click(SH + '[data-testid="fsh-continue-take"]', { timeout: 3000 })
  await page.waitForSelector(SH + '[data-testid="fsh-in"] video', { timeout: 5000 })
  await page.click(SH + '[data-testid="fw-dock-tab-shot"]', { timeout: 3000 })
  await page.fill(PROMPT, '[Shot 1] The gull lands on the boat.')
  await setOut(40)
  const BOUND = '00:00:02:06'
  for (const w of [1600, 840]) {
    await showFoot(w)
    const g = await gen()
    PL.step(g.out === '40' && g.disabled === true && g.title === `Generate · Extend Take 1: IN must be at ${BOUND} or later` /* Design change w36-disabled 1 Video: the tooltip is 'Action · reason' (GEM-204), was the reason alone */, `${at} 2 ${w}: OUT 40 on a 106-frame Extend child: Generate is disabled and its tooltip names action + bound ${JSON.stringify(g)}`)
    PL.step(g.line.includes(`Extend Take 1: IN must be at ${BOUND} or later`) && !/ from /.test(g.line), `${at} 2 ${w}: the line under Generate names the same bound instead of "from …" ${JSON.stringify(g.line)}`)
    PL.step(Boolean(g.held) && g.held.from === 0 && g.held.to === 54 && g.held.shown && Math.abs(g.held.w - g.held.sw * 54 / 105) <= 2 && Math.abs(g.held.left) <= 1, `${at} 2 ${w}: the IN bar marks the held window (frames 0-54 of 105) ${JSON.stringify(g.held)}`)
    await shot(`p9-video-2-refused-${w}`)
  }
  const n2 = await page.evaluate(() => window.__fake.shootSubmits.length)
  await page.click(SH + '[data-testid="fsh-generate"]', { force: true, timeout: 3000 })
  await page.focus(PROMPT)
  await page.keyboard.press('Control+Enter')
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const n2b = await page.evaluate(() => window.__fake.shootSubmits.length)
  PL.step(n2b === n2, `${at} 2: pressing the disabled Generate (click, Ctrl+Enter) sends nothing ${JSON.stringify({ before: n2, after: n2b })}`)
  await setOut(54)
  for (const w of [840, 1600]) {
    await showFoot(w)
    const g = await gen()
    PL.step(g.out === '54' && g.disabled === false && !/(IN|OUT) must be/.test(g.title) && g.line.includes(`Extend Take 1 from ${BOUND}`), `${at} 2 ${w}: OUT at the bound (54): Generate is on and the line reads "from ${BOUND}" ${JSON.stringify(g)}`)
    await shot(`p9-video-2-bound-${w}`)
  }
  const n3 = await page.evaluate(() => window.__fake.shootSubmits.length)
  await page.click(SH + '[data-testid="fsh-generate"]', { timeout: 3000 })
  await page.waitForFunction(n => window.__fake.shootSubmits.length > n, n3, { timeout: 8000 })
  const sent = await page.evaluate(n => window.__fake.shootSubmits.slice(n).map(b => ({ target: b.target_id, source_frame: b.args && b.args.source_frame })), n3)
  PL.step(sent.length === 1 && sent[0].target === 'minimax-h3-extend-mctx-v1' && sent[0].source_frame === 54, `${at} 2: Generate at the bound sends Extend with source_frame 54 ${JSON.stringify(sent)}`)
  await page.setViewportSize({ width: 1600, height: 1000 })

  })
  await guarded('3', async () => {
  // ---- Item 3 (VID-111): the source slot shows its take: label directly above the poster, the poster at the slot's
  // width in the take's aspect (960×544), the name under it, no empty band; at 496-1920 (40 px steps) and 840.
  const slotGeo = () => page.evaluate(s => {
    const slot = document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="source"]')
    if (!slot || !slot.getClientRects().length) return { missing: true }
    const label = slot.querySelector('.fsm-rl'), pic = slot.querySelector('.fsm-take-pic'), name = slot.querySelector('[data-testid="fsh-slot-take-name"]')
    if (!label || !pic || !name) return { missing: true, label: Boolean(label), pic: Boolean(pic), name: Boolean(name) }
    const cs = getComputedStyle(slot), sr = slot.getBoundingClientRect(), lr = label.getBoundingClientRect(), pr = pic.getBoundingClientRect(), nr = name.getBoundingClientRect()
    const content = sr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)
    const kids = [...slot.children].filter(e => e.getClientRects().length && getComputedStyle(e).position !== 'absolute')
    const lastBottom = Math.max(...kids.map(e => e.getBoundingClientRect().bottom))
    return { gap: Math.round((pr.top - lr.bottom) * 10) / 10, picW: Math.round(pr.width * 10) / 10, content: Math.round(content * 10) / 10, picH: Math.round(pr.height * 10) / 10,
      aspectH: Math.round(pr.width * 544 / 960 * 10) / 10, nameBelow: nr.top >= pr.bottom - 0.5, nameGap: Math.round((nr.top - pr.bottom) * 10) / 10,
      below: Math.round((sr.bottom - parseFloat(cs.paddingBottom) - parseFloat(cs.borderBottomWidth) - lastBottom) * 10) / 10, pageScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth }
  }, SH)
  const showSlot = async w => {
    await page.setViewportSize({ width: w, height: 1000 })
    await page.waitForFunction(ww => Math.abs(window.innerWidth - ww) < 2, w, { timeout: 3000 })
    const visible = () => page.evaluate(s => { const e = document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="source"]'); return Boolean(e && e.getClientRects().length) }, SH)
    if (await page.$(SH + '[data-testid="fsh-sheet-btn-controls"]') && !(await visible())) {
      await page.click(SH + '[data-testid="fsh-sheet-btn-controls"]', { timeout: 3000 })
      await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="source"]'); return Boolean(e && e.getClientRects().length) }, SH, { timeout: 3000 })
    }
    await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 3000 })
  }
  const slotWidths = []
  for (let w = 496; w <= 1920; w += 40) slotWidths.push(w)
  slotWidths.push(840)
  const slotBad = [], slotSeen = {}
  for (const w of slotWidths) {
    await showSlot(w)
    const g = await slotGeo()
    slotSeen[w] = g.missing ? 'missing' : `${g.gap}/${g.picW}of${g.content}/${g.below}`
    if (g.missing || !(g.gap >= 0 && g.gap <= 8) || Math.abs(g.picW - g.content) > 1 || Math.abs(g.picH - g.aspectH) > 1 || !g.nameBelow || g.nameGap > 8 || g.below > 8 || g.pageScroll) slotBad.push({ w, ...g })
    if (w === 840 || w === 1600) await shot(`p9-video-3-source-slot-${w}`)
  }
  PL.step(!slotBad.length, `${at} 3: the source slot shows its take at 496-1920 (40 px) and 840: label→poster gap <= 8 px, poster at the slot's content width ±1 px in the take's aspect, name under it, no empty band below ${JSON.stringify({ bad: slotBad.slice(0, 3), n: slotBad.length, seen: slotSeen })}`)
  await page.setViewportSize({ width: 1600, height: 1000 })

  })
  await guarded('4', async () => {
  // ---- Item 4 (VID-115): no media slot renders its registry note as text; the Motion guide's action carries the
  // tooltip (action + trigger). References (pictures, clips, Motion guide; the Frames page shows no slot list), 840 + 1600.
  const NOTES = /cropped to the video frame|Up to 3 files, each|Indices of reference clips|Plays exactly as given|continuation data \(\.mctx|same picture size as the first/
  for (const id of ['minimax-h3-references-v1']) {
    await boot()
    await pick.pickTarget(id)
    await page.waitForSelector(SH + '[data-testid="fsh-slot"][data-slot-id="control_video"]', { state: 'attached', timeout: 6000 })
    await page.waitForSelector(SH + '[data-testid="fsh-slot"][data-slot-id="control_video"]', { state: 'attached', timeout: 6000 })
    for (const w of [1600, 840]) {
      await page.setViewportSize({ width: w, height: 1000 })
      await page.waitForFunction(ww => Math.abs(window.innerWidth - ww) < 2, w, { timeout: 3000 })
      if (await page.$(SH + '[data-testid="fsh-sheet-btn-controls"]') && !(await page.evaluate(s => { const e = document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="control_video"]'); return Boolean(e && e.getClientRects().length) }, SH))) {
        await page.click(SH + '[data-testid="fsh-sheet-btn-controls"]', { timeout: 3000 })
        await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="fsh-slot"][data-slot-id="control_video"]'); return Boolean(e && e.getClientRects().length) }, SH, { timeout: 3000 })
      }
      const r = await page.evaluate(([s, re]) => {
        const box = document.querySelector(s + '[data-testid="fsh"]'), rx = new RegExp(re)
        const slots = [...box.querySelectorAll('[data-testid="fsh-slot"]')]
        const prose = [...box.querySelectorAll('p,span,div')].filter(e => e.getClientRects().length && !e.children.length && rx.test(e.textContent)).map(e => e.textContent)
        const guide = box.querySelector('[data-testid="fsh-slot"][data-slot-id="control_video"] [data-testid="fsh-slot-add"]')
        return { slots: slots.map(e => e.dataset.slotId), wnote: box.querySelectorAll('.fsh-wnote,[data-testid="fsh-slot-note"]').length, prose, guide: guide ? guide.title : null }
      }, [SH, NOTES.source])
      const guideOk = id.includes('references') ? r.guide === 'Choose a clip for Motion guide · click or drop an MP4' : r.guide === null
      PL.step(r.slots.length > 0 && r.wnote === 0 && r.prose.length === 0 && guideOk, `${at} 4 ${id} ${w}: no slot shows its registry note as text; the Motion guide's action says what it does (action + trigger) ${JSON.stringify(r)}`)
      if (id.includes('references')) await shot(`p9-video-4-slots-${w}`)
    }
  }
  await page.setViewportSize({ width: 1600, height: 1000 })
  })
  const widths5 = []
  for (let w = 496; w <= 1920; w += 40) widths5.push(w)
  widths5.push(840)

  // ---- Item 5a (VID-113): the line under Generate breaks only at separators: no visual line ends or starts with
  // "·" at 496-1920 (40 px) and 840 while a take runs and Continue is set (the longest line). Measured on the drawn
  // characters (Range rects; a separator drawn as ::before counts at its element's left edge).
  const sepGeo = () => page.evaluate(s => {
    const line = document.querySelector(s + '[data-testid="fsh-foot-line"]')
    if (!line || !line.getClientRects().length) return { missing: true }
    const seps = [], words = []
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const host = node.parentElement
      if (!host || host.closest('.fw-sr') || host.getBoundingClientRect().width < 1 || getComputedStyle(host).visibility === 'hidden' || getComputedStyle(host).opacity === '0') continue
      const text = node.textContent
      for (let i = 0; i < text.length; i += 1) {
        if (/\s/.test(text[i])) continue
        const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1)
        const rect = [...r.getClientRects()].find(x => x.width > 0)
        if (!rect) continue
        ;(text[i] === '·' ? seps : words).push({ top: Math.round(rect.top), left: rect.left, right: rect.right })
      }
    }
    for (const e of line.querySelectorAll('*')) {
      const c = getComputedStyle(e, '::before').content
      if (c && c.includes('·') && e.getClientRects().length) { const r = e.getClientRects()[0]; seps.push({ top: Math.round(r.top), left: r.left, right: r.left + 4, pseudo: true }) }
    }
    const same = (a, b) => Math.abs(a.top - b.top) < 3
    const atEnd = seps.filter(p => !words.some(w => same(w, p) && w.left >= p.right - 1)).length
    const atStart = seps.filter(p => !words.some(w => same(w, p) && w.right <= p.left + 1)).length
    const rows = new Set(words.map(w => w.top)).size
    return { text: line.textContent, rows, seps: seps.length, atEnd, atStart }
  }, SH)
  await guarded('5a', async () => {
    await boot()
    await pick.pickTarget('minimax-h3-frames-v1')
    await page.evaluate(() => { window.__p9mctx = { delivered: 124, head: 0, tail: 0 } })
    await pairTakes(true)
    await renderTake()
    await page.click(SH + '[data-testid="fw-dock-tab-take"]', { timeout: 3000 })
    await page.click(SH + '[data-testid="fsh-continue-take"]', { timeout: 3000 })
    await page.waitForSelector(SH + '[data-testid="fsh-in"] video', { timeout: 5000 })
    await page.click(SH + '[data-testid="fw-dock-tab-shot"]', { timeout: 3000 })
    await page.evaluate(() => { window.__fake.shootHold = true })
    await page.fill(PROMPT, '[Shot 1] The gull glides over the boats.')
    await page.waitForFunction(s => { const g = document.querySelector(s + '[data-testid="fsh-generate"]'); return g && !(g.disabled || g.getAttribute('aria-disabled') === 'true') }, SH, { timeout: 5000 }) /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
    const n = await page.evaluate(() => window.__fake.shootSubmits.length)
    await page.click(SH + '[data-testid="fsh-generate"]', { timeout: 3000 })
    await page.waitForFunction(n => window.__fake.shootSubmits.length > n, n, { timeout: 8000 })
    await page.waitForFunction(s => /after the current take/.test((document.querySelector(s + '[data-testid="fsh-foot-line"]') || {}).textContent || ''), SH, { timeout: 6000 })
    const bad = [], seen = {}
    let wrapped = 0
    for (const w of widths5) {
      await showFoot(w)
      // under 900 px the line lives in the Controls sheet (Generate alone shows in the compact footer): open it
      const lineShown = () => page.evaluate(s => { const e = document.querySelector(s + '[data-testid="fsh-foot-line"]'); return Boolean(e && e.getClientRects().length) }, SH)
      if (!(await lineShown()) && await page.$(SH + '[data-testid="fsh-sheet-btn-controls"]')) {
        await page.click(SH + '[data-testid="fsh-sheet-btn-controls"]', { timeout: 3000 })
        await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="fsh-foot-line"]'); return Boolean(e && e.getClientRects().length) }, SH, { timeout: 3000 })
        await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running' || (a.effect && a.effect.getTiming().iterations === Infinity)), null, { timeout: 3000 })
      }
      // Measure after a complete layout and ResizeObserver delivery, not between
      // the line wrapping and its row-start markers being refreshed. Do not wait
      // for a passing separator count: the first settled geometry must be right.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      const g = await sepGeo()
      seen[w] = g.missing ? 'missing' : `${g.rows}r/${g.atEnd}e/${g.atStart}s`
      if (!g.missing && g.rows > 1) wrapped += 1
      // Design change w39-face 2 (not a weakened check): the line lost "Local" (one separator less); every one of its two
      // separators is either drawn or hidden at a row start (one per row break), so drawn + row breaks >= 2.
      if (g.missing || g.atEnd || g.atStart || g.seps + (g.rows - 1) < 2 || g.seps < 1) bad.push({ w, ...g })
      if (w === 840 || w === 1600) await shot(`p9-video-5-generate-line-${w}`)
    }
    PL.step(!bad.length && wrapped > 0, `${at} 5a: the line under Generate never ends or starts a line with "·" at 496-1920 (40 px) and 840 (it wraps at ${wrapped} widths) ${JSON.stringify({ bad: bad.slice(0, 3), n: bad.length, seen })}`,
      { id: 'generate-line-wrap', reason: 'separator geometry or wrap count disagrees', observed: { wrapped, bad, seen } })
    await page.evaluate(() => { window.__fake.shootHold = false })
    await page.setViewportSize({ width: 1600, height: 1000 })
  })

  // ---- Item 5b (VID-114): the take strip scrolls the running take fully into view when it changes (840 + 1600):
  // eight takes overflow the strip; the ninth starts running at the far end and is fully inside the strip's box.
  const stripGeo = () => page.evaluate(s => {
    const box = document.querySelector(s + '[data-testid="fsh-strip"] [data-testid="fsh-takes"]')
    if (!box) return { missing: true }
    const run = [...box.querySelectorAll('[data-testid="fsh-take"]')].find(e => e.dataset.state === 'running' || e.dataset.state === 'sending')
    const b = box.getBoundingClientRect(), r = run && run.getBoundingClientRect()
    return { overflow: box.scrollWidth > box.clientWidth + 1, running: run ? run.dataset.label : null, inside: Boolean(r) && r.left >= b.left - 0.5 && r.right <= b.right + 0.5, left: r ? Math.round(r.left - b.left) : null, right: r ? Math.round(b.right - r.right) : null, scroll: Math.round(box.scrollLeft), pageScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth }
  }, SH)
  await guarded('5b', async () => {
    await boot()
    await pick.pickTarget('minimax-h3-frames-v1')
    await page.evaluate(() => { window.__p9mctx = { delivered: 124, head: 0, tail: 0 } })
    await pairTakes(true)
    for (let i = 0; i < 8; i += 1) await renderTake()
    for (const w of [840, 1600]) {
      await page.setViewportSize({ width: w, height: 1000 })
      await page.waitForFunction(ww => Math.abs(window.innerWidth - ww) < 2, w, { timeout: 3000 })
      await page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fsh-strip"] [data-testid="fsh-takes"]'); if (b) b.scrollLeft = 0 }, SH)
      await page.evaluate(() => { window.__fake.shootHold = true })
      const n = await page.evaluate(() => window.__fake.shootSubmits.length)
      await page.click(SH + '[data-testid="fsh-generate"]', { timeout: 3000 })
      await page.waitForFunction(n => window.__fake.shootSubmits.length > n, n, { timeout: 8000 })
      await page.waitForFunction(s => Boolean(document.querySelector(s + '[data-testid="fsh-strip"] [data-testid="fsh-take"][data-state="running"]')), SH, { timeout: 6000 })
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
      const g = await stripGeo()
      PL.step(!g.missing && g.overflow && g.running && g.inside && !g.pageScroll, `${at} 5b ${w}: the running take is scrolled fully into the take strip ${JSON.stringify(g)}`)
      await shot(`p9-video-5-strip-running-${w}`)
      await page.evaluate(() => { window.__fake.shootHold = false })
      await page.waitForFunction(() => Object.values(window.__fake.shootJobs).every(j => j.state !== 'running'), null, { timeout: 25000 })
    }
    await page.setViewportSize({ width: 1600, height: 1000 })
  })
}
