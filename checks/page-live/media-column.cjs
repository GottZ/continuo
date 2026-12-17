'use strict'
const MC = require('../lib/media-col.cjs') // w39-p2-chrome: the Media column's ONE toggle and ONE library button
// Film Suite page-live section MediaColumn (lane w2-shell; run alone with --only MediaColumn).
// The G1 Media column (boards E3-spalte, E2v2-g1, E3-A; approval of stage 3, the Media column):
// 1. Present on Image, Video, Cut and Audio as the LEFT column, left of the page slot; absent on
//    Start, Script and Deliver. Fixed width = the inspector's default token (256 px).
// 2. Header Search / View / Enlarge / Hide; bin dropdown "All media N" + type toggles + filter;
//    footer "Import…" and "x of y". Types follow the page (Image pictures, Cut everything).
// 3. Grid grouped by day; badges: flag = Kept, stars = rating, stack + count for one take's
//    pictures, scissors = in the cut (/projects/timeline/refs), duration for video/audio,
//    a running take with time + progress. Rejected hidden (View > Show rejected brings them).
// 4. Hide/show remembered per page; click/double-click/drag keep the filmstrip's and Media's
//    behaviour; G and Enlarge open the Media screen with the same filter and selection; Esc
//    returns to the same page.
// 5. No bottom thumbnail strip anywhere.
// 6. Agent parity: continuo_suite_state media {...}; continuo_suite_action media_filter /
//    media_select / media_toggle through the same handlers as the clicks.
// 7. 496 drawer (about 85 % width, X closes) and both themes measured (AA, controls >= 24 px).
const { FRAME_FAKE, agentOpenPage, frameData, lastBridge, scriptViews, seedScript } = require('../lib/frame-fake.cjs')
const { SIZES, audit, setSize, theme } = require('../lib/frame-measure.cjs')
// A script with shot lines, read as POST /projects/script/read answers it (the backend's own classifier).
function shotScriptView() {
  const { spawnSync } = require('child_process')
  const path = require('path')
  const python = process.env.HERMES_PYTHON || 'python'
  const text = 'EXT. HARBOUR - DAWN\n\nPink sky over still water.\n\nWIDE ON THE QUAY\n\nMARA comes down the steps.\n\nCLOSE ON THE LETTER\n\nINT. BUS - NIGHT\n\nRain on the window.\n'
  const code = 'import sys, json\nsys.path.insert(0, sys.argv[1])\nfrom dashboard.script import fountain, ops, schema\nst, _ = ops.import_state(fountain.parse(sys.argv[2]), 1, "artist")\nprint(json.dumps({"derived": schema.derive(st, fountain.elements), "state": st, "fountain": fountain.write(st, ids=True)}))'
  const r = spawnSync(python, ['-c', code, path.resolve(__dirname, '..', '..', 'backend', 'film-suite'), text], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('shot script fixture failed: ' + (r.stderr || r.error))
  return JSON.parse(r.stdout)
}
const { mediaBin, mediaToggle, mediaType } = require('../lib/media-filter.cjs') // w32-fix5 GEM-202: the funnel menu
module.exports = PL => async () => {
  const page = PL.page
  const at = 'MEDIACOL'
  const PROJECT = { project_id: 'prj_' + '7'.repeat(32), name: 'Harbour film', revision: 1 }
  const views = scriptViews(PROJECT.name)
  const COL = '[data-testid="media-column"]'
  const BAR = '[data-testid="frame-bar"]'
  const CLIP = 'studio:11111111-2222-3333-4444-555555555555'
  const VEND = 'imgjob_' + 'b'.repeat(32), APPLE9 = 'imgjob_' + '9'.repeat(32), APPLE2 = 'imgjob_' + 'c'.repeat(32)
  const T1 = 'imgjob_' + 'd1'.repeat(16), T2 = 'imgjob_' + 'd2'.repeat(16), T3 = 'imgjob_' + 'd3'.repeat(16)
  const REJ = 'imgjob_' + 'e1'.repeat(16)
  // Extra feed rows: a take of 3 pictures (render spec v2 batch), yesterday; a rejected picture; a sound take.
  const SEED_FEED = () => {
    const S = window.__fake, now = Date.now() / 1000
    const spec = i => ({ schema: 'studio.krea2-render-spec/1', profile: 'turbo', steps: 8, cfg: 1, sampler: 'euler', scheduler: 'simple', negative: '', seed: 500 + i, width: 1024, height: 1024, batch_size: 3, batch_index: i, loras: [] })
    // Yesterday noon, local: 'now - 25 h' lands on the day before yesterday between 00:00 and 01:00.
    const y = (() => { const d = new Date(); d.setDate(d.getDate() - 1); d.setHours(12, 0, 0, 0); return d.getTime() / 1000 })()
    S.feedExtra = [0, 1, 2].map(i => ({ kind: 'image', module: 'image', item_id: 'imgjob_' + ['d1', 'd2', 'd3'][i].repeat(16), label: 'Harbour at dawn', prompt: 'Harbour at dawn', render_spec: spec(i), width: 1024, height: 1024, target_id: 'krea2-turbo-t2i-create', finished_at: y - i, kept: false, kept_name: null, kept_at: null }))
      .concat([{ kind: 'image', module: 'image', item_id: 'imgjob_' + 'e1'.repeat(16), label: 'Rejected study', prompt: 'Rejected study', render_spec: null, width: 1024, height: 1024, target_id: 'krea2-turbo-t2i-create', finished_at: y - 50, kept: false, kept_name: null, kept_at: null },
        { kind: 'audio', module: 'shoot', item_id: 'studio:' + 'a'.repeat(32), label: 'Gulls', prompt: 'gulls over the harbour', settings: { duration_seconds: 4 }, target_id: 'x', finished_at: now - 90, kept: false, kept_name: null, kept_at: null }])
    // Marks: rating 2 on the vending picture, the rejected one rejected; the cut uses the clip.
    S.colMarks = { revision: 3, items: { ['imgjob_' + 'b'.repeat(32)]: { rating: 2 }, ['imgjob_' + 'e1'.repeat(16)]: { rejected: true } } }
    S.colRefs = [{ ref: 'studio:11111111-2222-3333-4444-555555555555', kind: 'take', timelines: ['tl_1'], clips: 1 }]
    S.colRefCalls = []
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url === '/media/marks/write') {
        (S.colWrites = S.colWrites || []).push(JSON.parse(JSON.stringify(b)))
        for (const c of b.changes || []) { const m = { ...(S.colMarks.items[c.item_id] || {}) }; for (const k of ['rating', 'rejected', 'kept', 'tags']) if (k in c) m[k] = c[k]; S.colMarks.items[c.item_id] = m }
        S.colMarks.revision += 1
        return { schema: 'studio.media-marks/1', owner_scope: b.owner_scope, exists: true, revision: S.colMarks.revision, updated_at: null, items: JSON.parse(JSON.stringify(S.colMarks.items)) }
      }
      if (url === '/media/marks/read') return { schema: 'studio.media-marks/1', owner_scope: b.owner_scope, exists: true, revision: S.colMarks.revision, updated_at: null, items: JSON.parse(JSON.stringify(S.colMarks.items)) }
      if (url === '/projects/timeline/refs') { S.colRefCalls.push(JSON.parse(JSON.stringify(b))); return { revision: 4, refs: JSON.parse(JSON.stringify(S.colRefs)) } }
      // /media/feed as the backend answers it (_media_matches): rejected items only for mark=rejected.
      if (url === '/media/feed') {
        const out = await base(url, opts)
        const rej = id => Boolean((S.colMarks.items[id] || {}).rejected)
        if (b.mark === 'rejected') { (S.colRejCalls = S.colRejCalls || []).push(b); return { ...out, items: out.items.filter(i => rej(i.item_id)) } }
        // lane w5-backend item 4: a step sets the backend's exact bin counts (the whole window, not this page).
        if (S.binCounts) (S.binCountCalls = S.binCountCalls || []).push(b)
        if (S.colEmpty) return { ...out, items: [], total: 0, ...(out.bin_counts ? { bin_counts: Object.fromEntries(Object.keys(out.bin_counts).map(k => [k, 0])) } : {}) } // w45-s15 MED-041
        return { ...out, items: out.items.filter(i => !rej(i.item_id)), ...(S.binCounts ? { bin_counts: S.binCounts } : {}) }
      }
      return base(url, opts)
    }
  }
  const pageAttr = () => page.evaluate(() => { const p = document.querySelector('[data-testid="film-suite-page"]'); return { page: p.dataset.page, module: p.dataset.module, screen: p.dataset.screen } })
  const geom = () => page.evaluate(([c]) => {
    const col = document.querySelector(c)
    const slot = [...document.querySelectorAll('[data-slot]')].find(s => !s.hidden && s.getClientRects().length)
    const host = document.querySelector('#page').getBoundingClientRect()
    const r = e => { if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left - host.left), r: Math.round(b.right - host.left), t: Math.round(b.top - host.top), b: Math.round(b.bottom - host.top), w: Math.round(b.width), h: Math.round(b.height) } }
    const strip = document.querySelector('[data-testid="film-suite-filmstrip"], .fsp-strip, .fsp-strip-row')
    return { col: r(col), slot: r(slot), slotId: slot ? slot.dataset.slot : null, hostW: Math.round(host.width), strip: Boolean(strip && strip.getClientRects().length),
      insp: (() => { const i = document.querySelector('[data-slot="image"]:not([hidden]) [data-testid="fim-controls"]'); return i ? Math.round(i.getBoundingClientRect().width) : null })() }
  }, [COL])
  const tiles = () => page.evaluate(c => [...document.querySelectorAll(c + ' [data-testid="media-col-item"]')].map(e => ({ id: e.dataset.jobId, kind: e.dataset.kind, stack: e.dataset.stack || '', cut: e.dataset.inCut === 'true', kept: Boolean(e.querySelector('[data-testid="media-col-kept"]')), stars: (e.querySelector('[data-testid="media-col-rating"]') || {}).textContent || '', dur: (e.querySelector('[data-testid="media-col-duration"]') || {}).textContent || '', day: e.closest('[data-day]') ? e.closest('[data-day]').dataset.day : '' })), COL)
  const footer = () => page.evaluate(c => { const e = document.querySelector(c + ' [data-testid="media-col-count"]'); return e ? e.textContent : null }, COL)
  const boot = async (size, mod = 'image') => {
    await setSize(PL, size)
    await page.evaluate(m => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = m }, mod)
    PL.shootLive = false
    await PL.install('full', { before: [seedScript(frameData({ views })), FRAME_FAKE, SEED_FEED] })
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 77 }) }, PROJECT)
    await page.waitForSelector(BAR, { timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(700)
  }
  const go = async id => { await page.click(`${BAR} [data-testid="frame-page-${id}"]`); await page.waitForTimeout(500) }

  // ===== 1600 x 1000 =====
  await boot(SIZES[0])
  await page.waitForSelector(COL + ' [data-testid="media-col-item"] img', { timeout: 8000 }).catch(() => {})
  const g0 = await geom()
  // A build without the column (the base with its bottom filmstrip) fails here and stops.
  PL.step(Boolean(g0.col), `${at} 1600: the Media column is rendered on Image ([data-testid=media-column]) ${JSON.stringify(g0)}`)
  if (!g0.col) return
  PL.step(g0.col.l === 0 && g0.col.w === 256 && g0.slot && g0.slot.l >= g0.col.r - 1 && g0.slotId === 'image' && g0.col.h >= g0.slot.h - 1,
    `${at} 1600: the column is the page's left column (x 0, 256 px = the inspector token), the Image slot starts at its right edge and it runs the slot's height ${JSON.stringify({ col: g0.col, slot: g0.slot, insp: g0.insp })}`)
  PL.step(!g0.strip, `${at} 1600: no bottom thumbnail strip on Image (the boards have none)`)
  const head = await page.evaluate(c => { const h = document.querySelector(c + ' .fmc-head'); return [...h.querySelectorAll('button')].map(b => b.getAttribute('aria-label')) }, COL)
  // Changed by w32-fix5 GEM-202 (DESIGN.md Shared components 4): the bins and types live in the funnel menu (Show = radio,
  // Type = ticks; the page's own type is ticked); the column root carries the bin and every bin's count.
  const bin0 = await page.evaluate(c => { const col = document.querySelector(c); const counts = (col.dataset.binCounts || '').split(',').filter(Boolean).map(x => x.split(':')); return { value: col.dataset.bin, text: `All media ${(counts.find(x => x[0] === 'all') || [0, ''])[1]}`, opts: counts.map(x => x[0]) } }, COL)
  await page.click(COL + ' [data-testid="media-col-filter"]'); await page.waitForSelector(COL + ' [data-testid="media-col-filter-menu"]', { timeout: 4000 })
  const types0 = await page.evaluate(c => ['image', 'video', 'audio'].map(k => k + ':' + document.querySelector(c + ' [data-testid="media-col-type-' + k + '"]').getAttribute('aria-checked')), COL)
  await page.keyboard.press('Escape'); await page.waitForFunction(c => !document.querySelector(c + ' [data-testid="media-col-filter-menu"]'), COL, { timeout: 4000 })
  const foot0 = await footer()
  const t0 = await tiles()
  PL.step(JSON.stringify(head) === '["Filter"]' /* Design change w39-p2-chrome (maintainer review): the head is Media · Filter; Open library and Hide live once in the bar (W32Fix5 4c asserts them on every page). Was (w36-media GEM-217): Filter · Open library · Hide */ && bin0.value === 'all' && /^All media \d+$/.test(bin0.text) && JSON.stringify(bin0.opts) === '["all","kept","cut","uncut","imported","running","failed","rejected"]',
    // Design change (lane w4-library, board E3-A): the column's dropdown lists the library's bins (+ Imported, Running, Failed, Rejected).
    `${at} 1600: header Media · Filter; bin "${bin0.text}" with All/Kept/In the cut/Not in the cut/Imported/Running/Failed/Rejected ${JSON.stringify({ head, bin0 })}`)
  PL.step(JSON.stringify(types0) === '["image:true","video:false","audio:false"]' && t0.length > 0 && t0.every(t => t.kind === 'image'),
    `${at} 1600: on Image the types follow the page (pictures only) ${JSON.stringify({ types0, kinds: [...new Set(t0.map(t => t.kind))] })}`)
  const total0 = Number(bin0.text.replace(/\D+/g, ''))
  const items0 = t0.reduce((n, t) => n + (Number(t.stack) || 1), 0)
  // lane p7-jobs (IMG-119): the footer also counts the work in flight, exactly the running tiles the column shows.
  const runTiles = await page.evaluate(c => document.querySelectorAll(c + ' [data-testid="media-col-running"]').length, COL)
  const runText = runTiles ? ` · ${runTiles} running` : ''
  PL.step(foot0 === `${items0} of ${total0} results${runText}` /* w10-shared item 2: the footer says what it counts */ && await page.locator(COL + ' .fmc-foot button').count() === 0 && await page.locator(COL + ' .fmc-head [data-testid="media-col-import"]').count() === 0 /* Design change w36-media GEM-217: Import… left the column head (library sidebar + empty well; Ctrl+I) */,
    `${at} 1600: no Import… in the head (GEM-217), the footer only "${foot0}" (the ${items0} pictures shown, a grouped take counts its pictures, of everything in the bin: ${total0})`)
  // lane w5-backend item 4: the bin counts are the feed's bin_counts (exact over the whole window), not what the
  // column counted on the page it holds. The fake answers a paged window: 600 results, 41 kept, 7 failed (one sent
  // again is not among them), 2 running; the client would count its own page.
  const binText = () => page.evaluate(c => Object.fromEntries((document.querySelector(c).dataset.binCounts || '').split(',').filter(Boolean).map(x => { const [k, n] = x.split(':'); return [k, Number(n)] })), COL) /* Changed by w32-fix5 GEM-202: the counts the Show entries print */
  const client4 = await binText()
  await page.evaluate(() => { window.__fake.binCounts = { all: 600, kept: 41, imported: 3, rejected: 5, running: 2, failed: 7 }; window.__emit && window.__emit('media.changed', {}) })
  await page.waitForFunction(c => /(^|,)all:600(,|$)/.test(document.querySelector(c).dataset.binCounts || ''), COL, { timeout: 6000 }).catch(() => {})
  const server4 = await binText()
  const foot4 = await footer()
  PL.step(client4.all !== 600 && server4.all === 600 && server4.kept === 41 && server4.imported === 3 && server4.rejected === 5 && server4.running === 2 && server4.failed === 7 && server4.cut === client4.cut && new RegExp(` of 600 results${runText}$`).test(foot4 || ''),
    `${at} 1600: the bin counts are the backend's bin_counts over the whole window (paged feed: client ${JSON.stringify(client4)} -> ${JSON.stringify(server4)}), the footer reads "${foot4}"`)
  await page.evaluate(() => { window.__fake.binCounts = null; window.__emit && window.__emit('media.changed', {}) })
  await page.waitForTimeout(500)
  // w45-s15 item 3 (MED-041): with nothing in the column the footer prints no count (was "0 of 0 results").
  await page.evaluate(() => { window.__fake.colEmpty = true; window.__emit && window.__emit('media.changed', {}) })
  await page.waitForFunction(c => document.querySelectorAll(c + ' [data-testid="media-col-item"]').length === 0, COL, { timeout: 6000 }).catch(() => {})
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const footEmpty = await footer()
  PL.step(footEmpty === '' || /^\d+ running$/.test(footEmpty || ''), `${at} 1600 MED-041: an empty column's footer shows no count (only work in flight as "N running") "${footEmpty}"`)
  await page.evaluate(() => { window.__fake.colEmpty = false; window.__emit && window.__emit('media.changed', {}) })
  await page.waitForFunction(c => document.querySelectorAll(c + ' [data-testid="media-col-item"]').length > 0, COL, { timeout: 6000 }).catch(() => {})
  // Grouped by day, badges.
  const days = await page.evaluate(c => [...document.querySelectorAll(c + ' [data-testid="media-col-day"]')].map(e => e.textContent), COL)
  const take = t0.find(t => t.stack)
  const vend = t0.find(t => t.id === VEND)
  const keptT = t0.filter(t => t.kept).map(t => t.id)
  PL.step(days[0] === 'Today' && days.includes('Yesterday') && take && take.day === 'Yesterday',
    `${at} 1600: the grid is grouped by day (${JSON.stringify(days)}); yesterday's take sits under Yesterday`)
  PL.step(take && take.stack === '3' && [T1, T2, T3].includes(take.id) && !t0.some(t => [T1, T2, T3].filter(x => x !== take.id).includes(t.id)),
    `${at} 1600: the three pictures of one take are one tile with a stack badge and its count (3) ${JSON.stringify(take)}`)
  PL.step(vend && vend.stars === '★★' && keptT.length >= 1 && !t0.some(t => t.id === REJ),
    `${at} 1600: stars show the rating (vending: ${vend && vend.stars}); the flag marks Kept (${keptT.length}); the rejected picture is hidden`)
  // Cut: everything, scissors on the clip in the cut, duration on video/audio.
  await go('timeline')
  await page.waitForTimeout(400)
  const gC = await geom(), tC = await tiles()
  const clip = tC.find(t => t.id === CLIP), snd = tC.find(t => t.kind === 'audio')
  const refsCall = await page.evaluate(() => window.__fake.colRefCalls.slice(-1)[0] || null)
  PL.step(gC.col && gC.col.l === 0 && gC.slotId === 'timeline' && gC.slot.l >= gC.col.r - 1 && new Set(tC.map(t => t.kind)).size === 3,
    `${at} 1600: on Cut the column is left of the Timeline and shows every type ${JSON.stringify({ kinds: [...new Set(tC.map(t => t.kind))], col: gC.col, slot: gC.slot })}`)
  PL.step(clip && clip.cut && clip.dur === '0:06' && snd && snd.dur === '0:04' && refsCall && refsCall.project_ref.project_id === PROJECT.project_id,
    `${at} 1600: scissors on the clip the cut uses (POST /projects/timeline/refs), duration on video (0:06) and sound (0:04), as the board prints it ${JSON.stringify({ clip, snd, refsCall })}`)
  // Video and Audio have it; Script and Deliver do not.
  const where = {}
  for (const id of ['shoot', 'music', 'script']) { await go(id); const g = await geom(); where[id] = { col: Boolean(g.col), slot: g.slotId, left: g.col ? g.col.l : null, slotLeft: g.slot ? g.slot.l : null, strip: g.strip } }
  PL.step(where.shoot.col && where.music.col && where.shoot.slotLeft >= 256 && where.music.slotLeft >= 256 && !where.script.col && Object.values(where).every(w => !w.strip),
    `${at} 1600: Video and Audio have the column left of their slot, Script none on arrival (Changed by w20-plan: hidden by default there, not absent); no page has a bottom strip ${JSON.stringify(where)}`)
  // Hide/show per page (remembered).
  await go('image')
  await page.click(MC.HIDE_COL); await page.waitForTimeout(300)
  const hid = await geom()
  const rail = await page.evaluate(() => { const b = document.querySelector('[data-testid="media-col-show"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })
  await go('timeline'); const cutStill = await geom()
  await go('image')
  const saved = await page.evaluate(() => JSON.stringify(window.__storage['filmSuite.mediaColumn.visible']))
  await page.click(MC.SHOW_COL); await page.waitForTimeout(300)
  const back = await geom()
  PL.step(!hid.col && rail && rail.w >= 24 && rail.h >= 24 && hid.slot.l < 60 && cutStill.col && saved === '{"image":false}' && back.col && back.col.w === 256,
    `${at} 1600: Hide hides the column on Image only (a 24 px Show button stays, the slot takes the room); Cut keeps it; the choice is remembered per page ${JSON.stringify({ rail, slotL: hid.slot && hid.slot.l, saved })}`)
  // Click opens in Image (the old Recent click), double-click = large view, keyboard arrows.
  const item = id => `${COL} [data-testid="media-col-item"][data-job-id="${id}"] button`
  await page.click(item(VEND)); await page.waitForTimeout(700)
  const opened = await page.evaluate(id => ({ cur: (document.querySelector('[data-testid="media-column"] [aria-current="true"]') || { dataset: {} }).dataset.jobId, pic: Boolean(document.querySelector('[data-slot="image"] [data-testid="image-result"] img')) }), VEND)
  PL.step(opened.cur === VEND && opened.pic, `${at} 1600: a click on a picture on Image opens it on the stage and marks it current (the filmstrip's click) ${JSON.stringify(opened)}`)
  await page.dblclick(item(APPLE2)); await page.waitForSelector('[data-testid="lightbox"]', { timeout: 4000 }).catch(() => {})
  const lb = await page.evaluate(() => (document.querySelector('[data-testid="lb-count"]') || {}).textContent || '')
  PL.step(/^\d+ \/ \d+$/.test(lb), `${at} 1600: double-click opens the large view over the column's list (${lb})`)
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  await page.focus(item(VEND)); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(600)
  const kb = await page.evaluate(() => ({ focus: document.activeElement.closest('[data-job-id]') ? document.activeElement.closest('[data-job-id]').dataset.jobId : null, cur: (document.querySelector('[data-testid="media-column"] [aria-current="true"]') || { dataset: {} }).dataset.jobId }))
  PL.step(kb.focus && kb.focus !== VEND && kb.cur === kb.focus, `${at} 1600: → moves to the next tile and opens it in Image (as Left/Right did in Recent) ${JSON.stringify(kb)}`)
  // Drag payloads: a picture as application/x-fsh-bin (keyframes, Shoot slots); a clip as application/x-fs-take (timeline).
  const drag = await page.evaluate(([pic, clipSel]) => {
    const fire = sel => { const b = document.querySelector(sel); if (!b) return null; const dt = new DataTransfer(); b.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); const out = {}; for (const t of dt.types) out[t] = dt.getData(t); return { draggable: b.draggable, data: out } }
    return { pic: fire(pic), clip: fire(clipSel) }
  }, [item(VEND), item(CLIP)])
  await go('timeline')
  const dragClip = await page.evaluate(sel => { const b = document.querySelector(sel); if (!b) return null; const dt = new DataTransfer(); b.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); return { draggable: b.draggable, take: dt.getData('application/x-fs-take') } }, item(CLIP))
  const picBin = drag.pic && drag.pic.data['application/x-fsh-bin'] ? JSON.parse(drag.pic.data['application/x-fsh-bin']) : null
  const clipTake = dragClip && dragClip.take ? JSON.parse(dragClip.take) : null
  PL.step(picBin && picBin.id === VEND && picBin.kind === 'image' && clipTake && clipTake.ref === CLIP && dragClip.draggable,
    `${at} 1600: drag payloads as Media/Bin: a picture carries application/x-fsh-bin (keyframes, Shoot slots), a clip application/x-fs-take (the timeline) ${JSON.stringify({ picBin, clipTake })}`)
  // ===== Item 2 (lane w4-library, board E5-A): Media -> Cut source. On Cut a pick sets $cutSourceRequest {ref, label} =====
  const atomOf = sel => page.evaluate(s => { const e = document.querySelector(s); return e && e.__cutSourceRequest ? { has: true, v: e.__cutSourceRequest.get() } : { has: false, v: null } }, sel)
  const atomReset = sel => page.evaluate(s => { const e = document.querySelector(s); if (e && e.__cutSourceRequest) e.__cutSourceRequest.set(null) }, sel)
  await atomReset(COL)
  await page.click(item(CLIP)); await page.waitForTimeout(300)
  const cs1 = await atomOf(COL)
  await atomReset(COL)
  await page.click(item(APPLE2)); await page.waitForTimeout(300)
  const cs2 = await atomOf(COL)
  const cutLabel = await page.evaluate(sel => document.querySelector(sel).getAttribute('aria-label'), item(CLIP))
  const stillCut = await pageAttr()
  PL.step(cs1.has && cs1.v && cs1.v.ref === CLIP && typeof cs1.v.label === 'string' && cs1.v.label.length > 0 && Object.keys(cs1.v).sort().join() === 'label,ref' && cs2.v && cs2.v.ref === APPLE2 && /^Open .+ in the Source viewer$/.test(cutLabel) && stillCut.page === 'timeline' && stillCut.screen === 'module',
    `${at} 1600: on Cut a click on a clip in the column sets $cutSourceRequest {ref, label} (the clip; a picture likewise), the tile says "Open … in the Source viewer", Cut stays open ${JSON.stringify({ cs1: cs1.v, cs2: cs2.v, cutLabel })}`)
  // The library on Cut: a click on a tile sets the same atom (and selects it).
  await atomReset(COL)
  await MC.openLibrary(page); await page.waitForTimeout(600)
  await page.click(`[data-testid="film-suite-media"] [data-testid="media-tile"][data-id="${CLIP}"]`); await page.waitForTimeout(300)
  const cs3 = await atomOf('[data-testid="film-suite-media"]')
  const libSel = await page.evaluate(id => (document.querySelector(`[data-testid="film-suite-media"] [data-testid="media-tile"][data-id="${id}"]`) || { getAttribute: () => null }).getAttribute('aria-pressed'), CLIP)
  // Agent parity: media_select in the library on Cut is the same pick (answers opened cut_source).
  await atomReset('[data-testid="film-suite-media"]')
  const agentPick = await page.evaluate(async ([a, p]) => {
    const B = window.__fm.bridge
    const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
    const now = Date.now() / 1000
    B.pending.push({ schema: 'studio.suite-ui-action/1', action_id: id, window_id: B.window, action: a, payload: p, created_at: now, expires_at: now + 30 })
    // the backend's push hint for a queued action (in push mode the bridge reads actions only on it)
    if (window.__emit) window.__emit('bridge.action', { surface: 'suite', window_id: B.window, action_id: id })
    for (let i = 0; i < 160; i++) { const x = B.acks.find(y => y.action_id === id); if (x) return x.ack; await new Promise(r => setTimeout(r, 50)) }
    return null
  }, ['media_select', { id: APPLE2 }])
  await page.waitForTimeout(300)
  const cs4 = await atomOf('[data-testid="film-suite-media"]')
  await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  PL.step(cs3.v && cs3.v.ref === CLIP && libSel === 'true' && agentPick && agentPick.ok && agentPick.applied.opened === 'cut_source' && cs4.v && cs4.v.ref === APPLE2,
    `${at} 1600: in the library on Cut a click sets the same $cutSourceRequest and selects the tile; the agent's media_select answers opened cut_source and sets it too ${JSON.stringify({ cs3: cs3.v, libSel, agentPick: agentPick && agentPick.applied, cs4: cs4.v })}`)
  // Not on Cut: a pick never asks the Cut viewer.
  await atomReset(COL)
  await go('image'); await page.click(item(VEND)); await page.waitForTimeout(400)
  const cs5 = await atomOf(COL)
  await go('timeline')
  PL.step(cs5.has && cs5.v === null, `${at} 1600: on Image a click opens the picture there and leaves $cutSourceRequest unset ${JSON.stringify(cs5)}`)
  // A clip click on Cut selects it (no Image open); G opens Media with the same filter and selection; Esc returns.
  await page.click(item(CLIP)); await page.waitForTimeout(300)
  await mediaToggle(page, ['image', 'audio'], COL + ' '); await page.waitForTimeout(300) /* Changed by w32-fix5 GEM-202: the two toggles off = Videos ticked */
  const onlyVideo = await page.evaluate(c => document.querySelector(c).dataset.types, COL)
  await page.focus(item(CLIP)); await page.keyboard.press('g'); await page.waitForTimeout(800)
  const inMedia = await pageAttr()
  // Board E3-A: the library's type toggles (were the facet chips) carry the column's types.
  // Design change w36-media (board v2): the library's Type is one select (All types | Pictures | Videos | Sound)
  const md = await page.evaluate(() => ({ sel: (document.querySelector('[data-testid="film-suite-media"] [data-testid="media-tile"][aria-pressed="true"]') || { dataset: {} }).dataset.id, type: (document.querySelector('[data-testid="film-suite-media"] select[data-testid="media-lib-type"]') || {}).value || [...document.querySelectorAll('[data-testid="film-suite-media"] [data-testid^="media-lib-type-"][aria-pressed="true"]')].map(b => b.dataset.type).join(',') }))
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  const backFromMedia = await pageAttr()
  PL.step(onlyVideo === 'video' && inMedia.screen === 'media' && md.sel === CLIP && md.type === 'video' && backFromMedia.screen === 'module' && backFromMedia.page === 'timeline',
    `${at} 1600: G opens the Media screen with the column's filter (video) and selection (the clip); Esc returns to Cut ${JSON.stringify({ onlyVideo, inMedia, md, backFromMedia })}`)
  await MC.openLibrary(page); await page.waitForTimeout(600)
  const enl = await pageAttr()
  await page.click(BAR + ' [data-testid="film-suite-media-tab"]'); await page.waitForTimeout(400)
  PL.step(enl.screen === 'media' && (await pageAttr()).screen === 'module', `${at} 1600: the column's Enlarge opens the same Media screen; the bar's Media button returns`)
  // ===== Item 1 (lane w4-library, board E3-A): the library lies OVER the page, one state with the column =====
  const LIB = '[data-testid="film-suite-media"]'
  const libGeom = () => page.evaluate(([l, c]) => {
    const host = document.querySelector('#page').getBoundingClientRect()
    const r = e => { if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return { l: Math.round(b.left - host.left), r: Math.round(b.right - host.left), t: Math.round(b.top - host.top), b: Math.round(b.bottom - host.top), w: Math.round(b.width), h: Math.round(b.height) } }
    const lib = document.querySelector(l)
    const slot = document.querySelector('[data-slot="timeline"]')
    return { lib: r(lib), bins: r(lib && lib.querySelector('[data-testid="media-bins"]')), tools: r(lib && lib.querySelector('[data-testid="media-lib-tools"]')), detail: r(lib && lib.querySelector('[data-testid="media-detail"]')), grid: r(lib && lib.querySelector('[data-testid="media-grid"]')),
      col: r(document.querySelector(c)), cutMounted: Boolean(slot && slot.querySelector('*')), cutHidden: slot ? slot.hidden : null, rowW: Math.round(document.querySelector('[data-testid="film-suite-row"]').getBoundingClientRect().width),
      binList: lib ? [...lib.querySelectorAll('[data-testid="media-bin"]')].map(b => b.dataset.bin + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')) : [],
      views: lib ? [...lib.querySelectorAll('[data-testid^="media-lib-view-"]')].map(b => b.dataset.view + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')) : [] }
  }, [LIB, COL])
  await mediaToggle(page, ['image', 'audio'], COL + ' ')
  await page.waitForTimeout(200)
  // Column state first: search "harbour" (every type); then Enlarge.
  await mediaBin(page, 'all', COL + ' ')
  // Design change w36-media GEM-217: search sits at the top of the Filter menu
  await page.click(COL + ' [data-testid="media-col-filter"]'); await page.fill(COL + ' [data-testid="media-col-search"]', 'harbour'); await page.waitForTimeout(300)
  await page.keyboard.press('Escape'); await page.waitForFunction(c => !document.querySelector(c + ' .fmc-pop'), COL, { timeout: 2000 }).catch(() => {})
  const colIds = await page.evaluate(c => [...document.querySelectorAll(c + ' [data-testid="media-col-item"]')].map(e => e.dataset.jobId), COL)
  await MC.openLibrary(page); await page.waitForTimeout(700)
  const L1 = await libGeom()
  const libState = await page.evaluate(l => ({ q: document.querySelector(l + ' [data-testid="media-search"]').value, types: ((document.querySelector(l + ' select[data-testid="media-lib-type"]') || {}).value === 'all' ? ['image', 'video', 'audio'] : [(document.querySelector(l + ' select[data-testid="media-lib-type"]') || {}).value]), ids: [...document.querySelectorAll(l + ' [data-testid="media-tile"]')].map(e => e.dataset.id) }), LIB)
  PL.step(L1.lib && L1.lib.l === 0 && L1.lib.w === L1.rowW && !L1.col && L1.cutMounted && L1.cutHidden === false && L1.bins && L1.bins.l === 0 && L1.tools && L1.tools.l === 0 && L1.tools.b <= L1.bins.t + 1 /* design change w36-media: the one bar spans the page above the sidebar */ && !L1.detail /* design change w36-media GEM-232: no inspector without a selection */ && L1.grid && L1.grid.l >= L1.bins.r - 1 && L1.grid.r <= L1.lib.r + 1,
    `${at} 1600: Enlarge lays the library over the page (x 0, the row's full ${L1.rowW} px; the Cut page stays mounted and shown underneath), bins left, search/filter/sort on top, grid to the right edge (details only with a selection) ${JSON.stringify(L1)}`)
  PL.step(libState.q === 'harbour' && JSON.stringify(libState.types) === '["image","video","audio"]' && colIds.length > 0 && colIds.every(id => libState.ids.includes(id)) && JSON.stringify(L1.binList.slice(0, 4)) === '["all*","kept","cut","uncut"]' && JSON.stringify(L1.views) === '["grid*","list","loupe","compare"]' /* design change w36-media: List (GEM-213); Compare is "Side by side" */,
    `${at} 1600: the library opens with the column's bin, search and types (one state): the column's ${colIds.length} items are its tiles; bins All* / Kept / In the cut / Not in the cut …; views Grid* · Loupe · Compare ${JSON.stringify({ libState, colIds, bins: L1.binList, views: L1.views })}`)
  // Library -> column: bin Kept and a selection in the library show in the column after Esc.
  await page.fill(LIB + ' [data-testid="media-search"]', ''); await page.waitForTimeout(200)
  await page.click(LIB + ' [data-testid="media-bin"][data-bin="kept"]'); await page.waitForTimeout(400)
  const keptLib = await page.evaluate(l => [...document.querySelectorAll(l + ' [data-testid="media-tile"]')].map(e => e.dataset.id), LIB)
  if (keptLib[0]) await page.click(`${LIB} [data-testid="media-tile"][data-id="${keptLib[0]}"]`)
  await page.waitForTimeout(300)
  await page.keyboard.press('Escape'); await page.waitForTimeout(500)
  const backCol = await page.evaluate(c => ({ bin: document.querySelector(c).dataset.bin, sel: (document.querySelector(c + ' .fmc-cell.is-selected') || { dataset: {} }).dataset.jobId || null, q: (document.querySelector(c + ' [data-testid="media-col-search"]') || { value: '' }).value }), COL)
  const backAttr = await pageAttr()
  PL.step(keptLib.length >= 1 && backAttr.screen === 'module' && backAttr.page === 'timeline' && backCol.bin === 'kept' && backCol.sel === keptLib[0] && backCol.q === '',
    `${at} 1600: the library's bin (Kept), search and selection are the column's: Esc returns to Cut and the column shows Kept with the same item selected ${JSON.stringify({ keptLib: keptLib.length, backCol, backAttr })}`)
  // Views: Loupe shows the selected item large with the strip; Compare shows A | B marked in the strip; Esc leaves Compare.
  await mediaBin(page, 'all', COL + ' '); await page.waitForTimeout(200)
  await page.keyboard.press('g'); await page.waitForTimeout(600)
  await page.selectOption(LIB + ' select[data-testid="media-lib-type"]', 'image') // design change w36-media: Type is one select (was toggles)
  await page.waitForTimeout(200)
  const pics = await page.evaluate(l => [...document.querySelectorAll(l + ' [data-testid="media-tile"][data-kind="image"]')].map(e => e.dataset.id), LIB)
  if (pics[1]) await page.click(`${LIB} [data-testid="media-tile"][data-id="${pics[1]}"]`)
  await page.click(LIB + ' [data-testid="media-lib-view-loupe"]'); await page.waitForTimeout(500)
  const loupe = await page.evaluate(l => { const s = document.querySelector(l + ' [data-testid="media-loupe-stage"]'); const r = s && s.getBoundingClientRect(); return { view: document.querySelector(l).dataset.view, id: s && s.dataset.id, w: r ? Math.round(r.width) : 0, h: r ? Math.round(r.height) : 0, strip: document.querySelectorAll(l + ' [data-testid="media-strip-item"]').length, on: (document.querySelector(l + ' [data-testid="media-strip-item"][aria-pressed="true"]') || { dataset: {} }).dataset.id, img: Boolean(s && s.querySelector('img')) } }, LIB)
  await page.focus(`${LIB} [data-testid="media-strip-item"][data-id="${loupe.on}"]`).catch(() => {})
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(400)
  const loupe2 = await page.evaluate(l => (document.querySelector(l + ' [data-testid="media-loupe-stage"]') || { dataset: {} }).dataset.id, LIB)
  PL.step(loupe.view === 'loupe' && loupe.id === pics[1] && loupe.on === pics[1] && loupe.w >= 600 && loupe.h >= 300 && loupe.img && loupe.strip >= 3 && loupe2 && loupe2 !== pics[1],
    `${at} 1600: Loupe shows the selected picture large (${loupe.w}x${loupe.h}) with the results in a strip, the selection marked; → moves on ${JSON.stringify({ loupe, loupe2 })}`)
  await PL.shot('library-loupe-1600-dark')
  await page.click(LIB + ' [data-testid="media-lib-view-compare"]'); await page.waitForTimeout(600)
  const cmp = await page.evaluate(l => ({ view: document.querySelector(l).dataset.view, figs: document.querySelectorAll(l + ' [data-testid="media-compare"] figure').length, ab: [...document.querySelectorAll(l + ' [data-testid="media-strip-ab"]')].map(b => b.textContent) }), LIB)
  PL.step(cmp.view === 'compare' && cmp.figs === 2 && JSON.stringify(cmp.ab) === '["A","B"]', `${at} 1600: Compare shows two pictures side by side, A | B marked in the strip ${JSON.stringify(cmp)}`)
  await PL.shot('library-compare-1600-dark')
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  const afterCmp = await page.evaluate(l => (document.querySelector(l) || { dataset: {} }).dataset.view || null, LIB)
  await page.click(LIB + ' [data-testid="media-lib-view-grid"]').catch(() => {}); await page.waitForTimeout(300)
  await PL.shot('library-grid-1600-dark')
  for (const mode of ['dark', 'light']) {
    await theme(page, mode); await page.waitForTimeout(150)
    const m = await audit(page, LIB + ' [data-testid="media-bins"]')
    const t2 = await audit(page, LIB + ' [data-testid="media-lib-tools"]')
    PL.step(m && t2 && m.n >= 4 && [m, t2].every(x => x.lowC.length === 0 && x.small.length === 0 && x.lowCtl.length === 0 && x.roundCtl.length === 0 && x.sizes.every(px => [11, 12, 14].includes(px))),
      `${at} 1600 ${mode}: library bins and tools text ${JSON.stringify([m && m.sizes, t2 && t2.sizes])} px, contrast >= 4.5:1 (lowest ${m && m.minC} / ${t2 && t2.minC}), controls >= 24 px, radius <= 4 px ${JSON.stringify([m, t2].map(x => x && { low: x.lowC.slice(0, 2), ctl: x.lowCtl.slice(0, 2), round: x.roundCtl.slice(0, 2) }))}`)
    await PL.shot(`library-grid-1600-${mode}`)
  }
  await theme(page, 'dark')
  await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  PL.step(afterCmp === 'grid' && (await pageAttr()).screen === 'module', `${at} 1600: Esc leaves Compare first (back to Grid), the next Esc returns to the page ${JSON.stringify({ afterCmp })}`)
  await mediaToggle(page, ['video', 'audio'], COL + ' ')
  // View menu: Show rejected brings the rejected picture; tile size; names.
  await go('image')
  await page.click(COL + ' [data-testid="media-col-filter"]'); await page.waitForTimeout(200) // w36-media GEM-217: the view options sit in the Filter menu
  const menu = await page.evaluate(c => [...document.querySelectorAll(c + ' [data-testid="media-col-view-menu"] label, ' + c + ' [data-testid="media-col-view-menu"] [role="group"] > span:first-child')].map(e => e.textContent.trim()), COL)
  await page.click(COL + ' [data-testid="media-col-opt-showRejected"]'); await page.waitForTimeout(400)
  const withRej = (await tiles()).some(t => t.id === REJ)
  const rejCall = await page.evaluate(() => (window.__fake.colRejCalls || []).slice(-1)[0] || null)
  await page.click(COL + ' [data-testid="media-col-opt-showRejected"]'); await page.waitForTimeout(200)
  await page.click(COL + ' [data-testid="media-col-opt-groupTakes"]'); await page.waitForTimeout(300)
  const ungrouped = (await tiles()).filter(t => [T1, T2, T3].includes(t.id)).length
  await page.click(COL + ' [data-testid="media-col-view-reset"]'); await page.waitForTimeout(300)
  await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  PL.step(/Sort/.test(menu.join('|')) && /Tile size/.test(menu.join('|')) && menu.includes('Group takes') && menu.includes('Show names') && menu.includes('Show rejected') && withRej && rejCall && rejCall.mark === 'rejected' && ungrouped === 3,
    `${at} 1600: View menu: Sort, Tile size, Group takes, Show names, Show rejected (reads /media/feed mark=rejected and brings the rejected back); Group takes off shows the 3 pictures; Reset view resets ${JSON.stringify({ menu, withRej, ungrouped })}`)
  // A running take shows its time and progress (the bar's jobs: one running Image job).
  const run = await page.evaluate(c => { const r = document.querySelector(c + ' [data-testid="media-col-running"]'); return r ? { t: r.querySelector('.fmc-badge').textContent, bar: Boolean(r.querySelector('[role="progressbar"]')) } : null }, COL)
  PL.step(run && /\d+:\d\d|Waiting/.test(run.t) && run.bar, `${at} 1600: a running take shows its time and a progress bar ${JSON.stringify(run)}`)
  // VID-211 on the column: the Jobs list's own rows (normalizeListedJob) feed the running tiles, so a take whose cancel is
  // kept but not settled (cancel_pending) reads "Will be cancelled" there as in its Jobs row: no clock, no progress bar,
  // and it leaves the footer's "N running". A waiting take of the same line keeps "Waiting".
  const PEND = 'studio:' + 'f1'.repeat(16), WAIT = 'studio:' + 'f2'.repeat(16)
  await page.evaluate(([p, w]) => { const now = Date.now() / 1000; window.__fake.extraJobs = [
    { module: 'shoot', job_id: p, state: 'queued', raw_state: 'waiting', label: 'Harbour crane at dusk', target_id: 'minimax-h3-t2v', created_at: now - 20, started_at: null, finished_at: null, error: null, position: null, cancel_pending: true, reason_text: 'This take is still being started; the cancel is kept: it will be cancelled on the engine once it has started.' },
    { module: 'shoot', job_id: w, state: 'queued', raw_state: 'waiting', label: 'Rain on the tram window', target_id: 'minimax-h3-t2v', created_at: now - 10, started_at: null, finished_at: null, error: null, position: 1, line_total: 1 }]
    if (window.__emit) window.__emit('jobs.changed', { job_ids: [p, w], reason: 'cancel' }) }, [PEND, WAIT])
  await go('shoot')
  const runTile = id => page.evaluate(([c, i]) => { const r = document.querySelector(`${c} [data-testid="media-col-running"][data-job-id="${i}"]`); if (!r) return null; const w = r.querySelector('[data-testid="media-col-run-word"]'), f = r.querySelector('.fmc-frame')
    const inFrame = e => { const a = e.getBoundingClientRect(), b = f.getBoundingClientRect(); return a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && a.top >= b.top - 0.5 && a.bottom <= b.bottom + 0.5 }
    return { word: w ? w.textContent : null, bar: Boolean(r.querySelector('[role="progressbar"]')), glyph: Boolean(r.querySelector('[data-testid="media-col-run-kind"]')), pending: r.dataset.cancelPending || null, title: r.getAttribute('title'), fits: Boolean(w && f) && w.scrollWidth <= w.clientWidth + 1 && w.scrollHeight <= w.clientHeight + 1 && inFrame(w) } }, [COL, id])
  await page.waitForFunction(([c, i]) => Boolean(document.querySelector(`${c} [data-testid="media-col-running"][data-job-id="${i}"][data-cancel-pending="true"]`)), [COL, PEND], { timeout: 12000 }).catch(() => {})
  const pendTile = await runTile(PEND), waitTile = await runTile(WAIT)
  const pendFoot = await footer()
  PL.step(pendTile && pendTile.word === 'Will be cancelled' && !pendTile.bar && !pendTile.glyph && pendTile.pending === 'true' && /Will be cancelled/.test(pendTile.title || '') && pendTile.fits && waitTile && waitTile.word === 'Waiting' && !waitTile.bar && waitTile.glyph,
    `${at} 1600 Video: a take whose cancel is not settled reads "Will be cancelled" on its running tile (no clock, no bar, whole inside the frame where the kind glyph sits), the waiting take beside it "Waiting" ${JSON.stringify({ pendTile, waitTile })}`)
  const liveOf = f => { const m = /(\d+) running/.exec(f || ''); return m ? Number(m[1]) : 0 }
  const runTilesNow = await page.evaluate(c => document.querySelectorAll(c + ' [data-testid="media-col-running"]').length, COL)
  PL.step(liveOf(pendFoot) === runTilesNow - 1, `${at} 1600 Video: the footer's "N running" leaves the take that will be cancelled out (${runTilesNow} tiles, footer "${pendFoot}")`)
  await PL.shot('mediacol-will-be-cancelled-1600-dark')
  await page.evaluate(() => { window.__fake.extraJobs = []; if (window.__emit) window.__emit('jobs.changed', { job_ids: [], reason: 'cancel' }) })
  await go('image')
  // Agent parity.
  await page.waitForFunction(() => window.__fm.bridge.states.some(s => s.media), null, { timeout: 6000 }).catch(() => {})
  await page.waitForTimeout(500)
  const st = await lastBridge(page)
  const m0 = st && st.media
  PL.step(m0 && m0.visible === true && m0.bin === 'all' && JSON.stringify(m0.types) === '["image"]' && m0.count === Number((await footer()).split(' of ')[0]) && m0.total === Number((await footer()).split(' of ')[1].split(' ')[0]) && 'query' in m0 && 'sort' in m0 && 'selected' in m0,
    `${at} 1600: continuo_suite_state carries media {visible, bin, types, query, sort, count, total, selected} = the footer ${JSON.stringify(m0)}`)
  const agent = (action, payload) => page.evaluate(async ([a, p]) => {
    const B = window.__fm.bridge
    const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
    const now = Date.now() / 1000
    B.pending.push({ schema: 'studio.suite-ui-action/1', action_id: id, window_id: B.window, action: a, payload: p, created_at: now, expires_at: now + 30 })
    // the backend's push hint for a queued action (in push mode the bridge reads actions only on it)
    if (window.__emit) window.__emit('bridge.action', { surface: 'suite', window_id: B.window, action_id: id })
    for (let i = 0; i < 160; i++) { const x = B.acks.find(y => y.action_id === id); if (x) return x.ack; await new Promise(r => setTimeout(r, 50)) }
    return null
  }, [action, payload])
  const a1 = await agent('media_filter', { bin: 'kept', query: '' }); await page.waitForTimeout(500)
  const ui1 = await page.evaluate(c => ({ bin: document.querySelector(c).dataset.bin, n: document.querySelectorAll(c + ' [data-testid="media-col-item"]').length }), COL)
  const a2 = await agent('media_select', { id: APPLE2 }); await page.waitForTimeout(700)
  const a2b = await agent('media_select', { id: APPLE9 }); await page.waitForTimeout(200)
  await agent('media_filter', { bin: 'all' }); await page.waitForTimeout(300)
  const a3 = await agent('media_select', { id: APPLE9 }); await page.waitForTimeout(700)
  const ui3 = await page.evaluate(c => (document.querySelector(c + ' [aria-current="true"]') || { dataset: {} }).dataset.jobId, COL)
  const a4 = await agent('media_toggle', { visible: false }); await page.waitForTimeout(400)
  const hidAgent = !(await geom()).col
  const st4 = await lastBridge(page)
  const a5 = await agent('media_toggle', { visible: true }); await page.waitForTimeout(400)
  await go('script')
  // Changed by w20-plan (planning board round 2 panels 2/10, owner-approved variant A): Script has the column, hidden by
  // default (step above: no column on arrival); media_toggle shows it there like on every column page and hides it again.
  const a6 = await agent('media_toggle', { visible: true })
  const st6 = await lastBridge(page)
  const shownScript = Boolean((await geom()).col)
  const a7 = await agent('media_toggle', { visible: false })
  const goneScript = !(await geom()).col
  await go('image')
  PL.step(a1 && a1.ok && ui1.bin === 'kept' && ui1.n >= 1 && a2 && a2.ok === false && a2.reason_code === 'media_not_shown' && a3 && a3.ok && a3.applied.opened === 'image' && ui3 === APPLE9,
    `${at} 1600: media_filter sets the bin the dropdown shows; media_select of an item outside the bin is refused (media_not_shown); media_select opens the picture in Image like a click ${JSON.stringify({ a1, ui1, a2: a2 && a2.reason_code, a3: a3 && a3.applied, ui3 })}`)
  PL.step(a4 && a4.ok && hidAgent && st4.media.visible === false && a5 && a5.ok && (await geom()).col && a6 && a6.ok === true && st6.media && st6.media.visible === true && shownScript && a7 && a7.ok === true && goneScript,
    `${at} 1600: media_toggle hides and shows like Hide/Show; on Script (Changed by w20-plan: the column exists there, hidden by default) it shows and hides the same way ${JSON.stringify({ a4: a4 && a4.applied, a6: a6 && a6.applied, a7: a7 && a7.applied, shownScript, goneScript })}`)
  const ackP = await agentOpenPage(page, 'timeline'); await page.waitForTimeout(300)
  PL.step(ackP && ackP.ok, `${at} 1600: open_page still answers after the media actions`)
  await go('image')

  // ===== Item 3 (lane w4-library, the design notes): a file dropped on the column or the
  // library lands in Media › Imported (POST /projects/image-producer/import), with a preview; Esc cancels. =====
  const dragFiles = (sel, type, files) => page.evaluate(([s, ty, fs]) => {
    const el = document.querySelector(s); if (!el) return false
    const dt = new DataTransfer()
    for (const f of fs) dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], f.name, { type: f.type }))
    el.dispatchEvent(new DragEvent(ty, { bubbles: true, cancelable: true, dataTransfer: dt }))
    return true
  }, [sel, type, files])
  const veil = sel => page.evaluate(s => { const v = document.querySelector(s + ' [data-testid="media-drop-veil"]'); if (!v) return null; const r = v.getBoundingClientRect(), p = document.querySelector(s).getBoundingClientRect(); return { text: v.textContent, inside: r.left >= p.left - 0.5 && r.right <= p.right + 0.5 && r.top >= p.top - 0.5 && r.bottom <= p.bottom + 0.5, w: Math.round(r.width) } }, sel)
  const imports = () => page.evaluate(() => window.__fm.imports.map(i => i.file_name))
  const TWO = [{ name: 'beacon.png', type: 'image/png' }, { name: 'notes.txt', type: 'text/plain' }]
  const GRID = COL + ' [data-testid="media-col-grid"]'
  const imp0 = (await imports()).length
  await dragFiles(GRID, 'dragenter', TWO); await page.waitForTimeout(200)
  const v1 = await veil(COL)
  await PL.shot('library-drop-veil-1600-dark')
  await page.keyboard.press('Escape'); await page.waitForTimeout(200)
  const v2 = await veil(COL)
  await dragFiles(GRID, 'drop', TWO); await page.waitForTimeout(600)
  const afterCancel = (await imports()).length
  const cancelNote = await page.evaluate(c => (document.querySelector(c + ' [data-testid="media-drop-note"]') || {}).textContent || '', COL)
  PL.step(v1 && v1.text === 'Import 1 picture into Media › Imported · 1 other file skipped · Esc cancels' && v1.inside && !v2 && afterCancel === imp0 && cancelNote === 'Drop cancelled.',
    `${at} 1600: files over the column show what happens ("${v1 && v1.text}", inside the column); Esc cancels: the veil goes and the drop after it imports nothing (${afterCancel - imp0}) ${JSON.stringify({ v1, v2, cancelNote })}`)
  await dragFiles(GRID, 'dragenter', TWO); await page.waitForTimeout(150)
  await dragFiles(GRID, 'drop', TWO); await page.waitForTimeout(900)
  const im1 = await imports()
  const colAfter = await page.evaluate(c => ({ bin: document.querySelector(c).dataset.bin, note: (document.querySelector(c + ' [data-testid="media-drop-note"]') || {}).textContent || '', veil: Boolean(document.querySelector(c + ' [data-testid="media-drop-veil"]')) }), COL)
  const keys = await page.evaluate(() => window.__fm.imports.slice(-1)[0].keys)
  PL.step(im1.length === imp0 + 1 && im1[im1.length - 1] === 'beacon.png' && JSON.stringify(keys) === '["data_b64","file_name","operation_id","owner_scope","schema"]' && colAfter.bin === 'imported' && !colAfter.veil && /^1 picture imported into Imported\. Not imported \(pictures only\): notes\.txt\.$/.test(colAfter.note),
    `${at} 1600: the drop imports the picture through POST /projects/image-producer/import (the Import… route, bytes as data_b64), the column shows Media › Imported, the text file is named as not imported ${JSON.stringify({ im1: im1.slice(imp0), keys, colAfter })}`)
  // The library takes a drop the same way.
  await mediaBin(page, 'all', COL + ' '); await page.waitForTimeout(200)
  await page.keyboard.press('g'); await page.waitForTimeout(600)
  const LIBS = '[data-testid="film-suite-media"]'
  await dragFiles(LIBS + ' [data-testid="media-grid"]', 'dragenter', [{ name: 'harbour.jpg', type: 'image/jpeg' }]); await page.waitForTimeout(200)
  const lv = await veil(LIBS)
  await dragFiles(LIBS + ' [data-testid="media-grid"]', 'drop', [{ name: 'harbour.jpg', type: 'image/jpeg' }]); await page.waitForTimeout(900)
  const im2 = await imports()
  const libBin = await page.evaluate(l => document.querySelector(l).dataset.bin, LIBS)
  await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  PL.step(lv && lv.text === 'Import 1 picture into Media › Imported · Esc cancels' && lv.inside && im2[im2.length - 1] === 'harbour.jpg' && im2.length === im1.length + 1 && libBin === 'imported',
    `${at} 1600: the library previews and takes a drop the same way and shows Imported ${JSON.stringify({ lv, last: im2[im2.length - 1], libBin })}`)
  await mediaBin(page, 'all', COL + ' '); await page.waitForTimeout(200)
  // ===== Item 4 (lane w4-library, board E21 panel 3): "Assign to shot…" in the column's item menu for pictures
  // when the project has a script; it opens the script's shot picker; the choice is a Media mark (tag shot:<shot id>,
  // lane w5-script item 2: the stable id of derived.shots, no longer shot:<scene>.<n>). =====
  await go('image')
  const menuOf = async id => { await page.click(item(id), { button: 'right' }); await page.waitForTimeout(250); return page.evaluate(() => [...document.querySelectorAll('[data-testid="media-col-menu"] [role="menuitem"]')].map(b => b.textContent)) }
  const noScriptMenu = await menuOf(VEND)
  await page.keyboard.press('Escape'); await page.waitForTimeout(150)
  const sv = shotScriptView()
  await page.evaluate(([pid, view]) => { window.__fm.script[pid] = { revision: 3, view } }, [PROJECT.project_id, sv])
  await page.evaluate(pid => window.__emit && window.__emit('script.changed', { project_id: pid }), PROJECT.project_id); await page.waitForTimeout(600)
  const writes0 = await page.evaluate(() => (window.__fake.colWrites || []).length)
  const picMenu = await menuOf(VEND)
  await page.click('[data-testid="media-col-menu-assign"]'); await page.waitForTimeout(400)
  const picker = await page.evaluate(() => { const d = document.querySelector('[data-testid="media-shot-picker"]'); if (!d) return null; const r = d.getBoundingClientRect(); return { scenes: [...d.querySelectorAll('[data-scene]')].map(s => s.querySelector('h4').textContent), shots: [...d.querySelectorAll('[data-testid="media-shot"]')].map(b => ({ label: b.textContent, tag: b.dataset.tag, h: Math.round(b.getBoundingClientRect().height) })), modal: d.getAttribute('aria-modal'), focus: document.activeElement && document.activeElement.dataset.testid, w: Math.round(r.width) } })
  const SCN = sv.state.order.find(x => typeof x === 'string')
  const SH1 = sv.derived.shots[0].id
  PL.step(JSON.stringify(noScriptMenu) === '["Open in Image","Open large","Use as reference…"]' && JSON.stringify(picMenu) === '["Open in Image","Open large","Use as reference…","Assign to shot…"]' && picker && JSON.stringify(picker.scenes) === '["1 EXT. HARBOUR - DAWN","2 INT. BUS - NIGHT"]' && JSON.stringify(picker.shots.map(s => s.label)) === '["1.1 · WIDE ON THE QUAY","1.2 · CLOSE ON THE LETTER"]' && picker.shots[0].tag === `shot:${SH1}` && /^sh-[0-9a-f]{8}$/.test(SH1) && sv.derived.shots[0].scene === SCN && picker.shots.every(s => s.h >= 24) && picker.modal === 'true' && picker.focus === 'media-shot',
    `${at} 1600: the item menu of a picture offers "Assign to shot…" only when the project has a script; it opens the script's shot picker (scenes in order, shots numbered scene.n from the script's Shot lines), focus on the first shot ${JSON.stringify({ noScriptMenu, picMenu, picker })}`)
  await PL.shot('library-shot-picker-1600-dark')
  await page.click('[data-testid="media-shot"]'); await page.waitForTimeout(600)
  const wrote = await page.evaluate(() => { const c = window.__fake.colWrites || []; return c.length ? c[c.length - 1] : null })
  const after4 = await page.evaluate(() => ({ picker: Boolean(document.querySelector('[data-testid="media-shot-picker"]')), note: (document.querySelector('[data-testid="media-shot-note"]') || {}).textContent || '', image: document.querySelector('[data-testid="film-suite-page"]').dataset.page }))
  // Pinned in checks/fixtures/media-shot-assign.json (shot id as <shot>), replayed by tests/backend/test_media_shot_assign.py.
  const pinned = JSON.parse(require('fs').readFileSync(require('path').resolve(__dirname, '..', 'fixtures', 'media-shot-assign.json'), 'utf8'))
  PL.step(wrote && JSON.stringify(wrote.changes) === JSON.stringify([{ item_id: VEND, tags: [`shot:${SH1}`] }]) && JSON.stringify(wrote.changes).split(SH1).join('<shot>') === JSON.stringify(pinned.changes) && !after4.picker && after4.note === 'Assigned to shot 1.1 · WIDE ON THE QUAY.' && after4.image === 'image',
    `${at} 1600: choosing a shot writes the Media mark tag shot:<shot id> through POST /media/marks/write (the agent's continuo_media_marks_write; replayed by test_media_shot_assign.py), closes the picker, says where it went; nothing happens in Image ${JSON.stringify({ wrote: wrote && wrote.changes, after4 })}`)
  // Esc closes the picker without writing; a clip offers no Assign.
  await page.click(item(VEND), { button: 'right' }); await page.click('[data-testid="media-col-menu-assign"]'); await page.waitForTimeout(300)
  const pressedNow = await page.evaluate(() => (document.querySelector('[data-testid="media-shot"][aria-pressed="true"]') || { dataset: {} }).dataset.tag || '')
  const nW = await page.evaluate(() => (window.__fake.colWrites || []).length)
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  const escPick = await page.evaluate(() => Boolean(document.querySelector('[data-testid="media-shot-picker"]')))
  const nW2 = await page.evaluate(() => (window.__fake.colWrites || []).length)
  await go('timeline')
  const clipMenu = await menuOf(CLIP)
  await page.keyboard.press('Escape'); await page.waitForTimeout(150)
  await go('image')
  PL.step(pressedNow === `shot:${SH1}` && !escPick && nW2 === nW && JSON.stringify(clipMenu) === '["Open large","Keep","Delete…"]' && writes0 >= 0,
    `${at} 1600: the picker marks the shot the picture already has; Esc closes it without a write; a clip's menu has no Assign (Open large, Keep: lane p7-vid VID-100; Delete… for a generated take) ${JSON.stringify({ pressedNow, escPick, clipMenu })}`)
  // Themes at 1600: text sizes, AA contrast, controls >= 24 px, radius <= 4 px.
  for (const mode of ['dark', 'light']) {
    await theme(page, mode); await page.waitForTimeout(150)
    const m = await audit(page, COL)
    PL.step(m && m.n >= 4 && m.lowC.length === 0 && m.small.length === 0 && m.lowCtl.length === 0 && m.roundCtl.length === 0 && m.sizes.every(px => [11, 12, 14].includes(px)),
      `${at} 1600 ${mode}: column text ${JSON.stringify(m && m.sizes)} px, contrast >= 4.5:1 (lowest ${m && m.minC}), ${m && m.nCtl} controls >= 24 px, radius <= 4 px ${JSON.stringify(m && { low: m.lowC.slice(0, 3), ctl: m.lowCtl.slice(0, 3), round: m.roundCtl.slice(0, 3) })}`)
    await PL.shot(`mediacol-image-1600-${mode}`)
    await go('timeline'); await PL.shot(`mediacol-cut-1600-${mode}`)
    await go('image')
  }
  await theme(page, 'dark')

  // ===== 496 x 790: the drawer =====
  await boot(SIZES[1])
  const n0 = await geom()
  const showBtn = await page.evaluate(() => { const b = document.querySelector('[data-testid="media-col-show"]'); if (!b) return null; const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } })
  PL.step(!n0.col && showBtn && showBtn.w >= 24 && showBtn.h >= 24 && !n0.strip, `${at} 496: the column is a closed drawer (a 24 px Show button), no bottom strip ${JSON.stringify({ showBtn, slot: n0.slot })}`)
  await page.click(MC.SHOW_COL); await page.waitForTimeout(400)
  await page.waitForSelector(COL + ' [data-testid="media-col-item"] img', { timeout: 6000 }).catch(() => {})
  const n1 = await geom()
  const over = await page.evaluate(c => { const col = document.querySelector(c), s = document.querySelector('[data-testid="media-col-scrim"]'); return { pos: getComputedStyle(col).position, z: Number(getComputedStyle(col).zIndex), scrim: Boolean(s), close: Boolean(col.querySelector('[data-testid="media-col-close"]')) } }, COL)
  const pct = n1.col ? Math.round(n1.col.w / n1.hostW * 100) : 0
  PL.step(n1.col && n1.col.l === 0 && pct >= 83 && pct <= 87 && over.pos === 'absolute' && over.scrim && over.close && n1.slot && n1.slot.w >= 490,
    `${at} 496: Show opens the drawer over the page (${n1.col && n1.col.w} px = ${pct} % of ${n1.hostW}), the page keeps its width under it, X closes ${JSON.stringify({ over, col: n1.col, slot: n1.slot })}`)
  for (const mode of ['dark', 'light']) {
    await theme(page, mode); await page.waitForTimeout(150)
    const m = await audit(page, COL)
    PL.step(m && m.n >= 4 && m.lowC.length === 0 && m.small.length === 0 && m.lowCtl.length === 0 && m.roundCtl.length === 0 && m.sizes.every(px => [11, 12, 14].includes(px)),
      `${at} 496 ${mode}: drawer text ${JSON.stringify(m && m.sizes)} px, contrast >= 4.5:1 (lowest ${m && m.minC}), ${m && m.nCtl} controls >= 24 px, radius <= 4 px ${JSON.stringify(m && { low: m.lowC.slice(0, 3), ctl: m.lowCtl.slice(0, 3), round: m.roundCtl.slice(0, 3) })}`)
    await PL.shot(`mediacol-drawer-496-${mode}`)
  }
  await theme(page, 'dark')
  const wrap = await page.evaluate(c => { const col = document.querySelector(c); return { sw: col.scrollWidth, cw: col.clientWidth, cut: [...col.querySelectorAll('button, select')].filter(b => b.getClientRects().length && b.getBoundingClientRect().right > col.getBoundingClientRect().right + 0.5).length } }, COL)
  PL.step(wrap.sw <= wrap.cw && wrap.cut === 0, `${at} 496: nothing in the drawer runs past its edge ${JSON.stringify(wrap)}`)
  // A click on a picture opens it in Image and the drawer stays (the artist browses); X closes; Esc closes.
  await page.click(item(VEND)); await page.waitForTimeout(600)
  const stays = Boolean((await geom()).col)
  await page.click(COL + ' [data-testid="media-col-close"]'); await page.waitForTimeout(300)
  const closed = !(await geom()).col
  await page.click(MC.SHOW_COL); await page.waitForTimeout(300)
  await page.focus(item(VEND)); await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  const escClosed = !(await geom()).col
  await page.click(MC.SHOW_COL); await page.waitForTimeout(300)
  await page.click('[data-testid="media-col-scrim"]', { position: { x: 470, y: 300 } }); await page.waitForTimeout(300)
  const scrimClosed = !(await geom()).col
  PL.step(stays && closed && escClosed && scrimClosed, `${at} 496: the drawer stays open on a click, X, Esc and a click on the dimmed page close it ${JSON.stringify({ stays, closed, escClosed, scrimClosed })}`)
  // Item 1 at 496: Enlarge from the drawer lays the library over the page; bins become one list; Esc returns.
  await page.click(MC.SHOW_COL); await page.waitForTimeout(300)
  await MC.openLibrary(page); await page.waitForTimeout(600)
  const nl = await page.evaluate(() => { const l = document.querySelector('[data-testid="film-suite-media"]'); const r = l && l.getBoundingClientRect(); const host = document.querySelector('#page').getBoundingClientRect(); const bin = l && l.querySelector('[data-testid="media-lib-bin"]'); return { w: r ? Math.round(r.width) : 0, hostW: Math.round(host.width), bin: bin ? [...bin.options].map(o => o.value) : null, sw: l ? l.scrollWidth - l.clientWidth : -1 } })
  for (const mode of ['dark', 'light']) { await theme(page, mode); await page.waitForTimeout(120); await PL.shot(`library-496-${mode}`) }
  await theme(page, 'dark')
  await page.keyboard.press('Escape'); await page.waitForTimeout(400)
  const drawerBack = Boolean(await page.$(COL))
  if (drawerBack) { await page.click(COL + ' [data-testid="media-col-close"]'); await page.waitForTimeout(200) }
  PL.step(drawerBack && nl.w === nl.hostW && nl.bin && nl.bin[0] === 'all' && nl.bin.includes('imported') && nl.sw <= 0 && (await pageAttr()).screen === 'module', `${at} 496: Enlarge lays the library over the whole tile (${nl.w} of ${nl.hostW} px), the bins are one list, nothing scrolls sideways; Esc returns to the page with the drawer as it was ${JSON.stringify(nl)}`)
  await go('timeline')
  await page.click(MC.SHOW_COL); await page.waitForTimeout(400)
  await PL.shot('mediacol-drawer-496-cut-dark')
  await page.click(COL + ' [data-testid="media-col-close"]'); await page.waitForTimeout(200)
  // VID-211 in the 496 drawer on Video: the tile that will be cancelled keeps its words whole in the narrow tile.
  await page.evaluate(([p]) => { const now = Date.now() / 1000; window.__fake.extraJobs = [
    { module: 'shoot', job_id: p, state: 'running', raw_state: 'running', label: 'Harbour crane at dusk', target_id: 'minimax-h3-t2v', created_at: now - 40, started_at: now - 30, finished_at: null, error: null, cancel_pending: true, reason_text: 'This take is still being started; the cancel is kept.' }]
    if (window.__emit) window.__emit('jobs.changed', { job_ids: [p], reason: 'cancel' }) }, [PEND])
  await go('shoot')
  await page.click(MC.SHOW_COL); await page.waitForSelector('[data-testid="media-col-scrim"]', { timeout: 6000 })
  await page.waitForFunction(([c, i]) => Boolean(document.querySelector(`${c} [data-testid="media-col-running"][data-job-id="${i}"][data-cancel-pending="true"]`)), [COL, PEND], { timeout: 12000 }).catch(() => {})
  const narrowSeen = {}
  for (const mode of ['dark', 'light']) {
    await theme(page, mode); await page.waitForFunction(on => Boolean(document.getElementById('fm-light')) === on, mode === 'light', { timeout: 6000 })
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    narrowSeen[mode] = await runTile(PEND)
    await PL.shot(`mediacol-will-be-cancelled-496-${mode}`)
  }
  await theme(page, 'dark')
  PL.step(Object.values(narrowSeen).every(t => t && t.word === 'Will be cancelled' && t.fits && !t.bar && !t.glyph), `${at} 496 Video drawer, dark and light: a started take whose cancel is not settled reads "Will be cancelled", whole inside its tile, no clock or bar ${JSON.stringify(narrowSeen)}`)
  await page.evaluate(() => { window.__fake.extraJobs = []; if (window.__emit) window.__emit('jobs.changed', { job_ids: [], reason: 'cancel' }) })
  await page.click(COL + ' [data-testid="media-col-close"]').catch(() => {}); await page.waitForFunction(() => !document.querySelector('[data-testid="media-col-scrim"]'), null, { timeout: 6000 }).catch(() => {})
  PL.step(PL.errors.length === 0, `${at}: no page errors` + (PL.errors.length ? ': ' + PL.errors.slice(0, 2).join(' | ') : ''))
  PL.frame = null
}
