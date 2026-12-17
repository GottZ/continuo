// "Assign to shot…" (board E21 panel 3, maintainer review: assigning never in Image): the Media column's item
// menu offers it for a picture when the project has a script. The picker lists the script's shots as
// POST /projects/script/read answers them: scenes in order with their number and heading, and under each
// its shots from derived.shots (each Shot line has a stable id sh-xxxxxxxx; <scene>.<n> is display only).
// An assignment is a Media mark on the picture: the tag `shot:<shot id>` (one per picture; assigning again
// replaces it, an old stopgap shot:<scene id>.<n> tag too) through POST /media/marks/write. The read route
// migrates stopgap tags once. Hermes does the same with continuo_script_read + continuo_media_marks_write.
import { read as readFountain } from "../../script/editor/fountain.js";
import { useScript } from "../../script/page/script-page.js";
import { writeMediaMarks } from "../feed/media-marks.js";
import { usePluginEvent } from "../../shared/api/plugin-events.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { jsx, jsxs } from "react/jsx-runtime";

// shot:<shot id>, and the stopgap shot:<scene id>.<n> it replaces (both go when a picture is assigned again).
const SHOT_TAG_RE = /^shot:(?:sh-[0-9a-f]{8}|s-[0-9a-f]{8}\.\d{1,3})$/
const shotTag = shotId => `shot:${shotId}`

// [{ id, number, heading, shots: [{ n, label, tag }] }] for the scenes in the order (omitted ones left out).
function scriptShots(data) {
  const state = data && data.state
  if (!state || !state.scenes || !Array.isArray(state.order)) return []
  const numbers = (data.derived && data.derived.numbers) || {}
  const out = []
  for (const entry of state.order) {
    if (typeof entry !== 'string') continue
    const scene = state.scenes[entry]
    if (!scene || scene.omitted) continue
    const elements = readFountain(scene.text || '')
    const heading = (elements.find(e => e.type === 'heading') || {}).text || 'Scene'
    const number = String(numbers[entry] || '')
    const listed = ((data.derived && data.derived.shots) || []).filter(s => s.scene === entry)
    const shots = listed.map(s => ({ id: s.id, n: s.n, number: s.number, text: s.text, label: `${s.number} · ${s.text}`, tag: shotTag(s.id) }))
    out.push({ id: entry, number, heading, shots })
  }
  return out
}

// The project's script, read once and again on script.changed and whenever an item menu opens (refresh).
function useProjectScript(project) {
  const query = useScript(project, false)
  const data = query.data
  const projectId = project && project.project_id
  usePluginEvent('script.changed', payload => { if (projectId && (!payload || payload.project_id === projectId)) void query.refetch() })
  return { has: Boolean(project && data && data.exists && data.revision > 0), data, query, refresh: () => { if (projectId) void query.refetch() } }
}

// The tags the picture keeps when it is assigned to `tag` (any earlier shot tag goes).
const tagsWithShot = (item, tag) => [...(item.tags || []).filter(t => !SHOT_TAG_RE.test(t)), tag]

function ShotPicker({ ownerScope, item, script, onClose, onAssigned }) {
  const scenes = scriptShots(script.data)
  const [busy, setBusy] = useState(false)
  const [issue, setIssue] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    const first = ref.current && (ref.current.querySelector('[data-testid="media-shot"][aria-pressed="true"]') || ref.current.querySelector('[data-testid="media-shot"]:not([disabled])') || ref.current.querySelector('button'))
    if (first) first.focus()
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])
  const current = (item.tags || []).find(t => SHOT_TAG_RE.test(t)) || ''
  const assign = async shot => {
    setBusy(true); setIssue('')
    const ok = await writeMediaMarks(ownerScope, [{ item_id: item.id, tags: tagsWithShot(item, shot.tag) }])
    setBusy(false)
    if (ok === false) { setIssue('The assignment could not be saved'); return }
    onAssigned(shot)
  }
  const any = scenes.some(s => s.shots.length)
  return jsx('div', { className: 'fmc-scrim', onPointerDown: event => { if (event.target === event.currentTarget) onClose() }, children: jsxs('div', { ref, className: 'fmc-picker', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Assign to shot', 'data-testid': 'media-shot-picker', children: [
    jsxs('header', { className: 'fmc-pickhead', children: [jsx('h3', { className: 'fmc-title', children: 'Assign to shot' }, 't'), jsx('span', { className: 'fmc-grow' }, 'g'), jsx('button', { type: 'button', className: 'fmc-btn fw-b', 'data-testid': 'media-shot-cancel', title: 'Close (Esc)', onClick: onClose, children: 'Cancel' }, 'x')] }, 'h'),
    jsx('p', { className: 'fmc-pickfor', 'data-user-text': '1', children: item.keptName || item.label }, 'for'),
    jsx('div', { className: 'fmc-picklist', children: scenes.map(scene => jsxs('section', { className: 'fmc-pickscene', 'data-scene': scene.id, children: [
      jsx('h4', { className: 'fmc-dayh', children: `${scene.number ? scene.number + ' ' : ''}${scene.heading}` }, 'h'),
      scene.shots.length
        ? jsx('ul', { className: 'fmc-pickshots', children: scene.shots.map(shot => jsx('li', { children: jsx('button', { type: 'button', className: 'fmc-btn fw-b fmc-shot', 'data-testid': 'media-shot', 'data-tag': shot.tag, 'aria-pressed': current === shot.tag, disabled: busy, title: `Assign this picture to shot ${shot.label}`, onClick: () => void assign(shot), children: shot.label }) }, shot.tag)) }, 'l')
        : jsx('p', { className: 'fmc-empty', children: 'No shot lines in this scene.' }, 'e')
    ] }, scene.id)) }, 'list'),
    any ? null : jsx('p', { className: 'fmc-empty', 'data-testid': 'media-shot-none', children: 'No shot lines' }, 'none'),
    issue ? jsx('p', { className: 'fmc-note', role: 'alert', children: issue }, 'i') : null
  ] }) })
}

