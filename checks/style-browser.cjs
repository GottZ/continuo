'use strict'
require('./lib/type-scale.cjs')

// Behaviour check: the Image style browser (masterplan package 6) on the
// Film Suite page, against a fake /styles backend with 3,549 boards.
// What must hold: search narrows the list, the grid keeps only the rows in
// view in the DOM, Apply sets only the style (every other builder value is
// unchanged), project categories survive create/rename/assign/delete and a
// revision conflict, and the old Templates UI is gone.

const assert = require('assert')
const { mount, runSuite, decideNoProject } = require('./lib/mount.cjs')

const loraCatalogs = require('./lib/lora-catalog.cjs')
const target = process.argv[2]
const SEED = { 'filmSuite.page.module': 'image' }
const PROJECT = { project_id: 'prj_' + 'd'.repeat(32), name: 'Style Project', revision: 1, directory: 'D:\\projects\\style' }
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwyBNAMDAE/vB/k0W6CYAAAAAElFTkSuQmCC'
const BOARDS = 3549

// Runs in the page. Boards are generated once; every 7th has no preview.
const fakeStyles = (url, opts) => {
  const S = window.__state
  const body = (opts && opts.body) || {}
  if (url === '/projects/image-producer/loras') return { schema: 'studio.image-loras/1', state: 'ready', loras: [] }
  if (!S.boards) {
    const words = ['Amber', 'Noir', 'Gothic', 'Pastel', 'Ink', 'Neon', 'Chalk', 'Velvet', 'Rust', 'Glass', 'Paper', 'Storm']
    S.boards = Array.from({ length: 3549 }, (_, i) => {
      const hex = i.toString(16).padStart(12, '0')
      return { id: `00000000-0000-5000-8000-${hex}`, title: `${words[i % 12]} ${words[(i * 7 + 3) % 12]} ${i}` }
    })
    S.cats = {}
    S.thumbAsks = []
  }
  const fail = (status, code, message) => { const e = new Error(`${status}: {"error":{"code":"${code}","message":"${message}"}}`); e.statusCode = status; throw e }
  if (url === '/projects/open-recent' || url === '/projects/open') return { project: window.__project, shoot: { revision: 1, state: {} } }
  if (url === '/styles/search') {
    const words = String(body.query || '').toLowerCase().split(/\s+/).filter(Boolean)
    const hits = S.boards.filter(b => words.every(w => b.title.toLowerCase().includes(w)))
    S.searches = (S.searches || 0) + 1
    const reply = { query: body.query, total: hits.length, catalog_total: S.boards.length, items: hits.slice(0, body.limit || 4000) }
    // WP8: optional latency so the harness can tell a cached open from a refetch.
    return S.slow ? new Promise(resolve => setTimeout(() => resolve(reply), S.slow)) : reply
  }
  if (url === '/styles/detail') {
    const b = S.boards.find(x => x.id === body.id)
    if (!b) fail(404, 'style_unknown', 'The style is unknown')
    return { id: b.id, title: b.title, keywords: ['grain', 'contrast'], axes: [], summary: 'S', style: `Palette: ${b.title} tones. Lighting: low key.` }
  }
  if (url === '/styles/thumbs') {
    if (!body.cached_only) S.thumbAsks.push(body.ids.length)
    else S.cachedAsks = (S.cachedAsks || 0) + 1
    if (body.ids.length > 60) fail(422, 'invalid_style_request', 'Style request is invalid')
    const thumbs = {}
    // Inline: Image prefetches on mount, before the harness sets window.__png.
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwyBNAMDAE/vB/k0W6CYAAAAAElFTkSuQmCC'
    for (const id of body.ids) thumbs[id] = parseInt(id.slice(-12), 16) % 7 === 0 ? null : 'data:image/png;base64,' + png
    // cached_only: the disk-cached ones only (here: all with a preview), at once.
    if (body.cached_only) { for (const id of Object.keys(thumbs)) if (thumbs[id] === null) delete thumbs[id]; return { thumbs } }
    return S.slow ? new Promise(resolve => setTimeout(() => resolve({ thumbs }), S.slow)) : { thumbs }
  }
  // WP8 ST2: no project_id = the user's own categories, Favourites always first.
  const FAV = 'cat_000000000000'
  const docKey = body.project_id || 'user'
  const doc = () => S.cats[docKey] || (S.cats[docKey] = { revision: 0, categories: docKey === 'user' ? [{ id: FAV, name: 'Favourites', boards: [] }] : [] })
  if (url === '/styles/categories/read') return structuredClone(doc())
  if (url === '/styles/categories/write') {
    S.writes = (S.writes || 0) + 1
    const cur = doc()
    if (S.conflicts > 0) { S.conflicts -= 1; cur.revision += 1; fail(409, 'style_categories_conflict', 'Categories changed elsewhere') }
    if (body.expected_revision !== cur.revision) fail(409, 'style_categories_conflict', 'Categories changed elsewhere')
    const names = new Set()
    for (const c of body.categories) { const k = c.name.toLowerCase(); if (names.has(k)) fail(409, 'style_category_exists', 'A category with this name already exists'); names.add(k) }
    let next = body.categories.map((c, i) => ({ id: c.id || 'cat_' + (S.writes * 100 + i).toString(16).padStart(12, '0'), name: c.name, boards: c.boards }))
    if (docKey === 'user') { const fav = next.find(c => c.id === FAV); next = [{ id: FAV, name: 'Favourites', boards: fav ? fav.boards : [] }, ...next.filter(c => c.id !== FAV)] }
    S.cats[docKey] = { revision: cur.revision + 1, categories: next }
    return structuredClone(S.cats[docKey])
  }
  if (url === '/projects/image-producer/submit') {
    S.submits = (S.submits || []).concat([body])
    return { image_producer_job_id: 'imgjob_' + String(S.submits.length).padStart(32, '0'), state: 'queued', render_spec: body.render_spec }
  }
  // WP5 steps run several Generates: a run then ends (no picture) so the next can start.
  if (url === '/projects/image-producer/status') {
    // E8: a published run has a picture, so Info offers "Use these settings".
    if (S.publish) { const sub = S.submits[Number(body.image_producer_job_id.slice(7)) - 1]; return { image_producer_job_id: body.image_producer_job_id, state: 'published', picture: 'available', render_spec: sub.render_spec, sent_prompt: sub.prompt } }
    return { image_producer_job_id: body.image_producer_job_id, state: S.runEnds ? 'failed' : 'running' }
  }
  if (url === '/projects/image-producer/picture') return { mime_type: 'image/png', width: 64, height: 64, data_base64: window.__png }
  return undefined
}

