// Delete a take (the Video page's take strip and Media: right click, the menu key or Shift+F10 > Delete…; Hermes:
// continuo_suite_action delete_take shows this same confirmation). The backend does the work in one call
// (POST /takes/delete, routes/generation/take_delete_1.py): the take's own files go to the trash of the computer they are
// on (never erased; the take file first, and when it cannot go nothing has changed), then the take is recorded as removed
// and every view leaves it out. The take keeps its place in the Video page's list, so no other take is renumbered.
import { atom, useValue } from "@hermes/plugin-sdk";
import { rest } from "../../shared/api/runtime.js";
import { usePluginEvent } from "../../shared/api/plugin-events.js";
import { $mediaFeedStale, $shootTakeLabels } from "../../shared/api/state.js";
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { formatBytes } from "../../shared/util/paths/is-url.js";
import { useEffect, useMemo, useRef, useState } from "../../shared/util/react.js";
import { SHOT_PICKER_CSS } from "../../media/column/media-shot-picker.js";
import { jsx, jsxs } from "react/jsx-runtime";

const TAKE_ID = /^(studio:[0-9a-f-]{32,36}|local-[A-Za-z0-9_.:-]{1,90})$/

/** A take the delete service knows: a take of the ledger or a take the page refused before it was sent. */
const isDeletableTakeId = id => TAKE_ID.test(String(id || ''))

// The removed take ids per owner scope, as the backend last answered them (plus this page's own deletes).
const $removedTakes = atom({})

const reading = new Map() // one read per scope at a time (many views ask at once)

async function readRemovedTakes(ownerScope) {
  if (!ownerScope) return
  if (reading.has(ownerScope)) return reading.get(ownerScope)
  const run = rest('/takes/removed', { method: 'POST', body: { owner_scope: ownerScope }, timeoutMs: 15_000 }).catch(() => null)
    .then(out => { if (out && Array.isArray(out.take_ids)) $removedTakes.set({ ...$removedTakes.get(), [ownerScope]: out.take_ids }) })
    .finally(() => reading.delete(ownerScope))
  reading.set(ownerScope, run)
  return run
}

/** Whether a take (or a ref of a cut: studio:…, local-…) is deleted in this scope, as the page last read it. The one
 *  question every view asks: the take strip, Media, compare, and Cut's takes of a place (Swap take), where a deleted
 *  take stays listed as deleted and can no longer be selected. */
function isTakeRemoved(ownerScope, ref) {
  return Boolean(ownerScope && ref && ($removedTakes.get()[ownerScope] || []).includes(ref))
}

function markTakeRemoved(ownerScope, id) {
  const map = $removedTakes.get()
  const list = map[ownerScope] || []
  if (!list.includes(id)) $removedTakes.set({ ...map, [ownerScope]: [...list, id] })
}

/** The removed take ids of the scope (a Set); read once per scope and again when Media changes. */
function useRemovedTakes(ownerScope) {
  const map = useValue($removedTakes)
  useEffect(() => { void readRemovedTakes(ownerScope) }, [ownerScope])
  usePluginEvent('media.changed', () => { void readRemovedTakes(ownerScope) })
  return useMemo(() => new Set(map[ownerScope] || []), [map, ownerScope])
}

// Hermes' delete_take (continuo_suite_action): the open page shows this same confirmation; the artist decides, and the
// answer goes back to the tool. One request at a time; TakeDeleteHost (mounted once by the frame) shows it.
const $takeDeleteRequest = atom(null)

/** Ask for the confirmation from outside the page's own menus; resolves the suite bridge's ack once the artist decided
 *  (deleted, cancelled) or the confirmation shows a refusal. */
