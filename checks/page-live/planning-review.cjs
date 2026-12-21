'use strict'
// Film Suite page-live section W20Plan2 (lane w20-plan2; run alone with --only W20Plan2). Part A: the owner's review of the
// w20-plan bench shots, against the REAL script modules (checks/lib/script-backend.py) and the REAL planning rules
// (checks/lib/plan-backend.py). References: planning board round 2 panels 2/3/5, StudioBinder storyboard (one add tile
// per scene), DESIGN.md "Planning layer". No fixed waits: every step waits for a DOM state or the published bridge state.
// A1 Board: every scene the same head (scene 1 is not under the Hermes line); one card-shaped add tile per scene; an empty
//    scene = head + tile, no "0 shots".  A2 Elements: version menu only from 2 versions; names whole at 1600; one add menu
//    (Character / Place / Prop).  A3 Shot tab: the role menu reads in full; "Framing" with the owner's list; the title is
//    editable (writes the Shot line, same id).  A4 Write inspector: an empty shot is the calm tile, never dashed.
// A5 Board hides the Write-only element field.
const path = require('path')
const http = require('http')
const fs = require('fs')
const { spawn } = require('child_process')
const { FRAME_FAKE, frameData, seedScript } = require('../lib/frame-fake.cjs')
const { setSize, theme } = require('../lib/frame-measure.cjs')
const ROOT = path.resolve(__dirname, '..', '..')
const PY = process.env.HERMES_PYTHON || 'python'

const SCRIPT = `Title: Harbour

EXT. HARBOUR - DAWN

Pink sky over still water.

WIDE ON THE QUAY

MARA comes down the stone steps.

CLOSE ON THE LETTER

MARA
You kept the boat.

INT. LIGHTHOUSE - NIGHT

The lamp turns.

ANGLE ON THE KEEPER

EXT. LIGHTHOUSE KEEPER'S HOUSE GARDEN - DAY

Washing on the line.
`

function startPy(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(PY, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let err = ''
    child.stderr.on('data', d => { err += d })
    child.stdout.once('data', d => { try { resolve({ child, port: JSON.parse(String(d)).port }) } catch (e) { reject(new Error('backend: ' + d + err)) } })
    child.once('exit', code => reject(new Error('backend exited ' + code + ': ' + err)))
  })
}
const request = (port, method, p, body) => new Promise((resolve, reject) => {
  const raw = body === undefined ? '' : JSON.stringify(body)
  const rq = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(raw) } }, res => {
    let out = ''; res.on('data', d => { out += d }); res.on('end', () => { try { resolve(JSON.parse(out)) } catch (e) { reject(e) } })
  })
  rq.on('error', reject); rq.end(raw)
})

function W20_PLAN2() {
  const base = window.fakeRest
  window.__w20b = { calls: [], feed: [] }
  window.fakeRest = async (url, opts = {}) => {
    if (url === '/media/feed') return { items: JSON.parse(JSON.stringify(window.__w20b.feed)), sources: {} }
    if (url.startsWith('/projects/shot-plan/') || url.startsWith('/projects/elements/') || url.startsWith('/projects/previz/')) {
      const body = JSON.parse(JSON.stringify(opts.body || {}))
      window.__w20b.calls.push({ url, body })
      return (await window.__w20bPlan(url, body)).body
    }
    if (url === '/projects/image-producer/import') {
      const body = JSON.parse(JSON.stringify(opts.body || {}))
      window.__w20b.calls.push({ url, body: { ...body, data_b64: String(body.data_b64 || '').length } })
      const id = 'imgjob_' + 'f'.repeat(31) + String(window.__w20b.calls.length % 10)
      window.__w20b.feed.push({ kind: 'image', module: 'image', item_id: id, label: body.file_name || 'Previz', kept: false, prompt: '', width: 1280, height: 720, finished_at: Date.now() / 1000, tags: [] })
      window.__w20b.lastImport = { id, b64: body.data_b64 }
      return { schema: 'studio.image-producer-operation/1', kind: 'image_import_result', image_producer_job_id: id, state: 'published', width: 1280, height: 720 }
    }
    if (!url.startsWith('/projects/script/')) return base(url, opts)
    const body = JSON.parse(JSON.stringify(opts.body || {}))
    const out = await window.__w20bScript(url, body)
    if (out.status === 409) { const e = new Error('409: ' + JSON.stringify(out.body)); e.statusCode = 409; e.body = out.body; throw e }
    return out.body
  }
}

