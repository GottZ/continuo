'use strict'
// Film Suite page-live section Settings (lane w41-settings item 4, FRM-046; run alone with --only Settings).
// Continuo's own entry in Hermes Settings > Plugins: the harness door ctx.registerSettingsPage records the page, the
// section mounts it as the host's Settings pane would, against the fake GET/PUT /settings and POST /settings/test.
// Steps: registration (title, id, no request before it opens), read, test (answer and refusal), save on this machine,
// the read-only state while FILM_SUITE_COMFY_URL is set, the other-host confirm (Cancel saves nothing, Confirm
// saves), a save from the automatic form announced by settings.changed, and screenshots.
module.exports = PL => async () => {
  const page = PL.page
  const at = 'Settings'
  const shots = PL.SHOTS || process.env.TMPDIR || '.'
  const ROOT = '#settings-host [data-testid="continuo-settings"]'
  const q = s => ROOT + ' [data-testid="continuo-settings-' + s + '"]'
  const shot = async name => { const file = PL.path.join(shots, 'w41-settings-' + name + '.png'); await page.screenshot({ path: file }); console.log('shot: ' + file) }
  const state = () => page.evaluate(sel => {
    const r = document.querySelector(sel)
    const x = s => r && r.querySelector('[data-testid="continuo-settings-' + s + '"]')
    return r && { source: r.dataset.source, line: (x('source') || {}).textContent || '', value: (x('address') || {}).value, readOnly: Boolean((x('address') || {}).readOnly), addressTitle: (x('address') || {}).title || '',
      result: (x('result') || {}).textContent || '', ok: (x('result') || {}).dataset ? x('result').dataset.ok : '',
      save: x('save') && { disabled: x('save').disabled, title: x('save').title }, test: x('test') && { disabled: x('test').disabled, title: x('test').title } }
  }, ROOT)
  const type = async value => { await page.fill(q('address'), value) }

  await page.setViewportSize({ width: 1280, height: 800 })
  await PL.install('full')

  // 1. The page is registered through the door: one page, title Continuo; nothing is asked before it opens.
  const reg = await page.evaluate(() => ({ pages: window.__settingsPages.map(p => ({ id: p.id, title: p.title, icon: p.icon })), calls: window.__fake.calls.filter(u => u.startsWith('/settings')) }))
  PL.step(reg.pages.length === 1 && reg.pages[0].title === 'Continuo' && reg.pages[0].id === 'engine' && reg.calls.length === 0,
    `${at}: registerSettingsPage gives one page "Continuo" (id engine) and no /settings request before it opens ${JSON.stringify(reg)}`)

  // 2. Opened: the field reads the saved value (empty) and the quiet line says where the address comes from.
  await page.evaluate(() => window.__mountSettings())
  await page.waitForFunction(sel => { const r = document.querySelector(sel); return r && r.dataset.source !== 'loading' }, ROOT, { timeout: 5000 })
  let s = await state()
  PL.step(s.source === 'local' && s.value === '' && s.line === '127.0.0.1:8188 · ComfyUI 0.3.75' && s.save.disabled && s.save.title === 'Save · No change' && !s.test.disabled,
    `${at}: opened, the empty field means this machine; one line says "${s.line}"; Save is off with "Save · No change"`)
  await shot('local')

  // 2b. Artist's live look: Test with the empty field asks what the empty field means (this machine: 8188,
  // then 8000), and a failure is said once: the quiet line turns red, no second sentence with another port list under it.
  await page.click(q('test'))
  await page.waitForFunction(sel => ((document.querySelector(sel) || {}).dataset || {}).ok === 'true', q('result'), { timeout: 4000 })
  const e1 = await state()
  await page.evaluate(() => { window.__fake.settings.engines = {} })
  await page.click(q('test'))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.failed === 'true', q('source'), { timeout: 4000 })
  const e2 = await state()
  const tests0 = await page.evaluate(() => window.__fake.settings.tests.slice(-2).join(' '))
  PL.step(e1.result === '' && e1.line === '127.0.0.1:8188 · ComfyUI 0.3.75' && e1.ok === 'true' && e2.source === 'none' && e2.result === ''
      && e2.line === 'No answer at 127.0.0.1:8188 or :8000' && tests0 === 'http://127.0.0.1:8188 http://127.0.0.1:8000',
    `${at}: Test with the empty field asks this machine and, confirming the quiet line "${e1.line}", adds no second line ("${e1.result}"); with nothing answering both ports were asked (${tests0}) and the page says it once, on the red quiet line "${e2.line}" (second sentence "${e2.result}")`)
  await shot('empty-test-down')
  await page.evaluate(() => { window.__fake.settings.engines = { '127.0.0.1:8188': '0.3.75' } })
  await page.evaluate(() => window.__emit('settings.changed', { written: [] }))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'local', ROOT, { timeout: 3000 })
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.failed !== 'true', q('source'), { timeout: 3000 })

  // 3. Test an address on this machine that answers: the version. Nothing is saved by a test.
  await page.evaluate(() => { window.__fake.settings.engines['127.0.0.1:8000'] = '0.3.80' })
  await type('http://127.0.0.1:8000')
  await page.click(q('test'))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).textContent, q('result'), { timeout: 4000 })
  s = await state()
  const writes0 = await page.evaluate(() => window.__fake.settings.writes.length)
  PL.step(s.result === '127.0.0.1:8000 · ComfyUI 0.3.80' && s.ok === 'true' && writes0 === 0,
    `${at}: Test answers the version "${s.result}" and saves nothing (writes ${writes0})`)

  // 4. Test refusals as facts: nothing answers; not an address.
  await type('http://127.0.0.1:8001'); await page.click(q('test'))
  await page.waitForFunction(sel => /8001/.test((document.querySelector(sel) || {}).textContent), q('result'), { timeout: 4000 })
  const r1 = (await state()).result
  await type('localhost'); await page.click(q('test'))
  await page.waitForFunction(sel => /valid/.test((document.querySelector(sel) || {}).textContent), q('result'), { timeout: 4000 })
  s = await state()
  PL.step(r1 === 'No answer at 127.0.0.1:8001' && s.result === 'Not a valid address (scheme://host:port)' && s.ok === 'false',
    `${at}: Test states the reason as a fact: "${r1}" / "${s.result}"`)
  await shot('refusal')

  // 5. Save an address on this machine: no question, Hermes' writer, the line names the setting.
  await type('http://127.0.0.1:8000')
  await page.click(q('save'))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'setting', ROOT, { timeout: 4000 })
  s = await state()
  const w1 = await page.evaluate(() => window.__fake.settings.writes.slice())
  const dialog0 = await page.locator('[data-testid="confirm-dialog"]').count()
  PL.step(dialog0 === 0 && JSON.stringify(w1) === '[{"comfy_url":"http://127.0.0.1:8000"}]' && s.line === 'ComfyUI 0.3.80' && s.save.disabled,
    `${at}: Save on this machine writes once without a question; the line says "${s.line}"`)
  await shot('saved')

  // 6. Another machine: Save asks once what that means; Cancel saves nothing; Confirm saves.
  await type('http://10.0.0.5:8188')
  await page.click(q('save'))
  await page.waitForSelector('[data-testid="confirm-dialog"]', { timeout: 3000 })
  const dlg = await page.evaluate(() => { const d = document.querySelector('[data-testid="confirm-dialog"]'); return { title: d.querySelector('[data-slot="dialog-title"]').textContent, text: d.querySelector('[data-slot="dialog-description"]').textContent, confirm: d.querySelector('[data-confirm="confirm"]').textContent } })
  PL.step(dlg.title === 'Use 10.0.0.5:8188?' && dlg.text === 'Continuo sends every prompt and picture of its ComfyUI work to 10.0.0.5:8188.' && dlg.confirm === 'Use this address',
    `${at}: saving another machine asks once: "${dlg.title}" "${dlg.text}" [${dlg.confirm}]`)
  await shot('other-host-confirm')
  await page.click('[data-testid="confirm-dialog"] [data-confirm="cancel"]')
  await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"]'), null, { timeout: 3000 })
  const w2 = await page.evaluate(() => window.__fake.settings.writes.length)
  PL.step(w2 === 1, `${at}: Cancel saves nothing (writes ${w2})`)
  await page.click(q('save'))
  await page.waitForSelector('[data-testid="confirm-dialog"]', { timeout: 3000 })
  await page.click('[data-testid="confirm-dialog"] [data-confirm="confirm"]')
  await page.waitForFunction(() => window.__fake.settings.value === 'http://10.0.0.5:8188', null, { timeout: 3000 })
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).textContent === 'no answer', q('source'), { timeout: 3000 })
  s = await state()
  PL.step(s.line === 'no answer' && s.value === 'http://10.0.0.5:8188',
    `${at}: Confirm saves the other machine; the line states "${s.line}"`)

  // 7. The automatic form (Agent settings) or Hermes saves: settings.changed reads again, the field shows the same value.
  await page.evaluate(() => { window.__fake.settings.value = '' })
  await page.evaluate(() => window.__emit('settings.changed', { written: ['comfy_url'] }))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'local', ROOT, { timeout: 3000 })
  s = await state()
  PL.step(s.value === '' && s.source === 'local', `${at}: a save elsewhere (settings.changed) shows here at once: field "${s.value}", source ${s.source}`)

  // 8. FILM_SUITE_COMFY_URL set: the field is read-only and says so; Save and Test are off with the reason.
  await page.evaluate(() => { window.__fake.settings.variable = '192.168.1.20:8188'; window.__fake.settings.engines['192.168.1.20:8188'] = '0.3.81' })
  await page.evaluate(() => window.__emit('settings.changed', { written: [] }))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'variable', ROOT, { timeout: 3000 })
  s = await state()
  PL.step(s.readOnly && s.value === '192.168.1.20:8188' && s.addressTitle === 'Read-only · FILM_SUITE_COMFY_URL sets the address'
      && s.save.disabled && s.save.title === 'Save · FILM_SUITE_COMFY_URL is set' && s.test.disabled && s.line === 'ComfyUI 0.3.81' && !/FILM_SUITE|In use|Empty/.test(await page.evaluate(sel => document.querySelector(sel).textContent, ROOT)),
    `${at}: with FILM_SUITE_COMFY_URL the field is read-only "${s.value}", Save/Test off ("${s.save.title}"), line "${s.line}"`)
  await shot('variable')

  // 8b. Lane w41-folders: the source line keeps its last segment together (no break right after the separator dot), and
  // an off Save is not the brightest control of its row (outline, half strength), at a narrow width where the line wraps.
  await page.setViewportSize({ width: 760, height: 800 })
  const wrap = await page.evaluate(sel => {
    const line = document.querySelector(sel + ' [data-testid="continuo-settings-source"]')
    const tail = line && line.lastElementChild
    const rects = tail ? [...tail.getClientRects()] : []
    const save = document.querySelector(sel + ' [data-testid="continuo-settings-save"]')
    const test = document.querySelector(sel + ' [data-testid="continuo-settings-test"]')
    const lum = el => { const c = getComputedStyle(el).backgroundColor.match(/[\d.]+/g).map(Number); const a = c.length > 3 ? c[3] : 1; return a * (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) * Number(getComputedStyle(el).opacity) }
    return { tail: tail && tail.textContent, lines: rects.length, nowrap: tail && getComputedStyle(tail).whiteSpace, variant: save.dataset.variant, opacity: getComputedStyle(save).opacity, saveLum: lum(save), testLum: lum(test) }
  }, ROOT)
  PL.step(wrap.variant === 'outline' && Number(wrap.opacity) <= 0.5 && wrap.saveLum <= wrap.testLum,
    `${at}: the off Save is an outline at half strength, no brighter than Test ${JSON.stringify(wrap)}`)
  await shot('variable-narrow')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.evaluate(() => { window.__fake.settings.variable = null })
  await page.evaluate(() => window.__emit('settings.changed', { written: [] }))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source !== 'variable', ROOT, { timeout: 3000 })

  // 10. Lane w41-folders: the two folder rows, read. Nothing set: the usual install, and its models folder.
  const F = name => ROOT + ' [data-testid="continuo-settings-row-' + name + '"]'
  const fq = (name, s) => F(name) + ' [data-testid="continuo-settings-' + name + '-' + s + '"]'
  const folder = name => page.evaluate(([row, name]) => {
    const r = document.querySelector(row)
    const x = s => r && r.querySelector('[data-testid="continuo-settings-' + name + '-' + s + '"]')
    return r && { source: r.dataset.source, line: (x('source') || {}).textContent || '', value: (x('path') || {}).value, readOnly: Boolean((x('path') || {}).readOnly), pathTitle: (x('path') || {}).title || '',
      result: (x('result') || {}).textContent || '', save: x('save') && { disabled: x('save').disabled, title: x('save').title, variant: x('save').dataset.variant }, choose: x('choose') && { disabled: x('choose').disabled, title: x('choose').title } }
  }, [F(name), name])
  const DEF = 'C:/Users/artist/Documents/ComfyUI-Easy-Install/ComfyUI'
  let fr = await folder('comfy_root'); let fm = await folder('comfy_models')
  PL.step(fr.source === 'default' && fr.line === DEF && fr.value === '' && fr.save.disabled && fr.save.title === 'Save · No change' && fr.choose && !fr.choose.disabled
      && fm.line === `${DEF}/models` && fm.save.disabled,
    `${at}: with empty fields the folder rows read "${fr.line}" and "${fm.line}"; Save is off with "Save · No change"; Choose… is offered`)

  // 10a. Lane w46-eg G-a (FRM-047): with extra model paths the models row lists every folder ComfyUI reads models
  // from, one path per line under the quiet line, the kinds in each line's title; the folder already shown is not repeated.
  const listOf = () => page.evaluate(sel => [...document.querySelectorAll(sel + ' li')].map(li => ({ path: li.textContent, title: li.title, lines: li.getClientRects().length })), fq('comfy_models', 'folders'))
  const none0 = await listOf()
  await page.evaluate(() => { window.__fake.settings.extra = [{ path: 'G:/models', kinds: ['diffusion_models', 'loras', 'vae'] }, { path: 'D:/Old/ComfyUI/models', kinds: ['vae'] }] })
  await page.evaluate(() => window.__emit('settings.changed', { written: [] }))
  await page.waitForFunction(sel => document.querySelectorAll(sel + ' li').length === 2, fq('comfy_models', 'folders'), { timeout: 3000 }).catch(() => {})
  const list = await listOf(); fm = await folder('comfy_models')
  PL.step(none0.length === 0 && JSON.stringify(list.map(l => l.path)) === '["G:/models","D:/Old/ComfyUI/models"]' && list[0].title === 'diffusion_models, loras, vae' && list[1].title === 'vae' && fm.line === `${DEF}/models`,
    `${at}: the models row lists every folder ComfyUI reads models from under "${fm.line}" (none without extra paths: ${none0.length}) ${JSON.stringify(list)}`)
  await shot('folders-list')
  await page.evaluate(() => { window.__fake.settings.extra = [] })
  await page.evaluate(() => window.__emit('settings.changed', { written: [] }))
  await page.waitForFunction(sel => !document.querySelector(sel), fq('comfy_models', 'folders'), { timeout: 3000 }).catch(() => {})

  // 10b. Artist's live look: the three fields start on one edge (Test is as wide as Choose…), and no
  // placeholder is cut off by its field.
  const edge = await page.evaluate(sel => {
    const r = document.querySelector(sel)
    const x = s => r.querySelector('[data-testid="continuo-settings-' + s + '"]')
    const fields = [x('address'), x('comfy_root-path'), x('comfy_models-path')]
    const ctx = document.createElement('canvas').getContext('2d')
    const cut = fields.filter(n => { const cs = getComputedStyle(n); ctx.font = cs.font; return ctx.measureText(n.placeholder).width > n.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) }).map(n => n.placeholder)
    const w = n => Math.round(n.getBoundingClientRect().width)
    return { lefts: fields.map(n => Math.round(n.getBoundingClientRect().left)), test: w(x('test')), choose: w(x('comfy_root-choose')), cut, ph: fields.map(n => n.placeholder).join('|') }
  }, ROOT)
  PL.step(new Set(edge.lefts).size === 1 && edge.test === edge.choose && edge.cut.length === 0 && edge.ph === 'Auto|Auto|Auto',
    `${at}: the three fields start on one edge and Test is as wide as Choose…; no placeholder is cut off ${JSON.stringify(edge)}`)

  // 11. A folder is chosen with the app's folder dialog (ctx.files.requestFolder); Save writes it once.
  await page.evaluate(() => { window.__fake.settings.dirs['D:/AI/ComfyUI'] = 'comfy'; window.hermesDesktop.selectPaths = async o => { (window.__picks = window.__picks || []).push(o); return ['D:/AI/ComfyUI'] } })
  const asks0 = await page.evaluate(() => window.__folderRequests.length)
  await page.click(fq('comfy_root', 'choose'))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).value === 'D:/AI/ComfyUI', fq('comfy_root', 'path'), { timeout: 3000 })
  fr = await folder('comfy_root')
  const asks1 = await page.evaluate(() => window.__folderRequests.slice())
  PL.step(asks1.length === asks0 + 1 && asks1[asks1.length - 1].directories === true && !fr.save.disabled && fr.save.variant === 'default',
    `${at}: Choose… opens the app's folder dialog once (ctx.files.requestFolder) and fills "${fr.value}"; Save is now the row's one filled action`)
  await page.click(fq('comfy_root', 'save'))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'setting', F('comfy_root'), { timeout: 3000 })
  fr = await folder('comfy_root'); fm = await folder('comfy_models')
  const fw = await page.evaluate(() => window.__fake.settings.writes.slice(-1))
  PL.step(JSON.stringify(fw) === '[{"comfy_root":"D:/AI/ComfyUI"}]' && fr.line === '' && fr.value === 'D:/AI/ComfyUI' && fr.save.disabled && fm.line === 'D:/AI/ComfyUI/models · not found',
    `${at}: Save writes the ComfyUI folder once; "${fr.line}"; the models row follows: "${fm.line}"`)
  // The long models line breaks before a dot or inside the path, never leaving "In use:" alone on its first line.
  const firstLine = await page.evaluate(sel => {
    const line = document.querySelector(sel); const range = document.createRange(); range.selectNodeContents(line)
    const rects = [...range.getClientRects()].filter(r => r.width > 0); const top = Math.min(...rects.map(r => r.top))
    return { lines: new Set(rects.map(r => Math.round(r.top))).size, firstWidth: rects.filter(r => Math.round(r.top) === Math.round(top)).reduce((a, r) => a + r.width, 0), width: line.parentElement.getBoundingClientRect().width }
  }, fq('comfy_models', 'source'))
  PL.step(firstLine.lines === 1 || firstLine.firstWidth > firstLine.width * 0.5, `${at}: the models line fills its first line before it wraps ${JSON.stringify(firstLine)}`)
  // A line of two segments keeps "· segment" together (moved here from the variable line, which is one segment now).
  const seg = await page.evaluate(sel => { const t = document.querySelector(sel).lastElementChild; return t && { text: t.textContent, lines: t.getClientRects().length, nowrap: getComputedStyle(t).whiteSpace } }, fq('comfy_models', 'source'))
  PL.step(Boolean(seg) && seg.text === '· not found' && seg.lines === 1 && seg.nowrap === 'nowrap', `${at}: a second segment stays whole on its line ${JSON.stringify(seg)}`)
  await shot('folders-saved')

  // 12. Refusals as facts, typed: relative, network, missing; nothing is written.
  const w3 = await page.evaluate(() => window.__fake.settings.writes.length)
  const refusal = async (name, value, want) => {
    await page.fill(fq(name, 'path'), value); await page.click(fq(name, 'save'))
    await page.waitForFunction(([sel, want]) => (document.querySelector(sel) || {}).textContent === want, [fq(name, 'result'), want], { timeout: 3000 })
    return (await folder(name)).result
  }
  const rf = [await refusal('comfy_models', 'models', 'The models folder setting is not an absolute path'),
    await refusal('comfy_models', '\\\\server\\share\\models', 'The models folder setting is a network (UNC) or device path'),
    await refusal('comfy_root', 'D:/Gone', 'The ComfyUI folder setting names a folder that does not exist')]
  const w4 = await page.evaluate(() => window.__fake.settings.folders)
  PL.step(rf.length === 3 && w4.comfy_root.value === 'D:/AI/ComfyUI' && w4.comfy_models.value === '',
    `${at}: refusals are facts under the row and change nothing: ${JSON.stringify(rf)} (writes ${w3} before)`)
  await shot('folders-refusal')

  // 12b. Artist's live look: a long path shows its end (the folder's own name) once the field is left.
  const LONG = 'E:/' + 'A long folder name/'.repeat(6) + 'Models'
  await page.fill(fq('comfy_models', 'path'), LONG)
  await page.locator(fq('comfy_models', 'path')).blur()
  const tail = await page.evaluate(sel => { const n = document.querySelector(sel); return { over: n.scrollWidth > n.clientWidth, atEnd: n.scrollLeft + n.clientWidth >= n.scrollWidth - 2 } }, fq('comfy_models', 'path'))
  PL.step(tail.over && tail.atEnd, `${at}: a path longer than its field shows its end after the field is left ${JSON.stringify(tail)}`)

  // 13. A models folder elsewhere, then the variables: read-only rows with the reason, Save and Choose off.
  await page.evaluate(() => { window.__fake.settings.dirs['E:/Models'] = 'models' })
  await page.fill(fq('comfy_models', 'path'), 'E:/Models'); await page.click(fq('comfy_models', 'save'))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'setting', F('comfy_models'), { timeout: 3000 })
  fm = await folder('comfy_models')
  PL.step(fm.line === '' && fm.value === 'E:/Models', `${at}: a models folder elsewhere is saved: "${fm.line}"`)
  await page.evaluate(() => { const T = window.__fake.settings; T.folders.comfy_root.variable = 'G:/Comfy'; T.folders.comfy_models.variable = 'G:/Weights'; T.dirs['G:/Comfy'] = 'comfy'; T.dirs['G:/Weights'] = 'models' })
  await page.evaluate(() => window.__emit('settings.changed', { written: [] }))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'variable', F('comfy_models'), { timeout: 3000 })
  fr = await folder('comfy_root'); fm = await folder('comfy_models')
  PL.step(fr.readOnly && fr.value === 'G:/Comfy' && fr.pathTitle === 'Read-only · FILM_SUITE_COMFY_ROOT sets the folder' && fr.save.disabled && fr.save.title === 'Save · FILM_SUITE_COMFY_ROOT is set'
      && fr.choose.disabled && fr.choose.title === 'Choose · FILM_SUITE_COMFY_ROOT is set' && fr.line === '' && fr.result === ''
      && fm.readOnly && fm.value === 'G:/Weights' && fm.save.title === 'Save · FILM_SUITE_COMFY_MODELS is set' && fm.line === '',
    `${at}: under the variables both rows are read-only ("${fr.pathTitle}"), Save and Choose off ("${fr.save.title}"), lines "${fr.line}" / "${fm.line}"`)
  await shot('folders-variable')

  // 14. One accent at most: with nothing to save no Save is filled; typing in one row fills that row's Save only.
  await page.evaluate(() => { const T = window.__fake.settings; T.folders.comfy_root.variable = null; T.folders.comfy_models.variable = null })
  await page.evaluate(() => window.__emit('settings.changed', { written: [] }))
  await page.waitForFunction(sel => (document.querySelector(sel) || {}).dataset.source === 'setting', F('comfy_models'), { timeout: 3000 })
  const filled = () => page.evaluate(sel => [...document.querySelectorAll(sel + ' button[data-variant="default"]')].map(b => b.dataset.testid), ROOT)
  const f0 = await filled()
  await page.fill(fq('comfy_models', 'path'), 'E:/Other')
  const f1 = await filled()
  PL.step(f0.length === 0 && JSON.stringify(f1) === '["continuo-settings-comfy_models-save"]', `${at}: no filled Save while nothing changed (${JSON.stringify(f0)}); typing fills that row's Save only ${JSON.stringify(f1)}`)

  // 9. The page uses the SDK's settings row and keeps to tokens: exactly four ListRows, each in its own row, in page
  // order (address, the two folders, the graphics-memory minutes), no raw colour inline.
  const ROWS = [['continuo-settings-row-comfy_url', 'ComfyUI address'], ['continuo-settings-row-comfy_root', 'ComfyUI folder'],
    ['continuo-settings-row-comfy_models', 'Models folder'], ['continuo-settings-row-unload_after_minutes', 'Free graphics memory after']]
  const look = await page.evaluate(sel => ({
    rows: [...document.querySelectorAll(sel + ' [data-slot="list-row"]')].map(r => [(r.closest('[data-testid^="continuo-settings-row-"]') || { dataset: {} }).dataset.testid || null, ((r.querySelector('[data-slot="list-row-title"]') || {}).textContent || '').trim()]),
    raw: [...document.querySelectorAll(sel + ' [style]')].filter(n => /#[0-9a-f]{3,8}\b|rgb\(/i.test(n.getAttribute('style'))).length }), ROOT)
  PL.step(JSON.stringify(look.rows) === JSON.stringify(ROWS) && look.raw === 0, `${at}: built from the SDK's ListRow, exactly these rows in order ${JSON.stringify(look.rows)} with theme tokens only (raw colours ${look.raw})`)
  PL.step((PL.errors || []).length === 0, `${at}: no page errors ${JSON.stringify((PL.errors || []).slice(0, 3))}`)
  await page.evaluate(() => { const el = document.getElementById('settings-host'); if (el) el.remove() })
}
