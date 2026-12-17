'use strict'
// Film Suite page-live section GEN (its own shard, --only Gen): Edit > Generative on R3's synthetic
// 600 x 400 picture (red disc on #777 grey). A fake /image/edit* answers like the backend
// (routes/image/edit_1.py: submit -> running -> done; the result patch is an RGBA PNG at picture
// size whose alpha is the soft selection). Proves: the mode is live, Generate needs a selection and
// a prompt, the request body matches the contract (mask fingerprint), progress with a spinner, the
// result is a layer under develop (picture px change only inside the patch, develop grades it),
// variants, the eye, delete + Undo, kept with the picture, the agent path and a failure.
module.exports = PL => async ({ IM }) => {
  const q = s => IM + s
  const crypto = require('crypto')
  await PL.page.setViewportSize({ width: 1920, height: 1080 }); await PL.page.waitForTimeout(200)
  await PL.page.click(q('[data-testid="fw-zoom-fit"]')).catch(() => {})
  await PL.page.click(q('[data-testid="fw-dock-tab-controls"]')).catch(() => {}) /* w4-image: one inspector; History is a tab beside Properties, read in place */
  const settle = (fn, arg, ms = 6000) => PL.page.waitForFunction(fn, arg, { timeout: ms }).catch(() => {})
  const gen = () => PL.page.evaluate(() => ((window.__fake.bridge.state.develop || {}).generative) || null)
  const lastRows = n => PL.page.evaluate(([s, n]) => [...document.querySelectorAll(s + '[data-testid="fw-sel-hist-row"]')].slice(-n).map(r => (r.className.includes('is-undone') ? '~' : '') + r.textContent), [IM, n])
  const px = (x, y) => PL.page.evaluate(([s, x, y]) => {
    const dev = document.querySelector(s + '[data-testid="fw-dev-canvas"]')
    if (!dev || !dev.width || dev.dataset.on !== 'true') return { on: dev ? dev.dataset.on : null, dev: null }
    const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.drawImage(dev, 0, 0, 600, 400)
    return { on: 'true', dev: [...g.getImageData(x, y, 1, 1).data].slice(0, 3) }
  }, [IM, x, y])
  // Like a real agent: a state conflict (the pane published a newer snapshot meanwhile) means read again and retry.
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

  // The fake: submit checks the body like ImageEditRequest; status answers running once, then done;
  // result = a disc patch (variant 0 green, 1 blue) at picture size. mode 'down' answers 503 on submit.
  // An independent sha256 (Node's) for the fake's fingerprint check; the page may lack crypto.subtle.
  await PL.page.exposeFunction('__nodeSha256', b64 => crypto.createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex')).catch(() => {})
  await PL.page.evaluate(() => {
    const S = window.__fake
    S.edit = { calls: [], bad: [], records: {}, mode: 'ok', results: 0, hold: false, cancels: [] }
    const disc = (rgb, cx, cy, r) => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.fillStyle = `rgb(${rgb})`; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill(); return c.toDataURL('image/png').split(',')[1] }
    const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16).padStart(2, '0')).join('')
    // Stable job ids per variant; a cancelled variant answers 'cancelled' ("Stopped"), the others finish.
    const view = (rec, state) => {
      rec.jobs = rec.jobs || Array.from({ length: rec.n }, () => 'imgjob_' + hex(16))
      const vs = rec.jobs.map((id, i) => { const raw = S.edit.cancels.includes(id) ? 'cancelled' : state === 'done' ? 'published' : 'running'
        return { variant_index: i, seed: rec.seed + i, image_producer_job_id: id, state: raw === 'published' ? 'done' : raw, raw_state: raw, result: raw === 'published' ? 'available' : raw === 'cancelled' ? 'none' : 'pending', ...(raw === 'cancelled' ? { failure_text: 'Stopped' } : {}) } })
      const agg = vs.some(v => v.raw_state === 'running') ? 'running' : vs.every(v => v.raw_state === 'published') ? 'done' : vs.some(v => v.raw_state === 'published') ? 'partial' : 'failed'
      return { schema: 'studio.image-edit-operation/1', kind: 'image_edit_status', owner_scope: rec.scope, edit_id: rec.id, operation_id: rec.op_id, operation: rec.operation, state: agg, variants: vs }
    }
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      if (url === '/projects/image-producer/cancel') { const b = (opts && opts.body) || {}; if (b.image_producer_job_id === S.edit.finished) { S.edit.hold = false; return { schema: 'studio.image-producer-operation/1', kind: 'image_producer_cancel_result', owner_scope: b.owner_scope, image_producer_job_id: b.image_producer_job_id, state: 'published' } } S.edit.cancels.push(b.image_producer_job_id); S.edit.cancelBodies = (S.edit.cancelBodies || []).concat([b]); return { schema: 'studio.image-producer-operation/1', kind: 'image_producer_cancel_result', owner_scope: b.owner_scope, image_producer_job_id: b.image_producer_job_id, state: 'cancelled' } }
      if (url.startsWith('/image/preview/live')) {
        const u0 = new URL(url, 'http://x'), id = u0.searchParams.get('job')
        const rec0 = Object.values(S.edit.records).find(r => (r.jobs || []).includes(id))
        if (rec0) { const i = rec0.jobs.indexOf(id); S.edit.live = (S.edit.live || 0) + 1
          return { schema: 'studio.image-preview-live/1', image_producer_job_id: id, owner_scope: u0.searchParams.get('scope'), state: 'running', preview: 'on', rev: 16 + i, unchanged: false, step: 5 + i, total: 12, w: 64, h: 64, sigmas: [], deltas: [], step_times: [], image_b64: disc(i === 0 ? '200,120,0' : '120,0,200', 300, 200, 150), mime: 'image/png' } }
      }
      if (!url.startsWith('/image/edit') || url.startsWith('/image/edits/')) return prev(url, opts) // /image/edits/* is the kept-edits route (lane img-persist)
      const E = S.edit
      if (url.startsWith('/image/edit/capabilities')) { E.caps = (E.caps || 0) + 1; const ops = { fill: { available: true }, replace: { available: true }, remove: { available: true }, restyle: { available: true }, outpaint: { available: true }, relight: { available: true } }
        return { schema: 'studio.image-edit-capabilities/1', families: [{ family: 'qwen-image-2.1', label: 'Qwen-Image Edit', operations: ops }, { family: 'flux3-klein', label: 'FLUX.3 Klein', operations: ops }, { family: 'krea2', label: 'Krea 2', operations: { fill: { available: false, reason: 'later' } } }] } }
      if (url === '/image/edit' && opts.method === 'POST') {
        const b = opts.body || {}; E.calls.push(JSON.parse(JSON.stringify(b)))
        const bin = atob(b.mask && b.mask.png_b64 || ''); const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0))
        const sha = await window.__nodeSha256(b.mask.png_b64)
        const ok = b.schema === 'studio.image-edit-request/1' && /^film_owner:/.test(b.owner_scope || '') && /^imgop_[0-9a-f]{32}$/.test(b.operation_id || '') && /^imgjob_[0-9a-f]{32}$/.test((b.source || {}).image_producer_job_id || '')
          && sha === b.mask.sha256 && bin.slice(1, 4) === 'PNG' && ['fill', 'replace', 'remove', 'restyle', 'relight'].includes(b.operation) && Number.isInteger(b.variants) && b.variants >= 1 && b.variants <= 4
          && b.model && ['qwen-image-2.1', 'flux3-klein'].includes(b.model.family)
        if (!ok) { E.bad.push(b); const e = new Error('422: {"error":{"code":"invalid_edit_request","message":"Edit request is invalid"}}'); e.statusCode = 422; throw e }
        if (E.mode === 'down') { const e = new Error('503: {"error":{"code":"comfyui_unreachable","message":"The image engine is unreachable"}}'); e.statusCode = 503; throw e }
        if (E.mode === 'missing') { const e = new Error('503: ' + JSON.stringify({ error: { code: 'edit_node_missing', message: E.missing } })); e.statusCode = 503; throw e }
        const rec = { id: 'imgedit_' + hex(16), op_id: b.operation_id, scope: b.owner_scope, operation: b.operation, n: b.variants, seed: b.seed, polls: 0 }
        E.records[rec.id] = rec
        return view(rec, 'running')
      }
      const u = new URL(url, 'http://x'), rec = E.records[u.searchParams.get('edit')]
      if (!rec) { const e = new Error('404: {"error":{"code":"edit_unknown","message":"The edit is unknown"}}'); e.statusCode = 404; throw e }
      if (u.pathname === '/image/edit/status') { rec.polls += 1; const allStopped = rec.jobs && rec.jobs.every(id => S.edit.cancels.includes(id)); return view(rec, rec.polls < 2 || (S.edit.hold && !allStopped && !(rec.jobs || []).some(id => S.edit.cancels.includes(id))) ? 'running' : 'done') }
      if (u.pathname === '/image/edit/result') {
        E.results += 1
        // w29-fix2 (IMG-221): E.resultFail = n -> the next n result fetches fail like the desktop's 60 s timeout;
        // E.resultBuilding = n -> the next n answer 202 result_building (the backend still builds; the panel asks again).
        if (E.resultFail > 0) { E.resultFail -= 1; throw new Error('Timed out connecting to Hermes backend after 60000ms') }
        if (E.resultBuilding > 0) { E.resultBuilding -= 1; return { error: { code: 'result_building', message: 'The result is still being put together', retryable: true } } }
        const v = Number(u.searchParams.get('variant'))
        return { schema: 'studio.image-edit-result/1', edit_id: rec.id, variant_index: v, patch: { mime: 'image/png', png_b64: disc(v === 0 ? '0,200,0' : '0,0,160', 300, 200, 60), width: 600, height: 400, alpha: 'soft_mask' }, placement: { x: 0, y: 0, w: 600, h: 400 } }
      }
      return prev(url, opts)
    }
  })

  // The mode is live; Generate waits for a selection and a prompt.
  await PL.page.click(q('[data-testid="fw-emode-generate"]')); await PL.page.waitForTimeout(150)
  const g0 = await PL.page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fw-gen-run"]'); return { panel: Boolean(document.querySelector(s + '[data-testid="fw-gen"]')), none: Boolean(document.querySelector(s + '[data-testid="fw-gen-none"]')), sel: Boolean(document.querySelector(s + '[data-testid="fw-sel"]')), dis: b ? b.disabled : null, why: b ? b.title : '', ops: [...document.querySelectorAll(s + '[data-testid="fw-gen-op"] button')].map(x => x.textContent).join() } }, IM)
  PL.step(g0.panel && g0.none && g0.sel && g0.dis === true && g0.why === 'No area selected' && g0.ops === 'Fill,Replace,Remove,Restyle,Relight', 'GEN mode Generative is live: Fill / Replace / Remove / Restyle, no layers yet, Selection below; Generate waits for a selection ' + JSON.stringify(g0))
  // Integration (bench, real app at 1400 px): the Operation row was wider than the panel, so every
  // row of the Generative body ran 4-6 px past the panel edge. At every inspector width nothing in
  // the body may end past the body's content box, and every operation keeps its full name.
  {
    const split = q('[data-testid="fw-split-insp"]')
    const inspW = () => PL.page.evaluate(s => Math.round(document.querySelector(s + '[data-testid="fim-controls"]').getBoundingClientRect().width), IM)
    const dragInsp = async to => {
      const b = await PL.page.locator(split).boundingBox(), side = await PL.page.getAttribute(split, 'data-side'), w = await inspW()
      const x = b.x + b.width / 2, y = b.y + b.height / 2, dx = (to - w) * (side === 'left' ? 1 : -1)
      await PL.page.mouse.move(x, y); await PL.page.mouse.down()
      for (let i = 1; i <= 8; i++) await PL.page.mouse.move(x + dx * i / 8, y)
      await PL.page.mouse.up(); await PL.page.waitForTimeout(250)
    }
    const fitOf = () => PL.page.evaluate(s => {
      const g = document.querySelector(s + '[data-testid="fw-gen"]'), body = g && g.querySelector('.fw-sec-b')
      if (!body) return null
      const bs = getComputedStyle(body), br = body.getBoundingClientRect()
      const right = br.right - parseFloat(bs.paddingRight) - parseFloat(bs.borderRightWidth)
      const over = [...body.querySelectorAll('button, select, textarea, input, .fw-lbl')].filter(e => e.getBoundingClientRect().width).map(e => ({ t: (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 18), d: Math.round((e.getBoundingClientRect().right - right) * 10) / 10 })).filter(o => o.d > 0.5)
      const opBs = [...document.querySelectorAll(s + '[data-testid="fw-gen-op"] button')]
      const ops = opBs.map(b => b.textContent + (b.scrollWidth > b.clientWidth + 1 ? '(cut)' : ''))
      // Layout of the five: one row, or rows of 3 + 2 whose outer edges line up and whose buttons are equal per row.
      const rs = opBs.map(b => b.getBoundingClientRect()), tops = [...new Set(rs.map(r => Math.round(r.top)))]
      const rows = tops.map(tp => rs.filter(r => Math.round(r.top) === tp))
      const even = rows.every(row => row.length < 2 || Math.max(...row.map(r => r.width)) - Math.min(...row.map(r => r.width)) <= 1)
      const edges = rows.length === 2 && Math.abs(rows[0][0].left - rows[1][0].left) <= 1 && Math.abs(rows[0][rows[0].length - 1].right - rows[1][rows[1].length - 1].right) <= 1
      const opLayout = rows.map(r => r.length).join('+') + (rows.length === 1 || (even && edges) ? '' : '(ragged)')
      // Whole inspector: text cut inside its own box (no ellipsis intended) and segment buttons that overlap.
      const insp = document.querySelector(s + '[data-testid="fim-controls"]')
      const cut = [...insp.querySelectorAll('button, select, [role="tab"]')].filter(e => e.getBoundingClientRect().width && e.scrollWidth > e.clientWidth + 1).map(e => { const cs = getComputedStyle(e); return (e.getAttribute('data-testid') || '') + ':' + (e.textContent || e.value || '').trim().slice(0, 18) + ':' + e.scrollWidth + '/' + e.clientWidth + (cs.textOverflow === 'ellipsis' ? ':ell' : '') })
      const overlap = []
      for (const sg of insp.querySelectorAll('.fw-seg')) { const bs = [...sg.querySelectorAll('button')].map(b => b.getBoundingClientRect()).filter(r => r.width); for (let i = 1; i < bs.length; i++) if (bs[i].top < bs[i - 1].bottom - 1 && bs[i].left < bs[i - 1].right - 1) overlap.push((sg.getAttribute('data-testid') || sg.getAttribute('aria-label')) + '#' + i) }
      return { scroll: body.scrollWidth - body.clientWidth, over: over.slice(0, 4), ops: ops.join(','), opLayout, cut: cut.slice(0, 12), overlap }
    }, IM)
    const w0 = await inspW(), fit = {}
    for (const w of [220, 256, 330, 520]) { await dragInsp(w); fit[w] = Object.assign({ insp: await inspW() }, await fitOf()); await PL.shot('gen-fit-' + w) }
    await dragInsp(w0)
    PL.step(Object.values(fit).every(f => f.scroll <= 0 && !f.over.length && f.ops === 'Fill,Replace,Remove,Restyle,Relight') && (await inspW()) === w0,
      'GEN Generative panel fits at every inspector width 220..520 px: nothing past the body edge, all five operations named in full ' + JSON.stringify(fit))
    PL.step(Object.values(fit).every(f => f.opLayout === '5' || f.opLayout === '3+2') && fit[520].opLayout === '5' && fit[220].opLayout === '3+2',
      'GEN Operation row: one row where the names fit, else an aligned 3 + 2 grid (area operations above, whole-picture below), never a ragged wrap ' + JSON.stringify(Object.fromEntries(Object.entries(fit).map(([w, f]) => [w, f.opLayout]))))
  }
  await PL.page.click(q('[data-testid="fw-sel-all"]')); await PL.page.waitForTimeout(80)
  const g1 = await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-gen-run"]').title, IM)
  await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a green apple')
  await PL.page.fill(q('[data-testid="fw-gen-variants"] input'), '2')
  const g2 = await PL.page.evaluate(s => !document.querySelector(s + '[data-testid="fw-gen-run"]').disabled, IM)
  PL.step(g1 === 'No description' && g2, 'GEN with a selection Generate asks for a prompt, with one it is ready ' + JSON.stringify({ g1, g2 }))

  // Submit: the body matches the contract; a spinner shows while it runs; done -> a layer.
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); return j && j.dataset.state === 'running' }, IM)
  await PL.shot('gen-running')
  const run = await PL.page.evaluate(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); const t = j && j.querySelector('[data-testid="fw-gen-job-text"]'); return j ? { state: j.dataset.state, text: t ? t.textContent : j.textContent, spin: j.firstElementChild && j.firstElementChild.tagName !== 'BUTTON' && j.firstElementChild !== t } : null }, IM)
  const call = await PL.page.evaluate(() => { const c = window.__fake.edit.calls[0]; return c ? { operation: c.operation, prompt: c.prompt, variants: c.variants, family: c.model && c.model.family, bad: window.__fake.edit.bad.length } : null })
  PL.step(run && run.text.endsWith('Rendering…') && run.spin && call && call.operation === 'fill' && call.prompt === 'a green apple' && call.variants === 2 && call.family === 'qwen-image-2.1' && call.bad === 0, 'GEN Generate sends studio.image-edit-request/1 (selection PNG with its sha256, operation, prompt, 2 variants) and shows "Rendering…" ' + JSON.stringify({ run, call }))
  await settle(s => { const l = document.querySelector(s + '[data-testid="fw-gen-layer"]'); return l && l.dataset.ready === 'true' && !document.querySelector(s + '[data-testid="fw-gen-job"]') }, IM, 12000)
  await settle(s => { const d = document.querySelector(s + '[data-testid="fw-dev-canvas"]'); return d && d.dataset.on === 'true' }, IM)
  await PL.page.waitForTimeout(400)
  const in0 = await px(300, 200), out0 = await px(440, 200), rows0 = await lastRows(1)
  const lay0 = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fw-gen-layer"]')].map(l => ({ name: l.querySelector('.fw-gen-name').textContent, vars: [...l.querySelectorAll('[data-testid="fw-gen-variant"] button')].map(b => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join() })), IM)
  PL.step(in0.dev && in0.dev[1] > 150 && in0.dev[0] < 60 && out0.dev && Math.abs(out0.dev[0] - 119) <= 2 && lay0.length === 1 && lay0[0].vars === '1*,2' && rows0[0] === 'Generative Fill', 'GEN the result is a layer under develop: green only inside the patch, grey outside unchanged, variants 1 / 2, one History row ' + JSON.stringify({ in0, out0, lay0, rows0 }))

  // Variant thumbnails (Photoshop's Properties variants): each variant's patch over the Original,
  // cut to the patch; the shown one is marked. Variant 1 green, variant 2 blue (the fake's patches).
  await settle(s => [...document.querySelectorAll(s + '[data-testid="fw-gen-variant"] button')].filter(b => b.dataset.thumb === 'true').length === 2, IM)
  const thumbs = await PL.page.evaluate(async s => Promise.all([...document.querySelectorAll(s + '[data-testid="fw-gen-variant"] button')].map(async b => {
    const img = b.querySelector('img'), r = b.getBoundingClientRect()
    let mid = null, corner = null
    if (img) { await img.decode().catch(() => {}); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d'); g.drawImage(img, 0, 0); mid = [...g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data].slice(0, 3); corner = [...g.getImageData(0, 0, 1, 1).data].slice(0, 3) }
    return { n: b.textContent, on: b.getAttribute('aria-pressed'), w: Math.round(r.width), h: Math.round(r.height), mid, corner }
  })), IM)
  PL.step(thumbs.length === 2 && thumbs[0].on === 'true' && thumbs[1].on === 'false' && thumbs.every(t => t.w >= 44 && t.h >= 44) && thumbs[0].mid && thumbs[0].mid[1] > 150 && thumbs[0].mid[0] < 60 && thumbs[1].mid && thumbs[1].mid[2] > 120 && thumbs[1].mid[1] < 60 && thumbs[0].corner && thumbs.every(t => t.corner && t.corner.every(v => Math.abs(v - 119) <= 4)),
    'GEN variants are thumbnails: each shows its patch over the Original (1 green, 2 blue, with a margin of the Original around), the shown one is marked ' + JSON.stringify(thumbs))
  // Layer thumbnail (Photoshop Layers panel): the shown variant's patch, and it follows the pick.
  const lthumb = () => PL.page.evaluate(async s => { const img = document.querySelector(s + '[data-testid="fw-gen-layer-thumb"] img'); if (!img) return null; await img.decode().catch(() => {}); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const r = img.parentElement.getBoundingClientRect(); return { mid: [...g.getImageData(c.width >> 1, c.height >> 1, 1, 1).data].slice(0, 3), w: Math.round(r.width) } }, IM)
  const lt1 = await lthumb()
  await PL.page.click(IM + '[data-testid="fw-gen-variant"] button:nth-child(2)')
  await settle(s => document.querySelector(s + '[data-testid="fw-gen-variant"] button:nth-child(2)').getAttribute('aria-pressed') === 'true', IM)
  await PL.page.waitForTimeout(150)
  const lt2 = await lthumb()
  await PL.page.click(IM + '[data-testid="fw-gen-variant"] button:nth-child(1)')
  PL.step(!!lt1 && !!lt2 && lt1.w >= 30 && lt1.mid[1] > 150 && lt1.mid[0] < 60 && lt2.mid[2] > 120 && lt2.mid[1] < 60,
    'GEN the layer has a thumbnail of its shown variant and it follows the pick ' + JSON.stringify({ lt1, lt2 }))
  await PL.shot('gen-layer')
  // Generate is the mode's primary action (footer, accent) - also while the pointer rests on it.
  await PL.page.hover(q('[data-testid="fw-gen-run"]')); await PL.page.waitForTimeout(80)
  const runBtn = await PL.page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fw-gen-run"]'); const pr = document.createElement('span'); (b || document.body).parentElement.appendChild(pr); pr.style.background = 'var(--fw-accent-hover)'; const want = getComputedStyle(pr).backgroundColor; pr.remove(); return { foot: Boolean(b && b.closest('.fw-insp-f')), bg: b ? getComputedStyle(b).backgroundColor : '', want } }, IM)
  PL.step(runBtn.foot && runBtn.bg === runBtn.want && runBtn.want !== 'rgba(0, 0, 0, 0)' /* theme accent, design pass */, 'GEN Generate sits in the footer as the primary action and keeps the accent under the pointer ' + JSON.stringify(runBtn))
  // Variant 2, then develop grades the patch (it sits under develop).
  await PL.page.click(q('[data-testid="fw-gen-variant"] button:nth-child(2)'))
  await settle(() => true, null); await PL.page.waitForTimeout(500)
  const in1 = await px(300, 200)
  await agent('set_develop', { light: { exposure: 1 } }); await PL.page.waitForTimeout(600)
  const in2 = await px(300, 200), out2 = await px(440, 200)
  await agent('reset_develop', {}); await PL.page.waitForTimeout(400)
  PL.step(in1.dev && in1.dev[2] > 120 && in1.dev[1] < 60 && in2.dev && in2.dev[2] > in1.dev[2] + 20 && out2.dev && out2.dev[0] > 119 + 20, 'GEN variant 2 shows the blue patch; +1 EV brightens the patch like the rest (layers sit under develop) ' + JSON.stringify({ in1, in2, out2 }))

  // The eye hides the layer; delete removes it, Undo brings it back.
  await PL.page.click(q('[data-testid="fw-gen-layer-eye"]')); await PL.page.waitForTimeout(500)
  const off = await px(300, 200)
  await PL.page.click(q('[data-testid="fw-gen-layer-eye"]')); await PL.page.waitForTimeout(300)
  await PL.page.click(q('[data-testid="fw-gen-layer-delete"]')); await PL.page.waitForTimeout(200)
  const gone = await PL.page.evaluate(s => document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, IM)
  await PL.page.locator(IM + '[data-testid="fim-stage"]').focus(); await PL.page.keyboard.press('Control+z'); await PL.page.waitForTimeout(300)
  const back = await PL.page.evaluate(s => document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, IM)
  const rows1 = await lastRows(4)
  PL.step((off.dev === null || off.dev[0] > 150) && gone === 0 && back === 1 && rows1.join('|').includes('Hide Fill') && rows1.join('|').includes('~Delete Fill'), 'GEN the eye hides the layer (the Original shows), delete removes it, Undo restores it ' + JSON.stringify({ off, gone, back, rows1 }))

  // Kept with the picture (with the project since lane img-persist), like masks and sliders.
  await settle(() => Object.values(window.__keptDev() || {}).some(v => v && v.dev && Array.isArray(v.dev.layers) && v.dev.layers.length === 1), null)
  const kept = await PL.page.evaluate(() => Object.values(window.__keptDev() || {}).map(v => v && v.dev && v.dev.layers ? v.dev.layers.map(l => [l.op, l.variant, l.variants]) : null))
  PL.step(JSON.stringify(kept).includes('[["fill",1,2]]'), 'GEN the layer is saved with the picture (edit id, variant 2 of 2) ' + JSON.stringify(kept))

  // Agent: the state lists the layer; generate_edit starts a Remove; set_edit_layer deletes it.
  // The bridge publishes the state after the render; wait for it instead of reading it early.
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 }, null, 5000)
  const st = await gen()
  const nA1 = await PL.page.evaluate(() => window.__fake.edit.calls.length)
  const a1 = await agent('generate_edit', { operation: 'remove', variants: 1 })
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 2 && g.layers[1].ready && !g.job }, null, 12000)
  const st2 = await gen()
  const a2 = await agent('set_edit_layer', { layer: st2 && st2.layers[1] ? st2.layers[1].id : 0, delete: true }); await PL.page.waitForTimeout(300)
  const st3 = await gen()
  // Model: Qwen-Image Edit is the default; the artist (and the agent) can pick FLUX.3 Klein. The
  // request names the family, the layer remembers it, the state reports it.
  const mdl_m0 = await PL.page.evaluate(s => { const sel = document.querySelector(s + '[data-testid="fw-gen-model"] select'); return sel ? { value: sel.value, opts: [...sel.options].map(o => o.textContent).join() } : null }, IM)
  const mdl_nCalls = await PL.page.evaluate(() => window.__fake.edit.calls.length)
  const mdl_a7 = await agent('generate_edit', { operation: 'remove', variants: 1, model: 'flux3-klein' })
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 2 && g.layers[1].ready && !g.job }, null, 12000)
  const mdl_st4 = await gen()
  const mdl_fam7 = await PL.page.evaluate(n => { const c = window.__fake.edit.calls[n]; return c && c.model ? c.model.family : null }, mdl_nCalls)
  const mdl_tip7 = await PL.page.evaluate(s => { const n = [...document.querySelectorAll(s + '[data-testid="fw-gen-layer"] .fw-gen-name')]; return n.length ? n[0].title : '' }, IM)
  const mdl_a8 = await agent('set_edit_layer', { layer: mdl_st4 && mdl_st4.layers[1] ? mdl_st4.layers[1].id : 0, delete: true }); await PL.page.waitForTimeout(300)
  await PL.page.selectOption(q('[data-testid="fw-gen-model"] select'), 'flux3-klein')
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.model === 'flux3-klein' }, null, 5000)
  const mdl_st5 = await gen()
  await PL.page.selectOption(q('[data-testid="fw-gen-model"] select'), 'qwen-image-2.1'); await PL.page.waitForTimeout(150)
  PL.step(mdl_m0 && mdl_m0.value === 'qwen-image-2.1' && mdl_m0.opts === 'Qwen-Image Edit,FLUX.3 Klein' && mdl_a7 && mdl_a7.ok && mdl_fam7 === 'flux3-klein' && mdl_st4 && mdl_st4.layers[1] && mdl_st4.layers[1].model === 'flux3-klein' && mdl_st4.layers[0].model === 'qwen-image-2.1'
    && mdl_tip7.startsWith('FLUX.3 Klein') && mdl_a8 && mdl_a8.ok && mdl_st5 && mdl_st5.model === 'flux3-klein',
    'GEN Model: Qwen-Image Edit by default, FLUX.3 Klein selectable; generate_edit model sends model.family, the layer and the state name the model ' + JSON.stringify({ m0: mdl_m0, a7: mdl_a7, fam7: mdl_fam7, layers: mdl_st4 && mdl_st4.layers.map(l => l.model), mdl_tip7, mdl_st5: mdl_st5 && mdl_st5.model }))
  PL.step(st && st.layers.length === 1 && st.layers[0].operation === 'fill' && st.layers[0].variant === 1 && a1 && a1.ok && st2 && st2.layers.length === 2 && st2.layers[1].operation === 'remove' && a2 && a2.ok && st3 && st3.layers.length === 1, 'GEN agent: state.develop.generative lists the layers, generate_edit starts a Remove (a second layer), set_edit_layer deletes it ' + JSON.stringify({ st, a1, st2: st2 && st2.layers.map(l => l.operation), a2, st3: st3 && st3.layers.length }))

  // w45-s9 item 1: the agent's edit names its bridge action on the submit (the backend notes its variants as Hermes'
  // against the tool's grant); the artist's clicks on Generate send none.
  const brA1 = await PL.page.evaluate(n => { const c = window.__fake.edit.calls, B = window.__fake.bridge, id = c[n] && c[n].bridge_action_id; return { id: id || null, acked: Boolean(id && B.acks[id] && B.acks[id].ok && B.acks[id].applied && B.acks[id].applied.operation === 'remove'), clicks: c.slice(0, n).map(x => x.bridge_action_id || null) } }, nA1)
  PL.step(/^act_[0-9a-f]{32}$/.test(brA1.id || '') && brA1.acked && brA1.clicks.length > 0 && brA1.clicks.every(x => x === null),
    'GEN agent generate_edit: its /image/edit submit names the agent\'s action; the artist\'s Generate clicks send none ' + JSON.stringify(brA1))

  // The engine off: the failure is shown in words, nothing is added.
  await PL.page.evaluate(() => { window.__fake.edit.mode = 'down' })
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); return j && j.dataset.state === 'failed' }, IM)
  const fail = await PL.page.evaluate(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'), t = j && j.querySelector('[data-testid="fw-gen-job-text"]'); return { text: t ? t.textContent : '', role: j ? j.getAttribute('role') : '', n: document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length } }, IM)
  await PL.page.evaluate(() => { window.__fake.edit.mode = 'ok' })
  await PL.page.click(q('[data-testid="fw-gen-job-close"]')).catch(() => {})
  PL.step(fail.text === 'Image engine off' && fail.role === 'alert' && fail.n === 1, 'GEN the engine off: an alert in words, no layer added ' + JSON.stringify(fail))

  // A missing node: the reason names its package and runs past 300 characters (the box edit 303). The job line shows it
  // whole; the agent's copy in the bridge snapshot is cut at the bridge's 240, never the whole snapshot refused.
  const missing = 'ComfyUI 0.48.0 has no node NKDKleinPostsampling, NKDKleinPresampling: the node package ComfyUI-NKD-Klein-Tools '
    + '(https://github.com/Nekodificador/ComfyUI-NKD-Klein-Tools, commit a9cc507) brings them; ComfyUI loads node packages from '
    + 'the custom_nodes folder on the computer it runs on, only when it starts'
  await PL.page.evaluate(m => { window.__fake.edit.mode = 'missing'; window.__fake.edit.missing = m }, missing)
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); return j && j.dataset.state === 'failed' }, IM)
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return Boolean(g && g.job && g.job.state === 'failed' && /NKDKleinPostsampling/.test(g.job.text)) }, null, 9000)
  const miss = await PL.page.evaluate(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'), t = j && j.querySelector('[data-testid="fw-gen-job-text"]'), g = (window.__fake.bridge.state.develop || {}).generative
    return { text: t ? t.textContent : '', role: j ? j.getAttribute('role') : '', n: document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, bridged: g && g.job ? g.job.text : null } }, IM)
  await PL.page.evaluate(() => { window.__fake.edit.mode = 'ok' })
  await PL.page.click(q('[data-testid="fw-gen-job-close"]')).catch(() => {})
  PL.step(miss.text === missing && miss.role === 'alert' && miss.n === 1 && miss.bridged === missing.slice(0, 240),
    'GEN a missing node: the job line shows the whole reason (303 characters), the bridge carries its first 240 ' + JSON.stringify({ ...miss, text: miss.text.length, bridged: miss.bridged && miss.bridged.length }))

  // w29-fix2 (P1 IMG-221; the owner 3/3 on Install 133: a 2912 px Sky restyle whose result fetch timed out left the job a
  // dead "failed" and the layer never ready). A result still building (202 result_building) is asked for again without
  // a failure; a fetch that fails shows Retry, which fetches again and the layer becomes ready. Lightroom/Photoshop show
  // a slow render when it is there and offer to try again, never a dead layer.
  {
    await PL.page.evaluate(() => { window.__fake.edit.resultBuilding = 2 })
    const r0 = await PL.page.evaluate(() => window.__fake.edit.results)
    await PL.page.click(q('[data-testid="fw-gen-run"]'))
    await settle(([s, n0]) => document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length > n0 && document.querySelector(s + '[data-testid="fw-gen-layer"]').dataset.ready === 'true' && !document.querySelector(s + '[data-testid="fw-gen-job"]'),
      [IM, await PL.page.evaluate(s => document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, IM)], 15000)
    const built = await PL.page.evaluate(([s, r0]) => ({ asks: window.__fake.edit.results - r0, job: Boolean(document.querySelector(s + '[data-testid="fw-gen-job"]')),
      ready: (document.querySelector(s + '[data-testid="fw-gen-layer"]') || { dataset: {} }).dataset.ready }), [IM, r0])
    PL.step(built.asks >= 3 && !built.job && built.ready === 'true', 'GEN IMG-221: a result still building (202 result_building twice) is asked for again and lands, no failure shown ' + JSON.stringify(built))
    await PL.page.evaluate(() => { window.__fake.edit.resultFail = 1 })
    const n1 = await PL.page.evaluate(s => document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, IM)
    await PL.page.click(q('[data-testid="fw-gen-run"]'))
    await settle(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); return j && j.dataset.state === 'failed' }, IM, 15000)
    const failed = await PL.page.evaluate(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); const b = j && j.querySelector('[data-testid="fw-gen-job-refetch"]')
      return { state: j && j.dataset.state, retry: b ? { text: b.textContent, h: Math.round(b.getBoundingClientRect().height) } : null, layers: document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length } }, IM)
    // Changed by w30-fix3 item 3 (the step was flaky: the Retry button re-rendered under the click): the failed row holds
    // still until Retry (same node across 30 animation frames), Retry stays the SAME node, disabled, until the result lands.
    const still = failed.retry ? await PL.page.evaluate(s => new Promise(done => { const b0 = document.querySelector(s + '[data-testid="fw-gen-job-refetch"]'); let n = 0; const tick = () => { const b = document.querySelector(s + '[data-testid="fw-gen-job-refetch"]'); if (b !== b0) return done(false); if (++n >= 30) return done(true); requestAnimationFrame(tick) }; tick() }), IM) : false
    const stable = failed.retry ? await PL.page.evaluate(s => new Promise(done => {
      const b0 = document.querySelector(s + '[data-testid="fw-gen-job-refetch"]'); const seen = []
      b0.click()
      const tick = () => { const b = document.querySelector(s + '[data-testid="fw-gen-job-refetch"]'); const j = document.querySelector(s + '[data-testid="fw-gen-job"]')
        if (!j) return done({ same: seen.every(x => x.same), disabled: seen.length > 0 && seen.every(x => x.disabled), frames: seen.length })
        seen.push({ same: b === b0, disabled: Boolean(b && b.disabled) }); if (seen.length > 900) return done({ same: false, disabled: false, frames: seen.length }); requestAnimationFrame(tick) }
      requestAnimationFrame(tick) }), IM) : null
    await settle(s => { const l = document.querySelector(s + '[data-testid="fw-gen-layer"]'); return l && l.dataset.ready === 'true' && !document.querySelector(s + '[data-testid="fw-gen-job"]') }, IM, 15000)
    const after = await PL.page.evaluate(s => ({ job: Boolean(document.querySelector(s + '[data-testid="fw-gen-job"]')), n: document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, ready: (document.querySelector(s + '[data-testid="fw-gen-layer"]') || { dataset: {} }).dataset.ready }), IM)
    PL.step(failed.state === 'failed' && failed.retry && failed.retry.text === 'Retry' && failed.retry.h >= 24 && failed.layers === n1 + 1 && still && stable && stable.same && stable.disabled && !after.job && after.n === n1 + 1 && after.ready === 'true',
      'GEN IMG-221: a result fetch that fails keeps the layer and offers Retry (one node, still before the click, disabled while the fetch settles); Retry fetches again and the layer is ready ' + JSON.stringify({ failed, still, stable, after }))
    await PL.shot('w29-fix2-img221-retry')
    // leave the panel as the later steps expect it: the two layers this step added go again (newest first in the list)
    for (let i = 0; i < 2; i++) { const n = await PL.page.evaluate(s => document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, IM); await PL.page.click(q('[data-testid="fw-gen-layer"] [data-testid="fw-gen-layer-delete"]')); await settle(([s, n]) => document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length === n - 1, [IM, n]) }
  }


  // Area = a mask (Replace background: Photoshop's Select Subject > Inverse > Generative Fill in one step).
  // A radial mask (60 px around the centre) drives the edit with no selection at all; the request's
  // mask PNG is that mask (white inside, black outside), the layer says where it went.
  await agent('set_edit_layer', { layer: st3 && st3.layers[0] ? st3.layers[0].id : 1, delete: true })
  await PL.page.click(q('[data-testid="fw-sel-none"]')).catch(() => {}); await PL.page.waitForTimeout(100)
  const am = await agent('set_develop_masks', { masks: [{ name: 'Round', components: [{ kind: 'radial', c: [0.5, 0.5], rx: 0.1, ry: 0.1, angle: 0, feather: 0 }] }] })
  await PL.page.waitForTimeout(300)
  const areaOpts = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fw-gen-area"] option')].map(o => o.textContent), IM)
  const noSel = await PL.page.evaluate(s => document.querySelector(s + '[data-testid="fw-gen-run"]').title, IM)
  await PL.page.selectOption(q('[data-testid="fw-gen-area"] select'), { label: 'Round' }); await PL.page.waitForTimeout(150)
  await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a beach at dusk')
  const n0 = await PL.page.evaluate(() => window.__fake.edit.calls.length)
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const maskPx = await PL.page.evaluate(async n0 => {
    const c = window.__fake.edit.calls[n0]; if (!c) return null
    const img = new Image(); img.src = 'data:image/png;base64,' + c.mask.png_b64; await img.decode()
    const k = document.createElement('canvas'); k.width = img.width; k.height = img.height; const g = k.getContext('2d'); g.drawImage(img, 0, 0)
    const at = (x, y) => g.getImageData(x, y, 1, 1).data[0]
    return { w: img.width, h: img.height, mid: at(300, 200), rim: at(350, 200), out: at(380, 200), corner: at(20, 20), bad: window.__fake.edit.bad.length }
  }, n0)
  const st4 = await gen()
  const a3 = await agent('generate_edit', { operation: 'fill', prompt: 'snow', mask: 99 })
  PL.step(am && am.ok && areaOpts.join(',') === 'Selection,Round' && noSel === 'No area selected' && maskPx && maskPx.w === 600 && maskPx.mid === 255 && maskPx.rim === 255 && maskPx.out === 0 && maskPx.corner === 0 && maskPx.bad === 0
    && st4 && st4.area === 1 && st4.layers[0].area === 'Round' && a3 && !a3.ok,
    'GEN Area = a mask: the mask drives the edit with no selection (request PNG white inside the 60 px disc, black outside), the layer says "Round", state.develop.generative.area = mask id; generate_edit with an unknown mask is refused ' + JSON.stringify({ am: am && am.ok, areaOpts, noSel, maskPx, area: st4 && st4.area, layer: st4 && st4.layers[0], a3 }))
  await agent('set_edit_layer', { layer: st4 && st4.layers[0] ? st4.layers[0].id : 1, delete: true })
  await agent('set_develop_masks', { masks: [] })

  // Stop (P1b): a held edit with 2 variants; Stop cancels both running variants through the Create
  // cancel route, shows "Stopping…", and nothing is added (no variant finished) - no alert either.
  // The agent's stop_edit with nothing running is refused.
  await PL.page.evaluate(() => { window.__fake.edit.hold = true })
  await PL.page.click(q('[data-testid="fw-sel-all"]')); await PL.page.waitForTimeout(80)
  await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a red sweater')
  await PL.page.fill(q('[data-testid="fw-gen-variants"] input'), '2')
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(s => Boolean(document.querySelector(s + '[data-testid="fw-gen-job-stop"]')), IM)
  const stopBtn = await PL.page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fw-gen-job-stop"]'); return b ? { text: b.textContent, h: b.getBoundingClientRect().height } : null }, IM)
  // Live step pictures: one per running variant, its step from /image/preview/live, the picture drawn.
  await settle(s => { const f = [...document.querySelectorAll(s + '[data-testid="fw-gen-live"]')]; return f.length === 2 && f.every(x => x.dataset.step && x.querySelector('img') && x.querySelector('img').complete && x.querySelector('img').naturalWidth) }, IM)
  await PL.shot('gen-live')
  const lives = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fw-gen-live"]')].map(f => { const img = f.querySelector('img'), r = img ? img.getBoundingClientRect() : null
    let rgb = null; if (img && img.naturalWidth) { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'); g.drawImage(img, 0, 0); rgb = [...g.getImageData(300, 200, 1, 1).data].slice(0, 3) }
    return { step: f.dataset.step, cap: f.querySelector('figcaption').textContent, w: r ? Math.round(r.width) : 0, rgb } }), IM)
  PL.step(lives.length === 2 && lives[0].step === '5/12' && lives[1].step === '6/12' && lives[0].cap === '1 · 5/12' && lives[1].cap === '2 · 6/12' && lives.every(l => l.w >= 64) && lives[0].rgb && lives[0].rgb[0] > 150 && lives[1].rgb && lives[1].rgb[2] > 150,
    'GEN live: each running variant shows its step picture from /image/preview/live with "n · step/total" (picture drawn, at least 64 px) ' + JSON.stringify(lives))
  await PL.page.click(q('[data-testid="fw-gen-job-stop"]'))
  await settle(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); return j && j.dataset.state === 'stopping' }, IM, 3000)
  const stopping = await PL.page.evaluate(s => { const j = document.querySelector(s + '[data-testid="fw-gen-job"]'); return j ? j.textContent : null }, IM)
  await settle(s => !document.querySelector(s + '[data-testid="fw-gen-job"]'), IM, 12000)
  const after = await PL.page.evaluate(s => ({ job: Boolean(document.querySelector(s + '[data-testid="fw-gen-job"]')), layers: document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, cancels: (window.__fake.edit.cancelBodies || []).map(b => [b.kind, /^imgjob_[0-9a-f]{32}$/.test(b.image_producer_job_id), /^film_owner:/.test(b.owner_scope)]) }), IM)
  const idle = await agent('stop_edit', {})
  PL.step(stopBtn && stopBtn.text === 'Stop' && stopBtn.h >= 24 && stopping && stopping.includes('Stopping…') && !after.job && after.layers === 0 && after.cancels.length === 2 && after.cancels.every(c => c[0] === 'image_producer_cancel' && c[1] && c[2]) && idle && !idle.ok && idle.reason_code === 'image_edit_idle',
    'GEN Stop: a running edit shows Stop; it cancels each running variant (Create cancel route), shows "Stopping…", adds no layer and no alert; stop_edit with nothing running is refused ' + JSON.stringify({ stopBtn, stopping, after, idle: idle && idle.reason_code }))
  // Stop after one variant finished: the finished one stays and becomes the layer.
  await PL.page.evaluate(() => { window.__fake.edit.cancels.length = 0; window.__fake.edit.cancelBodies = [] })
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(s => Boolean(document.querySelector(s + '[data-testid="fw-gen-job-stop"]')), IM)
  // The fake: variant 2 finishes in the engine just as Stop arrives (its cancel answers 'published').
  await PL.page.evaluate(() => { const E = window.__fake.edit; const rec = Object.values(E.records).slice(-1)[0]; E.finished = rec && rec.jobs ? rec.jobs[1] : null })
  const a4 = await agent('stop_edit', {})
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const st5 = await gen()
  PL.step(a4 && a4.ok && st5 && st5.layers.length === 1 && st5.layers[0].variants === 2 && st5.layers[0].variant === 1, 'GEN agent stop_edit stops the running edit; a variant that finished stays and becomes the layer (variant 2 of 2 shown) ' + JSON.stringify({ a4: a4 && a4.ok, st5: st5 && st5.layers }))
  await agent('set_edit_layer', { layer: st5 && st5.layers[0] ? st5.layers[0].id : 1, delete: true })
  await PL.page.evaluate(() => { const E = window.__fake.edit; E.hold = false; E.finished = null })

  // Restyle (P2): with nothing selected the Area is the whole picture; the field asks for a style;
  // the request mask is white everywhere; the layer says Restyle. Other operations do not offer the
  // whole picture; the agent restyles with mask "all" and Fill with mask "all" is refused.
  await PL.page.click(q('[data-testid="fw-sel-none"]')).catch(() => {}); await PL.page.waitForTimeout(100)
  await PL.page.click(q('[data-testid="fw-gen-op"] button:nth-child(4)')); await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), ''); await PL.page.waitForTimeout(120)
  const r0 = await PL.page.evaluate(s => { const sel = document.querySelector(s + '[data-testid="fw-gen-area"] select'), lbl = document.querySelector(s + '[data-testid="fw-gen-prompt"]').closest('label').querySelector('.fw-lbl')
    return { area: sel.options[sel.selectedIndex].textContent, opts: [...sel.options].map(o => o.textContent).join(','), label: lbl.textContent, why: document.querySelector(s + '[data-testid="fw-gen-run"]').title } }, IM)
  await PL.page.fill(q('[data-testid="fw-gen-prompt"]'), 'a loose watercolour painting')
  await PL.page.fill(q('[data-testid="fw-gen-variants"] input'), '1')
  const nR = await PL.page.evaluate(() => window.__fake.edit.calls.length)
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const rMask = await PL.page.evaluate(async n0 => {
    const c = window.__fake.edit.calls[n0]; if (!c) return null
    const img = new Image(); img.src = 'data:image/png;base64,' + c.mask.png_b64; await img.decode()
    const k = document.createElement('canvas'); k.width = img.width; k.height = img.height; const g = k.getContext('2d'); g.drawImage(img, 0, 0)
    const d = g.getImageData(0, 0, img.width, img.height).data; let min = 255; for (let i = 0; i < d.length; i += 4) min = Math.min(min, d[i])
    return { op: c.operation, prompt: c.prompt, w: img.width, min, bad: window.__fake.edit.bad.length }
  }, nR)
  const st6 = await gen()
  const rName = await PL.page.evaluate(s => { const n = document.querySelector(s + '[data-testid="fw-gen-layer"] .fw-gen-name'); return n ? n.textContent : null }, IM)
  await agent('set_edit_layer', { layer: st6 && st6.layers[0] ? st6.layers[0].id : 1, delete: true })
  await PL.page.click(q('[data-testid="fw-gen-op"] button:nth-child(1)')); await PL.page.waitForTimeout(120)
  const fillOpts = await PL.page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fw-gen-area"] option')].map(o => o.textContent).join(','), IM)
  const a5 = await agent('generate_edit', { operation: 'fill', prompt: 'snow', mask: 'all' })
  const a6 = await agent('generate_edit', { operation: 'restyle', prompt: 'a black ink pen drawing', mask: 'all', variants: 1 })
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const st7 = await gen()
  PL.step(r0.area === 'Whole picture' && r0.opts.startsWith('Whole picture,Selection') && r0.label === 'Style' && r0.why === 'No style described'
    && rMask && rMask.op === 'restyle' && rMask.prompt === 'a loose watercolour painting' && rMask.w === 600 && rMask.min === 255 && rMask.bad === 0
    && st6 && st6.layers[0].operation === 'restyle' && st6.layers[0].area === 'Whole picture' && rName && rName.startsWith('Restyle')
    && fillOpts === 'Selection' && a5 && !a5.ok && a6 && a6.ok && st7 && st7.layers[0].operation === 'restyle',
    'GEN Restyle: no selection -> Area "Whole picture", field "Style"; the request mask is white everywhere; the layer is "Restyle"; Fill offers no whole picture and the agent\'s Fill with mask "all" is refused, its Restyle with mask "all" runs ' + JSON.stringify({ r0, rMask, layer: st6 && st6.layers[0], rName, fillOpts, a5: a5 && a5.ok, a6: a6 && a6.ok }))
  await agent('set_edit_layer', { layer: st7 && st7.layers[0] ? st7.layers[0].id : 1, delete: true })

  // Relight stage 1 (live light): a fake /image/geometry-job answers like routes/image/mask_1.py
  // (normals of a cylinder: x from -1 at the left edge to 1 at the right, OpenGL colours); the
  // subject mask job answers "nothing found" (the whole picture is lit as one).
  await PL.page.evaluate(() => {
    const S = window.__fake
    S.geo = { calls: [], masks: 0 }
    const nrm = () => { const c = document.createElement('canvas'); c.width = 600; c.height = 400; const g = c.getContext('2d'), im = g.createImageData(600, 400)
      for (let y = 0; y < 400; y++) for (let x = 0; x < 600; x++) { const nx = (x + 0.5) / 300 - 1, nz = Math.sqrt(Math.max(0, 1 - nx * nx)), i = (y * 600 + x) * 4; im.data[i] = Math.round((nx + 1) * 127.5); im.data[i + 1] = 128; im.data[i + 2] = Math.round((nz + 1) * 127.5); im.data[i + 3] = 255 }
      g.putImageData(im, 0, 0); return c.toDataURL('image/png').split(',')[1] }
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = (opts && opts.body) || {}
      if (url === '/image/geometry-job') { S.geo.calls.push(JSON.parse(JSON.stringify(b)))
        return { schema: 'studio.image-geometry-job/1', owner_scope: b.owner_scope, state: 'done', picture: { sha256: 'x', width: 600, height: 400 }, normals: { png_b64: nrm(), width: 600, height: 400, convention: 'opengl' } } }
      if (url === '/image/mask-job' && b.mode === 'background') { S.geo.masks += 1; return { schema: 'studio.image-mask-job/1', owner_scope: b.owner_scope, state: 'done', empty: true, picture: { sha256: 'x', width: 600, height: 400 }, request: { mode: 'background' } } }
      return prev(url, opts)
    }
  })
  // Relight (H.1d): the whole picture without a selection; Light and From picks (no free prompt
  // needed) make the request prompt "<tone> light coming <direction>[, extra]"; the layer says Relight.
  // The agent relights with mask "all" and its own words (refusing relight without words is the
  // backend bridge's job, tested in test_image_bridge; this fake bridge does not validate).
  await PL.page.click(q('[data-testid="fw-sel-none"]')).catch(() => {}); await PL.page.waitForTimeout(100)
  await PL.page.click(q('[data-testid="fw-gen-op"] button:nth-child(5)')); await PL.page.waitForTimeout(120)
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.light && g.light.shape === 'ready' }, null, 8000)
  const l0 = await PL.page.evaluate(s => { const sel = document.querySelector(s + '[data-testid="fw-gen-area"] select'), b = document.querySelector(s + '[data-testid="fw-gen-run"]')
    const opt = id => [...document.querySelectorAll(s + `[data-testid="${id}"] option`)].map(o => o.textContent).join(',')
    return { area: sel.options[sel.selectedIndex].textContent, tones: opt('fw-gen-light-tone'), dirs: opt('fw-gen-light-dir'), prompt: Boolean(document.querySelector(s + '[data-testid="fw-gen-prompt"]')),
      more: Boolean(document.querySelector(s + '[data-testid="fw-gen-light-more"]')), dis: b.disabled, why: b.title } }, IM)
  await PL.page.selectOption(q('[data-testid="fw-gen-light-tone"] select'), { label: 'Cool blue' })
  await PL.page.selectOption(q('[data-testid="fw-gen-light-dir"] select'), { label: 'Behind' })
  await PL.page.fill(q('[data-testid="fw-gen-light-more"]'), 'a thin rim on the hair')
  const nL = await PL.page.evaluate(() => window.__fake.edit.calls.length)
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const lCall = await PL.page.evaluate(n0 => { const c = window.__fake.edit.calls[n0]; return c ? { op: c.operation, prompt: c.prompt, bad: window.__fake.edit.bad.length } : null }, nL)
  const lSt1 = await gen()
  const lName = await PL.page.evaluate(s => { const n = document.querySelector(s + '[data-testid="fw-gen-layer"] .fw-gen-name'); return n ? n.textContent : null }, IM)
  await agent('set_edit_layer', { layer: lSt1 && lSt1.layers[0] ? lSt1.layers[0].id : 1, delete: true })
  const lA2 = await agent('generate_edit', { operation: 'relight', prompt: 'warm golden light coming from the left', mask: 'all', variants: 1 })
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const lSt2 = await gen()
  const lA2Call = await PL.page.evaluate(() => { const c = window.__fake.edit.calls[window.__fake.edit.calls.length - 1]; return c ? { op: c.operation, prompt: c.prompt } : null })
  PL.step(l0.area === 'Whole picture' && l0.tones === 'Warm golden,Neutral white,Cool blue,Soft daylight,Dim, moody' && l0.dirs === 'Left,Right,Front,Behind,Above,Below' && !l0.prompt && l0.more && l0.dis === false && l0.why === 'Generate (Ctrl+Enter)'
    && lCall && lCall.op === 'relight' && lCall.prompt === 'cool blue light coming from behind, a thin rim on the hair' && lCall.bad === 0
    && lSt1 && lSt1.layers[0].operation === 'relight' && lSt1.layers[0].area === 'Whole picture' && lName && lName.startsWith('Relight')
    && lA2 && lA2.ok && lSt2 && lSt2.layers[0].operation === 'relight' && lA2Call && lA2Call.op === 'relight' && lA2Call.prompt === 'warm golden light coming from the left',
    'GEN Relight: no selection -> Area "Whole picture"; Light/From picks, no prompt field; the request prompt is "cool blue light coming from behind, a thin rim on the hair"; the layer is "Relight"; the agent relights with mask "all" and its own words (the backend bridge refuses relight without words: test_image_bridge) ' + JSON.stringify({ l0, lCall, layer: lSt1 && lSt1.layers[0], lName, lA2, lA2Call }))
  await agent('set_edit_layer', { layer: lSt2 && lSt2.layers[0] ? lSt2.layers[0].id : 1, delete: true })

  // ---- Relight stage 1: the live light on the picture's shape (NKD / Photoshop live preview) ----
  // The shape is read once (one geometry job, one subject job); From Left lights the left of the
  // cylinder and darkens the right, the agent's set_edit_light turns it; every control resets;
  // Generate sends the lit picture as base (sha256 of the bytes); Live off: the Original, no base.
  const lw = fn => settle(f => { const g = (window.__fake.bridge.state.develop || {}).generative; return Boolean(g && g.light && new Function('l', 'return ' + f)(g.light)) }, fn.toString().replace(/^l\s*=>\s*/, ''), 4000)
  const lum = async (x, y) => { const p = await px(x, y); return p.dev ? Math.round((p.dev[0] + p.dev[1] + p.dev[2]) / 3) : null }
  await PL.page.selectOption(q('[data-testid="fw-gen-light-tone"] select'), { label: 'Neutral white' })
  await PL.page.selectOption(q('[data-testid="fw-gen-light-dir"] select'), { label: 'Left' })
  await PL.page.fill(q('[data-testid="fw-gen-light-more"]'), '')
  await PL.page.waitForTimeout(300)
  const s0 = await PL.page.evaluate(s => ({ pad: Boolean(document.querySelector(s + '[data-testid="fw-gen-light-pad"]')), sliders: ['strength', 'softness', 'contrast', 'fill'].every(id => document.querySelector(s + `[data-testid="fw-gen-light-${id}"]`)),
    status: Boolean(document.querySelector(s + '[data-testid="fw-gen-light-shape"]')), geo: window.__fake.geo.calls.length, masks: window.__fake.geo.masks, body: window.__fake.geo.calls[0] || null }), IM)
  // run 193 (owner): the selects publish to the bridge after a render; wait for Left + Neutral white before reading it
  // (6 parallel jobs read the previous 'from behind / cool blue' state; solo it passed by timing).
  await lw(l => l.from === 'from the left' && l.tone === 'neutral white')
  const sL = await gen()
  await PL.shot('gen-relight-live')
  // The panel fits its column: no control of the Generative section reaches past the section's right edge.
  const fit = await PL.page.evaluate(s => { const sec = document.querySelector(s + '[data-testid="fw-gen"]'); if (!sec) return null; const r = sec.getBoundingClientRect()
    const over = [...sec.querySelectorAll('*')].map(e => ({ e, b: e.getBoundingClientRect() })).filter(x => x.b.width && x.b.right > r.right + 0.5).map(x => (x.e.dataset.testid || x.e.className || x.e.tagName).toString().slice(0, 40) + ':' + Math.round(x.b.right - r.right)).slice(0, 8)
    return { right: Math.round(r.right), vw: innerWidth, sw: sec.scrollWidth, cw: sec.clientWidth, over } }, IM)
  // The dot sits on the disc's rim when the light is at the side (From Left: x = -0.94).
  const dot = await PL.page.evaluate(s => { const p = document.querySelector(s + '[data-testid="fw-gen-light-pad"]'), d = p && p.firstElementChild; if (!d) return null; const a = p.getBoundingClientRect(), b = d.getBoundingClientRect()
    const r = (a.width - 12) / 2, cx = b.left + b.width / 2 - (a.left + a.width / 2), cy = b.top + b.height / 2 - (a.top + a.height / 2); return { r, dist: Math.round(Math.hypot(cx, cy) * 10) / 10, inside: b.left >= a.left && b.right <= a.right } }, IM)
  PL.step(fit && fit.over.length === 0 && fit.right <= fit.vw && dot && dot.inside && Math.abs(dot.dist - dot.r * 0.944) <= 1.5, 'GEN Relight panel fits its column (nothing past the section edge); the pad\'s dot stays inside, on the disc ' + JSON.stringify({ fit, dot }))
  const left1 = await lum(60, 200), right1 = await lum(540, 200)
  const aR = await agent('set_edit_light', { from: 'from the right' })
  await PL.page.waitForTimeout(300)
  const left2 = await lum(60, 200), right2 = await lum(540, 200), sR = await gen()
  PL.step(s0.pad && s0.sliders && !s0.status && s0.geo === 1 && s0.masks === 1 && s0.body && s0.body.schema === 'studio.image-geometry-job/1' && /^imgjob_/.test((s0.body.picture || {}).image_producer_job_id || '')
    && sL && sL.operation === 'relight' && sL.light && sL.light.shape === 'ready' && sL.light.from === 'from the left' && sL.light.tone === 'neutral white'
    && left1 !== null && right1 !== null && left1 - right1 >= 25 && aR && aR.ok && right2 - left2 >= 25 && sR.light.from === 'from the right',
    'GEN Relight live: the shape is read once (one geometry job, one subject job); Left lights the left of the shape and darkens the right, the agent\'s set_edit_light "from the right" turns it ' + JSON.stringify({ s0: { ...s0, body: undefined }, left1, right1, left2, right2, light: sR && sR.light }))

  // The pad: dragging to the left edge puts the light on the left; arrow keys nudge it.
  const pb = await PL.page.locator(q('[data-testid="fw-gen-light-pad"]')).boundingBox()
  await PL.page.mouse.move(pb.x + pb.width * 0.5, pb.y + pb.height * 0.5); await PL.page.mouse.down()
  await PL.page.mouse.move(pb.x + pb.width * 0.06, pb.y + pb.height * 0.5, { steps: 4 }); await PL.page.mouse.up()
  await lw(l => l.x < -0.8 && Math.abs(l.y) < 0.02)
  const sP = await gen(), leftP = await lum(60, 200), rightP = await lum(540, 200)
  await PL.page.focus(q('[data-testid="fw-gen-light-pad"]')); await PL.page.keyboard.press('ArrowUp'); await lw(l => l.y > 0.05)
  const sK = await gen()
  const pr = await PL.page.evaluate(s => { const d = document.querySelector(s + '[data-testid="fw-gen-light-pad"]'), r = d.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) } }, IM)
  PL.step(sP.light.from === 'from the left' && sP.light.x < -0.8 && leftP - rightP >= 25 && sK.light.y > sP.light.y + 0.05 && pr.w >= 24 && pr.h >= 24,
    'GEN Relight pad: a drag to the left edge puts the light on the left (the picture follows), ArrowUp raises it ' + JSON.stringify({ p: sP.light, k: sK.light, leftP, rightP, pr }))

  // Every control has its reset: Strength moved -> its reset shows -> click -> back to 1; the pad's reset -> Left.
  await agent('set_edit_light', { strength: 1.6 }); await lw(l => l.strength === 1.6)
  const rs0 = await PL.page.evaluate(s => { const r = document.querySelector(s + '[data-testid="fw-gen-light-strength-reset"]'); return r ? { hidden: r.getAttribute('aria-hidden'), tab: r.tabIndex } : null }, IM)
  await PL.page.click(q('[data-testid="fw-gen-light-strength-reset"]'))
  await PL.page.click(q('[data-testid="fw-gen-light-pad-reset"]'))
  await lw(l => l.strength === 1 && Math.abs(l.y) < 0.01)
  const sZ = await gen()
  const resets = await PL.page.evaluate(s => ['tone', 'dir', 'pad', 'strength', 'softness', 'contrast', 'fill'].map(id => Boolean(document.querySelector(s + `[data-testid="fw-gen-light-${id}-reset"]`))), IM)
  PL.step(rs0 && rs0.hidden === null && rs0.tab === 0 && sZ.light.strength === 1 && sZ.light.from === 'from the left' && Math.abs(sZ.light.y) < 0.01 && resets.every(Boolean),
    'GEN Relight resets: each of Light, From, Direction, Strength, Softness, Contrast, Fill has its reset; Strength 1.6 -> reset -> 1, the pad -> Left ' + JSON.stringify({ rs0, light: sZ.light, resets }))

  // Generate renders from the live light: base = the lit picture (PNG, its sha256), left brighter.
  const nB = await PL.page.evaluate(() => window.__fake.edit.calls.length)
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const bCall = await PL.page.evaluate(async n0 => { const c = window.__fake.edit.calls[n0]; if (!c) return null
    const out = { prompt: c.prompt, base: Boolean(c.base), bad: window.__fake.edit.bad.length }
    if (c.base) { out.sha = (await window.__nodeSha256(c.base.png_b64)) === c.base.sha256
      const img = new Image(); img.src = 'data:image/png;base64,' + c.base.png_b64; await img.decode()
      const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight; const g = cv.getContext('2d'); g.drawImage(img, 0, 0)
      const at = (x, y) => { const d = g.getImageData(x, y, 1, 1).data; return Math.round((d[0] + d[1] + d[2]) / 3) }
      out.w = cv.width; out.h = cv.height; out.left = at(60, 200); out.right = at(540, 200) }
    return out }, nB)
  const sG = await gen()
  await agent('set_edit_layer', { layer: sG && sG.layers[0] ? sG.layers[0].id : 1, delete: true })
  PL.step(bCall && bCall.base && bCall.sha && bCall.w === 600 && bCall.h === 400 && bCall.left - bCall.right >= 25 && bCall.prompt === 'neutral white light coming from the left' && bCall.bad === 0,
    'GEN Relight Generate sends the lit picture as base (600 x 400 PNG, sha256 of its bytes, left brighter) with the words of the light ' + JSON.stringify(bCall))

  // Live off: develop shows the Original again (grey 119 both sides), Generate sends words only.
  await PL.page.click(q('[data-testid="fw-gen-light-live"]')); await lw(l => l.live === false); await PL.page.waitForTimeout(150)
  const offL = await px(60, 200), offR = await px(540, 200), sO = await gen()
  const pad0 = await PL.page.evaluate(s => Boolean(document.querySelector(s + '[data-testid="fw-gen-light-pad"]')), IM)
  const nO = await PL.page.evaluate(() => window.__fake.edit.calls.length)
  await PL.page.click(q('[data-testid="fw-gen-run"]'))
  await settle(() => { const g = (window.__fake.bridge.state.develop || {}).generative; return g && g.layers.length === 1 && g.layers[0].ready && !g.job }, null, 12000)
  const oCall = await PL.page.evaluate(n0 => { const c = window.__fake.edit.calls[n0]; return c ? { base: 'base' in c, prompt: c.prompt } : null }, nO)
  const sO2 = await gen()
  await agent('set_edit_layer', { layer: sO2 && sO2.layers[0] ? sO2.layers[0].id : 1, delete: true })
  await agent('set_edit_light', { live: true })
  const geoN = await PL.page.evaluate(() => window.__fake.geo.calls.length)
  PL.step(sO.light.live === false && !pad0 && offL.on === 'false' && offR.on === 'false' && oCall && oCall.base === false && oCall.prompt === 'neutral white light coming from the left' && geoN === 1,
    'GEN Relight Live off: develop draws nothing (the Original shows again), no pad, Generate sends words only; the shape was read once in all ' + JSON.stringify({ offL, offR, oCall, geoN }))

  // ---- Accept as version: the picture as Edit shows it -> /image/compose (flattened PNG, exact pixels)
  // -> keep -> it opens in Edit as a new Original with no layers. A fake answers like routes/image/edit_1.py.
  await PL.page.evaluate(() => {
    const S = window.__fake
    S.compose = { calls: [], mode: 'ok' }
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      if (url !== '/image/compose') return prev(url, opts)
      const b = opts.body || {}, C = S.compose
      const sha = await window.__nodeSha256(b.png_b64)
      C.calls.push({ kind: b.kind, source: b.source, sha_ok: sha === b.sha256, schema: b.schema, op: b.operation_id, recipe: b.recipe, png_b64: b.png_b64 })
      if (C.mode === 'down') { const e = new Error('503: {"error":{"code":"comfyui_unreachable","message":"The image engine is unreachable"}}'); e.statusCode = 503; throw e }
      const id = 'imgjob_c' + Array.from(crypto.getRandomValues(new Uint8Array(15)), x => x.toString(16).padStart(2, '0')).join('')
      // The composed picture becomes a run of the fake: picture and keep answer for it.
      S.runs[id] = { prompt: 'a red apple on grey', seed: 1, render_spec: null, polls: 9, hue: 0 }
      S.composed = S.composed || {}; S.composed[id] = b.png_b64
      return { schema: 'studio.image-compose-operation/1', kind: 'image_compose_status', owner_scope: b.owner_scope, operation_id: b.operation_id, image_producer_job_id: id, state: 'published', source: b.source, compose_kind: b.kind, width: 0, height: 0, picture_sha256: b.sha256, error: null }
    }
    const prevPic = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url === '/projects/image-producer/picture' && S.composed && S.composed[b.image_producer_job_id]) { const d = S.composed[b.image_producer_job_id]; const img = new Image(); img.src = 'data:image/png;base64,' + d; await img.decode(); return { mime_type: 'image/png', width: img.naturalWidth, height: img.naturalHeight, data_base64: d } }
      return prevPic(url, opts)
    }
  })
  const acc = () => PL.page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fw-accept-run"]'); const j = document.querySelector(s + '[data-testid="fw-accept-job"]'); return b ? { dis: b.disabled, why: b.title, job: j ? j.dataset.state : null, text: j ? j.textContent : '' } : null }, IM)
  await PL.page.click(q('[data-testid="fw-emode-adjust"]')); await PL.page.waitForTimeout(150)
  await PL.page.click(q('[data-testid="fw-dock-tab-layers"]')).catch(() => {}) // w4-image: a module click shows Properties; Layers after it
  const ac0 = await acc()
  PL.step(ac0 && ac0.dis && ac0.why === 'Nothing to accept', 'ACCEPT Layers offers Accept as version; with nothing changed it waits ' + JSON.stringify(ac0))
  // Crop the right half and brighten it: the accepted picture is 300 x 400 and graded.
  await agent('set_edit_crop', { crop: { x: 0.5, y: 0, w: 0.5, h: 1 } })
  await agent('set_develop', { light: { exposure: 1 } }); await PL.page.waitForTimeout(500)
  const want = await px(560, 300)
  const ac1 = await acc()
  await PL.page.click(q('[data-testid="fw-accept-run"]'))
  await settle(s => { const j = document.querySelector(s + '[data-testid="fw-accept-job"]'); return !j && document.querySelector(s + '[data-testid="fw-layer-original"]') && document.querySelector(s + '[data-testid="fw-layer-original"] .fw-faint').textContent.startsWith('300 × 400') }, IM, 10000)
  const sent = await PL.page.evaluate(async () => {
    const c = window.__fake.compose.calls[0]; if (!c) return null
    const img = new Image(); img.src = 'data:image/png;base64,' + c.png_b64; await img.decode()
    const k = document.createElement('canvas'); k.width = img.naturalWidth; k.height = img.naturalHeight; const g = k.getContext('2d'); g.drawImage(img, 0, 0)
    return { kind: c.kind, sha_ok: c.sha_ok, schema: c.schema, op: /^imgop_[0-9a-f]{32}$/.test(c.op), src: c.source, w: img.naturalWidth, h: img.naturalHeight, at: [...g.getImageData(260, 300, 1, 1).data].slice(0, 3), recipe: c.recipe, keeps: window.__fake.keeps.slice(-1).map(k => k.name) }
  })
  const accAfter = await PL.page.evaluate(s => ({ mode: (document.querySelector(s + '[data-ws="edit"]') || {}).getAttribute ? document.querySelector(s + '[data-ws="edit"]').getAttribute('aria-selected') : null, layers: document.querySelectorAll(s + '[data-testid="fw-gen-layer"]').length, info: (document.querySelector(s + '[data-testid="fw-layer-original"] .fw-faint') || {}).textContent }), IM)
  await settle(() => { const d = window.__fake.bridge.state.develop || {}; return !d.crop && d.neutral === true }, null, 5000)
  const st8 = await PL.page.evaluate(() => (window.__fake.bridge.state.develop || {}))
  PL.step(ac1 && !ac1.dis && sent && sent.kind === 'accept' && sent.sha_ok && sent.schema === 'studio.image-compose-request/1' && sent.op && /^imgjob_/.test(sent.src.image_producer_job_id)
    && sent.w === 300 && sent.h === 400 && want.dev && sent.at.every((v, i) => Math.abs(v - want.dev[i]) <= 3) && sent.recipe.adjusted === true && sent.recipe.crop && sent.recipe.crop.w === 300
    && sent.keeps.length === 1 && accAfter.info && accAfter.info.startsWith('300 × 400') && accAfter.layers === 0 && !st8.crop && st8.neutral === true,
    'ACCEPT sends the picture as shown (crop 300 x 400, +1 EV: the sent pixel equals the shown one), sha256 checked, keeps it and opens it in Edit as the new Original with no adjustments ' + JSON.stringify({ ac1, sent: sent && { ...sent, at: sent.at }, want: want.dev, accAfter, crop: st8.crop || null, neutral: st8.neutral }))
  await PL.shot('accept-done')
  // The agent: accept_edit with nothing changed is refused; after a change it keeps the version under its name.
  const a7 = await agent('accept_edit', {})
  await agent('set_develop', { light: { exposure: -1 } }); await PL.page.waitForTimeout(400)
  const a8 = await agent('accept_edit', { name: 'Darker' })
  await settle(() => window.__fake.compose.calls.length === 2 && window.__fake.keeps.slice(-1)[0].name === 'Darker', null, 8000)
  const c2 = await PL.page.evaluate(() => ({ src: window.__fake.compose.calls[1] && window.__fake.compose.calls[1].source, kept: window.__fake.keeps.slice(-1)[0].name }))
  PL.step(a7 && !a7.ok && /Nothing to accept/.test(a7.message) && a8 && a8.ok && a8.applied.name === 'Darker' && /^imgrev_/.test(a8.applied.revision_id) && c2.kept === 'Darker' && c2.src && c2.src.revision_id,
    'ACCEPT agent: accept_edit refuses with nothing changed; after a change it keeps "Darker" from the kept picture (source names its revision) and answers job and revision ' + JSON.stringify({ a7, a8, c2 }))
  // Engine down: the error shows once, nothing is kept, OK dismisses it.
  await agent('set_develop', { light: { exposure: 0.5 } }); await PL.page.waitForTimeout(400)
  const keeps0 = await PL.page.evaluate(() => window.__fake.keeps.length)
  await PL.page.evaluate(() => { window.__fake.compose.mode = 'down' })
  await PL.page.click(q('[data-testid="fw-accept-run"]'))
  await settle(s => { const j = document.querySelector(s + '[data-testid="fw-accept-job"]'); return j && j.dataset.state === 'failed' }, IM)
  const accFail = await acc(), keeps1 = await PL.page.evaluate(() => window.__fake.keeps.length)
  await PL.page.click(q('[data-testid="fw-accept-close"]')).catch(() => {})
  const gone2 = await acc()
  await PL.page.evaluate(() => { window.__fake.compose.mode = 'ok' })
  PL.step(accFail && accFail.job === "failed" && /Image engine off/.test(accFail.text) && keeps1 === keeps0 && gone2 && gone2.job === null,
    'ACCEPT engine down: one alert, nothing kept, OK dismisses it ' + JSON.stringify({ accFail, keeps0, keeps1 }))
  await agent('reset_develop', {})

  // ---- Outpaint (Edit > Crop): the picture on a larger canvas. The request names no selection, only
  // options.canvas in pixels; each variant's composite is the whole larger picture; Accept as version
  // keeps the picked one (/image/compose kind expand) and it opens as the new Original.
  await PL.page.evaluate(() => {
    const S = window.__fake
    S.op = { calls: [], bad: [], results: 0 }
    const hex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => x.toString(16).padStart(2, '0')).join('')
    const solid = (rgb, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = `rgb(${rgb})`; g.fillRect(0, 0, w, h); return c.toDataURL('image/png').split(',')[1] }
    const prev = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url === '/image/edit' && opts.method === 'POST' && b.operation === 'outpaint') {
        S.op.calls.push(JSON.parse(JSON.stringify(b)))
        const c = (b.options || {}).canvas || {}
        const ok = b.schema === 'studio.image-edit-request/1' && /^imgop_[0-9a-f]{32}$/.test(b.operation_id || '') && !('mask' in b) && ['left', 'top', 'right', 'bottom'].every(k => Number.isInteger(c[k]) && c[k] >= 0) && Object.keys(c).length === 4
          && b.model && ['qwen-image-2.1', 'flux3-klein'].includes(b.model.family) && Number.isInteger(b.variants)
        if (!ok) { S.op.bad.push(b); const e = new Error('422: {"error":{"code":"invalid_edit_request","message":"Edit request is invalid"}}'); e.statusCode = 422; throw e }
        const rec = { id: 'imgedit_' + hex(16), op_id: b.operation_id, scope: b.owner_scope, operation: 'outpaint', n: b.variants, seed: b.seed, polls: 0, canvas: c }
        S.edit.records[rec.id] = rec
        rec.jobs = Array.from({ length: rec.n }, () => 'imgjob_' + hex(16))
        const vs = rec.jobs.map((id, i) => ({ variant_index: i, seed: rec.seed + i, image_producer_job_id: id, state: 'running', raw_state: 'running', result: 'pending' }))
        return { schema: 'studio.image-edit-operation/1', kind: 'image_edit_status', owner_scope: rec.scope, edit_id: rec.id, operation_id: rec.op_id, operation: 'outpaint', state: 'running', variants: vs }
      }
      if (url.startsWith('/image/edit/result')) {
        const u = new URL(url, 'http://x'), rec = S.edit.records[u.searchParams.get('edit')]
        if (rec && rec.operation === 'outpaint') {
          S.op.results += 1; S.op.composite = u.searchParams.get('composite')
          const v = Number(u.searchParams.get('variant')), c = rec.canvas, w = S.op.srcW + c.left + c.right, h = S.op.srcH + c.top + c.bottom
          return { schema: 'studio.image-edit-result/1', edit_id: rec.id, variant_index: v, operation: 'outpaint', patch: { mime: 'image/png', png_b64: solid('0,0,0', 8, 8), width: w, height: h }, placement: { x: 0, y: 0, w, h },
            canvas: { margins: [c.left, c.top, c.right, c.bottom], width: w, height: h, source: { x: c.left, y: c.top, w: S.op.srcW, h: S.op.srcH } }, composite: { mime: 'image/png', png_b64: solid(v === 0 ? '0,160,0' : '0,0,200', w, h) } }
        }
      }
      return prev(url, opts)
    }
  })
  const opSize = () => PL.page.evaluate(s => { const t = (document.querySelector(s + '[data-testid="fw-layer-original"] .fw-faint') || {}).textContent || ''; const m = t.match(/(\d+) × (\d+)/); return m ? [Number(m[1]), Number(m[2])] : null }, IM)
  const src0 = await opSize()
  await PL.page.evaluate(([w, h]) => { window.__fake.op.srcW = w; window.__fake.op.srcH = h }, src0 || [0, 0])
  await PL.page.click(q('[data-testid="fw-emode-crop"]')); await PL.page.waitForTimeout(200)
  const opUi = () => PL.page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fw-op-run"]'); const j = document.querySelector(s + '[data-testid="fw-op-job"]'); const r = document.querySelector(s + '[data-testid="fw-op-result"]')
    return { panel: Boolean(document.querySelector(s + '[data-testid="fw-op"]')), model: Boolean(document.querySelector(s + '[data-testid="fw-op-model"]')), dis: b ? b.disabled : null, why: b ? b.title : '', size: (document.querySelector(s + '[data-testid="fw-op-size"]') || {}).textContent || '', job: j ? j.dataset.state : null, result: r ? r.dataset.size : null, thumbs: document.querySelectorAll(s + '[data-testid="fw-op-variant"] img').length } }, IM)
  const o0 = await opUi()
  PL.step(src0 && o0.panel && o0.model && o0.dis === true && o0.why === 'Add canvas on at least one side' && o0.size === `${src0[0]} × ${src0[1]} px`,
    'OUTPAINT Crop shows Outpaint with the edit model; with no added canvas it waits ' + JSON.stringify({ src0, o0 }))
  const oBig = await agent('outpaint_edit', { right: src0[0] * 2 + 1 })
  await PL.page.fill(q('[data-testid="fw-op-right"] input'), '200'); await PL.page.keyboard.press('Tab')
  await PL.page.fill(q('[data-testid="fw-op-top"] input'), '40'); await PL.page.keyboard.press('Tab')
  await PL.page.fill(q('[data-testid="fw-op-variants"] input'), '2'); await PL.page.keyboard.press('Tab'); await PL.page.waitForTimeout(100)
  const o1 = await opUi()
  await PL.page.click(q('[data-testid="fw-op-run"]'))
  await settle(s => { const j = document.querySelector(s + '[data-testid="fw-op-job"]'); return j && j.dataset.state === 'running' }, IM)
  const o2 = await opUi()
  await settle(s => Boolean(document.querySelector(s + '[data-testid="fw-op-result"]')) && document.querySelectorAll(s + '[data-testid="fw-op-variant"] img').length === 2, IM, 12000)
  const o3 = await opUi()
  await settle(() => { const o = (window.__fake.bridge.state.develop || {}).outpaint; return o && o.result && !o.job }, null, 6000)
  const sentOp = await PL.page.evaluate(() => ({ call: window.__fake.op.calls[0] || null, bad: window.__fake.op.bad.length, composite: window.__fake.op.composite }))
  const stOp = await PL.page.evaluate(() => ((window.__fake.bridge.state.develop || {}).outpaint) || null)
  const W1 = src0[0] + 200, H1 = src0[1] + 40
  PL.step(oBig && !oBig.ok && /at most 2/.test(oBig.message) && o1.size === `${W1} × ${H1} px` && !o1.dis && o2.job === 'running' && o3.result === `${W1}x${H1}` && o3.thumbs === 2 && !o3.job
    && sentOp.call && sentOp.bad === 0 && sentOp.call.operation === 'outpaint' && !('mask' in sentOp.call) && sentOp.call.prompt === null && sentOp.call.variants === 2
    && JSON.stringify(sentOp.call.options.canvas) === JSON.stringify({ left: 0, top: 40, right: 200, bottom: 0 }) && sentOp.call.model.family === 'qwen-image-2.1' && sentOp.composite === '1'
    && stOp && JSON.stringify(stOp.margins) === '[0,40,200,0]' && stOp.result && stOp.result.width === W1 && stOp.result.variants.length === 2,
    'OUTPAINT a margin over 2 x the side is refused; right 200 + top 40 -> canvas size shown, the request has no selection, options.canvas in px, the default model; spinner, then 2 variants of the larger picture; the agent sees margins and result ' + JSON.stringify({ oBig: oBig && oBig.message, o1: o1.size, o2: o2.job, o3, call: sentOp.call && { ...sentOp.call, owner_scope: undefined }, stOp }))
  await PL.shot('outpaint-result')
  // Pick variant 2 and accept: the composed picture is that variant at canvas size; it opens as the new Original.
  const nCompose = await PL.page.evaluate(() => window.__fake.compose.calls.length)
  await PL.page.click(q('[data-testid="fw-op-variant"]:nth-child(2)'))
  await PL.page.click(q('[data-testid="fw-op-accept"]'))
  await settle(([s, w, h]) => { const t = (document.querySelector(s + '[data-testid="fw-layer-original"] .fw-faint') || {}).textContent || ''; return t.startsWith(`${w} × ${h}`) }, [IM, W1, H1], 10000)
  const keptOp = await PL.page.evaluate(async n => {
    const c = window.__fake.compose.calls[n]; if (!c) return null
    const img = new Image(); img.src = 'data:image/png;base64,' + c.png_b64; await img.decode()
    const k = document.createElement('canvas'); k.width = img.naturalWidth; k.height = img.naturalHeight; const g = k.getContext('2d'); g.drawImage(img, 0, 0)
    return { kind: c.kind, sha_ok: c.sha_ok, w: img.naturalWidth, h: img.naturalHeight, at: [...g.getImageData(5, 5, 1, 1).data].slice(0, 3), recipe: c.recipe }
  }, nCompose)
  const src1 = await opSize()
  PL.step(keptOp && keptOp.kind === 'expand' && keptOp.sha_ok && keptOp.w === W1 && keptOp.h === H1 && keptOp.at.join() === '0,0,200' && keptOp.recipe.outpaint && keptOp.recipe.outpaint.variant === 1
    && JSON.stringify(keptOp.recipe.outpaint.margins) === '[0,40,200,0]' && src1 && src1[0] === W1 && src1[1] === H1,
    'OUTPAINT Accept as version keeps the picked variant (kind expand, exact pixels, recipe names edit, variant and margins) and opens it as the new Original ' + JSON.stringify({ keptOp, src1 }))
  // The agent: outpaint_edit with no canvas is refused; with margins it runs; accept_outpaint keeps a named variant.
  await PL.page.evaluate(([w, h]) => { window.__fake.op.srcW = w; window.__fake.op.srcH = h }, src1 || [0, 0])
  await PL.page.click(q('[data-testid="fw-op-reset"]')).catch(() => {})
  await PL.page.waitForTimeout(100)
  const b1 = await agent('outpaint_edit', {})
  const b2 = await agent('outpaint_edit', { left: 100, prompt: 'more of the room', model: 'flux3-klein' })
  await settle(() => { const o = (window.__fake.bridge.state.develop || {}).outpaint; return o && o.result && !o.job }, null, 12000)
  const call2 = await PL.page.evaluate(() => window.__fake.op.calls.slice(-1)[0])
  // w45-s9 item 1: the agent's Outpaint names its bridge action on the submit; the artist's Outpaint click sends none.
  const brB2 = await PL.page.evaluate(() => { const c = window.__fake.op.calls, B = window.__fake.bridge, id = c.length ? c[c.length - 1].bridge_action_id : null; return { id: id || null, acked: Boolean(id && B.acks[id] && B.acks[id].ok && B.acks[id].applied && B.acks[id].applied.started === true), clicks: c.slice(0, -1).map(x => x.bridge_action_id || null) } })
  PL.step(/^act_[0-9a-f]{32}$/.test(brB2.id || '') && brB2.acked && brB2.clicks.length > 0 && brB2.clicks.every(x => x === null),
    'OUTPAINT agent outpaint_edit: its /image/edit submit names the agent\'s action; the artist\'s Outpaint click sends none ' + JSON.stringify(brB2))
  const b3 = await agent('accept_outpaint', { name: 'Wider' })
  await settle(() => window.__fake.keeps.slice(-1)[0] && window.__fake.keeps.slice(-1)[0].name === 'Wider', null, 8000)
  const src2 = await opSize()
  PL.step(b1 && !b1.ok && /at least one side/.test(b1.message) && b2 && b2.ok && b2.applied.width === src1[0] + 100 && call2 && call2.prompt === 'more of the room' && call2.model.family === 'flux3-klein' && call2.options.canvas.left === 100
    && b3 && b3.ok && b3.applied.name === 'Wider' && b3.applied.width === src1[0] + 100 && src2 && src2[0] === src1[0] + 100,
    'OUTPAINT agent: outpaint_edit without canvas is refused; left 100 with prompt and FLUX.3 Klein runs; accept_outpaint keeps "Wider" at the new size and opens it ' + JSON.stringify({ b1, b2, call2: call2 && { prompt: call2.prompt, model: call2.model, canvas: call2.options.canvas }, b3, src2 }))

  // Clean up for later sections: no layer, Adjust mode.
  await PL.page.click(q('[data-testid="fw-sel-none"]')).catch(() => {})
  await PL.page.click(q('[data-testid="fw-emode-adjust"]')).catch(() => {})
}
