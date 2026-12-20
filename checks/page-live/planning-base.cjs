'use strict'
// Film Suite page-live section W20Plan (lane w20-plan; run alone with --only W20Plan). Planning layer base on the Script
// page against the REAL script modules (checks/lib/script-backend.py) and the REAL shot-record rules
// (checks/lib/plan-backend.py over dashboard/planning/shot_plan.py). References: planning board round 2 (variant A,
// panels 1, 2, 3, 4/5/10), DESIGN.md "Planning layer (Script views)"; StudioBinder shot list + storyboard, ShotDeck terms.
// Item 3: the shot list beside the page shows picture, number and the size code from the shot record; an empty shot is a
//   calm solid tile (never dashed).
// Item 4: the Board view: Write | Board in the bar; grids fill the width and reflow; + Shot per scene; drop a Media
//   picture on a card; drag a card to reorder; Hermes' script_view and the published script.view / script.shot.
// Item 5: shot details (tab Shot): Size (MCS = Medium Close Shot, Full Shot), Type, Angle, Movement, Equipment (Drone),
//   Lens 18-135 + Custom mm, Duration, Notes; the picture shows once; values land in the record and on the card.
// Item 6: elements (characters, places, props) with versions: calm portraits, pick through the Media column (Cut's pick),
//   + Prop, New version, a shot picks an element's version.
// No fixed waits: every step waits for a DOM state, the published bridge state, the end of animations or two frames.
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

Pink sky over still water. A red fishing boat sits at the quay.

WIDE ON THE QUAY

MARA comes down the stone steps, a letter in her hand.

CLOSE ON THE LETTER

MARA
You kept the boat.

INT. LIGHTHOUSE - NIGHT

The lamp turns.

ANGLE ON THE KEEPER

INSERT THE SWITCH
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

function W20_PLAN() {
  const base = window.fakeRest
  window.__w20 = { calls: [], feed: [] }
  window.fakeRest = async (url, opts = {}) => {
    if (url === '/media/feed') return { items: JSON.parse(JSON.stringify(window.__w20.feed)), sources: {} }
    if (url.startsWith('/projects/shot-plan/') || url.startsWith('/projects/elements/')) {
      const body = JSON.parse(JSON.stringify(opts.body || {}))
      const call = { url, body }
      window.__w20.calls.push(call)
      const out = (await window.__w20Plan(url, body)).body
      call.answer = JSON.parse(JSON.stringify(out)) // what the page was told (a refusal must reach the artist)
      return out
    }
    if (!url.startsWith('/projects/script/')) return base(url, opts)
    const body = JSON.parse(JSON.stringify(opts.body || {}))
    const out = await window.__w20Script(url, body)
    if (out.status === 409) { const e = new Error('409: ' + JSON.stringify(out.body)); e.statusCode = 409; e.body = out.body; throw e }
    return out.body
  }
}