// The column's item menu (right click, the menu key or Shift+F10 on a tile).
function ItemMenu({ menu, script, onOpenLarge, onAssign, onClose, onOpenAudio = null, onKeep = null, onOpenImage = null, onReference = null, onRemoveFolder = null, onDelete = null }) {
  const ref = useRef(null)
  useEffect(() => {
    const first = ref.current && ref.current.querySelector('[role="menuitem"]')
    if (first) first.focus()
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }
    const onDown = event => { if (ref.current && !ref.current.contains(event.target)) onClose() }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true) }
  }, [])
  const picture = menu.item.kind === 'image'
  const row = (id, label, run, title) => jsx('button', { type: 'button', role: 'menuitem', className: 'fmc-mi', 'data-testid': 'media-col-menu-' + id, title, onClick: () => { onClose(); run() }, children: label }, id)
  // w39-face 9 (tester report): a library folder row's menu, the
  // pro-tool way (Resolve's Media Storage "Remove Folder"): the same confirm as the folder bar's Stop using.
  if (menu.item.kind === 'folder') return jsx('div', { ref, className: 'fmc-menu', role: 'menu', 'aria-label': 'Folder', 'data-testid': 'media-col-menu', style: { left: menu.x, top: menu.y }, children: [
    onRemoveFolder ? row('remove-folder', 'Remove folder…', () => onRemoveFolder(menu.item.root), 'Remove this folder from the project (files stay on disk)') : null
  ] })
  return jsxs('div', { ref, className: 'fmc-menu', role: 'menu', 'aria-label': 'Item', 'data-testid': 'media-col-menu', style: { left: menu.x, top: menu.y }, children: [
    // p5d-med item 5: a sound file opens in Audio (Enter / double-click do the same).
    onOpenAudio && menu.item.kind === 'audio' && menu.item.source === 'file' ? row('audio', 'Open in Audio', () => onOpenAudio(menu.item), 'Open in Audio (Enter)') : null,
    // Lane p11-med item 3 (MED-028, charter media decision 4): every picture opens in Image from its menu.
    onOpenImage ? row('image', 'Open in Image', () => onOpenImage(menu.item), 'Open in Image (Enter on Image)') : null,
    row('open', 'Open large', () => onOpenLarge(menu.item.id), 'Open in the large view'),
    // Lane p7-vid (VID-100): a clip is kept from its tile as from the Take tab.
    onKeep && (menu.item.kind === 'video' || menu.item.kind === 'audio') && (menu.item.source !== 'file' || menu.item.takeId) ? row('keep', menu.item.kept ? 'Unkeep' : 'Keep', () => onKeep(menu.item), menu.item.kept ? 'Unkeep (K)' : 'Keep this take (K)') : null,
    // Lane p13-med (MED-023, Media decision 5): the only naming act; a picture or sound gets a name.
    onReference ? row('reference', 'Use as reference…', () => onReference(menu.item), 'Give this a name; the same name is the same reference') : null,
    picture && script.has ? row('assign', 'Assign to shot…', () => onAssign(menu.item), 'Use this picture for a shot of the script') : null,
    // Delete a generated video take: its own files to the OS trash after a confirmation (shoot/takes/take-delete.js).
    onDelete && menu.item.kind === 'video' && menu.item.source !== 'file' && /^studio:[0-9a-f-]{32,36}$/.test(menu.item.id) ? row('delete', 'Delete…', () => onDelete(menu.item), 'Move this take\'s files to the trash') : null
  ] })
}

const SHOT_PICKER_CSS = `
.fmc-menu{position:fixed;z-index:90;min-width:180px;display:flex;flex-direction:column;padding:4px;border:1px solid var(--fw-line-strong);border-radius:var(--fw-r2);background:var(--ui-bg-chrome);background-image:linear-gradient(var(--fw-row-sel),var(--fw-row-sel));box-shadow:var(--fw-shadow)}
.fmc-mi{min-height:var(--fw-ctl-h-sm);padding:0 10px;border:0;border-radius:var(--fw-r0);background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs);text-align:left;cursor:pointer}
.fmc-mi:hover,.fmc-mi:focus-visible{background:var(--fw-hover);outline:none}
.fmc-scrim{--fw-r0:2px;--fw-r2:4px;--fw-ctl-h-sm:24px;position:fixed;inset:0;z-index:95;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--ui-bg-sidebar) 55%,transparent)}
.fmc-picker{width:min(420px,calc(100vw - 24px));max-height:min(35rem,calc(100vh - 3rem));display:flex;flex-direction:column;gap:8px;padding:12px;border:1px solid var(--fw-line-strong);border-radius:var(--fw-r2);background:var(--ui-bg-chrome);background-image:linear-gradient(var(--fw-row-sel),var(--fw-row-sel));box-shadow:var(--fw-shadow);color:var(--ui-text-secondary)}
.fmc-pickhead{display:flex;align-items:center;gap:8px}
.fmc-pickfor{margin:0;color:var(--ui-text-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmc-picklist{flex:1 1 auto;min-height:0;overflow-y:auto}
.fmc-pickshots{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px}
.fmc-shot{width:100%;text-align:left;overflow:hidden;text-overflow:ellipsis}
.fmc-shot[aria-pressed=true]{background:var(--fw-row-sel);border-color:var(--fw-line-strong)}
`

export { ItemMenu, SHOT_PICKER_CSS, SHOT_TAG_RE, ShotPicker, scriptShots, shotTag, useProjectScript };
