'use strict'

// Behaviour check: WP7 LoRA manager on the Film Suite Image page, against a
// fake LoRA library (never ComfyUI or Civitai). What must hold:
// - a LoRA the engine lists but the catalog does not is selectable in the
//   LoRA browser and reaches /submit with its exact file name;
// - sidecar preview and trigger words show on tiles, detail and rows;
// - "Fetch info" fills the detail from the (fake) Civitai answer;
// - trigger words reach the prompt only by a click;
// - the rows sit fully above the Generate bar at 1600, 1920 and 900 px;
// - rows can be switched off (not sent) and removed;
// - carry-over polish: no family badges (entry item 1), Copy file list inside "Not installed",
//   dark checkbox, one add affordance per empty reference slot.

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { mount, runSuite, decideNoProject } = require('./lib/mount.cjs')

const loraCatalogs = require('./lib/lora-catalog.cjs')
const target = process.argv[2]
const shotsAt = process.argv.indexOf('--shots')
const SHOTS = shotsAt > 0 ? process.argv[shotsAt + 1] : null
const SEED = { 'filmSuite.page.module': 'image' }
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGP4z8DwHwyBNAMDAE/vB/k0W6CYAAAAAElFTkSuQmCC'
const NEW = 'styles/Ink Wash v2.safetensors'
const BARE = 'plain_header.safetensors'
const MOTO = 'krea2/krea2-style-g.safetensors'

const fakeLoras = (url, opts) => {
  const S = window.__state
  const body = (opts && opts.body) || {}
  if (!S.lib) {
    S.lib = [
      { name: 'krea2/krea2-style-g.safetensors', installed: true, known: true, key: 'style_g', label: 'Style G', base_model: 'Krea 2', triggers: ['@style g, pixel art'], has_preview: false, civitai: 'none', folder: 'krea2', strength: 1 },
      { name: 'styles/Ink Wash v2.safetensors', installed: true, known: false, label: 'Ink Wash', base_model: 'Flux.1 D', triggers: ['inkwash', 'sumi-e'], has_preview: true, civitai: 'none', folder: 'styles' },
      { name: 'plain_header.safetensors', installed: true, known: false, label: 'plain_header', base_model: '', triggers: [], has_preview: false, civitai: 'none', folder: '' }
    ]
    S.fetched = false
    S.infoAsks = []
  }
  if (url === '/projects/image-producer/loras') return { schema: 'studio.image-loras/1', state: 'ready', loras: structuredClone(S.lib) }
  if (url === '/projects/image-producer/lora-thumbs') {
    const thumbs = {}
    for (const name of body.names) thumbs[name] = name.startsWith('styles/') ? 'data:image/png;base64,' + window.__png : null
    return { thumbs }
  }
  if (url === '/projects/image-producer/lora-info') {
    S.infoAsks.push({ name: body.name, fetch: body.fetch })
    const row = S.lib.find(r => r.name === body.name)
    if (!row) { const e = new Error('404: {"error":{"code":"lora_unknown","message":"The image engine does not list this LoRA"}}'); e.statusCode = 404; throw e }
    if (body.fetch && body.name === 'styles/Ink Wash v2.safetensors') S.fetched = true
    const civ = body.name === 'styles/Ink Wash v2.safetensors' && S.fetched
    if (body.fetch && body.name === 'plain_header.safetensors') return { ...row, schema: 'studio.image-lora-info/1', thumb: null, examples: [], tags: ['moody'], description: '', link: null, fetch_error: { code: 'civitai_unavailable', message: 'Civitai is not reachable' } }
    return {
      ...row, schema: 'studio.image-lora-info/1', thumb: row.has_preview ? 'data:image/png;base64,' + window.__png : null,
      triggers: civ ? ['inkwash style', 'sumi-e'] : row.triggers, base_model: civ ? 'Flux.1 D' : row.base_model, civitai: civ ? 'found' : 'none',
      examples: civ ? [{ src: 'data:image/png;base64,' + window.__png, prompt: 'a heron, inkwash style', width: 1024, height: 1024 }, { src: 'data:image/png;base64,' + window.__png, prompt: 'mountains', width: 1024, height: 1024 }] : [],
      description: civ ? 'Ink wash look.' : '', tags: row.triggers.length ? [] : ['moody'], link: civ ? 'https://civitai.com/models/111?modelVersionId=222' : null, model_name: civ ? 'Ink Wash' : ''
    }
  }
  if (url === '/projects/image-producer/submit') {
    S.submits = (S.submits || []).concat([body])
    return { image_producer_job_id: 'imgjob_' + String(S.submits.length).padStart(32, '0'), state: 'queued', render_spec: body.render_spec }
  }
  if (url === '/projects/image-producer/status') return { image_producer_job_id: body.image_producer_job_id, state: 'failed' }
  return undefined
}