function harness(PL, at) {
  const page = PL.page
  const SS = '[data-slot="script"] '
  const until = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false)
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))
  const settled = () => page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => null))).then(() => true))
  const fix = frameData()
  let n = 0, sb = null, pb = null
  const start = async () => {
    const scr = fs.mkdtempSync(path.join(process.env.TMPDIR || require('os').tmpdir(), 'w20-plan2-'))
    sb = await startPy([path.join(ROOT, 'checks', 'lib', 'script-backend.py'), path.join(ROOT, 'backend', 'film-suite'), path.join(scr, 'exports')])
    pb = await startPy([path.join(ROOT, 'checks', 'lib', 'plan-backend.py'), path.join(ROOT, 'backend', 'film-suite')])
    // A page keeps the FIRST exposeFunction of a name; route through the current harness's stand-ins (PL.__w20b) so a
    // second harness (W20Plan2B after W20Plan2) never talks to the first one's stopped processes.
    PL.__w20b = { sb, pb }
    if (!PL.__w20bExposed) {
      PL.__w20bExposed = true
      await page.exposeFunction('__w20bScript', (url, body) => request(PL.__w20b.sb.port, 'POST', '/call', { url, body }))
      await page.exposeFunction('__w20bPlan', (url, body) => request(PL.__w20b.pb.port, 'POST', '/call', { url, body }))
    }
  }
  const script = (url, body) => request(sb.port, 'POST', '/call', { url, body }).then(r => r.body)
  const plan = (url, body) => request(pb.port, 'POST', '/call', { url, body }).then(r => r.body)
  const doc = what => request(pb.port, 'GET', what || '/doc')
  const mount = async (size, { fountain = SCRIPT, feed = () => [], seed = true, elements = true } = {}) => {
    const PROJECT = { project_id: 'prj_' + (['1', '2', '3', '4', '5', '6', '7'][n++ % 7]).repeat(32), name: 'Harbour', revision: 1 }
    await request(sb.port, 'POST', '/reset', { project_id: PROJECT.project_id, fountain })
    const real = await script('/projects/script/read', { view: 'structured' })
    await request(pb.port, 'POST', '/reset', elements ? { derived: real.derived, references: [] } : {})
    await setSize(PL, size)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'script' })
    PL.shootLive = false
    PL.pushEvents = true
    await PL.install('full', { before: [seedScript(fix), FRAME_FAKE, W20_PLAN2] })
    await page.evaluate(f => { window.__w20b.feed = f }, feed(real.derived.shots))
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 7200 + Math.floor(Math.random() * 1000) }) }, PROJECT)
    await until(s => Boolean(document.querySelector(s + '[data-testid="script-page"] .cm-content .cm-line')), SS, 12000)
    await until(() => { const b = window.__fm && window.__fm.bridge.states; const l = b && b[b.length - 1]; return Boolean(l && l.script && l.script.state === 'ready') }, null)
    await frames()
    return { PROJECT, real, shots: real.derived.shots }
  }
  const emitScript = async () => { const ev = await request(sb.port, 'GET', '/events'); await page.evaluate(list => { for (const e of list) window.__emit('script.changed', e) }, ev) }
  const view = async v => { await page.click(SS + `[data-testid="script-view-${v}"]`); return until(([s, v]) => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return Boolean(l && l.script && l.script.view === v) }, [SS, v]) }
  const openInspector = async () => {
    const shown = await page.evaluate(s => { const i = document.querySelector(s + '[data-testid="script-inspector"]'); return Boolean(i && i.getClientRects().length && i.getBoundingClientRect().width > 100) }, SS)
    if (!shown) await page.click(SS + '[data-testid="script-show-scene"]')
    return until(s => { const i = document.querySelector(s + '[data-testid="script-inspector"]'); return Boolean(i && i.getClientRects().length && i.getBoundingClientRect().width > 100) }, SS)
  }
  const stop = () => { if (sb) sb.child.kill(); if (pb) pb.child.kill() }
  const raw = (method, p, body) => request(pb.port, method, p, body) // lane w20-plan2 Part B: the stand-in's own doors
  return { page, SS, until, frames, settled, start, mount, script, plan, doc, emitScript, view, openInspector, stop, at, raw }
}