function requestTakeDelete(ownerScope, takeId, by = 'hermes') {
  if ($takeDeleteRequest.get()) return Promise.resolve({ ok: false, reason_code: 'delete_busy', message: 'Another Delete confirmation is open.', applied: { take_id: takeId, outcome: 'refused' } })
  if (!ownerScope) return Promise.resolve({ ok: false, reason_code: 'no_scope', message: 'No project or Loose work is open.', applied: { take_id: takeId, outcome: 'refused' } })
  return new Promise(resolve => { $takeDeleteRequest.set({ ownerScope, takeId, by, resolve }) })
}

function TakeDeleteHost() {
  const request = useValue($takeDeleteRequest)
  const labels = useValue($shootTakeLabels) || {}
  if (!request) return null
  return jsx(TakeDeleteDialog, { ownerScope: request.ownerScope, take: { id: request.takeId, label: labels[request.takeId] || '' }, by: request.by,
    onOutcome: ack => request.resolve(ack), onDeleted: () => {}, onClose: () => $takeDeleteRequest.set(null) }, request.takeId)
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
// A take's companions next to its file: the settings it was made with, and for a continuable take its continuation data.
const FILE_ROLE = { recipe: 'Its settings file', context: 'Its continuation data' }

async function planFor(ownerScope, takeId) {
  return rest('/takes/delete/plan', { method: 'POST', body: { owner_scope: ownerScope, take_id: takeId }, timeoutMs: 60_000 })
    .catch(error => ({ ok: false, reason_code: 'unavailable', message: /\b404\b/.test(String(error && error.message)) ? 'This Continuo backend cannot delete takes.' : String((error && error.message) || error) }))
}

/** Run a confirmed delete: one backend call plans again (the take may have joined a cut meanwhile), moves the files to
 *  the trash and records the take; a refusal says why and nothing has changed. `notes` are the backend's sentences about
 *  a file that is gone although the trash answered otherwise (Windows removed it without the Recycle Bin). */
async function runTakeDelete(ownerScope, takeId) {
  const out = await rest('/takes/delete', { method: 'POST', body: { owner_scope: ownerScope, take_id: takeId }, timeoutMs: 180_000 })
    .catch(error => ({ ok: false, reason_code: 'unavailable', message: String((error && error.message) || error) }))
  if (!out || !out.ok) return { ok: false, code: (out && out.reason_code) || 'unavailable', message: (out && out.message) || 'The take cannot be deleted.' }
  return { ok: true, left: Array.isArray(out.left) ? out.left : [], notes: Array.isArray(out.notes) ? out.notes.filter(note => typeof note === 'string') : [] }
}

function usedLines(used, labels) {
  if (!used) return []
  const name = item => labels[item.take_id] || item.label || 'Take'
  return [
    ...(used.cuts || []).map((cut, i) => ({ key: 'cut:' + i, text: `In the cut “${cut.name}” · ${plural(cut.clips, 'clip', 'clips')}`, cut: true })),
    ...(used.slots || []).map((slot, i) => ({ key: 'slot:' + i, text: `The take that plays at “${slot}” in Cut`, cut: true })),
    ...(used.alternatives || []).map((slot, i) => ({ key: 'alt:' + i, text: `One of the other takes of “${slot}” in Cut (stays listed there as deleted)` })),
    used.made_from_it && used.made_from_it.length ? { key: 'made', text: `Made from it: ${used.made_from_it.map(name).join(', ')} (they stay)` } : null,
    used.comparisons ? { key: 'cmp', text: `In ${plural(used.comparisons, 'comparison', 'comparisons')}${used.decided ? ` · ${used.decided} decided` : ''} (kept as history)` } : null,
    ...(used.references || []).map((ref, i) => ({ key: 'ref:' + i, text: `Named ${ref}` })),
    ...(used.chains || []).map((chain, i) => ({ key: 'chain:' + i, text: `In the shot chain “${chain}”` })),
    // 1.3.0 takes per place: a place job's result that is not among its place's takes yet, a place job asked for while it played.
    ...(used.place_jobs || []).map((job, i) => ({ key: 'place-job:' + i, text: job.role === 'result'
      ? `A new take for “${job.place}” in Cut, still to join its takes (once deleted it is not added)`
      : `A new take for “${job.place}” in Cut was asked for while this take played there (that take still arrives)` })),
    // What could not be looked at is said as it is (a project whose cuts could not be read).
    ...(used.unchecked || []).map((fact, i) => ({ key: 'unchecked:' + i, text: `Not checked: ${fact}`, unchecked: true }))
  ].filter(Boolean)
}

/** The confirmation: what goes to the trash, where the take is used, what stops it. Cancel is the default. */
function TakeDeleteDialog({ ownerScope, take, onClose, onDeleted, returnTo = null, onOutcome = null, by = 'artist' }) {
  const labels = useValue($shootTakeLabels) || {}
  const [plan, setPlan] = useState(null)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const [left, setLeft] = useState(null)
  const [notes, setNotes] = useState([])
  const ref = useRef(null)
  // The answer to whoever asked (Hermes through delete_take): told once, the first fact that decides it.
  const told = useRef(false)
  const tell = (ok, outcome, reasonCode = null, message = null, extra = {}) => {
    if (told.current || !onOutcome) return
    told.current = true
    onOutcome({ ok, reason_code: reasonCode, message: message ? String(message).slice(0, 240) : null, applied: { take_id: take.id, outcome, ...extra } })
  }
  // Focus goes back to the take the menu was opened on (the menu itself is gone by now); `returnTo` is that element or
  // finds it again (a Media tile re-renders).
  const close = () => {
    tell(false, 'cancelled', 'cancelled', 'The artist cancelled.')
    onClose(); const back = typeof returnTo === 'function' ? returnTo() : returnTo; if (back && typeof back.focus === 'function' && back.isConnected) back.focus()
  }
  useEffect(() => {
    let live = true
    void (async () => {
      const answer = await planFor(ownerScope, take.id)
      if (!live) return
      if (!answer.ok && answer.reason_code === 'take_removed') { markTakeRemoved(ownerScope, take.id); onDeleted(take.id); tell(true, 'deleted', null, null, { left: [], already: true }); close(); return }
      setPlan(answer)
      if (!answer.ok) tell(false, 'refused', answer.reason_code || 'unavailable', answer.message)
      else if (answer.blocked) tell(false, 'refused', answer.blocked.reason_code, answer.blocked.message)
    })()
    const cancel = ref.current && ref.current.querySelector('[data-testid="take-delete-cancel"]')
    if (cancel) cancel.focus()
    return () => { live = false }
  }, [ownerScope, take.id])
  useEffect(() => {
    const key = event => { if (event.key === 'Escape' && !busy) { event.preventDefault(); event.stopPropagation(); close() } }
    document.addEventListener('keydown', key, true)
    return () => document.removeEventListener('keydown', key, true)
  }, [busy])
  const run = async () => {
    setBusy(true); setIssue('')
    const out = await runTakeDelete(ownerScope, take.id)
    setBusy(false)
    // A refusal (no recycle bin on that drive, the file in use, the take joined a cut): nothing has changed.
    if (!out.ok) { setIssue(out.message); tell(false, 'refused', out.code, out.message); setPlan(await planFor(ownerScope, take.id)); return }
    markTakeRemoved(ownerScope, take.id)
    $mediaFeedStale.set($mediaFeedStale.get() + 1)
    onDeleted(take.id)
    tell(true, 'deleted', null, null, { left: out.left, notes: out.notes })
    // Files left in place, or a file Windows removed without the Recycle Bin: the dialog stays and says so.
    if (out.left.length || out.notes.length) { setLeft(out.left); setNotes(out.notes); return }
    close()
  }
  const files = plan && plan.ok ? plan.files || [] : []
  const lines = plan && plan.ok ? usedLines(plan.used, labels) : []
  const blocked = plan && plan.ok ? plan.blocked : null
  const why = left ? '' : !plan ? 'Delete · Reading the take' : !plan.ok ? `Delete · ${plan.message || 'Not available'}` : blocked ? `Delete · ${blocked.message}`
    : busy ? 'Delete · Moving to the trash' : ''
  const title = take.label || 'this take'
  return jsxs('div', { className: 'fmc-scrim', 'data-testid': 'take-delete-scrim', onPointerDown: event => { if (event.target === event.currentTarget && !busy) close() }, children: [
    jsx('style', { children: SHOT_PICKER_CSS + TAKE_DELETE_CSS }, 'css'),
    jsxs('div', { ref, className: 'fmc-picker ftd', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': `Delete ${title}`, 'data-testid': 'take-delete', 'data-take-id': take.id, children: [
      jsx('p', { className: 'ftd-t', children: left ? `${title} deleted` : `Delete ${title}?` }, 't'),
      by === 'hermes' && !left ? jsx('p', { className: 'ftd-row ftd-hermes', 'data-testid': 'take-delete-by', children: 'Hermes asks to delete this take' }, 'by') : null,
      left && left.length ? jsxs('div', { className: 'ftd-sec', 'data-testid': 'take-delete-left', children: [
        jsx('p', { className: 'ftd-h', children: 'Left in place' }, 'h'),
        ...left.map(name => jsx('p', { className: 'ftd-row', children: FILE_ROLE[((plan && plan.files) || []).find(file => file.name === name)?.role] || name }, name))
      ] }, 'left') : null,
      ...(left ? notes.map((note, i) => jsx('p', { className: 'ftd-why', role: 'alert', 'data-testid': 'take-delete-note', children: note }, 'note:' + i)) : []),
      !left && plan && plan.ok ? jsxs('div', { className: 'ftd-sec', 'data-testid': 'take-delete-files', children: [
        jsx('p', { className: 'ftd-h', children: 'To the trash' }, 'h'),
        ...(files.length ? files.map(file => jsx('p', { className: 'ftd-row', 'data-testid': 'take-delete-file', 'data-role': file.role, 'data-present': file.present ? 'true' : 'false',
          // The take file by its name (the project's naming rule, the artist's words); its two companions by what they are.
          ...(file.role === 'take' ? { 'data-user-text': '1', title: file.path } : {}),
          children: `${FILE_ROLE[file.role] || file.name} · ${file.present ? formatBytes(file.bytes) || '1 KB' : 'already gone'}` }, file.role + ':' + file.name))
          // An earlier delete moved this take's file and stopped; a newer take now has a file under the same name.
          : plan.path_reused ? [jsx('p', { className: 'ftd-row ftd-m', 'data-testid': 'take-delete-reused', children: 'The file under its name belongs to a newer take and stays' }, 'reused')]
          : [jsx('p', { className: 'ftd-row ftd-m', children: 'No files' }, 'none')]),
        // True of every delete, so said with every one Delete can do (not when something stops it).
        blocked ? null : jsx('p', { className: 'ftd-row ftd-m', 'data-testid': 'take-delete-stays', children: 'The take stays deleted in Continuo even if its files are put back from the trash' }, 'stays')
      ] }, 'files') : null,
      !left && lines.length ? jsxs('div', { className: 'ftd-sec', 'data-testid': 'take-delete-used', children: [
        jsx('p', { className: 'ftd-h', children: 'Used' }, 'h'),
        ...lines.map(line => jsx('p', { className: line.unchecked ? 'ftd-row ftd-m' : 'ftd-row', 'data-cut': line.cut ? 'true' : undefined, 'data-unchecked': line.unchecked ? 'true' : undefined, children: line.text }, line.key))
      ] }, 'used') : null,
      !left && plan && !plan.ok ? jsx('p', { className: 'ftd-why', role: 'alert', 'data-testid': 'take-delete-why', children: plan.message }, 'np') : null,
      !left && blocked ? jsx('p', { className: 'ftd-why', role: 'alert', 'data-testid': 'take-delete-why', 'data-code': blocked.reason_code, children: blocked.message }, 'blk') : null,
      issue ? jsx('p', { className: 'ftd-why', role: 'alert', 'data-testid': 'take-delete-issue', children: issue }, 'i') : null,
      jsxs('div', { className: 'ftd-b', children: left ? [
        jsx(FwButton, { variant: 'secondary', 'data-testid': 'take-delete-ok', onClick: close, children: 'OK' }, 'ok')
      ] : [
        jsx(FwButton, { variant: 'secondary', 'data-testid': 'take-delete-cancel', disabled: busy, disabledReason: busy ? 'Cancel · Moving to the trash' : '', onClick: close, children: 'Cancel' }, 'n'),
        jsx(FwButton, { variant: 'danger', 'data-testid': 'take-delete-yes', disabled: Boolean(why), disabledReason: why, onClick: run, children: 'Delete' }, 'y')
      ] }, 'b')
    ] }, 'd')
  ] })
}

