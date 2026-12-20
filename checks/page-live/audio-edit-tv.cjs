'use strict'
// Film Suite page-live section W16Tv (run alone with --only W16Tv): lane w16-tv, the Audio Edit work surface after
// D-2 Tafel 2 (the approved Audio board 2a, kit tafel2-kit variants-d2.js D2.s2a; DESIGN.md "Time view").
// Item 1: the bar is one 36 px row (Create | Edit, file, facts, Undo/Redo icons; no "Change track"), the tool row is
// 36 px above the lanes (Select · Range · Marker · Beat here | Snap · Snap to beats | Lanes, Zoom −, +, Fit, Whole),
// tool buttons 28 px square ghost icons, no framed action button, groups >= 12 px apart. Measured at 1600x1000 and the
// 496x790 pane, dark and light. Every wait waits for a signal (DOM state), never for time.
module.exports = PL => async () => {
  const page = PL.page
  const SH = '[data-slot="shoot"] '
  const THEMES = require('./music-themes.cjs')
  const paint = mode => page.evaluate(vars => { let st = document.getElementById('music-theme'); if (!vars) { if (st) st.remove(); return } if (!st) { st = document.createElement('style'); st.id = 'music-theme'; document.head.appendChild(st) } st.textContent = ':root{' + Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';') + '}' }, mode === 'light' ? THEMES.light : null)
  const settled = () => page.waitForFunction(() => !document.getAnimations().some(a => a.playState === 'running'), null, { timeout: 5000 })
  const boot = async vp => {
    PL.frame = vp.width === 496 ? { w: 496, h: vp.height } : null
    await page.setViewportSize(vp.width === 496 ? { width: 496 + 960, height: vp.height } : vp)
    // The mounted page saves its state shortly after any change: clearing window.__storage under a live page lost a
    // race (the page wrote the open song back within 100 ms and the next install restored it, so "Choose" was gone).
    // Leave the page first; install() then takes PL.savedStorage as set below.
    await page.goto('about:blank')
    PL.shootLive = true
    PL.savedStorage = { 'filmSuite.page.module': 'shoot', 'filmSuite.page.jobsOpen': false }
    await PL.install('full')
    await PL.decideNoProject()
    await page.click('[data-seg="music"]')
    await page.waitForSelector(SH + '[data-testid="fmu"]')
    await page.evaluate(() => { window.hermesDesktop.selectPaths = async () => ['C:/music/long-song.wav'] })
    await require('./audio-edit-open-song.cjs')(page, SH) /* AUD-055: no picker on empty Audio; the song arrives as from Media */
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="mpro"]'); return e && e.dataset.analysis === 'done' && document.querySelector(s + '[data-testid="mpro-canvas"]') }, SH, { timeout: 15000 })
    await settled()
  }
  // Item 1: bar and tool row geometry.
  const readBar = () => page.evaluate(s => {
    const q = x => document.querySelector(s + x)
    const vis = e => e && e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
    const H = e => (e ? Math.round(e.getBoundingClientRect().height * 10) / 10 : null)
    const bar = q('[data-testid="fmu-controls"]'), row = q('[data-testid="aud-toolrow"]')
    const framed = el => { const cs = getComputedStyle(el); const w = parseFloat(cs.borderTopWidth) || 0; const c = cs.borderTopColor; return w > 0 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(c) }
    const actions = root => (root ? [...root.querySelectorAll('button')] : []).filter(vis).filter(b => !b.closest('.fw-seg'))
    const framedActions = [...actions(bar), ...actions(row)].filter(framed).map(b => b.getAttribute('data-testid') || b.textContent.trim().slice(0, 20))
    const tools = actions(row).map(b => { const r = b.getBoundingClientRect(); return { id: b.getAttribute('data-testid') || b.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height), title: b.getAttribute('title') || '' } })
    const groups = row ? [...row.querySelectorAll(':scope > [data-group]')].filter(vis).map(g => g.getBoundingClientRect()) : []
    const gaps = groups.slice(1).map((g, i) => Math.round(g.left - groups[i].right))
    const rowBox = row && row.getBoundingClientRect()
    const clipped = row ? [...row.querySelectorAll('button')].filter(vis).filter(b => { const r = b.getBoundingClientRect(); return r.right > rowBox.right + 0.5 || r.left < rowBox.left - 0.5 }).map(b => b.getAttribute('data-testid')) : null
    const lanes = q('[data-testid="mpro-tl"]')
    return {
      bar: H(bar), row: H(row), framedActions, tools, gaps, clipped,
      rowAboveLanes: row && lanes ? row.getBoundingClientRect().bottom <= lanes.getBoundingClientRect().top + 0.5 : false,
      change: Boolean(vis(q('[data-testid="fmu-choose"]'))), slider: Boolean(vis(q('[data-testid="mpro-zoom"]'))), oldBar: Boolean(vis(q('[data-testid="mpro-bar"]'))), toolCol: Boolean(vis(q('[data-testid="aud-tools"]'))),
      undo: Boolean(vis(q('[data-testid="aud-undo-b"]'))) && bar ? bar.contains(q('[data-testid="aud-undo-b"]')) : false,
      keep: ['aud-tool-select', 'aud-tool-range', 'aud-tool-marker', 'aud-tool-beat', 'mpro-snap-toggle', 'mpro-fit', 'mpro-whole', 'aud-snap-beats', 'mpro-zoom-in', 'mpro-zoom-out', 'aud-lanes'].filter(id => !q(`[data-testid="${id}"]`)),
      // Every action is either a visible button or listed in the More button's data-hidden (nothing dropped).
      unreachable: row ? [...row.querySelectorAll('[data-tool]')].filter(b => !vis(b)).map(b => b.getAttribute('data-tool')).filter(id => !(((row.querySelector('[data-testid="aud-toolrow-more"]') || {}).dataset || {}).hidden || '').split(',').includes(id)) : null
    }
  }, SH)
  const readLanes = () => page.evaluate(s => {
    const q = x => document.querySelector(s + x), qa = x => [...document.querySelectorAll(s + x)]
    const vis = e => e && e.getClientRects().length && getComputedStyle(e).display !== 'none'
    const B = e => e && e.getBoundingClientRect()
    const aside = q('[data-testid="fmu-aside"]'), tl = q('[data-testid="mpro-tl"]')
    const ovEl = q('[data-testid="mpro-overview"]'), wave = q('[data-testid="mpro-wave"]')
    const ob = vis(ovEl) ? B(ovEl) : null, wb = B(wave)
    const ruler = q('[data-testid="mpro-ruler"]')
    const labels = qa('[data-testid="mpro-rl"]').filter(vis)
    const xs = labels.map(l => Number(l.dataset.x)).sort((a, b) => a - b)
    const ticks = qa('.mpro-tick').filter(vis).map(t => B(t).left).sort((a, b) => a - b)
    const gapMin = list => list.slice(1).reduce((m, x, i) => Math.min(m, x - list[i]), Infinity)
    const bl = q('[data-testid="trk-barsl"]')
    const bn = bl ? [...bl.querySelectorAll('[data-testid="aud-bar-n"]')].filter(vis) : []
    const bx = bn.map(b => B(b).left).sort((a, b) => a - b)
    const blb = bl && B(bl)
    const heads = qa('[data-testid="trk-head"]').filter(vis)
    const nm = (heads.find(h => h.querySelector('.mpro-hd-name')) || {}).querySelector?.('.mpro-hd-name') /* Changed by w18-aedit2 item 5 (board 2a: the ruler's gutter head is blank; the font is read on the first NAMED head) */
    const h = id => { const e = q(`[data-testid="${id}"]`); return vis(e) ? Math.round(B(e).height) : null }
    return {
      ov: ob && { x: ob.left, w: ob.width, h: ob.height, margin: getComputedStyle(ovEl).marginRight },
      lane: wb && { x: wb.left, w: wb.width },
      dock: { state: q('[data-testid="fmu"]').getAttribute('data-aei'), visible: vis(aside),
        side: vis(aside) && getComputedStyle(aside).position === 'absolute', edge: B(aside)?.left,
        line: aside && getComputedStyle(aside).borderLeftWidth, tlLine: getComputedStyle(tl).borderRightWidth,
        windowLine: getComputedStyle(q('[data-testid="mpro-ov-window"]')).borderRightWidth },
      ruler: ruler ? Math.round(B(ruler).height) : null, labels: labels.map(l => l.textContent), labelGap: Math.round(gapMin(xs)), tickGap: Math.round(gapMin(ticks) * 10) / 10,
      barWord: /bar/i.test(ruler ? ruler.textContent : ''),
      bars: bl ? { h: Math.round(blb.height), n: bn.map(b => b.textContent), gap: Math.round(gapMin(bx)), endRoom: bn.length ? Math.round(blb.right - Math.max(...bn.map(b => B(b).left))) : null } : null,
      heads: [...new Set(heads.map(e => Math.round(B(e).width)))], headCount: heads.length, headFont: nm ? `${getComputedStyle(nm).fontSize}/${getComputedStyle(nm).fontWeight}` : null,
      eyes: qa('[data-testid="trk-eye"],[data-testid="smap-hide"]').filter(vis).length,
      hs: { sections: h('mpro-sections'), wave: h('mpro-wave'), energy: h('mpro-energy') }
    }
  }, SH)
  const readTransport = () => page.evaluate(s => {
    const q = x => document.querySelector(s + x)
    const vis = e => e && e.getClientRects().length && getComputedStyle(e).display !== 'none'
    const B = e => e.getBoundingClientRect()
    const tr = q('[data-testid="mpro-transport"]'), tl = q('[data-testid="mpro-tl"]'), time = q('[data-testid="mpro-time"]')
    const framed = el => { const cs = getComputedStyle(el); return (parseFloat(cs.borderTopWidth) || 0) > 0 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(cs.borderTopColor) }
    const tb = tr && B(tr)
    const btns = ['mpro-stop', 'mpro-play-song', 'mpro-play', 'mpro-loop'].map(id => q(`[data-testid="${id}"]`)).filter(vis).map(b => ({ id: b.dataset.testid, w: Math.round(B(b).width), h: Math.round(B(b).height), framed: framed(b), title: b.getAttribute('title') || '' }))
    const fields = ['mpro-in', 'mpro-out', 'mpro-length'].map(id => q(`[data-testid="${id}"]`)).filter(vis).map(i => { const box = i.closest('.fw-num') || i; const r = B(box); return { id: i.dataset.testid, framed: framed(box), inside: r.right <= tb.right + 0.5 && r.left >= tb.left - 0.5 && r.top >= tb.top - 0.5 && r.bottom <= tb.bottom + 0.5 } })
    const col = q('[data-testid="mpro-col"]'), ev = q('[data-testid="mpro-events"]'), ml = q('[data-testid="mpro-markers"],[data-testid="mpro-marker-list"],[data-testid="mpro-mk-add"]')
    return { h: tb ? Math.round(tb.height) : null, belowLanes: tb && tl ? tb.top >= B(tl).bottom - 0.5 : false,
      tc: time ? `${getComputedStyle(time).fontSize}/${getComputedStyle(time).fontWeight}/${getComputedStyle(time).fontVariantNumeric}` : null, btns, fields,
      overlap: (() => { const parts = [...tr.querySelectorAll('button, input')].filter(vis).map(e => ({ id: e.dataset.testid, r: B(e) })); const out = []; parts.forEach((a, i) => parts.forEach((c, j) => { if (j > i && a.r.left < c.r.right - 0.5 && c.r.left < a.r.right - 0.5 && a.r.top < c.r.bottom - 0.5 && c.r.top < a.r.bottom - 0.5) out.push(`${a.id}/${c.id}`) })); return out })(),
      events: Boolean(ev && col && col.contains(ev) && vis(ev)), markersInInspector: Boolean(ml && ml.closest('[data-testid="fmu-aside"]')) }
  }, SH)
  // Exercise the existing music-test-30s.wav after the reference shots. Only the wide frame
  // distinguishes the two denominators. Read the ruler and media independently of the markers.
  const checkTime = async () => {
    const D = 30, id = name => SH + `[data-testid="mpro-${name}"]`
    await page.waitForFunction(s => {
      const a = document.querySelector(s + 'audio')
      return a && a.readyState >= 1 && !a.seeking && !document.querySelector(s + '[data-testid="mpro-play"]').disabled
    }, SH, { timeout: 6000 })
    const snap = id('snap-toggle')
    if (await page.getAttribute(snap, 'aria-pressed') === 'true') await page.click(snap)
    if (await page.isEnabled(id('whole'))) await page.click(id('whole'))
    const sample = () => page.evaluate(async s => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const q = sel => document.querySelector(s + sel), el = name => q(`[data-testid="mpro-${name}"]`)
      const box = e => e.getBoundingClientRect(), mid = e => e ? box(e).left + box(e).width / 2 : NaN
      const tl = el('tl'), ov = box(el('overview')), win = box(el('ov-window')), ruler = el('ruler'), audio = q('audio')
      return { L: box(tl).left + tl.clientLeft, W: tl.clientWidth, X: ov.left, O: ov.width,
        y: Math.round(box(ruler).top + 8), oy: Math.round(ov.top + ov.height / 2),
        a: Number(tl.dataset.viewStart), b: Number(tl.dataset.viewEnd), left: win.left, right: win.right,
        time: parseFloat(ruler.getAttribute('aria-valuenow')), media: audio.currentTime, paused: audio.paused,
        duration: audio.duration, snap: el('snap-toggle').getAttribute('aria-pressed'),
        mark: Number(el('playhead')?.dataset.time), laneX: mid(el('playhead')), ovX: mid(q('.mpro-ov-ph')) }
    }, SH)
    const near = (x, y) => Number.isFinite(x) && Math.abs(x - y) <= 1
    const points = [0.25, 0.5, 0.75]
    const seek = async (start, span) => {
      for (const f of points) {
        const { L, W, X, O, y } = await sample()
        const x = Math.round(L + W * f), target = width => start + (x - L) * span / width
        await page.mouse.click(x, y)
        await page.waitForFunction(s => !document.querySelector(s + 'audio').seeking, SH, { timeout: 5000 })
        const p = await sample(), t = target(W)
        const matches = expected => [p.time, p.media, p.mark].every(v => near(v * W / span, expected * W / span))
        PL.step(p.paused && p.snap === 'false' && matches(t) && near(p.laneX, x) && near(p.ovX, X + O * t / D),
          `W16Tv seek ${f} at ${x}px -> ${t}s (${JSON.stringify(p)})`)
        if (f === 0.75) PL.step(!matches(target(O)), 'W16Tv seek rejects the overview denominator')
      }
    }
    const g = await sample()
    PL.step(g.paused && g.duration === D && g.a === 0 && g.b === D && Math.abs(g.L - g.X) <= 0.5 && near(g.W - g.O, 8),
      `W16Tv docked whole song, 30 seconds (${JSON.stringify(g)})`)
    await seek(0, D)
    for (let i = 0; i < 2; i++) await page.click(id('zoom-in'))
    const span = D / (1.5 * 1.5), z = await sample()
    PL.step(near((z.b - z.a) * z.W / span, z.W), `W16Tv two zoom steps: ${z.b - z.a}s`)
    for (const f of [...points, 0.01, 0.99]) {
      const { X, O, W, oy } = z, x = Math.round(X + f * O)
      const start = width => Math.max(0, Math.min(D - span, D * (x - X) / width - span / 2))
      await page.mouse.move(Math.round(X + O / 2), oy)
      await page.mouse.down()
      try { await page.mouse.move(x, oy, { steps: 3 }) } finally { await page.mouse.up() }
      const p = await sample(), a = start(O)
      const windowAt = t => near(p.a * O / D, t * O / D) && near(p.b * O / D, (t + span) * O / D) &&
        near(p.left, X + O * t / D) && near(p.right, X + O * (t + span) / D)
      PL.step(p.paused && p.time === z.time && p.media === z.media && windowAt(a),
        `W16Tv overview drag ${f} pans without seeking (${JSON.stringify(p)})`)
      if (f === 0.75) PL.step(!windowAt(start(W)), 'W16Tv overview rejects the lane denominator')
    }
    // Last drag clamps to the end; use that independent interval, not the observed viewport.
    await seek(D - span, span)
  }
  for (const vp of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = vp.width
    await boot(vp)
    for (const mode of ['dark', 'light']) {
      await paint(mode); await settled()
      const r = await readBar()
      PL.step(r.bar === 36 && r.row === 36 && r.rowAboveLanes, `W16Tv ${W} ${mode}: bar 36 (${r.bar}), tool row 36 (${r.row}) above the lanes (${r.rowAboveLanes})`)
      const bad = r.tools.filter(t => t.w !== 28 || t.h !== 28 || !t.title)
      PL.step(r.tools.length >= 4 && bad.length === 0, `W16Tv ${W} ${mode}: tool-row buttons are 28x28 icons with a tooltip (${r.tools.length} visible; off: ${JSON.stringify(bad)})`)
      PL.step(r.framedActions.length === 0, `W16Tv ${W} ${mode}: no framed action button in bar or tool row (${JSON.stringify(r.framedActions)})`)
      PL.step(r.gaps.length >= 1 && r.gaps.every(g => g >= 12), `W16Tv ${W} ${mode}: tool-row groups >= 12 px apart (${JSON.stringify(r.gaps)})`)
      PL.step(!r.change && !r.slider && !r.oldBar && !r.toolCol && r.undo, `W16Tv ${W} ${mode}: Change track, the zoom slider, the old toolbar and the tool column are gone; Undo/Redo icons in the bar (${JSON.stringify({ change: r.change, slider: r.slider, oldBar: r.oldBar, toolCol: r.toolCol, undo: r.undo })})`)
      PL.step(r.keep.length === 0 && Array.isArray(r.clipped) && r.clipped.length === 0 && Array.isArray(r.unreachable) && r.unreachable.length === 0, `W16Tv ${W} ${mode}: every tool keeps its testid (${JSON.stringify(r.keep)}); nothing clipped (${JSON.stringify(r.clipped)}); every action visible or in More (unreachable ${JSON.stringify(r.unreachable)})`)
      // Item 2 (Tafel 2a lanes; DESIGN.md Time view): overview 24 over the lane column, ruler 28 in m:ss (labels >= 84 px,
      // minor ticks >= 8 px), a 22 px Bars lane with numbers only, head column 88, no eye per lane, lane heights.
      const g = await readLanes()
      // 3a21ddd70: only the docked inspector owns the seam. Never infer docking from the measured gap.
      const docked = W === 1600, inset = docked ? 8 : 0, d = g.dock
      PL.step(d.visible && d.side === docked && d.state === (docked ? 'docked' : null) &&
        (!docked || (d.line === '1px' && Math.abs(d.edge - g.lane.x - g.lane.w) <= 1)),
        `W16Tv ${W} ${mode}: inspector ${docked ? 'docked' : 'stacked'} (${JSON.stringify(d)})`)
      const spans = gap => g.ov && g.lane && Math.abs(g.ov.w - (g.lane.w - gap)) <= 1 &&
        Math.abs(g.ov.x + g.ov.w - (g.lane.x + g.lane.w - gap)) <= 1
      PL.step(g.ov && g.lane && g.ov.h === 24 && Math.abs(g.ov.x - g.lane.x) <= 0.5 && spans(inset) &&
        g.ov.margin === (docked ? '8px' : '1px') && d.tlLine === (docked ? '0px' : '1px') && d.windowLine === '1px',
        `W16Tv ${W} ${mode}: overview 24 px spans the lane column less ${inset}px (${JSON.stringify(g.ov)} vs lanes ${JSON.stringify(g.lane)})`)
      PL.step(docked ? !spans(0) && !spans(6) : !spans(8), `W16Tv ${W} ${mode}: reject wrong overview insets`)
      PL.step(g.ruler === 28 && g.labels.length >= 2 && g.labels.every(t => /^\d+:\d{2}$/.test(t)) && g.labelGap >= 84 && g.tickGap >= 8 && !g.barWord, `W16Tv ${W} ${mode}: ruler 28 (${g.ruler}) in m:ss ${JSON.stringify(g.labels)}, labels >= 84 px apart (${g.labelGap}), minor ticks >= 8 px (${g.tickGap}), no "bar" word (${g.barWord})`)
      PL.step(g.bars && g.bars.h === 22 && g.bars.n.length >= 2 && g.bars.n.every(t => /^\d+$/.test(t)) && g.bars.endRoom >= 20 && g.bars.gap >= 20, `W16Tv ${W} ${mode}: a 22 px Bars lane with numbers only (${JSON.stringify(g.bars)})`)
      PL.step(g.headCount >= 3 && g.heads.every(w => w === 104 /* Changed by w39-p2-wins (orchestrator item: full stem names beside M / S): head column 104, was 88 */) && g.eyes === 0 && g.headFont === '12px/600', `W16Tv ${W} ${mode}: head column 104 (${g.headCount} heads, widths ${JSON.stringify(g.heads)}), name 12/600 (${g.headFont}), no eye per lane (${g.eyes})`)
      PL.step(g.hs.sections === 22 && g.hs.wave >= 220 /* Changed by w25-audio2 item 1 (Audio board 2: the waveform fills the free lane height, >= 220 px; was a fixed 220) */ && (g.hs.energy === null || g.hs.energy === 32), `W16Tv ${W} ${mode}: lane heights event 22, curve 32, waveform 220 (${JSON.stringify(g.hs)})`)
      // Item 3 (Tafel 2a transport; DESIGN.md Transport): 36 px under the lanes, timecode 14/600 tabular at the left, 28 px
      // square ghost icons, IN · OUT · Length as framed fields; the full-width events list is gone from the work column.
      const t = await readTransport()
      PL.step(t.h === 36 && t.belowLanes && t.tc === '14px/600/tabular-nums', `W16Tv ${W} ${mode}: transport 36 (${t.h}) under the lanes (${t.belowLanes}), timecode 14/600 tabular (${t.tc})`)
      PL.step(t.btns.length === 4 && t.btns.every(b => b.w === 28 && b.h === 28 && !b.framed && b.title), `W16Tv ${W} ${mode}: To start · Play · Play IN–OUT · Loop as 28 px ghost icons with tooltips (${JSON.stringify(t.btns)})`)
      PL.step(t.fields.length === 3 && t.fields.every(f => f.framed && f.inside) && t.overlap.length === 0, `W16Tv ${W} ${mode}: IN · OUT · Length are framed fields inside the transport, nothing overlaps (${JSON.stringify(t.fields)}; overlaps ${JSON.stringify(t.overlap)})`)
      PL.step(!t.events && t.markersInInspector, `W16Tv ${W} ${mode}: no events list in the work column (${t.events}); the Markers list sits in the inspector column (${t.markersInInspector})`)
      await PL.shot(`w16-tv-bar-${W}-${mode}`)
    }
    await paint(null)
    if (W === 1600) await checkTime()
  }
  // Item 3: every verb class of the music bridge (music_bridge.py _ALLOWED_ACTIONS) still works for Hermes on the rebuilt
  // surface, and the page publishes the result (the agent's state, not only the DOM). One step per class.
  {
    await boot({ width: 1600, height: 1000 })
    const sendAction = (action, payload) => page.evaluate(([action, payload]) => {
      const M = window.__fake.music, last = M.states[M.states.length - 1], Wn = [...M.windows], win = Wn[Wn.length - 1]
      const id = 'act_' + Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32)
      window.__fake.musicActions = window.__fake.musicActions || { queue: [], acks: [] }
      window.__fake.musicActions.queue.push({ schema: 'studio.music-ui-action/1', window_id: win, action_id: id, action, payload, context_epoch: last.context_epoch, created_at: Date.now() / 1000 })
      if (!window.__fake.musicActionsHooked) { window.__fake.musicActionsHooked = true; const prev = window.fakeRest
        window.fakeRest = async (url, opts = {}) => { const A = window.__fake.musicActions
          if (url === '/music/bridge/actions') return { ok: true, actions: A.queue.splice(0) }
          if (url === '/music/bridge/ack') { A.acks.push(opts.body); return { ok: true } }
          return prev(url, opts) } }
      return id
    }, [action, payload])
    const ackOf = id => page.waitForFunction(i => ((window.__fake.musicActions || {}).acks || []).some(a => a.action_id === i), id, { timeout: 8000 }).then(() => page.evaluate(i => window.__fake.musicActions.acks.find(a => a.action_id === i).ack, id))
    const published = test => page.waitForFunction(t => { const M = window.__fake.music; const st = M.states[M.states.length - 1]; return new Function('st', 'return ' + t)(st) }, test, { timeout: 8000 }).then(() => true, () => false)
    const run = async (action, payload, test) => { const ack = await ackOf(await sendAction(action, payload)); const pub = test ? await published(test) : true; return { ok: Boolean(ack && ack.ok), pub, reason: ack && !ack.ok ? ack.reason_code || ack.error : null } }
    const verbs = [
      ['seek', { position: 4 }, "Math.abs((st.transport.logical_time || 0) - 4) < 0.05"],
      ['set_selection', { start: 2, end: 10 }, "st.selection && Math.abs(st.selection.start - 2) < 0.01 && Math.abs(st.selection.end - 10) < 0.01"],
      ['fit_selection', null, null],
      ['set_snap', { enabled: false }, "st.music && st.music.editor && st.music.editor.snap === false"],
      ['set_loop', { enabled: true }, "st.music && st.music.editor && st.music.editor.loop === true"],
      ['play', null, "st.transport.playing === true"],
      ['pause', null, "st.transport.playing === false"],
      ['set_layers', { energy: false }, "st.music && st.music.layers && st.music.layers.energy === false"],
      ['set_rows', { hidden: ['sections'] }, null],
      ['analyse', null, null]
    ]
    const out = {}
    for (const [a, p, t] of verbs) out[a] = await run(a, p || {}, t)
    const dom = await page.evaluate(s => ({ snap: (document.querySelector(s + '[data-testid="mpro-snap-toggle"]') || {}).getAttribute?.('aria-pressed'), loop: (document.querySelector(s + '[data-testid="mpro-loop"]') || {}).getAttribute?.('aria-pressed'), sections: Boolean(document.querySelector(s + '[data-testid="trk-sections"]')) }), SH)
    const bad = Object.entries(out).filter(([, r]) => !r.ok || !r.pub)
    PL.step(bad.length === 0 && dom.snap === 'false' && dom.loop === 'true' && dom.sections === false, `W16Tv bridge: every verb class works for Hermes and is published (${JSON.stringify(bad)}); the tool row and transport show it (snap ${dom.snap}, loop ${dom.loop}, sections lane ${dom.sections})`)
    await run('set_rows', { hidden: [] }, null)
  }
  // Item 2, AUD-064 + AUD-063: a long song (song-a.mp3 has 187 bars at 4:30) at Whole song, 1456 and 1920: drawn bar lines
  // >= 8 px apart, no beat line under 12 px, the waveform keeps its envelope; with the whole song map the lane list
  // scrolls with a visible scrollbar and the Lanes menu names every lane (Melody and Words too).
  const LONG = () => {
    const base = window.fakeRest
    const dur = 270, bar = dur / 187
    const tracks = [['loudness_mix', 'Level', 'curve'], ['loudness_instrumental', 'Level (instr.)', 'curve'], ['novelty', 'Novelty', 'curve'], ['kick', 'Kick', 'events'], ['snare', 'Snare', 'events'], ['crash', 'Crash', 'events'], ['silence', 'Silence', 'spans'], ['risers', 'Risers', 'spans'], ['melody', 'Melody', 'curve'], ['words', 'Words', 'events']]
      .map(([id, name, kind]) => ({ id, name, kind, status: 'ready', status_label: 'Ready', reason: null, reason_text: null, engine: { id: 'x', version: '1' }, confidence: 0.8,
        data: kind === 'curve' ? { hop_s: 1, unit: 'dBFS', values: Array.from({ length: dur }, (_, i) => -30 + 18 * Math.sin(i / 9)) } : kind === 'spans' ? [{ start: 60, end: 70, bar: 42, value: 1 }] : Array.from({ length: 40 }, (_, i) => ({ t: i * 6 + 1, bar: 1, value: 0.7, word: id === 'words' ? 'la' : undefined })) }))
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url === '/music/analyze' && /song-a/.test(String(b.path || ''))) return { proxy_path: null, source_sha256: 'c'.repeat(64), decoded_audio: { duration_seconds: dur },
        beats: Array.from({ length: 748 }, (_, i) => i * bar / 4), downbeats: Array.from({ length: 187 }, (_, i) => i * bar), sections: [{ time: 0, label: 'Intro' }, { time: 40, label: 'Verse' }, { time: 120, label: 'Chorus' }, { time: 220, label: 'Outro' }], accents: [],
        tempo_global: { bpm: 166.2, confidence: 0.9, status: 'fixed' }, meter: { value: 4, status: 'fixed' } }
      if (url === '/music/peaks' && /song-a/.test(String(b.path || ''))) return { peaks: Array.from({ length: dur * 20 }, (_, i) => { const t = i / 20; const a = t < 40 ? 0.12 : t < 58 ? 0.12 + (t - 40) / 30 : 0.82 * (0.8 + 0.2 * Math.sin(i / 3)); return [-a, a] }), buckets_per_sec: 20 }
      if (url.startsWith('/music/song-map?')) return { ok: true, schema: 'studio.song-map/1', track_sha256: 'c'.repeat(64), map: { schema: 'studio.song-map/1', track_sha256: 'c'.repeat(64), duration: dur, tracks }, engine: { installed: true, engine_sha256: 'e'.repeat(64) }, job: null }
      return base(url, opts)
    }
  }
  PL.frame = null
  for (const W of [1456, 1920]) {
    await page.setViewportSize({ width: W, height: 1000 })
    await page.evaluate(() => { if (window.__storage) { for (const k of Object.keys(window.__storage)) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'shoot'; window.__storage['filmSuite.page.jobsOpen'] = false } })
    PL.savedStorage = { 'filmSuite.page.module': 'shoot', 'filmSuite.page.jobsOpen': false }
    await PL.install('full', { before: LONG })
    await page.evaluate(p => window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 981 }), { project_id: 'prj_' + '8'.repeat(32), name: 'Harbour', revision: 1, approved_roots: ['C:/music'], shoot: { revision: 1, state: {} } })
    await page.click('[data-seg="music"]')
    await page.waitForSelector(SH + '[data-testid="fmu"]')
    await page.evaluate(() => { window.hermesDesktop.selectPaths = async () => ['C:/music/song-a.mp3'] })
    await require('./audio-edit-open-song.cjs')(page, SH) /* AUD-055: no picker on empty Audio; the song arrives as from Media */
    await page.waitForFunction(s => { const e = document.querySelector(s + '[data-testid="mpro"]'), m = document.querySelector(s + '[data-testid="smap"]'); return e && e.dataset.analysis === 'done' && m && m.dataset.state === 'done' }, SH, { timeout: 15000 })
    // The lanes an earlier (narrow) boot left hidden are shown again by hand: every unchecked lane in the Lanes menu.
    for (let i = 0; i < 16; i++) {
      await page.click(SH + '[data-testid="aud-lanes"]')
      await page.waitForSelector('[data-testid="aud-lanes-menu"][data-ready="true"]')
      const off = page.locator('[data-testid="aud-lanes-menu"] [role="menuitemcheckbox"][aria-checked="false"]')
      if (await off.count() === 0) { await page.keyboard.press('Escape'); break }
      await off.first().click()
      await page.keyboard.press('Escape')
      await page.waitForSelector('[data-testid="aud-lanes-menu"]', { state: 'detached' })
    }
    await page.waitForFunction(s => document.querySelectorAll(s + '[data-testid="smap-row"]').length >= 10, SH, { timeout: 5000 })
    await settled()
    const g = await page.evaluate(s => {
      const q = x => document.querySelector(s + x)
      const wave = q('[data-testid="mpro-wave"]'), wb = wave.getBoundingClientRect()
      const downs = [...wave.querySelectorAll('.mpro-mk.is-down,.mpro-tg.is-bar')].map(e => e.getBoundingClientRect().left).sort((a, b) => a - b)
      const beats = [...wave.querySelectorAll('.mpro-mk.is-beat,.mpro-tg.is-beat')].map(e => e.getBoundingClientRect().left).sort((a, b) => a - b)
      const gap = list => list.slice(1).reduce((m, x, i) => Math.min(m, x - list[i]), Infinity)
      const rows = q('[data-testid="smap-rows"]')
      // Design change w36-disabled 1 Audio (not a weakened check): disabled Whole song stays keyboard reachable.
      return { whole: !q('[data-testid="mpro-whole"]') || q('[data-testid="mpro-whole"]').getAttribute('aria-disabled') === 'true', w: Math.round(wb.width), downs: downs.length, barGap: Math.round(gap(downs) * 10) / 10, beats: beats.length, beatGap: Math.round(gap(beats) * 10) / 10,
        scroll: rows ? { overflow: rows.scrollHeight > rows.clientHeight + 1, y: getComputedStyle(rows).overflowY, sbw: getComputedStyle(rows).scrollbarWidth } : null }
    }, SH)
    PL.step(g.whole && g.downs >= 2 && g.barGap >= 8 && (g.beats === 0 || g.beatGap >= 12), `W16Tv AUD-064 ${W}: a 187-bar song at Whole song: bar lines >= 8 px apart (${g.downs} drawn, min ${g.barGap} px over ${g.w} px), beat lines only >= 12 px (${g.beats}, ${g.beatGap})`)
    // Headless Chromium runs with --hide-scrollbars, so the scrollbar is read from the style that draws it (base: scrollbar-width none).
    await page.setViewportSize({ width: W, height: 640 }) /* Changed by w17-aedit item 2 (AUD-074: the lane list scrolls only when its lanes exceed the room; at 1000 px they fit, a 640 px high window makes them exceed it) */
    await page.waitForFunction(s => { const l = document.querySelector(s + '[data-testid="smap-rows"]'); return l && l.scrollHeight > l.clientHeight + 1 && !document.getAnimations().some(a => a.playState === 'running') }, SH, { timeout: 5000 })
    g.scroll = await page.evaluate(s => { const rows = document.querySelector(s + '[data-testid="smap-rows"]'); return rows ? { overflow: rows.scrollHeight > rows.clientHeight + 1, y: getComputedStyle(rows).overflowY, sbw: getComputedStyle(rows).scrollbarWidth } : null }, SH)
    PL.step(g.scroll && g.scroll.overflow && g.scroll.y === 'auto' && g.scroll.sbw !== 'none', `W16Tv AUD-063 ${W}: the lane list scrolls with a visible scrollbar (${JSON.stringify(g.scroll)})`)
    await page.setViewportSize({ width: W, height: 1000 }) /* Changed by w17-aedit item 2: back to the section's window */
    await page.click(SH + '[data-testid="aud-lanes"]')
    await page.waitForSelector('[data-testid="aud-lanes-menu"][data-ready="true"]')
    const names = await page.evaluate(() => [...document.querySelectorAll('[data-testid="aud-lanes-menu"] [role="menuitemcheckbox"]')].map(b => b.textContent.trim()))
    PL.step(['Bars', 'Sections', 'Level', 'Risers', 'Melody', 'Words'].every(n => names.includes(n)), `W16Tv AUD-063 ${W}: the Lanes menu names every lane (${JSON.stringify(names)})`)
    await page.keyboard.press('Escape')
    await PL.shot(`w16-tv-song-a-${W}`)
  }
  PL.frame = null
  await page.setViewportSize({ width: 1600, height: 1000 })
}