const SIZES = [{ tag: '1600', w: 1600, h: 1000, frame: null }, { tag: '496', w: 496, h: 790, frame: { w: 496, h: 790 } }]

module.exports = PL => async () => {
  const H = harness(PL, 'W20Plan2')
  const { page, SS, until, frames, settled, at } = H
  const pushBefore = PL.pushEvents
  await H.start()
  try {
    for (const size of SIZES) {
      // ---- A1: Board heads, the add tile, an empty scene; with the Hermes line showing (it hid scene 1's head).
      const { shots, real } = await H.mount(size)
      const sid1 = shots[0].scene
      const r0 = await H.script('/projects/script/read', { view: 'structured' })
      await H.script('/projects/script/scene/write', { by: 'hermes', scene: sid1, text: r0.state.scenes[sid1].text + '\n\nINSERT THE ROPE', expected_revision: r0.revision })
      await H.emitScript()
      const line = await until(s => Boolean(document.querySelector(s + '[data-testid="script-hermes"]')), SS, 6000)
      await H.view('board')
      await until(s => document.querySelectorAll(s + '[data-testid="plan-scene"]').length === 3 && document.querySelectorAll(s + '[data-testid="plan-scene"]:first-child [data-testid="plan-card"]').length === 3, SS)
      for (const mode of ['dark', 'light']) {
        await theme(page, mode); await settled(); await frames()
        const g = await page.evaluate(s => {
          const hd = document.querySelector(s + '[data-testid="script-hermes"]'), hb = hd ? hd.getBoundingClientRect() : null
          const board = document.querySelector(s + '[data-testid="plan-board"]')
          board.scrollTop = 0
          const out = [...document.querySelectorAll(s + '[data-testid="plan-scene"]')].map(sc => {
            const h = sc.querySelector('.fpl-scene-h')
            if (sc !== sc.parentElement.firstElementChild) h.scrollIntoView({ block: 'center' })
            const r = h.getBoundingClientRect()
            const hit = document.elementFromPoint(r.left + 8, r.top + r.height / 2)
            const grid = sc.querySelector('[data-testid="plan-grid"]'), kids = [...grid.children]
            const add = sc.querySelectorAll('[data-testid="plan-add-shot"]'), last = kids[kids.length - 1]
            const card = sc.querySelector('[data-testid="plan-card-frame"]'), af = sc.querySelector('[data-testid="plan-add-frame"]')
            const ar = af ? af.getBoundingClientRect() : null, cr = card ? card.getBoundingClientRect() : null
            return { n: (h.querySelector('.fpl-scene-n') || {}).textContent, t: (h.querySelector('.fpl-scene-t') || {}).textContent, h: Math.round(r.height), top: Math.round(r.top), below: hb ? r.top >= hb.bottom - 0.5 : true, visible: Boolean(hit && h.contains(hit)),
              adds: add.length, addLast: last && last.dataset.testid === 'plan-add-shot', text: sc.textContent, cards: sc.querySelectorAll('[data-testid="plan-card"]').length,
              addW: ar && Math.round(ar.width), addH: ar && Math.round(ar.height), cardW: cr && Math.round(cr.width), dashed: af ? getComputedStyle(af).borderTopStyle === 'dashed' : null, kids: kids.length }
          })
          board.scrollTop = 0
          return out
        }, SS)
        const [a, b, c] = g
        PL.step(line && g.length === 3 && g.every(x => x.n && x.t && x.visible && x.below && x.h === g[0].h && x.adds === 1 && x.addLast && !x.dashed && Math.abs(x.addW / x.addH - 16 / 9) < 0.05) &&
          a.cards === 3 && a.addW === a.cardW && b.addW === b.cardW && c.cards === 0 && c.kids === 1 && !/\b0 shots\b/.test(c.text) && !/\b0 shots\b/.test(a.text + b.text) && /3 shots/.test(a.text),
          `${at} A1 ${size.tag} ${mode}: every scene the same head, visible below the Hermes line (scene 1 too); one card-shaped add tile last in each grid; the empty scene = head + tile, no "0 shots" ${JSON.stringify(g.map(x => ({ ...x, text: x.text.slice(0, 60) })))}`)
        // A5: the Board hides the Write-only element field (Scene heading); Write shows it.
        const el = await page.evaluate(s => Boolean(document.querySelector(s + '[data-testid="script-element"]')), SS)
        PL.step(!el, `${at} A5 ${size.tag} ${mode}: the Board's bar has no element field ("Scene heading" acts on the sheet only)`)
      }
      await PL.shot(`w20-plan2-A1-board-${size.tag}-light`)
      await theme(page, 'dark'); await settled(); await frames()
      await PL.shot(`w20-plan2-A1-board-${size.tag}-dark`)
      await H.view('write')
      const elW = await until(s => Boolean(document.querySelector(s + '[data-testid="script-element"]')), SS)
      PL.step(elW, `${at} A5 ${size.tag}: Write shows the element field again`)
      // ---- A4: the Write inspector's shots: an empty shot is the calm solid tile with the picture glyph, never dashed.
      await page.evaluate(s => { const p = document.querySelector(s + '[data-testid="script-page"] .cm-content .cm-line'); if (p) p.scrollIntoView() }, SS)
      const ins = await H.openInspector()
      await until(s => document.querySelectorAll(s + '[data-testid="script-insp-shot-frame"]').length >= 2, SS)
      for (const mode of ['dark', 'light']) {
        await theme(page, mode); await settled(); await frames()
        const f = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="script-insp-shot-frame"]')].map(e => { const cs = getComputedStyle(e); return { dashed: [cs.borderTopStyle, cs.borderLeftStyle].includes('dashed'), bg: cs.backgroundColor, glyph: Boolean(e.querySelector('svg')), img: Boolean(e.querySelector('img')), w: Math.round(e.getBoundingClientRect().width) } }), SS)
        PL.step(ins && f.length >= 2 && f.every(x => !x.dashed && !/rgba\(0, 0, 0, 0\)|transparent/.test(x.bg) && (x.img || x.glyph) && x.w === 48), `${at} A4 ${size.tag} ${mode}: the Write inspector's shots without a picture are the calm solid tile with the picture glyph (never dashed) ${JSON.stringify(f)}`)
      }
      await PL.shot(`w20-plan2-A4-write-insp-${size.tag}-light`)
      await theme(page, 'dark'); await settled(); await frames()
      await PL.shot(`w20-plan2-A4-write-insp-${size.tag}-dark`)
      // ---- A2: Elements on the Board with nothing selected.
      await H.view('board')
      await H.openInspector()
      const listed = await until(s => document.querySelectorAll(s + '[data-testid="plan-element"]').length >= 4, SS)
      const geoEls = () => page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="plan-element"]')].map(e => { const nm = e.querySelector('.fpl-el-n'); const r = e.getBoundingClientRect(), ins = document.querySelector(s + '[data-testid="script-inspector"]').getBoundingClientRect(); return { key: e.dataset.key, name: nm.textContent, clipped: nm.scrollWidth > nm.clientWidth, menu: e.querySelectorAll('[data-testid="plan-element-version"]').length, text: e.textContent, inside: r.right <= ins.right + 0.5 && r.left >= ins.left - 0.5 } }), SS)
      for (const mode of ['dark', 'light']) {
        await theme(page, mode); await settled(); await frames()
        const e0 = await geoEls()
        const add = await page.evaluate(s => { const sel = document.querySelector(s + '[data-testid="plan-add-element"]'); return sel ? [...sel.options].map(o => o.textContent) : null }, SS)
        PL.step(listed && e0.length >= 4 && e0.every(x => x.menu === 0 && !/Version 1|· 0/.test(x.text) && x.inside) && (size.tag !== '1600' || e0.every(x => !x.clipped)) && e0.some(x => x.name.length >= 20) &&
          JSON.stringify(add) === JSON.stringify(['+ Element', 'Character', 'Place', 'Prop']),
          `${at} A2 ${size.tag} ${mode}: one-version elements show no version menu (no "Version 1 · 0"), names whole${size.tag === '1600' ? ' at 1600' : ''} (the longest ${Math.max(...e0.map(x => x.name.length))} chars), rows inside the inspector; one add menu Character / Place / Prop ${JSON.stringify({ e0, add })}`)
      }
      if (size.tag === '1600') {
        // One add control for all three kinds; a new version shows the menu.
        // Changed by SCR-095 (reads never write, Elements included): the listed elements are the
        // read's projection, not stored yet (stricter: the stored document is still empty); the first add stores them
        // once together with the new element.
        const before = await page.evaluate(s => document.querySelectorAll(s + '[data-testid="plan-element"]').length, SS)
        const unsaved = await H.doc('/elements')
        await page.selectOption(SS + '[data-testid="plan-add-element"]', 'character')
        await until(([s, n]) => document.querySelectorAll(s + '[data-testid="plan-element"]').length === n + 1, [SS, before])
        await page.selectOption(SS + '[data-testid="plan-add-element"]', 'prop')
        await until(([s, n]) => document.querySelectorAll(s + '[data-testid="plan-element"]').length === n + 2, [SS, before])
        const d1 = await H.doc('/elements')
        await page.hover(SS + '[data-testid="plan-element"][data-key="mara"]')
        await page.click(SS + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-element-add-version"]')
        const menu = await until(s => document.querySelectorAll(s + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-element-version"] option').length === 3, SS)
        const d2 = await H.doc('/elements')
        PL.step(unsaved.revision === 0 && unsaved.elements.length === 0 && before >= 4 && d1.elements.length === before + 2 && d1.elements.some(e => e.kind === 'character' && /^CHARACTER \d/.test(e.name)) && d1.elements.some(e => e.kind === 'prop') && menu && d2.elements.find(e => e.key === 'mara').versions.length === 2,
          `${at} A2 1600: "+ Element" adds a Character and a Prop; "+" on MARA's row adds version 2 and only then the version menu shows ${JSON.stringify(d1.elements.map(e => [e.key, e.kind]))}`)
      }
      await PL.shot(`w20-plan2-A2-elements-${size.tag}-dark`)
      // ---- A3: the Shot tab: the role menu reads in full; Framing; the title is editable.
      const PIC = 'imgjob_' + 'c'.repeat(32)
      await page.evaluate(p => { window.__w20b.feed = [{ kind: 'image', module: 'image', item_id: p, label: 'letter', kept: true, kept_name: 'letter', prompt: 'letter', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }] }, PIC)
      const d0 = await H.doc()
      await H.plan('/projects/shot-plan/write', { expected_revision: d0.revision, changes: [{ shot: shots[1].id, pictures: [{ item: PIC, role: 'storyboard' }] }] })
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && c.dataset.picture) }, [SS, shots[1].id])
      // At 496 the inspector is a drawer over the board: the hand hides it, picks the card, and the drawer comes back with Shot.
      if (size.tag === '496') { await page.click(SS + '[data-testid="script-inspector-hide"]'); await until(s => { const i = document.querySelector(s + '[data-testid="script-inspector"]'); return !(i && i.getClientRects().length && i.getBoundingClientRect().width > 100) }, SS) }
      await page.click(SS + `[data-testid="plan-card"][data-shot="${shots[1].id}"]`)
      await until(([s, id]) => Boolean(document.querySelector(s + `[data-testid="plan-shot-tab"][data-shot="${id}"] [data-testid="plan-picture-role"]`)), [SS, shots[1].id])
      for (const mode of ['dark', 'light']) {
        await theme(page, mode); await settled(); await frames()
        const v = await page.evaluate(s => {
          const root = document.querySelector(s + '[data-testid="plan-shot-tab"]')
          const sel = root.querySelector('[data-testid="plan-picture-role"]'), cs = getComputedStyle(sel)
          const ctx = document.createElement('canvas').getContext('2d'); ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
          const room = sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
          const widest = Math.max(...[...sel.options].map(o => ctx.measureText(o.textContent).width))
          const rows = [...root.querySelectorAll('.fw-prow > .fw-lbl')].map(e => e.textContent)
          const framing = [...root.querySelectorAll('[data-testid="plan-type"] option')].map(o => o.textContent)
          const title = root.querySelector('[data-testid="plan-shot-title"]')
          return { role: sel.options[sel.selectedIndex].textContent, room: Math.round(room), widest: Math.round(widest), rows, framing, title: title ? { tag: title.tagName, value: title.value } : null }
        }, SS)
        PL.step(v.role === 'Storyboard' && v.widest <= v.room && v.rows.includes('Framing') && !v.rows.includes('Type') &&
          JSON.stringify(v.framing) === JSON.stringify(['—', 'Single', 'Two shot', 'Over the shoulder', 'POV', 'Insert', 'Cutaway', 'Group']) && v.title && v.title.tag === 'INPUT' && v.title.value === shots[1].text,
          `${at} A3 ${size.tag} ${mode}: the role menu reads in full (widest option ${v.widest} px in ${v.room} px), "Framing" with Single · Two shot · Over the shoulder · POV · Insert · Cutaway · Group, the title is a field ${JSON.stringify(v)}`)
      }
      if (size.tag === '1600') {
        // Edit the title: the Shot line changes in the script, the shot keeps its id, the card follows; a non-Shot text is refused.
        await page.fill(SS + '[data-testid="plan-shot-title"]', 'close on the torn letter')
        await page.press(SS + '[data-testid="plan-shot-title"]', 'Enter')
        const changed = await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"] .fpl-l2`); return Boolean(c && /torn letter/i.test(c.textContent)) }, [SS, shots[1].id], 10000)
        const r1 = await H.script('/projects/script/read', { view: 'structured' })
        const s1 = r1.derived.shots.find(s => s.id === shots[1].id)
        await page.fill(SS + '[data-testid="plan-shot-title"]', 'she reads it.')
        await page.press(SS + '[data-testid="plan-shot-title"]', 'Enter')
        const refused = await until(s => { const t = document.querySelector(s + '[data-testid="plan-shot-title"]'); return Boolean(t && t.getAttribute('aria-invalid') === 'true') }, SS)
        const r2 = await H.script('/projects/script/read', { view: 'structured' })
        PL.step(changed && s1 && s1.text === 'CLOSE ON THE TORN LETTER' && r2.revision === r1.revision && r2.derived.shots.find(s => s.id === shots[1].id).text === 'CLOSE ON THE TORN LETTER' && refused,
          `${at} A3 1600: the title edits the Shot line (script: ${s1 && s1.text}, same id ${shots[1].id}), the card follows; "she reads it." is refused (no write, revision ${r1.revision} -> ${r2.revision})`)
      }
      await PL.shot(`w20-plan2-A3-shot-${size.tag}-dark`)
      await theme(page, 'light'); await settled(); await frames()
      await PL.shot(`w20-plan2-A3-shot-${size.tag}-light`)
      await theme(page, 'dark')
    }
  } finally {
    PL.pushEvents = pushBefore
    H.stop()
  }
}
module.exports.harness = harness
module.exports.W20_PLAN2 = W20_PLAN2
module.exports.SCRIPT = SCRIPT
