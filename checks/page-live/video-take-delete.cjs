'use strict'
const MC = require('../lib/media-col.cjs')
// Film Suite page-live section VideoTakeDelete (--only VideoTakeDelete): delete a take from its right-click menu.
//  a) a take in the Video page's take strip opens its own menu on a right click and on Shift+F10: "Delete…";
//  b) a take used in a cut: the confirmation names the cut, Delete is shown disabled with the reason, Cancel has focus
//     and nothing is moved or recorded;
//  c) a finished take: the confirmation names its own files (take file, its settings file), says that the take stays
//     deleted even if its files are put back from the trash and says nothing about the engine's copy; Delete
//     is one backend call (POST /takes/delete), which moves the take file first, then its settings file, to the trash of
//     their computer and records the take; the take leaves the strip and the other takes keep their numbers; no folder
//     grant is asked for;
//  d) a failed take has no files: Delete records it, nothing is trashed;
//  e) when the backend cannot put the take file in a trash (no Recycle Bin on that drive), the confirmation says why,
//     nothing has changed and the take stays;
//  e2) a take among a shot's alternatives in Cut (Swap take) is refused, and what could not be checked is said;
//  e4) a take that is a place job's result not yet among its place's takes, or that played when a place job was asked
//      for, is named (the delete stays possible);
//  e3) after an earlier delete stopped, a newer take has a file under the same name: that file is never offered, Delete
//      only records the take (no trash call);
//  f) a running take's menu shows Delete disabled with its reason;
//  h) Hermes (continuo_suite_action delete_take through the suite bridge) gets the same confirmation on the page: a
//     refusal is answered at once, Cancel answers cancelled, Delete answers deleted (the artist decides each time);
//  i) Windows removed a take's file without the Recycle Bin (the backend's note): the dialog stays open and says it in
//     the backend's words; OK closes it, and the take is deleted;
//  g) Media: the column's item menu and the library's (Shift+F10) offer "Delete…" for a generated take; the library's
//     dialog gives the focus back to the tile after Cancel, and to the tile that took its place after a delete.
// The backend is the fake below (routes/generation/take_delete_1.py's answers); the disk is the fixture's.
// 1600x1000 dark (video-take-delete-<step>).
module.exports = PL => async () => {
  const page = PL.page, at = 'VideoTakeDelete', SH = '[data-slot="shoot"] '
  PL.frame = null
  await page.setViewportSize({ width: 1600, height: 1000 })
  await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'shoot'; window.__storage['filmSuite.page.jobsOpen'] = false; window.__storage['filmSuite.shoot.dockTab'] = 'shot' })
  PL.shootLive = true
  await PL.install('full', {})
  await PL.decideNoProject()
  await page.waitForSelector(SH + '[data-testid="fsh-prompt-input"]', { timeout: 10000 })
  await page.evaluate(() => {
    window.__fake.shootJobs = {}; window.__fake.shootSubmits = []; window.__fake.shootHold = false
    const base = window.fakeRest
    const R = window.__vtd = { removed: [], plans: [], deletes: [], inCut: {}, inSlot: {}, inAlt: {}, placeJobs: {}, reused: {}, running: {}, unchecked: [], disk: {}, trashed: [], erased: {}, skew: 0,
      bridge: { pending: [], acks: [] } }
    const stem = id => 'C:/clips/' + id.slice(7, 15)
    window.fakeRest = async (url, opts = {}) => {
      const b = opts.body || {}
      if (url === '/takes/delete/plan') {
        R.plans.push(b.take_id)
        if (R.removed.includes(b.take_id)) return { ok: false, reason_code: 'take_removed', message: 'The take is already deleted.' }
        const j = window.__fake.shootJobs[b.take_id]
        const state = R.running[b.take_id] ? 'running' : !j ? 'failed' : j.state === 'done' ? 'done' : j.state === 'failed' ? 'failed' : 'running'
        const used = { cuts: R.inCut[b.take_id] ? [{ name: 'Main cut', clips: 1 }] : [], slots: R.inSlot[b.take_id] ? ['Shot 1'] : [], alternatives: R.inAlt[b.take_id] ? ['Shot 2'] : [],
          comparisons: 0, decided: 0,
          references: [], chains: [], made_from_it: [], running_from_it: 0, unchecked: R.unchecked.slice(), place_jobs: R.placeJobs[b.take_id] || [] }
        if (state === 'running') return { ok: true, take_id: b.take_id, state, files: [], folder: null, used: null, blocked: { reason_code: 'take_running', message: 'The take is still running.' } }
        const files = state === 'done' && !R.reused[b.take_id] ? [[stem(b.take_id) + '.mp4', 'take'], [stem(b.take_id) + '.flux3.json', 'recipe']].map(([path, role]) => ({
          path, name: path.split('/').pop(), role, present: Boolean(R.disk[path]), bytes: R.disk[path] ? R.disk[path].size : null, mtime_ms: R.disk[path] ? R.disk[path].mtimeMs : null })) : []
        const blocked = used.cuts.length || used.slots.length ? { reason_code: 'take_in_cut', message: 'The take is used in a cut.' } : null
        return { ok: true, owner_scope: b.owner_scope, take_id: b.take_id, state, label: 'Take', files, folder: 'C:/clips', path_reused: Boolean(R.reused[b.take_id]),
          used, blocked }
      }
      // routes/generation/take_delete_1.py takes_delete: the take file first, then its companions, to the trash of their
      // computer (studio_core/os_trash.py); a take file that cannot go changes nothing; then the mark.
      if (url === '/takes/delete') {
        R.deletes.push(JSON.parse(JSON.stringify(b)))
        if (R.removed.includes(b.take_id)) return { ok: true, owner_scope: b.owner_scope, take_id: b.take_id, removed: true, trashed: [], left: [] }
        const trashed = [], notes = []
        if (!R.reused[b.take_id]) {
          for (const path of [stem(b.take_id) + '.mp4', stem(b.take_id) + '.flux3.json']) {
            if (!R.disk[path]) continue
            if (R.noRecycleBin) return { ok: false, reason_code: 'no_recycle_bin', message: R.noRecycleBin }
            const name = path.split('/').pop()
            // Windows removed the file although the move asked for the Recycle Bin: gone, and said (os_trash.py).
            if (R.erased[b.take_id] && path.endsWith('.mp4')) notes.push(`${name}: Windows removed the file without putting it in the Recycle Bin.`)
            else R.trashed.push(path)
            delete R.disk[path]; trashed.push(name)
          }
        }
        R.removed.push(b.take_id)
        return { ok: true, owner_scope: b.owner_scope, take_id: b.take_id, removed: true, trashed, left: [], notes }
      }
      if (url === '/takes/removed') return { owner_scope: b.owner_scope, take_ids: R.removed.slice() }
      // The suite bridge as routes/shared/frame_1.py answers it: actions handed out, acks kept.
      if (url === '/suite/bridge/actions') return { ok: true, actions: R.bridge.pending.splice(0) }
      if (url === '/suite/bridge/ack') { R.bridge.acks.push(JSON.parse(JSON.stringify(b))); return { ok: true, schema: 'studio.suite-ui-ack/1', action_id: b.action_id } }
      if (url === '/suite/bridge/state') return { ok: true, schema: 'studio.suite-ui-state/1', window_id: b.window_id, revision: 1 }
      const out = await base(url, opts)
      if (url === '/media/feed' && out && Array.isArray(out.items)) return { ...out, items: out.items.filter(item => !R.removed.includes(item.item_id)) }
      return out
    }
  })
  await require('./video-pick.cjs')(() => page, SH).pickTarget('minimax-h3-t2v')
  const strip = () => page.evaluate(s => [...document.querySelectorAll(s + '[data-testid="fsh-strip"] [data-testid="fsh-takes"] [data-testid="fsh-take"]')]
    .map(t => ({ id: t.dataset.jobId, label: t.dataset.label, state: t.dataset.state })), SH)
  // Three takes: Take 1 and Take 2 finish, Take 3 fails (the fake fails it).
  for (const [n, text, ok] of [[1, 'Harbour crane at dusk', true], [2, 'Gulls over the quay', true], [3, 'Night ferry leaves', false]]) {
    await page.fill(SH + '[data-testid="fsh-prompt-input"]', text)
    await page.waitForFunction(s => { const g = document.querySelector(s + '[data-testid="fsh-generate"]'); return g && !(g.disabled || g.getAttribute('aria-disabled') === 'true') }, SH, { timeout: 8000 })
    await page.click(SH + '[data-testid="fsh-generate"]')
    await page.waitForFunction(k => window.__fake.shootSubmits.length >= k, n, { timeout: 8000 })
    await page.evaluate(ok => { for (const j of Object.values(window.__fake.shootJobs)) if (j.state !== 'done' && j.state !== 'failed') j.fail = !ok }, ok)
    await page.waitForFunction(([s, k]) => document.querySelectorAll(s + '[data-testid="fsh-strip"] [data-testid="fsh-take"]:is([data-state="done"],[data-state="failed"])').length >= k, [SH, n], { timeout: 20000 }).catch(() => {})
  }
  const s0 = await strip()
  const byLabel = (list, label) => list.find(t => t.label === label) || null
  const T1 = (byLabel(s0, 'Take 1') || {}).id, T2 = (byLabel(s0, 'Take 2') || {}).id, T3 = (byLabel(s0, 'Take 3') || {}).id
  await page.evaluate(ids => { const R = window.__vtd; for (const id of ids) { const stem = 'C:/clips/' + id.slice(7, 15); R.disk[stem + '.mp4'] = { size: 50664, mtimeMs: 1765900000123.5 }; R.disk[stem + '.flux3.json'] = { size: 812, mtimeMs: 1765900000456.25 } } }, [T1, T2])
  PL.step(s0.length === 3 && (byLabel(s0, 'Take 1') || {}).state === 'done' && (byLabel(s0, 'Take 2') || {}).state === 'done' && (byLabel(s0, 'Take 3') || {}).state === 'failed',
    `${at}: two finished takes and a failed one in the strip ${JSON.stringify(s0)}`)
  const tile = id => `${SH}[data-testid="fsh-strip"] [data-testid="fsh-take"][data-job-id="${id}"]`
  const dialog = () => page.evaluate(() => {
    const d = document.querySelector('[data-testid="take-delete"]')
    if (!d) return null
    const yes = d.querySelector('[data-testid="take-delete-yes"]'), why = d.querySelector('[data-testid="take-delete-why"]')
    const tip = yes && (yes.getAttribute('title') || (yes.closest('[title]') || { getAttribute: () => '' }).getAttribute('title'))
    return { title: (d.querySelector('.ftd-t') || {}).textContent, files: [...d.querySelectorAll('[data-testid="take-delete-file"]')].map(f => f.textContent),
      used: [...d.querySelectorAll('[data-testid="take-delete-used"] .ftd-row')].map(r => r.textContent), engine: Boolean(d.querySelector('[data-testid="take-delete-engine"]')),
      stays: (d.querySelector('[data-testid="take-delete-stays"]') || {}).textContent || '',
      why: why ? why.textContent : '', code: why ? why.dataset.code || '' : '', yesOff: Boolean(yes && yes.getAttribute('aria-disabled') === 'true'), yesTip: tip || '', yesDanger: Boolean(yes && yes.classList.contains('fw-btn-danger')),
      focus: document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.testid || '' : '', allow: Boolean(d.querySelector('[data-testid="take-delete-allow"]')) }
  })
  const openFromStrip = async (id, how = 'mouse') => {
    if (how === 'mouse') await page.click(tile(id), { button: 'right', timeout: 3000 })
    else { await page.focus(tile(id)); await page.keyboard.press('Shift+F10') }
    await page.waitForSelector('[data-testid="fsh-take-menu"]', { timeout: 3000 }).catch(() => {})
  }
  const settled = () => page.waitForFunction(() => { const d = document.querySelector('[data-testid="take-delete"]'); const y = d && d.querySelector('[data-testid="take-delete-yes"]'); return Boolean(y && (y.getAttribute('aria-disabled') !== 'true' || d.querySelector('[data-testid="take-delete-why"]'))) }, null, { timeout: 8000 }).catch(() => {})

  // a) The strip's own menu: right click and Shift+F10.
  await openFromStrip(T1, 'keyboard')
  const m1 = await page.evaluate(() => { const m = document.querySelector('[data-testid="fsh-take-menu"]'); const i = m && m.querySelector('[data-testid="fsh-take-menu-delete"]'); return m ? { text: i && i.textContent, off: i && i.getAttribute('aria-disabled'), focused: document.activeElement === i } : null })
  await page.keyboard.press('Escape')
  await openFromStrip(T2)
  const m2 = await page.evaluate(() => Boolean(document.querySelector('[data-testid="fsh-take-menu-delete"]')))
  PL.step(Boolean(m1 && m1.text === 'Delete…' && m1.off === null && m1.focused && m2), `${at} a: a take's own menu opens on Shift+F10 (Delete… focused) and on a right click ${JSON.stringify({ m1, m2 })}`)

  // b) Take 2 is used in a cut: refused, with the cut named; Cancel is the default and nothing moves.
  await page.evaluate(id => { window.__vtd.inCut[id] = true }, T2)
  await page.click('[data-testid="fsh-take-menu-delete"]')
  await page.waitForSelector('[data-testid="take-delete"]', { timeout: 5000 }).catch(() => {})
  await settled()
  const b = await dialog()
  PL.step(Boolean(b && b.title === 'Delete Take 2?' && b.used.some(u => u === 'In the cut “Main cut” · 1 clip') && b.code === 'take_in_cut' && b.yesOff && b.yesTip === 'Delete · The take is used in a cut.' && b.yesDanger && b.focus === 'take-delete-cancel' && !b.stays),
    `${at} b: a take used in a cut names the cut; Delete is disabled with the reason; Cancel has focus; no line about a delete that cannot happen ${JSON.stringify(b)}`)
  await PL.shot('video-take-delete-in-cut-1600-dark')
  await page.click('[data-testid="take-delete-cancel"]')
  await page.waitForSelector('[data-testid="take-delete"]', { state: 'detached', timeout: 3000 }).catch(() => {})
  const bCalls = await page.evaluate(() => ({ trashed: window.__vtd.trashed.length, deletes: window.__vtd.deletes.length, focus: (document.activeElement && document.activeElement.dataset.jobId) || '' }))
  PL.step(bCalls.trashed === 0 && bCalls.deletes === 0 && bCalls.focus === T2, `${at} b: Cancel moves and records nothing; focus is back on the take ${JSON.stringify(bCalls)}`)

  // c) Take 1: its own files, and that it stays deleted; Delete moves the take file, then the recipe, then records it.
  const STAYS = 'The take stays deleted in Continuo even if its files are put back from the trash'
  await openFromStrip(T1)
  await page.click('[data-testid="fsh-take-menu-delete"]')
  await page.waitForSelector('[data-testid="take-delete"]', { timeout: 5000 }).catch(() => {})
  await settled()
  const c = await dialog()
  const n1 = T1.slice(7, 15)
  PL.step(Boolean(c && c.title === 'Delete Take 1?' && JSON.stringify(c.files) === JSON.stringify([`${n1}.mp4 · 49 KB`, 'Its settings file · 1 KB']) && !c.engine && c.stays === STAYS && !c.yesOff && c.used.length === 0 && c.focus === 'take-delete-cancel'),
    `${at} c: the confirmation names the take's own files and that the take stays deleted, nothing about the engine's copy; Delete is enabled, Cancel has focus ${JSON.stringify(c)}`)
  await PL.shot('video-take-delete-confirm-1600-dark')
  await page.click('[data-testid="take-delete-yes"]')
  await page.waitForSelector('[data-testid="take-delete"]', { state: 'detached', timeout: 8000 }).catch(() => {})
  await page.waitForFunction(id => !document.querySelector(`[data-testid="fsh-take"][data-job-id="${id}"]`), T1, { timeout: 8000 }).catch(() => {})
  const c2 = await page.evaluate(() => ({ trash: window.__vtd.trashed.slice(), deletes: window.__vtd.deletes, asked: (window.__folderRequests || []).length }))
  const s1 = await strip()
  PL.step(JSON.stringify(c2.trash) === JSON.stringify([`C:/clips/${n1}.mp4`, `C:/clips/${n1}.flux3.json`]) && c2.deletes.length === 1 && c2.asked === 0
    && JSON.stringify(c2.deletes[0]) === JSON.stringify({ owner_scope: c2.deletes[0].owner_scope, take_id: T1 }),
    `${at} c: one backend call moves the take file, then its settings file, to the trash and records the take; no folder grant is asked for ${JSON.stringify(c2)}`)
  PL.step(s1.length === 2 && !byLabel(s1, 'Take 1') && (byLabel(s1, 'Take 2') || {}).id === T2 && (byLabel(s1, 'Take 3') || {}).id === T3,
    `${at} c: the deleted take leaves the strip; Take 2 and Take 3 keep their numbers ${JSON.stringify(s1)}`)
  await PL.shot('video-take-delete-after-1600-dark')

  // d) Take 3 failed: no files, recorded without any trash call.
  await openFromStrip(T3)
  await page.click('[data-testid="fsh-take-menu-delete"]')
  await page.waitForSelector('[data-testid="take-delete"]', { timeout: 5000 }).catch(() => {})
  await settled()
  const d = await dialog()
  await page.click('[data-testid="take-delete-yes"]')
  await page.waitForFunction(id => !document.querySelector(`[data-testid="fsh-take"][data-job-id="${id}"]`), T3, { timeout: 8000 }).catch(() => {})
  const d2 = await page.evaluate(() => ({ trash: window.__vtd.trashed.length, deletes: window.__vtd.deletes.map(x => [x.take_id, x.trashed]) }))
  const s2 = await strip()
  const foot = await page.evaluate(s => (document.querySelector(s + '[data-testid="fsh-foot-line"]') || {}).textContent || '', SH)
  PL.step(Boolean(d && d.title === 'Delete Take 3?' && d.files.length === 0 && d.stays === STAYS && !d.yesOff) && d2.trash === 2 && JSON.stringify(d2.deletes[1]) === JSON.stringify([T3, null]) && s2.length === 1 && (byLabel(s2, 'Take 2') || {}).id === T2,
    `${at} d: a failed take has no files (the line that it stays deleted is there too); Delete records it without a trash call; Take 2 keeps its number ${JSON.stringify({ d, d2, s2 })}`)
  PL.step(/\bTake 4\b/.test(foot), `${at} d: the next take is still Take 4: a deleted take's number is never given again ${JSON.stringify(foot)}`)

  // e) The take file cannot go to a trash (no Recycle Bin on that drive): the reason is said, nothing has changed.
  await page.evaluate(id => { delete window.__vtd.inCut[id] }, T2)
  const tryOpen = async () => {
    await openFromStrip(T2)
    await page.click('[data-testid="fsh-take-menu-delete"]')
    await page.waitForSelector('[data-testid="take-delete"]', { timeout: 5000 }).catch(() => {})
    await settled()
    return dialog()
  }
  const close = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[data-testid="take-delete"]', { state: 'detached', timeout: 3000 }).catch(() => {}) }
  const NO_BIN = 'Windows cannot put this file in the Recycle Bin (for example on a network or removable drive, with a very long path, a file larger than the Recycle Bin, or a Recycle Bin that deletes at once).'
  await page.evaluate(why => { window.__vtd.noRecycleBin = why }, NO_BIN)
  await tryOpen()
  await page.click('[data-testid="take-delete-yes"]').catch(() => {})
  await page.waitForSelector('[data-testid="take-delete-issue"]', { timeout: 5000 }).catch(() => {})
  const e1 = await page.evaluate(() => ({ issue: (document.querySelector('[data-testid="take-delete-issue"]') || {}).textContent || '', open: Boolean(document.querySelector('[data-testid="take-delete"]')) }))
  await PL.shot('video-take-delete-no-recycle-bin-1600-dark')
  await close()
  await page.evaluate(() => { window.__vtd.noRecycleBin = '' })
  const eCalls = await page.evaluate(() => ({ trash: window.__vtd.trashed.length, removed: window.__vtd.removed.slice(), disk: Object.keys(window.__vtd.disk).length }))
  const sE = await strip()
  PL.step(e1.issue === NO_BIN && e1.open && eCalls.trash === 2 && !eCalls.removed.includes(T2) && eCalls.disk === 2 && Boolean(byLabel(sE, 'Take 2')),
    `${at} e: when the take file cannot go to a trash the reason is said, nothing has changed and the take stays ${JSON.stringify({ e1, eCalls })}`)

  // e2) One of a shot's takes in Cut (Swap take), and a project whose cuts could not be read.
  await page.evaluate(id => { window.__vtd.inSlot[id] = true; window.__vtd.inAlt[id] = true; window.__vtd.unchecked = ['The cuts of 1 project could not be read.'] }, T2)
  const e6 = await tryOpen()
  await close()
  await page.evaluate(id => { delete window.__vtd.inSlot[id]; window.__vtd.unchecked = [] }, T2)
  const e8 = await tryOpen()
  await close()
  await page.evaluate(id => { delete window.__vtd.inAlt[id] }, T2)
  PL.step(Boolean(e6 && e6.code === 'take_in_cut' && e6.yesOff && e6.used.includes('The take that plays at “Shot 1” in Cut') && e6.used.includes('Not checked: The cuts of 1 project could not be read.')),
    `${at} e2: the take that plays at a shot's place in Cut is refused, and what could not be checked is said ${JSON.stringify(e6)}`)
  PL.step(Boolean(e8 && !e8.code && !e8.yesOff && e8.used.includes('One of the other takes of “Shot 2” in Cut (stays listed there as deleted)')),
    `${at} e2: a take that is only one of a place's other takes may be deleted and the confirmation says it stays listed there ${JSON.stringify(e8)}`)
  // e4) 1.3.0 takes per place: a place job's result not yet among its place's takes, and a place job asked for while it played.
  await page.evaluate(id => { window.__vtd.placeJobs[id] = [{ place: 'Shot 2', role: 'result', status: 'finished' }, { place: 'Shot 3', role: 'source', status: 'pending' }] }, T2)
  const e9 = await tryOpen()
  await close()
  await page.evaluate(id => { delete window.__vtd.placeJobs[id] }, T2)
  PL.step(Boolean(e9 && !e9.code && !e9.yesOff && e9.used.includes('A new take for “Shot 2” in Cut, still to join its takes (once deleted it is not added)')
    && e9.used.includes('A new take for “Shot 3” in Cut was asked for while this take played there (that take still arrives)')),
    `${at} e4: the place jobs of the take are named and do not stop the delete ${JSON.stringify(e9)}`)
  // e3) A newer take has a file under the same name: it is never offered; Delete only records Take 2.
  await page.evaluate(id => { window.__vtd.reused[id] = true }, T2)
  const e7 = await tryOpen()
  const e7Text = await page.evaluate(() => (document.querySelector('[data-testid="take-delete-reused"]') || {}).textContent || '')
  const trashBefore = await page.evaluate(() => window.__vtd.trashed.length)
  await page.click('[data-testid="take-delete-yes"]').catch(() => {})
  await page.waitForFunction(id => !document.querySelector(`[data-testid="fsh-take"][data-job-id="${id}"]`), T2, { timeout: 8000 }).catch(() => {})
  const e7Calls = await page.evaluate(() => ({ trash: window.__vtd.trashed.length, last: window.__vtd.deletes[window.__vtd.deletes.length - 1] }))
  PL.step(Boolean(e7 && e7.files.length === 0 && !e7.yesOff && e7Text === 'The file under its name belongs to a newer take and stays') && e7Calls.trash === trashBefore
    && e7Calls.last && e7Calls.last.take_id === T2 && e7Calls.trash === trashBefore,
    `${at} e3: a file under the name of a newer take is never offered; Delete only records the take ${JSON.stringify({ e7, e7Text, e7Calls })}`)

  // f) A running take: Delete is shown disabled with its reason.
  await page.evaluate(() => { window.__fake.shootHold = true })
  await page.fill(SH + '[data-testid="fsh-prompt-input"]', 'Rain on the deck')
  await page.click(SH + '[data-testid="fsh-generate"]').catch(() => {})
  await page.waitForFunction(s => Boolean(document.querySelector(s + '[data-testid="fsh-strip"] [data-testid="fsh-take"][data-state="running"]')), SH, { timeout: 10000 }).catch(() => {})
  const T4 = await page.evaluate(s => (document.querySelector(s + '[data-testid="fsh-strip"] [data-testid="fsh-take"][data-state="running"]') || { dataset: {} }).dataset.jobId || '', SH)
  if (T4) await openFromStrip(T4)
  const f = await page.evaluate(() => { const i = document.querySelector('[data-testid="fsh-take-menu-delete"]'); return i ? { off: i.getAttribute('aria-disabled'), title: i.getAttribute('title') } : null })
  if (f) { await page.evaluate(() => document.querySelector('[data-testid="fsh-take-menu-delete"]').click()); await page.keyboard.press('Escape') }
  const fOpened = await page.evaluate(() => Boolean(document.querySelector('[data-testid="take-delete"]')))
  await page.evaluate(() => { window.__fake.shootHold = false })
  const s4 = await strip()
  PL.step(Boolean(T4 && f && f.off === 'true' && f.title === 'Delete · The take is not finished') && !fOpened && (s4.find(x => x.id === T4) || {}).label === 'Take 4',
    `${at} f: a running take's menu shows Delete disabled with its reason; the new take is Take 4 ${JSON.stringify({ T4, f, fOpened, s4 })}`)

  // h) Hermes asks through the suite bridge: the same confirmation, the artist decides, the answer is that decision.
  const ask = async (n, takeId) => {
    await page.evaluate(([n, takeId]) => { window.__vtd.bridge.pending.push({ schema: 'studio.suite-ui-action/1', action_id: 'act_' + String(n).padStart(32, '0'), action: 'delete_take', payload: { take_id: takeId } }); window.__emit('bridge.action', { surface: 'suite' }) }, [n, takeId])
    await page.waitForSelector('[data-testid="take-delete"] [data-testid="take-delete-by"]', { timeout: 75000 }).catch(() => {})
    await settled()
  }
  const acks = () => page.evaluate(() => window.__vtd.bridge.acks.map(a => ({ id: a.action_id.slice(-1), ok: a.ack.ok, code: a.ack.reason_code, outcome: a.ack.applied && a.ack.applied.outcome })))
  await page.evaluate(id => { window.__vtd.running[id] = true }, T4)
  await ask(1, T4)
  const h1 = await dialog()
  await page.waitForFunction(() => window.__vtd.bridge.acks.length >= 1, null, { timeout: 5000 }).catch(() => {})
  const h1a = await acks()
  await close()
  await page.evaluate(id => { delete window.__vtd.running[id] }, T4)
  await page.waitForFunction(([s, id]) => { const t = document.querySelector(`${s}[data-testid="fsh-take"][data-job-id="${id}"]`); return t && t.dataset.state === 'failed' }, [SH, T4], { timeout: 20000 }).catch(() => {})
  await ask(2, T4)
  await page.click('[data-testid="take-delete-cancel"]').catch(() => {})
  await page.waitForFunction(() => window.__vtd.bridge.acks.length >= 2, null, { timeout: 5000 }).catch(() => {})
  await ask(3, T4)
  await page.click('[data-testid="take-delete-yes"]').catch(() => {})
  await page.waitForFunction(() => window.__vtd.bridge.acks.length >= 3, null, { timeout: 8000 }).catch(() => {})
  const h3a = await acks()
  const gone = await page.evaluate(([s, id]) => !document.querySelector(`${s}[data-testid="fsh-take"][data-job-id="${id}"]`), [SH, T4])
  PL.step(Boolean(h1 && h1.code === 'take_running' && h1.yesOff) && JSON.stringify(h1a) === JSON.stringify([{ id: '1', ok: false, code: 'take_running', outcome: 'refused' }]),
    `${at} h: Hermes' delete_take opens the same confirmation (Hermes named) and a refusal is answered at once ${JSON.stringify({ h1, h1a })}`)
  PL.step(JSON.stringify(h3a.slice(1)) === JSON.stringify([{ id: '2', ok: false, code: 'cancelled', outcome: 'cancelled' }, { id: '3', ok: true, code: null, outcome: 'deleted' }]) && gone,
    `${at} h: the artist's Cancel answers cancelled, the artist's Delete answers deleted and the take leaves the strip ${JSON.stringify({ h3a, gone })}`)

  // i) A new take, Take 5: Windows removes its file without the Recycle Bin. The dialog says so and stays until OK.
  await page.fill(SH + '[data-testid="fsh-prompt-input"]', 'Lanterns along the pier')
  await page.waitForFunction(s => { const g = document.querySelector(s + '[data-testid="fsh-generate"]'); return g && !(g.disabled || g.getAttribute('aria-disabled') === 'true') }, SH, { timeout: 8000 }).catch(() => {})
  await page.click(SH + '[data-testid="fsh-generate"]').catch(() => {})
  await page.waitForFunction(s => [...document.querySelectorAll(s + '[data-testid="fsh-strip"] [data-testid="fsh-take"]')].some(t => t.dataset.label === 'Take 5' && t.dataset.state === 'done'), SH, { timeout: 20000 }).catch(() => {})
  const T5 = (byLabel(await strip(), 'Take 5') || {}).id || ''
  const n5 = T5.slice(7, 15)
  await page.evaluate(id => { const R = window.__vtd, stem = 'C:/clips/' + id.slice(7, 15); R.disk[stem + '.mp4'] = { size: 50664, mtimeMs: 1765900000789.5 }; R.disk[stem + '.flux3.json'] = { size: 812, mtimeMs: 1765900000790.25 }; R.erased[id] = true }, T5)
  if (T5) { await openFromStrip(T5); await page.click('[data-testid="fsh-take-menu-delete"]').catch(() => {}) }
  await page.waitForSelector('[data-testid="take-delete"]', { timeout: 5000 }).catch(() => {})
  await settled()
  await page.click('[data-testid="take-delete-yes"]').catch(() => {})
  await page.waitForSelector('[data-testid="take-delete-note"]', { timeout: 8000 }).catch(() => {})
  const i1 = await page.evaluate(() => { const d = document.querySelector('[data-testid="take-delete"]'); return d ? { title: (d.querySelector('.ftd-t') || {}).textContent, notes: [...d.querySelectorAll('[data-testid="take-delete-note"]')].map(n => n.textContent), left: Boolean(d.querySelector('[data-testid="take-delete-left"]')), ok: Boolean(d.querySelector('[data-testid="take-delete-ok"]')) } : null })
  await PL.shot('video-take-delete-erased-1600-dark')
  await page.click('[data-testid="take-delete-ok"]').catch(() => {})
  await page.waitForSelector('[data-testid="take-delete"]', { state: 'detached', timeout: 3000 }).catch(() => {})
  const i2 = await page.evaluate(s => ({ open: Boolean(document.querySelector('[data-testid="take-delete"]')), gone: !document.querySelector(s + `[data-testid="fsh-take"][data-label="Take 5"]`) }), SH)
  PL.step(Boolean(T5 && i1 && i1.title === 'Take 5 deleted' && JSON.stringify(i1.notes) === JSON.stringify([`${n5}.mp4: Windows removed the file without putting it in the Recycle Bin.`]) && !i1.left && i1.ok) && !i2.open && i2.gone,
    `${at} i: a file Windows removed without the Recycle Bin is said in the dialog, which stays until OK; the take is deleted ${JSON.stringify({ T5, i1, i2 })}`)

  // g) Media: the column's item menu offers Delete… for a generated take, and the library's menu opens from the keyboard.
  const CLIP = 'studio:11111111-2222-3333-4444-555555555555'
  const colTile = '[data-testid="media-column"] [data-testid="media-col-item"]'
  await page.evaluate(id => { window.__vtd.removed = window.__vtd.removed.filter(x => x !== id) }, CLIP)
  await page.evaluate(() => window.__emit('media.changed', {}))
  await page.waitForSelector(`${colTile}[data-job-id="${CLIP}"]`, { timeout: 8000 }).catch(() => {})
  await page.click(`${colTile}[data-job-id="${CLIP}"] .fmc-tile`, { button: 'right' }).catch(() => {})
  await page.waitForSelector('[data-testid="media-col-menu"]', { timeout: 3000 }).catch(() => {})
  const g1 = await page.evaluate(() => { const i = document.querySelector('[data-testid="media-col-menu-delete"]'); return i ? i.textContent : null })
  const picOffered = await page.evaluate(() => {
    const tiles = [...document.querySelectorAll('[data-testid="media-column"] [data-testid="media-col-item"][data-kind="image"] .fmc-tile')]
    return tiles.length ? 'image' : 'none'
  })
  if (g1) { await page.click('[data-testid="media-col-menu-delete"]'); await page.waitForSelector('[data-testid="take-delete"]', { timeout: 5000 }).catch(() => {}); await settled() }
  const g2 = await dialog()
  await close()
  let g3 = null
  if (picOffered === 'image') {
    await page.click('[data-testid="media-column"] [data-testid="media-col-item"][data-kind="image"] .fmc-tile', { button: 'right' }).catch(() => {})
    await page.waitForSelector('[data-testid="media-col-menu"]', { timeout: 3000 }).catch(() => {})
    g3 = await page.evaluate(() => Boolean(document.querySelector('[data-testid="media-col-menu-delete"]')))
    await page.keyboard.press('Escape')
  }
  PL.step(g1 === 'Delete…' && Boolean(g2 && g2.title && g2.title.startsWith('Delete ') && g2.files.length === 2) && g3 === false,
    `${at} g: the Media column's menu offers Delete… for a generated take (the same confirmation), none for a picture ${JSON.stringify({ g1, g2, g3 })}`)
  await MC.openLibrary(page)
  const LIB = '[data-testid="film-suite-media"]'
  await page.waitForSelector(`${LIB} [data-testid="media-tile"][data-id="${CLIP}"]`, { timeout: 8000 }).catch(() => {})
  await page.focus(`${LIB} [data-testid="media-tile"][data-id="${CLIP}"]`).catch(() => {})
  await page.keyboard.press('Shift+F10')
  await page.waitForSelector('[data-testid="media-col-menu"]', { timeout: 3000 }).catch(() => {})
  const g4 = await page.evaluate(() => { const i = document.querySelector('[data-testid="media-col-menu-delete"]'); return i ? i.textContent : null })
  await page.keyboard.press('Escape')
  PL.step(g4 === 'Delete…', `${at} g: the library's item menu opens on Shift+F10 and offers Delete… for the take ${JSON.stringify({ g4 })}`)

  // g) The library's Delete… gives the focus back to the tile: the tile itself after Cancel; after the take is deleted its
  // tile is gone, and the tile that took its place has the focus.
  const libTile = id => `${LIB} [data-testid="media-tile"][data-id="${id}"]`
  const libFocus = () => page.evaluate(() => { const a = document.activeElement; return a && a.dataset && a.dataset.testid === 'media-tile' ? a.dataset.id : (a ? a.tagName : '') })
  const libDelete = async () => {
    await page.focus(libTile(CLIP)).catch(() => {})
    await page.keyboard.press('Shift+F10')
    await page.waitForSelector('[data-testid="media-col-menu-delete"]', { timeout: 3000 }).catch(() => {})
    await page.click('[data-testid="media-col-menu-delete"]').catch(() => {})
    await page.waitForSelector('[data-testid="take-delete"]', { timeout: 5000 }).catch(() => {})
    await settled()
  }
  const order = await page.evaluate(s => [...document.querySelectorAll(s + ' [data-testid="media-grid"] [data-testid="media-tile"]')].map(t => t.dataset.id), LIB)
  await libDelete()
  await page.click('[data-testid="take-delete-cancel"]').catch(() => {})
  await page.waitForSelector('[data-testid="take-delete"]', { state: 'detached', timeout: 3000 }).catch(() => {})
  const g5 = await libFocus()
  await libDelete()
  await page.click('[data-testid="take-delete-yes"]').catch(() => {})
  await page.waitForSelector('[data-testid="take-delete"]', { state: 'detached', timeout: 5000 }).catch(() => {})
  await page.waitForSelector(libTile(CLIP), { state: 'detached', timeout: 8000 }).catch(() => {})
  const g6 = await libFocus()
  const i = order.indexOf(CLIP), next = order[i + 1] || order[i - 1] || null
  PL.step(i >= 0 && Boolean(next) && g5 === CLIP && g6 === next,
    `${at} g: after Cancel the library tile has the focus again; after Delete its tile is gone and the next tile has it ${JSON.stringify({ g5, g6, next, tiles: order.length })}`)
}
