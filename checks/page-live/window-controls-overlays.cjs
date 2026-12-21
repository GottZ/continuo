'use strict'
// Film Suite page-live section WindowControlsOverlays (run alone with --only WindowControlsOverlays).
// The WindowControls section covers the frame pages. This one covers what lies OVER them or replaces them at the top
// right, measured in the redesigned Hermes Desktop bench (MSIX 2026.8429, renderer 1.0.7):
// - the Media library (its tool bar and the Details column) and the large view (lightbox: its top bar with 1:1 and
//   Close) under Hermes' self-drawn window buttons, in the look where the page runs up under them (Hermes builds
//   before 2026.8429 and any host that does not keep the band free). Hermes' block: a fixed 138 x 48 px
//   [data-window-controls] at top 7 / right 7 (portal-shell.css: top = --portal-workspace-inset-top + 1px, right =
//   --portal-workspace-inset-end + 1px, height = --portal-chat-bar-height); the stand-in below plays exactly that.
// - the new host band: from 2026.8429 Hermes itself pads [data-plugin-page] by --portal-chat-bar-height (48 px), so the
//   page starts at the block's bottom edge. At 125 % display scaling the bench measured the page top at 54.8 px under a
//   block bottom of 55 px: a 0.2 px "overlap" made the page reserve the whole block again (data-wc-room=side,
//   --fsp-wc-top 1px, --fsp-wc-right 139px). The page must keep no room for less than one CSS pixel of overlap.
// Steps per width (1456, 1100, 800): no control's centre under the block, and every control reached without the block
// is still reached with it (library, large view); then the host band with the 0.2 px sliver leaves no room and the
// library bar keeps the padding it has without any window buttons.
const { FRAME_FAKE, frameData, scriptViews, seedScript } = require('../lib/frame-fake.cjs')
module.exports = PL => async () => {
  const page = PL.page
  const at = 'WindowControlsOverlays'
  const PROJECT = { project_id: 'prj_' + '6'.repeat(32), name: 'Harbour film', revision: 1, approved_roots: ['C:/music'], shoot: { revision: 1, state: {} } }
  const views = scriptViews(PROJECT.name)
  const fix = frameData()
  const WIDTHS = [[1456, 900], [1100, 800], [800, 790]]
  const LIB = '[data-testid="media-lib-tools"]'
  const LB = '[data-testid="lightbox"]'

  // Hermes' state: 'none', or 'portal' (the block over the page's top right); band = the page's top inset in px that
  // the host keeps free above the page (0 = none, the look the earlier WindowControls section plays).
  const hermes = (look, band = 0) => page.evaluate(([look, band]) => {
    const root = document.documentElement
    root.removeAttribute('data-window-controls-end'); delete root.dataset.shell
    root.style.removeProperty('--window-controls-right'); root.style.removeProperty('--window-native-top')
    const old = document.querySelector('body > [data-window-controls]'); if (old) old.remove()
    const p = document.getElementById('page'); p.style.paddingTop = band ? band + 'px' : ''; p.style.boxSizing = band ? 'border-box' : ''
    if (look === 'none') return
    root.setAttribute('data-window-controls-end', '')
    root.style.setProperty('--window-controls-right', 'calc(3 * 2.875rem + 0.375rem + 1px)')
    root.style.setProperty('--window-native-top', '2.125rem')
    root.dataset.shell = 'portal'
    const b = document.createElement('div'); b.setAttribute('data-window-controls', '')
    b.style.cssText = 'position:fixed;top:7px;right:7px;width:138px;height:48px;z-index:1600;pointer-events:auto;background:rgba(255,45,85,.35);outline:1px solid #ff2d55'
    for (const l of ['Minimize', 'Maximize', 'Close']) { const x = document.createElement('button'); x.type = 'button'; x.setAttribute('aria-label', l); x.style.cssText = 'width:46px;height:48px;border:0;background:transparent'; b.appendChild(x) }
    document.body.appendChild(b)
  }, [look, band])

  // Every visible control inside `scope`: covered = its centre is under the block and the block wins the hit test;
  // reach = the person reaches it (scrolled into view, the block left out of the hit test). Scroll positions are restored.
  const controls = scope => page.evaluate(scope => {
    const root = document.querySelector(scope); if (!root) return null
    const blk = document.querySelector('body > [data-window-controls]'), w = blk && blk.getBoundingClientRect()
    const list = [...root.querySelectorAll('button, [role=tab], a[href], input, select')].filter(e => e.getClientRects().length && !e.closest('[hidden]') && getComputedStyle(e).visibility !== 'hidden')
    const rows = list.map((e, i) => {
      const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
      const under = Boolean(w && r.width && r.height && cx >= w.left && cx <= w.right && cy >= w.top && cy <= w.bottom)
      const hit = under ? document.elementFromPoint(cx, cy) : null
      return { id: e.getAttribute('data-testid') || e.getAttribute('aria-label') || e.textContent.trim().slice(0, 24) || e.tagName + i, box: [r.left, r.top, r.width, r.height].map(v => Math.round(v * 10) / 10), covered: under && !(hit && (hit === e || e.contains(hit))) }
    })
    const scrolled = [document.scrollingElement, ...document.querySelectorAll('*')].filter(n => n && (n.scrollTop || n.scrollLeft)).map(n => [n, n.scrollTop, n.scrollLeft])
    list.forEach((e, i) => {
      e.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const r = e.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2
      const top = cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight ? document.elementsFromPoint(cx, cy).find(n => !n.closest('body > [data-window-controls]')) : null
      rows[i].reach = Boolean(top && (top === e || e.contains(top)))
    })
    for (const n of document.querySelectorAll('*')) if (n.scrollTop || n.scrollLeft) { n.scrollTop = 0; n.scrollLeft = 0 }
    for (const [n, t, l] of scrolled) { n.scrollTop = t; n.scrollLeft = l }
    return rows
  }, scope)
  const stable = () => page.waitForFunction(() => new Promise(done => {
    const snap = () => JSON.stringify([...document.querySelectorAll('[data-testid="film-suite-page"] button')].map(e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }))
    const a = snap(); requestAnimationFrame(() => requestAnimationFrame(() => done(a === snap())))
  }), null, { timeout: 8000, polling: 50 }).catch(() => {})
  const room = () => page.evaluate(lib => {
    const f = document.querySelector('[data-testid="film-suite-page"]'); const p = f && (f.closest('.fsp') || f)
    const bar = document.querySelector(lib)
    return { room: p && p.getAttribute('data-wc-room'), vars: p && p.style.cssText, barPad: bar ? getComputedStyle(bar).paddingRight : null }
  }, LIB)

  const boot = async ([w, h]) => {
    PL.frame = null
    await page.setViewportSize({ width: w, height: h })
    await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.savedStorage = { 'filmSuite.page.module': 'timeline', 'filmSuite.page.jobsOpen': false }
    await PL.install('full', { before: [seedScript({ ...fix, views, timeline: fix.booth, script: { [PROJECT.project_id]: { revision: 1, view: views.imported } } }), FRAME_FAKE] })
    await page.evaluate(p => { window.__shootContext.set({ kind: 'project', project: p, contextEpoch: 131 }) }, PROJECT)
    await page.waitForSelector('[data-testid="frame-bar"]', { timeout: 8000 }).catch(() => {})
    await page.click('[data-testid="film-suite-media-tab"]').catch(() => {})
    await page.waitForSelector(LIB, { timeout: 8000 }).catch(() => {})
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="media-tile"]').length > 0, null, { timeout: 8000 }).catch(() => {})
    await stable()
  }
  const reached = list => new Set((list || []).filter(c => c.reach).map(c => c.id))
  const check = async (tag, scope) => {
    await hermes('none'); await stable()
    const before = await controls(scope)
    await hermes('portal'); await stable()
    const now = await controls(scope)
    const covered = (now || []).filter(c => c.covered).map(c => [c.id, c.box])
    const lost = [...reached(before)].filter(x => !reached(now).has(x))
    PL.step(before && before.length > 0 && now && covered.length === 0, `${at} ${tag}: no control under Hermes' window buttons (${now && now.length} controls) covered ${JSON.stringify(covered)}`)
    PL.step(before && before.length > 0 && lost.length === 0, `${at} ${tag}: every control reached without the window buttons is still reached with them (${reached(before).size}) lost ${JSON.stringify(lost)}`)
  }

  for (const size of WIDTHS) {
    const [w] = size
    await boot(size)
    const tiles = await page.locator('[data-testid="media-tile"]').count()
    PL.step(tiles > 0, `${at} ${w}: the Media library shows the project's pictures (${tiles} tiles)`)
    await check(`${w} Media library`, '[data-testid="film-suite-page"]')
    if (w === 1456) await PL.shot('wco-library-1456')
    await hermes('none'); await stable()
    await page.locator('[data-testid="media-tile"]').first().dblclick().catch(() => {})
    await page.waitForSelector(LB, { timeout: 6000 }).catch(() => {})
    PL.step(await page.locator(LB).count() === 1, `${at} ${w}: the large view is open`)
    await check(`${w} large view`, LB)
    if (w === 1456 || w === 800) await PL.shot(`wco-lightbox-${w}`)
    await page.keyboard.press('Escape'); await page.waitForSelector(LB, { state: 'detached', timeout: 4000 }).catch(() => {})
    // The new host band (Hermes 2026.8429): the page starts at the block's bottom edge; at 125 % it measured 0.2 px
    // above it. Less than one CSS pixel of overlap is no overlap: no room, the library bar as without window buttons.
    await hermes('none'); await stable()
    const plain = await room()
    for (const band of [55, 54.8]) {
      await hermes('portal', band); await stable()
      const got = await room()
      PL.step(plain.barPad !== null && !got.room && got.barPad === plain.barPad, `${at} ${w} host band ${band} px: the page keeps no second room under the window buttons ${JSON.stringify({ plain, got })}`)
    }
    await hermes('none'); await stable()
  }
  await hermes('none')
  PL.frame = null
}
