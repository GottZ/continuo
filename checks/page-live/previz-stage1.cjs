'use strict'
// Film Suite page-live section W20Plan2B (lane w20-plan2 Part B: Previz stage 1; run alone with --only W20Plan2B).
// The REAL script modules and the REAL planning rules (shot_plan.py, previz.py) behind the page, a real WebGL renderer
// (three.js bundled into plugin.js). References: planning board round 2 panels 6a/6b/6c; DESIGN.md "Previz";
// owner contracts 2/3/5 (architecture review). No fixed waits: every step waits for a drawn canvas (data-drawn), a DOM
// state, the stored document or the published bridge state.
// B2 Write | Board | Previz; one set per scene; the active shot's camera (the shot record's) drives the view; the strip.
// B3 inspector: lens, height, top-view drag of the camera and a figure, + Box; Keep frame -> role Previz picture; stale.
// B4 a moving shot: Key Start | End, the cell shows two frames, Play runs Start -> End over the shot's duration.
// B5 Hermes: a camera / figure change is a proposal: the Hermes line, the marked cell, Undo restores; Keep by verb.
// B6 the hidden normal-clip export at an explicit request (frames exact; the pixels are normals).
const { harness } = require('./planning-review.cjs')
const { setSize, theme } = require('../lib/frame-measure.cjs')

