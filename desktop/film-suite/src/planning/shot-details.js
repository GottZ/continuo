// Shot details in the Script inspector (planning board round 2 panel 3, lane w20-plan item 5; StudioBinder's shot list
// fields, ShotDeck's terms). Tab "Shot" when a shot is selected (Board click, Hermes' script.shot): head = number + shot
// text, scene right; sections Pictures (the shot's pictures with their role; the one place a picture shows: never also in
// the head) · Details (Size, Type, Angle, Movement, Equipment, Lens, Duration, Notes; every field optional) · Elements
// (the shot's elements with their version, item 6). Menus are the one select block (.fw-select) with the code first.
// Owner fixes: MCS = Medium Close Shot, Full Shot, Drone under Equipment (not a movement), lens 18-135 or Custom mm.
import { useEffect, useState } from "../shared/util/react.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { FilmSuiteThumb } from "../media/feed/normalize-media-item.js";
import { InspectorHead } from "../shared/ui/components/inspector.js";
import { FwNumber, FwSection } from "../shared/ui/primitives/slider.js";
import { SHOT_FIELDS, SHOT_LENSES, SHOT_ROLES, SHOT_VOCAB, durText, shotCodes } from "./shot-vocab.js";
import { shotOf } from "./shot-plan-store.js";
import { ConflictNotice, MarksWarning } from "./plan-sync.js";

const NONE = ''
const CUSTOM = 'custom'

function Row({ label, children, testid, multi = false }) {
  return jsxs('div', { className: multi ? 'fw-prow fw-prow-2' : 'fw-prow', 'data-testid': testid, children: [jsx('span', { className: 'fw-lbl', children: label }, 'l'), jsx('div', { className: 'fw-pctl', children }, 'c')] })
}

function CodeSelect({ field, label, value, onChange }) {
  const rows = SHOT_VOCAB[field]
  return jsxs('select', { className: 'fw-select', 'aria-label': label, 'data-testid': `plan-${field}`, 'data-field': field, value: value || NONE, title: label, onChange: e => onChange(e.target.value || null), children: [
    jsx('option', { value: NONE, children: '—' }, '-'),
    ...rows.map(([code, name]) => jsx('option', { value: code, children: field === 'size' ? (code === 'INSERT' ? name : `${code} · ${name}`) : name }, code))
  ] })
}

function LensRow({ value, onChange }) {
  const fixed = SHOT_LENSES.includes(value)
  const [custom, setCustom] = useState(value != null && !fixed)
  useEffect(() => { if (value != null && !SHOT_LENSES.includes(value)) setCustom(true) }, [value])
  const choice = value == null && !custom ? NONE : custom ? CUSTOM : String(value)
  return jsxs('div', { className: 'fpl-lens', children: [
    jsxs('select', { className: 'fw-select', 'aria-label': 'Lens', 'data-testid': 'plan-lens', value: choice, title: 'Lens', onChange: e => { const v = e.target.value; if (v === CUSTOM) { setCustom(true); return } setCustom(false); onChange(v === NONE ? null : Number(v)) }, children: [
      jsx('option', { value: NONE, children: '—' }, '-'),
      ...SHOT_LENSES.map(mm => jsx('option', { value: String(mm), children: `${mm} mm` }, mm)),
      jsx('option', { value: CUSTOM, children: 'Custom' }, 'c')
    ] }, 's'),
    custom ? jsx(FwNumber, { label: 'Lens in mm', testid: 'plan-lens-mm', value: typeof value === 'number' ? value : 28, min: 8, max: 1200, step: 1, integer: false, steppers: false, format: v => `${v} mm`, onCommit: onChange }, 'n') : null
  ] })
}

/** w20-plan2 A3: the shot's title in the head is its Shot line, edited in place (Enter or leaving the field writes the
 *  line through the scene's write route; Esc restores). The page refuses a text that would no longer read as a Shot. */
function ShotTitle({ shot, onRename }) {
  const [draft, setDraft] = useState(shot.text)
  const [bad, setBad] = useState(false)
  useEffect(() => { setDraft(shot.text); setBad(false) }, [shot.id, shot.text])
  const commit = async () => {
    const next = draft.trim().toUpperCase()
    if (!next || next === shot.text) { setDraft(shot.text); return }
    const out = onRename ? await onRename(shot, next) : null
    if (!out || !out.ok) { setBad(true); setDraft(shot.text) }
  }
  return jsx('input', { className: 'fpl-title', 'data-testid': 'plan-shot-title', 'data-user-text': '1', 'aria-label': `Shot ${shot.number} text`, 'aria-invalid': bad || undefined, value: draft, maxLength: 200, spellCheck: false,
    title: bad ? 'Not a Shot line (CLOSE ON, WIDE ON, INSERT …)' : 'Shot line · Enter saves · Esc restores',
    onChange: e => { setBad(false); setDraft(e.target.value) }, onBlur: () => void commit(),
    onKeyDown: e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } if (e.key === 'Escape') { e.stopPropagation(); setDraft(shot.text) } } })
}

