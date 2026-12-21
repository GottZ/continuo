// Elements and versions in the Script inspector (planning board round 2 panels 4/5/10, lane w20-plan item 6).
// An element (character, place, prop) is one record with freely named versions; each version has ordered pictures (the
// first = primary). Rows: a 32 px portrait (the first version's primary picture, else a calm tile with the initial),
// the name, the kind, the version menu. A click on the portrait arms the pick: the Media column shows (Cut's own
// request, $cutColumnRequest) and the next picture clicked there joins that version ($planPickRequest, set by the column
// as Cut's click sets $cutSourceRequest). A drop of a Media picture on the portrait does the same. One "+ Element" menu
// adds a character, a place or a prop (w20-plan2 A2). The version menu shows only from two versions on; "+" on the row
// (hover/focus) adds a version. The name keeps its width; the menu yields.
// On a shot (tab Shot) the Elements section lists the shot's elements with a version menu each; "+" adds one.
import { atom, cn, useValue } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { rest } from "../shared/api/runtime.js";
import { usePluginEvent } from "../shared/api/plugin-events.js";
import { useEffect, useRef, useState } from "../shared/util/react.js";
import { FilmSuiteThumb } from "../media/feed/normalize-media-item.js";
import { FwSection } from "../shared/ui/primitives/slider.js";
import { $cutColumnRequest } from "../timeline/view/timeline-panes.js";
import { $planNotice, ConflictNotice, conflictAnswer, same, useRequestOrder } from "./plan-sync.js";

// { id, kind, n } — a picture clicked in the Media column while Script is the page.
const $planPickRequest = atom(null)
const KIND_WORD = { character: 'Character', place: 'Place', prop: 'Prop' }
const versionWord = (v, i) => v.name || `Version ${i + 1}`

const EMPTY_ELS = { revision: 0, elements: [] }
const elementOf = (doc, ref) => ((doc && doc.elements) || []).find(e => e.id === ref || e.key === ref) || null

/** Elements of the project. Lane w20-plan2 (architecture review finding 3): reads and writes carry the project's request
 *  order (a late answer of another project is dropped); a write is doc => changes (derived again from the fresh read
 *  after elements_conflict, so another writer's picture or version stays) or fixed changes, sent again only when the
 *  elements they name did not change meanwhile, else the conflict is surfaced. */
function useElements(projectRef, visible = true) {
  const [doc, setDoc] = useState(EMPTY_ELS)
  const ref = useRef(doc)
  const pid = projectRef && projectRef.project_id
  const order = useRequestOrder(pid || '')
  const read = async () => {
    if (!pid) return null
    const t = order.ticket()
    const out = await rest('/projects/elements/read', { method: 'POST', body: { project_ref: projectRef }, timeoutMs: 20_000 }).catch(() => null)
    if (!order.live(t)) return null
    if (out && out.ok && order.show(t)) { ref.current = out; setDoc(out) }
    return out
  }
  useEffect(() => { ref.current = EMPTY_ELS; setDoc(EMPTY_ELS); if (visible) void read() }, [pid, visible])
  usePluginEvent('media.changed', () => { if (visible) void read() })
  usePluginEvent('script.changed', () => { if (visible) void read() })
  const write = async (changes, remove = []) => {
    if (!pid) return null
    const derive = typeof changes === 'function' ? changes : null
    let list = derive ? derive(ref.current) : changes
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!list) return null
      const t = order.ticket()
      const out = await rest('/projects/elements/write', { method: 'POST', body: { project_ref: projectRef, expected_revision: ref.current.revision || 0, changes: list, remove }, timeoutMs: 20_000 }).catch(() => null)
      if (!order.live(t)) return { ok: false, reason_code: 'project_changed', message: 'Another project is open now; nothing was saved.' }
      if (out && out.ok) { if (order.show(t)) { ref.current = out; setDoc(out) } $planNotice.set(''); return out }
      // A refusal (version_in_use, versions_invalid, ...) saved nothing: its own words go where a conflict shows, since
      // the callers (picture drop, New version, + Element) do not read the answer.
      if (out && out.reason_code !== 'elements_conflict') { if (out.message) $planNotice.set(out.message); return out }
      if (!out) return out
      const before = ref.current
      const fresh = await read()
      if (!fresh || !fresh.ok) return out
      if (derive) { list = derive(fresh); continue }
      const named = [...list.map(c => c.id || c.key), ...remove]
      const moved = named.filter(n => !same(elementOf(before, n), elementOf(fresh, n)))
      if (moved.length) { const answer = conflictAnswer('elements_conflict', moved.map(n => (elementOf(fresh, n) || { name: n }).name)); $planNotice.set(answer.message); return answer }
    }
    return { ok: false, reason_code: 'elements_conflict', message: 'The elements kept changing; nothing was saved.' }
  }
  /** Add a picture to one version (end of its list; the first stays primary), on the version as it is now. */
  const addPicture = (key, versionId, item) => write(d => {
    const el = elementOf(d, key)
    if (!el || !el.versions.some(v => v.id === versionId)) return null
    return [{ id: el.id, versions: el.versions.map(v => (v.id === versionId && !v.pictures.includes(item) ? { ...v, pictures: [...v.pictures, item] } : v)) }]
  })
  /** A new version at the end of the element's versions as they are now. */
  const addVersion = key => write(d => {
    const el = elementOf(d, key)
    return el ? [{ id: el.id, versions: [...el.versions, { name: `Version ${el.versions.length + 1}`, pictures: [] }] }] : null
  })
  return { doc, read, write, addPicture, addVersion }
}

