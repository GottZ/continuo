'use strict'
// Film Suite page-live section EngineReasons (lane w39-p2-tester2; run alone with --only EngineReasons).
// One true reason, readable in full, shown once; the disabled Generate's tooltip is "Generate · <reason>".
// /models/catalog answers the REAL projection (model_catalog.public_catalog) plus the engine fact the backend adds:
//   'some' = an engine answers, Krea 2's text encoder is missing; 'down' = no engine answers (reason with the addresses).
// - Image, catalog first "ready", then the engine's list loses a file: after the window is focused again no text on the
//   page says "in place" and the reason names the file (red on 6c5dc76f: the catalog was read once per mount)
// - Image, case (a) and (b): the reason once (model row), whole (not cut, or whole in its tooltip), Generate tooltip
// - Video, case (a): the engine reason before the empty prompt; case (b): the model's check failed while the engine answers
module.exports = PL => async () => {
  const IM = '[data-slot="image"] ', SH = '[data-slot="shoot"] '
  const at = 'EngineReasons'
  const FILE = 'qwen3vl_4b_fp8_scaled.safetensors'
  const DOWN = 'No ComfyUI answers at 127.0.0.1:8188 or 127.0.0.1:8000'
  const image = () => PL.page.evaluate(s => {
    const root = document.querySelector(s.trim()); const q = x => root && root.querySelector(x)
    const texts = []; if (root) for (const e of root.querySelectorAll('*')) { if (e.closest('style,script')) continue; const own = [...e.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent).join('').trim(); if (own) texts.push(own); for (const a of ['title', 'aria-label']) { const v = e.getAttribute(a); if (v) texts.push(v) } }
    const row = q('[data-testid="fim-health-row"]'), dot = q('[data-testid="fim-health"]'), why = q('[data-testid="fim-generate-why"]'), gen = q('[data-testid="fim-generate"]')
    return { inPlace: texts.filter(t => /in place/i.test(t)), dot: dot ? { state: dot.dataset.state, title: dot.title } : null,
      row: row ? { text: row.textContent, title: row.title, cut: row.scrollWidth > row.clientWidth + 1 || row.scrollHeight > row.clientHeight + 1 } : null,
      why: why ? why.textContent : null, gen: gen ? { off: gen.disabled || gen.getAttribute('aria-disabled') === 'true', title: gen.title } : null,
      mentions: texts.filter(t => t.includes('qwen3vl_4b_fp8_scaled') || t.includes('No ComfyUI answers')).length }
  }, IM)
  const openImage = async mode => {
    await PL.page.setViewportSize({ width: 1600, height: 1000 })
    await PL.page.evaluate(() => { if (window.__storage) { window.__storage['filmSuite.page.module'] = 'image'; window.__storage['filmSuite.page.jobsOpen'] = false } })
    PL.modelMode = mode
    await PL.install('full')
    await PL.page.waitForSelector(IM + '[data-testid="fim-model"][data-source="catalog"]', { timeout: 8000 }).catch(() => {})
    if (await PL.page.$(IM + '[data-testid="fim"][data-sheet]:not([data-sheet="controls"])')) await PL.page.click(IM + '[data-testid="fw-sheet-btn-controls"]').catch(() => {})
    // The controls sheet is up and the model row has its health (dot and Generate rendered).
    await PL.page.waitForFunction(s => !document.querySelector(s + '[data-testid="fim"][data-sheet]:not([data-sheet="controls"])')
      && document.querySelector(s + '[data-testid="fim-health"]') && document.querySelector(s + '[data-testid="fim-generate"]'), IM, { timeout: 8000 }).catch(() => {})
  }

  // 1. Stale "in place": ready first, then the engine's list loses a file; the window comes back into focus.
  await openImage('ready')
  const r0 = await image()
  PL.step(r0.dot && r0.dot.state === 'ready', `${at}: the catalog starts ready ${JSON.stringify(r0.dot)}`)
  // The page re-reads on focus at most once per 3 s: the window comes back into focus (again) until the re-read lands.
  await PL.page.evaluate(() => { window.__fake.modelMode = 'some' })
  await PL.page.waitForFunction(s => { const d = document.querySelector(s + '[data-testid="fim-health"]'); if (d && d.dataset.state === 'missing') return true; window.dispatchEvent(new Event('focus')); return false }, IM, { polling: 250, timeout: 8000 }).catch(() => {})
  const r1 = await image()
  PL.step(!r1.inPlace.length && r1.dot && r1.dot.state === 'missing' && r1.row && r1.row.text.includes(FILE),
    `${at}: after the engine's file list changed, no text on the Image page says "in place" and the reason names ${FILE} ${JSON.stringify({ inPlace: r1.inPlace, dot: r1.dot, row: r1.row })}`)

  // 2. Image case (b): engine answers, one file missing (fresh page). Krea 2 picked last keeps it on the page: without a
  //    pick, an engine that cannot run the default but runs another family opens on that one (image-default-model.cjs).
  await PL.page.evaluate(() => { if (window.__storage) window.__storage['filmSuite.image.modelRecents'] = ['krea2'] })
  await openImage('some')
  const b = await image()
  await PL.page.evaluate(() => { if (window.__storage) delete window.__storage['filmSuite.image.modelRecents'] })
  PL.step(!b.inPlace.length && b.row && b.row.text === `Missing file: ${FILE}` && !b.row.cut && b.why === '' && b.gen && b.gen.off && b.gen.title === `Generate · Missing file: ${FILE}`,
    `${at}: Image (b) names the missing file once, whole, and Generate says "Generate · reason" ${JSON.stringify(b)}`)

  // 3. Image case (a): no engine answers.
  await openImage('down')
  const a = await image()
  PL.step(!a.inPlace.length && a.row && a.row.text === DOWN && (!a.row.cut || a.row.title.startsWith(DOWN)) && a.why === '' && a.gen && a.gen.off && a.gen.title === `Generate · ${DOWN}` && a.dot && a.dot.title.includes('Missing 3 files'),
    `${at}: Image (a) names the unreachable engine and its addresses once, whole; the files follow in the dot's tooltip; Generate says "Generate · reason" ${JSON.stringify(a)}`)

  // 4. Video case (a) and (b): the Local model's health with the backend's reason.
  const video = () => PL.page.evaluate(s => { const hh = document.querySelector(s + '[data-testid="fsh-health"]'); const g = document.querySelector(s + '[data-testid="fsh-generate"]'); const w = document.querySelector(s + '[data-testid="fsh-generate-why"]')
    return { health: hh ? hh.textContent.replace(/^✕ /, '') : null, healthTitle: hh ? hh.title : null, cut: hh ? hh.scrollWidth > hh.clientWidth + 1 : null, why: w ? w.textContent : null, gen: g ? { off: g.disabled || g.getAttribute('aria-disabled') === 'true', title: g.title } : null } }, SH)
  const openVideo = async reason => {
    PL.modelMode = 'ready'
    PL.healthBadAtInstall = ['comfyui-local', reason]
    await PL.page.evaluate(() => { if (window.__storage) { window.__storage['filmSuite.page.module'] = 'shoot'; window.__storage['filmSuite.shoot.sections'] = { generation: true } } })
    await PL.install('full')
    PL.healthBadAtInstall = null
    await PL.page.waitForSelector(SH + '[data-testid="fsh"]', { timeout: 8000 }).catch(() => {})
    await require('./video-pick.cjs')(() => PL.page, SH).pickTarget('minimax-h3-t2v')
    await PL.page.fill(SH + '[data-testid="fsh-prompt-input"]', '').catch(() => {})
    await PL.page.waitForFunction(s => { const hh = document.querySelector(s + '[data-testid="fsh-health"]'); return hh && /ComfyUI/.test(hh.textContent) }, SH, { timeout: 8000 }).catch(() => {})
  }
  await openVideo(DOWN)
  const va = await video()
  PL.step(va.health === DOWN && !va.cut && va.gen && va.gen.off && va.gen.title === `Generate · ${DOWN}` && va.why === DOWN,
    `${at}: Video (a) names the unreachable engine (not "Provider unavailable") and Generate's reason is the engine before the empty prompt ${JSON.stringify(va)}`)
  const CHECK = "ComfyUI at 127.0.0.1:8000 answers; this model's check failed"
  await openVideo(CHECK)
  const vb = await video()
  PL.step(vb.health === CHECK && !vb.cut && vb.gen && vb.gen.off && vb.gen.title === `Generate · ${CHECK}`,
    `${at}: Video (b) says the engine answers and the model's check failed; Generate says "Generate · reason" ${JSON.stringify(vb)}`)
  await PL.page.evaluate(() => { window.__fake.healthBad = null; window.__fake.healthReason = null })
  PL.modelMode = 'ready'
}