function ShotTab({ shot, sceneNumber, plan, items, ownerScope, onWrite, elementsSection = null, onRename = null }) {
  const rec = shotOf(plan, shot.id)
  const d = rec.details || {}
  const [notes, setNotes] = useState(d.notes || '')
  useEffect(() => { setNotes(d.notes || '') }, [shot.id, d.notes])
  const [fold, setFold] = useState({})
  const open = (id, has) => (fold[id] === undefined ? has : !fold[id])
  const toggle = (id, has) => () => setFold(f => ({ ...f, [id]: open(id, has) }))
  const set = (key, value) => onWrite([{ shot: shot.id, details: { [key]: value } }])
  const pictures = (rec.pictures || []).map(p => ({ ...p, item: items.find(x => x.id === p.item) || null, id: p.item }))
  // w20-plan2 (review finding 3): one picture per op, applied to the list as it is on the server.
  const setRole = (id, role) => onWrite([{ shot: shot.id, pictures_ops: [{ op: 'role', item: id, role: role || null }] }])
  const remove = id => onWrite([{ shot: shot.id, pictures_ops: [{ op: 'remove', item: id }] }])
  const codes = shotCodes(d)
  const pane = children => jsx('div', { className: 'fw-insp-b fw-ins-b fss2-insp-pane', role: 'tabpanel', 'data-testid': 'plan-shot-tab', 'data-shot': shot.id, children })
  return pane([
    jsx(ConflictNotice, {}, 'conflict'),
    jsx(MarksWarning, { plan }, 'marks'),
    jsx(InspectorHead, { testid: 'plan-shot-head', name: jsxs('span', { className: 'fss2-insp-t fpl-title-row', title: `${shot.number} ${shot.text}`, children: [jsx('span', { className: 'fss2-insp-num', children: shot.number }, 'n'), jsx(ShotTitle, { shot, onRename }, 't')] }), meta: sceneNumber ? `Scene ${sceneNumber}` : null }, 'h'),
    jsx(FwSection, { id: 'pictures', icon: 'image', title: 'Pictures', open: open('pictures', pictures.length > 0), onToggle: toggle('pictures', pictures.length > 0), testid: 'plan-sec-pictures',
      value: pictures.length ? String(pictures.length) : 'none',
      children: pictures.length ? jsx('div', { className: 'fpl-pics', 'data-testid': 'plan-pictures', children: pictures.map((p, k) => jsxs('div', { className: 'fpl-pic', 'data-testid': 'plan-picture', 'data-item': p.id, title: k === 0 ? 'Primary' : undefined, children: [
        jsx('span', { className: 'fpl-frame', children: p.item ? jsx(FilmSuiteThumb, { ownerScope, item: p.item, className: 'fpl-img' }) : null }, 'f'),
        jsxs('select', { className: 'fw-select', 'aria-label': 'Role', 'data-testid': 'plan-picture-role', value: p.role || NONE, title: 'Role', onChange: e => setRole(p.id, e.target.value), children: [jsx('option', { value: NONE, children: 'No role' }, '-'), ...SHOT_ROLES.map(([id, word]) => jsx('option', { value: id, children: word }, id))] }, 'r'),
        jsx('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon', 'data-testid': 'plan-picture-remove', 'aria-label': 'Take off this shot', title: 'Take off this shot', onClick: () => remove(p.id), children: '×' }, 'x')
      ] }, p.id)) }) : null }, 'pics'),
    jsx(FwSection, { id: 'details', icon: 'sliders', title: 'Details', open: open('details', true), onToggle: toggle('details', true), testid: 'plan-sec-details',
      value: codes || 'none',
      children: jsxs('div', { className: 'fpl-rows', children: [
        ...SHOT_FIELDS.map(([field, label]) => jsx(Row, { label, testid: `plan-row-${field}`, children: jsx(CodeSelect, { field, label, value: d[field], onChange: v => set(field, v) }) }, field)),
        jsx(Row, { label: 'Lens', testid: 'plan-row-lens', children: jsx(LensRow, { value: typeof d.lens === 'number' ? d.lens : null, onChange: v => set('lens', v) }) }, 'lens'),
        jsx(Row, { label: 'Duration', testid: 'plan-row-dur', children: jsx(FwNumber, { label: 'Duration in seconds', testid: 'plan-dur', value: typeof d.dur === 'number' ? d.dur : 0, min: 0, max: 3600, step: 0.5, format: v => (v > 0 ? durText(v) : ''), onCommit: v => set('dur', v > 0 ? v : null) }) }, 'dur'),
        jsx(Row, { label: 'Notes', testid: 'plan-row-notes', multi: true, children: jsx('textarea', { className: 'fpl-notes', 'aria-label': 'Notes', 'data-testid': 'plan-notes', rows: 3, maxLength: 2000, value: notes, placeholder: 'Notes', title: 'Saved when you leave the field', onChange: e => setNotes(e.target.value), onBlur: () => { if (notes !== (d.notes || '')) set('notes', notes || null) } }) }, 'notes')
      ] }) }, 'details'),
    elementsSection
  ])
}

export { ShotTab }