/** The take strip's own menu (right click, the menu key or Shift+F10 on a take): the same look as Media's item menu. */
function TakeMenu({ at, take, running, onDelete, onClose, returnTo = null }) {
  const ref = useRef(null)
  const [pos, setPos] = useState({ x: at.x, y: at.y })
  useEffect(() => {
    const box = ref.current
    if (box && typeof window !== 'undefined') {
      const r = box.getBoundingClientRect()
      setPos({ x: Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4)) })
    }
    const first = box && box.querySelector('[role="menuitem"]')
    if (first) first.focus()
    const key = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); if (returnTo && returnTo.isConnected) returnTo.focus() } }
    const down = event => { if (ref.current && !ref.current.contains(event.target)) onClose() }
    document.addEventListener('keydown', key, true)
    document.addEventListener('pointerdown', down, true)
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', down, true) }
  }, [])
  const off = running ? 'Delete · The take is not finished' : ''
  return jsxs('div', { ref, className: 'fmc-menu', role: 'menu', 'aria-label': take.label || 'Take', 'data-testid': 'fsh-take-menu', style: { left: pos.x, top: pos.y }, children: [
    jsx('style', { children: SHOT_PICKER_CSS }, 'css'),
    jsx('button', { type: 'button', role: 'menuitem', className: 'fmc-mi fw-b', 'data-testid': 'fsh-take-menu-delete', 'aria-disabled': off ? 'true' : undefined, title: off || `Delete ${take.label || 'this take'}…`,
      onClick: () => { if (off) return; onClose(); onDelete(take) }, children: 'Delete…' }, 'delete')
  ] })
}

const TAKE_DELETE_CSS = `
.ftd{gap:10px}
.ftd-t{margin:0;color:var(--ui-text-primary);font-weight:600;font-size:var(--fw-fs-title)}
.ftd-sec{display:flex;flex-direction:column;gap:2px}
.ftd-h{margin:0;color:var(--fw-t3);font-size:var(--fw-fs-meta);font-weight:600}
.ftd-row{margin:0;color:var(--ui-text-primary);font-size:var(--fw-fs);overflow-wrap:anywhere}
.ftd-m{color:var(--fw-t2)}
.ftd-hermes{color:var(--fw-hermes)}
.ftd-why{display:flex;flex-direction:column;align-items:flex-start;gap:6px;margin:0;color:var(--fw-warn);font-size:var(--fw-fs)}
.ftd-b{display:flex;justify-content:flex-end;gap:6px}
`

export { $removedTakes, $takeDeleteRequest, TakeDeleteDialog, TakeDeleteHost, TakeMenu, isDeletableTakeId, isTakeRemoved, markTakeRemoved, readRemovedTakes, requestTakeDelete, runTakeDelete, useRemovedTakes };