function Portrait({ el, version, items, ownerScope, armed, onArm, onDrop }) {
  const pic = version && version.pictures.length ? items.find(x => x.id === version.pictures[0]) : null
  const [over, setOver] = useState(false)
  return jsx('button', { type: 'button', className: cn('fpl-portrait fw-b', armed && 'is-armed', over && 'is-drop'), 'data-testid': 'plan-portrait', 'data-key': el.key, 'data-picture': pic ? pic.id : undefined, 'aria-pressed': armed,
    title: `${el.name} · ${versionWord(version, el.versions.indexOf(version))}${pic ? ' · Primary' : ''} · pick a picture in Media`,
    onClick: () => onArm(el.key, version.id),
    onDragOver: e => { if ([...(e.dataTransfer.types || [])].includes('application/x-fsh-bin')) { e.preventDefault(); setOver(true) } },
    onDragLeave: () => setOver(false),
    onDrop: e => { setOver(false); const raw = e.dataTransfer.getData('application/x-fsh-bin'); if (!raw) return; e.preventDefault(); try { const p = JSON.parse(raw); if (p && p.kind === 'image') onDrop(el.key, version.id, p.id) } catch { /* not a picture */ } },
    children: pic ? jsx(FilmSuiteThumb, { ownerScope, item: pic, className: 'fpl-img' }) : jsxs('span', { className: 'fpl-initial', 'aria-hidden': 'true', children: [jsx('span', { className: 'fpl-ini-t', children: el.name.charAt(0) }, 'i'), jsx('span', { className: 'fpl-ini-plus', children: '+' }, 'p')] }) })
}

