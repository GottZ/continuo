'use strict'
// Film Suite page-live section W47Authors (--only W47Authors), lane w47-q4 item 1 (w45-s23 High 3): the pane submits
// exactly the operation ids the Hermes tool allocated for its action (image_bridge enqueue_action operation_ids,
// __init__._enqueue_image_action). Through the fake bridge (an action the pane polls and acknowledges, as ImageKeys):
//  1) run_command "generate" with one id: the submit carries that id and the action id;
//  2) vary over two values with two ids: each cell's submit carries its own id, in order;
//  3) the artist's Generate click right after makes its own fresh id (not one of the tool's) and names no action.
// The backend half (only those ids are Hermes') is tests/backend/test_w47_q4_exact_authors.py.
module.exports = PL => async () => {
  const IM = '[data-slot="image"] ', q = s => IM + s, P = () => PL.page, at = 'W47Authors'
  const opId = () => 'imgop_' + Array.from({ length: 32 }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('')
  const agent = async (action, payload, operation_ids) => {
    for (let tryNo = 0; tryNo < 3; tryNo++) {
      await P().waitForFunction(() => window.__fake.bridge.pending.length === 0, null, { timeout: 4000 }).catch(() => {})
      const a = await P().evaluate(async ([action, payload, operation_ids]) => {
        const B = window.__fake.bridge
        const id = 'act_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('')
        const now = Date.now() / 1000
        B.pending.push({ schema: 'studio.image-ui-action/1', action_id: id, window_id: B.window, action, payload, operation_ids, expected_revision: B.revision, context_key: B.state.context_key, created_at: now, expires_at: now + 30 })
        for (let i = 0; i < 200; i += 1) { if (B.acks[id]) return { id, ack: B.acks[id] }; await new Promise(r => setTimeout(r, 50)) }
        return { id, ack: null }
      }, [action, payload, operation_ids])
      if (!a.ack || a.ack.reason_code !== 'image_state_conflict') return a
    }
    return null
  }
  const idle = () => P().waitForFunction(s => { const b = document.querySelector(s + '[data-testid="fim-generate"]'); const i = document.querySelector(s + '[data-testid="image-result"] img'); return b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && (!i || i.complete) }, IM, { timeout: 15000 }).catch(() => {})
  PL.frame = null
  await P().setViewportSize({ width: 1600, height: 1000 })
  await P().evaluate(() => { for (const k of Object.keys(window.__storage || {})) delete window.__storage[k]; window.__storage['filmSuite.page.module'] = 'image'; window.__storage['filmSuite.page.jobsOpen'] = false })
  PL.shootLive = false; PL.modelMode = 'ready'; PL.v2Mode = 'v2'; PL.liveMode = null
  await PL.install('full')
  await P().waitForSelector(q('[data-testid="fim-model"][data-source="catalog"]'), { timeout: 8000 }).catch(() => {})
  await P().fill(q('textarea[aria-label="Prompt"]'), 'a lighthouse at dusk')
  await idle()
  const subs = () => P().evaluate(() => window.__fake.submits.map(b => ({ op: b.operation_id, act: b.bridge_action_id || null })))
  // An action is addressed to the pane's window and carries its context_key; both exist only once the pane has
  // published its first /image/bridge/state (debounced after a render: 15 ms to 340 ms after install). Wait for exactly
  // that, bounded; a pane that never publishes fails here with what the bridge holds, not with a TypeError in agent().
  const published = await P().waitForFunction(() => { const B = window.__fake.bridge; return Boolean(B.window && B.state && typeof B.state.context_key === 'string') }, null, { timeout: 5000 }).then(() => true, () => false)
  const bridgeNow = await P().evaluate(() => { const B = window.__fake.bridge; return { posts: B.posts, window: B.window, context_key: B.state ? B.state.context_key : null, revision: B.revision } })
  PL.step(published, `${at} 0 the pane published its bridge state (window and context_key) within 5 s, before any agent action ${JSON.stringify(bridgeNow)}`)
  if (!published) return
  // 1) the palette Generate
  const n1 = (await subs()).length, gen = [opId()]
  const a1 = await agent('run_command', { id: 'generate' }, gen)
  await P().waitForFunction(n => window.__fake.submits.length > n, n1, { timeout: 8000 }).catch(() => {})
  const s1 = (await subs()).slice(n1)
  PL.step(a1 && a1.ack && a1.ack.ok && s1.length === 1 && s1[0].op === gen[0] && s1[0].act === a1.id, `${at} 1 the agent's Generate submits the operation id the tool allocated ${JSON.stringify({ ack: a1 && a1.ack && a1.ack.ok, gen, s1 })}`)
  await idle()
  // 2) Vary over two values: each cell its own id, in order
  const n2 = (await subs()).length, cells = [opId(), opId()]
  let a2 = null
  for (let i = 0; i < 20; i++) { a2 = await agent('vary', { variable: 'seed', values: [11, 12] }, cells); if (!(a2 && a2.ack && a2.ack.reason_code === 'image_busy')) break; await idle().catch(() => {}) } // the first run settles
  await P().waitForFunction(n => window.__fake.submits.length >= n + 2, n2, { timeout: 30000 }).catch(() => {})
  const s2 = (await subs()).slice(n2)
  PL.step(a2 && a2.ack && a2.ack.ok && s2.length === 2 && s2.map(s => s.op).join() === cells.join() && s2.every(s => s.act === a2.id), `${at} 2 each Vary cell submits its own allocated id, in order ${JSON.stringify({ ack: a2 && a2.ack && [a2.ack.ok, a2.ack.reason_code], cells, s2 })}`)
  await P().waitForFunction(s => { const v = document.querySelector(s + '[data-testid="fim-vary"]'); return !v || !/Stop/.test(v.textContent) }, IM, { timeout: 30000 }).catch(() => {})
  await idle()
  // 3) the artist's click right after: its own id, no action
  const n3 = (await subs()).length
  await P().click(q('[data-testid="fim-generate"]')).catch(() => {})
  await P().waitForFunction(n => window.__fake.submits.length > n, n3, { timeout: 8000 }).catch(() => {})
  const s3 = (await subs()).slice(n3)
  const tools = new Set([...gen, ...cells])
  PL.step(s3.length === 1 && /^imgop_[0-9a-f]{32}$/.test(s3[0].op) && !tools.has(s3[0].op) && s3[0].act === null, `${at} 3 the artist's Generate click makes its own id and names no action ${JSON.stringify(s3)}`)
  await PL.shot('w47-authors-1600-dark')
}
