// The shot record on the page (lane w20-plan item 2): one read of POST /projects/shot-plan/read per project,
// refreshed on media.changed (a Keep for a shot, Hermes' continuo_shot_plan_write) and after every own write.
// Writes go through POST /projects/shot-plan/write with the revision last read. Lane w20-plan2 (architecture review
// finding 3): list changes are semantic ops (pictures_ops / elements_ops: add, remove, role, version, move), so a retry
// after plan_conflict applies them to the list as it is now and never drops another writer's picture; a fixed patch
// (details, camera, a whole list, the board order) is sent again only when what it names did not change meanwhile,
// else the conflict is surfaced. Reads and writes carry the project's request order (plan-sync.js): a late answer of
// another project, or older than the one shown, is dropped.
import { rest } from "../shared/api/runtime.js";
import { usePluginEvent } from "../shared/api/plugin-events.js";
import { useEffect, useRef, useState } from "../shared/util/react.js";
import { $planNotice, conflictAnswer, planTouches, useRequestOrder } from "./plan-sync.js";

const EMPTY = { revision: 0, shots: {}, board_order: {} }
const changed = { ok: false, reason_code: 'project_changed', message: 'Another project is open now; nothing was saved.' }

function useShotPlan(projectRef, visible = true) {
  const [plan, setPlan] = useState(EMPTY)
  const ref = useRef(EMPTY)
  const pid = projectRef && projectRef.project_id
  const order = useRequestOrder(pid || '')
  const show = (t, out) => { if (!order.show(t)) return false; ref.current = out; setPlan(out); return true }
  const read = async () => {
    if (!pid) return null
    const t = order.ticket()
    const out = await rest('/projects/shot-plan/read', { method: 'POST', body: { project_ref: projectRef }, timeoutMs: 20_000 }).catch(() => null)
    if (!order.live(t)) return null
    if (out && out.ok) show(t, out)
    return out
  }
  useEffect(() => { ref.current = EMPTY; setPlan(EMPTY); $planNotice.set(''); if (visible) void read() }, [pid, visible])
  usePluginEvent('media.changed', () => { if (visible) void read() })
  /** ``changes``: per-shot patches, or doc => patches (derived again from the fresh document after a conflict). */
  const write = async (changes, board = null) => {
    if (!pid) return null
    const derive = typeof changes === 'function' ? changes : null
    let list = derive ? derive(ref.current) : changes
    for (let attempt = 0; attempt < 3; attempt++) {
      const t = order.ticket()
      const body = { project_ref: projectRef, expected_revision: ref.current.revision || 0, changes: list || [] }
      if (board) body.board = board
      const out = await rest('/projects/shot-plan/write', { method: 'POST', body, timeoutMs: 20_000 }).catch(e => ({ ok: false, reason_code: 'unreachable', message: String((e && e.message) || e) }))
      if (!order.live(t)) return changed
      if (out && out.ok) { show(t, out); $planNotice.set(''); return out }
      // A refusal the route marks retryable (shot_marks_unavailable: the Media shot marks could not be read) saved
      // nothing and asks the artist to try again later: its own words go where a conflict shows, never sent again here.
      if (out && out.retryable && out.message) { $planNotice.set(out.message); return out }
      if (!out || out.reason_code !== 'plan_conflict') return out
      const before = ref.current
      const fresh = await read()
      if (!order.live(t)) return changed
      if (!fresh || !fresh.ok) return out
      if (derive) { list = derive(fresh); continue }
      const what = planTouches(list, board, before, fresh)
      if (what.length) { const answer = conflictAnswer('plan_conflict', what); $planNotice.set(answer.message); return answer }
    }
    return { ok: false, reason_code: 'plan_conflict', message: 'The plan kept changing; nothing was saved.' }
  }
  return { plan, read, write }
}

/** A shot's record or an empty one. */
const shotOf = (plan, id) => (plan && plan.shots && plan.shots[id]) || { details: {}, pictures: [], elements: [], camera: null }
/** The shot's primary picture (its first) as a Media item of the feed, else the old Media mark (shot:<id>). */
function primaryPicture(plan, items, id, fallback) {
  const rec = shotOf(plan, id)
  for (const p of rec.pictures || []) { const item = items.find(x => x.id === p.item && !x.rejected); if (item) return item }
  return fallback ? fallback(items, id) : null
}

export { primaryPicture, shotOf, useShotPlan }