module.exports = PL => async () => {
  const page = PL.page
  const at = 'W20Plan'
  const SS = '[data-slot="script"] '
  const scr = fs.mkdtempSync(path.join(process.env.TMPDIR || require('os').tmpdir(), 'w20-plan-'))
  const sb = await startPy([path.join(ROOT, 'checks', 'lib', 'script-backend.py'), path.join(ROOT, 'backend', 'film-suite'), path.join(scr, 'exports')])
  const pb = await startPy([path.join(ROOT, 'checks', 'lib', 'plan-backend.py'), path.join(ROOT, 'backend', 'film-suite')])
  await page.exposeFunction('__w20Script', (url, body) => request(sb.port, 'POST', '/call', { url, body })).catch(() => {})
  await page.exposeFunction('__w20Plan', (url, body) => request(pb.port, 'POST', '/call', { url, body })).catch(() => {})
  const until = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false)
  const frames = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))
  const settled = () => page.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished.catch(() => null))).then(() => true))
  const pushBefore = PL.pushEvents
  const fix = frameData()
  const PIC = 'imgjob_' + 'c'.repeat(32)
  let n = 0
  // keep: the project mounted before (its script and shot record stay; the page opens it again, as after a restart)
  const mount = async (size, feed, keep) => {
    const PROJECT = keep || { project_id: 'prj_' + (['8', '9', 'a', 'b', 'e', 'f'][n++ % 6]).repeat(32), name: 'Harbour', revision: 1 }
    if (!keep) await request(sb.port, 'POST', '/reset', { project_id: PROJECT.project_id, fountain: SCRIPT })
    const real = (await request(sb.port, 'POST', '/call', { url: '/projects/script/read', body: { view: 'structured' } })).body
    await setSize(PL, size)
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'script' })
    PL.shootLive = false
    PL.pushEvents = true
    await PL.install('full', { before: [seedScript(fix), FRAME_FAKE, W20_PLAN] })
    await page.evaluate(f => { window.__w20.feed = f }, feed(real.derived.shots))
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 5200 + Math.floor(Math.random() * 1000) }) }, PROJECT)
    await until(s => Boolean(document.querySelector(s + '[data-testid="script-page"] .cm-content .cm-line')), SS, 12000)
    await until(() => { const b = window.__fm && window.__fm.bridge.states; const l = b && b[b.length - 1]; return Boolean(l && l.script && l.script.state === 'ready') }, null)
    await frames()
    return { PROJECT, shots: real.derived.shots }
  }
  try {
    // ---- Item 3: the shot list beside the page (board panel 1): picture, number, size code; calm empty tile.
    for (const size of [{ tag: '1600', w: 1600, h: 1000, frame: null }, { tag: '496', w: 496, h: 790, frame: { w: 496, h: 790 } }]) {
      // The record: 1.1 WIDE ON THE QUAY = WS, 1.2 CLOSE ON THE LETTER = MCS with the picture; others unset.
      await request(pb.port, 'POST', '/reset', {})
      const { shots } = await mount(size, s => [{ kind: 'image', module: 'image', item_id: PIC, label: 'letter', kept: true, kept_name: 'letter', prompt: 'letter', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }])
      const w = await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/write', body: { expected_revision: 0, changes: [{ shot: shots[0].id, details: { size: 'WS' } }, { shot: shots[1].id, details: { size: 'MCS', move: 'dolly_in' }, pictures: [{ item: PIC }] }] } })
      // The page reads the record on media.changed (what the route announces after a write).
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      const shown = await until(([s, id]) => { const e = document.querySelector(s + `[data-testid="script-shot"][data-shot="${id}"]`); return Boolean(e && e.dataset.picture && e.querySelector('[data-testid="script-shot-size"]')) }, [SS, shots[1].id], 8000)
      for (const mode of ['dark', 'light']) {
        await theme(page, mode); await settled(); await frames()
        const m = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="script-shot"]')].map(e => {
          const f = e.querySelector('.fss2-shot-frame'), cs = getComputedStyle(f), sz = e.querySelector('[data-testid="script-shot-size"]')
          return { id: e.dataset.shot, pic: e.dataset.picture || null, size: sz ? sz.textContent : null, sizeShown: Boolean(sz && sz.getClientRects().length && getComputedStyle(sz).display !== 'none'), num: (e.querySelector('.fss2-shot-num') || {}).textContent, dashed: cs.borderTopStyle === 'dashed', fill: cs.backgroundColor, text: e.textContent.replace(/\s+/g, ' ').trim() }
        }), SS)
        const byId = Object.fromEntries(m.map(x => [x.id, x]))
        const a = byId[shots[0].id], b = byId[shots[1].id], empty = m.filter(x => !x.pic)
        const wide = size.tag === '1600'
        PL.step(Boolean(w.body && w.body.ok) && shown && a && b && b.pic === PIC && b.size === 'MCS' && a.size === 'WS' && !m.some(x => /Dolly/.test(x.text)) &&
          (!wide || (a.sizeShown && b.sizeShown)) && empty.length >= 2 && empty.every(x => !x.dashed && !/rgba\(0, 0, 0, 0\)|transparent/.test(x.fill)),
          `${at} item 3 ${size.tag} ${mode}: shot list = picture (record's first), number, size code from the record (no movement); empty shots a solid tile, never dashed ${JSON.stringify(m)}`)
        // w33-design GEM-210: the shot record's picture (no shot:<id> tag) is the one source for margin, inspector Shots list
        // and scene strip; a compact margin entry is a square >= 24 px thumbnail, never a squeezed sliver.
        const src = await page.evaluate(([s, id]) => {
          const ins = document.querySelector(s + `[data-testid="script-insp-shot"][data-shot="${id}"]`)
          const strip = [...document.querySelectorAll(s + '[data-testid="script-strip-cell"]')].map(c => c.querySelector('img')).filter(Boolean).length
          const thumbs = [...document.querySelectorAll(s + '[data-testid="script-shot"][data-picture] .fss2-shot-frame')].map(f => { const r = f.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })
          return { insp: ins ? ins.dataset.picture || null : 'none', strip, thumbs }
        }, [SS, shots[1].id])
        PL.step((src.insp === PIC || src.insp === 'none') && src.strip >= 1 && src.thumbs.length >= 1 && src.thumbs.every(([w, h]) => w >= 24 && h >= 24),
          `${at} GEM-210 ${size.tag} ${mode}: the record's picture shows in the inspector Shots list and the scene strip as in the margin; margin thumbnails are >= 24x24 ${JSON.stringify(src)}`)
      }
      await PL.shot(`w20-plan-item3-${size.tag}-dark`)
    }
    // ---- Item 4: the Board view (board panel 2): Write | Board in the bar; per scene a grid that fills the width and
    // reflows; "+ Shot" per scene appends a Shot line; a Media picture dropped on a card joins the shot; a card dragged onto
    // another reorders (the record's board order); Hermes switches the view with script_view and reads script.view.
    const agent = (a, payload) => page.evaluate(async ([a, p]) => {
      const B = window.__fm.bridge
      const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
      const now = Date.now() / 1000
      B.pending.push({ schema: 'studio.suite-ui-action/1', action_id: id, window_id: B.window, action: a, payload: p, created_at: now, expires_at: now + 30 })
      window.__emit('bridge.action', { surface: 'suite', window_id: B.window, action_id: id })
      return new Promise(resolve => { const tick = () => { const k = B.acks.find(x => x.action_id === id); if (k) resolve(k.ack); else requestAnimationFrame(tick) }; tick() })
    }, [a, payload])
    const lastScript = () => page.evaluate(() => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return l && l.script ? { view: l.script.view, shot: l.script.shot } : null })
    const boardGeom = () => page.evaluate(s => {
      const b = document.querySelector(s + '[data-testid="plan-board"]'); if (!b) return null
      const br = b.getBoundingClientRect()
      const grids = [...b.querySelectorAll('[data-testid="plan-grid"]')].map(g => {
        const cards = [...g.querySelectorAll('[data-testid="plan-card"]')].map(c => { const f = c.querySelector('[data-testid="plan-card-frame"]').getBoundingClientRect(); return { l: Math.round(f.left), t: Math.round(f.top), w: Math.round(f.width), h: Math.round(f.height), r: getComputedStyle(c.querySelector('[data-testid="plan-card-frame"]')).borderTopLeftRadius, dashed: getComputedStyle(c.querySelector('[data-testid="plan-card-frame"]')).borderTopStyle === 'dashed' } })
        const gr = g.getBoundingClientRect(), last = cards.length ? Math.max(...cards.map(c => c.l + c.w)) : 0
        // The tracks (auto-fill) as laid out: the columns span the grid's width (tracks + gaps = width), so the grid fills
        // the width whatever the card count; cols = the track count.
        const cs = getComputedStyle(g), tracks = cs.gridTemplateColumns.split(' ').map(parseFloat).filter(Number.isFinite), gap = parseFloat(cs.columnGap) || 0
        const span = tracks.reduce((a, b) => a + b, 0) + gap * Math.max(0, tracks.length - 1)
        return { w: Math.round(gr.width), cols: tracks.length, cards, rightGap: Math.round(gr.width - span), lastRight: Math.round(gr.right - last) }
      })
      const desk = document.querySelector(s + '.fss2-desk')
      return { w: Math.round(br.width), hscroll: b.scrollWidth > b.clientWidth + 1, page: document.scrollingElement.scrollWidth > document.scrollingElement.clientWidth + 1, deskHidden: Boolean(desk && desk.hidden), grids, adds: b.querySelectorAll('[data-testid="plan-add-shot"]').length, scenes: b.querySelectorAll('[data-testid="plan-scene"]').length }
    }, SS)
    for (const size of [{ tag: '1600', w: 1600, h: 1000, frame: null }, { tag: '1024', w: 1024, h: 900, frame: { w: 1024, h: 900 } }, { tag: '496', w: 496, h: 790, frame: { w: 496, h: 790 } }]) {
      await request(pb.port, 'POST', '/reset', {})
      const { shots } = await mount(size, () => [{ kind: 'image', module: 'image', item_id: PIC, label: 'letter', kept: true, kept_name: 'letter', prompt: 'letter', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }])
      await page.click(SS + '[data-testid="script-view-board"]')
      const on = await until(s => Boolean(document.querySelector(s + '[data-testid="plan-board"] [data-testid="plan-card"]')), SS)
      await settled(); await frames()
      const g = await boardGeom()
      const pub = await until(() => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return Boolean(l && l.script && l.script.view === 'board') }, null)
      // Fill: the grid's last column ends within one gap (12 px) + rounding of the grid's right edge; every frame 16:9, radius 0, not dashed.
      PL.step(on && pub && g && g.deskHidden && !g.hscroll && !g.page && g.scenes === 2 && g.adds === 2 && g.grids.every(x => x.cards.every(c => Math.abs(c.w / c.h - 16 / 9) < 0.03 && c.r === '0px' && !c.dashed && c.w >= 150) && x.rightGap <= 1),
        `${at} item 4 ${size.tag}: Board = per-scene grids filling the width (no gap at the right), 16:9 radius-0 tiles, one + Shot per scene, no horizontal scroll, script.view board published ${JSON.stringify({ on, pub, w: g && g.w, grids: g && g.grids.map(x => ({ w: x.w, cols: x.cols, n: x.cards.length, rightGap: x.rightGap, c0: x.cards[0] })), hscroll: g && g.hscroll, page: g && g.page, adds: g && g.adds })}`)
      if (size.tag === '1600') {
        // Reflow: the same grid at a narrower container has fewer columns per row and still fills.
        const cols1600 = g.grids[0].cols
        // + Shot in scene 1: one more card in that grid (the script got a Shot line), the new shot selected.
        const before = g.grids[0].cards.length
        await page.click(SS + '[data-testid="plan-scene"]:first-child [data-testid="plan-add-shot"]')
        const added = await until(([s, n]) => document.querySelectorAll(s + '[data-testid="plan-scene"]:first-child [data-testid="plan-card"]').length === n + 1, [SS, before], 10000)
        const read = (await request(sb.port, 'POST', '/call', { url: '/projects/script/read', body: { view: 'structured' } })).body
        const sel = await until(() => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return Boolean(l && l.script && /^sh-/.test(l.script.shot || '')) }, null)
        PL.step(added && read.derived.shots.filter(s => s.scene === shots[0].scene).length === before + 1 && sel, `${at} item 4 1600: + Shot appends a Shot line to the scene (script read ${read.derived.shots.length} shots), its card appears and is selected (script.shot published)`)
        // Drop the Media picture on card 1.1 (the Media column's own drag payload).
        await page.evaluate(([s, id, pic]) => {
          const card = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`)
          const dt = new DataTransfer(); dt.setData('application/x-fsh-bin', JSON.stringify({ id: pic, kind: 'image', label: 'letter' }))
          for (const type of ['dragenter', 'dragover', 'drop']) card.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
        }, [SS, shots[0].id, PIC])
        const dropped = await until(([s, id, pic]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && c.dataset.picture === pic) }, [SS, shots[0].id, PIC])
        const doc1 = await request(pb.port, 'GET', '/doc')
        PL.step(dropped && doc1.shots[shots[0].id] && doc1.shots[shots[0].id].pictures[0].item === PIC, `${at} item 4 1600: a Media picture dropped on card 1.1 joins the shot record (pictures ${JSON.stringify(doc1.shots[shots[0].id] && doc1.shots[shots[0].id].pictures)}) and shows on the card`)
        // Reorder: drag card 1.2 onto 1.1 -> the scene's board order is [1.2, 1.1, ...]; the cards follow; the script is unchanged.
        await page.evaluate(([s, from, to]) => {
          const a = document.querySelector(s + `[data-testid="plan-card"][data-shot="${from}"]`), b = document.querySelector(s + `[data-testid="plan-card"][data-shot="${to}"]`)
          const dt = new DataTransfer(); a.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }))
          for (const type of ['dragenter', 'dragover', 'drop']) b.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
        }, [SS, shots[1].id, shots[0].id])
        const reordered = await until(([s, a, b]) => { const ids = [...document.querySelectorAll(s + '[data-testid="plan-scene"]:first-child [data-testid="plan-card"]')].map(c => c.dataset.shot); return ids[0] === a && ids[1] === b }, [SS, shots[1].id, shots[0].id])
        const doc2 = await request(pb.port, 'GET', '/doc')
        const read2 = (await request(sb.port, 'POST', '/call', { url: '/projects/script/read', body: { view: 'structured' } })).body
        PL.step(reordered && JSON.stringify((doc2.board_order[shots[0].scene] || []).slice(0, 2)) === JSON.stringify([shots[1].id, shots[0].id]) && read2.derived.shots[0].id === shots[0].id,
          `${at} item 4 1600: dragging card 1.2 onto 1.1 reorders the Board (record board_order ${JSON.stringify(doc2.board_order)}), the script's order stays`)
        await PL.shot('w20-plan-item4-board-1600-dark')
        // Reflow: 1100 px wide frame -> fewer columns, still filling.
        await setSize(PL, { tag: '1100', w: 1100, h: 900, frame: { w: 1100, h: 900 } }); await settled(); await frames()
        const g2 = await boardGeom()
        // Reflow: at each width the track count is what fits (auto-fill, min 176 px, 12 px gap) and the tracks fill the width.
        const fits = x => x.cols === Math.max(1, Math.floor((x.w + 12) / (176 + 12)))
        PL.step(g2 && g2.grids[0].w !== g.grids[0].w && g2.grids[0].cols !== cols1600 && fits(g.grids[0]) && fits(g2.grids[0]) && g2.grids.every(x => x.rightGap <= 1) && !g2.hscroll,
          `${at} item 4: the grid reflows with its width (${g.grids[0].w} px: ${cols1600} columns, ${g2 && g2.grids[0].w} px: ${g2 && g2.grids[0].cols}), each the count that fits, and still fills it`)
        // Hermes: script_view write -> the page shows Write, script.view write published.
        const ack = await agent('script_view', { view: 'write' })
        const back = await until(s => { const d = document.querySelector(s + '.fss2-desk'); return Boolean(d && !d.hidden && !document.querySelector(s + '[data-testid="plan-board"]')) }, SS)
        const st = await until(() => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return Boolean(l && l.script && l.script.view === 'write') }, null)
        // Changed by w20-plan2 (Previz stage 1): previz is a view now; an unknown view (grid) is the refused one, as strict.
        const bad = await agent('script_view', { view: 'grid' })
        PL.step(Boolean(ack && ack.ok) && back && st && bad && bad.ok === false, `${at} item 4: Hermes' script_view {view: write} shows Write and publishes script.view; grid is refused ${JSON.stringify({ ack, bad })}`)
      }
      if (size.tag === '496') await PL.shot('w20-plan-item4-board-496-dark')
    }
    // ---- Item 5: shot details (board panel 3) with the professional vocabulary; the board's known errors fixed.
    {
      await request(pb.port, 'POST', '/reset', {})
      const { shots } = await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, () => [{ kind: 'image', module: 'image', item_id: PIC, label: 'letter', kept: true, kept_name: 'letter', prompt: 'letter', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }])
      await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/write', body: { expected_revision: 0, changes: [{ shot: shots[1].id, pictures: [{ item: PIC, role: 'storyboard' }] }] } })
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      await page.click(SS + '[data-testid="script-view-board"]')
      await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && c.dataset.picture) }, [SS, shots[1].id])
      await page.click(SS + `[data-testid="plan-card"][data-shot="${shots[1].id}"]`)
      const tab = await until(([s, id]) => { const e = document.querySelector(s + `[data-testid="plan-shot-tab"][data-shot="${id}"]`); return Boolean(e) }, [SS, shots[1].id])
      const v = await page.evaluate(s => {
        const root = document.querySelector(s + '[data-testid="plan-shot-tab"]')
        const opts = f => [...root.querySelectorAll(`[data-testid="plan-${f}"] option`)].map(o => ({ v: o.value, t: o.textContent }))
        const rows = [...root.querySelectorAll('.fw-prow > .fw-lbl')].map(e => e.textContent)
        return { size: opts('size'), move: opts('move'), equipment: opts('equipment'), lens: opts('lens'), rows, headImgs: root.querySelectorAll('[data-testid="plan-shot-head"] img, [data-testid="plan-shot-head"] .fpl-frame').length, pics: root.querySelectorAll('[data-testid="plan-picture"]').length, selTab: (document.querySelector(s + '[role="tab"][aria-selected="true"]') || {}).textContent }
      }, SS)
      const sizes = v.size.map(o => o.t)
      // Changed by w20-plan2 (A3, owner review): the field "Type" reads "Framing"; same rows, same order, same strictness.
      PL.step(tab && v.selTab === 'Shot' && JSON.stringify(v.rows) === JSON.stringify(['Size', 'Framing', 'Angle', 'Movement', 'Equipment', 'Lens', 'Duration', 'Notes']) &&
        sizes.includes('MCS · Medium Close Shot') && sizes.includes('FS · Full Shot') && !sizes.some(x => /Cowboy/.test(x)) &&
        !v.move.some(o => /drone/i.test(o.v + o.t)) && v.equipment.some(o => o.v === 'drone' && o.t === 'Drone') &&
        JSON.stringify(v.lens.map(o => o.v)) === JSON.stringify(['', '18', '24', '35', '50', '85', '135', 'custom']) && v.headImgs === 0 && v.pics === 1,
        `${at} item 5: a clicked card opens tab Shot: Size·Type·Angle·Movement·Equipment·Lens·Duration·Notes; MCS = Medium Close Shot, Full Shot; Drone only under Equipment; lens 18-135 + Custom; the picture once (Pictures), none in the head ${JSON.stringify(v)}`)
      // Set Size MCS, Movement Dolly in, Lens custom 28 mm, Duration 4.5 -> the record, the card line and the shot list follow.
      const sel = async (f, val) => { await page.selectOption(SS + `[data-testid="plan-${f}"]`, val) }
      await sel('size', 'MCS')
      const gotSize = await until(() => window.__w20.calls.some(c => c.url === '/projects/shot-plan/write' && JSON.stringify(c.body.changes).includes('"MCS"')), null)
      await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"] [data-testid="plan-card-codes"]`); return Boolean(c && c.textContent === 'MCS') }, [SS, shots[1].id])
      await sel('move', 'dolly_in')
      await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"] [data-testid="plan-card-codes"]`); return Boolean(c && c.textContent === 'MCS · Dolly in') }, [SS, shots[1].id])
      await sel('lens', 'custom')
      await until(s => Boolean(document.querySelector(s + '[data-testid="plan-lens-mm"] input')), SS)
      await page.fill(SS + '[data-testid="plan-lens-mm"] input', '28')
      await until(() => window.__w20.calls.some(c => c.url === '/projects/shot-plan/write' && JSON.stringify(c.body.changes).includes('"lens":28')), null)
      await page.fill(SS + '[data-testid="plan-dur"] input', '4.5')
      await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"] [data-testid="plan-card-codes"]`); return Boolean(c && c.textContent === 'MCS · Dolly in · 4.5 s') }, [SS, shots[1].id])
      const doc = await request(pb.port, 'GET', '/doc')
      const det = doc.shots[shots[1].id].details
      const sec = await page.evaluate(s => ((document.querySelector(s + '[data-testid="plan-sec-details"] .fw-sec-sum') || document.querySelector(s + '[data-testid="plan-sec-details"]')) || {}).textContent || '', SS)
      PL.step(gotSize && det.size === 'MCS' && det.move === 'dolly_in' && det.lens === 28 && det.dur === 4.5, `${at} item 5: Size, Movement, a custom 28 mm lens and 4.5 s land in the shot record and the card reads "MCS · Dolly in · 4.5 s" ${JSON.stringify({ det, sec: sec.slice(0, 80) })}`)
      // Tafel 4 grammar on the Shot tab: one label column (68 px + 8), every control on one left edge and one right edge,
      // control heights 28; the bar's Write | Board shows which view is on (selected fill differs from its neighbour).
      const geo = await page.evaluate(s => {
        const rows = [...document.querySelectorAll(s + '[data-testid="plan-shot-tab"] .fpl-rows > .fw-prow')]
        const r = rows.map(row => { const l = row.querySelector('.fw-lbl').getBoundingClientRect(), el = row.querySelector('.fw-pctl').firstElementChild, c = el.getBoundingClientRect(); return { num: el.classList.contains('fw-num'), lab: Math.round(l.left), ctl: Math.round(c.left), right: Math.round(c.right), h: Math.round(c.height) } })
        const seg = [...document.querySelectorAll(s + '[data-testid="script-views"] button')].map(b => getComputedStyle(b).backgroundColor)
        return { r, seg }
      }, SS)
      // A number field keeps the block's own width (96 px, at the value edge: DESIGN.md Field), so it shares the right edge.
      const one = (k, rows = geo.r) => new Set(rows.map(x => x[k])).size === 1
      PL.step(geo.r.length === 8 && one('lab') && one('ctl', geo.r.filter(x => !x.num)) && one('right') && geo.r.slice(0, 7).every(x => x.h === 28) && geo.r[0].ctl - geo.r[0].lab === 76 && geo.seg[0] !== geo.seg[1],
        `${at} item 5: Shot tab rows on the inspector grammar (label 68 + 8, one left edge for menus and text, one right edge for all, controls 28 px); Write | Board selected differs from its neighbour ${JSON.stringify(geo)}`)
      // Hermes selects a shot: script_shot {shot} -> tab Shot of that shot, script.shot published.
      const ack = await agent('script_shot', { shot: shots[0].id })
      const t2 = await until(([s, id]) => Boolean(document.querySelector(s + `[data-testid="plan-shot-tab"][data-shot="${id}"]`)), [SS, shots[0].id])
      const pub = await until(id => { const b = window.__fm.bridge.states; const l = b[b.length - 1]; return Boolean(l && l.script && l.script.shot === id) }, shots[0].id)
      PL.step(Boolean(ack && ack.ok) && t2 && pub, `${at} item 5: Hermes' script_shot {shot} shows that shot's details and publishes script.shot ${JSON.stringify(ack)}`)
      for (const mode of ['dark', 'light']) { await theme(page, mode); await settled(); await frames(); await PL.shot(`w20-plan-item5-details-1600-${mode}`) }
    }
    // ---- SCR-095: a project from before has a Media mark shot:<id> (old
    // ShotMargin data) and a camera in the older shape. The page shows the marked picture on its card while the
    // read writes nothing (stored record and revision unchanged); the first explicit save on the page stores the mark and
    // the camera once, in one revision; a picture taken off then stays off when the project is opened again.
    {
      const feed = () => [{ kind: 'image', module: 'image', item_id: PIC, label: 'letter', kept: true, kept_name: 'letter', prompt: 'letter', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }]
      await request(pb.port, 'POST', '/reset', {})
      const { PROJECT, shots } = await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, feed)
      const [a, b] = [shots[0].id, shots[1].id]
      const OLD = { schema: 'studio.shot-plan/1', revision: 2, board_order: {}, shots: { [b]: { details: { size: 'WS' }, camera: { lens_mm: 35, height_m: 1.6 }, pictures: [], elements: [], joined: [] } } }
      await request(pb.port, 'POST', '/reset', { marked: { [a]: [PIC] }, doc: OLD })
      const reads = () => page.evaluate(() => window.__w20.calls.filter(c => c.url === '/projects/shot-plan/read').length)
      const r0 = await reads()
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      await page.click(SS + '[data-testid="script-view-board"]')
      const shownOld = await until(([s, id, pic]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && c.dataset.picture === pic) }, [SS, a, PIC])
      const answer = (await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/read', body: {} })).body
      const kept = await request(pb.port, 'GET', '/doc')
      PL.step(shownOld && (await reads()) > r0 && JSON.stringify(kept) === JSON.stringify(OLD) && answer.revision === 2 && answer.migrated === 2 &&
        answer.shots[a].pictures[0].item === PIC && answer.shots[b].camera.start.pos[1] === 1.6,
        `${at} SCR-095: the page shows the Media-marked picture on card 1.1 while the read writes nothing (stored record and revision 2 unchanged; the read shows the mark and the old camera, migrated ${answer.migrated}) ${JSON.stringify({ shownOld, stored: kept.revision, cam: answer.shots[b] && answer.shots[b].camera })}`)
      // The first explicit save on the page (Size MCS on 1.1) stores the mark and the old camera with its own change, once.
      await page.click(SS + `[data-testid="plan-card"][data-shot="${a}"]`)
      await until(([s, id]) => Boolean(document.querySelector(s + `[data-testid="plan-shot-tab"][data-shot="${id}"]`)), [SS, a])
      await page.selectOption(SS + '[data-testid="plan-size"]', 'MCS')
      const saved = await until(() => window.__w20.calls.some(c => c.url === '/projects/shot-plan/write' && JSON.stringify(c.body.changes).includes('"MCS"')), null)
      await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"] [data-testid="plan-card-codes"]`); return Boolean(c && c.textContent === 'MCS') }, [SS, a])
      const sent = await page.evaluate(() => window.__w20.calls.filter(c => c.url === '/projects/shot-plan/write').map(c => c.body.expected_revision))
      const d3 = await request(pb.port, 'GET', '/doc')
      const camB = d3.shots[b] && d3.shots[b].camera
      PL.step(saved && JSON.stringify(sent) === '[2]' && d3.revision === 3 && JSON.stringify(d3.shots[a].pictures) === JSON.stringify([{ item: PIC, role: 'storyboard' }]) &&
        JSON.stringify(d3.shots[a].joined) === JSON.stringify([PIC]) && d3.shots[a].details.size === 'MCS' && camB && camB.start && camB.start.pos[1] === 1.6 && !('height_m' in camB),
        `${at} SCR-095: the first explicit save on the page (expected_revision ${JSON.stringify(sent)}) stores the mark and the old camera once with its own change, one revision (2 -> ${d3.revision}) ${JSON.stringify({ a: d3.shots[a], camB })}`)
      // Take the picture off 1.1 (Pictures ×): stored off; opened again (the page mounts the project anew), it stays off.
      const pics = await until(([s, pic]) => Boolean(document.querySelector(s + `[data-testid="plan-shot-tab"] [data-testid="plan-picture"][data-item="${pic}"] [data-testid="plan-picture-remove"]`)), [SS, PIC])
      if (pics) await page.click(SS + `[data-testid="plan-shot-tab"] [data-testid="plan-picture"][data-item="${PIC}"] [data-testid="plan-picture-remove"]`)
      const off = await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && !c.dataset.picture) }, [SS, a])
      const d4 = await request(pb.port, 'GET', '/doc')
      await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, feed, PROJECT)
      await page.click(SS + '[data-testid="script-view-board"]')
      const again = await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"] [data-testid="plan-card-codes"]`); return Boolean(c && c.textContent === 'MCS') }, [SS, a])
      await frames()
      const reopened = await page.evaluate(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return c ? c.dataset.picture || null : 'none' }, [SS, a])
      const d5 = await request(pb.port, 'GET', '/doc')
      const after = (await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/read', body: {} })).body
      PL.step(pics && off && d4.revision === 4 && JSON.stringify(d4.shots[a].pictures) === '[]' && JSON.stringify(d4.shots[a].joined) === JSON.stringify([PIC]) &&
        again && reopened === null && JSON.stringify(d5) === JSON.stringify(d4) && after.migrated === 0 && JSON.stringify(after.shots[a].pictures) === '[]',
        `${at} SCR-095: a picture taken off after the save stays off when the project is opened again although its Media mark remains (stored revision ${d4.revision}, reopened card picture ${JSON.stringify(reopened)}, migrated ${after.migrated}, the reopen wrote nothing)`)
    }
    // ---- SCR-095: while the Media shot marks cannot be read (a damaged marks file), a
    // picture change is refused (shot_marks_unavailable, retryable) and nothing is stored. On the page the artist sees the
    // route's reason where a conflict shows, the picture stays as it was shown (no false success) and nothing is sent
    // again on its own; a stale save still answers plan_conflict first; once the marks read again, the same click stores
    // the change, and it holds when the project is opened again.
    {
      const feed = () => [{ kind: 'image', module: 'image', item_id: PIC, label: 'letter', kept: true, kept_name: 'letter', prompt: 'letter', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }]
      await request(pb.port, 'POST', '/reset', {})
      const { PROJECT, shots } = await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, feed)
      const [a, b] = [shots[0].id, shots[1].id]
      await request(pb.port, 'POST', '/reset', { marked: { [a]: [PIC] } })
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      await page.click(SS + '[data-testid="script-view-board"]')
      const shown = await until(([s, id, pic]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && c.dataset.picture === pic) }, [SS, a, PIC])
      await page.click(SS + `[data-testid="plan-card"][data-shot="${a}"]`)
      const X = SS + `[data-testid="plan-shot-tab"] [data-testid="plan-picture"][data-item="${PIC}"] [data-testid="plan-picture-remove"]`
      const rm = await until(x => Boolean(document.querySelector(x)), X)
      const writes = () => page.evaluate(() => window.__w20.calls.filter(c => c.url === '/projects/shot-plan/write'))
      const look = () => page.evaluate(([s, id, pic]) => {
        const n = document.querySelector(s + '[data-testid="plan-shot-tab"] [data-testid="plan-conflict"]')
        const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`)
        const w = document.querySelector(s + '[data-testid="plan-board"] [data-testid="plan-marks-warning"]')
        return { notice: n ? n.textContent : null, tabPic: Boolean(document.querySelector(s + `[data-testid="plan-shot-tab"] [data-testid="plan-picture"][data-item="${pic}"]`)), cardPic: c ? c.dataset.picture || null : 'none', warn: w ? w.textContent : null }
      }, [SS, a, PIC])
      const SAID = /Media shot marks could not be read.*nothing was saved/
      const d0 = await request(pb.port, 'GET', '/doc')
      // The marks file breaks after the page read it; the artist takes the picture off 1.1.
      const broke = await request(pb.port, 'POST', '/marks', { unreadable: true }).catch(e => ({ error: String(e) }))
      const w0 = (await writes()).length
      if (rm) await page.click(X)
      const said = await until(([s, rx]) => { const n = document.querySelector(s + '[data-testid="plan-shot-tab"] [data-testid="plan-conflict"]'); return Boolean(n && new RegExp(rx).test(n.textContent)) }, [SS, SAID.source])
      await frames()
      const v1 = await look()
      const ws1 = (await writes()).slice(w0)
      const d1 = await request(pb.port, 'GET', '/doc')
      PL.step(shown && rm && !broke.error && said && v1.tabPic && v1.cardPic === PIC && ws1.length === 1 && ws1[0].answer && ws1[0].answer.reason_code === 'shot_marks_unavailable' &&
        ws1[0].answer.retryable === true && JSON.stringify(d1) === JSON.stringify(d0),
        `${at} SCR-095 PB: a picture taken off while the Media marks cannot be read is refused; the page says why (the route's words where a conflict shows), the picture stays shown, one write, nothing stored ${JSON.stringify({ broke, view: v1, answers: ws1.map(w => w.answer && w.answer.reason_code), stored: d1.revision })}`)
      await PL.shot('w20-plan-marks-unavailable-1600-dark')
      // Stale first: another writer saves meanwhile, so the page's revision is old. The route answers plan_conflict before
      // the marks refusal (the stand-in directly too); the page reads again (tolerant: the legacy picture is not shown
      // while unknown), sends its op once more and shows the marks reason, not a conflict; the other change is kept.
      const other = (await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/write', body: { expected_revision: d1.revision, changes: [{ shot: b, details: { size: 'WS' } }] } })).body
      const staleDirect = (await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/write', body: { expected_revision: d1.revision, changes: [{ shot: a, pictures_ops: [{ op: 'remove', item: PIC }] }] } })).body
      const d2 = await request(pb.port, 'GET', '/doc')
      const w1 = (await writes()).length
      if (await until(x => Boolean(document.querySelector(x)), X)) await page.click(X)
      await until(n => window.__w20.calls.filter(c => c.url === '/projects/shot-plan/write' && c.answer).length >= n + 2, w1)
      await until(([s, rx]) => { const n = document.querySelector(s + '[data-testid="plan-shot-tab"] [data-testid="plan-conflict"]'); return Boolean(n && new RegExp(rx).test(n.textContent)) }, [SS, SAID.source])
      await frames()
      const v2 = await look()
      const ws2 = (await writes()).slice(w1)
      const d3 = await request(pb.port, 'GET', '/doc')
      // The fresh read after the conflict cannot see the legacy picture; the Board says the marks could not
      // be read (partial, not empty) instead of only losing the picture.
      PL.step(other.ok && staleDirect.reason_code === 'plan_conflict' && JSON.stringify(ws2.map(w => w.answer && w.answer.reason_code)) === '["plan_conflict","shot_marks_unavailable"]' && /could not be read/.test(v2.warn || '') &&
        ws2[0].body.expected_revision === d1.revision && ws2[1].body.expected_revision === d2.revision && SAID.test(v2.notice || '') && !/Changed elsewhere/.test(v2.notice || '') &&
        JSON.stringify(d3) === JSON.stringify(d2) && d3.shots[b].details.size === 'WS' && JSON.stringify((d3.shots[a] || { pictures: [] }).pictures) === '[]',
        `${at} SCR-095 PB: a stale picture save answers plan_conflict first; after the fresh read the page shows the marks reason and stores nothing, the other writer's change stays ${JSON.stringify({ staleDirect: staleDirect.reason_code, sent: ws2.map(w => [w.body.expected_revision, w.answer && w.answer.reason_code]), notice: v2.notice, warn: v2.warn, stored: d3.revision })}`)
      // The marks read again (Media opens): the page reads on media.changed, the picture shows again; the same click is
      // the retry, it is stored (mark joined, picture off) and the notice goes; opened again it stays off, nothing written.
      await request(pb.port, 'POST', '/marks', { marked: { [a]: [PIC] } }).catch(e => ({ error: String(e) }))
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      const back = await until(x => Boolean(document.querySelector(x)), X)
      const w2 = (await writes()).length
      if (back) await page.click(X)
      const off = await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && !c.dataset.picture) }, [SS, a])
      await frames()
      const v3 = await look()
      const ws3 = (await writes()).slice(w2)
      const d4 = await request(pb.port, 'GET', '/doc')
      await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, feed, PROJECT)
      await page.click(SS + '[data-testid="script-view-board"]')
      await until(([s, id]) => Boolean(document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`)), [SS, a])
      await until(() => window.__w20.calls.some(c => c.url === '/projects/shot-plan/read' && c.answer), null)
      await frames()
      const reopened = await page.evaluate(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return c ? c.dataset.picture || null : 'none' }, [SS, a])
      const d5 = await request(pb.port, 'GET', '/doc')
      const after = (await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/read', body: {} })).body
      PL.step(back && off && ws3.length === 1 && ws3[0].answer && ws3[0].answer.ok && ws3[0].body.expected_revision === d2.revision && !v3.notice && !v3.tabPic && v3.warn === null &&
        d4.revision === d2.revision + 1 && JSON.stringify(d4.shots[a].pictures) === '[]' && JSON.stringify(d4.shots[a].joined) === JSON.stringify([PIC]) && d4.shots[b].details.size === 'WS' &&
        reopened === null && JSON.stringify(d5) === JSON.stringify(d4) && after.migrated === 0 && JSON.stringify(after.shots[a].pictures) === '[]',
        `${at} SCR-095 PB: once the marks read again the same click is the retry: stored (mark joined, picture off, revision ${d2.revision} -> ${d4.revision}), the notice goes, and opened again the picture stays off with nothing written ${JSON.stringify({ view: v3, reopened, migrated: after.migrated })}`)
    }
    // ---- Partial, not empty: a picture known only from a Media mark cannot show while the
    // marks file is damaged. The reads stay tolerant and write nothing, and every shot plan answer then carries an
    // optional warning (only for a failed marks read, never for a project without marks): the Board and the Shot tab say
    // so for as long as it lasts. Fresh open; a picture dragged onto a card is refused with the reason, nothing stored;
    // an unrelated edit saves and the warning stays; once the marks read again the warning goes, the picture is back and
    // the same drag is the safe retry; a switch to another project never carries the warning or the picture over.
    {
      const feed = () => [{ kind: 'image', module: 'image', item_id: PIC, label: 'letter', kept: true, kept_name: 'letter', prompt: 'letter', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }]
      await request(pb.port, 'POST', '/reset', {})
      const { PROJECT, shots } = await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, feed)
      const [a, b] = [shots[0].id, shots[1].id]
      const WARN = /Media shot marks could not be read/
      const card = id => SS + `[data-testid="plan-card"][data-shot="${id}"]`
      const view = () => page.evaluate(([s, ids, pic]) => {
        const t = q => { const e = document.querySelector(s + q); return e ? e.textContent : null }
        return { board: t('[data-testid="plan-board"] [data-testid="plan-marks-warning"]'), tab: t('[data-testid="plan-shot-tab"] [data-testid="plan-marks-warning"]'), notice: t('[data-testid="plan-shot-tab"] [data-testid="plan-conflict"]'),
          cards: Object.fromEntries(ids.map(id => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return [id, c ? c.dataset.picture || null : 'none'] })),
          anyPic: Boolean(document.querySelector(s + `[data-picture="${pic}"]`)) }
      }, [SS, [a, b], PIC])
      const answered = n => until(k => window.__w20.calls.filter(c => c.url === '/projects/shot-plan/write' && c.answer).length >= k, n)
      const writes = () => page.evaluate(() => window.__w20.calls.filter(c => c.url === '/projects/shot-plan/write').length)
      const drop = id => page.evaluate(([sel, pic]) => {
        const c = document.querySelector(sel); if (!c) return false
        const dt = new DataTransfer(); dt.setData('application/x-fsh-bin', JSON.stringify({ id: pic, kind: 'image', label: 'letter' }))
        for (const type of ['dragenter', 'dragover', 'drop']) c.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
        return true
      }, [card(id), PIC])
      // Fresh open with the marks file already damaged (the project is opened anew on the page).
      await request(pb.port, 'POST', '/reset', { marked: { [a]: [PIC] }, unreadable: true })
      await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, feed, PROJECT)
      await page.click(SS + '[data-testid="script-view-board"]')
      const onBoard = await until(([s, rx]) => { const w = document.querySelector(s + '[data-testid="plan-board"] [data-testid="plan-marks-warning"]'); return Boolean(w && new RegExp(rx).test(w.textContent)) }, [SS, WARN.source])
      await page.click(card(a))
      await until(([s, id]) => Boolean(document.querySelector(s + `[data-testid="plan-shot-tab"][data-shot="${id}"] [data-testid="plan-marks-warning"]`)), [SS, a])
      await frames()
      const v0 = await view()
      const d0 = await request(pb.port, 'GET', '/doc')
      const r0 = (await request(pb.port, 'POST', '/call', { url: '/projects/shot-plan/read', body: {} })).body
      PL.step(onBoard && WARN.test(v0.tab || '') && v0.cards[a] === null && !v0.anyPic && d0.revision === 0 && JSON.stringify(d0.shots) === '{}' &&
        r0.warning && r0.warning.code === 'shot_marks_unavailable' && r0.migrated === 0,
        `${at} partial: opened with the Media marks unreadable, the legacy-only picture cannot show and the Board and the Shot tab say why (warning), nothing written ${JSON.stringify({ v0, warning: r0.warning, stored: d0.revision })}`)
      await PL.shot('w20-plan-marks-partial-1600-dark')
      // Drag the picture onto card 1.2 while unknown: refused, the reason in the Shot tab, nothing stored, the warning stays.
      const w0 = await writes()
      const dropped = await drop(b)
      await answered(w0 + 1)
      await until(([s]) => Boolean(document.querySelector(s + '[data-testid="plan-shot-tab"] [data-testid="plan-conflict"]')), [SS])
      await frames()
      const v1 = await view()
      const last = await page.evaluate(() => window.__w20.calls.filter(c => c.url === '/projects/shot-plan/write').slice(-1)[0])
      const d1 = await request(pb.port, 'GET', '/doc')
      PL.step(dropped && last && JSON.stringify(last.body.changes) === JSON.stringify([{ shot: b, pictures_ops: [{ op: 'add', item: PIC }] }]) && last.answer.reason_code === 'shot_marks_unavailable' &&
        /nothing was saved/.test(v1.notice || '') && WARN.test(v1.board || '') && v1.cards[b] === null && JSON.stringify(d1) === JSON.stringify(d0),
        `${at} partial: a picture dragged onto a card while the marks are unreadable is refused with the reason, nothing stored, the warning stays ${JSON.stringify({ v1, answer: last && last.answer.reason_code })}`)
      // An unrelated edit while unknown (Size MCS on 1.1) saves; the save's answer still says the marks are unreadable.
      await page.selectOption(SS + '[data-testid="plan-size"]', 'MCS')
      await until(([s, id]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"] [data-testid="plan-card-codes"]`); return Boolean(c && c.textContent === 'MCS') }, [SS, a])
      await frames()
      const v2 = await view()
      const d2 = await request(pb.port, 'GET', '/doc')
      PL.step(d2.revision === 1 && d2.shots[a].details.size === 'MCS' && JSON.stringify(d2.shots[a].joined) === '[]' && WARN.test(v2.board || '') && WARN.test(v2.tab || '') && !v2.notice && v2.cards[a] === null,
        `${at} partial: an unrelated edit saves while the marks are unreadable (nothing joined) and the warning stays ${JSON.stringify({ v2, stored: d2.revision })}`)
      // Recovery: the marks read again (Media opens, media.changed): the warning goes, the picture shows again; the same
      // drag onto 1.2 is the safe retry and is stored; the edit made meanwhile is kept.
      await request(pb.port, 'POST', '/marks', { marked: { [a]: [PIC] } })
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      const gone = await until(([s, id, pic]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return !document.querySelector(s + '[data-testid="plan-marks-warning"]') && Boolean(c && c.dataset.picture === pic) }, [SS, a, PIC])
      const w2 = await writes()
      await drop(b)
      await answered(w2 + 1)
      await until(([s, id, pic]) => { const c = document.querySelector(s + `[data-testid="plan-card"][data-shot="${id}"]`); return Boolean(c && c.dataset.picture === pic) }, [SS, b, PIC])
      await frames()
      const v3 = await view()
      const d3 = await request(pb.port, 'GET', '/doc')
      PL.step(gone && v3.board === null && v3.tab === null && !v3.notice && v3.cards[a] === PIC && v3.cards[b] === PIC && d3.revision === 2 && d3.shots[a].details.size === 'MCS' &&
        JSON.stringify(d3.shots[a].joined) === JSON.stringify([PIC]) && d3.shots[b].pictures.some(p => p.item === PIC),
        `${at} partial: once the marks read again the warning goes, the picture is back, the same drag is stored and the edit made meanwhile is kept ${JSON.stringify({ v3, stored: d3.revision })}`)
      await PL.shot('w20-plan-marks-recovered-1600-dark')
      // Project switch while unknown: the warning shows for this project; another project (no marks, a record of its own)
      // opens without the warning and without this project's picture.
      await request(pb.port, 'POST', '/marks', { unreadable: true })
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      const again = await until(([s]) => Boolean(document.querySelector(s + '[data-testid="plan-board"] [data-testid="plan-marks-warning"]')), [SS])
      const OTHER = { project_id: 'prj_' + '7'.repeat(32), name: 'Harbour', revision: 1 }
      await request(pb.port, 'POST', '/reset', {})
      await request(sb.port, 'POST', '/reset', { project_id: OTHER.project_id, fountain: SCRIPT })
      const n0 = await page.evaluate(() => window.__w20.calls.length)
      await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 6300 + Math.floor(Math.random() * 1000) }) }, OTHER)
      const switched = await until(([n, id]) => window.__w20.calls.slice(n).some(c => c.url === '/projects/shot-plan/read' && c.answer && c.body.project_ref && c.body.project_ref.project_id === id), [n0, OTHER.project_id])
      await until(s => Boolean(document.querySelector(s + '[data-testid="script-page"] .cm-content .cm-line')), SS, 12000)
      if (!(await page.$(SS + '[data-testid="plan-board"]'))) await page.click(SS + '[data-testid="script-view-board"]').catch(() => {})
      const boardShown = await until(([s]) => Boolean(document.querySelector(s + '[data-testid="plan-card"]')), [SS])
      await frames()
      const v4 = await view()
      const reads = await page.evaluate(n => window.__w20.calls.slice(n).filter(c => c.url.startsWith('/projects/shot-plan/')).map(c => c.body.project_ref && c.body.project_ref.project_id), n0)
      PL.step(again && switched && boardShown && v4.board === null && v4.tab === null && !v4.anyPic && reads.every(id => id === OTHER.project_id),
        `${at} partial: switched to another project, neither the warning nor the first project's picture carries over ${JSON.stringify({ v4, reads })}`)
    }
    // ---- SCR-095, Elements (reads never write, Elements included). A project from before holds
    // Elements the read has not stored yet: the script's parts, an element in the older shape (LAMP, no id, no
    // aliases) and a Media reference picture for MARA. The page lists them while the read writes nothing (stored
    // document and revision 3 unchanged, the same ids on every read); the first explicit edit (+ version on MARA, by the
    // ids the read gave) stores them once with its own change, one revision; the next read has nothing left to store.
    {
      const PROJ = { project_id: 'prj_' + 'c'.repeat(32), name: 'Harbour', revision: 1 }
      await request(sb.port, 'POST', '/reset', { project_id: PROJ.project_id, fountain: SCRIPT })
      const real = (await request(sb.port, 'POST', '/call', { url: '/projects/script/read', body: { view: 'structured' } })).body
      const OLD_ELS = { schema: 'studio.elements/1', revision: 3, elements: [{ key: 'lamp', name: 'LAMP', kind: 'prop', versions: [{ id: 'v-0000c0c0', name: '', pictures: [] }], joined: [], by: 'artist', at: null }] }
      await request(pb.port, 'POST', '/reset', { derived: real.derived, references: [{ key: 'mara', name: 'MARA', items: [{ id: PIC, kind: 'image' }] }], els: OLD_ELS })
      await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, () => [{ kind: 'image', module: 'image', item_id: PIC, label: 'mara', kept: true, kept_name: 'mara', prompt: 'mara', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }], PROJ)
      await page.click(SS + '[data-testid="script-view-board"]')
      const listed = await until(([s, pic]) => { const m = document.querySelector(s + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-portrait"]'); return Boolean(m && m.dataset.picture === pic && document.querySelector(s + '[data-testid="plan-element"][data-key="lamp"]')) }, [SS, PIC])
      const elReads = () => page.evaluate(() => window.__w20.calls.filter(c => c.url === '/projects/elements/read' && c.answer).map(c => c.answer))
      const n1 = (await elReads()).length
      await page.evaluate(() => window.__emit && window.__emit('media.changed', {}))
      await until(n => window.__w20.calls.filter(c => c.url === '/projects/elements/read' && c.answer).length > n, n1)
      const answers = await elReads()
      const [r1, r2] = answers.slice(-2)
      const ids = a => a && a.elements.map(e => [e.name, e.id, e.versions.map(v => v.id).join()]).join('|')
      const kept = await request(pb.port, 'GET', '/elements')
      PL.step(listed && answers.length >= 2 && JSON.stringify(kept) === JSON.stringify(OLD_ELS) && r2.revision === 3 && r2.seeded > 0 && ids(r1) === ids(r2) &&
        r2.elements.some(e => e.key === 'lamp' && /^el-[0-9a-f]{8}$/.test(e.id)) && r2.elements.some(e => e.key === 'harbour'),
        `${at} SCR-095 Elements: the page lists the script's parts, the older LAMP and MARA's Media picture while the read writes nothing (stored revision 3 unchanged, seeded ${r2 && r2.seeded}, the same ids on every read) ${JSON.stringify({ listed, stored: kept.revision, reads: answers.length })}`)
      // The first explicit edit: + version on MARA (its row's "+"), sent with the read's revision and ids.
      await page.hover(SS + '[data-testid="plan-element"][data-key="mara"]')
      await page.click(SS + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-element-add-version"]')
      const wrote = await until(() => window.__w20.calls.some(c => c.url === '/projects/elements/write' && c.answer), null)
      const w = await page.evaluate(() => window.__w20.calls.filter(c => c.url === '/projects/elements/write'))
      const d1 = await request(pb.port, 'GET', '/elements')
      const after = (await request(pb.port, 'POST', '/call', { url: '/projects/elements/read', body: {} })).body
      const mara = d1.elements.find(e => e.key === 'mara'), maraRead = r2.elements.find(e => e.key === 'mara')
      const names = d1.elements.map(e => e.name)
      PL.step(wrote && w.length === 1 && w[0].body.expected_revision === 3 && w[0].answer.ok && d1.revision === 4 && new Set(names).size === names.length &&
        mara && mara.id === maraRead.id && mara.versions.length === 2 && mara.versions[0].id === maraRead.versions[0].id && JSON.stringify(mara.joined) === JSON.stringify([PIC]) &&
        d1.elements.find(e => e.key === 'lamp').id === r2.elements.find(e => e.key === 'lamp').id && after.seeded === 0 && ids(after) === ids({ elements: d1.elements.map(e => ({ ...e })) }),
        `${at} SCR-095 Elements: the first explicit edit (expected_revision ${w[0] && w[0].body.expected_revision}) stores the projection once with its own change, one revision (3 -> ${d1.revision}), the read's ids, no duplicate; the next read stores nothing ${JSON.stringify({ names, seeded: after.seeded })}`)
    }
    // ---- A refusal of an Elements save reaches the artist. An element at the most versions a project
    // allows (40): "+" New version is refused by the route (versions_invalid); the page shows the route's words where the
    // Elements section shows a conflict, nothing is stored; the next saved change clears it.
    {
      const PROJ = { project_id: 'prj_' + '6'.repeat(32), name: 'Harbour', revision: 1 }
      await request(sb.port, 'POST', '/reset', { project_id: PROJ.project_id, fountain: SCRIPT })
      const real = (await request(sb.port, 'POST', '/call', { url: '/projects/script/read', body: { view: 'structured' } })).body
      const hex = i => i.toString(16).padStart(8, '0')
      const FULL = { schema: 'studio.elements/1', revision: 1, tombstones: [], elements: [{ id: 'el-0000aaaa', key: 'mara', aliases: ['mara'], name: 'MARA', kind: 'character', by: 'script', at: null, joined: [],
        versions: Array.from({ length: 40 }, (_, i) => ({ id: 'v-' + hex(0xa000 + i), name: i ? `take ${i + 1}` : '', pictures: [] })) }] }
      await request(pb.port, 'POST', '/reset', { derived: real.derived, references: [], els: FULL })
      await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, () => [], PROJ)
      await page.click(SS + '[data-testid="script-view-board"]')
      await until(s => Boolean(document.querySelector(s + '[data-testid="plan-element"][data-key="mara"]')), SS)
      const stored0 = await request(pb.port, 'GET', '/elements')
      await page.hover(SS + '[data-testid="plan-element"][data-key="mara"]')
      await page.click(SS + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-element-add-version"]')
      const answered = await until(() => window.__w20.calls.some(c => c.url === '/projects/elements/write' && c.answer), null)
      const said = await until(s => { const n = document.querySelector(s + '[data-testid="plan-elements"] [data-testid="plan-conflict"]'); return Boolean(n && /at most 40 versions/.test(n.textContent)) }, SS)
      const answer = await page.evaluate(() => (window.__w20.calls.filter(c => c.url === '/projects/elements/write').slice(-1)[0] || {}).answer)
      const notice = await page.evaluate(s => (document.querySelector(s + '[data-testid="plan-elements"] [data-testid="plan-conflict"]') || {}).textContent || null, SS)
      const stored1 = await request(pb.port, 'GET', '/elements')
      PL.step(answered && said && answer && answer.ok === false && answer.reason_code === 'versions_invalid' && notice === answer.message && JSON.stringify(stored1) === JSON.stringify(stored0),
        `${at} Elements: a refused save (New version on an element with 40) shows the route's words in the Elements section and stores nothing ${JSON.stringify({ code: answer && answer.reason_code, notice })}`)
      await PL.shot('w20-plan-elements-refused-1600-dark')
      await page.selectOption(SS + '[data-testid="plan-add-element"]', 'prop')
      const cleared = await until(s => Boolean(document.querySelector(s + '[data-testid="plan-element"][data-kind="prop"]')) && !document.querySelector(s + '[data-testid="plan-elements"] [data-testid="plan-conflict"]'), SS)
      PL.step(cleared, `${at} Elements: the next saved change (+ Prop) clears the notice`)
    }
    // ---- Item 6: elements and versions (board panels 4/5/10): on the Board with nothing selected the inspector lists the
    // script's characters and places (calm initial portraits); a click on a portrait shows the Media column and the next
    // picture clicked there joins that version (Cut's pick); "+ Prop" adds a prop; a new version; a shot names an element
    // and picks its version (the shot record).
    {
      const PROJ = { project_id: 'prj_' + 'd'.repeat(32), name: 'Harbour', revision: 1 }
      await request(sb.port, 'POST', '/reset', { project_id: PROJ.project_id, fountain: SCRIPT })
      const real = (await request(sb.port, 'POST', '/call', { url: '/projects/script/read', body: { view: 'structured' } })).body
      await request(pb.port, 'POST', '/reset', { derived: real.derived, references: [] })
      const { shots } = await mount({ tag: '1600', w: 1600, h: 1000, frame: null }, () => [{ kind: 'image', module: 'image', item_id: PIC, label: 'mara', kept: true, kept_name: 'mara', prompt: 'mara', width: 64, height: 36, finished_at: Date.now() / 1000, tags: [] }])
      await page.click(SS + '[data-testid="script-view-board"]')
      const listed = await until(s => document.querySelectorAll(s + '[data-testid="plan-element"]').length >= 3, SS)
      const e0 = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="plan-element"]')].map(e => { const p = e.querySelector('[data-testid="plan-portrait"]'); const cs = getComputedStyle(p); return { key: e.dataset.key, kind: e.dataset.kind, pic: p.dataset.picture || null, w: Math.round(p.getBoundingClientRect().width), r: cs.borderTopLeftRadius, dashed: cs.borderTopStyle === 'dashed', initial: (p.querySelector('.fpl-ini-t') || {}).textContent, plusShown: getComputedStyle(p.querySelector('.fpl-ini-plus')).visibility } }), SS)
      const mara = e0.find(x => x.key === 'mara')
      PL.step(listed && mara && mara.kind === 'character' && e0.some(x => x.key === 'harbour' && x.kind === 'place') && e0.every(x => !x.pic && x.w === 32 && x.r === '0px' && !x.dashed && x.plusShown === 'hidden'),
        `${at} item 6: nothing selected on the Board = the script's elements (characters, places) with calm 32 px initial portraits, no dashed outline, "+" hidden at rest ${JSON.stringify(e0)}`)
      // Pick: portrait -> Media column -> click the picture.
      await page.click(SS + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-portrait"]')
      const col = await until(pic => { const t = document.querySelector(`[data-testid="media-col-item"][data-job-id="${pic}"] .fmc-tile`); return Boolean(t && t.getClientRects().length) }, PIC, 10000)
      if (col) await page.click(`[data-testid="media-col-item"][data-job-id="${PIC}"] .fmc-tile`)
      const got = await until(([s, pic]) => { const p = document.querySelector(s + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-portrait"]'); return Boolean(p && p.dataset.picture === pic) }, [SS, PIC], 8000)
      const doc = await request(pb.port, 'GET', '/elements')
      const m = doc.elements.find(e => e.key === 'mara')
      PL.step(col && got && m && m.versions[0].pictures[0] === PIC, `${at} item 6: MARA's portrait opens the Media column as picker; the picture clicked there becomes version 1's primary (record ${JSON.stringify(m && m.versions)})`)
      // + Prop and a new version.
      // Changed by w20-plan2 (A2, owner review): one add menu (+ Element: Character / Place / Prop) replaces "+ Prop"; a
      // one-version element has no version menu, its row's "+" adds the version. Same results asserted below.
      await page.selectOption(SS + '[data-testid="plan-add-element"]', 'prop')
      const prop = await until(s => Boolean(document.querySelector(s + '[data-testid="plan-element"][data-kind="prop"]')), SS)
      await page.hover(SS + '[data-testid="plan-element"][data-key="mara"]')
      await page.click(SS + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-element-add-version"]')
      const two = await until(s => document.querySelectorAll(s + '[data-testid="plan-element"][data-key="mara"] [data-testid="plan-element-version"] option').length === 3, SS)
      const doc2 = await request(pb.port, 'GET', '/elements')
      PL.step(prop && two && doc2.elements.some(e => e.kind === 'prop') && doc2.elements.find(e => e.key === 'mara').versions.length === 2, `${at} item 6: + Prop adds a prop; New version adds MARA's second version (${JSON.stringify(doc2.elements.map(e => [e.key, e.kind, e.versions.length]))})`)
      await PL.shot('w20-plan-item6-elements-1600-dark')
      // A shot names MARA in its second version.
      await page.click(SS + `[data-testid="plan-card"][data-shot="${shots[0].id}"]`)
      await until(s => Boolean(document.querySelector(s + '[data-testid="plan-shot-element-add"]')), SS)
      await page.selectOption(SS + '[data-testid="plan-shot-element-add"]', 'mara')
      await until(s => Boolean(document.querySelector(s + '[data-testid="plan-shot-element"][data-key="mara"]')), SS)
      const v2 = doc2.elements.find(e => e.key === 'mara').versions[1].id
      await page.selectOption(SS + '[data-testid="plan-shot-element"][data-key="mara"] [data-testid="plan-shot-element-version"]', v2)
      const ok = await until(([sh, v]) => window.__w20.calls.some(c => c.url === '/projects/shot-plan/write' && JSON.stringify(c.body.changes).includes(v)), [shots[0].id, v2])
      const plan = await request(pb.port, 'GET', '/doc')
      // Changed by w20-plan2 (contract 1, owner steer): the shot's element also carries the element's immutable id (stricter).
      const maraId = doc2.elements.find(e => e.key === 'mara').id
      PL.step(ok && /^el-[0-9a-f]{8}$/.test(maraId) && JSON.stringify(plan.shots[shots[0].id].elements) === JSON.stringify([{ id: maraId, key: 'mara', version: v2 }]), `${at} item 6: shot 1.1 names MARA in version 2 (shot record ${JSON.stringify(plan.shots[shots[0].id].elements)})`)
      await PL.shot('w20-plan-item6-shot-elements-1600-dark')
    }
  } finally {
    PL.pushEvents = pushBefore
    sb.child.kill(); pb.child.kill()
  }
}