/** The Elements section of the Scene tab (nothing selected on a shot): every element, its portrait and versions. */
function ElementsSection({ els, items, ownerScope, open, onToggle }) {
  const [armed, setArmed] = useState(null) // {key, version}
  const [vsel, setVsel] = useState({})
  // The pick (Cut's pattern: the column sets the request, the page reads it): only a request newer than the arming counts.
  const req = useValue($planPickRequest)
  useEffect(() => {
    if (!req || !armed || req.kind !== 'image' || req.n <= armed.at) return
    const a = armed
    setArmed(null)
    void els.addPicture(a.key, a.version, req.id)
  }, [req])
  const arm = (key, version) => { setArmed(a => (a && a.key === key && a.version === version ? null : { key, version, at: Date.now() })); $cutColumnRequest.set($cutColumnRequest.get() + 1) }
  const list = els.doc.elements || []
  const addElement = kind => { const word = KIND_WORD[kind]; if (!word) return; let n = list.filter(e => e.kind === kind).length + 1; while (list.some(e => e.key === `${word} ${n}`.toLowerCase() || e.key === `${word} ${n}`)) n += 1; void els.write([{ key: `${word} ${n}`, name: `${word.toUpperCase()} ${n}`, kind }]) }
  const addVersion = el => void els.addVersion(el.id || el.key)
  return jsx(FwSection, { id: 'elements', icon: 'users', title: 'Elements', open, onToggle, testid: 'plan-sec-elements', value: list.length ? String(list.length) : 'none',
    children: jsxs('div', { className: 'fpl-els', 'data-testid': 'plan-elements', children: [
      jsx(ConflictNotice, {}, 'conflict'),
      ...list.map(el => {
        const vid = vsel[el.key] && el.versions.some(v => v.id === vsel[el.key]) ? vsel[el.key] : el.versions[0].id
        const version = el.versions.find(v => v.id === vid)
        return jsxs('div', { className: 'fpl-el', 'data-testid': 'plan-element', 'data-key': el.key, 'data-kind': el.kind, children: [
          jsx(Portrait, { el, version, items, ownerScope, armed: Boolean(armed && armed.key === el.key && armed.version === vid), onArm: arm, onDrop: (k, v, item) => void els.addPicture(k, v, item) }, 'p'),
          jsxs('span', { className: 'fpl-el-t', children: [jsx('span', { className: 'fpl-el-n', 'data-user-text': '1', children: el.name }, 'n'), jsx('span', { className: 'fpl-el-k', children: KIND_WORD[el.kind] }, 'k')] }, 't'),
          el.versions.length > 1 ? jsxs('select', { className: 'fw-select fpl-el-v', 'aria-label': `${el.name} version`, 'data-testid': 'plan-element-version', value: vid, title: 'Version', onChange: e => { if (e.target.value === '+') { addVersion(el); return } setVsel(s => ({ ...s, [el.key]: e.target.value })) }, children: [
            ...el.versions.map((v, i) => jsx('option', { value: v.id, children: versionWord(v, i), title: `${versionWord(v, i)} · ${v.pictures.length} ${v.pictures.length === 1 ? 'picture' : 'pictures'}` }, v.id)),
            jsx('option', { value: '+', children: 'New version' }, '+')
          ] }, 'v') : jsx('span', { className: 'fpl-el-v' }, 'v'),
          jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon fpl-el-addv', 'data-testid': 'plan-element-add-version', 'aria-label': `New version of ${el.name}`, title: 'New version', onClick: () => addVersion(el), children: '+' }, 'av')
        ] }, el.key)
      }),
      jsxs('select', { className: 'fw-select fpl-add-el', 'aria-label': 'New element', 'data-testid': 'plan-add-element', value: '', title: 'New element', onChange: e => addElement(e.target.value), children: [
        jsx('option', { value: '', children: '+ Element' }, '-'),
        ...['character', 'place', 'prop'].map(kind => jsx('option', { value: kind, children: KIND_WORD[kind] }, kind))
      ] }, 'add')
    ] }) }, 'elements')
}

