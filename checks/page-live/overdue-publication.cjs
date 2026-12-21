'use strict'
// An overdue picture publication from /jobs/list, not an engine or network call.
const fs = require('fs'), path = require('path')
const { FRAME_FAKE, frameData, seedScript } = require('../lib/frame-fake.cjs')
module.exports = PL => async () => {
  const page = PL.page, LIST = '[data-testid="film-suite-jobs"]', BAR = '[data-testid="frame-bar"]'
  const LIGHT = /const LIGHT = '([^']+)'/.exec(fs.readFileSync(path.join(__dirname, 'shoot-continue.cjs'), 'utf8'))[1]
  const fake = `(() => { const base = window.fakeRest; window.fakeRest = (u, o) => {
    const b = (o && o.body) || {};
    if (u === '/projects/recent') return Promise.resolve({ projects: [{ project_id: 'prj_' + '7'.repeat(32), name: 'Harbour', available: true }] });
    if (u === '/projects/open-recent') return Promise.resolve({ project: { project_id: b.project_id, name: 'Harbour', revision: 1, approved_roots: ['D:/harbour'] }, shoot: { revision: 1, state: {} } });
    if (u === '/jobs/list') return Promise.resolve(base(u, o)).then(r => ({...r, jobs: [{module: 'image', job_id: 'w47-picture', state: 'done', raw_state: 'ingested', label: 'Harbour picture', collect_error: 'TimeoutError', collect_code: 'publication-overdue'}, {module: 'image', job_id: 'w47-fetch', state: 'done', raw_state: 'ready', label: 'Quay picture', collect_error: 'TimeoutError', collect_code: 'collect-deadline'}, ...((r && r.jobs) || [])]}));
    return base(u, o) } })()`
  await page.setViewportSize({width: 1600, height: 1000})
  PL.frame = null; PL.shootLive = false
  await page.evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'shoot'; window.__storage['filmSuite.page.jobsOpen'] = false })
  await PL.install('full', { keepChooser: true, session: null, before: [seedScript(frameData()), FRAME_FAKE, fake] })
  await page.waitForSelector('[data-testid="project-start"] [data-testid="project-recent"]', {timeout: 8000})
  await page.click('[data-testid="project-start"] [data-testid="project-recent"]')
  await page.waitForSelector(BAR + ' [data-testid="film-suite-jobs-toggle"]', {timeout: 10000})
  await page.click(BAR + ' [data-testid="film-suite-jobs-toggle"]')
  await page.waitForSelector(LIST + ' [data-job-id="w47-picture"]', {timeout: 12000})
  for (const [width, height] of [[1600, 1000], [496, 790]]) {
    await page.setViewportSize({width, height})
    for (const light of [false, true]) {
      await page.evaluate(([on, css]) => { let s = document.getElementById('w47-light'); if (on && !s) { s = document.createElement('style'); s.id = 'w47-light'; s.textContent = css; document.head.appendChild(s) } if (!on && s) s.remove() }, [light, LIGHT])
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
      const details = await page.locator(LIST + ' [data-job-id="w47-picture"]').evaluate(row => [...row.querySelectorAll('.fsp-job-status')].map(e => ({text: e.textContent.trim(), clipped: e.scrollWidth > e.clientWidth + 1})))
      PL.step(details.some(d => d.text === 'Still saving into Media' && !d.clipped), `W47Publication ${width} ${light ? 'light' : 'dark'} ${JSON.stringify(details)}`)
      // w47-q4 item 2: a fetch the list deadline cut says so plainly, never "saving".
      const fetch = await page.locator(LIST + ' [data-job-id="w47-fetch"]').evaluate(row => [...row.querySelectorAll('.fsp-job-status')].map(e => ({text: e.textContent.trim(), clipped: e.scrollWidth > e.clientWidth + 1, w: e.clientWidth, need: e.scrollWidth})))
      PL.step(fetch.some(d => d.text === 'Image delayed · Automatic fetch on next check' && !d.clipped) && !fetch.some(d => /saving/i.test(d.text)), `W47Publication fetch deadline ${width} ${light ? 'light' : 'dark'} ${JSON.stringify(fetch)}`)
      await PL.shot(`w47-publication-${width}-${light ? 'light' : 'dark'}`)
    }
  }
  await page.keyboard.press('Escape')
}
