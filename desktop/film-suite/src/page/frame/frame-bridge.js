// The frame's agent bridge (P12): Hermes reads which page is open, the project and the Script
// page (continuo_suite_state) and opens a page (continuo_suite_action open_page) through the
// SAME handler as a click on the bar. Transport like the Image/Music bridges: a heartbeat
// snapshot (POST /suite/bridge/state), named actions read on the bridge.action push hint (or
// polled when push is off) and acknowledged with what was applied.
// A backend without these routes answers not-ok or 404: the bridge then rests for a minute. A timeout or a dropped
// connection (a busy backend, e.g. while a project loads) is not a missing route: the next tick retries (FRM-028,
// measured: one 5 s timeout after open_project hid the window from Hermes for a minute).
import { rest } from "../../shared/api/runtime.js";
import { usePluginEvent, usePollInterval, usePushMode } from "../../shared/api/plugin-events.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";

const SUITE_BRIDGE_REST_MS = 60_000
// A failed heartbeat is sent again this soon, so the window stays fresh for Hermes (20 s) between 15 s heartbeats.
const SUITE_BRIDGE_RETRY_MS = 2_000
const routeMissing = e => (e && e.statusCode === 404) || /^404\b/.test(String((e && e.message) || e))
// Below the agent's 4 s ack wait, so one missed hint never withdraws an action.
const SUITE_BRIDGE_EVENT_ACTIONS_MS = 2_000
const newWindowId = () => 'win_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
// Actions already taken, per window id: the bridge on Start and the page's bridge after the decision share the id,
// so an action Start is still running when the page mounts is never run a second time by the page.
const SEEN = new Map()
const seenFor = id => { if (!SEEN.has(id)) SEEN.set(id, new Set()); return SEEN.get(id) }

// snapshot: studio.suite-ui-state/1 without the schema field; onAction(action) -> ack
// ({ ok, reason_code, message, applied }) or a promise of one.
// fixedId (FRM-028): the suite instance's window id, kept from Start to the decided page, so Hermes sees one
// window throughout (a second id would read as two connected windows for 20 s: suite_window_ambiguous).
function useSuiteBridge(snapshot, onAction, fixedId) {
  const [ownId] = useState(() => fixedId || newWindowId())
  const windowId = fixedId || ownId
  const state = useRef({ last: '', restUntil: 0, busy: false, again: false, seen: seenFor(windowId), alive: true, retry: null })
  useEffect(() => { state.current.alive = true; return () => { const s = state.current; s.alive = false; if (s.retry) { clearTimeout(s.retry); s.retry = null } } }, [])
  const latest = useRef(snapshot)
  latest.current = snapshot
  const handler = useRef(onAction)
  handler.current = onAction
  const heartbeatMs = usePollInterval(2_000, 15_000, { keepAlive: true })
  const mode = usePushMode()
  // Event mode: actions are read at once on the bridge.action hint, and polled every 2 s as the net
  // under it. The agent waits 4 s for the ack (_handle_suite_action); a hint that never reaches this
  // window (the tool runs in another process, U-43) left the action unread until it was withdrawn
  // (lane w11-shell M-166). Outside event mode: 1 s, as before.
  const actionsMs = mode === 'events' ? SUITE_BRIDGE_EVENT_ACTIONS_MS : 1_000

  const publish = async force => {
    const s = state.current
    // An unmounted bridge (Start once a project is chosen) never publishes its last state over its successor's.
    if (!s.alive || !rest || Date.now() < s.restUntil) return
    const body = JSON.stringify(latest.current)
    if (!force && body === s.last) return
    s.last = body
    try {
      const out = await rest('/suite/bridge/state', { method: 'POST', body: { window_id: windowId, state: { schema: 'studio.suite-ui-state/1', ...latest.current } }, timeoutMs: 5_000 })
      if (!out || out.ok !== true) { s.restUntil = Date.now() + SUITE_BRIDGE_REST_MS; s.last = '' }
    } catch (e) {
      s.last = ''
      if (routeMissing(e)) { s.restUntil = Date.now() + SUITE_BRIDGE_REST_MS; return }
      if (!s.retry) s.retry = setTimeout(() => { s.retry = null; void publish(true) }, SUITE_BRIDGE_RETRY_MS)
    }
  }
  const readActions = async () => {
    const s = state.current
    if (!rest || Date.now() < s.restUntil) return
    // A hint during a read is not dropped: the read in flight runs once more when it ends.
    if (s.busy) { s.again = true; return }
    s.busy = true
    s.again = false
    try {
      const out = await rest('/suite/bridge/actions', { method: 'POST', body: { window_id: windowId }, timeoutMs: 5_000 })
      if (!out || out.ok !== true) { s.restUntil = Date.now() + SUITE_BRIDGE_REST_MS; return }
      for (const action of Array.isArray(out.actions) ? out.actions : []) {
        if (!action || s.seen.has(action.action_id)) continue
        s.seen.add(action.action_id)
        let ack
        try { ack = await handler.current(action) } catch (e) { ack = { ok: false, reason_code: 'suite_action_failed', message: String((e && e.message) || e).slice(0, 240), applied: null } }
        // An action a person decides (delete_take: the artist's confirmation) answers { later: promise }; its ack goes out
        // once decided, and the window keeps reading other actions meanwhile.
        if (ack && ack.later && typeof ack.later.then === 'function') {
          const id = action.action_id
          void ack.later.catch(e => ({ ok: false, reason_code: 'suite_action_failed', message: String((e && e.message) || e).slice(0, 240), applied: null }))
            .then(late => rest('/suite/bridge/ack', { method: 'POST', body: { window_id: windowId, action_id: id, ack: late }, timeoutMs: 5_000 }).catch(() => null))
            .then(() => publish(true))
          continue
        }
        await rest('/suite/bridge/ack', { method: 'POST', body: { window_id: windowId, action_id: action.action_id, ack }, timeoutMs: 5_000 }).catch(() => null)
        void publish(true)
      }
    } catch (e) {
      if (routeMissing(e)) s.restUntil = Date.now() + SUITE_BRIDGE_REST_MS
    } finally {
      s.busy = false
    }
    if (s.again) void readActions()
  }
  const json = JSON.stringify(snapshot)
  useEffect(() => { void publish(false) }, [json])
  useEffect(() => {
    if (heartbeatMs == null) return undefined
    const t = setInterval(() => void publish(true), heartbeatMs)
    return () => clearInterval(t)
  }, [heartbeatMs])
  useEffect(() => {
    if (actionsMs == null) return undefined
    const t = setInterval(() => void readActions(), actionsMs)
    return () => clearInterval(t)
  }, [actionsMs])
  usePluginEvent('bridge.action', payload => {
    if (payload.surface && payload.surface !== 'suite') return
    if (payload.window_id && payload.window_id !== windowId) return
    state.current.restUntil = 0
    void readActions()
  })
  return windowId
}

export { newWindowId, useSuiteBridge };