module.exports = PL => async () => {
  const H = harness(PL, 'W20Plan2B')
  const { page, SS, until, frames, settled, at } = H
  const pushBefore = PL.pushEvents
  await H.start()
  const agent = (a, payload) => page.evaluate(async ([a, p]) => {
    const B = window.__fm.bridge
    const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
    const now = Date.now() / 1000
    B.pending.push({ schema: 'studio.suite-ui-action/1', action_id: id, window_id: B.window, action: a, payload: p, created_at: now, expires_at: now + 60 })
    window.__emit('bridge.action', { surface: 'suite', window_id: B.window, action_id: id })
    return new Promise(resolve => { const tick = () => { const k = B.acks.find(x => x.action_id === id); if (k) resolve(k.ack); else requestAnimationFrame(tick) }; tick() })
  }, [a, payload])
  const drawn = (sel, n = 1) => until(([s, n]) => { const c = document.querySelector(s); return Boolean(c && Number(c.dataset.drawn) >= n) }, [sel, n], 15000)
  const drawCount = sel => page.evaluate(s => { const c = document.querySelector(s); return c ? Number(c.dataset.drawn) || 0 : 0 }, sel)
  // The canvas' pixels: mean luminance and a coarse fingerprint (8x5 grid of means), from the page's own canvas.
  const pixels = sel => page.evaluate(s => {
    const c = document.querySelector(s); if (!c) return null
    const t = document.createElement('canvas'); t.width = 64; t.height = 36; const g = t.getContext('2d'); g.drawImage(c, 0, 0, 64, 36)
    const d = g.getImageData(0, 0, 64, 36).data; let sum = 0; const grid = []
    for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 8; gx++) { let s2 = 0, n = 0; for (let y = Math.floor(gy * 36 / 5); y < Math.floor((gy + 1) * 36 / 5); y++) for (let x = gx * 8; x < gx * 8 + 8; x++) { const i = (y * 64 + x) * 4; s2 += (d[i] + d[i + 1] + d[i + 2]) / 3; n++ } grid.push(Math.round(s2 / n)) }
    for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3
    const lums = new Set(); for (let i = 0; i < d.length; i += 16) lums.add(Math.round((d[i] + d[i + 1] + d[i + 2]) / 12))
    return { mean: Math.round(sum / (d.length / 4)), grid, levels: lums.size }
  }, sel)
  const diff = (a, b) => (a && b ? a.grid.reduce((s, v, i) => s + Math.abs(v - b.grid[i]), 0) / a.grid.length : 0)
  const published = () => page.evaluate(() => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return l && l.script ? { view: l.script.view, shot: l.script.shot } : null })
  try {
    for (const size of [{ tag: '1600', w: 1600, h: 1000, frame: null }, { tag: '496', w: 496, h: 790, frame: { w: 496, h: 790 } }]) {
      const { shots, real } = await H.mount(size)
      const s1 = shots.filter(s => s.scene === shots[0].scene)
      const scene = shots[0].scene
      // The set: a floor and wall, two figures (MARA standing, the KEEPER seated), and cameras in the SHOT RECORD only.
      await request(H, '/reset-previz', { scene, real })
      await H.plan('/projects/shot-plan/write', { expected_revision: (await H.doc()).revision, changes: [
        { shot: s1[0].id, details: { size: 'WS', move: 'dolly_in', dur: 4 }, camera: { lens_mm: 24, start: { pos: [0.6, 1.6, 6.5], at: [0, 1.0, 0] }, end: { pos: [0.3, 1.5, 3.0], at: [0, 1.1, 0] } } },
        { shot: s1[1].id, details: { size: 'CU', dur: 2.5 }, camera: { lens_mm: 85, start: { pos: [-1.2, 1.55, 1.6], at: [-0.6, 1.5, 0] } } }] })
      await H.view('previz')
      const on = await drawn(SS + '[data-testid="previz-canvas"]')
      await until(([s, n]) => [...document.querySelectorAll(s + '[data-testid="previz-cell-canvas"]')].filter(c => Number(c.dataset.drawn) >= 1).length === n, [SS, s1.length], 15000)
      for (const mode of ['dark', 'light']) {
        await theme(page, mode); await settled(); await frames()
        const g = await page.evaluate(s => {
          const v = document.querySelector(s + '[data-testid="previz-view"]'), c = document.querySelector(s + '[data-testid="previz-canvas"]'), f = document.querySelector(s + '[data-testid="previz-frame"]')
          const strip = document.querySelector(s + '[data-testid="previz-strip"]')
          const vr = v.getBoundingClientRect(), fr = f ? f.getBoundingClientRect() : null, sr = strip.getBoundingClientRect()
          const seg = [...document.querySelectorAll(s + '[data-testid="script-views"] button')].map(b => ({ t: b.textContent, on: b.getAttribute('aria-pressed') }))
          return { seg, vw: Math.round(vr.width), vh: Math.round(vr.height), cw: c.width, frameAspect: fr ? fr.width / fr.height : 0, inside: fr ? fr.left >= vr.left && fr.right <= vr.right + 0.5 : false, stripH: Math.round(sr.height), stripBelow: sr.top >= (fr ? fr.bottom : 0) - 0.5,
            cells: [...document.querySelectorAll(s + '[data-testid="previz-cell"]')].map(e => ({ id: e.dataset.shot, on: e.getAttribute('aria-selected'), moving: e.dataset.moving || null, w: Math.round(e.getBoundingClientRect().width) })),
            hscroll: document.scrollingElement.scrollWidth > document.scrollingElement.clientWidth + 1, el: Boolean(document.querySelector(s + '[data-testid="script-element"]')) }
        }, SS)
        const pub = await published()
        PL.step(on && JSON.stringify(g.seg.map(x => x.t)) === JSON.stringify(['Write', 'Board', 'Previz']) && g.seg[2].on === 'true' && pub && pub.view === 'previz' && Math.abs(g.frameAspect - 16 / 9) < 0.02 && g.inside && g.stripBelow &&
          g.cells.length === s1.length && g.cells[0].on === 'true' && g.cells[0].moving === 'true' && !g.cells[1].moving && !g.hscroll && !g.el,
          `${at} B2 ${size.tag} ${mode}: Write | Board | Previz; the scene's set drawn with the active shot's 16:9 frame in the view, the strip of the scene's shots below (the first active, the moving one marked), no element field, script.view previz ${JSON.stringify({ g, pub })}`)
      }
      // The view follows the active shot's camera (the shot record): pixels differ between 1.1 (24 mm wide) and 1.2 (85 mm close).
      const p1 = await pixels(SS + '[data-testid="previz-canvas"]')
      const n0 = await drawCount(SS + '[data-testid="previz-canvas"]')
      await page.click(SS + `[data-testid="previz-cell"][data-shot="${s1[1].id}"]`)
      await drawn(SS + '[data-testid="previz-canvas"]', n0 + 1)
      await until(([s, id]) => (document.querySelector(s + '[data-testid="previz-view"]') || {}).dataset.shot === id, [SS, s1[1].id])
      const p2 = await pixels(SS + '[data-testid="previz-canvas"]')
      await until(id => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return Boolean(l && l.script && l.script.shot === id) }, s1[1].id)
      const pub2 = await published()
      PL.step(p1 && p2 && p1.levels > 6 && p2.levels > 6 && diff(p1, p2) > 6 && pub2.shot === s1[1].id, `${at} B2 ${size.tag}: the active cell's camera drives the view (mean |Δ| ${diff(p1, p2).toFixed(1)} between 1.1 and 1.2; ${p1 && p1.levels} / ${p2 && p2.levels} levels), script.shot published`)
      await PL.shot(`w20-plan2-B2-previz-${size.tag}-dark`)
      if (size.tag !== '1600') continue
      // ---- B3: inspector: lens, height, top view drag; + Box; Keep frame.
      await H.openInspector()
      await until(s => Boolean(document.querySelector(s + '[data-testid="previz-inspector"] [data-testid="previz-lens"]')), SS)
      const secs = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="previz-inspector"] .fw-sec-t, [data-testid="previz-inspector"] .fw-sec-title')].map(e => e.textContent), SS)
      const lensOpts = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="previz-lens"] option')].map(o => o.textContent), SS)
      await page.selectOption(SS + '[data-testid="previz-lens"]', '50')
      const lensWait = await until(s => { const l = document.querySelector(s + '[data-testid="previz-lens"]'); return Boolean(l && l.value === '50') && window.__w20b.calls.some(c => c.url === '/projects/previz/camera' && c.body.camera && c.body.camera.lens_mm === 50) }, SS)
        .then(ok => ok && H.doc().then(d => d.shots[s1[1].id].camera.lens_mm === 50 && d.shots[s1[1].id].details.lens === 50))
      await page.fill(SS + '[data-testid="previz-height"] input', '1.2')
      await page.press(SS + '[data-testid="previz-height"] input', 'Enter')
      await until(() => window.__w20b.calls.some(c => c.url === '/projects/previz/camera' && c.body.camera && c.body.camera.start && c.body.camera.start.pos[1] === 1.2), null)
      const d3 = await H.doc()
      PL.step(lensWait && JSON.stringify(lensOpts) === JSON.stringify(['18 mm', '24 mm', '35 mm', '50 mm', '85 mm', '135 mm']) && d3.shots[s1[1].id].camera.start.pos[1] === 1.2 && d3.shots[s1[1].id].camera.height_m === undefined,
        `${at} B3: lens as fixed choices 18-135 (50 mm lands in camera.lens_mm and details.lens: one field), height 1.2 m = start.pos[1] in the shot record ${JSON.stringify({ lensOpts, cam: d3.shots[s1[1].id].camera, secs })}`)
      // Top view: drag the camera marker; the shot record's start.pos x/z follow (metres).
      await until(s => Boolean(document.querySelector(s + '[data-testid="previz-top-camera"]')), SS)
      const dragTo = async (sel, dx, dy) => {
        const b = await page.locator(sel).first().boundingBox()
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down()
        await page.mouse.move(b.x + b.width / 2 + dx / 2, b.y + b.height / 2 + dy / 2); await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy); await page.mouse.up()
      }
      const before = (await H.doc()).shots[s1[1].id].camera.start.pos
      await dragTo(SS + '[data-testid="previz-top-camera"]', 30, 0)
      const moved = await until(([x]) => window.__w20b.calls.filter(c => c.url === '/projects/previz/camera').slice(-1).some(c => c.body.camera.start.pos[0] > x + 0.2), [before[0]])
      const after = (await H.doc()).shots[s1[1].id].camera.start.pos
      const fig = (await request(H, '/previz-doc')).scenes[scene].figures.find(f => f.name === 'MARA')
      await dragTo(SS + `[data-testid="previz-top-figure"][data-id="${fig.id}"]`, 0, 40)
      const figMoved = await until(id => window.__w20b.calls.some(c => c.url === '/projects/previz/figure' && c.body.figure.id === id && c.body.figure.pos), fig.id)
      // Changed by w22-pv (SCR-083): the drag places MARA for the shot on view (its override), the scene's figure stays;
      // the moved position is read from that override (equally strict: z must grow by > 0.2 m)
      const pvd = await request(H, '/previz-doc'), shotOn = await page.evaluate(s => document.querySelector(s + '[data-testid="previz-view"]').dataset.shot, SS)
      const fig2 = { ...pvd.scenes[scene].figures.find(f => f.id === fig.id), ...(((pvd.scenes[scene].overrides || {})[shotOn] || {})[fig.id] || {}) }
      PL.step(moved && after[0] > before[0] + 0.2 && Math.abs(after[1] - before[1]) < 1e-9 && figMoved && fig2.pos[1] > fig.pos[1] + 0.2,
        `${at} B3: dragging the camera in the top view moves start.pos in x (${before[0]} -> ${after[0]} m, height kept), dragging MARA moves her in z (${fig.pos[1]} -> ${fig2.pos[1]} m)`)
      await page.click(SS + '[data-testid="previz-add-box"]')
      const boxed = await until(s => document.querySelectorAll(s + '[data-testid="previz-box"]').length === 2, SS)
      PL.step(boxed && (await request(H, '/previz-doc')).scenes[scene].boxes.length === 2, `${at} B3: + Box adds a box to the scene's set`)
      // Keep frame: a 1280 x 720 PNG imported, the shot's picture with role previz, the button goes quiet; a change -> Update frame.
      const keep0 = await page.evaluate(s => document.querySelector(s + '[data-testid="previz-keep"]').dataset.state, SS)
      await page.click(SS + '[data-testid="previz-keep"]')
      const kept = await until(s => (document.querySelector(s + '[data-testid="previz-keep"]') || {}).dataset.state === 'kept', SS, 15000)
      const imp = await page.evaluate(() => window.__w20b.lastImport && { id: window.__w20b.lastImport.id, len: window.__w20b.lastImport.b64.length, head: window.__w20b.lastImport.b64.slice(0, 12) })
      const size1 = await page.evaluate(b64 => new Promise(r => { const i = new Image(); i.onload = () => r([i.naturalWidth, i.naturalHeight]); i.src = 'data:image/png;base64,' + b64 }), await page.evaluate(() => window.__w20b.lastImport.b64))
      const d4 = await H.doc()
      const pic = d4.shots[s1[1].id].pictures.find(p => p.item === (imp && imp.id))
      // Changed by w21-pv item 6 (board 6a footer): kept = "✓ Frame kept" as a secondary button, aria-disabled (it stays
      // focusable and shows its tooltip), instead of a disabled ghost button; as strict (class, text and state each asserted).
      const btn = await page.evaluate(s => { const b = document.querySelector(s + '[data-testid="previz-keep"]'); return { t: b.textContent, cls: b.className, disabled: b.getAttribute('aria-disabled') === 'true' } }, SS)
      PL.step(keep0 === 'none' && kept && imp && JSON.stringify(size1) === '[1280,720]' && pic && pic.role === 'previz' && !d4.shots[s1[1].id].pictures.some(p => p.role === 'keyframe') && btn.t === 'Frame kept' && /fw-btn-secondary/.test(btn.cls) && btn.disabled,
        `${at} B3: Keep frame stores the view (PNG ${size1}) as the shot's picture with role previz (never keyframe); the button goes quiet "Frame kept" ${JSON.stringify({ pic, btn })}`)
      await page.fill(SS + '[data-testid="previz-height"] input', '1.4')
      await page.press(SS + '[data-testid="previz-height"] input', 'Enter')
      const stale = await until(s => (document.querySelector(s + '[data-testid="previz-keep"]') || {}).dataset.state === 'stale', SS)
      const st = await page.evaluate(s => document.querySelector(s + '[data-testid="previz-keep"]').textContent, SS)
      PL.step(stale && st === 'Update frame', `${at} B3: a camera change after Keep makes it "Update frame" (${st})`)
      for (const mode of ['dark', 'light']) { await theme(page, mode); await settled(); await frames(); await PL.shot(`w20-plan2-B3-inspector-1600-${mode}`) }
      await theme(page, 'dark')
      // ---- B4: the moving shot: Key Start | End; the cell has two frames; Play runs to the shot's duration.
      const n1 = await drawCount(SS + '[data-testid="previz-canvas"]')
      await page.click(SS + `[data-testid="previz-cell"][data-shot="${s1[0].id}"]`)
      await drawn(SS + '[data-testid="previz-canvas"]', n1 + 1)
      await until(s => Boolean(document.querySelector(s + '[data-testid="previz-key"]')), SS)
      const pStart = await pixels(SS + '[data-testid="previz-canvas"]')
      // Changed by w21-pv item 5 (owner: one picture per shot): the cell shows End while the pointer is on its right half.
      const cb4 = await page.locator(SS + `[data-testid="previz-cell"][data-shot="${s1[0].id}"] .fpv-cell-pics`).boundingBox()
      await page.mouse.move(cb4.x + cb4.width * 0.8, cb4.y + cb4.height / 2)
      const ends = await until(([s, id]) => { const c = document.querySelectorAll(s + `[data-testid="previz-cell"][data-shot="${id}"] [data-testid="previz-cell-canvas"]`); return c.length === 1 && c[0].dataset.t === '1' && Number(c[0].dataset.drawn) >= 2 }, [SS, s1[0].id])
      await page.mouse.move(2, 2)
      const n2 = await drawCount(SS + '[data-testid="previz-canvas"]')
      await page.click(SS + '[data-testid="previz-key"] [data-key="end"]')
      await drawn(SS + '[data-testid="previz-canvas"]', n2 + 1)
      const pEnd = await pixels(SS + '[data-testid="previz-canvas"]')
      await page.click(SS + '[data-testid="previz-key"] [data-key="start"]')
      await page.click(SS + '[data-testid="previz-play"]')
      const played = await until(s => { const c = document.querySelector(s + '[data-testid="previz-canvas"]'); const t = document.querySelector(s + '[data-testid="previz-time"]'); return Boolean(c && c.dataset.t === '1' && t && t.textContent === '4.0 / 4 s') }, SS, 15000)
      const mids = await page.evaluate(s => document.querySelector(s + '[data-testid="previz-canvas"]').dataset.drawn, SS)
      PL.step(ends && diff(pStart, pEnd) > 4 && played && Number(mids) > n2 + 3,
        `${at} B4: the dolly shot shows Start and End in its cell; Key End draws the end camera (|Δ| ${diff(pStart, pEnd).toFixed(1)}); Play runs Start -> End and stops at 4.0 / 4 s (${mids} draws)`)
      await PL.shot('w20-plan2-B4-moving-1600-dark')
      // ---- B5: Hermes' camera change is a proposal: the Hermes line, the marked cell; Undo restores the camera.
      const camBefore = (await H.doc()).shots[s1[1].id].camera
      await request(H, '/caller', { caller: 'hermes' })
      // Changed by w22-pv (SCR-080): Hermes' camera write carries the shot plan revision, as the route requires
      await H.plan('/projects/previz/camera', { shot: s1[1].id, expected_revision: (await H.doc()).revision, camera: { lens_mm: 135, start: { pos: [3, 2.5, 3], at: [0, 1.2, 0] } } })
      await request(H, '/caller', { caller: 'artist' })
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      const line = await until(s => Boolean(document.querySelector(s + '[data-testid="previz-hermes"]')), SS, 10000)
      const mark = await page.evaluate(([s, id]) => { const c = document.querySelector(s + `[data-testid="previz-cell"][data-shot="${id}"]`); return Boolean(c && c.classList.contains('is-hermes') && c.querySelector('.fpv-hmark')) }, [SS, s1[1].id])
      await PL.shot('w20-plan2-B5-hermes-line-1600-dark')
      await page.click(SS + '[data-testid="previz-hermes-undo"]')
      const gone = await until(s => !document.querySelector(s + '[data-testid="previz-hermes"]'), SS, 10000)
      const camAfter = (await H.doc()).shots[s1[1].id].camera
      PL.step(line && mark && gone && JSON.stringify(camAfter.start) === JSON.stringify(camBefore.start) && camAfter.lens_mm === camBefore.lens_mm,
        `${at} B5: Hermes' camera change shows the Hermes line and marks cell 1.2; Undo restores the camera (lens ${camAfter.lens_mm}, start ${JSON.stringify(camAfter.start.pos)})`)
      // Hermes keeps a frame through the page verb (script_previz_keep {shot}).
      const ack = await agent('script_previz_keep', { shot: s1[0].id })
      const d5 = await H.doc()
      PL.step(Boolean(ack && ack.ok) && d5.shots[s1[0].id].pictures.some(p => p.role === 'previz'), `${at} B5: Hermes' script_previz_keep {shot} keeps shot 1.1's frame as its Previz picture ${JSON.stringify(ack && { ok: ack.ok, applied: ack.applied })}`)
      // ---- A link never points at an element that is stored nowhere. Hermes places a figure naming
      // MARA, which the Elements read only projects: the stand-in stores Elements with the set (one save). Hermes then
      // takes that figure out (an open proposal) and the artist removes MARA from Elements (no figure, no shot names it
      // now). Undo on the page would bring back a figure pointing at an element stored nowhere: refused, the page says
      // so in the Hermes line, the set is as it was.
      if (size.tag === '1600') {
        const proj = (await H.plan('/projects/elements/read', {})).elements.find(e => e.key === 'mara')
        await request(H, '/caller', { caller: 'hermes' })
        const placed = await H.plan('/projects/previz/figure', { scene, figure: { name: 'MARA 2', element: proj.id, pos: [1.5, 0.5] } })
        const els1 = await H.doc('/elements')
        const fig = placed.scenes && placed.scenes[scene].figures.find(f => f.name === 'MARA 2')
        const out = await H.plan('/projects/previz/write', { scene, expected_revision: placed.revision, set: { figures: placed.scenes[scene].figures.filter(f => f.name !== 'MARA 2') } })
        await request(H, '/caller', { caller: 'artist' })
        const gone = await H.plan('/projects/elements/write', { expected_revision: els1.revision, remove: [proj.id] })
        const pvBefore = await request(H, '/previz-doc')
        await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
        const open = (pvBefore.proposals || []).filter(p => p.state === 'open').slice(-1)[0] || {}
        const line = await until(([s, id]) => { const h = document.querySelector(s + '[data-testid="previz-hermes"]'); return Boolean(h && h.dataset.proposal === id) }, [SS, open.id], 10000)
        await page.click(SS + '[data-testid="previz-hermes-undo"]')
        const said = await until(s => { const e = document.querySelector(s + '[data-testid="previz-hermes-error"]'); return Boolean(e && /No element .* stored/.test(e.textContent)) }, SS, 10000)
        const pvAfter = await request(H, '/previz-doc')
        const text = await page.evaluate(s => (document.querySelector(s + '[data-testid="previz-hermes-error"]') || {}).textContent || null, SS)
        PL.step(placed.ok && fig && fig.element === proj.id && els1.elements.some(e => e.id === proj.id) && out.ok && open.label === 'changed the set' && gone.ok && line && said &&
          JSON.stringify(pvAfter) === JSON.stringify(pvBefore) && !pvAfter.scenes[scene].figures.some(f => f.element === proj.id),
          `${at} F3: a figure naming a projected element stores it with the set; an Undo that would bring back a link to an element stored nowhere is refused, the page says why and the set stays ${JSON.stringify({ stored: els1.elements.some(e => e.id === proj.id), text, placed: placed.ok, fig: Boolean(fig), out: out.ok, gone: gone.ok, line, said, same: JSON.stringify(pvAfter) === JSON.stringify(pvBefore) })}`)
        await PL.shot('w20-plan2-F3-undo-refused-1600-dark')
        await page.click(SS + '[data-testid="previz-hermes-dismiss"]').catch(() => {})
      }
      // ---- B6: the hidden normal-clip export: frames = request, sizes exact, pixels are normals (a wall facing the camera ~ (128,128,255)).
      const clip = await page.evaluate(async id => {
        const sent = []
        const base = window.fakeRest
        window.fakeRest = async (url, opts) => { if (url === '/projects/previz/clip') { sent.push(opts.body); return { ok: true } } return base(url, opts) }
        try { await window.__previzNormalClip(id, { width: 256, height: 144, fps_num: 24000, fps_den: 1001, frames: 5 }) } finally { window.fakeRest = base }
        const b = sent[0]
        const dims = await Promise.all(b.frames.map(f => new Promise(r => { const i = new Image(); i.onload = () => { const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let blue = 0, hash = 7; for (let k = 0; k < d.length; k += 4) { if (d[k + 2] > 150) blue++; hash = (hash * 31 + d[k] + 3 * d[k + 1] + 7 * d[k + 2]) >>> 0 } r({ w: i.naturalWidth, h: i.naturalHeight, blue: blue / (d.length / 4), hash }) }; i.src = 'data:image/png;base64,' + f })))
        return { n: b.frames.length, w: b.width, h: b.height, fps: [b.fps_num, b.fps_den], dims, sidecar: Object.keys(b.sidecar || {}) }
      }, s1[0].id)
      PL.step(clip.n === 5 && clip.dims.every(d => d.w === 256 && d.h === 144 && d.blue > 0.3) && new Set(clip.dims.map(d => d.hash)).size > 1 && JSON.stringify(clip.fps) === '[24000,1001]' && clip.sidecar.includes('instances'),
        `${at} B6: the hidden normal-clip export renders exactly the requested 5 frames at 256x144, normal-coloured (z toward the camera = blue), moving over the dolly, with instance ids for the sidecar ${JSON.stringify(clip)}`)
    }
  } finally {
    PL.pushEvents = pushBefore
    H.stop()
  }
}

// The stand-in's extra doors (checks/lib/plan-backend.py): reset the previz set, switch the caller, read the set.
async function request(H, door, body) {
  if (door === '/reset-previz') {
    const { scene, real } = body
    const set = { floor: { w: 8, d: 8 }, overrides: {}, kept: {}, boxes: [{ id: 'bx-0000000a', name: 'Back wall', pos: [0, 1.4, -3], size: [8, 2.8, 0.15], yaw: 0 }],
      figures: [{ id: 'fig-0000000a', name: 'MARA', element: null, version: null, pos: [-0.6, 0], yaw: 0, pose: 'stand' }, { id: 'fig-0000000b', name: 'KEEPER', element: null, version: null, pos: [0.8, -1], yaw: -30, pose: 'sit' }] }
    return H.raw('POST', '/reset', { derived: real.derived, references: [], previz: { schema: 'studio.previz/1', revision: 0, scenes: { [scene]: set }, proposals: [] } })
  }
  if (door === '/caller') return H.raw('POST', '/caller', body)
  if (door === '/previz-doc') return H.raw('GET', '/previz')
  throw new Error(door)
}
