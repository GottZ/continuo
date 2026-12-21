'use strict'
// Film Suite page-live section ImageGpt (lane w6-gptimage; run alone with --only ImageGpt).
// GPT Image through the artist's ChatGPT (Codex) subscription, with a FAKE provider (never the real one):
// - the model menu shows GPT Image under its own provider group "ChatGPT (Codex)", after the local models;
//   never the default (Krea 2 stays chosen); without a connection the row is listed disabled, "Not connected"
// - connected: Create sends workflow-submit for gpt-image-2-create-v1 with the chosen quality and format; the take
//   shows at the size the provider really returned (1536 x 1024)
// - Edit: image 1 + a reference go as owned role-tagged references; Edit without image 1 is blocked
// - a usage limit fails the take with "Limit reached" (one submit, no retry)
// - the agent's Generate (bridge action) makes the same request as the button
// Measured at 1600x1000 and 496x790, dark and light: group heading and rows >= 24 px, text >= 11 px.
module.exports = PL => async () => {
  const IM = '[data-slot="image"] '
  const q = s => IM + s
  const at = 'ImageGpt'
  const CREATE = 'gpt-image-2-create-v1', EDIT = 'gpt-image-2-edit-v1'
  const fg = '#1f2328', seed = '#ffffff'
  const LIGHT = `:root{--theme-fg:${fg};--ui-text-primary:${fg};--ui-text-secondary:#4b5158;--ui-bg-chrome:#f3f3f3;--ui-stroke-tertiary:#d8dbe0}html,body,#root{background:${seed};color:${fg}}`
  const theme = css => PL.page.evaluate(c => { document.querySelectorAll('style[data-gpt-theme]').forEach(e => e.remove()); if (c) { const st = document.createElement('style'); st.dataset.gptTheme = 'x'; st.textContent = c; document.head.appendChild(st) } }, css)
  const fam = PL.modelCatalogs.ready.families.find(f => f.id === 'gpt_image')
  PL.step(Boolean(fam && fam.provider_group && fam.provider_group.label === 'ChatGPT (Codex)' && fam.provider_group.billing === 'subscription'),
    `${at}: the real catalog projection has GPT Image in its own provider group ${JSON.stringify(fam && fam.provider_group)}`)
  if (!fam) return
  PL.step(fam.variants.every(v => v.evidence.availability === 'unavailable' && v.evidence.reason === 'Not connected' && !v.suite_targets.length),
    `${at}: without a connection (the harness has none) both variants are unavailable, "Not connected"`)

  // The fake provider: connected or not, success or usage limit; records every request.
  const setupFn = ([mode, CREATE, EDIT]) => {
    const S = window.__fake, prev = window.__gptPrev || window.fakeRest
    window.__gptPrev = prev
    S.gpt = { mode, submits: [], polls: {}, health: [] }
    const pic = (w, h, hue) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = `hsl(${hue},60%,50%)`; g.fillRect(0, 0, w, h); return c.toDataURL('image/png').split(',')[1] }
    const SIZE = { 'Landscape 1536×1024': [1536, 1024] }
    window.fakeRest = async (url, opts = {}) => {
      const body = opts.body || {}
      if (url === '/models/catalog' && mode !== 'off') {
        const cat = await prev(url, opts)
        for (const f of cat.families) if (f.id === 'gpt_image') {
          f.provider_group.connected = true
          for (const v of f.variants) { v.evidence = { ...v.evidence, availability: 'runnable', reason: 'Connected' }; v.workflow.availability = 'runnable'; v.suite_targets = [v.workflow.target_id] }
        }
        return cat
      }
      if (url === '/projects/image-producer/workflow-health' && [CREATE, EDIT].includes(body.target_id)) { S.gpt.health.push(body); return { state: 'ready_static', inference_tested: false, availability: 'runnable', target_id: body.target_id, provider_id: 'openai-codex', billing: 'subscription' } }
      if (url === '/projects/image-producer/workflow-submit' && [CREATE, EDIT].includes(body.target_id)) {
        S.gpt.submits.push(JSON.parse(JSON.stringify(body)))
        const id = 'imgjob_' + (0xa0000 + S.gpt.submits.length).toString(16).padStart(32, '0')
        const [w, h] = SIZE[body.controls.aspect_ratio || 'Landscape 1536×1024']
        S.runs[id] = { prompt: body.prompt, seed: 0, render_spec: { schema: 'studio.image-workflow-settings/1', target_id: body.target_id, controls: body.controls, width: w, height: h }, polls: 0, hue: 30 + S.gpt.submits.length * 70, gpt: { w, h } }
        return { schema: 'studio.image-producer-operation/1', kind: 'image_producer_submit_result', image_producer_job_id: id, state: 'queued', target_id: body.target_id, provider_id: 'local-comfyui', request_contract: body.schema, sent_prompt: null, render_spec: S.runs[id].render_spec }
      }
      if (url === '/projects/image-producer/status' && S.runs[body.image_producer_job_id] && S.runs[body.image_producer_job_id].gpt) {
        const r = S.runs[body.image_producer_job_id]; r.polls += 1; S.gpt.polls[body.image_producer_job_id] = r.polls
        if (r.polls < 2) return { image_producer_job_id: body.image_producer_job_id, state: 'running', render_spec: r.render_spec }
        if (mode === 'limit') return { image_producer_job_id: body.image_producer_job_id, state: 'failed', failure_reason: 'limit_reached', render_spec: r.render_spec }
        return { image_producer_job_id: body.image_producer_job_id, state: 'published', picture: 'available', render_spec: r.render_spec,
          recipe: { schema: 'studio.recipe/1', provider_id: 'openai-codex', model: 'gpt-image-2', quality: r.render_spec.controls.quality, reported_size: `${r.gpt.w}x${r.gpt.h}` } }
      }
      if (url === '/projects/image-producer/picture' && S.runs[body.image_producer_job_id] && S.runs[body.image_producer_job_id].gpt) {
        const r = S.runs[body.image_producer_job_id]; return { mime_type: 'image/png', width: r.gpt.w, height: r.gpt.h, data_base64: pic(r.gpt.w, r.gpt.h, r.hue) }
      }
      return prev(url, opts)
    }
  }
  const setupExpr = mode => `(${setupFn.toString()})(${JSON.stringify([mode, CREATE, EDIT])})`

  const start = async (size, mode) => {
    PL.frame = null; await PL.page.setViewportSize(size)
    await PL.page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'image'; window.__storage['filmSuite.page.jobsOpen'] = false })
    PL.shootLive = false; PL.modelMode = 'ready'; PL.v2Mode = 'v2'; PL.liveMode = null
    // The fake provider is in place before the page mounts (it reads the model catalog once at mount).
    await PL.install('full', { before: [setupExpr(mode)] })
  }
  const openMenu = async () => {
    await PL.page.waitForSelector(q('[data-testid="fim-model"][data-source="catalog"]'), { timeout: 8000 }).catch(() => {})
    const sheet = await PL.page.evaluate(s => { const f = document.querySelector(s + '[data-testid="fim"]'); const b = document.querySelector(s + '[data-testid="fw-sheet-btn-controls"]'); return { on: f && f.dataset.sheet === 'controls', btn: Boolean(b && b.getClientRects().length) } }, IM)
    if (!sheet.on && sheet.btn) { await PL.page.click(q('[data-testid="fw-sheet-btn-controls"]')); await PL.page.waitForTimeout(200) }
    if (!await PL.page.$(q('[data-testid="fim-family-list"]'))) await PL.page.click(q('[data-testid="fim-family"]'))
    await PL.page.waitForSelector(q('[data-testid="fim-family-list"]'), { timeout: 3000 }).catch(() => {})
  }
  const menu = () => PL.page.evaluate(s => {
    const list = document.querySelector(s + '[data-testid="fim-family-list"]')
    if (!list) return null
    const items = [...list.querySelectorAll('[data-testid="fim-family-option"], [data-testid="fim-model-group"]')].map(el => { const r = el.getBoundingClientRect(); const t = el.querySelector('.fim-model-opt-n') || el
      return { kind: el.dataset.testid === 'fim-model-group' ? 'group' : 'row', id: el.dataset.family || el.dataset.group, text: el.textContent.trim(), disabled: Boolean(el.disabled), off: Boolean(el.closest('.is-off')), h: Math.round(r.height), fs: parseFloat(getComputedStyle(t).fontSize), connected: el.dataset.connected || null, billing: el.dataset.billing || null } })
    return { items, line: (document.querySelector(s + '[data-testid="fim-model-line"]') || { dataset: {} }).dataset.line || '' }
  }, IM)

  // ---- 1. Not connected: listed, disabled, its group heading, never chosen ----
  for (const size of [{ width: 1600, height: 1000 }, { width: 496, height: 790 }]) {
    const W = size.width
    await start(size, 'off')
    for (const mode of ['dark', 'light']) {
      await theme(mode === 'light' ? LIGHT : null)
      await openMenu()
      if (!await PL.page.$(q('.fim-model-opts.is-off'))) await PL.page.click(q('[data-testid="fim-model-unavailable"]')).catch(() => {})
      await PL.page.waitForTimeout(150)
      const m = await menu()
      const items = m ? m.items : []
      const gi = items.findIndex(i => i.kind === 'group' && i.id === 'chatgpt-codex'), row = items.find(i => i.kind === 'row' && i.id === 'gpt_image')
      PL.step(gi >= 0 && items[gi + 1] && items[gi + 1].id === 'gpt_image' && items[gi].text === 'ChatGPT (Codex)' && items[gi].connected === 'false' && items[gi].billing === 'subscription' &&
        row && row.disabled && row.off && row.text.includes('GPT Image') && row.text.includes('Not connected') && !m.line.startsWith('GPT Image'),
        `${at} ${W} ${mode}: not connected, GPT Image is listed disabled under "ChatGPT (Codex)" with "Not connected"; Krea 2 stays chosen ${JSON.stringify({ gi, row, line: m && m.line })}`)
      PL.step(items.filter(i => i.kind === 'row').every(i => i.h >= 24) && items[gi] && items[gi].h >= 24 && items.every(i => i.fs >= 11),
        `${at} ${W} ${mode}: rows and group heading >= 24 px, text >= 11 px ${JSON.stringify(items.map(i => [i.id, i.h, i.fs]))}`)
      await PL.shot(`image-gpt-off-${W}-${mode}`)
      await PL.page.keyboard.press('Escape')
    }
    await theme(null)
  }

  // ---- 2. Connected: group after the local models, Create with quality + format, real size shown ----
  await start({ width: 1600, height: 1000 }, 'ok')
  await openMenu()
  let m = await menu()
  const rows = m.items.filter(i => !i.off)
  const gIdx = rows.findIndex(i => i.kind === 'group')
  PL.step(gIdx > 0 && rows[gIdx].text === 'ChatGPT (Codex)' && rows[gIdx].connected === 'true' && rows[gIdx + 1].id === 'gpt_image' && !rows[gIdx + 1].disabled &&
    rows.slice(0, gIdx).every(i => i.kind === 'row' && i.id !== 'gpt_image') && rows[0].id !== 'gpt_image' && m.line.startsWith('Krea 2'),
    `${at}: connected, GPT Image is pickable in its own group after every local model; Krea 2 is still the chosen default ${JSON.stringify({ order: rows.map(i => i.id), line: m.line })}`)
  await PL.page.click(q('[data-testid="fim-family-option"][data-family="gpt_image"]'))
  await PL.page.waitForTimeout(400)
  m = await menu()
  const line = await PL.page.evaluate(s => (document.querySelector(s + '[data-testid="fim-model-line"]') || { dataset: {} }).dataset.line, IM)
  const chips = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fim-presets"] [data-preset]')].map(b => b.dataset.preset + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')), IM)
  PL.step(String(line).startsWith('GPT Image · Create') && JSON.stringify(chips) === JSON.stringify(['create*', 'edit']), `${at}: GPT Image picked: Create and Edit chips ${JSON.stringify({ line, chips })}`)
  const health = await PL.page.evaluate(() => window.__fake.gpt.health.map(h => h.target_id))
  PL.step(health.includes(CREATE), `${at}: the static check asks the subscription target, not the image engine ${JSON.stringify(health)}`)
  // Controls: Format (only the provider's three sizes) and Quality.
  const selects = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fim-sampling"] select')].map(el => ({ label: el.getAttribute('aria-label'), options: [...el.options].map(o => o.value), value: el.value })), IM)
  const fmt = selects.find(x => /Format/.test(x.label || '')), qual = selects.find(x => /Quality/.test(x.label || ''))
  PL.step(fmt && JSON.stringify(fmt.options) === JSON.stringify(['Landscape 1536×1024']) && qual && JSON.stringify(qual.options) === JSON.stringify(['low', 'medium', 'high']) && qual.value === 'medium',
    `${at}: Format offers only the size the provider really returned (1536 x 1024); Quality low/medium/high, medium by default ${JSON.stringify(selects)}`)
  if (qual) await PL.page.selectOption(q(`[data-testid="fim-sampling"] select[aria-label="${qual.label}"]`), 'high')
  await PL.page.fill(q('textarea[aria-label="Prompt"]'), 'A lighthouse at dusk, oil on linen.')
  await PL.page.waitForTimeout(400)
  await PL.page.click(q('[data-testid="fim-generate"]'))
  await PL.page.waitForFunction(() => window.__fake.gpt.submits.length >= 1, null, { timeout: 6000 }).catch(() => {})
  const sub = await PL.page.evaluate(() => window.__fake.gpt.submits[0] || null)
  // Only what the artist set is sent (use-image-target.js requestControls, cold review w47 M1): Quality was chosen, Format
  // was left at the descriptor's default, which the backend applies (image_workflow_contract.py values, the provider's
  // _values). So the controls are exactly {quality: 'high'}; the format the take really got is the 1536 x 1024 below.
  PL.step(sub && sub.target_id === CREATE && JSON.stringify(sub.controls) === JSON.stringify({ quality: 'high' }) && sub.references.length === 0 && !('batch' in sub) && !('loras' in sub),
    `${at}: Create sends workflow-submit for the subscription target with the chosen quality and nothing the artist did not set (Format stays the default the backend applies) ${JSON.stringify(sub)}`)
  await PL.page.waitForFunction(s => { const i = document.querySelector(s + '[data-testid="image-result"] img:not([data-testid="fw-live-img"])'); return i && i.naturalWidth === 1536 }, IM, { timeout: 10000 }).catch(() => {})
  const shown = await PL.page.evaluate(s => { const i = document.querySelector(s + '[data-testid="image-result"] img:not([data-testid="fw-live-img"])'); return i ? [i.naturalWidth, i.naturalHeight] : null }, IM)
  PL.step(JSON.stringify(shown) === '[1536,1024]', `${at}: the take shows at the size the provider returned ${JSON.stringify(shown)}`)
  await PL.shot('image-gpt-create-1600')

  // ---- 3. Edit with image 1 + a reference ----
  await PL.page.click(q('[data-testid="fim-presets"] [data-preset="edit"]'))
  await PL.page.waitForTimeout(400)
  const refsSec = await PL.page.$(q('[data-testid="fw-refs"]'))
  if (refsSec && !(await PL.page.evaluate(s => Boolean(document.querySelector(s + '[data-testid="fim-ref-add"]')), IM))) await PL.page.click(q('[data-testid="fw-refs"] button')).catch(() => {})
  await PL.page.waitForTimeout(200)
  // Design change w36-disabled 1 Image (not a weakened check): disabled Generate remains focusable.
  const editState = await PL.page.evaluate(s => ({ disabled: (document.querySelector(s + '[data-testid="fim-generate"]') || {}).getAttribute?.('aria-disabled') === 'true', adds: document.querySelectorAll(s + '[data-testid="fim-ref-add"]').length }), IM)
  PL.step(editState.disabled === true && editState.adds >= 2, `${at}: Edit without image 1 is blocked; two slots (image 1, references) ${JSON.stringify(editState)}`)
  const addSel = await PL.page.$$(q('[data-testid="fim-ref-add"] select'))
  const firstOpt = async el => el.evaluate(sel => (sel.options[1] || {}).value || '')
  if (addSel[0]) { const v = await firstOpt(addSel[0]); if (v) await addSel[0].selectOption(v) }
  await PL.page.waitForTimeout(200)
  const addSel2 = await PL.page.$$(q('[data-testid="fim-ref-add"] select'))
  if (addSel2.length) { const el = addSel2[addSel2.length - 1]; const v = await el.evaluate(sel => (sel.options[1] || sel.options[0] || {}).value || ''); if (v) await el.selectOption(v) }
  await PL.page.waitForTimeout(500)
  await PL.page.click(q('[data-testid="fim-generate"]')).catch(() => {})
  await PL.page.waitForFunction(() => window.__fake.gpt.submits.length >= 2, null, { timeout: 6000 }).catch(() => {})
  const esub = await PL.page.evaluate(() => window.__fake.gpt.submits[1] || null)
  PL.step(esub && esub.target_id === EDIT && esub.references.length >= 1 && esub.references[0].role === 'target' && /^imgjob_[0-9a-f]{32}$/.test(esub.references[0].image_producer_job_id),
    `${at}: Edit sends image 1 (role target) and the references as owned pictures ${JSON.stringify(esub && esub.references)}`)
  await PL.shot('image-gpt-edit-1600')

  // ---- 4. Agent parity: the bridge's Generate makes the same request as the button ----
  // The button's Edit take settles first (Generate during a start is refused as busy, for the button too).
  await PL.page.waitForFunction(() => { const S = window.__fake; const ids = Object.keys(S.gpt.polls); return ids.length >= 2 && ids.every(id => S.gpt.polls[id] >= 2) }, null, { timeout: 8000 }).catch(() => {})
  await PL.page.waitForTimeout(800)
  const before = await PL.page.evaluate(() => window.__fake.gpt.submits.length)
  const ack = await PL.page.evaluate(async () => {
    const B = window.__fake.bridge
    const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
    const now = Date.now() / 1000
    B.pending.push({ schema: 'studio.image-ui-action/1', action_id: id, window_id: B.window, action: 'generate', payload: {}, expected_revision: B.revision, context_key: B.state.context_key, created_at: now, expires_at: now + 30 })
    for (let i = 0; i < 200; i += 1) { if (B.acks[id]) return B.acks[id]; await new Promise(r => setTimeout(r, 50)) }
    return null
  })
  await PL.page.waitForFunction(n => window.__fake.gpt.submits.length > n, before, { timeout: 6000 }).catch(() => {})
  const pair = await PL.page.evaluate(n => window.__fake.gpt.submits.slice(n - 1, n + 1), before)
  const strip = b => b ? JSON.stringify({ ...b, operation_id: null }) : null
  PL.step(pair.length === 2 && strip(pair[1]) === strip(pair[0]), `${at}: the agent's Generate sends the same Edit request as the button ${JSON.stringify({ ack, n: pair.length })}`)

  // ---- 5. Usage limit: the take fails "Limit reached", one submit, no retry ----
  await start({ width: 1600, height: 1000 }, 'limit')
  await openMenu()
  await PL.page.click(q('[data-testid="fim-family-option"][data-family="gpt_image"]')).catch(() => {})
  await PL.page.waitForTimeout(400)
  await PL.page.fill(q('textarea[aria-label="Prompt"]'), 'A lighthouse at dusk.')
  await PL.page.waitForTimeout(300)
  await PL.page.click(q('[data-testid="fim-generate"]'))
  await PL.page.waitForFunction(s => /Limit reached/.test((document.querySelector(s + '[data-testid="image-result"]') || document.body).textContent), IM, { timeout: 10000 }).catch(() => {})
  await PL.page.waitForTimeout(1500)
  const lim = await PL.page.evaluate(s => ({ text: /Failed — Limit reached/.test(document.querySelector(s + '[data-testid="fim"]').textContent), submits: window.__fake.gpt.submits.length }), IM)
  PL.step(lim.text && lim.submits === 1, `${at}: a usage limit fails the take with "Limit reached", one submit, no retry ${JSON.stringify(lim)}`)
  await PL.shot('image-gpt-limit-1600')
  await PL.page.evaluate(() => { if (window.__gptPrev) { window.fakeRest = window.__gptPrev; delete window.__gptPrev } })
}
