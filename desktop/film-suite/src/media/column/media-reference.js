// Lane p13-med item 3 (MED-023/029, Media charter owner decision 5): "Use as reference…" puts a NAME on a picture or
// sound; the same name is the same reference (Resolve / Lightroom keywords: typing an existing word reuses it, letter
// case and spacing never make a second one). No library, no form: one name field with suggestions from the project's
// reference names and the script's characters (derived.characters of /projects/script/read, read only).
// The project stores it (POST /projects/references/use, Hermes' continuo_reference_use); everyone reads it through
// POST /projects/references/read (continuo_references_read); a write announces media.changed, so Hermes' names show live.
import { atom, useValue } from "@hermes/plugin-sdk";
import { rest } from "../../shared/api/runtime.js";
import { usePluginEvent } from "../../shared/api/plugin-events.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { ItemMenu, SHOT_PICKER_CSS, useProjectScript } from "./media-shot-picker.js";
import { TakeDeleteDialog } from "../../shoot/takes/take-delete.js";

const NAME_MAX = 60
const EMPTY = { projectId: null, revision: 0, references: [], issue: '' }
const $references = atom(EMPTY)

const keyOf = name => String(name || '').split(/\s+/).filter(Boolean).join(' ').toLowerCase()

async function readReferences(projectId) {
  if (!projectId) { $references.set(EMPTY); return }
  try {
    const out = await rest('/projects/references/read', { method: 'POST', body: { project_ref: { project_id: projectId } }, timeoutMs: 15_000 })
    if (out && out.ok) $references.set({ projectId, revision: out.revision, references: Array.isArray(out.references) ? out.references : [], issue: '' })
    else $references.set({ ...$references.get(), projectId, issue: (out && out.message) || 'The references could not be read.' })
  } catch (error) {
    $references.set({ ...$references.get(), projectId, issue: 'The references could not be read.' })
  }
}

/** The project's named references, read on open and again on media.changed (Hermes' names too). */
function useProjectReferences(project) {
  const projectId = project && project.project_id
  const state = useValue($references)
  useEffect(() => { void readReferences(projectId) }, [projectId])
  usePluginEvent('media.changed', () => { if (projectId) void readReferences(projectId) })
  return state.projectId === projectId ? state : EMPTY
}

/** The id a name is put on: a folder file's ref (its take id when it is a take), any other item's own id. */
const referenceIdOf = item => !item ? '' : item.source === 'file' ? (item.takeId || item.ref || '') : item.id
const referenceKindOf = item => item && (item.kind === 'image' || item.kind === 'audio') ? item.kind : ''

/** The names on one item (a tile's caption, the namer's current names). */
function namesOf(references, item) {
  const id = referenceIdOf(item)
  return id ? references.filter(r => (r.items || []).some(i => i.id === id)).map(r => r.name) : []
}

async function useAsReference(projectId, item, name) {
  const out = await rest('/projects/references/use', { method: 'POST', body: { project_ref: { project_id: projectId }, name, item: { id: referenceIdOf(item), kind: referenceKindOf(item), label: String(item.keptName || item.label || '').slice(0, 200) } }, timeoutMs: 15_000 })
  if (out && out.ok) $references.set({ projectId, revision: out.revision, references: out.references || [], issue: '' })
  return out
}

/** Suggestions while typing: reference names first, then the script's characters; one entry per name. */
function suggestionsFor(text, references, characters) {
  const want = keyOf(text)
  const seen = new Set(), out = []
  for (const [name, from] of [...references.map(r => [r.name, 'reference']), ...characters.map(c => [c, 'script'])]) {
    const key = keyOf(name)
    if (!key || seen.has(key) || (want && !key.includes(want))) continue
    seen.add(key)
    out.push({ name, from })
  }
  return out.slice(0, 8)
}

const scriptCharacters = data => ((data && data.derived && data.derived.characters) || []).map(c => c && c.name).filter(n => typeof n === 'string' && n)

// The name field, opened from the item menu at the menu's place: Enter stores, Esc closes, arrows walk the suggestions.
function ReferenceNamer({ at, item, project, script, onClose, onNamed }) {
  const refs = useValue($references)
  const [text, setText] = useState('')
  const [active, setActive] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const input = useRef(null)
  const box = useRef(null)
  useEffect(() => {
    if (input.current) input.current.focus()
    const onDown = event => { if (box.current && !box.current.contains(event.target)) onClose() }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [])
  const list = suggestionsFor(text, refs.references || [], scriptCharacters(script && script.data))
  const save = async raw => {
    const name = String(raw || '').split(/\s+/).filter(Boolean).join(' ')
    if (!name || busy) return
    setBusy(true); setIssue('')
    let out = null
    try { out = await useAsReference(project.project_id, item, name) } catch (error) { out = null }
    setBusy(false)
    if (!out || !out.ok) { setIssue((out && out.message) || 'The name could not be saved.'); return }
    onNamed(out.reference && out.reference.name || name)
  }
  const onKeyDown = event => {
    event.stopPropagation()
    if (event.key === 'Escape') { event.preventDefault(); onClose(); return }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (list.length) setActive(i => (i + (event.key === 'ArrowDown' ? 1 : list.length - 1 + (i < 0 ? 1 : 0))) % list.length); return }
    if (event.key === 'Enter') { event.preventDefault(); void save(active >= 0 && list[active] ? list[active].name : text) }
  }
  const listId = 'fmc-ref-list'
  return jsxs('div', { ref: box, className: 'fmc-menu fmc-refbox', role: 'dialog', 'aria-label': 'Use as reference', 'data-testid': 'media-ref-namer', style: { left: at.x, top: at.y }, children: [
    jsx('input', { ref: input, type: 'text', className: 'fw-input fmc-refin', 'data-testid': 'media-ref-name', role: 'combobox', 'aria-expanded': list.length > 0, 'aria-controls': listId, 'aria-autocomplete': 'list',
      'aria-activedescendant': active >= 0 ? `fmc-ref-${active}` : undefined, 'aria-label': 'Reference name', placeholder: 'Name', title: 'Reference name (Enter saves, Esc closes)', maxLength: NAME_MAX, value: text, disabled: busy,
      onChange: event => { setText(event.target.value); setActive(-1) }, onKeyDown }, 'in'),
    list.length ? jsx('ul', { id: listId, className: 'fmc-reflist', role: 'listbox', 'aria-label': 'Names', children: list.map((s, i) => jsx('li', { id: `fmc-ref-${i}`, role: 'option', 'aria-selected': i === active, className: 'fmc-refopt', 'data-testid': 'media-ref-option', 'data-source': s.from,
      title: s.from === 'script' ? `${s.name} (in the script)` : s.name, onPointerDown: event => { event.preventDefault(); void save(s.name) }, children: s.name }, s.name)) }, 'l') : null,
    issue ? jsx('p', { className: 'fmc-note', role: 'alert', 'data-testid': 'media-ref-issue', children: issue }, 'i') : null
  ] })
}

