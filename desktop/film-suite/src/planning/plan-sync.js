// Planning reads and writes that stay with their project (lane w20-plan2, architecture review finding 3).
// * Request order (after project-session.js's restore token): every read and write takes a ticket of the current
//   generation (the project id, plus the scene for previz). A generation change (another project, another scene)
//   makes every older ticket stale; a stale answer is dropped, and so is a read older than one already shown. A late
//   read of project A never shows in project B; a write answered after the switch returns project_changed.
// * Conflicts: a write is either a function of the current document (doc => changes, re-derived from the fresh read on
//   a conflict, so another writer's addition survives) or a fixed patch. A fixed patch is sent again only when nothing
//   it names changed meanwhile (``touches`` compares the fields before and after the fresh read); otherwise the
//   conflict is surfaced (``conflictNotice``) and nothing is sent.
import { atom, useValue } from "@hermes/plugin-sdk";
import { jsx } from "react/jsx-runtime";
import { useRef } from "../shared/util/react.js";

// The last surfaced conflict of the planning stores (shown by the panel that wrote; cleared by the next saved write).
const $planNotice = atom('')

/** Tickets for one generation key (a string); see the module note. Pure state in a ref, no render. */
function useRequestOrder(key) {
  const st = useRef(null)
  if (st.current === null) st.current = { key, gen: 0, seq: 0, shown: 0 }
  if (st.current.key !== key) st.current = { key, gen: st.current.gen + 1, seq: st.current.seq, shown: st.current.seq }
  const s = st.current
  return {
    ticket: () => { s.seq += 1; return { gen: s.gen, seq: s.seq } },
    live: t => t.gen === st.current.gen,
    /** True when the answer of ticket ``t`` may be shown (same generation, not older than what is shown). */
    show: t => { const c = st.current; if (t.gen !== c.gen || t.seq < c.shown) return false; c.shown = t.seq; return true },
  }
}

const same = (a, b) => JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b)

/** Shot-plan changes a retry may not send again: the fields they replace that changed between ``before`` and ``after``.
 *  Ops (pictures_ops / elements_ops) and the board's add are semantic and always safe; details compare per key. */
function planTouches(changes, board, before, after) {
  const rec = (doc, id) => ((doc && doc.shots) || {})[id] || {}
  const out = []
  for (const c of changes || []) {
    const a = rec(before, c.shot), b = rec(after, c.shot)
    for (const k of Object.keys(c.details || {})) if (!same((a.details || {})[k], (b.details || {})[k])) out.push(`${k} of the shot`)
    for (const k of ['pictures', 'elements', 'camera']) if (k in c && !same(a[k], b[k])) out.push(`${k} of the shot`)
  }
  if (board && !same(((before && before.board_order) || {})[board.scene], ((after && after.board_order) || {})[board.scene])) out.push('the board order')
  return out
}

const conflictAnswer = (code, what) => ({ ok: false, reason_code: code, conflict: true,
  message: `Changed elsewhere meanwhile (${[...new Set(what)].join(', ')}). Nothing was saved; this shows the other change now.` })

/** The quiet notice a surfaced conflict leaves (no modal; it goes with the next saved change). */
function ConflictNotice() {
  const notice = useValue($planNotice)
  return notice ? jsx('div', { className: 'fpl-conflict', role: 'status', 'data-testid': 'plan-conflict', children: notice }) : null
}

/** The shot plan answer's optional warning: the Media shot marks could not be read, so
 *  the record shown is partial, not empty (a picture known only from a mark cannot show). It is part of the answer
 *  shown, so it lasts exactly as long as the uncertainty and goes with the first answer read without it. */
function MarksWarning({ plan }) {
  const w = plan && plan.warning
  return w && w.message ? jsx('div', { className: 'fpl-conflict', role: 'status', 'data-testid': 'plan-marks-warning', 'data-code': w.code || undefined, children: w.message }) : null
}

export { $planNotice, ConflictNotice, MarksWarning, conflictAnswer, planTouches, same, useRequestOrder }
