'use strict'
// Film Suite page-live section Panel (lane panel; run alone with --only Panel).
// The Generate tab control panel: section anatomy, footer shadow, size, seed,
// two-column rows, styles and LoRA. Every step measures the DOM.
module.exports = PL => async () => {
  const IM = '[data-slot="image"] '
  const page = PL.page
  PL.frame = null; await page.setViewportSize({ width: 1600, height: 1000 })
  await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'image'; window.__storage['filmSuite.page.jobsOpen'] = false })
  PL.shootLive = false; PL.modelMode = 'ready'; PL.v2Mode = 'v2'; PL.liveMode = null
  await PL.install('full')
  await page.waitForSelector(IM + '[data-testid="fim-model"][data-source="catalog"]', { timeout: 8000 }).catch(() => {})
  await page.waitForTimeout(300)
  const at = 'PANEL'
  const q = s => IM + s
  // Agent path: the same bridge queue the backend fills; the ack is the pane's answer.
  const agent = (action, payload = {}) => page.evaluate(async ([action, payload]) => {
    const B = window.__fake.bridge
    const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
    const now = Date.now() / 1000
    // Like the agent: read the current revision; on a conflict (the pane moved on) read again and retry once.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const aid = attempt ? id.slice(0, -1) + (id.endsWith('f') ? 'e' : 'f') : id
      if (B.acks[aid]) throw Error('Panel action ID already has a receipt')
      const sent = B.revision
      B.pending.push({ schema: 'studio.image-ui-action/1', action_id: aid, window_id: B.window, action, payload, expected_revision: sent, context_key: B.state.context_key, created_at: now, expires_at: now + 30 })
      let ack = null
      for (let i = 0; i < 600 && !ack; i += 1) { ack = B.acks[aid] || null; if (!ack) await new Promise(r => setTimeout(r, 50)) }
      // Gate 121/122/130 (6 jobs): set_size {3:2, 2 MP} came back null once per few gates, never solo or 6x parallel.
      // Each attempt is logged so the next red names its cause (no ack vs two conflicts, and the revisions).
      ;(window.__agentLog = window.__agentLog || []).push({ action, attempt, sent, now: B.revision, ack: ack ? ack.reason_code || 'ok' : 'none', posts: B.posts })
      if (!ack || ack.reason_code !== 'image_state_conflict') return ack
      // The pane moved on (a finished run publishes its state a moment later under load): wait for the new revision, not for time.
      for (let i = 0; i < 200 && B.revision === sent; i += 1) await new Promise(r => setTimeout(r, 50))
    }
    return null
  }, [action, payload])
  await page.waitForFunction(() => window.__fake.bridge && window.__fake.bridge.window && window.__fake.bridge.state, null, { timeout: 8000 }).catch(() => {})

  // ---- E3 / item 1 / E4 / D1 / item 16: one section anatomy ----
  const anatomy = () => page.evaluate(s => {
    const body = document.querySelector(s + '[data-testid="image-workbench-body"]')
    const secs = [...body.querySelectorAll(':scope > .fw-sec')]
    return secs.map(sec => {
      const h = sec.querySelector(':scope > .fw-sec-h, :scope > .fw-sec-hw > .fw-sec-h'), ch = h && h.querySelector('.fw-sec-chev'), act = sec.querySelector(':scope > .fw-sec-hw > .fw-sec-act .fw-btn')
      const cr = ch && ch.getBoundingClientRect(), ar = act && act.getBoundingClientRect(), hr = h && h.getBoundingClientRect()
      return { blk: sec.dataset.blk, button: Boolean(h && h.tagName === 'BUTTON' && h.hasAttribute('aria-expanded')), chev: Boolean(ch && !ch.classList.contains('is-blank') && cr.width >= 12), chevR: cr ? Math.round(cr.right * 2) / 2 : null, actR: ar ? Math.round(ar.right * 2) / 2 : null, hh: hr ? Math.round(hr.height) : null }
    })
  }, IM)
  const an = await anatomy()
  const order = an.map(a => a.blk).join()
  // w10-image item 6 (board order Model · Prompt · References · Generation · Style · LoRA · Sampling): the whole order, LoRA still directly under Style.
  PL.step(order === 'prompt,refs,generation,style,lora,sampling', at + ' item 16: LoRA sits directly under Style, sections in the board order (' + order + ')')
  const genSecs = an.filter(a => ['prompt', 'style', 'lora', 'refs', 'sampling'].includes(a.blk))
  PL.step(genSecs.length === 5 && genSecs.every(a => a.button && a.chev) && new Set(genSecs.map(a => a.chevR)).size === 1 && new Set(genSecs.map(a => a.hh)).size === 1,
    at + ' D1: every Generate section header is a fold button with its chevron in one column, one height ' + JSON.stringify(genSecs))
  const acts = genSecs.filter(a => a.actR != null)
  PL.step(acts.map(a => a.blk).join() === 'style,lora' && new Set(acts.map(a => a.actR)).size === 1, at + ' D1: the Style and LoRA "+" share one x ' + JSON.stringify(acts))
  // D1: every right-side header text (summary or count) ends on one x, left of the '+' column.
  await page.fill(q('textarea[aria-label="Prompt"]'), 'a pier')
  // w10-image item 6: Sampling starts collapsed (its summary shows); before, the step folded it open -> closed and back.
  const sampOpen = async want => { if ((await page.locator(q('[data-blk="sampling"].is-collapsed')).count() === 0) !== want) await page.click(q('[data-blk="sampling"] .fw-sec-h')); await page.waitForFunction(([s, want]) => { const e = document.querySelector(s + '[data-blk="sampling"]'); return e && e.classList.contains('is-collapsed') !== want }, [IM, want], { timeout: 4000 }) }
  await sampOpen(false)
  const ends = await page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="image-workbench-body"] > .fw-sec')].map(sec => { const t = sec.querySelector('.fw-sec-h .fw-sec-sum'); return t ? [sec.dataset.blk, Math.round(t.getBoundingClientRect().right)] : null }).filter(Boolean), IM)
  const plusL = await page.evaluate(s => Math.round(document.querySelector(s + '[data-testid="fim-lora-add"]').getBoundingClientRect().left), IM)
  PL.step(ends.length >= 4 && new Set(ends.map(e => e[1])).size === 1 && ends[0][1] <= plusL, at + ' D1: summaries and the prompt count end on one x, left of the "+" column ' + JSON.stringify({ ends, plusL }))
  // E4: the character count lives in the Prompt header; typing never grows the section.
  const promptH = () => page.evaluate(s => Math.round(document.querySelector(s + '[data-blk="prompt"]').getBoundingClientRect().height), IM)
  await page.fill(q('textarea[aria-label="Prompt"]'), '')
  const h0 = await promptH()
  await page.fill(q('textarea[aria-label="Prompt"]'), 'a quiet harbour at dawn')
  await page.waitForTimeout(80)
  const h1 = await promptH()
  const cnt = await page.evaluate(s => { const c = document.querySelector(s + '[data-testid="prompt-count"]'); const h = document.querySelector(s + '[data-blk="prompt"] .fw-sec-h'); const sum = document.querySelector(s + '[data-blk="sampling"] .fw-sec-h')
    if (!c) return null; const cr = c.getBoundingClientRect(), hr = h.getBoundingClientRect(); return { text: c.textContent, inHead: h.contains(c), mid: Math.abs((cr.top + cr.bottom) / 2 - (hr.top + hr.bottom) / 2) <= 1, fs: parseFloat(getComputedStyle(c).fontSize), tab: getComputedStyle(c).fontVariantNumeric, rows: document.querySelectorAll(s + '[data-blk="prompt"] [data-testid="image-action-bar"]').length, sum: Boolean(sum) } }, IM)
  PL.step(cnt && cnt.text === '23 characters' && cnt.inHead && cnt.mid && cnt.fs >= __typeFloor && cnt.rows === 0 && h1 === h0, at + ' E4: the count sits in the Prompt header (centred, >= 12 px), no extra row, the section keeps its height ' + JSON.stringify({ cnt, h0, h1 }))
  // E3: Prompt and Style fold like the rest; folded they say what they hold.
  const fold = async blk => { await page.click(q(`[data-blk="${blk}"] .fw-sec-h`)); await page.waitForTimeout(80)
    return page.evaluate(([s, blk]) => { const sec = document.querySelector(s + `[data-blk="${blk}"]`); const sum = sec.querySelector('.fw-sec-sum:not(.fw-sec-meta)'); return { c: sec.classList.contains('is-collapsed'), body: Boolean(sec.querySelector('.fw-sec-b')), sum: sum ? sum.textContent : null, exp: sec.querySelector('.fw-sec-h').getAttribute('aria-expanded') } }, [IM, blk]) }
  const pf = await fold('prompt'); const pu = await fold('prompt')
  PL.step(pf.c && !pf.body && pf.sum === 'a quiet harbour at dawn' && pf.exp === 'false' && !pu.c && pu.body, at + ' E3: Prompt folds (summary = the prompt) and opens again ' + JSON.stringify([pf, pu]))
  const sf = await fold('style'); await PL.shot('panel-style-folded'); const su = await fold('style')
  PL.step(sf.c && !sf.body && sf.sum === 'none' && !su.c && su.body, at + ' item 1/E3: Style folds (summary = styles that are on) and opens again ' + JSON.stringify([sf, su]))
  await PL.shot('panel-sections')


  // ---- item 2: the scroll shadow sits on the footer's edge, over the content only ----
  await sampOpen(true) // the Sampling rows open: the panel must scroll at 700 px (asserted below as scrolls)
  await page.setViewportSize({ width: 1600, height: 700 }); await page.waitForTimeout(300)
  await page.evaluate(s => { document.querySelector(s + '[data-testid="image-workbench-body"]').scrollTop = 0 }, IM); await page.waitForTimeout(350)
  const cue = await page.evaluate(s => { const f = document.querySelector(s + '.fw-insp-f-row'), cue = document.querySelector(s + '[data-testid="fim-more"]'), body = document.querySelector(s + '[data-testid="image-workbench-body"]')
    const fr = f.getBoundingClientRect(), cr = cue.getBoundingClientRect(), br = body.getBoundingClientRect(), cs = getComputedStyle(cue)
    const stops = (cs.backgroundImage.match(/rgba?\([^)]*\)/g) || []).map(t => t.match(/[\d.]+/g).map(Number))
    const last = stops[stops.length - 1] || [], first = stops[0] || []
    return { scrolls: body.scrollHeight > body.clientHeight + 16, on: !cue.classList.contains('is-gone') && cs.opacity === '1', flush: Math.round((fr.top - cr.bottom) * 10) / 10, h: Math.round(cr.height), coverR: Math.round(cr.right - (br.left + body.clientWidth)), shadowAtFoot: last.length === 4 && last[0] + last[1] + last[2] === 0 && last[3] >= 0.3, clearTop: first.length === 4 && first[3] === 0, bg: cs.backgroundImage, line: parseFloat(cs.borderTopWidth) === 1 && cs.borderTopStyle === 'solid' && !/rgba\([^)]*, 0\)|transparent/.test(cs.borderTopColor) } }, IM)
  // w15-img item 3 (GEM-018 on Image, DESIGN.md: no gradient chrome) replaces the footer's gradient shadow with a 1 px
  // hairline: still flush with the footer edge, still shown only while more is below, still not over the scrollbar.
  PL.step(cue.scrolls && cue.on && Math.abs(cue.flush) <= 0.5 && cue.h === 1 && cue.line && cue.coverR <= 0 && cue.bg === 'none',
    at + ' item 2: a scrolling panel shows a hairline at the footer while more is below: flush with its edge, 1 px, no gradient, not over the scrollbar ' + JSON.stringify(cue))
  await PL.shot('panel-cue')
  await page.evaluate(s => { const b = document.querySelector(s + '[data-testid="image-workbench-body"]'); b.scrollTop = b.scrollHeight }, IM); await page.waitForTimeout(350)
  const cueEnd = await page.evaluate(s => getComputedStyle(document.querySelector(s + '[data-testid="fim-more"]')).opacity, IM)
  PL.step(cueEnd === '0', at + ' item 2: scrolled to the end the shadow is gone (' + cueEnd + ')')
  await page.setViewportSize({ width: 1600, height: 1000 }); await page.waitForTimeout(250)

  // ---- items 5, 7, 8, 9, 3/E5: the Generation rows ----
  await page.fill(q('textarea[aria-label="Prompt"]'), 'a panel study')
  const gl = await page.evaluate(s => {
    // w10-image item 6: the rows are split into Generation (size, MP, batch, seed) and Sampling (steps, CFG, sampler, scheduler); both are read, each control must sit inside its own section.
    const parts = ['fim-generation', 'fim-sampling'].map(t => document.querySelector(s + `[data-testid="${t}"]`)), r = e => e.getBoundingClientRect()
    if (!parts.every(p => p && p.querySelector('.fw-sec-b'))) return { missing: parts.map(p => Boolean(p && p.querySelector('.fw-sec-b'))) }
    const sec = { querySelector: x => parts.map(p => p.querySelector(x)).find(Boolean) || null, querySelectorAll: x => parts.flatMap(p => [...p.querySelectorAll(x)]) }
    const inp = l => sec.querySelector(`input[aria-label="${l}"]`)
    const row = e => e && e.closest('.fw-prow')
    const st = inp('Steps'), cf = inp('CFG'), mp = inp('Megapixels'), bt = inp('Batch'), sd = inp('Seed')
    const mm = sec.querySelector('[data-testid="fw-seed-mode"]'), roll = sec.querySelector('[data-testid="fw-seed-roll"]')
    const wh = sec.querySelector('[data-testid="fw-size-readout"] .fw-wh'), kids = wh ? [...wh.children].map(e => e.dataset.testid || (e.querySelector('input') || {}).getAttribute?.('aria-label') || e.className) : []
    const lock = sec.querySelector('[data-testid="fw-aspect-lock"]'), H = inp('Height'), Wd = inp('Width')
    const selR = r(sec.querySelector('select[aria-label="Sampler"]'))
    const box = e => e.closest('.fw-num') || e
    return {
      sliders: sec.querySelectorAll('input[type=range]').length,
      steppers: sec.querySelectorAll('.fw-num button').length,
      stepsCfgOneRow: Boolean(st && cf && row(st) === row(cf)), mpBatchOneRow: Boolean(mp && bt && row(mp) === row(bt)),
      colsEqual: st && cf && mp && bt ? [Math.round(r(box(st)).left), Math.round(r(box(mp)).left), Math.round(r(box(cf)).left), Math.round(r(box(bt)).left), Math.round(r(box(st)).width), Math.round(r(box(cf)).width), Math.round(r(box(mp)).width), Math.round(r(box(bt)).width)] : null,
      rightEdge: [st, cf, mp, bt].filter(Boolean).map(e => Math.round(r(box(e)).right)), selRight: Math.round(selR.right), selLeft: Math.round(selR.left),
      seedRow: sd ? [...row(sd).querySelectorAll('input,button')].map(e => e.dataset.testid || e.getAttribute('aria-label')) : [],
      seedModeRows: sec.querySelectorAll('[data-testid="fw-seed-mode"]').length, mmH: mm ? Math.round(r(mm).height) : 0, mmW: mm ? Math.round(r(mm).width) : 0, rollH: roll ? Math.round(r(roll).height) : 0,
      mmMid: mm && sd ? Math.abs((r(mm).top + r(mm).bottom) / 2 - (r(sd).top + r(sd).bottom) / 2) <= 0.5 : false,
      gapRoll: roll && sd ? Math.round(r(roll).left - r(sd).right) : null, gapMode: roll && mm ? Math.round(r(mm).left - r(roll).right) : null,
      whKids: kids, lockLast: lock ? lock.parentElement.lastElementChild === lock : false, lockRightOfH: lock && H ? Math.round(r(lock).left - r(box(H)).right) : null,
      lockEnd: lock ? Math.round(r(lock).right) : null, mpType: mp ? mp.value : null, inside: [...sec.querySelectorAll('input,select,button')].every(e => { const b = r(e), sr = r(e.closest('.fw-sec')); return b.width === 0 || (b.left >= sr.left - 0.5 && b.right <= sr.right + 0.5) }),
      minH: Math.min(...[...sec.querySelectorAll('.fw-prow input, .fw-prow select, .fw-prow button')].filter(e => r(e).width).map(e => Math.round(r(e).height))),
      fs: Math.min(...[...sec.querySelectorAll('.fw-prow input, .fw-prow select, .fw-lbl')].map(e => parseFloat(getComputedStyle(e).fontSize)))
    }
  }, IM)
  PL.step(gl.sliders === 0 && gl.steppers === 0, at + ' item 5: Steps and CFG are number fields only (no sliders, no steppers) ' + JSON.stringify({ s: gl.sliders, st: gl.steppers }))
  PL.step(gl.stepsCfgOneRow && gl.mpBatchOneRow && gl.colsEqual && gl.colsEqual[0] === gl.colsEqual[1] && gl.colsEqual[2] === gl.colsEqual[3] && Math.abs(gl.colsEqual[4] - gl.colsEqual[5]) <= 1 && Math.abs(gl.colsEqual[6] - gl.colsEqual[7]) <= 1 && new Set(gl.rightEdge.slice(1).filter((_, i) => i !== 1)).size === 1 && gl.rightEdge[1] === gl.selRight,
    at + ' item 8: Steps | CFG and MP | Batch are two equal columns on one grid; the right column ends with Sampler ' + JSON.stringify({ cols: gl.colsEqual, right: gl.rightEdge, sel: gl.selRight }))
  PL.step(gl.seedRow.join() === 'fw-seed,fw-seed-roll,fw-seed-mode' && gl.seedModeRows === 1 && gl.mmH === gl.rollH && gl.mmH >= 24 && gl.mmMid && gl.mmW >= 36 && gl.mmW <= 40 && gl.gapRoll === gl.gapMode,
    at + ' item 7: the seed mode is a small menu button right of New seed on the Seed row, same height, even gaps ' + JSON.stringify({ row: gl.seedRow, h: [gl.mmH, gl.rollH], w: gl.mmW, gaps: [gl.gapRoll, gl.gapMode] }))
  PL.step(gl.whKids.join() === 'Width,fw-size-swap,Height,fw-aspect-lock' && gl.lockLast && gl.lockRightOfH >= 2 && gl.lockEnd === gl.selRight,
    at + ' item 9: Keep aspect ends the Size row (right of H), Swap alone between W and H ' + JSON.stringify({ kids: gl.whKids, gap: gl.lockRightOfH, end: gl.lockEnd, sel: gl.selRight }))
  // Long values still fit the narrow two-column fields (no clipped digits).
  for (const [l, v] of [['Steps', '100'], ['CFG', '12.5'], ['Batch', '8']]) { await page.fill(q(`input[aria-label="${l}"]`), v) }
  await page.locator(q('input[aria-label="Batch"]')).blur(); await page.waitForTimeout(60)
  const clip = await page.evaluate(s => ['Steps', 'CFG', 'Megapixels', 'Batch', 'Seed', 'Width', 'Height'].map(l => { const e = document.querySelector(s + `input[aria-label="${l}"]`); return e ? [l, e.scrollWidth - e.clientWidth] : [l, 'missing'] }), IM)
  for (const [l, v] of [['Steps', '8'], ['CFG', '1'], ['Batch', '1']]) { await page.fill(q(`input[aria-label="${l}"]`), v) }
  await page.locator(q('input[aria-label="Batch"]')).blur(); await page.waitForTimeout(60)
  PL.step(clip.every(([, d]) => d === 0), at + ' item 8: 100 steps, CFG 12.5, MP, Batch 8, the seed and W/H show whole in their fields ' + JSON.stringify(clip))
  PL.step(gl.inside && gl.minH >= 24 && gl.fs >= __typeFloor, at + ' items 5/7/8/9: every Generation control is inside the section, >= 24 px high, text >= 12 px ' + JSON.stringify({ minH: gl.minH, fs: gl.fs }))
  await page.locator(q('[data-testid="fim-sampling"]')).scrollIntoViewIfNeeded()
  await PL.shot('panel-generation')
  // Item 7: the menu offers the four modes, the pick shows on the button, and Fixed holds the seed.
  const seedNow = () => page.inputValue(q('input[aria-label="Seed"]'))
  const gen = async () => { const n = await page.evaluate(() => window.__fake.submits.length); await page.click(q('[data-testid="fim-generate"]')); await page.waitForFunction(k => window.__fake.submits.length > k, n, { timeout: 5000 }).catch(() => {})
    // One run at a time: wait until nothing is queued and the run has a result (Generate during a run queues the next one).
    await page.waitForFunction(s => { const b = document.querySelector(s + '[data-testid="fim-generate"]'); return b && b.dataset.stop !== 'true' && !(b.disabled || b.getAttribute('aria-disabled') === 'true') && !document.querySelector(s + '[data-testid="fim-queued"]') }, IM, { timeout: 20000 }).catch(() => {}); return page.evaluate(() => window.__fake.submits[window.__fake.submits.length - 1] || null) } /* Design change w36-disabled 1 (not a weakened check): an off Generate is aria-disabled, not disabled */
  // Each part ends on its own when the old layout lacks its control (the step above already failed).
  const seedPart = async () => {
  if (!gl.seedRow.includes('fw-seed-mode') || !(await page.locator(q('button[data-testid="fw-seed-mode"]')).count())) { PL.step(false, at + ' item 7: the seed mode is a menu button (old: ' + JSON.stringify(gl.seedRow) + ')'); return }
  await page.click(q('[data-testid="fw-seed-mode"]')); await page.waitForTimeout(80)
  const menu = await page.evaluate(() => { const m = document.querySelector('[data-testid="fw-seed-menu"]'); if (!m) return null; const b = document.querySelector('[data-slot="image"] [data-testid="fw-seed-mode"]'); const mr = m.getBoundingClientRect(), br = b.getBoundingClientRect()
    return { items: [...m.querySelectorAll('[role=menuitemradio]')].map(e => e.dataset.mode + (e.getAttribute('aria-checked') === 'true' ? '*' : '')), focus: document.activeElement && document.activeElement.getAttribute('aria-checked') === 'true', below: mr.top >= br.bottom - 1, right: Math.round(mr.right - br.right), inView: mr.bottom <= innerHeight && mr.left >= 0, h: Math.min(...[...m.querySelectorAll('button')].map(e => e.getBoundingClientRect().height)) } })
  await PL.shot('panel-seed-menu')
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter'); await page.waitForTimeout(80)
  const picked = await page.evaluate(s => { const b = document.querySelector(s + '[data-testid="fw-seed-mode"]'); return { mode: b.dataset.mode, label: b.getAttribute('aria-label'), menu: Boolean(document.querySelector('[data-testid="fw-seed-menu"]')), stored: Object.values(window.__storage['filmSuite.image.seed'] || {})[0] } }, IM)
  PL.step(menu && menu.items.join() === 'fixed,increment,decrement,random*' && menu.focus && menu.below && Math.abs(menu.right) <= 1 && menu.inView && menu.h >= 24 && picked.mode === 'fixed' && !picked.menu && picked.label === 'Seed after each run: Fixed' && picked.stored && picked.stored.mode === 'fixed',
    at + ' item 7: the menu lists Fixed, Increment, Decrement, Random (Random checked), opens under the button, keys pick Fixed and it is kept ' + JSON.stringify({ menu, picked }))
  await page.fill(q('input[aria-label="Seed"]'), '77'); await page.waitForTimeout(60)
  const f1 = await gen(), f2 = await gen()
  PL.step(f1 && f2 && f1.seed === 77 && f2.seed === 77 && await seedNow() === '77', at + ' item 7: Fixed (from the menu) runs 77, 77 ' + JSON.stringify([f1 && f1.seed, f2 && f2.seed]))
  // Agent: set_seed_mode drives the same control; the snapshot reports it.
  const am = await agent('set_seed_mode', { mode: 'increment' })
  await page.waitForFunction(s => document.querySelector(s + '[data-testid="fw-seed-mode"]').dataset.mode === 'increment', IM, { timeout: 3000 }).catch(() => {})
  await page.waitForFunction(() => window.__fake.bridge.state && window.__fake.bridge.state.panel && window.__fake.bridge.state.panel.seed_mode === 'increment', null, { timeout: 4000 }).catch(() => {})
  const i1 = await gen()
  const amBad = await agent('set_seed_mode', { mode: 'sometimes' })
  const st1 = await page.evaluate(() => window.__fake.bridge.state.panel)
  PL.step(am && am.ok && i1 && i1.seed === 77 && await page.getAttribute(q('input[aria-label="Seed"]'), 'data-next') === '78' && await seedNow() === '77' && st1 && st1.seed_mode === 'increment' && amBad && !amBad.ok && amBad.reason_code === 'image_seed_mode_invalid',
    at + ' item 7 agent: set_seed_mode increment equals the menu (77; next run 78, the field shows the picture seed 77: P3S-6 spec change), the snapshot says so, an unknown mode is refused ' + JSON.stringify({ am: am && am.applied, st1, bad: amBad && amBad.reason_code }))
  // Double-click on the mode button resets it to Random (the default).
  await page.dblclick(q('[data-testid="fw-seed-mode"]')); await page.waitForTimeout(120)
  await page.keyboard.press('Escape')
  const md = await page.evaluate(s => document.querySelector(s + '[data-testid="fw-seed-mode"]').dataset.mode, IM)
  PL.step(md === 'random', at + ' item 7: double-click on the seed mode resets it to Random (' + md + ')')
  // Item 5: Steps/CFG type, scrub on the label, double-click resets.
  await page.fill(q('input[aria-label="Steps"]'), '13'); await page.locator(q('input[aria-label="Steps"]')).blur()
  const lab = await page.evaluate(s => { const e = document.querySelector(s + '[data-scrub="steps"]'); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, cur: getComputedStyle(e).cursor } }, IM)
  await page.mouse.move(lab.x, lab.y); await page.mouse.down(); await page.mouse.move(lab.x + 20, lab.y, { steps: 5 }); await page.mouse.up(); await page.waitForTimeout(60)
  const scrubbed = await page.inputValue(q('input[aria-label="Steps"]'))
  await page.dblclick(q('[data-scrub="steps"]')); await page.waitForTimeout(60)
  const reset = await page.inputValue(q('input[aria-label="Steps"]'))
  await page.fill(q('input[aria-label="CFG"]'), '2.5'); await page.locator(q('input[aria-label="CFG"]')).blur()
  const sc = await gen()
  await page.dblclick(q('[data-scrub="cfg"]')); await page.waitForTimeout(60)
  const cfgReset = await page.inputValue(q('input[aria-label="CFG"]'))
  PL.step(lab.cur === 'ew-resize' && scrubbed === '18' && reset === '8' && sc && sc.render_spec.steps === 8 && sc.render_spec.cfg === 2.5 && cfgReset === '1',
    at + ' item 5: typing sets Steps/CFG, dragging the label scrubs (13 -> 18 by 20 px), double-click resets to the preset (8, 1) ' + JSON.stringify({ cur: lab.cur, scrubbed, reset, sub: sc && [sc.render_spec.steps, sc.render_spec.cfg], cfgReset }))
  // P3S-14 (register GEM-034; P3 counter-review measured Steps 8 -> 20, double-click on the label left 20): the artist
  // types a value and double-clicks the label at once, the field still focused (the label's pointerdown keeps focus
  // for scrubbing). The field shows the preset value, not the typed draft.
  await page.fill(q('input[aria-label="Steps"]'), '20')
  const typedFocus = await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'))
  await page.dblclick(q('[data-scrub="steps"]'))
  await page.waitForFunction(sel => document.querySelector(sel) && document.querySelector(sel).value === '8', q('input[aria-label="Steps"]'), { timeout: 2000 }).catch(() => {})
  const focusedReset = { focus: typedFocus, shown: await page.inputValue(q('input[aria-label="Steps"]')), held: await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label')) }
  PL.step(focusedReset.focus === 'Steps' && focusedReset.shown === '8',
    at + ' P3S-14: typed 20 into Steps (field still focused), double-click on the label shows the preset 8 at once ' + JSON.stringify(focusedReset))

  }
  await seedPart()
  const sizePart = async () => {
  // ---- item 3 / E5: MP is a number field ----
  await page.selectOption(q('select[aria-label="Format"]'), '16:9'); await page.waitForTimeout(80)
  const szr = () => page.evaluate(s => { const r = document.querySelector(s + '[data-testid="fw-size-readout"]'); const m = document.querySelector(s + 'input[aria-label="Megapixels"]'); const f = document.querySelector(s + 'select[aria-label="Format"]')
    return { w: Number(r.querySelector('input[aria-label="Width"]').value), h: Number(r.querySelector('input[aria-label="Height"]').value), mp: m ? m.value : null, max: m ? m.getAttribute('aria-valuemax') : null, min: m ? m.getAttribute('aria-valuemin') : null, fmt: f.value, seg: document.querySelectorAll(s + '[data-testid="fw-mp"] button').length } }, IM)
  const m0 = await szr()
  if (m0.mp === null) { PL.step(false, at + ' item 3/E5: MP is a number field (no Megapixels input; ' + m0.seg + ' preset buttons)'); return }
  await page.fill(q('input[aria-label="Megapixels"]'), '1.5'); await page.locator(q('input[aria-label="Megapixels"]')).blur(); await page.waitForTimeout(80)
  const m1 = await szr()
  await page.fill(q('input[aria-label="Megapixels"]'), '1,25'); await page.locator(q('input[aria-label="Megapixels"]')).blur(); await page.waitForTimeout(80)
  const m2 = await szr()
  await page.fill(q('input[aria-label="Megapixels"]'), '9'); await page.waitForTimeout(60)
  const bad = await page.evaluate(s => document.querySelector(s + 'input[aria-label="Megapixels"]').getAttribute('aria-invalid'), IM)
  await page.locator(q('input[aria-label="Megapixels"]')).blur(); await page.waitForTimeout(60)
  const m3 = await szr()
  const near = (o, mp) => Math.abs(o.w * o.h / 1048576 - mp) <= 0.06 && Math.abs(o.w / o.h - 16 / 9) <= 0.03
  PL.step(m0.seg === 0 && m0.mp === '1.00' && m1.mp === '1.50' && near(m1, 1.5) && m1.fmt === '16:9' && m2.mp === '1.25' && near(m2, 1.25) && bad === 'true' && m3.mp === '1.25' && m0.max === '2.25' && m0.min === '0.25',
    at + ' item 3/E5: MP is a number field (no presets): 1.5 and 1,25 give 16:9 sizes at that MP, 9 is refused; the bounds are the catalog bounds at 16:9 (0.25-2.25: 2048 px long side) ' + JSON.stringify({ m0, m1, m2, bad, m3 }))
  const ms = await gen()
  PL.step(ms && ms.width === m2.w && ms.height === m2.h && ms.render_spec.width === m2.w, at + ' item 3: the run uses the MP size ' + JSON.stringify(ms && [ms.width, ms.height]))
  await page.dblclick(q('.fw-prow:has(input[aria-label="Megapixels"]) > .fw-lbl')); await page.waitForTimeout(80)
  const m4 = await szr()
  PL.step(m4.mp === '1.00' && m4.w === 1360 && m4.h === 768, at + ' item 3: double-click on MP resets to 1 MP ' + JSON.stringify(m4))
  // Item 9: the lock at the right still keeps the aspect.
  await page.click(q('[data-testid="fw-aspect-lock"]')); await page.fill(q('[data-testid="fw-size-readout"] input[aria-label="Width"]'), '1920'); await page.locator(q('[data-testid="fw-size-readout"] input[aria-label="Width"]')).blur(); await page.waitForTimeout(80)
  const lk = await szr()
  await page.click(q('[data-testid="fw-aspect-lock"]'))
  // The agent call below reads the bridge revision; wait until the pane has PUBLISHED the unlocked state (not for time),
  // or under gate load the action carries the revision from before the click and is refused twice as a state conflict.
  await page.waitForFunction(() => { const p = window.__fake.bridge.state && window.__fake.bridge.state.panel; return p && p.size && p.size.aspect_lock === false && p.size.width === 1920 && p.size.height === 1088 }, null, { timeout: 5000 })
  PL.step(lk.w === 1920 && lk.h === 1088 && lk.fmt === 'custom' && lk.mp === '1.99', at + ' item 9: with Keep aspect on, W 1920 gives H 1088 (16:9 kept, a size between presets reads Custom) ' + JSON.stringify(lk))
  // Agent: set_size takes the same handlers.
  const as1 = await agent('set_size', { format: '3:2', mp: 2 })
  await page.waitForFunction(s => document.querySelector(s + 'select[aria-label="Format"]').value === '3:2', IM, { timeout: 3000 }).catch(() => {})
  await page.waitForTimeout(150)
  const a1 = await szr()
  await page.selectOption(q('select[aria-label="Format"]'), '1:1'); await page.waitForTimeout(60)
  await page.selectOption(q('select[aria-label="Format"]'), '3:2'); await page.fill(q('input[aria-label="Megapixels"]'), '2'); await page.locator(q('input[aria-label="Megapixels"]')).blur(); await page.waitForTimeout(80)
  const u1 = await szr()
  const as2 = await agent('set_size', { width: 1000, height: 1500, aspect_lock: true, batch: 2 })
  await page.waitForFunction(s => document.querySelector(s + 'input[aria-label="Batch"]').value === '2', IM, { timeout: 3000 }).catch(() => {})
  await page.waitForFunction(() => { const p = window.__fake.bridge.state && window.__fake.bridge.state.panel; return p && p.size && p.size.batch === 2 && p.size.aspect_lock === true }, null, { timeout: 4000 }).catch(() => {})
  const a2 = await szr(), st2 = await page.evaluate(() => window.__fake.bridge.state.panel)
  const as3 = await agent('set_size', { mp: 9 }), as4 = await agent('set_size', { format: '7:5' })
  PL.step(as1 && as1.ok && a1.fmt === u1.fmt && a1.w === u1.w && a1.h === u1.h && a1.mp === '2.00' && as2 && as2.ok && a2.fmt === 'custom' && a2.w === 1008 && a2.h === 1504 && st2.size.width === 1008 && st2.size.format === 'custom' && st2.size.aspect_lock && as3 && !as3.ok && as4 && !as4.ok,
    at + ' item 3/9 agent: set_size equals the UI (3:2 at 2 MP), sets W/H/lock/batch (snapped to 16 px), refuses MP 9 and an unknown format ' + JSON.stringify({ a1, u1, a2, st2, r3: as3 && as3.reason_code, r4: as4 && as4.reason_code, as1, as2, log: as1 ? undefined : await page.evaluate(() => (window.__agentLog || []).slice(-6)) }))
  await agent('set_size', { format: '1:1', mp: 1, batch: 1, aspect_lock: false })
  await page.waitForFunction(s => document.querySelector(s + 'select[aria-label="Format"]').value === '1:1', IM, { timeout: 3000 }).catch(() => {})
  await PL.shot('panel-size')
  }
  await sizePart()
}
