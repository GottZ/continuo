'use strict'
// Page-live section W39Video (--only W39Video), lane w39-p2-video: the artist's two circles on the Video page.
//  1 (W39_VIDEO_ITEMS=1): every action group in the Video page's right panel (Take, Shot, History tabs) lays its
//    buttons out in whole rows that share ONE right edge (within 0.5 px, the group's content edge), no button
//    label is cut unless its tooltip holds the whole text; Measure sync ends on the same right edge. Measured at the
//    panel's default width (320) and its narrowest (220), dark and light. Picture take-actions-<tag>.png (2x).
//    Section heads (collapsible .fim-blk-h, titled .fw-sec-h) are no action group; they share one right edge instead (1c).
//  2 (W39_VIDEO_ITEMS=2): the player's transport speaks Cut's language: 36 px bar, Cut's order and glyphs (stepb/stepf
//    for start/end, chevrons for one frame, as Cut), ghost FwButtons 28 px, Play the largest, Loop in the house pressed
//    look, the time Cut's 14 px 600 tabular and stronger than the total, the total the take's LENGTH (its frame count).
//    Picture transport-<tag>.png: Video dark, Video light, Cut dark, Cut light (2x).
// Takes come from the fake /submit + /poll (continuation data paired like shoot-continue.cjs); nothing is rendered.
const path = require('path')
module.exports = PL => async () => {
  const page = PL.page, fs = PL.fs, SH = '[data-slot="shoot"] '
  const ITEMS = (process.env.W39_VIDEO_ITEMS || '1,2').split(',')
  const TAG = process.env.W39_VIDEO_TAG || 'after'
  const OUT = PL.SHOTS || null
  const errors0 = PL.errors.length
  // No waits for time: every step waits for its condition, then two frames for the paint it announced.
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const LIGHT = /const LIGHT = '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, 'shoot-continue.cjs'), 'utf8'))[1]
  const theme = async light => { await page.evaluate(([on, css]) => { let s = document.getElementById('w39v-light'); if (on && !s) { s = document.createElement('style'); s.id = 'w39v-light'; s.textContent = css; document.head.appendChild(s) } if (!on && s) s.remove() }, [light, LIGHT]); await page.waitForFunction(on => Boolean(document.getElementById('w39v-light')) === on, light, { timeout: 5000 }); await frames() }
  const { PNG } = require(require('module').createRequire(path.join(PL.NM, 'x.js')).resolve('pngjs'))
  // Real pixels at 2x: the clip of a node, rendered at device scale 2 (CDP), then the viewport is restored.
  const shot2x = async (sel, vw, vh) => {
    const boxOf = () => page.evaluate(q => { const e = document.querySelector(q); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }, sel)
    if (!(await boxOf())) return null
    // The scale to come back to, read before the override.
    const dpr0 = await page.evaluate(() => window.devicePixelRatio)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 2, mobile: false })
    await page.waitForFunction(() => window.devicePixelRatio === 2, null, { timeout: 5000 }); await frames()
    const box = await boxOf() // read after the override: a re-layout may move the node
    // CDP's own capture: Playwright's screenshot would render at its own (1x) scale, not the override.
    const shotData = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, box.x - 4), y: Math.max(0, box.y - 4), width: Math.min(box.width + 8, vw), height: Math.min(box.height + 8, vh), scale: 1 } })
    const buf = Buffer.from(shotData.data, 'base64')
    await cdp.send('Emulation.clearDeviceMetricsOverride'); await cdp.detach()
    await page.setViewportSize({ width: vw, height: vh })
    await page.waitForFunction(d => window.devicePixelRatio === d, dpr0, { timeout: 5000 }); await frames()
    return PNG.sync.read(buf)
  }
  // Side by side, top aligned, 16 px apart, on mid grey.
  const board = (name, imgs) => {
    imgs = imgs.filter(Boolean); if (!OUT || !imgs.length) return
    const W = imgs.reduce((a, i) => a + i.width + 16, 16), H = Math.max(...imgs.map(i => i.height)) + 32
    const out = new PNG({ width: W, height: H }); out.data.fill(128)
    let x = 16
    for (const i of imgs) { PNG.bitblt(i, out, 0, 0, i.width, i.height, x, 16); x += i.width + 16 }
    fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name + '.png'), PNG.sync.write(out))
  }
  const boardCol = (name, imgs) => {
    imgs = imgs.filter(Boolean); if (!OUT || !imgs.length) return
    const W = Math.max(...imgs.map(i => i.width)) + 32, H = imgs.reduce((a, i) => a + i.height + 16, 16)
    const out = new PNG({ width: W, height: H }); out.data.fill(128)
    let y = 16
    for (const i of imgs) { PNG.bitblt(i, out, 0, 0, i.width, i.height, 16, y); y += i.height + 16 }
    fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, name + '.png'), PNG.sync.write(out))
  }
  const tap = sel => page.click(sel, { timeout: 3000 }).catch(() => null)
  const toTab = async t => { await tap(SH + '[data-testid="fw-dock-tab-' + t + '"]'); await page.waitForSelector(SH + '[data-testid="fw-dock-tab-' + t + '"][aria-selected="true"]', { timeout: 5000 }).catch(() => {}); await frames() }

  // Every action group of the right panel: an element whose own (display:contents flattened) children hold >= 2
  // text buttons. Rows = children grouped by top; each row's right edge vs the group's content right edge.
  const groups = () => page.evaluate(s => {
    const panel = document.querySelector(s + '.fw-insp') || document.querySelector(s + '[data-testid="fsh-dock-take"]')
    if (!panel) return { missing: true }
    const vis = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'
    const kids = e => [...e.children].flatMap(c => getComputedStyle(c).display === 'contents' ? kids(c) : [c]).filter(c => c.tagName !== 'STYLE' && vis(c))
    const textBtn = b => b.tagName === 'BUTTON' && vis(b) && b.textContent.trim().length > 1 && !b.closest('.fw-seg,.fw-dtabs,.fw-tabs,.fsh-stars,[role=tablist],.fw-sec-h,.fim-blk-h,.fw-hist,.fw-menu')
    const ownBtn = c => textBtn(c) ? c : ([...c.querySelectorAll('button')].filter(textBtn).length === 1 && c.getBoundingClientRect().height <= 40 ? [...c.querySelectorAll('button')].find(textBtn) : null)
    const out = []
    for (const e of panel.querySelectorAll('*')) {
      // the footer (one primary + Generate, stacked full width) is not an action group
    if (!vis(e) || getComputedStyle(e).display === 'contents' || e.matches('.fw-seg,.fw-dtabs,.fsh-stars,button,button *,.fw-insp-f,.fw-insp-f *')) continue
      const items = kids(e).map(c => ({ c, b: ownBtn(c) })).filter(x => x.b)
      if (items.length < 2) continue
      const cs = getComputedStyle(e), r = e.getBoundingClientRect()
      const right = r.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth)
      const rows = []
      for (const { c } of items) { const cr = c.getBoundingClientRect(); const row = rows.find(x => Math.abs(x.top - cr.top) < 4); if (row) { row.right = Math.max(row.right, cr.right); row.n += 1; row.ws.push(cr.width) } else rows.push({ top: cr.top, right: cr.right, n: 1, ws: [cr.width] }) }
      const cut = items.map(({ b }) => { const t = b.querySelector('.fw-btn-t') || b; const text = b.textContent.trim(); const tip = b.getAttribute('title') || (b.parentElement && b.parentElement.getAttribute('title')) || ''; return { text, cut: t.scrollWidth > t.clientWidth + 0.5 || t.getClientRects().length > 1 && t.getBoundingClientRect().height > b.getBoundingClientRect().height, tipWhole: tip.includes(text), w: Math.round(b.getBoundingClientRect().width * 10) / 10 } })
      out.push({ cls: String(e.className || e.tagName).slice(0, 40), testid: e.dataset.testid || '', right: Math.round(right * 10) / 10,
        rows: rows.map(x => ({ n: x.n, right: Math.round(x.right * 10) / 10 })), btns: cut,
        ragged: rows.some(x => Math.abs(x.right - right) > 0.5), unequal: rows.some(x => Math.max(...x.ws) - Math.min(...x.ws) > 0.5), badCut: cut.filter(x => x.cut && !x.tipWhole).map(x => x.text) })
    }
    const sync = document.querySelector(s + '[data-testid="fsh-take-sync-measure"]'), acts = document.querySelector(s + '[data-testid="fsh-take-actions"]')
    const syncRight = sync && acts && vis(sync) ? Math.round((sync.getBoundingClientRect().right - (acts.getBoundingClientRect().right - parseFloat(getComputedStyle(acts).paddingRight))) * 10) / 10 : null
    // Section heads are not an action group: the collapsible ones (.fim-blk-h) and the titled ones (.fw-sec-h) of the
    // Shot body instead share one right edge with each other (±0.5 px).
    const body = panel.querySelector('[data-testid="fsh-body"]')
    const heads = body ? [...body.querySelectorAll('.fim-blk-h,.fw-sec-h')].filter(vis).map(h => ({ t: h.textContent.trim().slice(0, 24), right: Math.round(h.getBoundingClientRect().right * 10) / 10 })) : []
    return { groups: out, syncRight, heads }
  }, SH)

  if (ITEMS.includes('1') || ITEMS.includes('2')) {
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.evaluate(() => {
      if (window.__storage) { for (const k of Object.keys(window.__storage)) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'shoot'; window.__storage['filmSuite.page.jobsOpen'] = false; window.__storage['filmSuite.shoot.dockTab'] = 'take' }
      if (window.__fake) { window.__fake.shootJobs = {}; window.__fake.shootSubmits = [] }
    })
    PL.frame = null
    PL.shootLive = true
    await PL.install('full')
    await PL.decideNoProject()
    // a project is open (Compare… and Measure sync need one), as in take-sync.cjs
    await page.evaluate(p => window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 3902 }), { project_id: 'prj_' + '39'.repeat(16), name: 'One Sec', revision: 1, shoot: { revision: 1, state: {} } })
    await page.waitForSelector(SH + '[data-testid="fsh"]', { timeout: 8000 }); await frames()
    // Continuation data like the backend's poll (shoot-continue.cjs): every take is a paired root of 124 frames.
    await page.evaluate(() => {
      const hex = n => String(n).repeat(64).slice(0, 64)
      window.__w39v = { n: 0 }
      const base = window.fakeRest
      window.fakeRest = async (url, opts = {}) => {
        const body = opts.body || {}
        if (url === '/poll' && window.__fake.shootJobs[body.id]) window.__fake.shootJobs[body.id].fail = false
        // the scene engine is installed and has measured nothing: the Sync row offers Measure sync
        if (url === '/scene/map') return { job_id: null, state: 'none', source: {} }
        const r = await base(url, opts)
        if (url === '/poll' && r && r.details && r.details.status === 'ready') {
          const n = (window.__w39v[body.id] = window.__w39v[body.id] || ++window.__w39v.n)
          return { ...r, details: { ...r.details, mctx_state: 'paired', mctx: { self_id: hex(n), parent_id: '', parents: [], relation: 'root', pins: [], width: 960, height: 544, delivered_frames: 124, seams: {} }, motion_activity: 4.3, frozen: false } }
        }
        return r
      }
    })
    const pick = require('./video-pick.cjs')(() => PL.page, SH)
    await toTab('shot')
    await pick.choose(SH + '[data-testid="fsh-provider"]', 'comfyui-local')
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="fsh-target"]'); const o = e && e.options[e.selectedIndex]; return Boolean(o && o.dataset.provider === 'comfyui-local') }, SH, { timeout: 5000 }).catch(() => {})
    await pick.choose(SH + '[data-testid="fsh-target"]', 'minimax-h3-t2v-sampling-v2')
    await page.waitForFunction(s => (document.querySelector(s + '[data-testid="fsh-target"]') || {}).value === 'minimax-h3-t2v-sampling-v2', SH, { timeout: 5000 }).catch(() => {}); await frames()
    const generate = async text => {
      await page.fill(SH + '[data-testid="fsh-prompt-input"]', text, { timeout: 3000 }).catch(() => null)
      const n = await page.evaluate(() => window.__fake.shootSubmits.length)
      await page.waitForFunction(s => { const g = document.querySelector(s + '[data-testid="fsh-generate"]'); return g && g.getAttribute('aria-disabled') !== 'true' && !g.disabled }, SH, { timeout: 5000 }).catch(() => {})
      await tap(SH + '[data-testid="fsh-generate"]')
      await page.waitForFunction(k => window.__fake.shootSubmits.length > k, n, { timeout: 8000 }).catch(() => {})
      await page.waitForFunction(() => Object.values(window.__fake.shootJobs).every(j => j.state !== 'running'), null, { timeout: 25000 }).catch(() => {})
      // every submitted take has come back ready through the paired poll, and the page shows a take's facts
      await page.waitForFunction(s => window.__w39v.n >= window.__fake.shootSubmits.length && Boolean(document.querySelector(s + '[data-testid="fsh-take-meta"]')), SH, { timeout: 8000 }).catch(() => {}); await frames()
    }
    await generate('[Shot 1] A steam train comes straight at the camera.')
    await generate('[Shot 1] The train passes, smoke over the field.')
    // a changed prompt: the shown take offers "Use these settings"
    await page.fill(SH + '[data-testid="fsh-prompt-input"]', '[Shot 1] Something else.', { timeout: 3000 }).catch(() => null)
    await page.waitForSelector(SH + '[data-testid="fsh-reuse"]', { timeout: 5000 }).catch(() => {}); await frames()
  }

  if (ITEMS.includes('1')) {
    const seen = {}, pics = []
    for (const [label, width] of [['default', null], ['narrowest', 220]]) {
      await page.evaluate(w => { if (w) window.__storage['filmSuite.shoot.inspectorWidth'] = w; else delete window.__storage['filmSuite.shoot.inspectorWidth'] }, width)
      if (width) { await page.focus(SH + '[data-testid="fw-split-insp"]').catch(() => {}); for (let i = 0; i < 30; i++) await page.keyboard.press('ArrowRight').catch(() => {}); await page.waitForFunction(s => { const e = document.querySelector(s + '.fw-insp'); return Boolean(e) && e.getBoundingClientRect().width <= 221 }, SH, { timeout: 5000 }).catch(() => {}); await frames() }
      for (const light of [false, true]) {
        await theme(light)
        const per = {}
        for (const tab of ['take', 'shot', 'history']) {
          await toTab(tab)
          per[tab] = await groups()
        }
        const inspW = await page.evaluate(s => Math.round((document.querySelector(s + '.fw-insp') || { getBoundingClientRect: () => ({ width: 0 }) }).getBoundingClientRect().width), SH)
        seen[`${label}-${light ? 'light' : 'dark'}`] = { inspW, ...per }
        console.log(`W39Video measure ${label} ${light ? 'light' : 'dark'} insp ${inspW}: ${JSON.stringify(per)}`)
        await toTab('take')
        pics.push(await shot2x(SH + '[data-testid="fsh-dock-take"]', 1600, 1000))
      }
      await theme(false)
    }
    board(`take-actions-${TAG}`, pics)
    const all = Object.entries(seen).flatMap(([k, v]) => ['take', 'shot', 'history'].flatMap(t => (v[t].groups || []).map(g => ({ at: `${k}/${t}`, ...g }))))
    const bad = all.filter(g => g.ragged || g.unequal || g.badCut.length)
    const takeGroups = Object.values(seen).map(v => (v.take.groups || []).length)
    const syncBad = Object.entries(seen).filter(([, v]) => v.take.syncRight === null || Math.abs(v.take.syncRight) > 0.5).map(([k, v]) => [k, v.take.syncRight])
    const narrowOk = Object.entries(seen).every(([k, v]) => !k.startsWith('narrowest') || v.inspW <= 221)
    PL.step(!bad.length && takeGroups.every(n => n >= 2) && narrowOk, `W39Video 1a: every action group of the Video right panel (Take, Shot, History; panel 320 and 220 px, dark and light) ends every row on its content edge (±0.5 px) in equal columns (±0.5 px) and cuts no label without a whole-text tooltip ${JSON.stringify({ groups: all.length, takeGroups, narrowOk, bad: bad.slice(0, 6) })}`)
    const headsBad = Object.entries(seen).filter(([, v]) => { const r = (v.shot.heads || []).map(h => h.right); return r.length < 2 || Math.max(...r) - Math.min(...r) > 0.5 }).map(([k, v]) => [k, v.shot.heads])
    PL.step(!headsBad.length, `W39Video 1c: on the Shot tab every section head (collapsible and titled) ends on one right edge (±0.5 px) at both widths and themes ${JSON.stringify(headsBad.slice(0, 2))}`)
    PL.step(!syncBad.length, `W39Video 1b: Measure sync ends on the Take actions' right edge (±0.5 px) at both widths and themes ${JSON.stringify(syncBad)}`)
    await page.evaluate(() => { delete window.__storage['filmSuite.shoot.inspectorWidth'] })
  }

  if (ITEMS.includes('2')) {
    // The player bar of the shown take (Take 2, 124 delivered frames) vs Cut's transport (booth fixture, as decided-notes.cjs).
    await toTab('take')
    await page.waitForSelector(SH + '[data-testid="fsh-bar"]', { timeout: 6000 }).catch(() => {})
    const ICON = { stepb: 'M6 5v14M18 5.5v13L9 12z', stepf: 'M18 5v14M6 5.5v13L15 12z', 'chev-l': null, 'chev-r': null }
    const barOf = (root, sel) => page.evaluate(([r, q]) => {
      const bar = document.querySelector(r + q); if (!bar) return null
      const vis = e => e.getClientRects().length > 0
      const bx = bar.getBoundingClientRect()
      const btns = [...bar.querySelectorAll('button')].filter(vis).map(b => { const r2 = b.getBoundingClientRect(), cs = getComputedStyle(b), ic = b.querySelector('svg'), icr = ic ? ic.getBoundingClientRect() : null
        return { id: b.dataset.testid || b.getAttribute('aria-label'), w: Math.round(r2.width * 10) / 10, h: Math.round(r2.height * 10) / 10, glyph: ic ? Math.round(icr.width) : 0, d: ic ? (ic.querySelector('path') || {}).getAttribute && ic.querySelector('path').getAttribute('d') : '', pressed: b.getAttribute('aria-pressed'),
          bg: cs.backgroundColor, border: cs.borderTopColor, borderW: cs.borderTopWidth, shadow: cs.boxShadow, cls: b.className } })
      const tcEl = bar.querySelector('[data-testid="fsh-timecode"],.tlt-tc')
      const font = e => { if (!e) return null; const cs = getComputedStyle(e); return { size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight), nums: cs.fontVariantNumeric, color: cs.color, text: e.textContent } }
      return { h: Math.round(bx.height * 10) / 10, btns, tc: font(tcEl), now: font(bar.querySelector('.fsh-tc-now')), len: font(bar.querySelector('.fsh-tc-len')), frames: Number((bar.querySelector('[data-testid="fsh-tc-len"]') || { dataset: {} }).dataset.frames) || null }
    }, [root, sel])
    const metaFrames = await page.evaluate(s => { const dl = document.querySelector(s + '[data-testid="fsh-take-meta"]'); if (!dl) return null; const dt = [...dl.querySelectorAll('dt')].find(e => e.textContent === 'Length'); const m = dt && / (\d+) f$/.exec(dt.nextElementSibling.textContent); return m ? Number(m[1]) : null }, SH)
    const pics = [], seen = {}
    for (const light of [false, true]) {
      await theme(light)
      const v = await barOf(SH, '[data-testid="fsh-bar"]')
      seen[light ? 'light' : 'dark'] = v
      console.log(`W39Video transport video ${light ? 'light' : 'dark'}: ${JSON.stringify(v)}`)
      pics.push(await shot2x(SH + '[data-testid="fsh-bar"]', 1600, 1000))
    }
    await theme(false)
    const v = seen.dark
    const by = id => (v && v.btns.find(b => b.id === id)) || null
    const order = v ? v.btns.map(b => b.id).join(' ') : ''
    const want = 'fsh-to-start fsh-step-back fsh-play fsh-step-fwd fsh-to-end fsh-loop fsh-mute fsh-fullscreen'
    const play = by('fsh-play'), others = v ? v.btns.filter(b => b.id !== 'fsh-play') : []
    PL.step(Boolean(v) && v.h === 36 && order === want, `W39Video 2a: the Video bar is 36 px (house bar) with Cut's order: To start · frame back · Play · frame forward · To end, then Loop · Volume · Full screen ${JSON.stringify({ h: v && v.h, order })}`)
    PL.step(Boolean(v && play) && (by('fsh-to-start') || {}).d === ICON.stepb && (by('fsh-to-end') || {}).d === ICON.stepf && others.every(b => b.h === 28 && b.w === 28 && b.glyph === 16 && /fw-btn-ghost/.test(b.cls)) && play.w > 28 && play.h > 28 && play.glyph > 16,
      `W39Video 2b: Cut's glyphs (stepb/stepf for start/end) as ghost FwButtons 28×28 with 16 px glyphs; Play the largest target ${JSON.stringify(v && v.btns.map(b => [b.id, b.w, b.h, b.glyph]))}`)
    const loopB = by('fsh-loop')
    const transparent = c => /rgba\(0, 0, 0, 0\)|transparent/.test(c)
    PL.step(['dark', 'light'].every(t => { const l = seen[t] && seen[t].btns.find(b => b.id === 'fsh-loop'); return l && l.pressed === 'true' && /fw-btn/.test(l.cls) && (transparent(l.border) || l.borderW === '0px') && !transparent(l.bg) }),
      `W39Video 2c: Loop (on) wears the house pressed look of .fw-btn (fill, no own border box), dark and light ${JSON.stringify(['dark', 'light'].map(t => seen[t] && seen[t].btns.find(b => b.id === 'fsh-loop')))}`)
    PL.step(['dark', 'light'].every(t => { const x = seen[t]; return x && x.now && x.len && x.now.size === 14 && x.now.weight === 600 && /tabular-nums/.test(x.now.nums) && x.len.weight < x.now.weight && x.len.size < x.now.size && /tabular-nums/.test(x.len.nums) }),
      `W39Video 2d: the current time is Cut's timecode type (14 px 600 tabular) and stronger than the total (smaller, 400) ${JSON.stringify(['dark', 'light'].map(t => seen[t] && [seen[t].now, seen[t].len]))}`)
    const lenWant = metaFrames ? `${Math.floor(metaFrames / 24)} s ${String(metaFrames % 24).padStart(2, '0')} f` : null
    PL.step(Boolean(metaFrames) && Boolean(v && v.tc) && v.frames === metaFrames && Boolean(v.len) && v.len.text === lenWant && /^00:00:00:00 \/ /.test(v.tc.text),
      `W39Video 2e: the total is a DURATION equal to the take's frame count in the panel (Length · N f): frames ÷ 24 fps ${JSON.stringify({ metaFrames, frames: v && v.frames, total: v && v.len && v.len.text, want: lenWant, tc: v && v.tc && v.tc.text })}`)
    // Cut's transport for the side-by-side picture (booth fixture).
    const TL = '[data-slot="timeline"] '
    const state = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'timeline', 'sample-cut.json'), 'utf8')).state
    const project = { project_id: 'prj_' + '35'.repeat(16), name: 'Sample film', revision: 1, shoot: { revision: 1, state: {} } }
    const fake = () => { const base = window.fakeRest; window.fakeRest = async (url, opts = {}) => { const t = window.__w39v2; if (t && url === '/projects/timeline/read') return { exists: true, revision: 1, state: t.state, sources: [] }; return base(url, opts) } }
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = false
    await PL.install('full', { before: [fake] })
    await page.evaluate(s => { window.__w39v2 = { state: s } }, state)
    await page.evaluate(p => window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 3903 }), project)
    await page.waitForSelector(TL + '[data-testid="tl-transport"]', { timeout: 10000 }).catch(() => {})
    for (const light of [false, true]) {
      await theme(light)
      console.log(`W39Video transport cut ${light ? 'light' : 'dark'}: ${JSON.stringify(await barOf(TL, '[data-testid="tl-transport"]'))}`)
      pics.push(await shot2x(TL + '[data-testid="tl-transport"]', 1600, 1000))
    }
    await theme(false)
    // video dark, video light, cut dark, cut light
    // one column (video dark, video light, cut dark, cut light), so each bar stays readable
    boardCol(`transport-${TAG}`, pics)
  }

  PL.step(PL.errors.length === errors0, `W39Video: no page errors ${JSON.stringify(PL.errors.slice(errors0, errors0 + 3))}`)
}