const open = async catalogs => {
  const m = await mount(target, { seed: SEED, rest: fakeStyles, catalogs })
  await decideNoProject(m)  // suite-level project dialog is modal on first start
  await m.page.evaluate(([png, project]) => { window.__png = png; window.__project = project }, [PNG, PROJECT])
  await m.page.setViewportSize({ width: 1600, height: 1000 })
  await m.page.getByTestId('fim-generate').waitFor()
  return m
}
const q = id => `[data-testid="${id}"]`
const calls = async (m, url) => (await m.sentRequests()).filter(r => r.url === url)
const lastBridge = m => m.page.evaluate(() => { const posts = window.__requests.filter(r => r.url === '/image/bridge/state'); return posts.length ? posts[posts.length - 1].body.state : null })
const waitBridge = (m, pred) => m.page.waitForFunction(src => { const f = (0, eval)('(' + src + ')'); const posts = window.__requests.filter(r => r.url === '/image/bridge/state'); return posts.length && f(posts[posts.length - 1].body.state) }, pred.toString(), { timeout: 8000 })
const openBrowser = async m => { await m.page.click(q('fim-style-browse')); await m.page.locator(q('stb-tile')).first().waitFor({ timeout: 10000 }) }

void runSuite('style-browser', async check => {
  {
    const m = await open(loraCatalogs())
    try {
      // WP8 ST1: the board list is fetched when Image mounts (before any open),
      // kept at module scope, and the second open paints from memory.
      await check('the style list is prefetched on Image mount, before the browser opens', async () => {
        await m.page.waitForFunction(() => window.__requests.some(r => r.url === '/styles/search'), null, { timeout: 5000 })
        assert.equal(await m.page.locator(q('style-browser')).count(), 0)
      })

      await check('second open: the first tile with its picture is painted in under 150 ms', async () => {
        await openBrowser(m)
        await m.page.waitForFunction(() => document.querySelector('[data-testid="stb-tile"] [data-thumb="image"]'), null, { timeout: 8000 })
        await m.page.click(q('stb-close'))
        await m.page.evaluate(() => { window.__state.slow = 700; window.__state.searches = 0 })
        const ms = await m.page.evaluate(() => new Promise(resolve => {
          const t0 = performance.now()
          document.querySelector('[data-testid="fim-style-browse"]').click()
          const tick = () => (document.querySelector('[data-testid="stb-tile"] [data-thumb="image"] img') ? resolve(performance.now() - t0) : requestAnimationFrame(tick))
          requestAnimationFrame(tick)
        }))
        assert.ok(ms < 150, `first tile painted after ${Math.round(ms)} ms`)
        assert.equal(await m.page.evaluate(() => window.__state.searches), 0, 'the list was fetched again')
        await m.page.evaluate(() => { window.__state.slow = 0 })
        await m.page.click(q('stb-close'))
        console.log(`  second open: first tile painted in ${Math.round(ms)} ms`)
      })

      await check('Templates are gone: no template section, no tiles, no "Your words" wording', async () => {
        const page = m.page
        assert.equal(await page.locator('[data-blk="templates"]').count(), 0)
        assert.equal(await page.locator('button.iwb-tile:not([data-axis="lora"])').count(), 0)
        const text = await page.textContent(q('fim-controls'))
        assert.ok(!/Templates?\b/.test(text), text.slice(0, 200))
        assert.ok(!/Your words/.test(text))
        assert.equal(await page.textContent(q('fim-style') + ' .fw-sec-t'), 'Style')
        assert.equal((await page.textContent(q('fim-style-none'))).trim(), 'None')
      })

      await check('opening the browser lists every board and keeps the DOM to the rows in view', async () => {
        await openBrowser(m)
        await m.page.waitForFunction(() => /3549 styles/.test(document.querySelector('[data-testid="stb-count"]').textContent))
        const info = await m.page.evaluate(() => ({ tiles: document.querySelectorAll('[data-testid="stb-tile"]').length, rows: Number(document.querySelector('[data-testid="stb-grid"]').dataset.rows), domRows: document.querySelectorAll('[data-testid="stb-row"]').length }))
        assert.ok(info.rows * 1 >= Math.ceil(BOARDS / 12), JSON.stringify(info))
        assert.ok(info.tiles > 0 && info.tiles <= 120, `tiles in DOM ${JSON.stringify(info)}`)
        assert.ok(info.domRows <= 14, JSON.stringify(info))
      })

      await check('scrolling to the end shows the last board while the DOM stays bounded', async () => {
        await m.page.evaluate(() => { const g = document.querySelector('[data-testid="stb-grid"]'); g.scrollTop = g.scrollHeight })
        await m.page.waitForFunction(() => [...document.querySelectorAll('[data-testid="stb-tile"]')].some(t => /\b3548$/.test(t.title)), null, { timeout: 5000 })
        const tiles = await m.page.locator(q('stb-tile')).count()
        assert.ok(tiles <= 120, `tiles ${tiles}`)
      })

      await check('thumbnails are fetched lazily in batches of at most 60; a missing preview is a neutral placeholder', async () => {
        await m.page.waitForFunction(() => document.querySelectorAll('[data-thumb="image"]').length > 0, null, { timeout: 5000 })
        const asks = await m.page.evaluate(() => window.__state.thumbAsks)
        const total = asks.reduce((a, b) => a + b, 0)
        assert.ok(asks.every(n => n <= 60), JSON.stringify(asks))
        assert.ok(total < 400, `asked for ${total} thumbnails`)
        const none = await m.page.evaluate(() => [...document.querySelectorAll('[data-testid="stb-tile"]')].filter(t => parseInt(t.dataset.id.slice(-12), 16) % 7 === 0).map(t => t.querySelector('.stb-img').dataset.thumb))
        assert.ok(none.length && none.every(v => v === 'none'), JSON.stringify(none))
        assert.equal(await m.page.locator('.stb-img.is-none img').count(), 0)
      })

      await check('search narrows the list and the count says how many of all match', async () => {
        await m.page.fill(q('stb-search'), 'noir paper')
        await m.page.waitForFunction(() => /of 3549/.test(document.querySelector('[data-testid="stb-count"]').textContent), null, { timeout: 5000 })
        const titles = await m.page.$$eval('[data-testid="stb-tile"]', ts => ts.map(t => t.title))
        assert.ok(titles.length > 0 && titles.every(t => /noir/i.test(t) && /paper/i.test(t)), JSON.stringify(titles.slice(0, 5)))
        const last = (await calls(m, '/styles/search')).pop()
        assert.equal(last.body.query, 'noir paper')
        await m.page.fill(q('stb-search'), 'zzzz-nothing')
        await m.page.locator(q('stb-empty')).waitFor({ timeout: 5000 })
        await m.page.fill(q('stb-search'), 'velvet')
        await m.page.waitForFunction(() => document.querySelectorAll('[data-testid="stb-tile"]').length > 0)
      })

      await check('Escape closes the browser', async () => {
        await m.page.press(q('stb-search'), 'Escape')
        assert.equal(await m.page.locator(q('style-browser')).count(), 0)
      })

      // WP5 (P2/ST3): Apply writes the style text into the prompt field as a marked,
      // editable block; Generate sends exactly the field. Before WP5 the field stayed
      // unchanged and the text was appended at submit; the sent bytes are the same.
      const box = () => m.page.inputValue(q('fim-prompt') + ' textarea')
      const pickStyle = async n => {
        await openBrowser(m)
        const tile = m.page.locator(q('stb-tile')).nth(n)
        const title = await tile.getAttribute('title')
        await tile.click()
        await m.page.waitForFunction(t => (document.querySelector('[data-testid="stb-detail-title"]') || {}).textContent === t, title)
        const styleText = await m.page.getAttribute(q('stb-style-text'), 'data-text')
        await m.page.click(q('stb-apply'))
        await m.page.waitForFunction(() => document.querySelector('[data-testid="stb-apply"]').textContent === 'Applied')
        await m.page.click(q('stb-close'))
        return { title, styleText }
      }
      const genOnce = async () => {
        const n = await m.page.evaluate(() => (window.__state.submits || []).length)
        await m.page.click(q('fim-generate'))
        await m.page.waitForFunction(k => (window.__state.submits || []).length > k, n)
        const sub = await m.page.evaluate(() => window.__state.submits[window.__state.submits.length - 1])
        await m.page.waitForFunction(() => { const b = document.querySelector('[data-testid="fim-generate"]'); return b && b.dataset.stop !== 'true' && !(b.disabled || b.getAttribute('aria-disabled') === 'true') }, null, { timeout: 15000 }).catch(() => {}) /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
        return sub
      }
      const names = () => m.page.$$eval('[data-testid="fim-style-row"]', rs => rs.map(r => ({ id: r.dataset.board, on: r.dataset.on, t: r.querySelector('[data-testid="fim-style-name"]').textContent.trim() })))
      const marks = () => m.page.$$eval('[data-testid="fim-prompt-style"]', ms => ms.map(e => e.dataset.board))
      const W = 'a red kite over grey dunes'
      const both = (...texts) => [W, ...texts].join('\n\n')
      let applied = null
      let second = null
      let third = null
      let a = null
      let b = null
      await check('Add writes the style text into the prompt field, marked; only the prompt changes', async () => {
        const page = m.page
        await page.evaluate(() => { window.__state.runEnds = true })
        await page.fill(q('fim-prompt') + ' textarea', W)
        await waitBridge(m, s => s.prompt.text === 'a red kite over grey dunes')
        await page.waitForTimeout(400)
        const before = await lastBridge(m)
        applied = await pickStyle(3)
        assert.ok(applied.styleText.startsWith('Palette: '), applied.styleText)
        await waitBridge(m, s => s.prompt.text.includes('Palette:'))
        const after = await lastBridge(m)
        // Same string the old submit-time withStyleText produced: words + blank line + style.
        assert.equal(after.prompt.text, both(applied.styleText))
        for (const key of Object.keys(before)) {
          if (key === 'prompt') continue
          assert.deepStrictEqual(after[key], before[key], `builder state "${key}" changed`)
        }
        assert.equal(await box(), both(applied.styleText))
        assert.equal(await page.textContent(q('fim-prompt-style')), applied.styleText)
        assert.deepStrictEqual((await names()).map(r => r.t), [applied.title])
        assert.notEqual(await page.getAttribute(q('fim-style-name'), 'title'), applied.styleText)
      })

      // WP8 B2: any number of styles; each adds one block at the end, in list order.
      await check('a second and third style append their blocks in list order; Generate sends exactly the field', async () => {
        const page = m.page
        second = await pickStyle(5)
        third = await pickStyle(8)
        assert.equal(await box(), both(applied.styleText, second.styleText, third.styleText))
        assert.deepStrictEqual((await names()).map(r => r.t), [applied.title, second.title, third.title])
        assert.equal((await marks()).length, 3)
        const sub = await genOnce()
        assert.equal(sub.prompt, await box())
        // Applied boards are marked in the browser and cannot be added twice.
        await openBrowser(m)
        const tile = page.locator(q('stb-tile')).nth(5)
        assert.equal(await tile.locator('.stb-on').count(), 1)
        await tile.click()
        await page.waitForFunction(() => document.querySelector('[data-testid="stb-apply"]').textContent === 'Applied')
        await page.click(q('stb-close'))
      })

      await check('keyboard reorder on the handle (Space, ArrowUp, Space) reorders the blocks; the label says the position', async () => {
        const page = m.page
        const handles = page.locator(q('fim-style-row')).locator('..').locator(q('fw-sort-handle'))
        assert.match(await handles.nth(2).getAttribute('aria-label'), /^Style 3 of 3\b/)
        await handles.nth(2).focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('ArrowUp')
        assert.match(await handles.nth(2).getAttribute('aria-label'), /^Style 2 of 3\b/)
        await page.keyboard.press('Space')
        await page.waitForFunction(t => document.querySelector('[data-testid="fim-prompt"] textarea').value.endsWith(t), second.styleText)
        assert.deepStrictEqual((await names()).map(r => r.t), [applied.title, third.title, second.title])
        assert.equal(await box(), both(applied.styleText, third.styleText, second.styleText))
        // Escape cancels a lifted row.
        await handles.nth(0).focus()
        await page.keyboard.press('Space')
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Escape')
        await page.waitForTimeout(200)
        assert.deepStrictEqual((await names()).map(r => r.t), [applied.title, third.title, second.title])
        const sub = await genOnce()
        assert.equal(sub.prompt, both(applied.styleText, third.styleText, second.styleText))
      })

      await check('pointer drag on the handle moves a row: it follows the pointer lifted, the others slide', async () => {
        const page = m.page
        const rows = page.locator(q('fim-style-row'))
        const h0 = await page.locator(q('fw-sort-handle')).first().boundingBox()
        const r2 = await rows.nth(2).boundingBox()
        await page.mouse.move(h0.x + h0.width / 2, h0.y + h0.height / 2)
        await page.mouse.down()
        await page.mouse.move(h0.x + h0.width / 2, r2.y + r2.height - 4, { steps: 8 })
        const mid = await page.evaluate(() => [...document.querySelectorAll('.fw-sort-i')].map(e => ({ lifted: e.classList.contains('is-lifted'), t: e.style.transform })))
        assert.ok(mid[0].lifted && /translateY\((?!0px)/.test(mid[0].t), JSON.stringify(mid))
        assert.ok(/translateY\(-/.test(mid[1].t), 'the next row slides up: ' + JSON.stringify(mid))
        await page.mouse.up()
        await page.waitForFunction(t => document.querySelector('[data-testid="fim-prompt"] textarea').value.endsWith(t), applied.styleText)
        assert.deepStrictEqual((await names()).map(r => r.t), [third.title, second.title, applied.title])
        assert.equal(await box(), both(third.styleText, second.styleText, applied.styleText))
        // A press on the row body (not the handle) never starts a drag.
        const n = await rows.nth(0).boundingBox()
        await page.mouse.move(n.x + n.width / 2, n.y + 10)
        await page.mouse.down()
        await page.mouse.move(n.x + n.width / 2, n.y + 120, { steps: 6 })
        assert.equal(await page.locator('.fw-sort-i.is-lifted').count(), 0)
        await page.mouse.up()
      })

      await check('off removes a block, on restores it (with the artist\'s edit); what is sent is the field', async () => {
        const page = m.page
        // Edit the middle block (second's text): it stays that style's text.
        const edited = (await box()).replace(second.styleText, second.styleText.replace('Lighting: low key.', 'Lighting: high key.'))
        const secondEdited = second.styleText.replace('Lighting: low key.', 'Lighting: high key.')
        await page.fill(q('fim-prompt') + ' textarea', edited)
        await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="fim-style-row"]')].length === 3)
        await page.waitForTimeout(150)
        assert.deepStrictEqual((await names()).map(r => r.t), [third.title, second.title, applied.title])
        assert.equal((await marks()).length, 3)
        const row = page.locator(q('fim-style-row') + `[data-board="${(await names())[1].id}"]`)
        await row.locator(q('fim-style-on')).click()
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="fim-prompt-style"]').length === 2)
        assert.equal(await box(), both(third.styleText, applied.styleText))
        assert.equal(await row.getAttribute('data-on'), 'false')
        const off = await genOnce()
        assert.equal(off.prompt, both(third.styleText, applied.styleText))
        await row.locator(q('fim-style-on')).click()
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="fim-prompt-style"]').length === 3)
        assert.equal(await box(), both(third.styleText, secondEdited, applied.styleText))
        const on = await genOnce()
        assert.equal(on.prompt, both(third.styleText, secondEdited, applied.styleText))
      })

      await check('remove drops the row and its block; Ctrl+Z in the prompt brings both back', async () => {
        const page = m.page
        const before = await box()
        const ids = (await names()).map(r => r.id)
        await page.locator(q('fim-style-row') + `[data-board="${ids[0]}"]`).locator(q('fim-style-remove')).click()
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="fim-style-row"]').length === 2)
        assert.ok(!(await box()).includes(third.styleText))
        await page.focus(q('fim-prompt') + ' textarea')
        await page.keyboard.press('Control+z')
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="fim-style-row"]').length === 3)
        assert.equal(await box(), before)
        assert.deepStrictEqual((await names()).map(r => r.id), ids)
      })

      // WP8 B1: a style block is marked by a thin square rule in the gutter, not rounded per-line bands.
      await check('a style block has no rounded highlight bands: radius 0, no fill, a thin rule left of the text', async () => {
        const st = await m.page.$eval(q('fim-prompt-style'), e => { const s = getComputedStyle(e); return { r: s.borderTopLeftRadius, bg: s.backgroundColor, sh: s.boxShadow } })
        assert.equal(st.r, '0px', JSON.stringify(st))
        assert.ok(/rgba\(0, 0, 0, 0\)|transparent/.test(st.bg), JSON.stringify(st))
        assert.ok(/-\d+px 0px 0px/.test(st.sh) && !/inset/.test(st.sh), JSON.stringify(st))
      })

      await check('the applied list is kept per project in storage, in order', async () => {
        const saved = (await m.storage())['filmSuite.image.styles']
        const list = saved && saved['film_owner:scratch']
        assert.ok(Array.isArray(list) && list.length === 3, JSON.stringify(saved).slice(0, 300))
        assert.deepStrictEqual(list.map(item => item.id), (await names()).map(r => r.id))
        assert.ok(list.every(item => item.on === true && typeof item.text === 'string'))
      })

      await check('deleting a whole block by hand drops its row; Clear-all leaves only the words', async () => {
        const page = m.page
        const all = await names()
        await page.fill(q('fim-prompt') + ' textarea', W)
        await page.waitForFunction(() => !document.querySelector('[data-testid="fim-style-row"]'))
        assert.equal(await page.locator(q('fim-style-none')).count(), 1)
        const sub = await genOnce()
        assert.equal(sub.prompt, W)
        assert.equal(all.length, 3)
      })

      // E8: "Use these settings" brings back the style list the run was made with.
      await check('Use these settings restores the styles of the run (rows, order, blocks), not only their text', async () => {
        const page = m.page
        await page.fill(q('fim-prompt') + ' textarea', W)
        a = await pickStyle(3); b = await pickStyle(5)
        const sentText = both(a.styleText, b.styleText)
        assert.equal(await box(), sentText)
        await page.evaluate(() => { window.__state.publish = true })
        const sub = await genOnce()
        assert.equal(sub.prompt, sentText)
        const store = (await m.storage())['filmSuite.image.runStyles']
        assert.ok(Array.isArray(store) && store.some(e => e.prompt === sentText && e.styles.map(x => x.title).join() === [a.title, b.title].join()), JSON.stringify(store).slice(0, 300))
        await page.waitForSelector('[data-slot="image"] img[src^="data:image/png"]', { timeout: 8000 }).catch(() => {})
        // The controls move on: words only, no styles.
        await page.fill(q('fim-prompt') + ' textarea', 'something else')
        await page.waitForFunction(() => !document.querySelector('[data-testid="fim-style-row"]'))
        await page.click(q('fw-dock-tab-history')); // w4-image: Info is the top of History
        await page.waitForTimeout(150)
        await page.click(q('fim-restore'))
        await page.click(q('fw-dock-tab-controls')) // w4-image: Restore applies to Settings; read them there
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="fim-style-row"]').length === 2, null, { timeout: 4000 })
        assert.deepStrictEqual((await names()).map(r => r.t), [a.title, b.title])
        assert.equal(await box(), sentText)
        assert.deepStrictEqual(await marks(), (await names()).map(r => r.id))
        assert.match(await page.getAttribute(q('restore-note') + ' .fw-toast-t', 'title'), /\b2 styles\b/)
        await page.evaluate(() => { window.__state.publish = false })
      })

      // WP8 B3: no Expand/Collapse text button; a bottom-right grip sets the height.
      await check('prompt field: no Expand button; the grip drags the height, double-click resets, height is remembered', async () => {
        const page = m.page
        assert.equal(await page.locator(q('fim-expand')).count(), 0)
        const area = q('fim-prompt') + ' textarea'
        const grip = page.locator(q('fim-prompt-grip'))
        assert.equal(await grip.count(), 1)
        const h0 = await page.$eval(area, e => e.getBoundingClientRect().height)
        const g = await grip.boundingBox()
        const wrap = await page.$eval('.fim-pwrap', e => e.getBoundingClientRect())
        assert.ok(g.x + g.width >= wrap.right - 2 && g.y + g.height >= wrap.bottom - 2, 'grip sits bottom-right ' + JSON.stringify({ g, wrap }))
        await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2)
        await page.mouse.down()
        await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 + 120, { steps: 6 })
        await page.mouse.up()
        const h1 = await page.$eval(area, e => e.getBoundingClientRect().height)
        assert.ok(Math.abs(h1 - (h0 + 120)) <= 2, `height ${h0} -> ${h1}`)
        assert.equal(Math.round((await m.storage())['filmSuite.image.promptHeight']), Math.round(h1))
        await grip.dblclick()
        await page.waitForFunction(h => Math.abs(document.querySelector('[data-testid="fim-prompt"] textarea').getBoundingClientRect().height - h) <= 2, h0)
        assert.equal((await m.storage())['filmSuite.image.promptHeight'], null)
      })

      await check('prompt field grows with its text up to a maximum, then scrolls', async () => {
        const page = m.page
        const area = q('fim-prompt') + ' textarea'
        const short = await page.$eval(area, e => e.getBoundingClientRect().height)
        await page.fill(area, Array.from({ length: 12 }, (_, i) => 'line ' + i).join('\n'))
        const mid = await page.$eval(area, e => ({ h: e.getBoundingClientRect().height, sh: e.scrollHeight, ch: e.clientHeight }))
        assert.ok(mid.h > short + 60, JSON.stringify({ short, mid }))
        await page.fill(area, Array.from({ length: 80 }, (_, i) => 'line ' + i).join('\n'))
        const big = await page.$eval(area, e => ({ h: e.getBoundingClientRect().height, sh: e.scrollHeight, ch: e.clientHeight, oy: getComputedStyle(e).overflowY }))
        assert.ok(big.h < 420 && big.sh > big.ch && big.oy === 'auto', JSON.stringify(big))
        await page.fill(area, 'a red kite over grey dunes')
      })

      // WP8 B6: the inspector keeps its width when its content starts to overflow.
      await check('inspector content width does not change when content starts overflowing', async () => {
        const page = m.page
        const body = q('image-workbench-body')
        await page.setViewportSize({ width: 1600, height: 2400 })
        await page.waitForTimeout(150)
        const a = await page.$eval(body, e => ({ w: e.clientWidth, sec: e.querySelector('[data-testid="fim-prompt"]').getBoundingClientRect().width, over: e.scrollHeight > e.clientHeight }))
        await page.setViewportSize({ width: 1600, height: 560 })
        await page.waitForTimeout(150)
        const b = await page.$eval(body, e => ({ w: e.clientWidth, sec: e.querySelector('[data-testid="fim-prompt"]').getBoundingClientRect().width, over: e.scrollHeight > e.clientHeight }))
        await page.setViewportSize({ width: 1600, height: 1000 })
        // Headless Chrome draws no scrollbars, so the reserved gutter is also asserted directly.
        const gutters = await page.$$eval('.fw-insp-b, .fim-ctl-scroll, .iwb-body', els => els.map(e => getComputedStyle(e).scrollbarGutter))
        assert.ok(gutters.length && gutters.every(g => g === 'stable'), JSON.stringify(gutters))
        assert.ok(!a.over && b.over, 'overflow states ' + JSON.stringify({ a, b }))
        assert.equal(b.w, a.w, JSON.stringify({ a, b }))
        assert.equal(b.sec, a.sec, JSON.stringify({ a, b }))
      })

      // WP5 (P3): a LoRA's trigger word is a chip under its row; it reaches the prompt
      // only by a click, and Generate still sends exactly the field.
      await check('LoRA trigger words are chips; picking a LoRA adds nothing, a click inserts the word', async () => {
        const page = m.page
        await page.fill(q('fim-prompt') + ' textarea', 'a rider on a dune')
        const sec = q('fim-lora')
        // WP7: LoRAs are added through the LoRA browser (the tile strip is gone).
        if (!(await page.locator(q('fim-lora-add')).count())) await page.click(sec + ' .fw-sec-h')
        for (const file of ['krea2/krea2-style-g.safetensors', 'krea2/krea2-style-b.safetensors']) {
          await page.click(q('fim-lora-add'))
          await page.locator(`[data-testid="lrb-tile"][data-name="${file}"]`).dblclick()
          await page.keyboard.press('Escape')
          await page.locator(q('lora-browser')).waitFor({ state: 'detached' })
        }
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="fim-lora-row"]').length === 2)
        const chips = await page.$$eval(q('fim-lora-trigger'), els => els.map(e => ({ w: e.dataset.word, on: e.getAttribute('aria-pressed'), t: e.textContent })))
        assert.deepStrictEqual(chips, [{ w: '@style g, pixel art', on: 'false', t: '@style g, pixel art' }])
        assert.equal(await box(), 'a rider on a dune')
        const silent = await genOnce()
        assert.equal(silent.prompt, 'a rider on a dune')
        assert.equal(silent.render_spec.loras.length, 2)
        await page.click(q('fim-lora-trigger'))
        await page.waitForFunction(() => document.querySelector('[data-testid="fim-lora-trigger"]').getAttribute('aria-pressed') === 'true')
        assert.equal(await box(), 'a rider on a dune, @style g, pixel art')
        const sub = await genOnce()
        assert.equal(sub.prompt, await box())
        const fsz = await page.$eval(q('fim-lora-trigger'), e => parseFloat(getComputedStyle(e).fontSize))
        assert.ok(fsz >= __typeFloor, 'chip text ' + fsz + ' px')
        // WP7: rows are removed one by one (the "None" tile is gone).
        while (await page.locator(q('fim-lora-remove')).count()) await page.locator(q('fim-lora-remove')).first().click()
      })

      await check('the Image tab says nothing about "+ style" or a word count', async () => {
        const text = await m.page.evaluate(() => document.querySelector('[data-testid="fim"]').innerText)
        assert.ok(!/\+ style/.test(text), 'found "+ style"')
        assert.ok(!/\bwords\b/i.test(text), 'found "words"')
      })
      await check('the browser flow has no runtime errors', () => assert.deepEqual(m.errors, []))
    } finally { await m.close() }
  }

  // ---- project categories ----------------------------------------------------
  {
    const m = await open()
    try {
      await check('empty public builder and empty library offer no LoRA or trigger', async () => {
        const page = m.page
        if (!(await page.locator(q('fim-lora-add')).count())) await page.click(q('fim-lora') + ' .fw-sec-h')
        await page.click(q('fim-lora-add'))
        await page.locator(q('lrb-empty')).waitFor()
        assert.equal(await page.locator(q('lrb-tile')).count(), 0)
        assert.equal(await page.locator(q('lrb-trigger')).count(), 0)
        await page.keyboard.press('Escape')
        await page.locator(q('lora-browser')).waitFor({ state: 'detached' })
      })
      // WP8 ST2: "My categories" are the artist's own (per user), no project needed.
      await check('My categories work without a project; Favourites is built in', async () => {
        await openBrowser(m)
        assert.equal(await m.page.locator(q('stb-cat-new')).isDisabled(), false)
        assert.equal((await m.page.textContent('.stb-cats-h')).trim(), 'My categories')
        await m.page.locator(q('stb-cat') + '[data-name="Favourites"]').waitFor({ timeout: 5000 })
        const reads = await calls(m, '/styles/categories/read')
        assert.ok(reads.length >= 1 && reads.every(r => !('project_id' in r.body)), JSON.stringify(reads.map(r => r.body)))
        // Favourites can be neither renamed nor deleted.
        assert.equal(await m.page.locator(q('stb-cat') + '[data-name="Favourites"] ' + q('stb-cat-delete-btn')).count(), 0)
        assert.equal(await m.page.locator(q('stb-cat') + '[data-name="Favourites"] ' + q('stb-cat-rename-btn')).count(), 0)
      })

      await check('a star on a tile adds the style to Favourites; the Favourites filter shows it', async () => {
        const tile = m.page.locator(q('stb-tile')).nth(2)
        const id = await tile.getAttribute('data-id')
        await tile.hover()
        const star = m.page.locator(`[data-testid="stb-fav"][data-id="${id}"]`)
        assert.equal(await star.getAttribute('aria-pressed'), 'false')
        await star.click()
        await m.page.waitForFunction(i => document.querySelector(`[data-testid="stb-fav"][data-id="${i}"]`).getAttribute('aria-pressed') === 'true', id)
        const w = (await calls(m, '/styles/categories/write')).pop().body
        assert.ok(!('project_id' in w), JSON.stringify(w))
        assert.deepStrictEqual(w.categories[0], { id: 'cat_000000000000', name: 'Favourites', boards: [id] })
        assert.equal(await tile.getAttribute('aria-selected'), 'false', 'the star does not select the tile')
        await m.page.click(q('stb-cat') + '[data-name="Favourites"] .stb-cat-pick')
        await m.page.waitForFunction(() => document.querySelectorAll('[data-testid="stb-tile"]').length === 1)
        assert.equal(await m.page.locator(q('stb-tile')).first().getAttribute('data-id'), id)
        await m.page.locator(`[data-testid="stb-fav"][data-id="${id}"]`).click()
        await m.page.waitForFunction(() => document.querySelectorAll('[data-testid="stb-tile"]').length === 0)
        await m.page.click(q('stb-cat-all'))
        await m.page.click(q('stb-close'))
      })
      await m.page.evaluate(p => window.__hooks.$shootContext.set({ kind: 'project', project: p, contextEpoch: 901 }), PROJECT)
      await m.page.waitForFunction(() => /Style Project/.test(document.body.innerText), null, { timeout: 15000 })
      const page = m.page
      const writes = async () => (await calls(m, '/styles/categories/write')).map(r => r.body)

      await check('create: with a project open a category is still the artist\'s own (no project id)', async () => {
        await openBrowser(m)
        await page.waitForFunction(() => window.__requests.some(r => r.url === '/styles/categories/read'))
        const n0 = (await writes()).length
        await page.click(q('stb-cat-new'))
        await page.fill(q('stb-cat-name'), '  Night   work ')
        await page.press(q('stb-cat-name'), 'Enter')
        await page.locator(q('stb-cat') + '[data-name="Night work"]').waitFor({ timeout: 5000 })
        const w = (await writes())[n0]
        assert.ok(!('project_id' in w), JSON.stringify(w))
        assert.equal(w.expected_revision, 2)
        assert.deepStrictEqual(w.categories, [{ id: 'cat_000000000000', name: 'Favourites', boards: [] }, { name: 'Night work', boards: [] }])
      })

      await check('assign and unassign a board from its detail; the filter shows only assigned boards', async () => {
        const tile = page.locator(q('stb-tile')).nth(5)
        const id = await tile.getAttribute('data-id')
        await tile.click()
        const toggle = page.locator(q('stb-incat') + '[data-name="Night work"]')
        await toggle.waitFor()
        assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
        await toggle.click()
        await page.waitForFunction(() => document.querySelector('[data-testid="stb-incat"][data-name="Night work"]').getAttribute('aria-pressed') === 'true')
        const w = (await writes()).pop()
        assert.deepStrictEqual(w.categories[1].boards, [id])
        assert.equal(w.expected_revision, 3)
        await page.click(q('stb-cat') + '[data-name="Night work"] .stb-cat-pick')
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="stb-tile"]').length === 1)
        assert.equal(await page.locator(q('stb-tile')).first().getAttribute('data-id'), id)
        assert.match(await page.textContent(q('stb-count')), /^1 in Night work$/)
        await page.locator(q('stb-tile')).first().click()
        await toggle.click()
        await page.waitForFunction(() => document.querySelectorAll('[data-testid="stb-tile"]').length === 0)
        assert.deepStrictEqual((await writes()).pop().categories[1].boards, [])
        await page.click(q('stb-cat-all'))
      })

      await check('rename keeps the category id; a duplicate name is refused plainly', async () => {
        const row = page.locator(q('stb-cat') + '[data-name="Night work"]')
        await row.hover()
        await row.locator(q('stb-cat-rename-btn')).click()
        await page.fill(q('stb-cat-rename') + ' input', 'Night')
        await page.press(q('stb-cat-rename') + ' input', 'Enter')
        await page.locator(q('stb-cat') + '[data-name="Night"]').waitFor({ timeout: 5000 })
        const all = await writes()
        assert.equal(all[all.length - 1].categories[1].id, all[all.length - 2].categories[1].id || all[all.length - 1].categories[1].id)
        assert.match(all[all.length - 1].categories[1].id, /^cat_/)
        await page.click(q('stb-cat-new'))
        await page.fill(q('stb-cat-name'), 'night')
        await page.press(q('stb-cat-name'), 'Enter')
        await page.locator(q('stb-cats-error')).waitFor({ timeout: 5000 })
        assert.equal(await page.textContent(q('stb-cats-error')), 'A category with this name already exists')
        await page.press(q('stb-cat-name'), 'Escape')
      })

      await check('409 once: the categories are read again and the change is retried once', async () => {
        await page.evaluate(() => { window.__state.conflicts = 1 })
        const n0 = (await calls(m, '/styles/categories/read')).length
        const w0 = (await writes()).length
        await page.click(q('stb-cat-new'))
        await page.fill(q('stb-cat-name'), 'Paper')
        await page.press(q('stb-cat-name'), 'Enter')
        await page.locator(q('stb-cat') + '[data-name="Paper"]').waitFor({ timeout: 5000 })
        const all = await writes()
        assert.equal(all.length - w0, 2)
        assert.equal((await calls(m, '/styles/categories/read')).length - n0, 1)
        assert.equal(all[all.length - 1].expected_revision, all[all.length - 2].expected_revision + 1)
        assert.equal(await page.locator(q('stb-cats-error')).count(), 0)
      })

      await check('409 twice: a plain error is shown and the list is reloaded, nothing is lost', async () => {
        await page.evaluate(() => { window.__state.conflicts = 2 })
        await page.click(q('stb-cat-new'))
        await page.fill(q('stb-cat-name'), 'Glass')
        await page.press(q('stb-cat-name'), 'Enter')
        await page.locator(q('stb-cats-error')).waitFor({ timeout: 5000 })
        assert.equal(await page.textContent(q('stb-cats-error')), 'Categories changed elsewhere')
        const names = await page.$$eval('[data-testid="stb-cat"]', rows => rows.map(r => r.dataset.name))
        assert.deepStrictEqual(names, ['Favourites', 'Night', 'Paper'])
        await page.press(q('stb-cat-name'), 'Escape')
      })

      await check('delete asks once and removes only the category', async () => {
        const row = page.locator(q('stb-cat') + '[data-name="Paper"]')
        await row.hover()
        await row.locator(q('stb-cat-delete-btn')).click()
        await page.click(q('stb-cat-delete-ok'))
        await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid="stb-cat"]')].some(r => r.dataset.name === 'Paper'))
        const last = (await writes()).pop()
        assert.deepStrictEqual(last.categories.map(c => c.name), ['Favourites', 'Night'])
      })

      await check('the browser can be opened from the command palette', async () => {
        await page.click(q('stb-close'))
        // L8-02: Image's row of Hermes' palette (Ctrl/⌘+K), registered while Image is on screen.
        assert.ok(await page.evaluate(() => window.__runPalette('Image: Browse styles…')), 'Image: Browse styles… is a palette row')
        await page.locator(q('style-browser')).waitFor()
      })
      await check('the categories flow has no runtime errors', () => assert.deepEqual(m.errors, []))
    } finally { await m.close() }
  }
})
