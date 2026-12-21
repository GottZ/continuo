'use strict'
// Film Suite page-live section MASKB (its own shard, --only MaskB): Edit > Masks lane B on R3's
// synthetic 600 x 400 picture (red disc r 100 at 300,200 and a red square at 520,20 on #777 grey).
// Proves with pixel probes of the mask plane (the overlay in White on black draws the plane itself)
// and of the develop render (the engine's plane at picture size): the Brush (coverage, feather
// falloff, flow, density, erase, one History row per stroke, the size and feather rings, the agent
// stroke equal to the painted one), and the other lane-B components as they land.
module.exports = PL => async ({ IM }) => {
  const q = s => IM + s
  await PL.page.setViewportSize({ width: /* w2-shell: + the docked Media column (256 px), so the page keeps the width measured here */ 256 + 1920, height: 1080 - 131 /* and the retired filmstrip's 131 px: the stage keeps its old height, so the fit scale is the same */ }); await PL.page.waitForTimeout(200)
  await PL.page.click(q('[data-testid="fw-zoom-fit"]')).catch(() => {})
  await PL.page.click(q('[data-testid="fw-emode-masks"]')).catch(() => {}); await PL.page.waitForTimeout(150)
  await PL.page.click(q('[data-testid="fw-dock-tab-controls"]')).catch(() => {}) /* w4-image: one inspector; History is a tab beside Properties, read in place */
  const T = { timeout: 3000 }
  const state = () => PL.page.evaluate(() => window.__fake.bridge.state.develop || {})
  const settle = (fn, arg, ms = 4000) => PL.page.waitForFunction(fn, arg, { timeout: ms }).catch(() => {})
  const lastRows = n => PL.page.evaluate(([s, n]) => [...document.querySelectorAll(s + '[data-testid="fw-sel-hist-row"]')].slice(-n).map(r => (r.className.includes('is-undone') ? '~' : '') + r.textContent + (r.getAttribute('aria-current') === 'true' ? '*' : '')), [IM, n])
  const geo = () => PL.page.evaluate(s => { const r = document.querySelector(s + '[data-testid="image-result"]').getBoundingClientRect(); return { x: r.left, y: r.top, s: r.width / 600 } }, IM)
  const agent = (action, payload = {}) => PL.page.evaluate(async ([action, payload]) => {
    const B = window.__fake.bridge
    const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
    const now = Date.now() / 1000
    B.pending.push({ schema: 'studio.image-ui-action/1', action_id: id, window_id: B.window, action, payload, expected_revision: B.revision, context_key: B.state.context_key, created_at: now, expires_at: now + 30 })
    for (let i = 0; i < 200; i += 1) { if (B.acks[id]) return B.acks[id]; await new Promise(r => setTimeout(r, 50)) }
    return null
  }, [action, payload])
  // The develop render at picture px (600 x 400), RGB.
  const dev = (x, y) => PL.page.evaluate(([s, x, y]) => { const el = document.querySelector(s + '[data-testid="fw-dev-canvas"]'); if (!el || el.dataset.on !== 'true') return null; const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.drawImage(el, 0, 0, 600, 400); return [...g.getImageData(x, y, 1, 1).data].slice(0, 3) }, [IM, x, y])
  // The overlay canvas at its own size: [w, h, R of every px] (White on black = the plane x 255).
  const plane = () => PL.page.evaluate(s => { const el = document.querySelector(s + '[data-testid="fw-mask-ov"]'); if (!el || !el.width || !el.dataset.mask) return null; const d = el.getContext('2d').getImageData(0, 0, el.width, el.height).data, r = new Array(el.width * el.height); for (let i = 0; i < r.length; i++) r[i] = d[i * 4]; return { w: el.width, h: el.height, r, mode: el.dataset.mode } }, IM)
  const ovMask = () => PL.page.click(q('[data-testid="fw-mask-ov-mode"] [data-mode="mask"]'), T).catch(() => {})
  const masksN = n => settle(n => ((window.__fake.bridge.state.develop || {}).masks || []).length === n, n)
  const comp0 = () => `((((window.__fake.bridge.state.develop || {}).masks) || [])[0] || { components: [] }).components[0] || {}`
  const fieldSet = async (testid, v) => { await PL.page.fill(q(`[data-testid="${testid}"] input`), String(v), T).catch(() => {}); await PL.page.keyboard.press('Enter') }
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
  let G = await geo()
  const at = (x, y) => [G.x + x * G.s, G.y + y * G.s]
  const drag = async (pts, alt = false) => {
    if (alt) await PL.page.keyboard.down('Alt')
    await PL.page.mouse.move(...at(...pts[0])); await PL.page.mouse.down()
    for (const p of pts.slice(1)) { await PL.page.mouse.move(...at(...p)); await PL.page.waitForTimeout(16) }
    await PL.page.mouse.up()
    if (alt) await PL.page.keyboard.up('Alt')
    await PL.page.waitForTimeout(250)
  }
  const line = (x0, y0, x1, y1, n = 12) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n])

  // Each item runs on its own: a missing control fails that item's steps, not the whole section.
  const item = async (name, fn) => { try { await fn() } catch (e) { PL.step(false, 'MASKB ' + name + ': the steps could not run (' + String(e.message || e).split('\n')[0] + ')') } }
  const focus = () => PL.page.locator(q('[data-testid="fim-stage"]')).focus()
  let b64r = null // item 2's picture (later items reuse it)

  // ---- 1. Brush ----
  await item('Brush', async () => {
  await PL.page.click(q('[data-testid="fw-mask-new"]'), T).catch(() => {}); await PL.page.waitForTimeout(80)
  const menu = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fw-mask-new-menu"] [role=menuitem]')].map(b => b.textContent).join(), IM)
  await PL.page.click(q('[data-testid="fw-mask-new-menu"] [data-kind="brush"]'), T).catch(() => {})
  await masksN(1)
  const rows0 = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid^="fw-mask-brush-"]')].map(e => e.dataset.testid).filter(t => !/-reset$/.test(t)).join(), IM)
  await PL.shot('maskb-brush-panel')
  // Layout: the Brush block sits between the list and the mask's own rows, its labels on the same
  // left edge and its value fields on the same right edge as Amount; nothing clipped.
  const lay = await PL.page.evaluate(s => {
    const R = e => e.getBoundingClientRect(), row = id => document.querySelector(s + `[data-testid="${id}"]`).closest('.fw-devrow')
    const secs = [...document.querySelectorAll(s + '[data-testid="fim-controls"] .fw-sec')].map(e => e.dataset.blk || e.dataset.testid || '').filter(Boolean)
    const a = row('fw-mask-amount'), b = row('fw-mask-brush-size'), f = row('fw-mask-brush-density')
    const clip = [...document.querySelectorAll(s + '[data-testid="fw-mask-brush"] .fw-lbl, ' + s + '[data-testid="fw-mask-brush"] button')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)
    const seg = R(document.querySelector(s + '[data-testid="fw-mask-brush-mode"]'))
    return { secs, lbl: [R(a.querySelector('.fw-lbl')).left, R(b.querySelector('.fw-lbl')).left, R(f.querySelector('.fw-lbl')).left].map(Math.round), num: [R(a.querySelector('input')).right, R(b.querySelector('input')).right].map(Math.round), segH: Math.round(seg.height), font: getComputedStyle(b.querySelector('.fw-lbl')).fontSize, clip }
  }, IM)
  PL.step(lay.secs.indexOf('mask-brush') === lay.secs.indexOf('masks') + 1 && lay.secs.indexOf('mask-edit') === lay.secs.indexOf('mask-brush') + 1 && new Set(lay.lbl).size === 1 && lay.num[0] === lay.num[1] && lay.segH >= 24 && lay.font === __typeFloor + 'px' && !lay.clip.length,
    'MASKB Brush block: its own section between Masks and the mask rows, labels and values on the Amount row edges, Add / Erase >= 24 px, 13 px text, nothing clipped ' + JSON.stringify(lay))
  PL.step(menu.includes('Words…,Brush,Linear Gradient,Radial Gradient,') && rows0 === 'fw-mask-brush-mode,fw-mask-brush-size,fw-mask-brush-feather,fw-mask-brush-flow,fw-mask-brush-density',
    'MASKB Brush: + > Drawn offers Brush first; a Brush mask shows Add / Erase and Size, Feather, Flow, Density ' + JSON.stringify({ menu, rows0 }))
  // Size 20 (diameter 20/200 of the long edge: radius 30 px at 600), Feather 50, Flow 100, Density 100.
  await fieldSet('fw-mask-brush-size', 20); await fieldSet('fw-mask-brush-feather', 50); await fieldSet('fw-mask-brush-flow', 100); await fieldSet('fw-mask-brush-density', 100)
  await fieldSet('fw-mask-local-exposure', 1)
  await ovMask()
  G = await geo()
  // The cursor: the size ring at 30 picture px and the feather ring at 15 (screen px = x scale).
  await PL.page.mouse.move(...at(150, 120)); await PL.page.mouse.move(...at(150.5, 120)); await PL.page.waitForTimeout(150)
  const rings = await PL.page.evaluate(([s, cx, cy]) => { const el = document.querySelector(s + '[data-testid="fw-ants"]'), r = el.getBoundingClientRect(), k = el.width / r.width, g = el.getContext('2d'), y = Math.round((cy - r.top) * k), x0 = Math.round((cx - r.left) * k), d = g.getImageData(x0, y, 120, 1).data, hits = []; const lit = i => d[i * 4] > 120 && d[i * 4 + 3] > 90; for (let i = 1; i < 120; i++) if (lit(i) && !lit(i - 1)) hits.push(i); return { hits, k } }, [IM, ...at(150.5, 120)])
  const rS = 30 * G.s * rings.k, hS = 15 * G.s * rings.k
  await PL.shot('maskb-brush-cursor')
  PL.step(rings.hits.length >= 2 && Math.abs(rings.hits[0] - hS) <= 2 && Math.abs(rings.hits[rings.hits.length - 1] - rS) <= 2,
    'MASKB brush cursor: a feather ring (dashed) inside the size ring, at the radii the stroke paints (screen px ' + hS.toFixed(1) + ' and ' + rS.toFixed(1) + ') ' + JSON.stringify(rings))
  // One stroke along y 300 from x 100 to 250: fully in on the line, soft over the feather, nothing past the radius.
  await drag(line(100, 300, 250, 300))
  await settle(new Function(`const k = ${comp0()}; return k.strokes && k.strokes.length === 1`), null)
  await settle(s => { const o = document.querySelector(s + '[data-testid="fw-mask-ov"]'); return o && o.dataset.mode === 'mask' && o.dataset.mask }, IM)
  await PL.page.waitForTimeout(400)
  const st1 = await state(), k1 = st1.masks && st1.masks[0].components[0], p1 = await plane(), r1 = await lastRows(1)
  const pv = (P, x, y) => P ? P.r[Math.floor(y * P.h / 400) * P.w + Math.floor(x * P.w / 600)] : -1
  // Picture px: the line (p 0), inside the hard core (p 12), mid feather (p 22.5: alpha of one dab
  // 1 - smooth(15, 30, 22.5) = 0.5, more where the dabs overlap), past the radius (p 34).
  const prof = [0, 12, 22.5, 26, 34].map(p => pv(p1, 175, 300 - p))
  const dv = [await dev(175, 300), await dev(175, 300 - 26), await dev(175, 300 - 31), await dev(175, 120)]
  PL.step(k1 && k1.kind === 'brush' && k1.strokes[0].size === 20 && k1.strokes[0].mode === 'add' && Math.abs(k1.strokes[0].points[0][0] - 1 / 6) < 0.004 && Math.abs(k1.strokes[0].points[0][1] - 0.75) < 0.004
    && prof[0] >= 253 && prof[1] >= 253 && prof[2] > 120 && prof[2] < 253 && prof[3] < prof[2] && prof[4] === 0
    && dv[0] && Math.abs(dv[0][0] - 163) <= 2 && dv[1][0] > 119 && Math.abs(dv[2][0] - 119) <= 1 && Math.abs(dv[3][0] - 119) <= 1 && JSON.stringify(r1) === '["Mask 1 Brush*"]',
    'MASKB brush stroke: points recorded as data (0..1), the plane is 1 on the line and in the hard core, falls off over the feather, 0 past the radius; the render (picture size) lifts grey 119 -> 163 on the line, stays brighter at 26 px and is 119 at 31 px; one "Mask 1 Brush" row ' + JSON.stringify({ k1: k1 && { ...k1, strokes: k1.strokes.map(s => ({ ...s, points: s.points.length })) }, prof, dv, r1 }))
  // Feather falloff of one dab (a click): alpha = 1 - smooth(hard, r, d) exactly, measured on the plane.
  await fieldSet('fw-mask-brush-size', 40); await fieldSet('fw-mask-brush-feather', 100)
  await PL.page.mouse.click(...at(450, 300)); await PL.page.waitForTimeout(500)
  await settle(new Function(`const k = ${comp0()}; return k.strokes && k.strokes.length === 2`), null)
  await PL.page.waitForTimeout(300)
  const p2 = await plane(), cx = 450 / 600 * p2.w, cy = 300 / 400 * p2.h, R = 40 / 400 * Math.max(p2.w, p2.h)
  const fall = [0, 0.25, 0.5, 0.75, 0.95].map(f => { const ix = Math.floor(cx + f * R), d = Math.hypot(ix + 0.5 - cx, Math.floor(cy) + 0.5 - cy); return { f, got: p2.r[Math.floor(cy) * p2.w + ix], want: Math.round((1 - smooth(0, R, d)) * 255) } })
  PL.step(fall.every(o => Math.abs(o.got - o.want) <= 3), 'MASKB brush feather 100: one dab falls off as 1 - smoothstep(0, r, d) (measured on the plane against the formula) ' + JSON.stringify(fall))
  // Flow 50 (one dab adds half), Density 40 (a stroke never passes 0.4).
  await fieldSet('fw-mask-brush-size', 10); await fieldSet('fw-mask-brush-feather', 0); await fieldSet('fw-mask-brush-flow', 50)
  await PL.page.mouse.click(...at(520, 200)); await PL.page.waitForTimeout(400)
  await fieldSet('fw-mask-brush-flow', 100); await fieldSet('fw-mask-brush-density', 40)
  await drag(line(60, 60, 200, 60))
  await settle(new Function(`const k = ${comp0()}; return k.strokes && k.strokes.length === 4`), null)
  await PL.page.waitForTimeout(300)
  const p3 = await plane(), flowV = pv(p3, 520, 200), densV = pv(p3, 130, 60)
  PL.step(Math.abs(flowV - 128) <= 3 && Math.abs(densV - 102) <= 3, 'MASKB brush Flow 50: one dab adds half (128 of 255); Density 40: a whole stroke stops at 0.4 (102) ' + JSON.stringify({ flowV, densV }))
  // Alt erases across the first stroke (Add mode): the crossing is cleared, the rest stays.
  await fieldSet('fw-mask-brush-density', 100); await fieldSet('fw-mask-brush-size', 10)
  await drag(line(175, 250, 175, 350), true)
  await settle(new Function(`const k = ${comp0()}; return k.strokes && k.strokes.length === 5`), null)
  await PL.page.waitForTimeout(300)
  const st5 = await state(), p5 = await plane(), r5 = await lastRows(1)
  const er = { cross: pv(p5, 175, 300), kept: pv(p5, 120, 300) }
  PL.step(st5.masks[0].components[0].strokes[4].mode === 'erase' && er.cross === 0 && er.kept >= 253 && JSON.stringify(r5) === '["Mask 1 Erase*"]',
    'MASKB brush Alt paints out: an erase stroke clears the crossing (0), the stroke beside it stays (255); one "Mask 1 Erase" row ' + JSON.stringify({ er, r5 }))
  // Undo removes one stroke at a time; Redo brings it back.
  await focus(); await PL.page.keyboard.press('Control+z')
  await settle(new Function(`const k = ${comp0()}; return k.strokes && k.strokes.length === 4`), null)
  await PL.page.waitForTimeout(300)
  const pu = await plane()
  await focus(); await PL.page.keyboard.press('Control+Shift+z')
  await settle(new Function(`const k = ${comp0()}; return k.strokes && k.strokes.length === 5`), null)
  PL.step(pv(pu, 175, 300) >= 253, 'MASKB brush Undo takes back the last stroke only (the erased crossing is painted again), Redo restores it ' + JSON.stringify({ undone: pv(pu, 175, 300) }))
  // [ and ] change Size, { and } Feather.
  const sz0 = await PL.page.inputValue(q('[data-testid="fw-mask-brush-size"] input'), T).catch(() => '')
  await focus(); await PL.page.keyboard.press(']'); await PL.page.keyboard.press(']'); await PL.page.keyboard.press('Shift+BracketRight')
  await PL.page.waitForTimeout(150)
  const sz1 = await PL.page.inputValue(q('[data-testid="fw-mask-brush-size"] input'), T).catch(() => ''), fe1 = await PL.page.inputValue(q('[data-testid="fw-mask-brush-feather"] input'), T).catch(() => '')
  PL.step(sz0 === '10' && sz1 === '12' && fe1 === '10', 'MASKB brush keys: ] grows Size (10 -> 12), Shift+] raises Feather (0 -> 10) ' + JSON.stringify({ sz0, sz1, fe1 }))
  // The agent paints the same strokes: its plane equals the painted one, pixel for pixel.
  const ui = (await state()).masks[0], uiPlane = await plane()
  await agent('reset_develop'); await masksN(0)
  const strip = s => ({ points: s.points, size: s.size, feather: s.feather, flow: s.flow, density: s.density, mode: s.mode })
  const ab = await agent('set_develop_masks', { masks: [{ components: [{ kind: 'brush', strokes: ui.components[0].strokes.map(strip) }], local: { exposure: 1 } }] })
  await masksN(1)
  await ovMask(); await PL.page.waitForTimeout(500)
  const agPlane = await plane(), ag = (await state()).masks[0]
  let diff = -1
  if (agPlane && uiPlane && agPlane.r.length === uiPlane.r.length) { diff = 0; for (let i = 0; i < agPlane.r.length; i++) diff = Math.max(diff, Math.abs(agPlane.r[i] - uiPlane.r[i])) }
  PL.step(ab && ab.ok && JSON.stringify(ag.components[0].strokes) === JSON.stringify(ui.components[0].strokes) && diff === 0,
    'MASKB agent set_develop_masks {kind: brush, strokes}: the same strokes give the same component and the same plane (max px difference ' + diff + ') ' + JSON.stringify({ ab: ab && ab.ok, strokes: ag.components[0].strokes.length }))
  await PL.shot('maskb-brush-agent')
  await agent('reset_develop'); await masksN(0)
  })

  // ---- 2. Luminance Range, on a synthetic picture: a grey ramp (sRGB 0..255 across x) over colour patches ----
  await item('Luminance Range', async () => {
  const RAMP = 'luminance'
  b64r = await PL.page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'), img = g.createImageData(600, 400), d = img.data
    const patches = [[204, 51, 51], [51, 204, 51], [51, 51, 204], [204, 204, 51], [224, 160, 128], [119, 119, 119]]
    for (let y = 0; y < 400; y++) for (let x = 0; x < 600; x++) { const j = (y * 600 + x) * 4, v = Math.round(x * 255 / 599), p = patches[Math.floor(x / 100)]; d[j] = y < 200 ? v : p[0]; d[j + 1] = y < 200 ? v : p[1]; d[j + 2] = y < 200 ? v : p[2]; d[j + 3] = 255 }
    g.putImageData(img, 0, 0); return c.toDataURL('image/png').split(',')[1]
  })
  await PL.install('full')
  await PL.page.evaluate(data => { window.__fake.editPicture = { mime_type: 'image/png', width: 600, height: 400, data_base64: data } }, b64r)
  await PL.page.fill(q('textarea[aria-label="Prompt"]'), 'a grey ramp over colour patches')
  await PL.page.click(q('[data-testid="fim-generate"]'))
  await PL.page.waitForFunction(s => { const i = document.querySelector(s + '[data-testid="image-result"] img'); return i && i.naturalWidth === 600 }, IM, { timeout: 15000 }).catch(() => {})
  await PL.page.click(q('[data-ws="edit"]')); await PL.page.click(q('[data-testid="fw-emode-masks"]')).catch(() => {}); await PL.page.waitForTimeout(400)
  await PL.page.click(q('[data-testid="fw-zoom-fit"]')).catch(() => {}); await PL.page.click(q('[data-testid="fw-dock-tab-controls"]')).catch(() => {}) /* w4-image: one inspector; History is a tab beside Properties, read in place */
  G = await geo()
  // The expected plane: the GPU samples the 8-bit sRGB picture bilinearly at the overlay's pixel centres,
  // decodes, and reads lightness = cbrt(luminance) (grey: the Rec.2020 luma of grey is the grey itself).
  const dec = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
  const rampAt = (px, ow) => { const sx = Math.min(599, Math.max(0, (px + 0.5) / ow * 600 - 0.5)), i = Math.floor(sx), f = sx - i, a = Math.round(i * 255 / 599), b = Math.round(Math.min(599, i + 1) * 255 / 599); return (a + (b - a) * f) / 255 }
  const lightAt = (px, ow, gain = 1) => Math.cbrt(Math.min(1, dec(rampAt(px, ow)) * gain))
  const sm0 = (a, b, x) => (b - a < 1e-6 ? (x >= b ? 1 : 0) : smooth(a, b, x))
  const bandE = (L, lo, hi, f) => sm0(lo - f, lo, L) * (1 - sm0(hi, hi + f, L))
  const rowOf = (P, y) => Array.from({ length: P.w }, (_, i) => P.r[Math.floor(y * P.h / 400) * P.w + i])
  await PL.page.click(q('[data-testid="fw-mask-new"]'), T).catch(() => {}); await PL.page.waitForTimeout(80)
  const menuR = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fw-mask-new-menu"] .fw-menu-h, ' + s + '[data-testid="fw-mask-new-menu"] [role=menuitem]')].map(b => b.textContent).join(), IM)
  await PL.page.click(q(`[data-testid="fw-mask-new-menu"] [data-kind="${RAMP}"]`), T).catch(() => {})
  await masksN(1)
  await fieldSet('fw-mask-local-exposure', 1); await ovMask(); await PL.page.waitForTimeout(400)
  const lay2 = await PL.page.evaluate(s => {
    const R = e => e.getBoundingClientRect(), q1 = x => document.querySelector(s + x)
    const secs = [...document.querySelectorAll(s + '[data-testid="fim-controls"] .fw-sec')].map(e => e.dataset.blk || e.dataset.testid || '').filter(Boolean)
    const bar = q1('[data-testid="fw-mask-range"]'), sl = q1('[data-testid="fw-mask-range-smooth"]').closest('.fw-devrow').querySelector('.fw-slider'), am = q1('[data-testid="fw-mask-amount"]').closest('.fw-devrow')
    const val = q1('[data-testid="fw-mask-range-val"]'), lbl = bar.closest('.fw-devrow').querySelector('.fw-lbl')
    const pickB = q1('[data-testid="fw-mask-range-pick"]'), clipB = [...pickB.querySelectorAll('*'), pickB].some(e => e.scrollWidth > e.clientWidth + 1)
    return { clipB, barTop: Math.round(R(bar).top), secs, title: q1('[data-testid="fw-mask-rangesec"] .fw-sec-t') && q1('[data-testid="fw-mask-rangesec"] .fw-sec-t').textContent, val: val.textContent, bar: [R(bar).left, R(bar).right, R(bar).height].map(Math.round), slider: [R(sl).left, R(sl).right].map(Math.round), lbl: [Math.round(R(lbl).left), Math.round(R(am.querySelector('.fw-lbl')).left)], valR: Math.round(R(val).right), numR: Math.round(R(am.querySelector('input')).right), font: getComputedStyle(val).fontSize, clip: val.scrollWidth > val.clientWidth + 1 }
  }, IM)
  await PL.shot('maskb-luminance-panel')
  PL.step(menuR.endsWith('Drawn,Brush,Linear Gradient,Radial Gradient,Range,Color Range,Luminance Range,Depth Range') && // Design change w3-image item 2 (not a weakened check): Edit's inspector ends with the fixed File section (Export…), so the exact list gains 'file' last.
    lay2.secs.join() === 'masks,mask-range,mask-edit,mask-local,sel,saved,file' && lay2.title === 'Luminance Range' && lay2.val === '50 – 100'
    && Math.abs(lay2.bar[0] - lay2.slider[0]) <= 1 && Math.abs(lay2.bar[1] - lay2.slider[1]) <= 1 && lay2.bar[2] >= 16 && lay2.lbl[0] === lay2.lbl[1] && Math.abs(lay2.valR - lay2.numR) <= 8 && lay2.font === __typeFloor + 'px' && !lay2.clip && !lay2.clipB,
    'MASKB Luminance Range: + > Range > Luminance Range; its own block (range bar on the slider track edges, the band as numbers on the value column, Smoothness, Sample); default band 50 - 100 ' + JSON.stringify({ menuR, lay2 }))
  // Selectivity on the ramp: band [0.4, 0.6], Smoothness 0 then 20 (a fall-off of 0.1 each side), against the formula.
  const lumSet = async (range, smoothV) => { const r = await agent('set_develop_masks', { masks: [{ id: 1, components: [{ kind: RAMP, range, smooth: smoothV }], local: { exposure: 1 } }] }); await settle(([a, b]) => { const k = (((window.__fake.bridge.state.develop || {}).masks || [])[0] || { components: [{}] }).components[0]; return k.range && k.range[0] === a && k.smooth === b }, [range[0], smoothV]); await PL.page.waitForTimeout(450); return r }
  const cmpRow = (P, y, lo, hi, f, gain = 1) => { const row = rowOf(P, y); let worst = 0, inN = 0, outN = 0; row.forEach((got, i) => { const want = Math.round(bandE(lightAt(i, P.w, gain), lo, hi, f) * 255); if (Math.abs(lightAt(i, P.w, gain) - lo) < 0.004 || Math.abs(lightAt(i, P.w, gain) - hi) < 0.004) return; worst = Math.max(worst, Math.abs(got - want)); if (want === 255) inN++; if (want === 0) outN++ }); return { worst, inN, outN } }
  const a0 = await lumSet([0.4, 0.6], 0), P0 = await plane(), c0 = cmpRow(P0, 100, 0.4, 0.6, 0)
  await lumSet([0.4, 0.6], 20); const P20 = await plane(), c20 = cmpRow(P20, 100, 0.4, 0.6, 0.1)
  const patchRow = rowOf(P20, 300).filter((_, i) => i % 85 === 42)
  PL.step(a0 && a0.ok && c0.worst <= 3 && c0.inN > 40 && c0.outN > 300 && c20.worst <= 3,
    'MASKB luminance selectivity on the ramp (plane vs the formula, every overlay px of a row): band 0.4..0.6 hard (worst ' + c0.worst + '/255, ' + c0.inN + ' px in, ' + c0.outN + ' out), Smoothness 20 = smoothstep fall-off of 0.1 (worst ' + c20.worst + ') ' + JSON.stringify({ c0, c20, patchRow }))
  // The develop render (picture size) brightens only the band: lightness 0.5 lifts, 0.2 and 0.8 stay.
  const xOf = L => Math.round(Math.round(Math.pow(L, 3) <= 0.0031308 ? Math.pow(L, 3) * 12.92 * 255 : (1.055 * Math.pow(Math.pow(L, 3), 1 / 2.4) - 0.055) * 255) * 599 / 255)
  const devIn = await dev(xOf(0.5), 100), devLo = await dev(xOf(0.2), 100), devHi = await dev(xOf(0.8), 100)
  // Without the mask the render is the picture itself: the ramp's own grey at those x.
  const grey = x => Math.round(x * 255 / 599), baseIn = [grey(xOf(0.5))], baseLo = [grey(xOf(0.2))], baseHi = [grey(xOf(0.8))]
  PL.step(devIn && baseIn && devIn[0] - baseIn[0] >= 30 && Math.abs(devLo[0] - baseLo[0]) <= 1 && Math.abs(devHi[0] - baseHi[0]) <= 1,
    'MASKB luminance in the render (picture size): +1 EV inside the band lifts lightness 0.5, 0.2 and 0.8 stay [picture, render] ' + JSON.stringify({ in: [baseIn, devIn], lo: [baseLo, devLo], hi: [baseHi, devHi] }))
  // The working space: global exposure +1 EV doubles the luminance the band reads (lightness x cbrt 2), like the render.
  await lumSet([0.4, 0.6], 0)
  await agent('set_develop', { light: { exposure: 1 } }); await PL.page.waitForTimeout(600)
  const PE = await plane(), cE = cmpRow(PE, 100, 0.4, 0.6, 0, 2)
  const at35 = rowOf(PE, 100).find((_, i) => Math.abs(lightAt(i, PE.w) - 0.35) < 0.004), at55 = rowOf(PE, 100).find((_, i) => Math.abs(lightAt(i, PE.w) - 0.55) < 0.004)
  await agent('set_develop', { light: { exposure: 0 } }); await PL.page.waitForTimeout(400)
  PL.step(cE.worst <= 3 && at35 === 255 && at55 === 0, 'MASKB luminance reads the develop working space: after +1 EV global exposure the band moves to the darker tones (lightness 0.35 now in, 0.55 now out; worst ' + cE.worst + '/255 vs the formula with gain 2) ' + JSON.stringify({ at35, at55 }))
  // The range bar: drag the low handle (24 px hit target) to 0.3; one History row.
  await lumSet([0.4, 0.6], 20)
  const barR = await PL.page.evaluate(s => { const r = document.querySelector(s + '[data-testid="fw-mask-range"]').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width } }, IM)
  await PL.page.mouse.move(barR.x + 0.4 * barR.w + 10, barR.y); await PL.page.mouse.down()
  for (const v of [0.38, 0.35, 0.32, 0.3]) { await PL.page.mouse.move(barR.x + v * barR.w + 10, barR.y); await PL.page.waitForTimeout(30) }
  await PL.page.mouse.up(); await PL.page.waitForTimeout(400)
  const kB = (await state()).masks[0].components[0], rB = await lastRows(2), valB = await PL.page.textContent(q('[data-testid="fw-mask-range-val"]')).catch(() => '')
  await PL.shot('maskb-luminance-bar')
  PL.step(Math.abs(kB.range[0] - 0.3) < 0.01 && kB.range[1] === 0.6 && valB === '30 – 60' && rB[1] === 'Mask 1 Luminance Range*' && rB[0] === 'Masks (Hermes)',
    'MASKB range bar: grabbing 10 px right of the low handle (inside its 24 px target) drags it by the pointer\'s travel without a jump (0.40 -> ' + kB.range[0] + '), the high one stays; one History row for the drag ' + JSON.stringify({ range: kB.range, valB, rB }))
  // The eyedropper: a click takes the tone +/- 0.1, a drag over an area its min .. max; Esc ends.
  await PL.page.click(q('[data-testid="fw-mask-range-pick"]'), T).catch(() => {}); await PL.page.waitForTimeout(100)
  const pickOn = await PL.page.evaluate(s => Boolean(document.querySelector(s + '[data-testid="fw-mask-range-picking"]')) && document.querySelector(s + '[data-testid="fw-edit-hit"]').dataset.tool, IM)
  await PL.page.mouse.click(...at(300, 100)); await PL.page.waitForTimeout(350)
  const kC = (await state()).masks[0].components[0], Lc = Math.cbrt(dec(Math.round(300 * 255 / 599) / 255))
  await drag(line(150, 60, 450, 140, 6)); await PL.page.waitForTimeout(250)
  const kD = (await state()).masks[0].components[0], Ld = [Math.cbrt(dec(Math.round(150 * 255 / 599) / 255)), Math.cbrt(dec(Math.round(449 * 255 / 599) / 255))] // the box [150, 450) covers px 150..449
  await focus(); await PL.page.keyboard.press('Escape'); await PL.page.waitForTimeout(150)
  const pickOff = await PL.page.evaluate(s => !document.querySelector(s + '[data-testid="fw-mask-range-picking"]'), IM)
  PL.step(pickOn === 'object' && Math.abs(kC.range[0] - (Lc - 0.1)) < 0.003 && Math.abs(kC.range[1] - (Lc + 0.1)) < 0.003 && Math.abs(kD.range[0] - Ld[0]) < 0.003 && Math.abs(kD.range[1] - Ld[1]) < 0.003 && pickOff,
    'MASKB luminance eyedropper: a click at lightness ' + Lc.toFixed(3) + ' sets the band +/- 0.1, a drag over x 150..450 sets min..max of the area, Esc ends sampling ' + JSON.stringify({ pickOn, click: kC.range, drag: kD.range, Ld: Ld.map(v => +v.toFixed(4)) }))
  // The agent's luminance component equals the UI's: same fields, same plane.
  const uiL = (await state()).masks[0], uiLP = await plane()
  await agent('reset_develop'); await masksN(0)
  const aL = await agent('set_develop_masks', { masks: [{ components: [{ kind: RAMP, range: uiL.components[0].range, smooth: uiL.components[0].smooth }], local: { exposure: 1 } }] }); await masksN(1); await ovMask(); await PL.page.waitForTimeout(450)
  const agLP = await plane(), agL = (await state()).masks[0]
  let dL = -1
  if (agLP && uiLP && agLP.r.length === uiLP.r.length) { dL = 0; for (let i = 0; i < agLP.r.length; i++) dL = Math.max(dL, Math.abs(agLP.r[i] - uiLP.r[i])) }
  PL.step(aL && aL.ok && JSON.stringify(agL.components) === JSON.stringify(uiL.components) && dL === 0, 'MASKB agent {kind: luminance, range, smooth}: the same component and the same plane as the UI (max px difference ' + dL + ')')
  await agent('reset_develop'); await masksN(0)
  })

  // ---- 3. Color Range, on the same picture: patches red, green, blue, yellow, skin, grey along y 200..400 ----
  await item('Color Range', async () => {
  const dec = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))
  const pv = (P, x, y) => P ? P.r[Math.floor(y * P.h / 400) * P.w + Math.floor(x * P.w / 600)] : -1
  const PATCH = [[204, 51, 51], [51, 204, 51], [51, 51, 204], [204, 204, 51], [224, 160, 128], [119, 119, 119]]
  // The expected weight (mask-gpu.js FS_RANGE): linear sRGB s -> s / (1 + s) -> OkLab; distance
  // sqrt(da² + db² + (dL / 2)²) to the nearest sample; weight 1 - smoothstep(tol / 2, tol, d), tol = 0.015 + 0.06 refine.
  const lab = (rgb, unit = 255) => { const s = rgb.map(v => { const l = dec(v / unit); return l / (1 + l) }); const l = Math.cbrt(0.4122214708 * s[0] + 0.5363325363 * s[1] + 0.0514459929 * s[2]), m = Math.cbrt(0.2119034982 * s[0] + 0.6806995451 * s[1] + 0.1073969566 * s[2]), k = Math.cbrt(0.0883024619 * s[0] + 0.2817188376 * s[1] + 0.6299787005 * s[2]); return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * k, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * k, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * k] }
  const wantC = (rgb, samples, refine) => { const tol = 0.015 + 0.06 * refine / 100, a = lab(rgb); const d = Math.min(...samples.map(s => { const b = lab(s); return Math.hypot(a[1] - b[1], a[2] - b[2], 0.5 * (a[0] - b[0])) })); return Math.round((1 - smooth(tol / 2, tol, d)) * 255) }
  const patches = P => PATCH.map((_, i) => pv(P, i * 100 + 50, 300))
  await PL.page.click(q('[data-testid="fw-mask-new"]'), T).catch(() => {}); await PL.page.waitForTimeout(80)
  await PL.page.click(q('[data-testid="fw-mask-new-menu"] [data-kind="color"]'), T).catch(() => {})
  await masksN(1)
  await fieldSet('fw-mask-local-exposure', 1); await ovMask(); await PL.page.waitForTimeout(300)
  const auto = await PL.page.evaluate(s => ({ picking: Boolean(document.querySelector(s + '[data-testid="fw-mask-range-picking"]')), tool: document.querySelector(s + '[data-testid="fw-edit-hit"]').dataset.tool, n: (document.querySelector(s + '[data-testid="fw-mask-color-n"]') || {}).textContent }), IM)
  const Pn = await plane()
  // The sampling line: one line, its Done button whole (not clipped), on the panel's right edge.
  const pl = await PL.page.evaluate(s => { const l = document.querySelector(s + '[data-testid="fw-mask-range-picking"]'), b = l.querySelector('button'), t = l.querySelector('.fw-grow'), lr = l.getBoundingClientRect(), br = b.getBoundingClientRect(); return { h: Math.round(lr.height), bw: Math.round(br.width), bClip: b.scrollWidth > b.clientWidth + 1 || [...b.querySelectorAll('*')].some(e => e.scrollWidth > e.clientWidth + 1), tClip: t.scrollWidth > t.clientWidth + 1, bh: Math.round(br.height), right: Math.round(lr.right - br.right) } }, IM)
  auto.pl = pl
  PL.step(auto.picking && auto.tool === 'object' && auto.n === '0 of 5' && Pn && Pn.r.every(v => v === 0) && pl.h <= 32 && !pl.bClip && !pl.tClip && pl.bh >= 24 && pl.right <= 4,
    'MASKB Color Range: + > Range > Color Range opens with the eyedropper on (Lightroom); without a sample it selects nothing ' + JSON.stringify(auto))
  // A click on the red patch: one sample; red is in, the other patches follow the formula (out).
  await PL.page.mouse.click(...at(50, 300)); await PL.page.waitForTimeout(400)
  const k1c = (await state()).masks[0].components[0], P1c = await plane(), got1 = patches(P1c), want1 = PATCH.map(p => wantC(p, [PATCH[0]], 50)), r1c = await lastRows(1)
  // Shift+click on green adds a sample: red and green in.
  await PL.page.keyboard.down('Shift'); await PL.page.mouse.click(...at(150, 300)); await PL.page.keyboard.up('Shift'); await PL.page.waitForTimeout(400)
  const k2c = (await state()).masks[0].components[0], P2c = await plane(), got2 = patches(P2c), want2 = PATCH.map(p => wantC(p, [PATCH[0], PATCH[1]], 50)), n2 = await PL.page.textContent(q('[data-testid="fw-mask-color-n"]')).catch(() => '')
  await PL.shot('maskb-color-two')
  const ring = await PL.page.evaluate(([s, cx, cy]) => { const el = document.querySelector(s + '[data-testid="fw-ants"]'), r = el.getBoundingClientRect(), k = el.width / r.width, g = el.getContext('2d'), d = g.getImageData(Math.round((cx - r.left) * k) - 12, Math.round((cy - r.top) * k), 25, 1).data, lit = []; for (let i = 0; i < 25; i++) if (d[i * 4] > 200 && d[i * 4 + 3] > 200) lit.push(i - 12); return lit }, [IM, ...at(150, 300)])
  PL.step(k1c.samples.length === 1 && Math.abs(k1c.samples[0].x - 50.5 / 600) < 0.002 && got1.every((v, i) => Math.abs(v - want1[i]) <= 2) && got1[0] === 255 && got1.slice(1).every(v => v === 0) && JSON.stringify(r1c) === '["Mask 1 Color Range sample*"]'
    && k2c.samples.length === 2 && got2.every((v, i) => Math.abs(v - want2[i]) <= 2) && got2[0] === 255 && got2[1] === 255 && got2.slice(2).every(v => v === 0) && n2 === '2 of 5' && ring.length >= 2 && ring.some(v => v < 0) && ring.some(v => v > 0),
    'MASKB colour selectivity on the patches (plane vs the OkLab formula): a click on red selects red only, Shift+click on green adds green; the samples show as rings on the canvas ' + JSON.stringify({ got1, want1, got2, want2, n2, ring }))
  // A drag over the blue patch replaces the samples with that area; Refine widens the reach.
  await drag(line(215, 270, 285, 330, 4)); await PL.page.waitForTimeout(300)
  const k3c = (await state()).masks[0].components[0], got3 = patches(await plane())
  await fieldSet('fw-mask-color-refine', 0); await PL.page.waitForTimeout(400); const g0 = patches(await plane())
  await fieldSet('fw-mask-color-refine', 100); await PL.page.waitForTimeout(400); const g100 = patches(await plane())
  const w0 = PATCH.map(p => wantC(p, [PATCH[2]], 0)), w100 = PATCH.map(p => wantC(p, [PATCH[2]], 100))
  PL.step(k3c.samples.length === 1 && k3c.samples[0].w > 0.1 && got3[2] === 255 && got3[0] === 0 && g0.every((v, i) => Math.abs(v - w0[i]) <= 2) && g100.every((v, i) => Math.abs(v - w100[i]) <= 2),
    'MASKB colour drag + Refine: a drag samples an area (one sample, w ' + k3c.samples[0].w + '), blue in, red out; Refine 0 and 100 follow the formula ' + JSON.stringify({ got3, g0, w0, g100, w100 }))
  // Refine on a grey ramp (row y 100): a click on grey x 300 (a 5 x 5 px spot, averaged in linear light);
  // at Refine 0 a narrow run of greys is in, at 100 a much wider one, every px against the formula.
  await PL.page.mouse.click(...at(300, 100)); await PL.page.waitForTimeout(400)
  const spot = [298, 299, 300, 301, 302].map(x => dec(Math.round(x * 255 / 599) / 255)).reduce((a, b) => a + b) / 5, labS = (() => { const s = spot / (1 + spot), c = Math.cbrt(s); return [c * (0.2104542553 + 0.793617785 - 0.0040720468), 0, 0] })()
  const rampRow = (P, refine) => { const tol = 0.015 + 0.06 * refine / 100; let worst = 0, inN = 0; for (let i = 0; i < P.w; i++) { const sx = Math.min(599, Math.max(0, (i + 0.5) / P.w * 600 - 0.5)), j = Math.floor(sx), f = sx - j, a = Math.round(j * 255 / 599), b = Math.round(Math.min(599, j + 1) * 255 / 599), e = (a + (b - a) * f) / 255, L = lab([e, e, e], 1); const want = Math.round((1 - smooth(tol / 2, tol, 0.5 * Math.abs(L[0] - labS[0]))) * 255), got = P.r[Math.floor(100 * P.h / 400) * P.w + i]; worst = Math.max(worst, Math.abs(got - want)); if (got >= 250) inN++ } return { worst, inN } }
  await fieldSet('fw-mask-color-refine', 0); await PL.page.waitForTimeout(400); const rr0 = rampRow(await plane(), 0)
  await fieldSet('fw-mask-color-refine', 100); await PL.page.waitForTimeout(400); const rr100 = rampRow(await plane(), 100)
  await fieldSet('fw-mask-color-refine', 50); await PL.page.waitForTimeout(300)
  PL.step(rr0.worst <= 3 && rr100.worst <= 3 && rr0.inN >= 2 && rr100.inN >= 3 * rr0.inN, 'MASKB colour Refine widens the reach (grey ramp, every overlay px vs the formula): Refine 0 keeps ' + rr0.inN + ' px of greys, Refine 100 ' + rr100.inN + ' px ' + JSON.stringify({ rr0, rr100 }))
  // At most 5 samples: a 6th Shift+click is ignored.
  for (const x of [50, 150, 350, 450, 550]) { await PL.page.keyboard.down('Shift'); await PL.page.mouse.click(...at(x, 300)); await PL.page.keyboard.up('Shift'); await PL.page.waitForTimeout(150) }
  await settle(() => ((((window.__fake.bridge.state.develop || {}).masks || [])[0] || { components: [{ samples: [] }] }).components[0].samples || []).length === 5, null)
  const n5 = (await state()).masks[0].components[0].samples.length, n5t = await PL.page.textContent(q('[data-testid="fw-mask-color-n"]')).catch(() => '')
  await focus(); await PL.page.keyboard.press('Escape'); await PL.page.waitForTimeout(150)
  PL.step(n5 === 5 && n5t === '5 of 5', 'MASKB colour samples stop at 5 (Lightroom): the 6th Shift+click is ignored ' + JSON.stringify({ n5, n5t }))
  // The agent's colour component equals the UI's.
  const uiC = (await state()).masks[0], uiCP = await plane()
  await agent('reset_develop'); await masksN(0)
  const aC = await agent('set_develop_masks', { masks: [{ components: [{ kind: 'color', samples: uiC.components[0].samples, refine: uiC.components[0].refine }], local: { exposure: 1 } }] }); await masksN(1); await ovMask(); await PL.page.waitForTimeout(450)
  const agCP = await plane(), agC = (await state()).masks[0]
  let dC = -1
  if (agCP && uiCP && agCP.r.length === uiCP.r.length) { dC = 0; for (let i = 0; i < agCP.r.length; i++) dC = Math.max(dC, Math.abs(agCP.r[i] - uiCP.r[i])) }
  PL.step(aC && aC.ok && JSON.stringify(agC.components) === JSON.stringify(uiC.components) && dC === 0, 'MASKB agent {kind: color, samples, refine}: the same component and the same plane as the UI (max px difference ' + dC + ')')
  await agent('reset_develop'); await masksN(0)
  })

  // ---- 4. Depth Range: a fake geometry job answers like routes/image/mask_1.py with a synthetic depth
  // (disparity 255 at the left edge .. 0 at the right: depth = x / 599), after a hold so the busy state shows.
  await item('Depth Range', async () => {
  await PL.page.evaluate(() => {
    const S = window.__fake
    S.depthJob = { calls: 0, hold: false, fail: true }
    const png = () => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'), im = g.createImageData(600, 400)
      for (let y = 0; y < 400; y++) for (let x = 0; x < 600; x++) { const v = Math.round(255 * (1 - x / 599)), i = (y * 600 + x) * 4; im.data[i] = v; im.data[i + 1] = v; im.data[i + 2] = v; im.data[i + 3] = 255 }
      g.putImageData(im, 0, 0); return c.toDataURL('image/png').split(',')[1] }
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = (opts && opts.body) || {}
      if (url === '/image/geometry-job') {
        S.depthJob.calls += 1
        if (b.schema !== 'studio.image-geometry-job/1' || !/^imgjob_/.test((b.picture || {}).image_producer_job_id || '')) return { error: { code: 'invalid_request', message: 'bad body' } }
        for (let i = 0; i < 100 && S.depthJob.hold; i++) await new Promise(r => setTimeout(r, 50))
        if (S.depthJob.fail) return { schema: 'studio.image-geometry-job/1', owner_scope: b.owner_scope, state: 'failed', error: { code: 'comfyui_unreachable', message: 'ComfyUI is not running.' } }
        return { schema: 'studio.image-geometry-job/1', owner_scope: b.owner_scope, state: 'done', picture: { sha256: 'x', width: 600, height: 400 }, normals: { png_b64: png(), width: 600, height: 400, convention: 'opengl' }, depth: { png_b64: png(), width: 600, height: 400, encoding: 'disparity', sha256: 'd'.repeat(64) } }
      }
      return prev(url, opts)
    }
  })
  await PL.page.click(q('[data-testid="fw-mask-new"]'), T).catch(() => {}); await PL.page.waitForTimeout(80)
  await PL.page.click(q('[data-testid="fw-mask-new-menu"] [data-kind="depth"]'), T).catch(() => {})
  await masksN(1)
  await fieldSet('fw-mask-local-exposure', 1); await ovMask()
  // The engine off: the block says so and offers Retry; the agent sees failed with the reason.
  await settle(s => { const e = document.querySelector(s + '[data-testid="fw-mask-depth-state"]'); return e && e.dataset.state === 'failed' }, IM, 4000)
  const fail = await PL.page.evaluate(s => { const e = document.querySelector(s + '[data-testid="fw-mask-depth-state"]'), b = e && e.querySelector('[data-testid="fw-mask-depth-retry"]'), t = e && e.querySelector('.fw-grow'); const er = e && e.getBoundingClientRect(), br = b && b.getBoundingClientRect(), bar = document.querySelector(s + '[data-testid="fw-mask-range"]').getBoundingClientRect(); return e ? { text: t.textContent, retry: Boolean(b), bh: b ? Math.round(br.height) : 0, clip: t.scrollWidth > t.clientWidth + 1 ? 'ellipsis' : '', bClip: b.scrollWidth > b.clientWidth + 1 || [...b.querySelectorAll('*')].some(x => x.scrollWidth > x.clientWidth + 1), inside: Math.round(br.right) <= Math.round(er.right) && Math.round(er.right) <= Math.round(bar.right) + 24, lines: Math.round(er.height), full: t.title } : null }, IM)
  const agFail = (await state()).masks[0].components[0]
  await PL.shot('maskb-depth-failed')
  PL.step(fail && fail.text === 'Image engine off' && fail.retry && fail.bh >= 24 && !fail.bClip && fail.inside && agFail.status === 'failed' && agFail.reason === fail.text,
    'MASKB Depth Range with the engine off: the block names the cause with Retry (24 px); the agent sees failed and the reason ' + JSON.stringify({ fail, agFail: { status: agFail.status, reason: agFail.reason } }))
  await PL.page.evaluate(() => { window.__fake.depthJob.fail = false; window.__fake.depthJob.hold = true })
  await PL.page.click(q('[data-testid="fw-mask-depth-retry"]'), T).catch(() => {})
  await settle(s => { const e = document.querySelector(s + '[data-testid="fw-mask-depth-state"]'); return e && e.dataset.state === 'reading' }, IM, 2500)
  const busy = await PL.page.evaluate(s => { const e = document.querySelector(s + '[data-testid="fw-mask-depth-state"]'); return e ? { state: e.dataset.state, spin: Boolean(e.querySelector('[data-spinner]')), text: e.textContent, pick: Boolean(document.querySelector(s + '[data-testid="fw-mask-range-pick"]')) } : null }, IM)
  await settle(() => (((((window.__fake.bridge.state.develop || {}).masks) || [])[0] || { components: [{}] }).components[0] || {}).status === 'reading', null, 2500)
  const agBusy = ((await state()).masks[0].components[0] || {}).status
  await PL.shot('maskb-depth-busy')
  await PL.page.evaluate(() => { window.__fake.depthJob.hold = false })
  await settle(s => !document.querySelector(s + '[data-testid="fw-mask-depth-state"]') && document.querySelector(s + '[data-testid="fw-mask-range-pick"]'), IM, 6000)
  await PL.page.waitForTimeout(500)
  const agReady = ((await state()).masks[0].components[0] || {}).status
  PL.step(busy && busy.state === 'reading' && busy.spin && /Reading the depth/.test(busy.text) && !busy.pick && agBusy === 'reading' && agReady === 'ready',
    'MASKB Depth Range: + > Range > Depth Range reads the picture\'s depth from the geometry job, with a spinner while it is read (the eyedropper waits); the agent sees reading -> ready ' + JSON.stringify({ busy, agBusy, agReady }))
  // Selectivity on the synthetic depth (depth = x / 599): default band 0..0.5 with Smoothness 20 (fall-off 0.1 past 0.5).
  const depthAt = (i, P) => { const sx = Math.min(599, Math.max(0, (i + 0.5) / P.w * 600 - 0.5)), j = Math.floor(sx), f = sx - j, a = Math.round(255 * (1 - j / 599)), b = Math.round(255 * (1 - Math.min(599, j + 1) / 599)); return 1 - (a + (b - a) * f) / 255 }
  // The band (mask-kinds.js): no fall-off below 0 or above 1.
  const sm0 = (a, b, x) => (b - a < 1e-6 ? (x >= b ? 1 : 0) : smooth(a, b, x))
  const cmpD = (P, lo, hi, f) => { let worst = 0, inN = 0, outN = 0; const row = Array.from({ length: P.w }, (_, i) => P.r[Math.floor(200 * P.h / 400) * P.w + i]); row.forEach((got, i) => { const d = depthAt(i, P); if (Math.abs(d - lo) < 0.004 || Math.abs(d - hi) < 0.004) return; const want = Math.round(sm0(lo - (lo > 0 ? f : 0), lo, d) * (1 - sm0(hi, hi + (hi < 1 ? f : 0), d)) * 255); worst = Math.max(worst, Math.abs(got - want)); if (want === 255) inN++; if (want === 0) outN++ }); return { worst, inN, outN } }
  const PD = await plane(), cD = cmpD(PD, 0, 0.5, 0.1)
  await agent('set_develop_masks', { masks: [{ id: 1, components: [{ kind: 'depth', range: [0.6, 1], smooth: 0 }], local: { exposure: 1 } }] })
  await settle(() => { const k = (((window.__fake.bridge.state.develop || {}).masks || [])[0] || { components: [{}] }).components[0]; return k.range && k.range[0] === 0.6 }, null); await PL.page.waitForTimeout(450)
  const PF = await plane(), cF = cmpD(PF, 0.6, 1, 0)
  PL.step(cD.worst <= 3 && cD.inN > 200 && cD.outN > 180 && cF.worst <= 3 && cF.inN > 150 && cF.outN > 250,
    'MASKB depth selectivity on a synthetic depth (plane vs the band formula, every overlay px of a row): near band 0..0.5 + Smoothness 20 (worst ' + cD.worst + '/255), far band 0.6..1 hard (worst ' + cF.worst + ') ' + JSON.stringify({ cD, cF }))
  // The eyedropper reads the depth: a click at x 150 (depth 0.25) sets 0.15..0.35.
  await PL.page.click(q('[data-testid="fw-mask-range-pick"]'), T)
  await PL.page.waitForSelector(q('[data-testid="fw-mask-range-picking"]'), T)
  const beforePick = await PL.page.evaluate(() => window.__fake.bridge.revision)
  await PL.page.mouse.click(...at(150, 200))
  // The pane schedules a new bridge publication after each render. A painted canvas
  // does not imply the agent can already read the selected depth range.
  const sampled = await PL.page.waitForFunction(previous => {
    const b = window.__fake.bridge, mask = b.state.develop?.masks?.[0], k = mask?.components?.[0]
    return b.revision > previous && mask?.id === 1 && k?.kind === 'depth' && k.status === 'ready' &&
      Array.isArray(k.range) && (k.range[0] !== 0.6 || k.range[1] !== 1)
  }, beforePick, { timeout: 4000 })
  await sampled.dispose()
  const kE = (await state()).masks[0].components[0], dE = 1 - Math.round(255 * (1 - 150 / 599)) / 255
  await focus(); await PL.page.keyboard.press('Escape')
  // The render (picture size) lifts only the band.
  const dIn = await dev(100, 200), dOut = await dev(500, 200)
  PL.step(Math.abs(kE.range[0] - (dE - 0.1)) < 0.003 && Math.abs(kE.range[1] - (dE + 0.1)) < 0.003 && dIn && dOut && dIn[0] - dOut[0] >= 20,
    'MASKB depth eyedropper: a click at depth ' + dE.toFixed(3) + ' sets the band +/- 0.1; the render lifts the near band only ' + JSON.stringify({ range: kE.range, dIn, dOut }),
    { id: 'depth-eyedropper', reason: 'depth range or pixel lift disagrees with the sample', observed: { depth: dE, range: kE.range, dIn, dOut } })
  // One job per picture: the depth is read once and reused (a second Depth Range asks nothing).
  const calls1 = await PL.page.evaluate(() => window.__fake.depthJob.calls)
  await PL.page.click(q('[data-testid="fw-mask-add"]'), T).catch(() => {}); await PL.page.waitForTimeout(80)
  await PL.page.click(q('[data-testid="fw-mask-op-menu"] [data-kind="depth"]'), T).catch(() => {}); await PL.page.waitForTimeout(600)
  const calls2 = await PL.page.evaluate(() => window.__fake.depthJob.calls), n2c = (await state()).masks[0].components.length
  PL.step(calls1 === 2 && calls2 === 2 && n2c === 2, 'MASKB depth is read once per picture and reused (geometry-job calls ' + calls1 + ' (failed + Retry) -> ' + calls2 + ' after a second Depth Range)')
  // The agent's depth component equals the UI's (same fields, same plane).
  const uiD = (await state()).masks[0], uiDP = await plane()
  await agent('reset_develop'); await masksN(0)
  const strip = k => { const c = { ...k }; delete c.status; delete c.reason; return c }
  const aD = await agent('set_develop_masks', { masks: [{ components: uiD.components.map(strip), local: { exposure: 1 } }] }); await masksN(1); await ovMask(); await PL.page.waitForTimeout(500)
  const agDP = await plane(), agD = (await state()).masks[0]
  let dD = -1
  if (agDP && uiDP && agDP.r.length === uiDP.r.length) { dD = 0; for (let i = 0; i < agDP.r.length; i++) dD = Math.max(dD, Math.abs(agDP.r[i] - uiDP.r[i])) }
  PL.step(aD && aD.ok && JSON.stringify(agD.components) === JSON.stringify(uiD.components) && dD === 0, 'MASKB agent {kind: depth, range, smooth}: the same components and the same plane as the UI (max px difference ' + dD + ')')
  await agent('reset_develop'); await masksN(0)
  })

  // ---- 5. Pins: every component shows a pin (its own point, or the centre of its weight); a click selects it ----
  await item('Pins', async () => {
  G = await geo()
  const pinPx = (x, y) => PL.page.evaluate(([s, cx, cy]) => { const el = document.querySelector(s + '[data-testid="fw-ants"]'), r = el.getBoundingClientRect(), k = el.width / r.width, g = el.getContext('2d'), X = Math.round((cx - r.left) * k), Y = Math.round((cy - r.top) * k), c = [...g.getImageData(X, Y, 1, 1).data], strip = g.getImageData(X + Math.round(5 * k), Y, Math.round(5 * k), 1).data; let ring = [0, 0, 0, 0]; for (let i = 0; i < strip.length; i += 4) if (strip[i] + strip[i + 3] > ring[0] + ring[3]) ring = [strip[i], strip[i + 1], strip[i + 2], strip[i + 3]]; return { c, ring, k } }, [IM, ...at(x, y)])
  const sel2 = () => PL.page.evaluate(() => { const d = window.__fake.bridge.state.develop || {}; return [d.mask_selected, d.mask_component] })
  const selIs = (m, k) => settle(([m, k]) => { const d = window.__fake.bridge.state.develop || {}; return d.mask_selected === m && d.mask_component === k }, [m, k], 2500)
  const pinsKey = () => PL.page.evaluate(s => { const k = document.querySelector(s + '[data-testid="fw-ants"]').dataset.mask || ''; const i = k.indexOf('[['); return i >= 0 ? JSON.parse(k.slice(i)) : [] }, IM)
  // On item 2's picture (grey ramp over colour patches; the red patch is x 0..100, y 200..400).
  // Mask 1: a radial at (120, 60), clear of the linear's guide lines at y 120 / 200 / 280; Mask 2: a linear (midpoint 420, 200), a brush from (300, 340), a Color Range on red.
  const a5 = await agent('set_develop_masks', { masks: [
    { id: 1, components: [{ kind: 'radial', c: [0.2, 0.15], rx: 0.08, ry: 0.08 }], local: { exposure: 1 } },
    { id: 2, components: [{ kind: 'linear', a: [0.7, 0.3], b: [0.7, 0.7] }, { kind: 'brush', strokes: [{ points: [[0.5, 0.85], [0.6, 0.85]], size: 6 }] }, { kind: 'color', samples: [{ x: 50 / 600, y: 0.75 }], refine: 50 }], local: { exposure: 1 } }] })
  await masksN(2); await selIs(2, 0); await PL.page.waitForTimeout(300)
  const s0 = await sel2(), pk = await pinsKey()
  // The Color Range pin: the centre of the red weight (the red patch).
  const cx = 50, cy = 300
  await PL.page.mouse.move(...at(20, 380)); await PL.page.waitForTimeout(200)
  const P = { m1: await pinPx(120, 60), lin: await pinPx(420, 200), brush: await pinPx(300, 340), color: await pinPx(cx, cy) }
  await PL.shot('maskb-pins')
  const dark = c => c[0] < 60 && c[3] > 200, grey = c => c[0] > 110 && c[0] < 160 && c[3] > 200, white = c => c[0] > 230 && c[3] > 200
  PL.step(a5 && a5.ok && s0[0] === 2 && s0[1] === 0 && dark(P.m1.c) && white(P.m1.ring) && grey(P.brush.c) && grey(P.color.c) && white(P.brush.ring),
    'MASKB pins: the other masks\' components show a dark pin with a white ring (Mask 1 radial centre), the selected mask\'s other components a grey one (brush first point, Color Range at the centre of its red weight ' + cx.toFixed(1) + ',' + cy.toFixed(1) + ') ' + JSON.stringify({ s0, pk, P: Object.fromEntries(Object.entries(P).map(([k, v]) => [k, [v.c.slice(0, 1)[0], v.ring[0]]])) }))
  // A click 11 screen px beside a pin selects it (a 24 px target); one 15 px away does not.
  const k = await PL.page.evaluate(s => { const el = document.querySelector(s + '[data-testid="fw-ants"]'); return el.width / el.getBoundingClientRect().width }, IM)
  const [bx, by] = at(cx, cy)
  await PL.page.mouse.click(bx + 15, by); await PL.page.waitForTimeout(400)
  const sMiss = await sel2()
  await PL.page.mouse.click(bx + 11, by); await selIs(2, 2)
  const sHit = await sel2(), rowCur = await PL.page.evaluate(s => { const r = document.querySelector(s + '.fw-mask-comp[aria-current=true]'); return r ? r.textContent : '' }, IM)
  const [px1, py1] = at(120, 60)
  await PL.page.mouse.click(px1, py1 - 10); await selIs(1, 0)
  const sM1 = await sel2(), cur1 = await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-edit-hit"]').style.cursor, IM)
  await PL.page.mouse.move(...at(420, 200)); await PL.page.waitForTimeout(150)
  const hoverCur = await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-edit-hit"]').style.cursor, IM)
  PL.step(sMiss[0] === 2 && sMiss[1] === 0 && sHit[0] === 2 && sHit[1] === 2 && /Color Range/.test(rowCur) && sM1[0] === 1 && sM1[1] === 0 && hoverCur === 'pointer',
    'MASKB pin click: 11 px beside the Color Range pin selects Mask 2 / Color Range (15 px does not), a click on Mask 1\'s pin selects Mask 1; a pin shows the pointer ' + JSON.stringify({ sMiss, sHit, rowCur, sM1, hoverCur }))
  // Show pins off: the pins go and the choice is remembered; on brings them back.
  await PL.page.click(q('[data-testid="fw-mask-pins"]'), T).catch(() => {}); await settle(() => (window.__fake.bridge.state.develop || {}).mask_pins === false, null, 2500)
  const off = await pinPx(420, 200), kept = await PL.page.evaluate(() => (window.__storage || {})['filmSuite.image.maskPins']), offSt = (await state()).mask_pins
  await PL.page.mouse.click(...at(420, 200)); await PL.page.waitForTimeout(400)
  const sOff = await sel2()
  PL.step(off.c[3] === 0 && kept === false && offSt === false && sOff[0] === 1, 'MASKB Show pins off: no pin is drawn, a click there selects nothing, the choice is remembered and the agent sees mask_pins false ' + JSON.stringify({ off: off.c, kept, offSt, sOff }))
  // The agent selects like a pin click and switches pins: the same state as the UI's.
  const ag1 = await agent('set_develop_masks', { select: { id: 2, component: 2 }, pins: true }); await selIs(2, 2); await settle(() => (window.__fake.bridge.state.develop || {}).mask_pins === true, null, 2500)
  const sAg = await sel2(), onAg = (await state()).mask_pins, pinBack = await pinPx(120, 60), rowAg = await PL.page.evaluate(s => { const r = document.querySelector(s + '.fw-mask-comp[aria-current=true]'); return r ? r.textContent : '' }, IM)
  const bad = await agent('set_develop_masks', { select: { id: 9 } })
  PL.step(ag1 && ag1.ok && sAg[0] === sHit[0] && sAg[1] === sHit[1] && rowAg === rowCur && onAg === true && dark(pinBack.c) && bad && !bad.ok,
    'MASKB agent set_develop_masks {select: {id, component}, pins}: selects what the pin click selected (same mask, component and panel row), pins on again; an unknown mask is refused ' + JSON.stringify({ sAg, rowAg, onAg, bad: bad && bad.ok }))
  await agent('reset_develop'); await masksN(0)
  })

  // ---- 6. Overlay modes, colour and opacity (on item 2's picture: grey ramp over red, green, blue, yellow, skin, grey patches) ----
  await item('Overlay modes', async () => {
  const PNG = require('pngjs').PNG
  G = await geo()
  const ovPx = (x, y) => PL.page.evaluate(([s, x, y]) => { const el = document.querySelector(s + '[data-testid="fw-mask-ov"]'); return [...el.getContext('2d').getImageData(Math.floor(x * el.width / 600), Math.floor(y * el.height / 400), 1, 1).data] }, [IM, x, y])
  const screenPx = async pts => { await PL.page.mouse.move(5, 1075); await PL.page.waitForTimeout(120); const png = PNG.sync.read(await PL.page.screenshot()); return pts.map(([x, y]) => { const [sx, sy] = at(x, y), i = (Math.round(sy) * png.width + Math.round(sx)) * 4; return [png.data[i], png.data[i + 1], png.data[i + 2]] }) }
  const modeIs = m => settle(([s, m]) => { const o = document.querySelector(s + '[data-testid="fw-mask-ov"]'); return o && o.dataset.mode === m }, [IM, m], 2500)
  // A radial over the green patch (150, 300), r 0.06 of 600 = 36 px, hard (Feather 0); the red patch (50, 300) is outside.
  await agent('set_develop_masks', { masks: [{ id: 1, components: [{ kind: 'radial', c: [0.25, 0.75], rx: 0.06, ry: 0.06, feather: 0 }], local: { exposure: 0.5 } }], overlay: { show: true, mode: 'red', colour: 'red', opacity: 50 } })
  await masksN(1); await modeIs('red'); await PL.page.waitForTimeout(300)
  const lay = await PL.page.evaluate(s => {
    const seg = document.querySelector(s + '[data-testid="fw-mask-ov-mode"]'), bs = [...seg.querySelectorAll('button')], R = e => e.getBoundingClientRect()
    const sw = [...document.querySelectorAll(s + '[data-testid^="fw-mask-ov-colour-"]')], op = document.querySelector(s + '[data-testid="fw-mask-ov-opacity"]'), am = document.querySelector(s + '[data-testid="fw-mask-amount"]').closest('.fw-devrow')
    return { modes: bs.map(b => b.textContent).join(), rows: [...new Set(bs.map(b => Math.round(R(b).top)))].length, h: Math.min(...bs.map(b => Math.round(R(b).height))), clip: bs.filter(b => b.scrollWidth > b.clientWidth + 1).map(b => b.textContent), segW: [Math.round(R(seg).left), Math.round(R(seg).right)], amW: [Math.round(R(am).left), Math.round(R(am).right)],
      sw: sw.map(b => b.dataset.testid.replace('fw-mask-ov-colour-', '') + ':' + Math.round(R(b).width) + 'x' + Math.round(R(b).height)).join(), opLbl: op ? Math.round(R(op.closest('.fw-devrow').querySelector('.fw-lbl')).left) : null, amLbl: Math.round(R(am.querySelector('.fw-lbl')).left) }
  }, IM)
  await PL.shot('maskb-overlay-panel')
  PL.step(lay.modes === 'Colour,Mask,On B&W,On black,On white,Edge' && lay.rows === 2 && lay.h >= 24 && !lay.clip.length && lay.segW[0] === lay.amW[0] && Math.abs(lay.segW[1] - lay.amW[1]) <= 24 && lay.sw === 'red:24x24,green:24x24,blue:24x24,cyan:24x24,magenta:24x24' && lay.opLbl === lay.amLbl,
    'MASKB overlay panel: six modes (Lightroom: colour overlay, colour on B&W, image on black / white, white on black, plus Edge) in two rows of 24 px buttons, nothing clipped; five 24 px colour swatches and Opacity on the panel grid ' + JSON.stringify(lay))
  // Colour and opacity: inside the mask the overlay is the chosen colour at opacity x 255.
  const c0 = await ovPx(165, 310)
  await PL.page.click(q('[data-testid="fw-mask-ov-colour-green"]'), T); await PL.page.waitForTimeout(250)
  const cG = await ovPx(165, 310)
  await fieldSet('fw-mask-ov-opacity', 100); await PL.page.waitForTimeout(250); const c100 = await ovPx(165, 310)
  await fieldSet('fw-mask-ov-opacity', 20); await PL.page.waitForTimeout(250); const c20 = await ovPx(165, 310), cOut = await ovPx(50, 300)
  await PL.shot('maskb-overlay-green')
  // (the canvas stores premultiplied alpha: a channel may read 1 off at alpha 128)
  const near = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1)
  PL.step(near(c0, [255, 40, 40, 128]) && near(cG, [0, 200, 80, 128]) && c100[3] === 255 && c20[3] === 51 && cOut[3] === 0,
    'MASKB overlay colour + opacity: red 50 % (255,40,40 @128), green (0,200,80 @128), Opacity 100 -> 255, 20 -> 51; outside the mask clear ' + JSON.stringify({ c0, cG, c100, c20, cOut }))
  // On B&W: the picture outside the mask turns grey on screen (the red patch R = G = B), the overlay stays coloured.
  await PL.page.click(q('[data-testid="fw-mask-ov-mode"] [data-mode="red"]'), T); await fieldSet('fw-mask-ov-opacity', 50); await modeIs('red'); await PL.page.waitForTimeout(250)
  const [redC, inC] = await screenPx([[50, 300], [165, 310]])
  await PL.page.click(q('[data-testid="fw-mask-ov-mode"] [data-mode="bw"]'), T); await modeIs('bw'); await PL.page.waitForTimeout(300)
  const [redB, inB] = await screenPx([[50, 300], [165, 310]])
  await PL.shot('maskb-overlay-bw')
  const greyish = c => Math.max(...c) - Math.min(...c) <= 3
  PL.step(redC[0] - redC[1] > 100 && greyish(redB) && !greyish(inB) && inB[1] > inB[0] + 40,
    'MASKB overlay On B&W (screen pixels): the red patch outside the mask turns grey (' + redC + ' -> ' + redB + '), inside the green overlay stays coloured (' + inB + ')')
  // On black / On white: the picture only where the mask is; outside opaque black / white.
  await PL.page.click(q('[data-testid="fw-mask-ov-mode"] [data-mode="black"]'), T); await modeIs('black'); await PL.page.waitForTimeout(250)
  const kIn = await ovPx(165, 310), kOut = await ovPx(50, 300), [sIn, sOut] = await screenPx([[165, 310], [50, 300]])
  await PL.shot('maskb-overlay-black')
  await PL.page.click(q('[data-testid="fw-mask-ov-mode"] [data-mode="white"]'), T); await modeIs('white'); await PL.page.waitForTimeout(250)
  const wOut = await ovPx(50, 300), [swOut] = await screenPx([[50, 300]])
  PL.step(kIn[3] === 0 && JSON.stringify(kOut) === '[0,0,0,255]' && sOut.every(v => v <= 2) && sIn[1] > 150 && JSON.stringify(wOut) === '[255,255,255,255]' && swOut.every(v => v >= 253),
    'MASKB overlay On black / On white: inside the mask the picture (screen ' + sIn + '), outside opaque black (screen ' + sOut + ') or white (' + swOut + ')')
  // Shift+O steps every mode in order; the choice is remembered (after a remount).
  const seq = []
  for (let i = 0; i < 6; i++) { await focus(); await PL.page.keyboard.press('Shift+O'); await PL.page.waitForTimeout(150); seq.push(await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-mask-ov"]').dataset.mode, IM)) }
  await PL.page.click(q('[data-testid="fw-mask-ov-mode"] [data-mode="bw"]'), T); await PL.page.click(q('[data-testid="fw-mask-ov-colour-cyan"]'), T); await fieldSet('fw-mask-ov-opacity', 70); await PL.page.waitForTimeout(250)
  const kept = await PL.page.evaluate(() => JSON.stringify((window.__storage || {})['filmSuite.image.maskOverlay']))
  await settle(() => ((window.__fake.bridge.state.develop || {}).mask_overlay || {}).colour === 'cyan' && window.__fake.bridge.state.develop.mask_overlay.opacity === 70 && window.__fake.bridge.state.develop.mask_overlay.mode === 'bw', null, 3000)
  const uiOv = await ovPx(165, 310), uiSt = (await state()).mask_overlay
  PL.step(seq.join() === 'edge,red,mask,bw,black,white' && kept === '{"mode":"bw","colour":"cyan","opacity":70}' && JSON.stringify(uiSt) === '{"show":true,"mode":"bw","colour":"cyan","opacity":70}',
    'MASKB overlay Shift+O steps white -> Edge -> Colour -> Mask -> On B&W -> On black -> On white; mode, colour and opacity are remembered; the agent sees mask_overlay ' + JSON.stringify({ seq, kept, uiSt }))
  // The agent sets the same overlay: the same overlay pixels and state.
  await agent('set_develop_masks', { overlay: { mode: 'red', colour: 'red', opacity: 50 } }); await modeIs('red'); await PL.page.waitForTimeout(250)
  const ag = await agent('set_develop_masks', { overlay: { mode: 'bw', colour: 'cyan', opacity: 70 } }); await modeIs('bw')
  await settle(() => ((window.__fake.bridge.state.develop || {}).mask_overlay || {}).mode === 'bw', null, 3000)
  const agOv = await ovPx(165, 310), agSt = (await state()).mask_overlay, bad = await agent('set_develop_masks', { overlay: { mode: 'sepia' } })
  PL.step(ag && ag.ok && JSON.stringify(agOv) === JSON.stringify(uiOv) && JSON.stringify(agSt) === JSON.stringify(uiSt) && near(uiOv, [0, 200, 220, 179]) && bad && !bad.ok && (await state()).mask_overlay.mode === 'bw',
    'MASKB agent set_develop_masks {overlay: {mode, colour, opacity}}: the same overlay pixels (' + agOv + ') and state as the UI; an unknown mode is refused')
  // Remembered across a remount (another picture opening reads the choice).
  await PL.install('full')
  await PL.page.evaluate(data => { window.__fake.editPicture = { mime_type: 'image/png', width: 600, height: 400, data_base64: data } }, b64r)
  await PL.page.fill(q('textarea[aria-label="Prompt"]'), 'a grey ramp over colour patches')
  await PL.page.click(q('[data-testid="fim-generate"]'))
  await PL.page.waitForFunction(s => { const i = document.querySelector(s + '[data-testid="image-result"] img'); return i && i.naturalWidth === 600 }, IM, { timeout: 15000 }).catch(() => {})
  await PL.page.click(q('[data-ws="edit"]')); await PL.page.click(q('[data-testid="fw-emode-masks"]')).catch(() => {}); await PL.page.waitForTimeout(400)
  await PL.page.click(q('[data-testid="fw-zoom-fit"]')).catch(() => {}); await PL.page.click(q('[data-testid="fw-dock-tab-controls"]')).catch(() => {}) /* w4-image: one inspector; History is a tab beside Properties, read in place */
  await agent('set_develop_masks', { masks: [{ components: [{ kind: 'radial', c: [0.25, 0.75], rx: 0.06, ry: 0.06, feather: 0 }], local: { exposure: 0.5 } }] }); await masksN(1); await modeIs('bw')
  const after = (await state()).mask_overlay, pressed = await PL.page.evaluate(s => [document.querySelector(s + '[data-testid="fw-mask-ov-mode"] [aria-pressed=true]').dataset.mode, document.querySelector(s + '[data-testid^="fw-mask-ov-colour-"][aria-pressed=true]').dataset.testid], IM)
  PL.step(JSON.stringify(after) === '{"show":true,"mode":"bw","colour":"cyan","opacity":70}' && pressed[0] === 'bw' && pressed[1] === 'fw-mask-ov-colour-cyan', 'MASKB overlay choice remembered after a remount ' + JSON.stringify({ after, pressed }))
  await agent('set_develop_masks', { overlay: { mode: 'red', colour: 'red', opacity: 50 } }); await modeIs('red')
  await agent('reset_develop'); await masksN(0); G = await geo()
  })

  // ---- 7. Handles: a feather handle on the radial's inner ellipse; every handle hits within 12 px (24 px) ----
  await item('Handles', async () => {
  G = await geo()
  const comp0s = () => PL.page.evaluate(() => ((((window.__fake.bridge.state.develop || {}).masks || [])[0] || { components: [{}] }).components[0]))
  // A radial at (300, 200), rx = ry = 0.25 of 600 = 150 px, Feather 50: the inner ellipse is 75 px, the handle on its diagonal.
  await agent('set_develop_masks', { masks: [{ id: 1, components: [{ kind: 'radial', c: [0.5, 0.5], rx: 0.25, ry: 0.25, feather: 50 }], local: { exposure: 1 } }], overlay: { mode: 'red', colour: 'red', opacity: 50 } })
  await masksN(1); await PL.page.waitForTimeout(400)
  const fx0 = 300 + 75 * Math.SQRT1_2, fy0 = 200 + 75 * Math.SQRT1_2
  // The pixel UNDER the handle centre is floor() of its canvas coordinate (like insideSel()); round() picked the next
  // pixel row once w10-image's bar changed the stage scale to 1.9825 (centre 0.86 px off, gate110 lit [4]).
  // A hollow ring: lit on both sides along the row AND the column through the centre, the centre itself dark.
  const ring = await PL.page.evaluate(([s, cx, cy]) => { const el = document.querySelector(s + '[data-testid="fw-ants"]'), r = el.getBoundingClientRect(), k = el.width / r.width, g = el.getContext('2d'), X = Math.floor((cx - r.left) * k), Y = Math.floor((cy - r.top) * k), R = Math.round(8 * k)
    const scan = (x0, y0, w, h) => { const d = g.getImageData(x0, y0, w, h).data, lit = []; for (let i = 0; i < d.length / 4; i++) if (d[i * 4] > 220 && d[i * 4 + 3] > 200) lit.push(Math.round((i - 8 * k) / k)); return lit }
    return { lit: scan(X - R, Y, 2 * R + 1, 1), litV: scan(X, Y - R, 1, 2 * R + 1), centre: [...g.getImageData(X, Y, 1, 1).data] } }, [IM, ...at(fx0, fy0)])
  await PL.page.mouse.move(...at(fx0, fy0)); await PL.page.waitForTimeout(150)
  const cur = await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-edit-hit"]').style.cursor, IM)
  await PL.shot('maskb-feather-handle')
  // Drag it out to the inner radius 120 px (0.8 of 150): Feather 20; one History row.
  const [sx, sy] = at(fx0, fy0), out = 120 * Math.SQRT1_2
  await PL.page.mouse.move(sx, sy); await PL.page.mouse.down()
  for (let i = 1; i <= 6; i++) { const r = 75 * Math.SQRT1_2 + (out - 75 * Math.SQRT1_2) * i / 6; await PL.page.mouse.move(...at(300 + r, 200 + r)); await PL.page.waitForTimeout(25) }
  await PL.page.mouse.up(); await settle(() => ((((window.__fake.bridge.state.develop || {}).masks || [])[0] || { components: [{}] }).components[0]).feather === 20, null)
  const k1 = await comp0s(), rows = await lastRows(2), fval = await PL.page.inputValue(q('[data-testid="fw-mask-feather"] input'), T).catch(() => '')
  PL.step(ring.lit.some(v => v <= -3) && ring.lit.some(v => v >= 3) && ring.litV.some(v => v <= -3) && ring.litV.some(v => v >= 3) && !(ring.centre[3] > 200 && ring.centre[0] > 220) && cur === 'nwse-resize' && k1.feather === 20 && fval === '20' && rows[1] === 'Mask 1 Feather*' && rows[0] !== 'Mask 1 Feather',
    'MASKB feather handle: a hollow ring on the inner ellipse (Feather 50: 75 px of 150), resize cursor; dragging it to 120 px sets Feather 20 (the slider follows), one History row ' + JSON.stringify({ ring, cur, feather: k1.feather, fval, rows }))
  // 24 px targets: grabbing 11 screen px beside the centre handle moves the shape; at 15 px it does not grab.
  const [cx, cy] = at(300, 200)
  await PL.page.mouse.move(cx + 11, cy); await PL.page.mouse.down(); await PL.page.mouse.move(cx + 11 + 30, cy, { steps: 4 }); await PL.page.mouse.up()
  await settle(() => ((((window.__fake.bridge.state.develop || {}).masks || [])[0] || { components: [{ c: [0] }] }).components[0]).c[0] > 0.51, null, 2500)
  const k2 = await comp0s()
  const hitNear = await PL.page.evaluate(([s, x, y]) => { const el = document.querySelector(s + '[data-testid="fw-edit-hit"]'); return el.dataset.hover }, [IM, cx, cy])
  const [rx1, ry1] = at(300 + 30 / G.s + 150, 200)
  await PL.page.mouse.move(rx1, ry1 - 11); await PL.page.waitForTimeout(120)
  const hov11 = await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-edit-hit"]').dataset.hover, IM)
  await PL.page.mouse.move(rx1, ry1 - 15); await PL.page.waitForTimeout(120)
  const hov15 = await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-edit-hit"]').dataset.hover, IM)
  PL.step(Math.abs(k2.c[0] - (0.5 + 30 / G.s / 600)) < 0.004 && hov11 === 'mask-rx' && hov15 !== 'mask-rx',
    'MASKB handle targets 24 px: 11 screen px beside the centre handle grabs and moves the shape (c.x 0.5 -> ' + k2.c[0].toFixed(4) + '), 11 px above the rx handle hovers it, 15 px does not ' + JSON.stringify({ hov11, hov15 }))
  // The agent sets the same feather as the handle: the same component.
  const ui = await comp0s()
  await agent('reset_develop'); await masksN(0)
  await agent('set_develop_masks', { masks: [{ components: [{ kind: 'radial', c: ui.c, rx: ui.rx, ry: ui.ry, angle: ui.angle, feather: ui.feather }], local: { exposure: 1 } }] }); await masksN(1)
  const ag = await comp0s()
  PL.step(ui.feather === 20 && JSON.stringify(ag) === JSON.stringify(ui), 'MASKB agent radial {feather}: the same component as the feather handle made ' + JSON.stringify(ag))
  await agent('reset_develop'); await masksN(0)
  })
}
