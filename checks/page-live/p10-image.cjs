'use strict'
// Film Suite page-live section P10IMAGE (--only P10Image), lane p10-img: Strength in Edit > Generative
// (charter image, owner decision 1: one slider decides keep or replace; Fill/Remove 100 %, Replace/Restyle
// 70 %, Relight its own path). The fake /image/edit/capabilities answers like the backend file: Qwen-Image
// takes strength for fill/replace/remove/restyle, FLUX.2 Klein does not. The fake /image/edit refuses a
// strength outside 0..1 like routes/image/edit_1.py. Proves: the slider and its default per operation, the
// disabled slider with the reason for a strength-less model (the agent state says the same), the request
// body carries strength 0..1, the layer stores it, Hermes generate_edit {strength} reaches the same body,
// and Hermes is refused with the page's reason.
module.exports = PL => async () => {
  const IM = '[data-slot="image"] '
  const q = s => IM + s
  const wait = (fn, arg, ms = 8000) => PL.page.waitForFunction(fn, arg, { timeout: ms }).catch(() => null)
  PL.frame = null; await PL.page.setViewportSize({ width: 256 + 1600, height: 1000 })
  await PL.page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'image'; window.__storage['filmSuite.page.jobsOpen'] = false; if (window.__fake) window.__fake.edits = {} })
  PL.savedEdits = null; PL.shootLive = false; PL.modelMode = 'ready'; PL.v2Mode = 'v2'; PL.liveMode = null
  await PL.install('full')
  await PL.page.waitForSelector(q('[data-testid="fim-model"][data-source="catalog"]'), { timeout: 8000 }).catch(() => {})
  await PL.page.evaluate(() => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = '#777'; g.fillRect(0, 0, 600, 400); g.fillStyle = '#c33'; g.beginPath(); g.arc(300, 200, 100, 0, Math.PI * 2); g.fill()
    window.__fake.editPicture = { mime_type: 'image/png', width: 600, height: 400, data_base64: c.toDataURL('image/png').split(',')[1] } })
  // The fake edit routes (installed before Edit opens, so the capabilities read is this one).
  await PL.page.evaluate(() => {
    const S = window.__fake
    S.p10 = { calls: [], refused: [], records: {}, createBody: null }
    S.v2cat.omit_unsupported_negative = true
    const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16).padStart(2, '0')).join('')
    const disc = (rgb) => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = `rgb(${rgb})`; g.beginPath(); g.arc(300, 200, 60, 0, Math.PI * 2); g.fill(); return c.toDataURL('image/png').split(',')[1] }
    const op = (strength, negative_allowed = false) => ({ available: true, strength, negative_allowed })
    const caps = { schema: 'studio.image-edit-capabilities/1', families: [
      { family: 'qwen-image-2.1', label: 'Qwen-Image 2.1 Edit', operations: { fill: op(true, true), replace: op(true, true), remove: op(true, true), restyle: op(true, true), relight: op(false, true), outpaint: op(false, true) } },
      { family: 'flux2-klein', label: 'FLUX.2 Klein Edit', operations: { fill: op(false), replace: op(false), remove: op(false), restyle: op(false), relight: op(false), outpaint: op(false) } }] }
    const view = rec => ({ schema: 'studio.image-edit-operation/1', kind: 'image_edit_status', owner_scope: rec.scope, edit_id: rec.id, operation_id: rec.op_id, operation: rec.operation, state: 'done',
      variants: rec.jobs.map((id, i) => ({ variant_index: i, seed: rec.seed + i, image_producer_job_id: id, state: 'done', raw_state: 'published', result: 'available' })) })
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      if (url === '/projects/image-producer/submit') {
        const spec = opts.body.render_spec
        S.p10.createBody = structuredClone(spec)
        return prev(url, { ...opts, body: { ...opts.body, render_spec: { ...spec, negative: spec.negative ?? '' } } })
      }
      if (!url.startsWith('/image/edit') || url.startsWith('/image/edits/')) return prev(url, opts)
      if (url.startsWith('/image/edit/capabilities')) return JSON.parse(JSON.stringify(caps))
      if (url === '/image/edit' && opts.method === 'POST') {
        const b = JSON.parse(JSON.stringify(opts.body || {}))
        // routes/image/edit_1.py + image_edit_contract.normalize_request: strength is a number 0..1
        if (b.strength !== undefined && b.strength !== null && (typeof b.strength !== 'number' || !(b.strength >= 0 && b.strength <= 1))) {
          S.p10.refused.push(b); const e = new Error('422: {"error":{"code":"invalid_edit_request","message":"Strength must be between 0 and 1"}}'); e.statusCode = 422; throw e
        }
        S.p10.calls.push(b)
        const rec = { id: 'imgedit_' + hex(16), op_id: b.operation_id, scope: b.owner_scope, operation: b.operation, seed: b.seed, jobs: Array.from({ length: b.variants }, () => 'imgjob_' + hex(16)) }
        S.p10.records[rec.id] = rec
        return view(rec)
      }
      const u = new URL(url, 'http://x'), rec = S.p10.records[u.searchParams.get('edit')]
      if (!rec) return prev(url, opts)
      if (u.pathname === '/image/edit/status') return view(rec)
      if (u.pathname === '/image/edit/result') return { schema: 'studio.image-edit-result/1', edit_id: rec.id, variant_index: Number(u.searchParams.get('variant')), patch: { mime: 'image/png', png_b64: disc('0,200,0'), width: 600, height: 400, alpha: 'soft_mask' }, placement: { x: 0, y: 0, w: 600, h: 400 } }
      return prev(url, opts)
    }
  })
  await PL.page.fill(q('textarea[aria-label="Prompt"]'), 'a red apple on grey')
  await PL.page.click(q('[data-testid="fim-generate"]'))
  await wait(s => { const i = document.querySelector(s + '[data-testid="image-result"] img'); return i && i.naturalWidth === 600 }, IM, 15000)
  const wireSpec = await PL.page.evaluate(() => window.__fake.p10.createBody)
  PL.step(wireSpec?.profile === 'turbo' && wireSpec.cfg === 1 && !Object.hasOwn(wireSpec, 'negative'),
    'Turbo submits CFG but omits Avoid: ' + JSON.stringify({ profile: wireSpec?.profile, cfg: wireSpec?.cfg, negativeOnWire: Object.hasOwn(wireSpec || {}, 'negative') }))
  await PL.page.click(q('[data-ws="edit"]'))
  await wait(s => Boolean(document.querySelector(s + '[data-testid="fw-emode-generate"]')), IM)
  await PL.page.click(q('[data-testid="fw-dock-tab-controls"]')).catch(() => {})
  await PL.page.click(q('[data-testid="fw-emode-generate"]'))
  await wait(s => Boolean(document.querySelector(s + '[data-testid="fw-gen-model"] select')), IM)
  await PL.page.click(q('[data-testid="fw-sel-all"]'))
  await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a red boat')

  const gen = () => PL.page.evaluate(() => ((window.__fake.bridge.state.develop || {}).generative) || null)
  const row = () => PL.page.evaluate(s => {
    const r = document.querySelector(s + '[data-testid="fw-gen-strength"]')
    if (!r) return null
    const n = r.querySelector('[data-testid="fw-gen-strength-value"] input'), sl = r.querySelector('input[type="range"]')
    const h = r.getBoundingClientRect().height
    return { takes: r.dataset.takes, disabled: r.disabled, title: r.title, value: n ? n.value : null, invalid: n ? n.getAttribute('aria-invalid') : null, label: (r.querySelector('.fw-lbl') || {}).textContent, slider: sl ? sl.value : null, sliderOff: sl ? sl.matches(':disabled') : null, h: Math.round(h) }
  }, IM)
  const pickOp = async name => { await PL.page.click(q(`[data-testid="fw-gen-op"] button:text-is("${name}")`)); await wait(([s, n]) => { const b = [...document.querySelectorAll(s + '[data-testid="fw-gen-op"] button')].find(x => x.textContent === n); return b && b.getAttribute('aria-pressed') === 'true' }, [IM, name]) }
  const pickModel = async fam => { await PL.page.selectOption(q('[data-testid="fw-gen-model"] select'), fam); await wait(([s, f]) => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.model === f }, [IM, fam]) }

  // 1. The slider exists with the default per operation (Qwen-Image takes strength).
  const per = {}
  for (const name of ['Fill', 'Replace', 'Remove', 'Restyle', 'Relight']) { await pickOp(name); per[name] = await row() }
  // Bench finding: the value field read "70 %" through a format the field could not parse, so it showed as
  // invalid (error red) at rest; the unit sits in the label and the field holds the number.
  PL.step(per.Fill && per.Fill.value === '100' && per.Fill.slider === '100' && per.Fill.takes === 'true' && !per.Fill.disabled
    && per.Replace && per.Replace.value === '100' && per.Replace.slider === '100' && per.Remove && per.Remove.value === '100'
    && per.Restyle && per.Restyle.value === '70' && per.Relight === null && per.Fill.h >= 24 && per.Fill.label === 'Strength %'
    && ['Fill', 'Replace', 'Remove', 'Restyle'].every(n => per[n].invalid === null),
  'P10IMAGE Strength slider in Generative: Fill 100 %, Replace 100 % (decision 1), Remove 100 %, Restyle 70 %, none for Relight (its own path) ' + JSON.stringify(per))

  // 2. A model without strength: the slider is disabled and says why; Hermes reads the same fact.
  await pickOp('Fill'); await pickModel('flux2-klein')
  const kr = await row(), kg = await gen()
  PL.step(kr && kr.takes === 'false' && kr.disabled === true && kr.sliderOff === true && kr.title === 'FLUX.2 Klein Edit always replaces the area' && kr.value === '100'
    && kg && kg.strength && kg.strength.takes === false && kg.strength.why === 'FLUX.2 Klein Edit always replaces the area',
  'P10IMAGE FLUX.2 Klein: Strength disabled with the reason as its tooltip, state.develop.generative.strength says the same ' + JSON.stringify({ kr, strength: kg && kg.strength }))

  // 3. By hand: Replace at 60 % on Qwen sends strength 0.6; the layer keeps it.
  await pickModel('qwen-image-2.1'); await pickOp('Replace')
  await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a sail boat')
  await PL.page.fill(q('[data-testid="fw-gen-strength-value"] input'), '60'); await PL.page.press(q('[data-testid="fw-gen-strength-value"] input'), 'Tab')
  await wait(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.strength && g.strength.value === 0.6 })
  const r60 = await row()
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await wait(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job })
  const hand = await PL.page.evaluate(() => window.__fake.p10.calls[0] || null), g3 = await gen()
  PL.step(r60 && r60.value === '60' && hand && hand.strength === 0.6 && hand.operation === 'replace' && hand.model && hand.model.family === 'qwen-image-2.1'
    && g3 && g3.layers[0] && g3.layers[0].strength === 0.6,
  'P10IMAGE by hand: Replace at 60 % sends strength 0.6 in studio.image-edit-request/1, the layer stores it ' + JSON.stringify({ r60, body: hand && { op: hand.operation, strength: hand.strength, model: hand.model }, layer: g3 && g3.layers[0] }))

  // 4. Fill at its default sends strength 1 (the backend compiles today's graph byte for byte).
  await pickOp('Fill'); await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a red boat')
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await wait(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 2 && g.layers[1].ready && !g.job })
  const full = await PL.page.evaluate(() => window.__fake.p10.calls[1] || null), g4 = await gen()
  PL.step(full && full.strength === 1 && full.operation === 'fill' && g4 && g4.layers[1] && g4.layers[1].strength === undefined,
    'P10IMAGE Fill at 100 % sends strength 1 and the layer stores no partial strength ' + JSON.stringify({ strength: full && full.strength, layer: g4 && g4.layers[1] }))

  // 4b. Bench finding: Remove right after Replace sent the hidden "With" text ("Remove a rusty red cargo ship ..."):
  // Remove from the panel has no prompt field, so it sends none.
  await pickOp('Replace'); await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a rusty red cargo ship')
  await pickOp('Remove')
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await wait(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 3 && g.layers[2].ready && !g.job })
  const rm = await PL.page.evaluate(() => window.__fake.p10.calls[2] || null), g4b = await gen()
  PL.step(rm && rm.operation === 'remove' && rm.prompt === null && g4b && g4b.layers[2] && g4b.layers[2].prompt === '',
    'P10IMAGE Remove from the panel sends no prompt, even with text typed for Replace before ' + JSON.stringify({ prompt: rm && rm.prompt, layer: g4b && g4b.layers[2] && g4b.layers[2].prompt }))

  // 5. Hermes: generate_edit {fill, strength 0.6, variants 2} reaches the same request body as the hand.
  const agent = (action, payload = {}) => PL.page.evaluate(async ([action, payload]) => {
    const B = window.__fake.bridge
    let ack = null
    for (let tries = 0; tries < 3; tries += 1) {
      const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
      const now = Date.now() / 1000
      B.pending.push({ schema: 'studio.image-ui-action/1', action_id: id, window_id: B.window, action, payload, expected_revision: B.revision, context_key: B.state.context_key, created_at: now, expires_at: now + 30 })
      ack = null
      for (let i = 0; i < 200 && !ack; i += 1) { if (B.acks[id]) ack = B.acks[id]; else await new Promise(r => setTimeout(r, 50)) }
      if (!ack || ack.reason_code !== 'image_state_conflict') return ack
      await new Promise(r => setTimeout(r, 150))
    }
    return ack
  }, [action, payload])
  const a1 = await agent('generate_edit', { operation: 'fill', prompt: 'a red boat', strength: 0.6, variants: 2 })
  await wait(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 4 && g.layers[3].ready && !g.job })
  const herm = await PL.page.evaluate(() => window.__fake.p10.calls[3] || null), g5 = await gen()
  // bridge_action_id: only the agent's body names its action (w45-s9); proven right here: the agent's has it, the hand's has none.
  const keys = b => (b ? Object.keys(b).filter(k => !['operation_id', 'mask', 'prompt', 'operation', 'variants', 'options', 'bridge_action_id'].includes(k)).sort().join() : '')
  PL.step(a1 && a1.ok && herm && herm.strength === 0.6 && herm.variants === 2 && herm.operation === 'fill' && keys(herm) === keys(full) /* both with layers below: base */
    && /^act_[0-9a-f]{32}$/.test(herm.bridge_action_id || '') && full && !('bridge_action_id' in full)
    && g5 && g5.layers[3] && g5.layers[3].strength === 0.6 && g5.layers[3].variants === 2,
  'P10IMAGE Hermes generate_edit {fill, strength 0.6, variants 2}: the same request body shape as the hand, the layer stores strength 0.6 ' + JSON.stringify({ ack: a1 && a1.ok, strength: herm && herm.strength, keys: keys(herm), hand: keys(full), layer: g5 && g5.layers[3] }))

  // 6. Hermes is refused like the page: a strength-less model names why; outside 0..1 is refused before any request.
  const n0 = await PL.page.evaluate(() => window.__fake.p10.calls.length + window.__fake.p10.refused.length)
  const a2 = await agent('generate_edit', { operation: 'fill', prompt: 'a red boat', strength: 0.6, model: 'flux2-klein' })
  const a3 = await agent('generate_edit', { operation: 'fill', prompt: 'a red boat', strength: 1.5 })
  const a4 = await agent('generate_edit', { operation: 'relight', prompt: 'warm light', mask: 'all', strength: 0.5 })
  const n1 = await PL.page.evaluate(() => window.__fake.p10.calls.length + window.__fake.p10.refused.length)
  const reason = a => (a ? a.reason || a.message || (a.error && a.error.message) || '' : '')
  PL.step(a2 && !a2.ok && /FLUX\.2 Klein Edit always replaces the area/.test(reason(a2)) && a3 && !a3.ok && /Strength must be between 0 and 1/.test(reason(a3))
    && a4 && !a4.ok && /Relight has no Strength/.test(reason(a4)) && n1 === n0,
  'P10IMAGE Hermes refusals name the reason: FLUX.2 Klein has no Strength, 1.5 is outside 0..1, Relight has no Strength; no request was sent ' + JSON.stringify({ a2: reason(a2), a3: reason(a3), a4: reason(a4), sent: n1 - n0 }))
  await PL.shot('p10-image-strength')

  await pickOp('Fill'); await pickModel('qwen-image-2.1')
  const avoid = PL.page.getByTestId('fw-gen-avoid')
  const shown = await avoid.isVisible()
  if (shown) await avoid.fill('lettering and logos')
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await wait(n => window.__fake.p10.calls.length === n, n1 + 1)
  const firstAvoid = await PL.page.evaluate(() => window.__fake.p10.calls.at(-1))
  PL.step(shown && firstAvoid?.model?.family === 'qwen-image-2.1' && firstAvoid.negative === 'lettering and logos',
    'Avoid on the capable Edit model is sent in the request: ' + JSON.stringify({ shown, negative: firstAvoid?.negative }))

  const idleAfter = (calls, layers) => PL.page.waitForFunction(([calls, layers]) => {
    const g = window.__fake.bridge.state.develop?.generative
    return window.__fake.p10.calls.length === calls && g && !g.job && g.layers.length === layers && g.layers.every(l => l.ready)
  }, [calls, layers])
  await idleAfter(n1 + 1, 5)
  const newLayer = (await gen()).layers.at(-1).id
  await PL.shot('knobs-image-avoid-on')
  await pickModel('flux2-klein')
  const hidden = !await avoid.isVisible()
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await idleAfter(n1 + 2, 6)
  const offBody = await PL.page.evaluate(() => window.__fake.p10.calls.at(-1))
  await PL.shot('knobs-image-avoid-off')
  await pickModel('qwen-image-2.1')
  PL.step(hidden && offBody?.model?.family === 'flux2-klein' && !Object.hasOwn(offBody, 'negative') && await avoid.inputValue() === 'lettering and logos',
    'Switching away hides and omits Avoid; returning restores the draft')
  await avoid.fill('draft must not leak into a replay')
  const oldReplay = await agent('regenerate_layer', { layer: 1 })
  await idleAfter(n1 + 3, 6)
  const oldBody = await PL.page.evaluate(() => window.__fake.p10.calls.at(-1))
  const newReplay = await agent('regenerate_layer', { layer: newLayer })
  await idleAfter(n1 + 4, 6)
  const newBody = await PL.page.evaluate(() => window.__fake.p10.calls.at(-1))
  PL.step(oldReplay?.ok && oldBody?.operation === 'replace' && oldBody?.prompt === hand?.prompt && oldBody?.seed === hand?.seed && !Object.hasOwn(oldBody, 'negative')
    && newReplay?.ok && newBody?.operation === 'fill' && newBody?.negative === 'lettering and logos',
    'Regenerate keeps the recorded Avoid value, including its absence on an older layer: ' + JSON.stringify({ newLayer, oldOp: oldBody?.operation, oldNegative: oldBody?.negative, newOp: newBody?.operation, newNegative: newBody?.negative }))

  await PL.page.click(q('[data-testid="fw-emode-crop"]'))
  await PL.page.waitForSelector(q('[data-testid="fw-op-model"] select'))
  await PL.page.selectOption(q('[data-testid="fw-op-model"] select'), 'qwen-image-2.1')
  const outAvoid = PL.page.getByTestId('fw-op-avoid')
  const outShown = await outAvoid.isVisible()
  if (outShown) await outAvoid.fill('no lettering in the margin')
  await PL.page.fill(q('[data-testid="fw-op-left"] input'), '32'); await PL.page.keyboard.press('Tab')
  await PL.page.click(q('[data-testid="fw-op-run"]'))
  await wait(n => window.__fake.p10.calls.length === n, n1 + 5)
  const outBody = await PL.page.evaluate(() => window.__fake.p10.calls.at(-1))
  PL.step(outShown && outBody?.operation === 'outpaint' && outBody.negative === 'no lettering in the margin',
    'Avoid on the capable Outpaint model is sent in the request: ' + JSON.stringify({ outShown, negative: outBody?.negative }))
  PL.frame = null; PL.v2Mode = null
}
