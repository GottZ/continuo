'use strict'
// Film Suite page-live section W21Pv (lane w21-pv: Previz up to the approved board 6a/6b/6c; run alone with --only W21Pv).
// The REAL script modules and the REAL planning rules behind the page (harness of planning-review.cjs), a real WebGL renderer.
// Reference: planning board round 2 shots 6a/6b/6c and assets/pv3d.js; Shot Designer / FrameForge (a camera framed by
// the shot's size). No fixed waits: every step waits for a drawn canvas (data-drawn), a DOM state or the stored document.
// 1 default framing: shots WITHOUT a stored camera are framed by their Size with their lens on the figures they name;
//   the projected head lies inside the frame with margin (the 85 mm CU shows a readable close shot), a wide shot holds
//   every figure feet to head, never a camera inside a figure.
const { harness } = require('./planning-review.cjs')
const { theme } = require('../lib/frame-measure.cjs')

module.exports = PL => async () => {
  const H = harness(PL, 'W21Pv')
  const { page, SS, until, frames, settled, at } = H
  const pushBefore = PL.pushEvents
  await H.start()
  const drawn = (sel, n = 1) => until(([s, n]) => { const c = document.querySelector(s); return Boolean(c && Number(c.dataset.drawn) >= n) }, [sel, n], 15000)
  const drawCount = sel => page.evaluate(s => { const c = document.querySelector(s); return c ? Number(c.dataset.drawn) || 0 : 0 }, sel)
  // The frame rectangle (canvas pixels = CSS pixels of the stage) and the projected figures the view reports.
  const framing = () => page.evaluate(s => {
    const f = document.querySelector(s + '[data-testid="previz-frame"]'), c = document.querySelector(s + '[data-testid="previz-canvas"]')
    if (!f || !c) return null
    const cr = c.getBoundingClientRect(), fr = f.getBoundingClientRect()
    const rect = { x: fr.left - cr.left, y: fr.top - cr.top, w: fr.width, h: fr.height }
    return { rect, figures: f.dataset.figures ? JSON.parse(f.dataset.figures) : null, shot: document.querySelector(s + '[data-testid="previz-view"]').dataset.shot }
  }, SS)
  const inFrame = (r, b, m) => b.x0 >= r.x + r.w * m && b.x1 <= r.x + r.w * (1 - m) && b.y0 >= r.y + r.h * m && b.y1 <= r.y + r.h * (1 - m)
  try {
    for (const size of [{ tag: '1600', w: 1600, h: 1000, frame: null }, { tag: '496', w: 496, h: 790, frame: { w: 496, h: 790 } }]) {
      const { shots, real } = await H.mount(size)
      const scene = shots[0].scene
      const s1 = shots.filter(s => s.scene === scene)
      await reset(H, scene, real)
      // Two shots with Size and lens, NO camera (a new shot): 1.1 WS 24 mm Dolly in, 1.2 CU 85 mm (board shot 1.2).
      await H.plan('/projects/shot-plan/write', { expected_revision: (await H.doc()).revision, changes: [
        { shot: s1[0].id, details: { size: 'WS', move: 'dolly_in', lens: 24, dur: 4 } },
        { shot: s1[1].id, details: { size: 'CU', lens: 85, dur: 2.5 } }] })
      // As a Hermes write arrives: media.changed refreshes the page's shot plan (the cells' codes show the sizes).
      await page.evaluate(() => window.__emit('media.changed', {}))
      await H.view('previz')
      await until(s => [...document.querySelectorAll(s + '[data-testid="previz-cell"] .fpl-codes')].map(e => e.textContent.split(' ')[0]).join(',') === 'WS,CU', SS, 10000)
      await drawn(SS + '[data-testid="previz-canvas"]')
      // ---- 1 default framing
      const ws = await until(s => { const f = document.querySelector(s + '[data-testid="previz-frame"]'); return Boolean(f && f.dataset.figures) }, SS, 10000).then(ok => ok ? framing() : framing())
      const wsOk = Boolean(ws && ws.figures && ws.figures.length === 2 && ws.figures.every(f => f.front && inFrame(ws.rect, { x0: f.head.x0, x1: f.head.x1, y0: f.head.y0, y1: Math.max(f.head.y1, f.feet.y) }, 0.03)))
      PL.step(wsOk, `${at} 1 ${size.tag}: WS 24 mm without a stored camera holds both figures feet to head inside the frame (3 % margin) ${JSON.stringify(ws)}`)
      const n0 = await drawCount(SS + '[data-testid="previz-canvas"]')
      await page.click(SS + `[data-testid="previz-cell"][data-shot="${s1[1].id}"]`)
      await drawn(SS + '[data-testid="previz-canvas"]', n0 + 1)
      await until(([s, id]) => { const v = document.querySelector(s + '[data-testid="previz-view"]'); const f = document.querySelector(s + '[data-testid="previz-frame"]'); return Boolean(v && v.dataset.shot === id && f && f.dataset.figures) }, [SS, s1[1].id], 10000)
      await frames()
      const cu = await framing()
      const mara = cu && cu.figures && cu.figures.find(f => f.name === 'MARA')
      const share = mara ? (mara.head.y1 - mara.head.y0) / cu.rect.h : 0
      const cx = mara ? ((mara.head.x0 + mara.head.x1) / 2 - cu.rect.x) / cu.rect.w : 0
      PL.step(Boolean(mara && mara.front && inFrame(cu.rect, mara.head, 0.05) && share >= 0.3 && share <= 0.75 && cx > 0.25 && cx < 0.75),
        `${at} 1 ${size.tag}: the 85 mm CU (shot 1.2, no stored camera) shows MARA's whole head inside the frame (5 % margin), ${(share * 100).toFixed(0)} % of the frame height, at ${(cx * 100).toFixed(0)} % across ${JSON.stringify(cu)}`)
      const d = await H.doc()
      PL.step(!d.shots[s1[0].id].camera && !d.shots[s1[1].id].camera, `${at} 1 ${size.tag}: the default framing is derived, nothing is written to the shot record by looking`)
      for (const mode of ['dark', 'light']) { await theme(page, mode); await settled(); await frames(); await PL.shot(`w21-pv-1-framing-${size.tag}-${mode}`) }
      await theme(page, 'dark')
      // ---- 2 look (board 6a / pv3d.js): back on the WS. Light neutral figures against a darker set, a contact shadow
      // under each figure, a name tag per figure in the frame, the strip cell drawn by the same renderer as the view.
      const n1 = await drawCount(SS + '[data-testid="previz-canvas"]')
      await page.click(SS + `[data-testid="previz-cell"][data-shot="${s1[0].id}"]`)
      await drawn(SS + '[data-testid="previz-canvas"]', n1 + 1)
      await until(([s, id]) => { const v = document.querySelector(s + '[data-testid="previz-view"]'); const f = document.querySelector(s + '[data-testid="previz-frame"]'); return Boolean(v && v.dataset.shot === id && f && f.dataset.figures && JSON.parse(f.dataset.figures).length === 2) }, [SS, s1[0].id], 10000)
      await frames()
      const look = await page.evaluate(s => {
        const c = document.querySelector(s + '[data-testid="previz-canvas"]'), f = document.querySelector(s + '[data-testid="previz-frame"]')
        const g = c.getContext('2d'), figs = JSON.parse(f.dataset.figures), cr = c.getBoundingClientRect(), fr = f.getBoundingClientRect()
        const sx = c.width / cr.width, sy = c.height / cr.height
        const lum = (x, y, r = 2) => { const d = g.getImageData(Math.round(x * sx) - r, Math.round(y * sy) - r, 2 * r + 1, 2 * r + 1).data; let t = 0; for (let i = 0; i < d.length; i += 4) t += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return t / (d.length / 4) }
        // the set: the median luminance of a 24 x 14 grid over the frame
        const r = { x: fr.left - cr.left, y: fr.top - cr.top, w: fr.width, h: fr.height }, grid = []
        for (let j = 0; j < 14; j++) for (let i = 0; i < 24; i++) grid.push(lum(r.x + (i + 0.5) * r.w / 24, r.y + (j + 0.5) * r.h / 14, 1))
        grid.sort((a, b) => a - b)
        const tags = [...document.querySelectorAll(s + '[data-testid="previz-tag"]')].map(t => { const b = t.getBoundingClientRect(); const cs = getComputedStyle(t); return { id: t.dataset.id, text: t.textContent, x: b.left + b.width / 2 - cr.left, y: b.bottom - cr.top, fs: cs.fontSize } })
        return { set: Math.round(grid[Math.floor(grid.length / 2)]), figs: figs.map(x => ({ name: x.name, head: Math.round(lum((x.head.x0 + x.head.x1) / 2, x.head.y0 + (x.head.y1 - x.head.y0) * 0.25)) /* the forehead, above the eye band */, shadow: Math.round(lum(x.shadow.x, x.shadow.y)), floor: Math.round(lum(x.floor.x, x.floor.y)), tagAt: [Math.round((x.head.x0 + x.head.x1) / 2), Math.round(x.head.y0)] })), tags }
      }, SS)
      const lookOk = look.figs.length === 2 && look.figs.every(x => x.head >= look.set + 40 && x.head >= 120 && x.shadow <= x.floor - 6) &&
        look.tags.length === 2 && look.figs.every(x => look.tags.some(t => t.text === x.name && Math.abs(t.x - x.tagAt[0]) < 40 && t.y <= x.tagAt[1] + 2))
      PL.step(lookOk, `${at} 2 ${size.tag}: figures light (head >= 120 and >= set median + 40), a contact shadow under each (>= 6 darker than the floor beyond), one name tag above each figure ${JSON.stringify(look)}`)
      const same = await page.evaluate(([s, id]) => {
        const c = document.querySelector(s + '[data-testid="previz-canvas"]'), f = document.querySelector(s + '[data-testid="previz-frame"]'), cell = document.querySelector(s + `[data-testid="previz-cell"][data-shot="${id}"] [data-testid="previz-cell-canvas"]`)
        const cr = c.getBoundingClientRect(), fr = f.getBoundingClientRect(), sx = c.width / cr.width
        const a = document.createElement('canvas'); a.width = 32; a.height = 18; const ga = a.getContext('2d'); ga.drawImage(c, (fr.left - cr.left) * sx, (fr.top - cr.top) * sx, fr.width * sx, fr.height * sx, 0, 0, 32, 18)
        const b = document.createElement('canvas'); b.width = 32; b.height = 18; const gb = b.getContext('2d'); gb.drawImage(cell, 0, 0, 32, 18)
        const da = ga.getImageData(0, 0, 32, 18).data, db = gb.getImageData(0, 0, 32, 18).data; let d = 0
        for (let i = 0; i < da.length; i += 4) d += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])
        return d / (da.length / 4) / 3
      }, [SS, s1[0].id])
      PL.step(same < 10, `${at} 2 ${size.tag}: the strip cell is the view's frame from the same renderer (mean |Δ| ${same.toFixed(1)} < 10 per channel)`)
      await PL.shot(`w21-pv-2-look-${size.tag}-dark`)
      await theme(page, 'light'); await settled(); await frames(); await PL.shot(`w21-pv-2-look-${size.tag}-light`); await theme(page, 'dark')
      // ---- 3 frame guide: the shown pixels (screenshot) outside the frame are the canvas dimmed by a matte (<= 0.6 of the
      // canvas there), inside untouched (>= 0.9); the frame has the camera's aspect (16:9); a thirds guide (2 + 2 lines at
      // 1/3, 2/3); nothing else drawn over the stage (no stray rectangles), in both themes.
      for (const mode of ['dark', 'light']) {
        await theme(page, mode); await settled(); await frames()
        const box = await page.locator(SS + '[data-testid="previz-canvas"]').boundingBox()
        const png = (await page.screenshot({ clip: box })).toString('base64')
        const g3 = await page.evaluate(async ([s, png]) => {
          const c = document.querySelector(s + '[data-testid="previz-canvas"]'), f = document.querySelector(s + '[data-testid="previz-frame"]'), stage = c.parentElement
          const img = new Image(); await new Promise(r => { img.onload = r; img.src = 'data:image/png;base64,' + png })
          const cr = c.getBoundingClientRect(), fr = f.getBoundingClientRect()
          const shown = document.createElement('canvas'); shown.width = Math.round(cr.width); shown.height = Math.round(cr.height); const gs = shown.getContext('2d'); gs.drawImage(img, 0, 0, shown.width, shown.height)
          const raw = document.createElement('canvas'); raw.width = shown.width; raw.height = shown.height; const gr = raw.getContext('2d'); gr.drawImage(c, 0, 0, raw.width, raw.height)
          const mean = (g, x, y, w, h) => { const d = g.getImageData(Math.round(x), Math.round(y), Math.max(1, Math.round(w)), Math.max(1, Math.round(h))).data; let t = 0; for (let i = 0; i < d.length; i += 4) t += (d[i] + d[i + 1] + d[i + 2]) / 3; return t / (d.length / 4) }
          const r = { x: fr.left - cr.left, y: fr.top - cr.top, w: fr.width, h: fr.height }
          const outs = [[0, 0, shown.width, Math.max(2, r.y - 2)], [0, r.y + r.h + 2, shown.width, Math.max(2, shown.height - r.y - r.h - 2)], [0, r.y, Math.max(2, r.x - 2), r.h], [r.x + r.w + 2, r.y, Math.max(2, shown.width - r.x - r.w - 2), r.h]].filter(b => b[2] > 4 && b[3] > 4)
          const ratio = b => (mean(gs, ...b) + 1) / (mean(gr, ...b) + 1)
          const inner = [r.x + r.w * 0.1, r.y + r.h * 0.1, r.w * 0.15, r.h * 0.15]
          const thirds = [...f.querySelectorAll('.fpv-third')].map(t => { const b = t.getBoundingClientRect(); return (b.width < 2 ? [b.left - fr.left, fr.width] : [b.top - fr.top, fr.height]) }).map(([o, L]) => ({ third: Math.round(o / L * 3), off: Math.abs(o - Math.round(o / L * 3) * L / 3) }))
          const extra = [...stage.children].filter(e => e !== c && e !== f && !e.matches('[data-testid="previz-tag"]')).map(e => e.className)
          return { aspect: fr.width / fr.height, out: outs.map(ratio).map(v => Number(v.toFixed(2))), inside: Number(ratio(inner).toFixed(2)), thirds, extra }
        }, [SS, png])
        PL.step(Math.abs(g3.aspect - 16 / 9) < 0.01 && g3.out.length >= 1 && g3.out.every(v => v <= 0.6) && g3.inside >= 0.9 && JSON.stringify(g3.thirds.map(t => t.third).sort()) === '[1,1,2,2]' && g3.thirds.every(t => t.off <= 1) /* a 1 px line sits on the pixel grid */ && !g3.extra.length,
          `${at} 3 ${size.tag} ${mode}: the frame is 16:9 with a matte outside (shown/canvas ${g3.out}) and the picture untouched inside (${g3.inside}), thirds at 1/3 and 2/3, nothing else over the stage ${JSON.stringify(g3)}`)
        await PL.shot(`w21-pv-3-frame-${size.tag}-${mode}`)
      }
      await theme(page, 'dark')
      // ---- 5 shot strip: one picture per shot, all the same size, drawn at the size shown (canvas px = CSS px x dpr), the
      // selected cell outlined; the moving 1.1 shows Start, and End while the pointer is on its right half.
      const strip = () => page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="previz-cell"]')].map(e => { const cs = [...e.querySelectorAll('canvas')]; const r = cs[0] && cs[0].getBoundingClientRect(); const p = e.querySelector('.fpv-cell-pics'); const k = e.querySelector('[data-testid="previz-cell-key"]')
        return { id: e.dataset.shot, n: cs.length, w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0, cw: cs[0] ? cs[0].width : 0, dpr: window.devicePixelRatio || 1, on: e.getAttribute('aria-selected') === 'true', ring: getComputedStyle(p).boxShadow, t: cs[0] && cs[0].dataset.t, key: k ? k.textContent : null } }), SS)
      const st = await strip()
      const sharp = st.every(c => c.n === 1 && Math.abs(c.cw - Math.round(c.w * c.dpr)) <= 1) && new Set(st.map(c => c.w)).size === 1 && new Set(st.map(c => c.h)).size === 1
      const sel = st.filter(c => c.on)
      PL.step(sharp && sel.length === 1 && sel[0].id === s1[0].id && /2px/.test(sel[0].ring) && !st.filter(c => !c.on).some(c => /2px/.test(c.ring)) && st[0].key === 'Start' && st[1].key === null,
        `${at} 5 ${size.tag}: one picture per shot, all ${st[0].w} x ${st[0].h}, drawn at the shown size (canvas ${st.map(c => c.cw)} px), 1.1 selected (2 px ring), the moving shot tagged Start ${JSON.stringify(st)}`)
      const cb = await page.locator(SS + `[data-testid="previz-cell"][data-shot="${s1[0].id}"] .fpv-cell-pics`).boundingBox()
      const k0 = await drawCount(SS + `[data-testid="previz-cell"][data-shot="${s1[0].id}"] canvas`)
      await page.mouse.move(cb.x + cb.width * 0.8, cb.y + cb.height / 2)
      const endOn = await until(([s, id, n]) => { const c = document.querySelector(s + `[data-testid="previz-cell"][data-shot="${id}"] canvas`); return Boolean(c && c.dataset.t === '1' && Number(c.dataset.drawn) > n) }, [SS, s1[0].id, k0])
      const stEnd = await strip()
      await page.mouse.move(cb.x + cb.width * 0.2, cb.y + cb.height / 2)
      const startOn = await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="previz-cell"][data-shot="${id}"] canvas`); return Boolean(c && c.dataset.t === '0') }, [SS, s1[0].id])
      await page.mouse.move(cb.x + cb.width * 0.8, cb.y + cb.height / 2); await until(([s, id]) => document.querySelector(s + `[data-testid="previz-cell"][data-shot="${id}"] canvas`).dataset.t === '1', [SS, s1[0].id]); await frames()
      await PL.shot(`w21-pv-5-strip-end-${size.tag}-dark`)
      await page.mouse.move(2, 2)
      PL.step(endOn && stEnd[0].key === 'End' && stEnd[0].n === 1 && startOn, `${at} 5 ${size.tag}: hovering the moving cell's right half shows End (tag End, still one picture), the left half Start`)
      if (size.tag !== '1600') continue
      // ---- 4 camera controls (board 6a): Lens fixed choices, Height, Angle, Size in the inspector; the Plan shows every
      // camera of the scene with frustum + number (active distinct), each figure with its initial and facing, the walls;
      // dragging the camera / its aim in the Plan moves the shot record's camera; Size frames the shot again.
      await H.openInspector()
      await until(s => Boolean(document.querySelector(s + '[data-testid="previz-inspector"] [data-testid="previz-size"]')), SS, 8000)
      const ctl = await page.evaluate(s => {
        const q = t => document.querySelector(s + `[data-testid="${t}"]`)
        const opts = t => q(t) ? [...q(t).options].map(o => o.textContent) : null
        const ins = q('script-inspector').getBoundingClientRect(), top = q('previz-top').getBoundingClientRect()
        const cams = [...document.querySelectorAll(s + '[data-testid="previz-plan-camera"]')].map(g => ({ shot: g.dataset.shot, num: g.querySelector('text').textContent, on: g.classList.contains('is-on'), fr: g.querySelector('polygon') && g.querySelector('polygon').getAttribute('points').split(' ').length }))
        const figs = [...document.querySelectorAll(s + '[data-testid="previz-plan-figure"]')].map(g => ({ ini: g.querySelector('text').textContent, face: Boolean(g.querySelector('line')) }))
        const walls = document.querySelectorAll(s + '[data-testid="previz-plan-box"].is-wall').length
        const hIn = q('previz-height') && q('previz-height').querySelector('input')
        return { heightValid: Boolean(hIn && hIn.getAttribute('aria-invalid') !== 'true'), lens: opts('previz-lens'), angle: opts('previz-angle'), size: opts('previz-size'), sizeV: q('previz-size') && q('previz-size').value, angleV: q('previz-angle') && q('previz-angle').value, height: Boolean(q('previz-height')), cams, figs, walls, topInside: top.left >= ins.left - 0.5 && top.right <= ins.right + 0.5, topW: Math.round(top.width) }
      }, SS)
      PL.step(JSON.stringify(ctl.lens) === JSON.stringify(['18 mm', '24 mm', '35 mm', '50 mm', '85 mm', '135 mm']) && ctl.height && ctl.heightValid && ctl.angle && ctl.angle[0] === 'Eye level' && ctl.size && ctl.size.includes('CU') && ctl.size.includes('WS') && ctl.sizeV === 'WS' && ctl.angleV === 'eye' &&
        ctl.cams.length === 2 && ctl.cams.filter(c => c.on).length === 1 && ctl.cams.find(c => c.on).shot === s1[0].id && ctl.cams.every(c => c.fr === 3 && /^\d+\.\d+$/.test(c.num)) &&
        JSON.stringify(ctl.figs.map(f => f.ini).sort()) === '["K","M"]' && ctl.figs.every(f => f.face) && ctl.walls === 1 && ctl.topInside,
        `${at} 4: Camera has Lens (fixed), Height, Angle, Size; the Plan shows both cameras with frustum and number (1.1 active), figures M and K with facing, the wall, inside the inspector (${ctl.topW} px) ${JSON.stringify(ctl)}`)
      // Size -> CU frames 1.1 again (the stored record keeps no camera; the view is the CU's framing).
      await page.selectOption(SS + '[data-testid="previz-size"]', 'MCU')
      const resized = await until(id => window.__w20b.calls.some(c => c.url === '/projects/shot-plan/write' && (c.body.changes || []).some(x => x.shot === id && x.details && x.details.size === 'MCU' && x.camera === null)), s1[0].id)
      const recd = (await H.doc()).shots[s1[0].id]
      await until(s => { const f = document.querySelector(s + '[data-testid="previz-frame"]'); if (!f || !f.dataset.figures) return false; const m = JSON.parse(f.dataset.figures).find(x => x.name === 'MARA'); const r = f.getBoundingClientRect(); return Boolean(m && (m.head.y1 - m.head.y0) / r.height > 0.2) }, SS, 10000)
      const mcu = await framing(); const mm = mcu.figures.find(f => f.name === 'MARA')
      PL.step(resized && recd.details.size === 'MCU' && !recd.camera && inFrame(mcu.rect, mm.head, 0.03) && (mm.head.y1 - mm.head.y0) / mcu.rect.h > 0.2,
        `${at} 4: Size MCU in the inspector writes the record (no stored camera) and frames MARA again (head ${(100 * (mm.head.y1 - mm.head.y0) / mcu.rect.h).toFixed(0)} % of the frame)`)
      // Drag the camera and its aim in the Plan: the shot record's start.pos / start.at follow.
      const dragTo = async (sel, dx, dy) => { const b = await page.locator(sel).first().boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + dx / 2, b.y + b.height / 2 + dy / 2); await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy); await page.mouse.up() }
      await dragTo(SS + '[data-testid="previz-top-camera"]', 24, 0)
      const camMoved = await until(id => window.__w20b.calls.some(c => c.url === '/projects/previz/camera' && c.body.shot === id), s1[0].id)
      const c1 = (await H.doc()).shots[s1[0].id].camera
      await until(s => Boolean(document.querySelector(s + '[data-testid="previz-top-target"]')), SS)
      await dragTo(SS + '[data-testid="previz-top-target"]', 0, -20)
      const aimMoved = await until(([id, z]) => window.__w20b.calls.filter(c => c.url === '/projects/previz/camera' && c.body.shot === id).some(c => c.body.camera.start.at[2] < z - 0.2), [s1[0].id, c1 ? c1.start.at[2] : 0])
      const c2 = (await H.doc()).shots[s1[0].id].camera
      PL.step(camMoved && c1 && c2 && aimMoved && c2.start.at[2] < c1.start.at[2] - 0.2 && Math.abs(c2.start.pos[1] - 1.6) < 1e-6,
        `${at} 4: dragging the camera in the Plan stores it (start.pos ${c1 && JSON.stringify(c1.start.pos)}), dragging its aim moves start.at (${c1 && c1.start.at[2]} -> ${c2 && c2.start.at[2]} m), height kept`)
      for (const mode of ['dark', 'light']) { await theme(page, mode); await settled(); await frames(); await PL.shot(`w21-pv-4-controls-1600-${mode}`) }
      await theme(page, 'dark')
      // ---- 6 small: "1 box" (singular), Keep frame states exactly as board 6a: Keep frame (primary) -> "✓ Frame kept"
      // (secondary, aria-disabled, result line "Previz frame of <n> · HH:MM") -> after a change "Update frame" (primary,
      // result line "… · camera changed"); More holds Keep frame (K), Use as blockout (Video: the shot's camera move to
      // Video, VID-214), Keep depth / Keep pose disabled "No control model", each with its exact tooltip;
      // K keeps the frame; every scene name cut by the layout carries the full name as its tooltip.
      const setV = await page.evaluate(s => { const v = document.querySelector(s + '[data-testid="previz-sec-set"] .fw-sec-val'); return v ? v.textContent : '' }, SS)
      const foot = () => page.evaluate(s => { const b = document.querySelector(s + '[data-testid="previz-keep"]'), r = document.querySelector(s + '[data-testid="previz-keep-result"]')
        return { t: b.textContent, primary: b.classList.contains('fw-btn-primary'), secondary: b.classList.contains('fw-btn-secondary'), ad: b.getAttribute('aria-disabled'), check: Boolean(b.querySelector('svg')), state: b.dataset.state, result: r ? r.textContent : null } }, SS)
      const f0 = await foot()
      await page.click(SS + '[data-testid="previz-more"]')
      await until(s => Boolean(document.querySelector(s + '[data-testid="previz-more-menu"]')), SS)
      const menu = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="previz-more-menu"] [role="menuitem"]')].map(i => { const k = i.querySelector('.fw-menu-k'), r = i.getBoundingClientRect(), kr = k.getBoundingClientRect(); return { t: i.textContent, dis: i.getAttribute('aria-disabled'), id: i.dataset.testid || null, title: i.getAttribute('title'), rowH: Math.round(r.height), hintRight: Math.round(r.right - kr.right) <= 12, gap: Math.round(kr.left - r.left) > 70 } }), SS)
      const menuGeo = menu.every(m => m.rowH >= 24 && m.hintRight && m.gap)
      await page.keyboard.press('Escape')
      await until(s => !document.querySelector(s + '[data-testid="previz-more-menu"]'), SS)
      await page.focus(SS + '[data-testid="previz-view"]')
      await page.keyboard.press('k')
      const keptK = await until(s => (document.querySelector(s + '[data-testid="previz-keep"]') || {}).dataset.state === 'kept', SS, 15000)
      const f1 = await foot()
      await page.fill(SS + '[data-testid="previz-height"] input', '1.4'); await page.press(SS + '[data-testid="previz-height"] input', 'Enter')
      await until(s => (document.querySelector(s + '[data-testid="previz-keep"]') || {}).dataset.state === 'stale', SS)
      const f2 = await foot()
      const num1 = s1[0].number
      const hm = t => String(t || '').split(' · ')[1] || ''
      PL.step(setV === '1 box' && f0.t === 'Keep frame' && f0.primary && f0.state === 'none' && f0.result === null &&
        JSON.stringify(menu.map(m => ({ t: m.t, dis: m.dis, id: m.id, title: m.title }))) === JSON.stringify([
          { t: 'Keep frameK', dis: null, id: null, title: null },
          { t: 'Use as blockoutVideo', dis: null, id: 'previz-blockout', title: `Send the camera move of ${num1} to Video as Reference clip 1, its kept frame as keyframe 1` },
          { t: 'Keep depthNo control model', dis: 'true', id: null, title: 'Keep depth · No control model' },
          { t: 'Keep poseNo control model', dis: 'true', id: null, title: 'Keep pose · No control model' }]) && menuGeo /* rows >= 24 px, hint right-aligned apart from the label */ &&
        keptK && f1.t === 'Frame kept' && f1.check && f1.secondary && f1.ad === 'true' && f1.result === `Previz frame of ${num1} · ${hm(f1.result)}` && /^\d{2}:\d{2}$/.test(hm(f1.result)) &&
        f2.t === 'Update frame' && f2.primary && f2.result === `Previz frame of ${num1} · ${hm(f1.result)} · camera changed`,
        `${at} 6: Set "${setV}"; Keep frame ${JSON.stringify(f0)} -> K -> ${JSON.stringify(f1)} -> a camera change -> ${JSON.stringify(f2)}; More ${JSON.stringify(menu)}`)
      await PL.shot('w21-pv-6-update-frame-1600-dark')
      const cut = await page.evaluate(() => [...document.querySelectorAll('[data-slot="script"] [data-user-text]')].filter(e => /GARDEN/.test(e.textContent) && e.getClientRects().length).map(e => {
        const clipped = e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1, tip = (e.closest('[title]') || {}).title || ''
        return { text: e.textContent, clipped, tip: tip.includes(e.textContent.replace(/^\d+\s*/, '').trim()) } }).filter(x => x.clipped))
      PL.step(cut.length >= 1 && cut.every(x => x.tip), `${at} 6: every scene-3 name cut by the layout has its full name as a tooltip ${JSON.stringify(cut)}`)
    }
  } finally {
    PL.pushEvents = pushBefore
    H.stop()
  }
}

// The set: a floor and the back wall, MARA standing and the KEEPER seated (as W20Plan2B), no camera anywhere.
async function reset(H, scene, real) {
  const set = { floor: { w: 8, d: 8 }, overrides: {}, kept: {}, boxes: [{ id: 'bx-0000000a', name: 'Back wall', pos: [0, 1.4, -3], size: [8, 2.8, 0.15], yaw: 0 }],
    figures: [{ id: 'fig-0000000a', name: 'MARA', element: null, version: null, pos: [-0.6, 0], yaw: 0, pose: 'stand' }, { id: 'fig-0000000b', name: 'KEEPER', element: null, version: null, pos: [0.8, -1], yaw: -30, pose: 'sit' }] }
  return H.raw('POST', '/reset', { derived: real.derived, references: [], previz: { schema: 'studio.previz/1', revision: 0, scenes: { [scene]: set }, proposals: [] } })
}