// Two families: Krea 2 ready, Ideogram 4 missing a file (folds under "Not installed").
const MODEL_CATALOG = { schema: 'studio.model-catalog/1', families: [
  { id: 'krea2', label: 'Krea 2', kind: 'image', variants: [{ id: 'turbo', label: 'Turbo', presets: [], files: {}, health: { state: 'ready', selectable: true }, suite_targets: ['krea2-turbo'] }] },
  { id: 'ideogram4', label: 'Ideogram 4', kind: 'image', variants: [{ id: 'base', label: 'Base', presets: [], files: {}, health: { state: 'missing', selectable: false, missing_files: ['ideogram4_int8_convrot.safetensors'] }, suite_targets: [] }] }
] }
const q = id => `[data-testid="${id}"]`
const open = async (width = 1600, height = 1000) => {
  // The model catalog is read at mount, so it travels inside the fake itself.
  const rest = new Function('url', 'opts', `if (url === '/models/catalog') return ${JSON.stringify(MODEL_CATALOG)}\nreturn (${fakeLoras.toString()})(url, opts)`)
  const m = await mount(target, { seed: SEED, rest, catalogs: loraCatalogs() })
  await decideNoProject(m)
  await m.page.evaluate(png => { window.__png = png }, PNG)
  await m.page.setViewportSize({ width, height })
  await m.page.getByTestId('fim-generate').waitFor()
  return m
}
const box = m => m.page.inputValue(q('fim-prompt') + ' textarea')
const genOnce = async m => {
  const n = await m.page.evaluate(() => (window.__state.submits || []).length)
  await m.page.click(q('fim-generate'))
  await m.page.waitForFunction(k => (window.__state.submits || []).length > k, n, { timeout: 8000 })
  const sub = await m.page.evaluate(() => window.__state.submits[window.__state.submits.length - 1])
  await m.page.waitForFunction(() => { const b = document.querySelector('[data-testid="fim-generate"]'); return b && b.dataset.stop !== 'true' && !(b.disabled || b.getAttribute('aria-disabled') === 'true') }, null, { timeout: 15000 }).catch(() => {}) /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
  return sub
}
const openSection = async m => { if (!(await m.page.locator(q('fim-lora-add')).count())) await m.page.click(q('fim-lora') + ' .fw-sec-h'); await m.page.locator(q('fim-lora-add')).waitFor() }
const openBrowser = async m => { await openSection(m); await m.page.click(q('fim-lora-add')); await m.page.locator(tile(NEW)).waitFor({ timeout: 8000 }) }
const tile = name => `[data-testid="lrb-tile"][data-name="${name}"]`
const shot = async (m, name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await m.page.screenshot({ path: path.join(SHOTS, name) }) }
// Every row, the add button and the trigger chips lie inside the scroll box,
// which ends above the footer with Generate.
const rowsAboveGenerate = m => m.page.evaluate(() => {
  const body = document.querySelector('[data-testid="image-workbench-body"]').getBoundingClientRect()
  const gen = document.querySelector('[data-testid="fim-generate"]').getBoundingClientRect()
  const parts = [...document.querySelectorAll('[data-testid="fim-lora-row"], [data-testid="fim-lora-add"]')].map(e => e.getBoundingClientRect())
  return { ok: body.bottom <= gen.top + 1 && parts.length > 0, parts: parts.map(r => [Math.round(r.top), Math.round(r.bottom)]), body: [Math.round(body.top), Math.round(body.bottom)], gen: Math.round(gen.top) }
})

