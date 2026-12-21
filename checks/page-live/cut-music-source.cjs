'use strict'
const { state: fixture } = require('../fixtures/timeline/sample-cut.json')

module.exports = PL => async () => {
  const { page } = PL
  const TL = '[data-slot="timeline"] ', ROOT = TL + '[data-testid="tl"]'
  const PICK = TL + '[data-testid="tl-menu"] [data-cmd="replace-sound-file"]'
  const project = { project_id: 'prj_' + '6'.repeat(32), name: 'Night Drive', revision: 1, shoot: { revision: 1, state: {} } }
  const original = 'file:' + 'c'.repeat(64), replacement = 'file:' + 'd'.repeat(64)
  const path = 'D:/sound/new-theme.wav'
  const state = JSON.parse(JSON.stringify(fixture)), cut = state.timelines[0]
  cut.tracks.find(t => t.id === 'M1').music = null
  const music = [0, 185].map((at, index) => ({ id: `theme_${index}`, type: 'clip', duration_frames: 100,
    source: { kind: 'media', ref: original }, source_in_frame: 24, source_rate: { num: 24, den: 1 },
    media_info: { frames: 720, sample_rate: 48000, channels: 2 }, record_start_frame: at, gain_db: -3,
    fade_in_frames: 2, fade_out_frames: 4, enabled: true, label: 'Theme', note: '' }))
  cut.tracks.push({ id: 'A1', kind: 'audio', role: 'music', gain_db: 0, mute: false, solo: false, locked: false, items: music })
  const fake = () => {
    const base = window.fakeRest
    window.fakeRest = async (url, opts = {}) => {
      const T = window.__musicSwap, body = opts.body || {}
      if (!T || !url.startsWith('/projects/timeline/')) return base(url, opts)
      if (url === '/projects/timeline/read') return { exists: true, revision: T.revision, label: T.label, by: 'artist', state: T.state, sources: T.sources }
      if (url === '/projects/timeline/revisions') return { revisions: [] }
      if (!['/projects/timeline/audio/add', '/projects/timeline/apply'].includes(url)) return base(url, opts)
      T.writes.push({ url, body })
      if (url === '/projects/timeline/audio/add') return { audio: [{ ref: T.replacement, name: 'new-theme.wav' }] }
      if (body.expected_revision !== T.revision) return { error: { code: 'timeline_conflict', message: 'Cut changed' } }
      const op = body.ops[0]
      if (body.ops.length !== 1 || op.op !== 'swap_music_source' || op.ref !== T.replacement) return { error: { code: 'invalid_op', message: 'Unexpected edit' } }
      const item = T.state.timelines.find(t => t.id === op.timeline)?.tracks.find(t => t.id === 'A1')?.items.find(i => i.id === op.clip)
      if (!item) return { error: { code: 'not_found', message: 'Music clip not found' } }
      item.source.ref = op.ref
      T.label = body.label
      return { revision: ++T.revision, results: [{ op: op.op, clip: op.clip, ref: op.ref }], created: [], removed: [] }
    }
  }
  const engineUrl = /^https?:\/\/[^/]+:(?:8188|8000)(?:\/|$)/
  const abortEngine = route => route.abort()
  await page.route(engineUrl, abortEngine)
  PL.shootLive = false
  PL.frame = { w: 1600, h: 1000 }
  await page.setViewportSize({ width: 1920, height: 1000 })
  await page.evaluate(() => { window.__storage['filmSuite.page.module'] = 'timeline'; window.__storage['filmSuite.page.jobsOpen'] = false })
  await PL.install('full', { before: [fake] })
  await page.evaluate(({ state, original, replacement, project, path }) => {
    const sources = [original, replacement].map(ref => ({ ref, status: 'online', stream_url: 'http://fsh.local/long-song.wav' }))
    window.__musicSwap = { state, revision: 1, replacement, sources, writes: [], pick: 'cancel', label: '' }
    window.hermesDesktop.selectPaths = async () => {
      const T = window.__musicSwap
      if (T.pick === 'race') T.revision += 1
      return T.pick === 'cancel' ? [] : [path]
    }
    window.__shootContext.set({ kind: 'project', project, contextEpoch: 6061 })
  }, { state, original, replacement, project, path })
  await page.waitForSelector(ROOT + '[data-state="ready"]', { timeout: 8000 })
  await page.waitForSelector(TL + '.tlv-head[data-row="track:A1"]', { timeout: 5000 })
  const openMenu = async () => {
    const g = await page.evaluate(s => {
      const lanes = document.querySelector(s + '[data-testid="tl-lanes"]'), r = lanes.getBoundingClientRect()
      const head = document.querySelector(s + '.tlv-head[data-row="track:A1"]').getBoundingClientRect()
      const first = document.querySelector(s + '.tlv-head').getBoundingClientRect()
      return { x: r.left + (60 - Number(lanes.dataset.start)) * Number(lanes.dataset.ppf), y: r.top + head.top - first.top + head.height / 2 }
    }, TL)
    await page.mouse.click(g.x, g.y, { button: 'right' })
    await page.waitForSelector(PICK, { timeout: 4000 })
  }
  await openMenu()
  const label = await page.locator(PICK).innerText()
  PL.step(label.trim() === 'Replace sound file…', 'Cut clip menu offers Replace sound file')
  await PL.shot('cut-replace-sound-file')
  await page.click(PICK)
  await page.waitForFunction(s => window.__sdkPicks.length === 1 && document.querySelector(s).dataset.busy !== '1', ROOT, { timeout: 5000 })
  PL.step(await page.evaluate(() => window.__musicSwap.writes.length === 0 && window.__sdkPicks[0].multiple === false), 'Cancelling the single-file picker makes no edit')

  await page.evaluate(() => { window.__musicSwap.pick = 'file' })
  await openMenu()
  await page.click(PICK)
  await page.waitForSelector(ROOT + '[data-revision="2"]', { timeout: 8000 })
  const saved = await page.evaluate(() => ({ writes: window.__musicSwap.writes, items: window.__musicSwap.state.timelines[0].tracks.find(t => t.id === 'A1').items }))
  const [reg, apply] = saved.writes
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  PL.step(saved.writes.length === 2 && reg.url.endsWith('/audio/add') && equal(reg.body.paths, [path]) && !reg.body.place
    && apply.url.endsWith('/apply') && apply.body.expected_revision === 1 && apply.body.by === 'artist'
    && equal(apply.body.ops, [{ op: 'swap_music_source', timeline: cut.id, clip: music[0].id, ref: replacement }]),
  'Picker registers the file without placing it, then edits just the chosen clip at the shown revision')
  PL.step(equal(saved.items, [{ ...music[0], source: { kind: 'media', ref: replacement } }, music[1]]), 'Only the chosen music occurrence has a new source')

  await page.evaluate(() => { window.__musicSwap.pick = 'race' })
  await openMenu()
  await page.click(PICK)
  await page.getByText('The cut changed meanwhile (Hermes edited it). Your edit was not applied.', { exact: true }).waitFor({ timeout: 5000 })
  const race = await page.evaluate(() => window.__musicSwap.writes.filter(w => w.url.endsWith('/apply')).map(w => w.body.expected_revision))
  PL.step(equal(race, [1, 2]), 'A Cut change during file selection refuses the swap without retrying against new edits')
  await page.unroute(engineUrl, abortEngine)
}