/** The Elements section of a shot: its elements with a version each; "+" adds an element of the project. */
function ShotElements({ shotId, rec, els, onWrite, open, onToggle }) {
  const list = els.doc.elements || []
  const mine = rec.elements || []
  // w20-plan2 (review finding 3): one element per op, applied to the shot's list as it is on the server.
  const op = (o, m) => onWrite([{ shot: shotId, elements_ops: [{ op: o, ...(m.id ? { id: m.id } : {}), key: m.key, ...(m.version ? { version: m.version } : {}) }] }])
  return jsx(FwSection, { id: 'shot-elements', icon: 'users', title: 'Elements', open, onToggle, testid: 'plan-sec-shot-elements', value: mine.length ? String(mine.length) : 'none',
    children: jsxs('div', { className: 'fpl-els', children: [
      ...mine.map(m => {
        const el = list.find(e => e.key === m.key)
        if (!el) return null
        return jsxs('div', { className: 'fpl-el', 'data-testid': 'plan-shot-element', 'data-key': el.key, children: [
          jsx('span', { className: 'fpl-el-t', children: jsx('span', { className: 'fpl-el-n', 'data-user-text': '1', children: el.name }, 'n') }, 't'),
          jsx('select', { className: 'fw-select fpl-el-v', 'aria-label': `${el.name} version`, 'data-testid': 'plan-shot-element-version', value: m.version || el.versions[0].id, onChange: e => op('version', { ...m, version: e.target.value }), children: el.versions.map((v, i) => jsx('option', { value: v.id, children: versionWord(v, i) }, v.id)) }, 'v'),
          jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon', 'aria-label': `Take ${el.name} off this shot`, title: 'Take off this shot', onClick: () => op('remove', { id: m.id, key: m.key }), children: '×' }, 'x')
        ] }, el.key)
      }),
      list.some(e => !mine.some(m => m.key === e.key)) ? jsxs('select', { className: 'fw-select', 'aria-label': 'Add an element', 'data-testid': 'plan-shot-element-add', value: '', onChange: e => { const el = list.find(x => x.key === e.target.value); if (el) op('add', { id: el.id, key: el.key, version: el.versions[0].id }) }, children: [
        jsx('option', { value: '', children: '+ Element' }, '-'),
        ...list.filter(e => !mine.some(m => m.key === e.key)).map(e => jsx('option', { value: e.key, children: `${e.name} · ${KIND_WORD[e.kind]}` }, e.key))
      ] }, 'add') : null
    ] }) }, 'shot-elements')
}

const ELEMENTS_CSS = `
.fpl-els{display:flex;flex-direction:column;gap:6px}
.fpl-el{display:grid;grid-template-columns:auto minmax(0,max-content) minmax(0,1fr) auto;align-items:center;gap:8px;min-height:var(--fw-ctl-h)}
.fpl-el>.fpl-el-t:first-child{grid-column:1/3}
.fpl-portrait{position:relative;display:flex;align-items:center;justify-content:center;width:calc(var(--fw-ctl-h) + 4px);aspect-ratio:1;padding:0;border:0;border-radius:0;overflow:hidden;background:var(--fw-track);color:var(--fw-t2);font:inherit;font-weight:600;cursor:pointer}
.fpl-portrait.is-armed,.fpl-portrait.is-drop{box-shadow:0 0 0 2px var(--fw-t1)}
.fpl-portrait:focus-visible{outline:2px solid var(--fw-accent-ring,var(--ui-accent));outline-offset:1px}
.fpl-initial{display:grid;place-items:center}
.fpl-initial>span{grid-area:1/1}
.fpl-ini-plus{visibility:hidden}
.fpl-portrait:hover .fpl-ini-t,.fpl-portrait.is-armed .fpl-ini-t{visibility:hidden}
.fpl-portrait:hover .fpl-ini-plus,.fpl-portrait.is-armed .fpl-ini-plus{visibility:visible}
.fpl-el-t{display:flex;flex-direction:column;min-width:0}
.fpl-el-n{overflow-wrap:anywhere;color:var(--ui-text-primary)} /* w20-plan2 A2: a long name wraps, never cut */
.fpl-conflict{padding:6px 8px;border-left:2px solid var(--fw-t2);background:var(--fw-track);color:var(--ui-text-secondary);font-size:var(--fw-fs-meta,.6875rem);overflow-wrap:anywhere} /* review finding 3: a surfaced conflict, quiet */
.fpl-el-k{font-size:var(--fw-fs-meta,.6875rem);color:var(--ui-text-secondary)}
.fpl-el-v{min-width:0;max-width:120px;justify-self:end}
.fpl-el-addv{visibility:hidden}
.fpl-el:hover .fpl-el-addv,.fpl-el:focus-within .fpl-el-addv{visibility:visible}
.fpl-add-el{align-self:start;width:auto}
`

export { $planPickRequest, ELEMENTS_CSS, ElementsSection, ShotElements, useElements }