void runSuite('lora-manager', async check => {
  const m = await open()
  try {
    await check('the LoRA browser lists every engine LoRA with base-model filter and sidecar preview', async () => {
      await openBrowser(m)
      const names = await m.page.$$eval(q('lrb-tile'), els => els.map(e => e.dataset.name))
      assert.ok(names.includes(NEW) && names.includes(BARE) && names.includes(MOTO), JSON.stringify(names))
      // D3: the detail is never blank while tiles are listed; it opens on the first tile
      await m.page.waitForFunction(n => { const d = document.querySelector('[data-testid="lrb-detail"]'); return d && d.dataset.name === n && document.querySelector('[data-testid="lrb-detail-title"]') }, names[0], { timeout: 5000 })
      assert.equal(await m.page.$eval(`[data-testid="lrb-tile"][data-name="${names[0]}"]`, e => e.getAttribute('aria-selected')), 'true')
      // One catalog-only file, and no duplicate of the known engine file.
      assert.deepEqual([...names].sort(), [NEW, BARE, MOTO, 'krea2/krea2-style-b.safetensors'].sort())
      assert.ok(names.length > 3, 'catalog rows merged')
      await m.page.waitForFunction(n => { const t = document.querySelector(`[data-testid="lrb-tile"][data-name="${n}"] .stb-img`); return t && t.dataset.thumb === 'image' }, NEW, { timeout: 5000 })
      const bases = await m.page.$$eval(q('lrb-base'), els => els.map(e => e.dataset.base))
      assert.ok(bases.includes('Flux.1 D') && bases.includes('Krea 2'), JSON.stringify(bases))
      await m.page.click('[data-testid="lrb-base"][data-base="Flux.1 D"]')
      assert.deepEqual(await m.page.$$eval(q('lrb-tile'), els => els.map(e => e.dataset.name)), [NEW])
      // D3: a filter that hides the selection moves the detail to the first visible tile
      await m.page.waitForFunction(n => document.querySelector('[data-testid="lrb-detail"]').dataset.name === n, NEW, { timeout: 5000 })
      await m.page.fill(q('lrb-search'), 'zzzz-no-such-lora')
      await m.page.locator(q('lrb-empty')).waitFor()
      assert.equal(await m.page.locator(q('lrb-detail-title')).count(), 0, 'no detail for a hidden LoRA')
      await m.page.fill(q('lrb-search'), '')
      await m.page.click(q('lrb-base-all'))
      await m.page.fill(q('lrb-search'), 'sumi')
      assert.deepEqual(await m.page.$$eval(q('lrb-tile'), els => els.map(e => e.dataset.name)), [NEW])
      await m.page.fill(q('lrb-search'), '')
      const fsz = await m.page.$eval(tile(NEW) + ' .stb-tile-t', e => parseFloat(getComputedStyle(e).fontSize))
      assert.ok(fsz >= 12, 'tile title ' + fsz)
      await shot(m, 'lora-browser-grid-1600.png')
    })

    await check('A4: opening a LoRA looks it up on Civitai once: examples, prompts and the link appear without a click', async () => {
      const asks = n => m.page.evaluate(n => window.__state.infoAsks.filter(a => a.fetch && a.name === n).length, n)
      await m.page.click(tile(NEW))
      await m.page.locator(q('lrb-examples')).waitFor()
      assert.equal(await m.page.textContent(q('lrb-detail-title')), 'Ink Wash')
      assert.equal(await asks(NEW), 1, 'one automatic lookup')
      assert.deepEqual(await m.page.$$eval(q('lrb-example-prompt'), els => els.map(e => e.textContent)), ['a heron, inkwash style', 'mountains'])
      assert.deepEqual(await m.page.$$eval(q('lrb-trigger'), els => els.map(e => e.dataset.word)), ['inkwash style', 'sumi-e'])
      const about = await m.page.$eval(q('lrb-about'), e => ({ text: e.textContent, h: e.getBoundingClientRect().height, color: getComputedStyle(e).color }))
      assert.ok(about.text === 'Ink wash look.' && about.h >= 13, JSON.stringify(about))
      assert.equal(await m.page.getAttribute(q('lrb-link'), 'href'), 'https://civitai.com/models/111?modelVersionId=222')
      await m.page.click(q('lrb-link'))
      assert.deepEqual(await m.page.evaluate(() => window.__opened), ['https://civitai.com/models/111?modelVersionId=222'], 'the link opens through the host OS door')
      assert.equal(await m.page.getAttribute(q('lrb-link'), 'target'), null)
      assert.equal(await m.page.textContent(q('lrb-detail-base')), 'Flux.1 D')
      await m.page.waitForFunction(() => document.querySelector('[data-testid="lrb-fetch"]').textContent.trim() === 'Refresh info')
      await shot(m, 'lora-browser-detail-1600.png')
      // Reopening never asks again; only the button refreshes.
      await m.page.click(tile(BARE)); await m.page.waitForFunction(() => document.querySelector('[data-testid="lrb-detail"]').dataset.name === 'plain_header.safetensors')
      await m.page.click(tile(NEW)); await m.page.locator(q('lrb-examples')).waitFor(); await m.page.waitForTimeout(200)
      assert.equal(await asks(NEW), 1, 'no second automatic lookup')
      await m.page.click(q('lrb-fetch'))
      await m.page.waitForFunction(n => window.__state.infoAsks.filter(a => a.fetch && a.name === n).length === 2, NEW)
    })

    await check('a failed automatic Civitai lookup is a quiet note, not retried this session; training tags stand in for triggers', async () => {
      await m.page.click(tile(BARE))
      await m.page.waitForFunction(() => document.querySelector('[data-testid="lrb-detail"]').dataset.name === 'plain_header.safetensors' && document.querySelector('[data-testid="lrb-tags"]'))
      assert.equal(await m.page.evaluate(n => window.__state.infoAsks.filter(a => a.fetch && a.name === n).length, BARE), 1)
      assert.equal(await m.page.locator('[role="alert"]').count(), 0)
      await m.page.click(q('lrb-fetch'))
      await m.page.locator(q('lrb-fetch-note')).waitFor()
      assert.equal(await m.page.textContent(q('lrb-fetch-note')), 'Civitai is not reachable')
      assert.equal(await m.page.locator('[role="alert"]').count(), 0)
    })

    await check('a non-catalog LoRA is added from the browser and reaches /submit exactly; triggers only on click', async () => {
      await m.page.click(tile(NEW))
      await m.page.click(q('lrb-add'))
      await m.page.waitForFunction(() => document.querySelector('[data-testid="lrb-add"]').textContent === 'Added')
      await m.page.keyboard.press('Escape')
      await m.page.locator(q('lora-browser')).waitFor({ state: 'detached' })
      await m.page.fill(q('fim-prompt') + ' textarea', 'a heron at dawn')
      const rows = await m.page.$$eval(q('fim-lora-row'), els => els.map(e => ({ file: e.dataset.file, on: e.dataset.on, pic: e.querySelector('.stb-img').dataset.thumb })))
      assert.deepEqual(rows, [{ file: NEW, on: 'true', pic: 'image' }])
      const chips = await m.page.$$eval(q('fim-lora-row') + ' ' + q('fim-lora-trigger'), els => els.map(e => e.dataset.word))
      assert.deepEqual(chips, ['inkwash style', 'sumi-e'])
      assert.equal(await box(m), 'a heron at dawn')
      const silent = await genOnce(m)
      assert.equal(silent.prompt, 'a heron at dawn')
      assert.deepEqual(silent.render_spec.loras, [{ file: NEW, strength: 1 }])
      await m.page.click(`[data-testid="fim-lora-trigger"][data-word="sumi-e"]`)
      assert.equal(await box(m), 'a heron at dawn, sumi-e')
      const sub = await genOnce(m)
      assert.equal(sub.prompt, 'a heron at dawn, sumi-e')
    })

    await check('Power-Lora-Loader rows: strength, dark on/off checkbox (off = not sent), remove', async () => {
      await m.page.fill(`[aria-label="Ink Wash strength number"]`, '0.7')
      await m.page.locator(`[aria-label="Ink Wash strength number"]`).blur()
      let sub = await genOnce(m)
      assert.deepEqual(sub.render_spec.loras, [{ file: NEW, strength: 0.7 }])
      const cb = await m.page.$eval(q('fim-lora-on'), e => { const s = getComputedStyle(e); return { app: s.appearance, bg: s.backgroundColor } })
      assert.equal(cb.app, 'none', 'styled checkbox, not the native light one')
      await m.page.click(q('fim-lora-on'))
      assert.equal(await m.page.getAttribute(q('fim-lora-row'), 'data-on'), 'false')
      sub = await genOnce(m)
      assert.deepEqual(sub.render_spec.loras, [])
      await m.page.click(q('fim-lora-on'))
      sub = await genOnce(m)
      assert.deepEqual(sub.render_spec.loras, [{ file: NEW, strength: 0.7 }])
      await shot(m, 'inspector-lora-rows-1600.png')
    })

    for (const [w, h] of [[1600, 1000], [1920, 1080], [900, 800]]) {
      await check(`LoRA rows end fully above the Generate bar at ${w} px`, async () => {
        await m.page.setViewportSize({ width: w, height: h })
        if (w <= 900 && await m.page.locator(q('fw-sheet-btn-controls')).count() && !(await m.page.locator(q('fim-lora-add')).isVisible().catch(() => false))) await m.page.click(q('fw-sheet-btn-controls')).catch(() => {})
        if (await m.page.locator(q('fim-lora-row')).count() < 2) {
          await openBrowser(m)
          await m.page.locator(tile(MOTO)).dblclick()
          await m.page.locator(`${q('fim-lora-row')}[data-file="${MOTO}"]`).waitFor({ state: 'attached' })
          await m.page.keyboard.press('Escape')
          await m.page.locator(q('lora-browser')).waitFor({ state: 'detached' })
        }
        await m.page.locator(q('fim-lora-add')).scrollIntoViewIfNeeded()
        await m.page.waitForTimeout(150)
        const r = await rowsAboveGenerate(m)
        assert.ok(r.ok, JSON.stringify(r))
        const add = await m.page.$eval(q('fim-lora-add'), e => e.getBoundingClientRect().bottom)
        assert.ok(add <= r.body[1] + 1 && add <= r.gen, `add button at ${add}, body ends ${r.body[1]}, generate at ${r.gen}`)
        if (w === 1920 || w === 900) await shot(m, `inspector-lora-rows-${w}.png`)
      })
    }

    // Lane w45-s12 item 3: at 900 px the detail sat over the whole grid (position:absolute from the header down) as soon
    // as a tile was selected, and a tile is always selected (D3), so no tile could be clicked. The detail now has its
    // own row under the tiles; the selected tile takes the click itself.
    await check('at 900 px the LoRA detail sits under the tiles and the selected tile takes the click', async () => {
      await m.page.setViewportSize({ width: 900, height: 800 })
      if (await m.page.locator(q('fw-sheet-btn-controls')).count() && !(await m.page.locator(q('fim-lora-add')).isVisible().catch(() => false))) await m.page.click(q('fw-sheet-btn-controls')).catch(() => {})
      await openBrowser(m)
      await m.page.waitForFunction(() => { const d = document.querySelector('[data-testid="lrb-detail"]'); return d && d.dataset.name && document.querySelector('[data-testid="lrb-tile"][aria-selected="true"]') }, null, { timeout: 5000 })
      const g = await m.page.evaluate(() => {
        const r = e => { const b = e.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), height: Math.round(b.height) } }
        const tileEl = document.querySelector('[data-testid="lrb-tile"][aria-selected="true"]'), tb = tileEl.getBoundingClientRect()
        const hit = document.elementFromPoint(tb.left + tb.width / 2, tb.top + Math.min(tb.height / 2, 40))
        return { grid: r(document.querySelector('[data-testid="lrb-grid"]')), detail: r(document.querySelector('[data-testid="lrb-detail"]')), tileTakesClick: Boolean(hit && hit.closest('[data-testid="lrb-tile"]') === tileEl), add: r(document.querySelector('[data-testid="lrb-add"]')), dlg: r(document.querySelector('[data-testid="lora-browser"]')) }
      })
      assert.ok(g.tileTakesClick && g.detail.top >= g.grid.bottom - 1 && g.grid.height >= 120 && g.add.bottom <= g.dlg.bottom + 1, JSON.stringify(g))
      await shot(m, 'lora-browser-900.png')
      await m.page.keyboard.press('Escape')
      await m.page.locator(q('lora-browser')).waitFor({ state: 'detached' })
    })

    // WP8 B2: LoRA rows use the shared sortable list; the order is the order sent.
    await check('LoRA rows reorder by keyboard on the handle; render_spec.loras follows the list', async () => {
      await m.page.setViewportSize({ width: 1600, height: 1000 })
      const files = () => m.page.$$eval('[data-testid="fim-lora-row"]', rs => rs.map(r => r.dataset.file))
      const before = await files()
      assert.equal(before.length, 2, JSON.stringify(before))
      const handle = m.page.locator(q('fim-lora') + ' ' + q('fw-sort-handle')).nth(1)
      assert.match(await handle.getAttribute('aria-label'), /^LoRA 2 of 2\b/)
      await handle.focus()
      await m.page.keyboard.press('Space')
      await m.page.keyboard.press('ArrowUp')
      await m.page.keyboard.press('Space')
      await m.page.waitForFunction(f => document.querySelector('[data-testid="fim-lora-row"]').dataset.file === f, before[1])
      assert.deepEqual(await files(), [before[1], before[0]])
      const sub = await genOnce(m)
      assert.deepEqual(sub.render_spec.loras.map(l => l.file), [before[1], before[0]])
      // Same row metrics as a style row: one shared component.
      const cls = await m.page.$eval(q('fim-lora-row'), e => e.className)
      assert.match(cls, /\bfw-pick\b/)
      // The strength row starts at the preview column, not under the checkbox.
      const x = await m.page.$eval(q('fim-lora-row'), r => [r.querySelector('.fw-pick-pic'), r.querySelector('.fim-lr-str')].map(e => Math.round(e.getBoundingClientRect().left)))
      assert.equal(x[1], x[0], JSON.stringify(x))
    })

    await check('removing rows clears them from the spec', async () => {
      await m.page.setViewportSize({ width: 1600, height: 1000 })
      while (await m.page.locator(q('fim-lora-remove')).count()) await m.page.locator(q('fim-lora-remove')).first().click()
      const sub = await genOnce(m)
      assert.deepEqual(sub.render_spec.loras, [])
    })

    // Entry item 1 (spec change, maintainer review): the rows carry no family
    // badge at all; each row shows its full family label, unclipped, and every
    // label starts at the same x (row alignment kept).
    await check('model popover: family rows show the full label and no badge; Copy file list only inside "Not installed"', async () => {
      await m.page.click(q('fim-family'))
      await m.page.locator(q('fim-family-list')).waitFor()
      const familyRows = async () => m.page.$$eval('[data-testid="fim-family-list"] [data-testid="fim-family-option"]', els => els.map(e => {
        const n = e.querySelector('.fim-model-opt-n')
        const label = String(e.getAttribute('title') || '').split(/ · | cannot be picked: /)[0]  /* img-models: "cannot be picked: " (p0-fe: was "cannot be picked.") */
        return { label, text: n ? n.textContent : null, left: n ? Math.round(n.getBoundingClientRect().left - e.getBoundingClientRect().left) : null, clipped: n ? n.scrollWidth > n.clientWidth : true, extra: [...e.children].filter(c => !c.classList.contains('fim-model-opt-n') && !c.classList.contains('fim-model-on')).map(c => c.className.baseVal ?? c.className) }
      }))
      const assertRows = rows => {
        assert.ok(rows.length > 0, 'family rows listed')
        for (const r of rows) {
          assert.ok(r.label.length > 0 && r.text === r.label, `full label: ${JSON.stringify(r)}`)
          assert.equal(r.clipped, false, `label unclipped: ${JSON.stringify(r)}`)
          assert.deepEqual(r.extra, [], `nothing before or beside the label: ${JSON.stringify(r)}`)
        }
        assert.equal(new Set(rows.map(r => r.left)).size, 1, `labels aligned: ${JSON.stringify(rows.map(r => r.left))}`)
      }
      const noBadge = async () => {
        assert.equal(await m.page.locator(q('fim-family-badge')).count(), 0, 'no fim-family-badge')
        assert.equal(await m.page.locator('[data-testid="fim-family-list"] .fim-model-badge').count(), 0, 'no .fim-model-badge')
        assert.equal(await m.page.locator('[data-testid="fim-family-list"] .fim-model-ic').count(), 0)
      }
      await noBadge()
      assertRows(await familyRows())
      if (await m.page.locator(q('fim-model-unavailable')).count()) {
        assert.equal(await m.page.locator(q('fim-model-copy-files')).count(), 0, 'collapsed: no Copy file list')
        await m.page.click(q('fim-model-unavailable'))
        await noBadge()
        assertRows(await familyRows())
        await shot(m, 'model-popover-1600.png')
      } else await shot(m, 'model-popover-1600.png')
      assert.equal(await m.page.getAttribute(q('fim-model-file-toggle'), 'title'), 'Model files')
      await m.page.keyboard.press('Escape')
    })

    await check('the LoRA flow has no runtime errors', () => assert.deepEqual(m.errors, []))
  } finally { await m.close() }
})
