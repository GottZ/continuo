'use strict'
// Film Suite page-live section Chooser (run alone with --only Chooser).
// Moved verbatim out of film-suite-page-live.cjs; harness names resolve through PL.
module.exports = PL => async () => {
    const START = '[data-testid="project-start"]'
    const RECENT = () => { const b = window.fakeRest; window.__restoreHold = null
      const names = { ['prj_' + '7'.repeat(32)]: 'Harbour film', ['prj_' + '9'.repeat(32)]: 'Night market' }
      const answer = o => ({ project: { project_id: o.body.project_id, name: names[o.body.project_id] || 'Harbour film', revision: 1 }, shoot: { revision: 1, state: {} } })
      window.fakeRest = (u, o) => u === '/projects/recent' ? Promise.resolve({ projects: [{ project_id: 'prj_' + '7'.repeat(32), name: 'Harbour film', available: true }, { project_id: 'prj_' + '8'.repeat(32), name: 'Old reel', available: false }, { project_id: 'prj_' + '9'.repeat(32), name: 'Night market', available: true }] })
        : u === '/projects/state' && o && o.method === 'PUT' ? Promise.resolve({ shoot: { revision: (o.body.expected_revision || 1) + 1, state: o.body.state } })
        : u === '/projects/create' ? Promise.resolve({ project: { project_id: 'prj_' + '6'.repeat(32), name: o.body.name, revision: 1 }, shoot: { revision: 1, state: {} } })
        : u === '/projects/open-recent' ? (window.__holdRestore ? new Promise(r => { window.__restoreHold = () => r(answer(o)) }) : Promise.resolve(answer(o)))
        : b(u, o) }
    const setModule = m => PL.page.evaluate(x => { if (window.__storage) window.__storage['filmSuite.page.module'] = x }, m)
    // Visible = rendered with a box and not inside a hidden subtree.
    const st = () => PL.page.evaluate(s => { const d = document.querySelector(s); const pg = document.querySelector('[data-testid="film-suite-page"]')
      const shown = e => Boolean(e && !e.closest('[hidden]') && e.getClientRects().length)
      const r = d && d.getBoundingClientRect(), pr = pg && pg.getBoundingClientRect()
      return { open: shown(d), decided: d ? d.dataset.decided : null, title: d ? ((d.querySelector('h1') || {}).textContent || '') : null, back: d ? Boolean(d.querySelector('[data-testid="project-start-back"]')) : null,
        dialogs: document.querySelectorAll('[role="dialog"], [data-slot="dialog-content"], [data-slot="dialog-overlay"]').length,
        fills: Boolean(r && pr && Math.abs(r.width - pr.width) <= 1 && Math.abs(r.height - pr.height) <= 1 && Math.abs(r.top - pr.top) <= 1 && Math.abs(r.left - pr.left) <= 1),
        // w1-frame: the Continuo bar (R2) is the chrome now (was the top header with .fsp-modules).
        chromeInDom: document.querySelectorAll('[data-testid="frame-bar"], [data-testid="film-suite-project"], [data-testid="film-suite-jobs-toggle"], [data-testid="film-suite-media-tab"], .fsp-modules, [data-seg]').length,
        chromeShown: [...document.querySelectorAll('[data-testid="film-suite-project"], [data-testid="film-suite-jobs-toggle"], [data-testid="film-suite-media-tab"], [data-testid="frame-bar"]')].filter(shown).length,
        startTab: (document.querySelector('[data-testid="frame-page-start"]') || { getAttribute: () => null }).getAttribute('aria-selected'),
        module: pg && pg.dataset.module, screen: pg && pg.dataset.screen, head: (document.querySelector('[data-testid="film-suite-project"] .fsp-project-text') || {}).textContent || '',
        fsh: document.querySelectorAll('[data-slot="shoot"] [data-testid="fsh"]').length, image: document.querySelectorAll('[data-slot="image"]').length,
        imageShown: shown(document.querySelector('[data-slot="image"]')) } }, START)
    const textOk = () => PL.page.evaluate(s => { const root = document.querySelector(s); if (!root) return null
      const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] }
      const lum = ([r, g, b]) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
      const over = (t, u) => [0, 1, 2].map(i => t[i] * t[3] + u[i] * (1 - t[3]))
      const contrast = el => { const layers = []; for (let n = el; n; n = n.parentElement) { const bg = parse(getComputedStyle(n).backgroundColor); if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break } }
        let base = [23, 25, 27]; for (const l of layers.reverse()) base = over(l, base); const fg = over(parse(getComputedStyle(el).color), base); const a = lum(fg), b = lum(base); return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100 }
      const texts = [...root.querySelectorAll('*')].filter(e => e.tagName !== 'STYLE' && e.getClientRects().length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && !(e.closest('button') && e.closest('button').disabled && !e.closest('[data-missing]')))
      return { n: texts.length, bad: texts.map(e => ({ t: e.textContent.trim().slice(0, 24), px: parseFloat(getComputedStyle(e).fontSize), c: contrast(e) })).filter(x => x.px < __typeFloor || x.c < 4.5) } }, START)
    const focused = () => PL.page.evaluate(() => { const a = document.activeElement; return a && a.dataset && a.dataset.testid === 'project-recent' ? (a.querySelector('.fss-name') || {}).textContent : (a ? a.tagName + ':' + (a.getAttribute('aria-label') || a.textContent.trim().slice(0, 30)) : '') })
    await PL.page.setViewportSize({ width: 1600, height: 1000 })

    // First start on Image: ONLY the start screen, filling the page area.
    await setModule('image')
    await PL.install('full', { keepChooser: true, session: null, before: RECENT })
    await PL.page.waitForSelector(START, { timeout: 5000 }).catch(() => {})
    await PL.page.waitForSelector(START + ' [data-testid="project-recent"]', { timeout: 3000 }).catch(() => {})
    // Hold each outer width still: the layout must not change its own breakpoint.
    const held = await PL.page.evaluate(async selector => {
      const el = document.querySelector(selector), saved = el.style.cssText, rows = []
      try {
        el.style.flex = 'none'
        for (const width of [707.762, 704, 703, 690, 672, 671.594, 640, 671.594, 672, 690, 703, 704, 707.762]) {
          el.style.width = width + 'px'
          const frames = []
          for (let i = 0; i < 16; i++) {
            await new Promise(resolve => requestAnimationFrame(resolve))
            if (i >= 4) frames.push(getComputedStyle(el).paddingLeft)
          }
          rows.push([el.getBoundingClientRect().width, [...new Set(frames)]])
        }
      } finally { el.style.cssText = saved }
      return rows
    }, START)
    PL.step(held.some(([w]) => w === 690) && held.some(([w]) => w < 672) && held.every(([w, pads]) => pads.length === 1 && pads[0] === (w < 672 ? '16px' : '32px')),
      'Start holds its layout at a fixed width in both resize directions ' + JSON.stringify(held))
    // The same through the page's own resize path, at a tall and a short (overflowing) height: each held size keeps one
    // layout for 30 frames (padding, wordmark box, columns, tiles), reaches the same layout from both directions, and a
    // sweep of one pixel per frame across the breakpoint changes the layout once each way, never back and forth.
    const offset = await PL.page.evaluate(s => innerWidth - document.querySelector(s).getBoundingClientRect().width, START)
    await PL.page.evaluate(s => { const el = document.querySelector(s); window.__startFlips = 0
      new MutationObserver(ms => { window.__startFlips += ms.filter(m => m.attributeName === 'class').length }).observe(el, { attributes: true }) }, START)
    const holdStill = () => PL.page.evaluate(async s => {
      const el = document.querySelector(s), frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const look = () => { const word = el.querySelector('[data-testid="start-wordmark"]').getBoundingClientRect(), grid = el.querySelector('.fss-grid')
        const tiles = [...el.querySelectorAll('.fss-grid > *')].filter(t => t.getClientRects().length), tile = tiles[0].getBoundingClientRect()
        return JSON.stringify([el.classList.contains('is-narrow'), getComputedStyle(el).paddingLeft, Math.round(word.left), Math.round(word.width), Math.round(word.height),
          getComputedStyle(grid).gridTemplateColumns.split(' ').length, tiles.length, Math.round(tile.left), Math.round(tile.width)]) }
      for (let i = 0; i < 10; i++) await frame()
      const flips = window.__startFlips, looks = new Set()
      for (let i = 0; i < 30; i++) { await frame(); looks.add(look()) }
      return { width: el.getBoundingClientRect().width, overflows: el.scrollHeight > el.clientHeight, flips: window.__startFlips - flips, looks: [...looks].map(l => JSON.parse(l)) }
    }, START)
    const stops = [708, 704, 703, 690, 672, 671, 640], resized = []
    for (const height of [1000, 480]) {
      for (const width of [...stops, ...[...stops].reverse()]) {
        await PL.page.setViewportSize({ width: Math.round(width + offset), height })
        resized.push({ height, ...await holdStill() })
      }
    }
    const byStop = new Map()
    for (const r of resized) { const k = r.height + 'x' + r.width; byStop.set(k, [...(byStop.get(k) || []), JSON.stringify(r.looks)]) }
    PL.step(resized.every(r => r.flips === 0 && r.looks.length === 1 && r.looks[0][0] === r.width < 672 && r.overflows === (r.height === 480)) && [...byStop.values()].every(v => v.length === 2 && v[0] === v[1]),
      'Start keeps one layout while the page is held at each size, the same from both directions, tall and short (overflowing) ' + JSON.stringify(resized.map(r => [r.height, r.width, r.overflows, r.flips, r.looks])))
    const sweep = []
    for (const [from, to] of [[712, 640], [640, 712]]) {
      await PL.page.setViewportSize({ width: Math.round(from + offset), height: 480 })
      await holdStill()
      const before = await PL.page.evaluate(() => window.__startFlips)
      for (let w = from; w !== to; w += Math.sign(to - from)) {
        await PL.page.setViewportSize({ width: Math.round(w + Math.sign(to - from) + offset), height: 480 })
        await PL.page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
      }
      await holdStill()
      sweep.push(await PL.page.evaluate(() => window.__startFlips) - before)
    }
    PL.step(sweep.length === 2 && sweep.every(n => n === 1), 'Start changes its layout once per breakpoint crossing while the page resizes ' + JSON.stringify(sweep))
    await PL.page.setViewportSize({ width: 1600, height: 1000 })
    // Back at 1600x1000 the start screen must settle before it is read: the viewport has the size, Start's border box
    // fills the page area again, it is wide (not narrow, 32 px padding) and that state holds for 3 frames in a row.
    // Bounded at 3 s; if it never settles, the step says which part is still off (no fixed wait).
    const back = await PL.page.evaluate(async ([s, w, h]) => {
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve)), end = performance.now() + 3000, seen = []
      const look = () => { const el = document.querySelector(s), pg = document.querySelector('[data-testid="film-suite-page"]')
        const r = el && el.getBoundingClientRect(), pr = pg && pg.getBoundingClientRect()
        return { viewport: [innerWidth, innerHeight], start: r ? [r.left, r.top, r.width, r.height] : null, page: pr ? [pr.left, pr.top, pr.width, pr.height] : null,
          narrow: el ? el.classList.contains('is-narrow') : null, pad: el ? getComputedStyle(el).paddingLeft : null, inline: el ? el.style.cssText : null } }
      const ready = l => l.viewport[0] === w && l.viewport[1] === h && l.start && l.page && l.start.every((v, i) => Math.abs(v - l.page[i]) <= 1) && l.narrow === false && l.pad === '32px'
      let calm = 0, last = '', frames = 0
      while (performance.now() < end) {
        await frame(); frames++
        const l = look(), key = JSON.stringify(l), same = key === last
        if (!same) { seen.push(l); last = key }
        calm = !ready(l) ? 0 : same ? calm + 1 : 1
        if (calm >= 3) return { ok: true, frames }
      }
      return { ok: false, frames, last: seen[seen.length - 1], changes: seen.length, first: seen.slice(0, 3) }
    }, [START, 1600, 1000])
    if (!back.ok) PL.step(false, 'Start settles back to the wide layout filling the 1600x1000 page within 3 s after the size checks ' + JSON.stringify(back))
    let s1 = await st()
    // B-S1 (w1-frame): the heading is the Continuo wordmark (was "Projects").
    PL.step(s1.open && s1.decided === 'false' && s1.title === 'Continuo' && s1.back === false && s1.screen === 'start' && s1.fills,
      `first start: the start screen fills the page area, undecided, headed by the Continuo wordmark, with no way back ${JSON.stringify(s1)}`)
    PL.step(s1.chromeInDom === 0 && s1.image === 0 && s1.fsh === 0 && s1.dialogs === 0,
      `first start: no header project button, module tabs, Media tab or jobs indicator in the DOM, no module mounted, no dialog or overlay ${JSON.stringify(s1)}`)
    const labels = await PL.page.evaluate(s => [...document.querySelectorAll(s + ' button:not([data-testid="start-settings"])')].map(b => b.textContent.trim()), START)
    // B-S1: Loose work is the last Recent tile (was the button "Continue without a project"); exactly two buttons besides the tiles.
    PL.step(['Harbour film', 'Night market', 'Open folder…', 'New project…', 'Loose work'].every(l => labels.some(x => x.startsWith(l))) && labels.some(x => x.startsWith('Old reel')) && labels[labels.length - 1].startsWith('Loose work') && labels.filter(x => !/^(Harbour film|Night market|Old reel|Loose work)/.test(x)).length === 2,
      `the start screen lists recent projects with Loose work last, and exactly two project actions: Open folder… and New project… ${JSON.stringify(labels)}`)
    // w39-p2-wins item 2 (finder 2): ONE primary action on Start: New project… carries the accent fill and its text
    // colour, Open folder… does not (a fresh install has no project to open).
    const prim = await PL.page.evaluate(s => {
      const root = document.querySelector(s), probe = document.createElement('i'); probe.style.cssText = 'position:absolute;width:1px;height:1px;background:var(--fw-accent);color:var(--fw-on-accent)';
      (root.closest('.fss') || root.querySelector('.fss') || root).appendChild(probe); const want = { bg: getComputedStyle(probe).backgroundColor, color: getComputedStyle(probe).color }; probe.remove()
      const look = l => { const b = [...root.querySelectorAll('.fss-bar button')].find(x => x.textContent.trim().startsWith(l)); if (!b) return null; const c = getComputedStyle(b); return { bg: c.backgroundColor, color: c.color } }
      return { want, neu: look('New project…'), open: look('Open folder…') }
    }, START)
    PL.step(prim.neu && prim.open && prim.neu.bg === prim.want.bg && prim.neu.color === prim.want.color && prim.open.bg !== prim.want.bg, `Start: New project… is the one primary action (accent fill), Open folder… stays secondary ${JSON.stringify(prim)}`)
    // Changed by w22-cut (PRJ-062): the missing tile is aria-disabled, not disabled, so a click can re-check the folder
    // (W22Cut proves the click opens nothing while the folder is gone); exactly one such tile, same text and colour read.
    const miss = await PL.page.evaluate(s => { const b = document.querySelector(s + ' button[data-testid="project-recent"][data-missing="true"]'); return b && { disabled: b.disabled, aria: b.getAttribute('aria-disabled'), tag: (b.querySelector('.fss-sub') || {}).textContent, color: getComputedStyle(b.querySelector('.fss-sub')).color } }, START)
    PL.step(await PL.page.locator(START + ' button[data-testid="project-recent"][aria-disabled="true"]').count() === 1 && miss && miss.aria === 'true' && !miss.disabled && miss.tag === 'Project unavailable',
      `a recent project whose folder is gone is listed, marked unavailable (aria-disabled), and says "Folder not found" ${JSON.stringify(miss)}`)
    const t1 = await textOk()
    PL.step(t1 && t1.n >= 6 && t1.bad.length === 0, `start screen text is >= 12 px and >= 4.5:1 contrast ${JSON.stringify(t1)}`)
    // B-S1: a tile's line carries only what the backend answered (the item count of /media/feed); was: no line at all.
    const subs = await PL.page.evaluate(s => [...document.querySelectorAll(s + ' [data-testid="project-recent"]:not([data-missing]) .fss-sub')].map(e => e.textContent), START)
    PL.step(subs.length === 2 && subs.every(t => /^\d+ items?$/.test(t)), `no folder path or date is invented (the recent list sends none): only the measured item count ${JSON.stringify(subs)}`)
    await PL.shot('start-first-1600')
    await PL.page.setViewportSize({ width: 1920, height: 1080 }); await PL.page.waitForTimeout(250)
    PL.step((await st()).fills, 'at 1920x1080 the start screen still fills the page area')
    await PL.shot('start-first-1920')
    await PL.page.setViewportSize({ width: 560, height: 900 }); await PL.page.waitForTimeout(300)
    const nh = await PL.noHScroll()
    const t560 = await textOk()
    PL.step(nh.scroll && nh.page && !nh.offenders.length && t560 && t560.bad.length === 0, `560x900 start screen: no horizontal scroll, text still >= 12 px / 4.5:1 ${JSON.stringify({ off: nh.offenders, bad: t560 && t560.bad })}`)
    await PL.shot('start-first-narrow-560')
    await PL.page.setViewportSize({ width: 1600, height: 1000 }); await PL.page.waitForTimeout(250)
    // Keyboard: focus starts on the first project; arrows skip the missing one.
    PL.step(await focused() === 'Harbour film', `focus starts on the first recent project (${await focused()})`)
    // B-S1 grid (3 columns: Harbour film, Old reel, Night market / Loose work): Left/Right walk the row, Up/Down the column (was a vertical list).
    await PL.page.keyboard.press('ArrowRight'); await PL.page.waitForTimeout(80)
    PL.step(await focused() === 'Night market', `ArrowRight moves to the next project and skips the missing folder (${await focused()})`)
    await PL.page.keyboard.press('ArrowLeft'); await PL.page.waitForTimeout(80)
    PL.step(await focused() === 'Harbour film', `ArrowLeft moves back (${await focused()})`)
    await PL.page.keyboard.press('ArrowDown'); await PL.page.waitForTimeout(80)
    const below = await focused()
    await PL.page.keyboard.press('ArrowUp'); await PL.page.waitForTimeout(80)
    PL.step(/^BUTTON:Loose work/.test(below) && await focused() === 'Harbour film', `ArrowDown goes to the tile below (Loose work), ArrowUp back (${below} / ${await focused()})`)
    await PL.page.keyboard.press('Escape'); await PL.page.waitForTimeout(200)
    await PL.page.mouse.click(6, 6); await PL.page.waitForTimeout(200)
    s1 = await st()
    PL.step(s1.open && s1.decided === 'false' && s1.chromeInDom === 0, 'before the first decision Esc and a click elsewhere do nothing: the start screen stays alone')
    await PL.page.click(START + ' [data-testid="project-loose"]'); await PL.page.waitForTimeout(400)
    s1 = await st()
    PL.step(!s1.open && s1.module === 'image' && /^Loose work/.test(s1.head) && s1.chromeShown >= 3 && s1.imageShown, `the Loose work tile shows the page: the bar names Loose work, Image ${JSON.stringify(s1)}`)

    // Header click: back to the start screen; the module waits hidden underneath.
    await PL.page.evaluate(() => { const n = document.querySelector('[data-slot="image"]'); if (n) n.dataset.keepMark = 'kept' })
    await PL.page.click('[data-testid="film-suite-project"]'); await PL.page.click('[data-testid="project-menu-all"]'); await PL.page.waitForTimeout(300) // p5d-frm: the name opens the project menu; All projects = Start
    s1 = await st()
    // R2: Start is a page of the bar; the bar stays (Start current), the module is hidden underneath. Was: header hidden + a Back button.
    PL.step(s1.open && s1.decided === 'true' && s1.startTab === 'true' && s1.chromeShown >= 1 && !s1.imageShown && s1.dialogs === 0 && s1.module === 'image',
      `the bar's project switcher returns to the Start page (module hidden, no dialog), the bar stays with Start current ${JSON.stringify(s1)}`)
    await PL.shot('start-switch-from-header')
    await PL.page.keyboard.press('Escape'); await PL.page.waitForTimeout(250)
    s1 = await st()
    const kept = await PL.page.evaluate(() => (document.querySelector('[data-slot="image"]') || { dataset: {} }).dataset.keepMark)
    PL.step(!s1.open && s1.imageShown && kept === 'kept', `after a decision Esc returns to the project; the Image module is the same mounted one ${JSON.stringify({ s1, kept })}`)
    await PL.page.click('[data-testid="film-suite-project"]'); await PL.page.click('[data-testid="project-menu-all"]'); await PL.page.waitForTimeout(300) // p5d-frm: the name opens the project menu; All projects = Start
    await PL.page.click('[data-testid="frame-page-image"]'); await PL.page.waitForTimeout(250)
    PL.step(!(await st()).open, 'the bar\'s Image page returns to the current project (was: a Back control on the start screen)')
    await PL.page.click('[data-testid="film-suite-project"]'); await PL.page.click('[data-testid="project-menu-all"]'); await PL.page.waitForTimeout(300) // p5d-frm: the name opens the project menu; All projects = Start
    await PL.page.click(START + ' button[data-testid="project-recent"]:has-text("Harbour film")'); await PL.page.waitForTimeout(500)
    s1 = await st()
    PL.step(!s1.open && s1.module === 'image' && /^Harbour film/.test(s1.head), `a recent project opens from the start screen; the header names it and Image stays ${JSON.stringify(s1)}`)
    await PL.page.click('[data-testid="film-suite-project"]'); await PL.page.click('[data-testid="project-menu-all"]'); await PL.page.waitForTimeout(300) // p5d-frm: the name opens the project menu; All projects = Start
    const cur = await PL.page.evaluate(s => { const b = document.querySelector(s + ' [data-testid="project-recent"][aria-current="true"]'); return b && { name: (b.querySelector('.fss-name') || {}).textContent, sub: (b.querySelector('.fss-sub') || {}).textContent } }, START)
    const barName = (await PL.page.textContent('[data-testid="film-suite-project"]').catch(() => '')).trim()
    PL.step(cur && cur.name === 'Harbour film' && /^Open now/.test(cur.sub) && /^Harbour film/.test(barName), `switching marks the open project "Open now" and the bar still names it (was: a "Back to …" button) ${JSON.stringify({ cur, barName })}`)
    // Enter on a focused row opens it (keyboard only).
    await PL.page.focus(START + ' button[data-testid="project-recent"]:has-text("Harbour film")')
    await PL.page.keyboard.press('ArrowRight'); await PL.page.keyboard.press('Enter'); await PL.page.waitForTimeout(500)
    s1 = await st()
    PL.step(!s1.open && /^Night market/.test(s1.head), `ArrowRight + Enter opens the next recent project ${JSON.stringify(s1)}`)

    // The create-name step stays on the same screen (no popup).
    await PL.page.evaluate(() => { window.hermesDesktop.selectPaths = async () => ['D:/films/new-film'] })
    await PL.page.click('[data-testid="film-suite-project"]'); await PL.page.click('[data-testid="project-menu-all"]'); await PL.page.waitForTimeout(300) // p5d-frm: the name opens the project menu; All projects = Start
    await PL.page.click(START + ' button:has-text("New project…")'); await PL.page.waitForTimeout(300)
    const cr = await PL.page.evaluate(s => { const d = document.querySelector(s); return { title: d && (d.querySelector('.fss-form-h') || {}).textContent, input: Boolean(d && d.querySelector('input[aria-label="Project name"]')), copy: Boolean(d && d.querySelector('input[aria-label="Copy current setup"]')), dir: d ? d.textContent.includes('D:/films/new-film') : false, dialogs: document.querySelectorAll('[role="dialog"]').length, focus: document.activeElement && document.activeElement.getAttribute('aria-label') } }, START)
    PL.step(cr.title === 'New project' && cr.input && cr.copy && cr.dir && cr.dialogs === 0 && cr.focus === 'Project name', `New project… asks for the name on the start screen itself, focused, no dialog ${JSON.stringify(cr)}`)
    const emptyCreate = await PL.page.evaluate(s => {
      const form = document.querySelector(s + ' [data-testid="project-create"]')
      const button = form.querySelector('button[type="submit"]')
      const result = { off: button.getAttribute('aria-disabled'), title: button.title, tab: button.tabIndex, opacity: getComputedStyle(button).opacity }
      form.requestSubmit()
      return result
    }, START)
    await PL.page.waitForFunction(s => Boolean(document.querySelector(s + ' [role="alert"]')), START, { timeout: 5000 }).catch(() => {})
    const emptyError = await PL.page.evaluate(s => {
      const form = document.querySelector(s + ' [data-testid="project-create"]')
      const input = form.querySelector('input[aria-label="Project name"]')
      const error = form.querySelector('[role="alert"]')
      return { error: error && error.textContent, focused: document.activeElement === input }
    }, START)
    PL.step(emptyCreate.off === 'true' && emptyCreate.tab >= 0 && emptyCreate.title === 'Create · Enter a project name' && Number(emptyCreate.opacity) === 0.4 && emptyError.error === 'No project name.' && emptyError.focused, `empty project name: focusable disabled Create with reason, error beside field and field focused ${JSON.stringify({ emptyCreate, emptyError })}`)
    await PL.page.fill(START + ' input[aria-label="Project name"]', 'Night bus')
    const tc = await textOk()
    PL.step(tc && tc.bad.length === 0, `create step text is >= 12 px and >= 4.5:1 ${JSON.stringify(tc && tc.bad)}`)
    await PL.shot('start-create')
    await PL.page.click(START + ' button:has-text("Cancel")'); await PL.page.waitForTimeout(200)
    PL.step((await st()).title === 'Continuo' && await PL.page.locator(START + ' [data-testid="project-create"]').count() === 0 && await PL.page.locator(START + ' [data-testid="start-recent"]').count() === 1, 'Cancel returns to the project list on the same screen')
    await PL.page.click(START + ' button:has-text("New project…")'); await PL.page.waitForTimeout(300)
    await PL.page.keyboard.press('Escape'); await PL.page.waitForTimeout(200)
    s1 = await st()
    PL.step(s1.open && s1.title === 'Continuo' && await PL.page.locator(START + ' [data-testid="project-create"]').count() === 0, `Esc in the name step returns to the list first ${JSON.stringify(s1)}`)
    await PL.page.keyboard.press('Escape'); await PL.page.waitForTimeout(200)
    PL.step(!(await st()).open, 'a second Esc returns to the project')
    // w45-s15 item 1 (FRM-020): a new project opens on the page you were on (was: always on Image).
    await PL.page.click('[data-testid="frame-page-shoot"]'); await PL.page.waitForTimeout(1200) // the bar's Video (was [data-seg=shoot])
    PL.step((await st()).module === 'shoot', 'precondition: Shoot is the open module')
    await PL.page.click('[data-testid="film-suite-project"]'); await PL.page.click('[data-testid="project-menu-all"]'); await PL.page.waitForTimeout(300) // p5d-frm: the name opens the project menu; All projects = Start
    await PL.page.click(START + ' button:has-text("New project…")'); await PL.page.waitForTimeout(300)
    await PL.page.fill(START + ' input[aria-label="Project name"]', 'Night bus')
    await PL.page.click('[data-testid="project-create"] button[type="submit"]'); await PL.page.waitForTimeout(800)
    s1 = await st()
    PL.step(!s1.open && /^Night bus/.test(s1.head) && s1.module === 'shoot' && s1.fsh === 1 && !s1.imageShown, `a new project opens on the page you were on (Video), not on Image ${JSON.stringify(s1)}`)

    // First start on Shoot: only the start screen; no Shoot workspace before the choice.
    await setModule('shoot')
    await PL.install('full', { keepChooser: true, session: null, before: RECENT })
    await PL.page.waitForSelector(START, { timeout: 5000 }).catch(() => {})
    s1 = await st()
    PL.step(s1.open && s1.decided === 'false' && s1.fsh === 0 && s1.chromeInDom === 0,
      `first start on Shoot: only the start screen, no Shoot workspace mounted before the choice ${JSON.stringify(s1)}`)
    await PL.decideNoProject()
    await PL.page.waitForSelector('[data-slot="shoot"] [data-testid="fsh"]', { timeout: 8000 }).catch(() => {})
    PL.step((await st()).fsh === 1, 'after Loose work the Shoot workspace mounts')

    // Active work blocks switching: header disabled with the reason, request refused.
    const SH = '[data-slot="shoot"] '
    await PL.page.evaluate(() => { window.__fake.shootHold = true; window.__fake.shootJobs = {}; window.__fake.shootSubmits = [] })
    await PL.page.fill(SH + '[data-testid="fsh-prompt-input"]', 'Harbour lights at dusk, slow pan')
    await PL.page.waitForFunction(() => { const g = document.querySelector('[data-slot="shoot"] [data-testid="fsh-generate"]'); return g && !(g.disabled || g.getAttribute('aria-disabled') === 'true') }, null, { timeout: 8000 }).catch(() => {}) /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
    await PL.page.click(SH + '[data-testid="fsh-generate"]')
    await PL.page.waitForFunction(() => window.__fake.shootSubmits.length >= 1, null, { timeout: 15000 }).catch(() => {})
    // Design change w36-disabled 1 shared (not a weakened check): disabled controls stay in the Tab order.
    await PL.page.waitForFunction(() => { const b = document.querySelector('[data-testid="film-suite-project"]'); return b && b.getAttribute('aria-disabled') === 'true' }, null, { timeout: 8000 }).catch(() => {})
    const blk = await PL.page.evaluate(() => { const b = document.querySelector('[data-testid="film-suite-project"]'); return { disabled: b.getAttribute('aria-disabled') === 'true', title: b.title, asked: window.__changeShootContext('open-project') } })
    await PL.page.waitForTimeout(200)
    s1 = await st()
    PL.step(blk.disabled && /^Project: .+ · Locked while work runs$/.test(blk.title) && blk.asked === 'blocked' && !s1.open,
      `while a take runs the header project button is off with the reason, and a switch request is refused ${JSON.stringify(blk)}`)
    const accessible = await PL.page.evaluate(() => {
      const b = document.querySelector('[data-testid="film-suite-project"]')
      b.focus()
      const e = new MouseEvent('click', { bubbles: true, cancelable: true })
      b.dispatchEvent(e)
      return { disabled: b.disabled, aria: b.getAttribute('aria-disabled'), focus: document.activeElement === b, prevented: e.defaultPrevented, expanded: b.getAttribute('aria-expanded'), opacity: getComputedStyle(b).opacity }
    })
    PL.step(!accessible.disabled && accessible.aria === 'true' && accessible.focus && accessible.prevented && accessible.expanded === 'false' && Number(accessible.opacity) === 0.4, `locked project switcher remains reachable and guarded ${JSON.stringify(accessible)}`)
    if (accessible.focus) {
      await PL.page.keyboard.press('Enter')
      await PL.page.keyboard.press('Space')
      PL.step(await PL.page.getAttribute('[data-testid="film-suite-project"]', 'aria-expanded') === 'false', 'locked project switcher ignores Enter and Space')
    }
    await PL.page.evaluate(() => { window.__fake.shootHold = false })
    await PL.page.waitForFunction(() => Object.values(window.__fake.shootJobs).every(j => !['queued', 'running'].includes(j.state)), null, { timeout: 15000 }).catch(() => {})

    // Restore: a persisted project re-opens; meanwhile only the quiet "Opening" state.
    const SAVED = JSON.stringify({ kind: 'project', project_id: 'prj_' + '7'.repeat(32) })
    await setModule('image')
    await PL.install('full', { keepChooser: true, session: SAVED, before: [() => { window.__holdRestore = true }, RECENT] })
    await PL.page.waitForTimeout(150)
    let r1 = await st()
    const opening = await PL.page.evaluate(s => { const d = document.querySelector(s + ' [data-testid="project-restoring"]'); return { text: d ? (d.querySelector('.fss-status-t') || {}).textContent || '' : '', spinner: Boolean(d && d.querySelector('[data-spinner]')), list: Boolean(document.querySelector(s + ' [data-testid="project-recent"]')) } }, START)
    PL.step(r1.image === 0 && r1.fsh === 0 && r1.chromeInDom === 0 && !/No project|Loose work/.test(r1.head) && r1.open,
      `restoring: only the start screen, no module mounted, no bar and never "Loose work" ${JSON.stringify(r1)}`)
    PL.step(/^Opening (Harbour film|the last project)…$/.test(opening.text) && opening.spinner && !opening.list, `restoring shows a quiet "Opening <name>…" with the Hermes spinner, nothing else yet ${JSON.stringify(opening)}`)
    await PL.shot('start-opening')
    await PL.page.waitForSelector(START + ' [data-testid="project-loose"]', { timeout: 4000 }).catch(() => {})
    r1 = await st()
    PL.step(r1.open && r1.decided === 'false' && await PL.page.locator(START + ' [data-testid="project-restoring"]').count() === 1 && await PL.page.locator(START + ' [data-testid="project-recent"]').count() === 3,
      `a slow restore keeps "Opening" and offers the projects under it (still answerable) ${JSON.stringify(r1)}`)
    await PL.page.evaluate(() => window.__restoreHold && window.__restoreHold()); await PL.page.waitForTimeout(500)
    r1 = await st()
    PL.step(!r1.open && /^Harbour film/.test(r1.head) && r1.image === 1, `the restored project is committed and the modules mount ${JSON.stringify(r1)}`)
    // Race guard: an explicit choice during the restore wins over its late answer.
    await PL.install('full', { keepChooser: true, session: SAVED, before: [() => { window.__holdRestore = true }, RECENT] })
    await PL.page.waitForSelector(START + ' [data-testid="project-loose"]', { timeout: 4000 }).catch(() => {})
    await PL.page.click(START + ' [data-testid="project-loose"]'); await PL.page.waitForTimeout(200)
    await PL.page.evaluate(() => window.__restoreHold && window.__restoreHold()); await PL.page.waitForTimeout(400)
    r1 = await st()
    PL.step(!r1.open && /^Loose work/.test(r1.head), `a late restore answer never overrides an explicit choice made meanwhile ${JSON.stringify(r1)}`)
    await PL.page.evaluate(() => { window.__holdRestore = false })
    // Explicit failures must explain the problem; a stale automatic restore is quiet.
    const FAIL = () => { const base = window.fakeRest
      window.fakeRest = (u, o) => u === '/projects/recent' ? Promise.resolve({ projects: [{ project_id: 'prj_' + '7'.repeat(32), name: 'Harbour film', available: true }] })
        : u === '/projects/open-recent' ? Promise.resolve({ error: { code: 'project_not_found', message: 'Project not found' } }) : base(u, o) }
    for (const width of [1456, 496]) {
      await PL.page.setViewportSize({ width, height: 900 })
      await PL.install('full', { keepChooser: true, session: null, before: FAIL })
      await PL.page.waitForSelector(START + ' [data-testid="project-recent"]', { timeout: 5000 })
      await PL.page.click(START + ' [data-testid="project-recent"]')
      await PL.page.waitForSelector(START + ' [role="alert"]', { timeout: 5000 })
      const message = await PL.page.textContent(START + ' [role="alert"]')
      // Changed by w39-regress (VISION "Never" 1; the sentences came with 7152cdf9/57d50afc): the note is the fact, exactly; the remedy is the Open folder… action beside it.
      PL.step(message === 'Project folder not found' && await PL.page.getByRole('button', { name: 'Open folder…', exact: true }).isEnabled(), `open error names the missing project folder as a fact, Open folder… is the remedy at ${width}: ${message}`)
      await PL.install('full', { keepChooser: true, session: SAVED, before: FAIL })
      await PL.page.waitForSelector(START + ' [data-testid="project-recent"]', { timeout: 5000 })
      const alerts = await PL.page.locator(START + ' [role="alert"]').count()
      PL.step(alerts === 0, `stale restore returns quietly to Start at ${width}: ${alerts} alerts`)
      await PL.install('full', { keepChooser: true, session: null, before: FAIL })
      await PL.page.waitForSelector(START + ' [data-testid="project-recent"]', { timeout: 5000 })
      await PL.page.evaluate(() => { const old = window.fakeRest; window.fakeRest = (u, o) => u === '/projects/open-recent' ? Promise.reject(new Error('offline')) : old(u, o) })
      await PL.page.click(START + ' [data-testid="project-recent"]')
      await PL.page.waitForSelector(START + ' [role="alert"]', { timeout: 5000 })
      const offline = await PL.page.textContent(START + ' [role="alert"]')
      PL.step(offline === "Continuo's backend is not answering", `transport refusal names the fact, no instruction at ${width}: ${offline}`)
      await PL.page.evaluate(() => { const old = window.fakeRest; window.fakeRest = (u, o) => u === '/projects/open-recent' ? Promise.resolve({ error: { code: 'new_code' } }) : old(u, o) })
      await PL.page.click(START + ' [data-testid="project-recent"]')
      await PL.page.waitForFunction(() => document.querySelector('[data-testid="project-start"] [role="alert"] small')?.textContent.includes('new_code'), null, { timeout: 5000 })
      const unknown = await PL.page.textContent(START + ' [role="alert"]')
      PL.step(unknown.includes('The project could not be opened.') && unknown.includes('new_code'), `unknown refusal carries its code at ${width}: ${unknown}`)
      await PL.page.evaluate(() => { const old = window.fakeRest; window.fakeRest = (u, o) => u === '/projects/open-recent' ? Promise.resolve({ error: { code: 'project_manifest_missing' } }) : old(u, o) })
      await PL.page.click(START + ' [data-testid="project-recent"]')
      await PL.page.waitForFunction(() => (document.querySelector('[data-testid="project-start"] [role="alert"]')?.textContent || '').includes('Project file missing'), null, { timeout: 5000 })
      const missingFile = await PL.page.textContent(START + ' [role="alert"]')
      PL.step(missingFile === 'Project file missing from its folder' && await PL.page.getByRole('button', { name: 'Open folder…', exact: true }).isEnabled(), `missing manifest is named as a fact, Open folder… is the remedy at ${width}: ${missingFile}`)
      await PL.page.evaluate(() => { const old = window.fakeRest; window.fakeRest = (u, o) => u === '/projects/open-recent' ? Promise.resolve({ error: { code: 'project_incomplete' } }) : old(u, o) })
      await PL.page.click(START + ' [data-testid="project-recent"]')
      await PL.page.waitForFunction(() => (document.querySelector('[data-testid="project-start"] [role="alert"]')?.textContent || '').includes('Sample creation was interrupted'), null, { timeout: 5000 })
      PL.step((await PL.page.textContent(START + ' [role="alert"]')) === 'Sample creation was interrupted' && await PL.page.locator(START + ' [data-testid="start-sample"]').isVisible() && await PL.page.locator(START + ' [data-testid="start-sample"]').isEnabled(), `incomplete open names the fact and offers a fresh sample (the action is the remedy) at ${width}`)
    }
    const ONLY_INCOMPLETE = () => { const base = window.fakeRest; window.fakeRest = (u, o) => u === '/projects/recent' ? Promise.resolve({ projects: [{ project_id: 'prj_' + '7'.repeat(32), name: 'Sample film', available: false, state: 'incomplete' }] }) : base(u, o) }
    for (const width of [1456, 496]) {
      await PL.page.setViewportSize({ width, height: 900 })
      await PL.install('full', { keepChooser: true, session: null, before: ONLY_INCOMPLETE })
      await PL.page.waitForSelector(START + ' [data-missing="true"]', { timeout: 5000 })
      const label = await PL.page.textContent(START + ' [data-missing="true"] .fss-sub')
      PL.step(label === 'Creation incomplete' && await PL.page.locator(START + ' [data-testid="start-sample"]').isVisible(), `interrupted sample is marked and fresh sample offered at ${width}: ${label}`)
      await PL.page.click(START + ' [data-missing="true"]', { force: true })
      await PL.page.waitForSelector(START + ' [data-testid="start-drop-note"]', { timeout: 2000 }).catch(() => {})
      const note = await PL.page.locator(START + ' [data-testid="start-drop-note"]').textContent({ timeout: 1000 }).catch(() => '')
      PL.step(note === 'Sample creation was interrupted' && await PL.page.locator(START + ' [data-testid="start-sample"]').isEnabled(), `interrupted sample names the fact beside the enabled Sample film tile at ${width}: ${note}`)
    }
    const ONLY_MISSING = () => { const base = window.fakeRest; window.fakeRest = (u, o) => u === '/projects/recent' ? Promise.resolve({ projects: [{ project_id: 'prj_' + '7'.repeat(32), name: 'Sample film', available: false }] }) : base(u, o) }
    await PL.install('full', { keepChooser: true, session: null, before: ONLY_MISSING })
    await PL.page.waitForSelector(START + ' [data-missing="true"]', { timeout: 5000 })
    PL.step(await PL.page.locator(START + ' [data-testid="start-sample"]').count() === 1, 'a missing sample does not prevent creating a fresh sample')
    const missingLabel = await PL.page.textContent(START + ' [data-missing="true"] .fss-sub')
    PL.step(missingLabel === 'Project unavailable', `offline project does not claim its folder is absent: ${missingLabel}`)
    await PL.page.click(START + ' [data-missing="true"]', { force: true })
    await PL.page.waitForSelector(START + ' [data-testid="start-drop-note"]', { timeout: 2000 }).catch(() => {})
    const offlineNote = await PL.page.locator(START + ' [data-testid="start-drop-note"]').textContent({ timeout: 1000 }).catch(() => '')
    PL.step(offlineNote === 'Project folder or project file unavailable' && await PL.page.getByRole('button', { name: 'Open folder…', exact: true }).isEnabled(), `offline tile names the cause as a fact, Open folder… is the remedy: ${offlineNote}`)
    await PL.install('full', { keepChooser: true, session: SAVED, before: RECENT })
    await PL.page.waitForSelector('[data-testid="film-suite-project"]', { timeout: 5000 })
    // The missing-folder row, close up.
    await PL.page.click('[data-testid="film-suite-project"]'); await PL.page.click('[data-testid="project-menu-all"]'); await PL.page.waitForTimeout(300) // p5d-frm: the name opens the project menu; All projects = Start
    await PL.page.hover(START + ' [data-missing="true"]').catch(() => {})
    await PL.shot('start-missing-folder')
    await PL.page.keyboard.press('Escape'); await PL.page.waitForTimeout(200)
  }
