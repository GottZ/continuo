'use strict'
// Film Suite page-live section W46H3Image (--only W46H3Image): lane w46-c item C3 (IMG-228).
// MiniMax-H3-Image takes reference pictures; with one, its results turn soft above about 4 MP. The page says so once,
// under Megapixels, read from the catalog's run.size.soft_above_mp_with_references (the one place of that fact), and
// Generate stays enabled (nothing is refused or lowered). Without a reference, or at 4 MP, there is no line.
// Reference: Lightroom's export dialog notes a size fact beside the field and still exports. Conditions only.
module.exports = PL => async () => {
  const at = 'W46H3Image', IM = '[data-slot="image"] '
  const q = sel => IM + sel
  PL.frame = null; await PL.page.setViewportSize({ width: 1600, height: 1000 })
  await PL.page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'image'; window.__storage['filmSuite.page.jobsOpen'] = false })
  PL.shootLive = false; PL.modelMode = 'ready'; PL.v2Mode = 'v2'; PL.liveMode = null
  // The engine check the page asks before Generate (workflow-health): ready, as the backend answers on ComfyUI 0.45.0
  // (tests/backend/test_w46_h3image_create.py test_ready_on_comfyui_045); every request it gets is kept.
  const HEALTH = () => { const base = window.fakeRest; const D = window.__w46 = { health: [] }; window.fakeRest = async (url, opts = {}) => {
    if (url === '/projects/image-producer/workflow-health') { D.health.push(JSON.parse(JSON.stringify(opts.body || {}))); return { state: 'ready_static', missing_classes: [], missing_files: [], schema_mismatches: [], inference_tested: false } }
    return base(url, opts) } }
  await PL.install('full', { before: [`(${HEALTH})()`] })
  await PL.page.waitForSelector(q('[data-testid="fim-model"][data-source="catalog"]'), { timeout: 8000 }).catch(() => {})
  if (!await PL.page.$(q('[data-testid="fim-family-list"]'))) await PL.page.click(q('[data-testid="fim-family"]'))
  await PL.page.waitForSelector(q('[data-testid="fim-family-option"][data-family="minimax_h3_image"]'), { timeout: 4000 }).catch(() => {})
  const row = await PL.page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fim-family-option"][data-family="minimax_h3_image"]'); return b ? { disabled: b.disabled, text: b.textContent.trim() } : null }, IM)
  PL.step(Boolean(row) && !row.disabled && /MiniMax-H3-Image/.test(row.text), `${at}: MiniMax-H3-Image is offered in the Image Create model list ${JSON.stringify(row)}`)
  if (!row || row.disabled) return
  await PL.page.click(q('[data-testid="fim-family-option"][data-family="minimax_h3_image"]'))
  await PL.page.waitForFunction(s => String((document.querySelector(s + '[data-testid="fim-model-line"]') || { dataset: {} }).dataset.line || '').startsWith('MiniMax-H3-Image'), IM, { timeout: 4000 }).catch(() => {})
  const mp = q('[data-testid="fim-sampling"] input[aria-label="Megapixels"]')
  const setMp = async v => { await PL.page.fill(mp, String(v)); await PL.page.locator(mp).blur() }
  const state = () => PL.page.evaluate(s => {
    const line = document.querySelector(s + '[data-testid="fim-mp-soft"]'), gen = document.querySelector(s + '[data-testid="fim-generate"]')
    const field = document.querySelector(s + '[data-testid="fim-sampling"] input[aria-label="Megapixels"]')
    return { line: line ? line.textContent.trim() : null, lines: document.querySelectorAll(s + '[data-testid="fim-mp-soft"]').length,
             disabled: gen ? gen.getAttribute('aria-disabled') === 'true' || gen.disabled : null, why: gen ? gen.title || gen.getAttribute('aria-label') : null, mp: field ? field.value : null,
             fs: line ? parseFloat(getComputedStyle(line).fontSize) : 0 }
  }, IM)
  const ctl = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fim-sampling"] .fw-lbl')].map(l => l.textContent.trim()), IM)
  PL.step(['Seed', 'Format', 'Megapixels', 'Steps', 'Switch at', 'Sampler'].every(w => ctl.includes(w)), `${at}: its controls are the recipe's (Seed, Format, Megapixels, Steps, Switch at, Sampler, LCM noise) ${JSON.stringify(ctl)}`)
  await PL.page.fill(q('textarea[aria-label="Prompt"]'), 'The target image is <Picture 1> walking through a night market.')
  await setMp(8)
  await PL.page.waitForFunction(s => (document.querySelector(s + '[data-testid="fim-sampling"] input[aria-label="Megapixels"]') || {}).value === '8', IM, { timeout: 3000 }).catch(() => {})
  await PL.page.waitForFunction(s => { const g = document.querySelector(s + '[data-testid="fim-generate"]'); return g && g.getAttribute('aria-disabled') !== 'true' }, IM, { timeout: 4000 }).catch(() => {})
  const noRef = await state()
  PL.step(noRef.line === null && noRef.mp === '8' && noRef.disabled === false, `${at}: 8 MP without a reference shows no line ${JSON.stringify(noRef)}`)
  // Add one kept picture as a reference (the strip's own Add select).
  const refsSec = await PL.page.$(q('[data-testid="fw-refs"]'))
  if (refsSec && !(await PL.page.$(q('[data-testid="fim-ref-add"]')))) await PL.page.click(q('[data-testid="fw-refs"] button')).catch(() => {})
  await PL.page.waitForSelector(q('[data-testid="fim-ref-add"] select'), { timeout: 4000 }).catch(() => {})
  const add = await PL.page.$(q('[data-testid="fim-ref-add"] select'))
  const pick = add ? await add.evaluate(sel => (sel.options[1] || {}).value || '') : ''
  if (pick) await add.selectOption(pick)
  await PL.page.waitForFunction(s => document.querySelectorAll(s + '[data-testid="fim-ref"]').length >= 1, IM, { timeout: 4000 }).catch(() => {})
  await PL.page.waitForFunction(s => Boolean(document.querySelector(s + '[data-testid="fim-mp-soft"]')), IM, { timeout: 3000 }).catch(() => {})
  const withRef = await state()
  PL.step(Boolean(pick) && withRef.line === 'With a reference picture, results turn soft above 4\u00a0MP' && withRef.lines === 1 && withRef.disabled === false && withRef.fs >= 11,
    `${at}: a reference at 8 MP shows the one quiet line under Megapixels and Generate stays enabled ${JSON.stringify({ pick: Boolean(pick), ...withRef })}`)
  await PL.shot('w46-h3image-soft-line-1600')
  await setMp(4)
  await PL.page.waitForFunction(s => !document.querySelector(s + '[data-testid="fim-mp-soft"]'), IM, { timeout: 3000 }).catch(() => {})
  const atFour = await state()
  PL.step(atFour.line === null && atFour.mp === '4' && atFour.disabled === false, `${at}: at 4 MP with the reference the line is gone ${JSON.stringify(atFour)}`)

  // ---- C4 (MOD-056): Media shows a MiniMax-H3-Image picture's passes and seed (the MED-100 path, W31Fix4 1b style) ----
  const H3I = 'imgjob_' + '46c'.padEnd(32, '0'), H3I1 = 'imgjob_' + '46d'.padEnd(32, '0'), now = Math.floor(Date.now() / 1000)
  const item = (id, mpx, w, h) => ({ kind: 'image', module: 'image', item_id: id, label: 'Houses ' + mpx, prompt: 'A quiet street, houses floating above it', target_id: 'minimax-h3-image-create-v1', width: w, height: h, finished_at: now - 30, kept: false, kept_name: null, kept_at: null,
    render_spec: { schema: 'studio.image-workflow-settings/1', target_id: 'minimax-h3-image-create-v1', controls: { seed: 7, aspect_ratio: '2.39:1 (Scope)', megapixels: mpx, steps: 6, switch_at: 3, sampler: 'er_sde', lcm_noise: 0.95, lcm_noise_end: 0.9, second_pass_start: 4 }, width: w, height: h },
    model_label: 'MiniMax-H3-Image', reference_count: 0 })
  const FEED = items => { const base = window.fakeRest; window.fakeRest = async (url, opts = {}) => url === '/media/feed' ? { schema: 'studio.media-feed/1', owner_scope: (opts.body || {}).owner_scope, items, sources: { image: 'ok', shoot: 'ok' } } : base(url, opts) }
  PL.frame = null; await PL.page.setViewportSize({ width: 1600, height: 1000 })
  await PL.install('full', { before: [`(${FEED})(${JSON.stringify([item(H3I, 33, 9088, 3808), item(H3I1, 16, 6336, 2656)])})`] })
  await PL.page.click('[data-testid="film-suite-media-tab"]')
  const MD = '[data-testid="film-suite-media"] '
  const details = async id => {
    await PL.page.waitForSelector(`${MD}[data-testid="media-tile"][data-id="${id}"]`, { timeout: 10000 })
    await PL.page.click(`${MD}[data-testid="media-tile"][data-id="${id}"]`)
    await PL.page.waitForFunction(w => { const d = document.querySelector('[data-testid="media-settings"]'); return d && d.innerText.includes(w) }, id === H3I ? '9088' : '6336', { timeout: 8000 }).catch(() => {})
    return PL.page.evaluate(() => { const d = document.querySelector('[data-testid="media-settings"]'); if (!d) return null; return Object.fromEntries([...d.querySelectorAll('.fw-prow')].map(r => [(r.querySelector('.fw-lbl') || {}).textContent, (r.querySelector('.fw-ins-val') || {}).textContent])) })
  }
  const big = await details(H3I)
  PL.step(Boolean(big) && big.Model === 'MiniMax-H3-Image' && big.Seed === '7' && big.Passes === '3 er_sde + 3 LCM' && big['Switch at'] === '3' && big['LCM start'] === '0.95' && big['LCM end'] === '0.9'
    && big['Pass 2 at'] === '4' && big.Size === '9088 × 3808' && !('Sampler' in big) && !Object.values(big).some(v => /undefined|Krea/.test(v)),
    `${at} C4a: a 33 MP picture's details name the model, seed, the passes (3 er_sde + 3 LCM), the LCM noise and the second pass from step 4 ${JSON.stringify(big)}`)
  const clipped = await PL.page.evaluate(() => [...document.querySelectorAll('[data-testid="media-settings"] .fw-prow .fw-lbl')].filter(l => l.scrollWidth > l.clientWidth + 1).map(l => l.textContent))
  PL.step(clipped.length === 0, `${at} C4c: every settings label reads whole in the inspector (none clipped) ${JSON.stringify(clipped)}`)
  await PL.shot('w46-h3image-media-33mp-1600')
  const one = await details(H3I1)
  PL.step(Boolean(one) && one.Passes === '3 er_sde + 3 LCM' && !('Pass 2 at' in one) && one.Size === '6336 × 2656',
    `${at} C4b: a 16 MP picture (one pass) shows no second-pass row ${JSON.stringify(one)}`)
  PL.modelMode = 'ready'
}