const REFERENCE_CSS = `
.fmc-refbox{gap:4px;width:220px}
.fmc-refin{height:var(--fw-ctl-h-sm);width:100%;box-sizing:border-box}
.fmc-reflist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column}
.fmc-refopt{min-height:var(--fw-ctl-h-sm);display:flex;align-items:center;padding:0 10px;border-radius:var(--fw-r0);font-size:var(--fw-fs);color:var(--ui-text-primary);cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmc-refopt[data-source=script]{color:var(--ui-text-secondary)}
.fmc-refopt:hover,.fmc-refopt[aria-selected=true]{background:var(--fw-hover)}
.fmc-ref{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fw-fs);color:var(--ui-text-primary)}
`

// Lane p13-med (P3 f6, Media decision 4): the library grid and the large view open Continuo's own item menu on a right
// click, never Chromium's (Copy image / Save image as…); its rows are the column menu's (Open large, Use as reference…).
function projectOfScope(ownerScope) {
  const m = /^film_owner:(prj_[0-9a-f]{32})$/.exec(String(ownerScope || ''))
  return m ? { project_id: m[1] } : null
}

// Where the focus goes when the take's Delete… dialog closes: the tile the menu was opened on, found again in its own grid
// (a tile re-renders); once the take is deleted its tile goes, and the tile that takes its place (else the last) gets it.
// Without a grid (the large view), the element the menu was opened on.
const MEDIA_TILE = '[data-testid="media-tile"]'
function deleteReturn(grid, deleting, deleted) {
  if (!grid) return deleting.el && deleting.el.isConnected ? deleting.el : null
  const tiles = [...grid.querySelectorAll(MEDIA_TILE)]
  if (!deleted) return tiles.find(tile => tile.dataset.id === deleting.item.id) || null
  const rest = tiles.filter(tile => tile.dataset.id !== deleting.item.id)
  return rest[Math.max(0, Math.min(deleting.at, rest.length - 1))] || null
}

// `gridOf`: the grid that holds the menu's tiles (the library), else null.
function useItemMenuHost(ownerScope, onOpenLarge = null, gridOf = null) {
  const [menu, setMenu] = useState(null)
  const [namer, setNamer] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const deletedRef = useRef(false)
  const grid = () => (typeof gridOf === 'function' ? gridOf() : null)
  const startDelete = item => {
    const tiles = grid() ? [...grid().querySelectorAll(MEDIA_TILE)] : []
    deletedRef.current = false
    setDeleting({ item, el: menu && menu.el, at: Math.max(0, tiles.findIndex(tile => tile.dataset.id === item.id)) })
  }
  const project = projectOfScope(ownerScope)
  const script = useProjectScript(project)
  useProjectReferences(project)
  const open = (event, item) => {
    event.preventDefault()
    if (!item) return
    event.stopPropagation()
    setMenu({ item, x: event.clientX, y: event.clientY, el: event.currentTarget || null })
  }
  const nodes = [
    menu || namer ? jsx('style', { children: SHOT_PICKER_CSS + REFERENCE_CSS }, 'host-css') : null,
    menu ? jsx(ItemMenu, { menu, script: { has: false }, onOpenLarge: id => onOpenLarge && onOpenLarge(id), onAssign: () => {}, onClose: () => setMenu(null),
      onReference: project && referenceKindOf(menu.item) && referenceIdOf(menu.item) ? item => setNamer({ item, x: menu.x, y: menu.y }) : null,
      onDelete: ownerScope ? startDelete : null }, 'host-menu') : null,
    namer ? jsx(ReferenceNamer, { at: namer, item: namer.item, project, script, onClose: () => setNamer(null), onNamed: () => setNamer(null) }, 'host-namer') : null,
    deleting ? jsx(TakeDeleteDialog, { ownerScope, take: { id: deleting.item.id, label: deleting.item.label }, onDeleted: () => { deletedRef.current = true },
      onClose: () => setDeleting(null), returnTo: () => deleteReturn(grid(), deleting, deletedRef.current) }, 'host-delete') : null
  ]
  return { open, nodes }
}

export { REFERENCE_CSS, ReferenceNamer, projectOfScope, useItemMenuHost, namesOf, readReferences, referenceIdOf, referenceKindOf, useProjectReferences };
