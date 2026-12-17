// The Media column (G1, board E3-spalte): the left column of Image, Video, Cut and Audio, and
// the drawer over the page in the ~496 px split tile. Header: Search, View menu, Enlarge (G),
// Hide (X in the drawer). Below: the bin, the type toggles, the rating filter. A grid grouped
// by day with the approved badges (flag Kept, stars rating, stack + count for the pictures of
// one take, scissors in the cut, duration, a running take with time and progress). Footer:
// Import… and "x of y". All state and handlers come from media-column-model.js.
import { EmptyWell } from "../../shared/ui/components/empty-well.js";
import { FilmSuiteThumb } from "../feed/normalize-media-item.js";
import { MEDIA_SORT_OPTIONS } from "../view/media-facets.js";
import { $recentCurrent, $recentOpenPicture } from "../../image/recent/recent-strip.js";
import { importPicture, IMPORT_EXTENSIONS } from "../../image/import/import-api.js";
import { pickPaths } from "../../shared/util/paths/is-url.js";
import { AUDIO_EXTENSIONS } from "../../timeline/view/timeline-sound-ui.js";
import { openSoundInAudio } from "../../music/view/audio-open-request.js";
import { $mediaFeedStale, $shootMediaFolders, $shootTakeLabels } from "../../shared/api/state.js";
import { shootTakeOf } from "../../shared/api/jobs/normalize-status.js";
import { isTakeId } from "../../timeline/ops/timeline-take-ids.js";
import { clock, kindEstimateMs, useClock } from "../../page/frame/frame-jobs.js";
import { filmSuiteFirstSeen, jobDisplayLabel } from "../../page/jobs/film-suite-path.js";
import { JOB_NAME_CSS, JobName, jobTooltip } from "../../page/frame/job-name.js";
import { FW_TOKENS } from "../../shared/ui/theme.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { cn, useValue } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";
import { BIN_LABEL, MEDIA_BINS, MEDIA_TYPES, PAGE_TYPES, TILE_SIZES, markIdOf } from "./media-column-model.js";
import { $cutSourceRequest } from "../../timeline/view/timeline-source-request.js";
import { PaneSplitters } from "../../shared/ui/components/panes.js";
import { $cutPanes, publishCutPanes, useCutMediaPane, useRowAndPanel, useRowWidth, useSideMediaPane } from "../../timeline/view/timeline-panes.js";
import { DropVeil, useFileDrop } from "../view/media-drop.js";
import { ItemMenu, SHOT_PICKER_CSS, ShotPicker } from "./media-shot-picker.js";
import { REFERENCE_CSS, ReferenceNamer, namesOf, referenceIdOf, referenceKindOf, useProjectReferences } from "./media-reference.js";
import { markKeyChanges, retryMediaMarks, writeMediaMarks } from "../feed/media-marks.js";
import { MediaFileThumb } from "../files/media-file-of.js";
import { FOOTAGE_DRAG, fileCutSource } from "../../timeline/view/timeline-add.js";
import { CutsGroup, MEDIA_CUTS_CSS } from "./media-cuts.js";
import { JOB_STATES, WILL_BE_CANCELLED } from "../../shared/jobs/job-state.js";
import { TakeDeleteDialog } from "../../shoot/takes/take-delete.js";

const ICONS = {
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="M15 15l4.5 4.5"/>',
  view: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  // GEM-217: the library glyph (a stack of tiles with a shelf), not the fullscreen arrows
  enlarge: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="4" rx="1"/><rect x="13" y="13" width="7" height="4" rx="1"/><path d="M3.5 20.5h17"/>',
  hide: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M9.5 5v14M15.5 10l-2 2 2 2"/>',
  show: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M9.5 5v14M13.5 10l2 2-2 2"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  filter: '<path d="M4.5 5.5h15l-6 7.5v5l-3 1.5v-6.5z"/>',
  import: '<path d="M12 4.5v10M8 10.5l4 4 4-4M5 15.5v3h14v-3"/>',
  check: '<path d="M5.5 12.5l4 4 9-9"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M4 16l4.5-4.5 4 4 2.5-2.5 5 5"/><circle cx="15.5" cy="9.5" r="1.5"/>',
  video: '<rect x="3.5" y="6.5" width="12" height="11" rx="1"/><path d="M15.5 10.5l5-3v9l-5-3"/>',
  audio: '<path d="M4 12h1.5M7.5 8v8M10.5 5v14M13.5 9v6M16.5 7v10M19.5 11v2"/>',
  flag: '<path d="M6 20.5V4.5M6 5h11l-2.5 4 2.5 4H6"/>',
  stack: '<rect x="4" y="8" width="12" height="12" rx="1"/><path d="M8 4.5h11.5V16"/>',
  cut: '<circle cx="7" cy="17" r="2.5"/><circle cx="17" cy="17" r="2.5"/><path d="M8.8 15.2L17 4.5M15.2 15.2L7 4.5"/>',
  take: '<circle cx="12" cy="12" r="7.5"/><path d="M12 8v4l2.5 2"/>'
}
const TYPE_LABEL = { image: 'Pictures', video: 'Videos', audio: 'Sound' }
const TILE_LABEL = { s: 'Small', m: 'Medium', l: 'Large' }

function Icon({ name }) {
  return jsx('svg', { className: 'fmc-ic', viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', dangerouslySetInnerHTML: { __html: ICONS[name] || '' } })
}
function IconButton({ icon, label, title, onClick, pressed, testid, className }) {
  return jsx('button', { type: 'button', className: cn('fmc-ib fw-b', className, pressed && 'is-on'), 'aria-label': label, title: title || label, 'aria-pressed': pressed === undefined ? undefined : Boolean(pressed), 'data-testid': testid, onClick, children: jsx(Icon, { name: icon }) })
}

// A small popover under its button; Esc or a click outside closes it.
function usePopover() {
  const [open, setOpen] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); setOpen('') } }
    const onDown = event => { if (ref.current && !ref.current.contains(event.target)) setOpen('') }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true) }
  }, [open])
  return { open, setOpen, ref, toggle: id => setOpen(current => (current === id ? '' : id)) }
}

function ViewMenu({ col, inline = false }) {
  const v = col.view
  const check = (key, label, title) => jsxs('label', { className: 'fmc-check', title, children: [
    jsx('input', { type: 'checkbox', checked: Boolean(v[key]), 'data-testid': 'media-col-opt-' + key, onChange: event => col.setViewOpts({ [key]: event.target.checked }) }, 'i'),
    jsx('span', { children: label }, 't')
  ] }, key)
  return jsxs('div', { className: inline ? 'fmc-vsec' : 'fmc-pop', role: inline ? 'group' : 'dialog', 'aria-label': 'View', 'data-testid': 'media-col-view-menu', children: [
    inline ? jsx('div', { className: 'fw-menu-h', children: 'View' }, 'vh') : null,
    jsxs('label', { className: 'fmc-row', children: [jsx('span', { children: 'Sort' }, 'l'),
      jsx('select', { className: 'fmc-select', 'aria-label': 'Sort', 'data-testid': 'media-col-sort', value: v.sort, onChange: event => col.setFilter({ sort: event.target.value }),
        children: MEDIA_SORT_OPTIONS.map(s => jsx('option', { value: s.id, children: s.label }, s.id)) }, 's')] }, 'sort'),
    jsxs('div', { className: 'fmc-row', role: 'group', 'aria-label': 'Tile size', children: [jsx('span', { children: 'Tile size' }, 'l'),
      jsx('span', { className: 'fmc-seg', children: TILE_SIZES.map(id => jsx('button', { type: 'button', className: 'fw-b', 'aria-pressed': v.tile === id, 'data-tile': id, 'data-testid': 'media-col-tile-' + id, title: TILE_LABEL[id] + ' tiles', onClick: () => col.setViewOpts({ tile: id }), children: id.toUpperCase() }, id)) }, 'g')] }, 'tile'),
    check('groupTakes', 'Group takes', 'Show the pictures of one take as one tile'),
    check('showNames', 'Show names', 'Names under the tiles'),
    check('showRejected', 'Show rejected', 'Rejected results are hidden unless this is on'),
    jsx('button', { type: 'button', className: 'fmc-btn fw-b', 'data-testid': 'media-col-view-reset', title: 'Back to the default view', onClick: () => col.resetView(), children: 'Reset view' }, 'reset')
  ] })
}

// w32-fix5 GEM-202 (DESIGN.md Shared components 4; model: Cut's .fw-menu, timeline-toolrow.js): ONE funnel opens ONE menu:
// Show (single choice, the bins), Type (ticks; none ticked = all types) and the rating filter. Hermes sets the same
// filter with media_filter {bin, types} (suite_bridge.py), and the state reports it unchanged (media.bin / types).
const typesAll = types => MEDIA_TYPES.every(t => types.includes(t))
function filterActive(col) {
  const def = PAGE_TYPES[col.page] || MEDIA_TYPES
  return col.view.bin !== 'all' || col.view.minRating > 0 || col.types.length !== def.length || col.types.some(t => !def.includes(t))
}
function filterLine(col) {
  const parts = []
  if (col.view.bin !== 'all') parts.push(BIN_LABEL[col.view.bin])
  if (!typesAll(col.types)) parts.push(col.types.map(t => TYPE_LABEL[t]).join(', '))
  if (col.view.minRating > 0) parts.push(`${'★'.repeat(col.view.minRating)}+`)
  parts.push(String(col.count))
  return parts.join(' · ')
}
function FilterMenu({ col, searchRef, onImport = null, close = null }) {
  const v = col.view
  const ticked = typesAll(col.types) ? [] : col.types
  const tick = kind => {
    const next = ticked.includes(kind) ? ticked.filter(t => t !== kind) : [...ticked, kind]
    col.setFilter({ types: next.length ? next : MEDIA_TYPES })
  }
  const item = (role, on, testid, label, run, title) => jsxs('button', { type: 'button', role, className: 'fw-menu-i fmc-mi', 'aria-checked': on, 'data-testid': testid, title, onClick: run, children: [
    jsx('span', { className: 'fmc-mi-c', 'aria-hidden': 'true', children: on ? jsx(Icon, { name: 'check' }) : null }, 'c'), jsx('span', { children: label }, 't')] }, testid)
  return jsxs('div', { className: 'fw-menu fmc-menu', role: 'menu', 'aria-label': 'Filter', 'data-testid': 'media-col-filter-menu', children: [
    jsx('input', { ref: searchRef, type: 'search', className: 'fmc-input fw-input fmc-msearch', 'data-testid': 'media-col-search', 'aria-label': 'Search prompts, names and tags', placeholder: 'Search', value: v.query, maxLength: 200, autoFocus: true,
      onChange: event => col.setFilter({ query: event.target.value }), onKeyDown: event => { if (event.key === 'Escape' && v.query) { event.preventDefault(); event.stopPropagation(); col.setFilter({ query: '' }) } } }, 'q'),
    jsx('div', { className: 'fw-menu-sep' }, 's0'),
    jsx('div', { className: 'fw-menu-h', children: 'Show' }, 'hs'),
    jsx('div', { role: 'group', 'aria-label': 'Show', 'data-testid': 'media-col-bin', 'data-value': v.bin, className: 'fmc-mg', children: MEDIA_BINS.filter(b => col.hasCut || (b !== 'cut' && b !== 'uncut')).map(b =>
      item('menuitemradio', v.bin === b, 'media-col-bin-' + b, `${BIN_LABEL[b]} ${col.binCounts[b]}`, () => col.setFilter({ bin: b }))) }, 'bins'),
    jsx('div', { className: 'fw-menu-sep' }, 's1'),
    jsx('div', { className: 'fw-menu-h', children: 'Type' }, 'ht'),
    jsx('div', { role: 'group', 'aria-label': 'Type', className: 'fmc-mg', children: MEDIA_TYPES.map(kind => item('menuitemcheckbox', ticked.includes(kind), 'media-col-type-' + kind, TYPE_LABEL[kind], () => tick(kind), `${TYPE_LABEL[kind]} · none ticked shows every type`)) }, 'types'),
    jsx('div', { className: 'fw-menu-sep' }, 's2'),
    jsxs('label', { className: 'fmc-row fmc-mrow', children: [jsx('span', { children: 'Rating' }, 'l'),
      jsx('select', { className: 'fmc-select fw-select', 'aria-label': 'Rating at least', 'data-testid': 'media-col-min-rating', value: v.minRating, onChange: event => col.setFilter({ minRating: Number(event.target.value) }),
        children: [0, 1, 2, 3, 4, 5].map(n => jsx('option', { value: n, children: n ? `${'★'.repeat(n)} or more` : 'Any' }, n)) }, 's')] }, 'r'),
    jsx('div', { className: 'fw-menu-sep' }, 'sv'),
    jsx(ViewMenu, { col, inline: true }, 'view'),
    jsx('div', { className: 'fw-menu-sep' }, 'sc'),
    jsx('button', { type: 'button', role: 'menuitem', className: 'fw-menu-i fmc-mi', 'data-testid': 'media-col-filter-clear', onClick: () => col.setFilter({ bin: 'all', types: PAGE_TYPES[col.page] || MEDIA_TYPES, minRating: 0, query: '' }), children: [jsx('span', { className: 'fmc-mi-c', 'aria-hidden': 'true' }, 'c'), jsx('span', { children: 'Clear filter' }, 't')] }, 'c'),
    // GEM-217: Import… left the head; on every page it stays one step away here (and Ctrl+I), as the library's sidebar row.
    onImport ? jsx('div', { className: 'fw-menu-sep' }, 'si') : null,
    onImport ? jsx('button', { type: 'button', role: 'menuitem', className: 'fw-menu-i fmc-mi', 'data-testid': 'media-col-import', title: col.page === 'music' ? 'Import… (Ctrl+I) · a sound: WAV, MP3, FLAC, OGG, Opus, M4A, AAC' : 'Import… (Ctrl+I) · a picture: PNG, JPEG, WebP, TIFF', onClick: () => { if (close) close(); onImport() }, children: [jsx('span', { className: 'fmc-mi-c', 'aria-hidden': 'true' }, 'c'), 'Import…'] }, 'imp') : null
  ] })
}

function Stars({ n }) {
  return jsx('span', { className: 'fmc-stars', role: 'img', 'aria-label': `Rated ${n} of 5`, title: `Rated ${n} of 5`, 'data-testid': 'media-col-rating', children: '★'.repeat(n) })
}

function Tile({ col, entry, ownerScope, current, takeLabels, onKey, onMenu, names = [] }) {
  const { item, stack } = entry
  const stills = entry.stills || []
  const take = shootTakeOf(takeLabels, item.id)
  const name = take || item.keptName || item.label
  const duration = Number(item.settings && item.settings.duration_seconds)
  // Duration as the board prints it (0:05, 1:32) for video and sound alike.
  const dur = (item.kind === 'video' || item.kind === 'audio') && Number.isFinite(duration) && duration > 0 ? clock(Math.round(duration) * 1000) : ''
  const on = col.selected === item.id
  const failedHere = Boolean(col.marks && col.marks.failed && col.marks.failed.ids.includes(item.id))
  const isCurrent = Boolean(current && current === item.id)
  // Drags as the Media screen's tiles and the Shoot Bin do: a take onto the cut (application/x-fs-take),
  // a picture onto keyframes and Shoot slots (application/x-fsh-bin, staged there like Use in Shoot).
  const dragTake = (item.kind === 'video' || item.kind === 'audio') && isTakeId(item.id)
  const dragPicture = col.inImage(item)
  // p5d-med: a folder file drags as the library's file tile does (application/x-fs-footage, registered on drop).
  const fileSource = item.source === 'file' ? fileCutSource(item) : null
  const onDragStart = fileSource ? event => {
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData(FOOTAGE_DRAG, JSON.stringify(fileSource))
    // Lane p6-vid: a folder picture also drags as a picture (the keyframe lane and Shoot slots take its path).
    if (item.kind === 'image') event.dataTransfer.setData('application/x-fs-picture', JSON.stringify({ path: item.path, label: name }))
    event.dataTransfer.setData('text/plain', name)
  } : dragTake || dragPicture ? event => {
    event.dataTransfer.effectAllowed = 'copy'
    if (dragTake) event.dataTransfer.setData('application/x-fs-take', JSON.stringify({ ref: item.id, label: name }))
    if (dragPicture) event.dataTransfer.setData('application/x-fsh-bin', JSON.stringify({ id: item.id, kind: item.kind, label: name }))
    event.dataTransfer.setData('text/plain', name)
  } : undefined
  // The old Recent wording: "Open <name> in Image" / "… in Media" on Image; elsewhere a click selects.
  // On Cut a click opens the clip (or picture) on the Cut viewer's Source side (board E5-A).
  const label = col.page === 'timeline' && (item.source !== 'file' || item.kind !== 'audio') ? `Open ${name} in the Source viewer` : col.page === 'music' && item.kind === 'audio' ? (isCurrent ? `${name} · open in Audio Edit` : `Open ${name} in Audio Edit`) : col.page !== 'image' || item.source === 'file' ? `Select ${name}` : `Open ${name} in ${dragPicture ? 'Image' : 'Media'}`
  return jsxs('li', { 'data-testid': 'media-col-item', 'data-job-id': item.id, 'data-kind': item.kind, 'data-kept': item.kept ? 'true' : 'false', 'data-take': take || undefined, 'data-take-group': entry.take || undefined,
    'data-stack': stack > 1 ? stack : undefined, 'data-stills': stills.length || undefined, 'data-still-of': entry.stillOf || undefined, 'data-in-cut': item.inCut ? 'true' : undefined, 'data-rejected': item.rejected ? 'true' : undefined, 'data-surface': 'media-column', 'aria-current': isCurrent ? 'true' : undefined,
    className: cn('fmc-cell', on && 'is-selected', isCurrent && 'is-current', item.rejected && 'is-rejected'),
    title: stack > 1 ? `${name} · ${stack} pictures of one take` : stills.length ? `${name} · ${stills.map(s => s.label).join(', ')}` : name,
    children: [
      // Lane p13b-med (MED-023): the Hermes host's app menu (app-context-menu.tsx) takes a right click on an <img> in its
      // window capture listener unless the target sits in a context-menu trigger; this tile owns its menu (Media decision 4).
      jsxs('button', { type: 'button', className: 'fmc-tile fw-b', 'data-hermes-context-menu-trigger': '', 'aria-label': label, 'aria-pressed': on, tabIndex: on || (!col.selected && entry === col.shown[0]) ? 0 : -1,
        draggable: onDragStart ? true : undefined, onDragStart,
        onClick: () => col.select(item.id), onDoubleClick: event => (col.openSound(item) || col.openOnImage(item) ? null : col.openLarge(item.id, event.currentTarget)),
        onContextMenu: event => { event.preventDefault(); onMenu(item, event.clientX, event.clientY) },
        onKeyDown: event => { if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) { event.preventDefault(); const r = event.currentTarget.getBoundingClientRect(); onMenu(item, r.left + 12, r.top + 12); return } onKey(event, item.id) },
        children: [
          jsxs('span', { className: 'fmc-frame', 'data-testid': 'media-col-frame', children: [
            item.source === 'file' && item.kind !== 'audio' ? jsx(MediaFileThumb, { file: item }, 't') : jsx(FilmSuiteThumb, { ownerScope, item, className: 'fmc-img' }, 't'),
            item.kept ? jsx('span', { className: 'fmc-badge is-flag', role: 'img', 'aria-label': 'Kept', title: 'Kept', 'data-testid': 'media-col-kept', children: jsx(Icon, { name: 'flag' }) }, 'k') : null,
            stack > 1 ? jsxs('span', { className: 'fmc-badge is-stack', title: `${stack} pictures of one take`, 'data-testid': 'media-col-stack', children: [jsx(Icon, { name: 'stack' }, 'i'), String(stack)] }, 's') : null,
            stills.length ? jsxs('span', { className: 'fmc-badge is-stack', title: `${stills.length === 1 ? 'Its still' : `${stills.length} stills`}: ${stills.map(s => s.label).join(', ')}`, 'data-testid': 'media-col-stills', children: [jsx(Icon, { name: 'image' }, 'i'), stills.length > 1 ? String(stills.length) : null] }, 'st') : null,
            item.inCut ? jsx('span', { className: 'fmc-badge is-cut', role: 'img', 'aria-label': 'In the cut', title: 'Used in the cut', 'data-testid': 'media-col-cut', children: jsx(Icon, { name: 'cut' }) }, 'c') : null,
            dur ? jsx('span', { className: 'fmc-badge is-dur', 'data-testid': 'media-col-duration', children: dur }, 'd') : null,
            // Lane w36-audio item 2: the sound open in Audio Edit says so (a word, not only the ring a selection also has).
            isCurrent && col.page === 'music' ? jsx('span', { className: 'fmc-badge is-open', 'data-testid': 'media-col-open', title: 'Open in Audio Edit', children: 'Open' }, 'o') : null,
            item.rejected ? jsx('span', { className: 'fmc-badge is-rej', title: 'Rejected (X brings it back)', children: 'Rejected' }, 'x') : null
          ] }, 'f'),
          col.view.showNames || item.rating || names.length ? jsxs('span', { className: 'fmc-cap', children: [
            // Lane p13-med (MED-023): the reference names on the item lead its caption.
            names.length ? jsx('span', { className: 'fmc-ref', 'data-testid': 'media-col-ref', 'data-user-text': '1', title: `Reference: ${names.join(', ')}`, children: names.join(' · ') }, 'ref') : null,
            col.view.showNames ? jsx('span', { className: 'fmc-name', 'data-user-text': '1', children: name }, 'n') : null,
            item.rating ? jsx(Stars, { n: item.rating }, 'r') : null
          ] }, 'cap') : null
        ]
      }, 'b'),
      // Lane p12-med item 3 (MED-007): a mark that could not be saved says so on its tile, never only in a log.
      failedHere ? jsxs('span', { className: 'fmc-fail', role: 'alert', 'data-testid': 'media-col-mark-failed', children: [
        jsx('span', { className: 'fmc-fail-t', children: 'Mark not saved' }, 't'),
        jsx('button', { type: 'button', className: 'fw-btn fmc-retry', 'data-testid': 'media-col-mark-retry', title: 'Retry saving the mark', onClick: () => void retryMediaMarks(ownerScope), children: 'Retry' }, 'r')
      ] }, 'fail') : null
    ]
  }, item.id)
}

// lane p7-jobs (IMG-119): the footer counts the work in flight too ("1 running"), never "0 of 0 results" while a run is on.
function footCount(col, folderFiles) {
  const done = col.unit === 'items' && col.count === col.total ? `${col.count} ${col.count === 1 ? 'item' : 'items'}` : `${col.count} of ${col.total} ${col.unit}`
  const live = col.runningCount
  if (!col.count && !live) return '' // w45-s15 item 3 (MED-041): nothing shown, nothing running: no count. w45-s22: the foot keeps
  // its 44 px row then (.fmc-foot: one control line high inside its padding, content-box), so its divider stays the page's bottom line (W32Fix5 4).
  if (!col.count) return `${live} running`
  if (!live) return done
  return col.total ? `${done} · ${live} running` : `${live} running`
}

// w39-face 8: one day head and N tile cells built from the real tile's boxes (fmc-day/fmc-dayh/fmc-cell/fmc-frame/fmc-cap),
// each painted as a skeleton, so the boxes are the ones the pictures take.
function ColumnSkeleton({ names = true, n = 8 }) {
  return jsxs('section', { className: 'fmc-day is-skel', 'aria-hidden': 'true', 'data-testid': 'media-col-skeleton', children: [
    jsx('h3', { className: 'fmc-dayh', children: jsx('span', { className: 'fmc-skel', children: 'Today' }) }, 'h'),
    jsx('ul', { className: 'fmc-grid', children: Array.from({ length: n }, (_, i) => jsx('li', { className: 'fmc-cell is-skel', 'data-testid': 'media-col-skel', children: jsxs('span', { className: 'fmc-tile', children: [
      jsx('span', { className: 'fmc-frame fmc-skel' }, 'f'),
      names ? jsx('span', { className: 'fmc-cap', children: jsx('span', { className: 'fmc-name fmc-skel', children: 'Picture' }) }, 'c') : null
    ] }) }, 'sk' + i)) }, 'g')
  ] })
}
function RunningTile({ job, jobs, now, takeLabels, showNames }) {
  const since = job.startedAt || (filmSuiteFirstSeen.has(job.jobId) ? filmSuiteFirstSeen.get(job.jobId) : (filmSuiteFirstSeen.set(job.jobId, now), now))
  const elapsed = Math.max(0, now - since)
  const est = job.state === 'running' ? kindEstimateMs(jobs, job.module) : null // w25-imgfix: the chip's estimate
  const pct = est ? Math.min(99, Math.round(elapsed / est * 100)) : null
  const label = jobDisplayLabel(job, takeLabels)
  // The job's own kind (lane w10-shared item 6): a picture, video or sound glyph in the frame, not an empty box.
  const kind = job.module === 'shoot' ? 'video' : job.module === 'voice' || job.module === 'music' ? 'audio' : 'image'
  // The rows are the Jobs list's own (normalizeListedJob), so a take whose cancel is not settled carries cancelPending
  // here too and reads as its Jobs row does: no clock, no progress, never "Waiting". Its words are longer than a clock
  // and would wrap over the kind glyph in the corner badge, so they take the glyph's place in the middle of the frame.
  const pending = job.cancelPending === true
  const word = job.state === 'queued' ? JOB_STATES.queued.word : clock(elapsed)
  return jsx('li', { className: 'fmc-cell is-running', 'data-testid': 'media-col-running', 'data-job-id': job.jobId, 'data-state': job.state, 'data-cancel-pending': pending ? 'true' : undefined, title: pending ? `${jobTooltip(job, label)} · ${WILL_BE_CANCELLED}` : jobTooltip(job, label), children: jsxs('div', { className: 'fmc-tile', children: [
    jsxs('span', { className: 'fmc-frame is-job', children: [
      pending
        ? jsx('span', { className: 'fmc-runword', 'data-testid': 'media-col-run-word', children: WILL_BE_CANCELLED }, 'k')
        : jsx('span', { className: 'fmc-runkind', 'data-testid': 'media-col-run-kind', 'data-kind': kind, 'aria-hidden': 'true', children: jsx(Icon, { name: kind }) }, 'k'),
      pending ? null : jsxs('span', { className: 'fmc-badge is-time', 'data-testid': 'media-col-run-word', children: [jsx(Icon, { name: 'take' }, 'i'), word] }, 't'),
      job.state === 'queued' || pending ? null : jsx('span', { className: cn('fmc-prog', pct == null && 'is-open'), role: 'progressbar', 'aria-label': `${label} progress`, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct == null ? undefined : pct, children: jsx('i', { style: pct == null ? undefined : { width: pct + '%' } }) }, 'p')
    ] }, 'f'),
    // lane p7-jobs (PRJ-016): the result name like the Jobs row (middle-cut); the prompt stays the tooltip.
    showNames ? jsx('span', { className: 'fmc-cap', children: jsx('span', { className: 'fmc-name', 'data-user-text': '1', 'data-name': job.resultName || undefined, children: jsx(JobName, { job, label }) }) }, 'c') : null
  ] }) }, job.module + ':' + job.jobId)
}

function MediaColumn({ col, ownerScope, jobs, wake, onImported, script = null, assign = null, onAssign = null, onCloseAssign = null }) {
  const takeLabels = useValue($shootTakeLabels)
  // Lane w10-shared item 2: the footer says what it counts; the folder files (once read) are named beside the results.
  const folders = useValue($shootMediaFolders)
  const folderFiles = folders && Array.isArray(folders.listed) && folders.listed.length && Array.isArray(folders.assets) ? folders.assets.length : 0
  const current = useValue($recentCurrent)
  // p5d-med item 2: the folder listing belongs to the ONE Shoot workbench ($shootMediaFolders); with a project open
  // the column wakes it (as the library does) so the project's folder files can be listed here.
  useEffect(() => { if (col.hasCut && !folders && wake) wake() }, [col.hasCut, Boolean(folders)])
  const openPicture = useValue($recentOpenPicture)
  const pop = usePopover()
  const [searchOpen, setSearchOpen] = useState(Boolean(col.view.query))
  const [note, setNote] = useState('')
  const [menu, setMenu] = useState(null)
  const [namer, setNamer] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const references = useProjectReferences(col.project)
  const [assigned, setAssigned] = useState('')
  const onMenu = (item, x, y) => { if (script && script.refresh) script.refresh(); setMenu({ item, x, y }) }
  const gridRef = useRef(null)
  const searchRef = useRef(null)
  const now = useClock(col.running.some(job => job.state === 'running'))
  useEffect(() => { if (searchOpen && searchRef.current) searchRef.current.focus() }, [searchOpen])
  // The picture on the Image stage scrolls into view in the column (as it did in Recent).
  useEffect(() => {
    const grid = gridRef.current
    const node = grid && current ? grid.querySelector(`[data-job-id="${current}"]`) : null
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' })
  }, [current, col.page, col.visible])
  // Lane p7-vid (VID-100): K on a selected clip tile keeps it (unkeeps when kept) through the Media marks, the same
  // write as Keep in the Take tab; the tile menu's Keep does the same.
  // Lane p13-med: a folder clip that is a take (takeId) keeps under the take's id, the Take tab's write.
  const keepClip = item => item && (item.kind === 'video' || item.kind === 'audio') && (item.source !== 'file' || item.takeId) && ownerScope ? writeMediaMarks(ownerScope, [{ item_id: markIdOf(item), kept: !item.kept }]) : Promise.resolve(false)
  const onKey = (event, id) => {
    if (event.key === 'k' || event.key === 'K') {
      const item = col.byId(id)
      const changes = item && (item.source !== 'file' || item.takeId) ? markKeyChanges(event, [{ ...item, id: markIdOf(item) }]) : null
      if (changes && changes.length && ownerScope) { event.preventDefault(); event.stopPropagation(); void writeMediaMarks(ownerScope, changes) }
      return
    }
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 'up', ArrowDown: 'down', Home: 'home', End: 'end' }
    if (event.key === 'Enter') { event.preventDefault(); if (!col.openSound(col.byId(id)) && !col.openOnImage(col.byId(id))) col.openLarge(id, event.currentTarget); return }
    if (!(event.key in moves)) return
    const grid = gridRef.current
    const buttons = grid ? [...grid.querySelectorAll('[data-testid="media-col-item"] .fmc-tile')] : []
    const at = buttons.indexOf(event.currentTarget)
    if (at < 0) return
    const cell = event.currentTarget.closest('ul')
    const cols = cell ? Math.max(1, getComputedStyle(cell).gridTemplateColumns.split(' ').filter(Boolean).length) : 1
    const m = moves[event.key]
    const next = m === 'home' ? 0 : m === 'end' ? buttons.length - 1 : m === 'up' ? at - cols : m === 'down' ? at + cols : at + m
    event.preventDefault(); event.stopPropagation()
    if (next < 0 || next >= buttons.length) return
    buttons[next].focus()
    const li = buttons[next].closest('[data-job-id]')
    if (li) col.select(li.dataset.jobId)
  }
  const doImport = async () => {
    setNote('')
    if (col.page === 'image' && openPicture) { openPicture.run(); return }
    // Lane w25-cutfix (AUD-150; Resolve's Media Pool import offers the media the page works with): on Audio the column
    // lists sounds, so Import… asks for a sound and opens it in Audio through the same commit as Choose track… (the
    // folder is approved first; the file then lists in the column).
    if (col.page === 'music') {
      const sound = await pickPaths({ filters: [{ name: 'Sound', extensions: AUDIO_EXTENSIONS }], multiple: false, title: 'Import sound' })
      if (sound && sound[0]) openSoundInAudio(sound[0])
      return
    }
    const picked = await pickPaths({ filters: [{ name: 'Pictures', extensions: IMPORT_EXTENSIONS }], multiple: false, title: 'Import picture' })
    if (!picked || !picked[0] || !ownerScope) return
    try {
      const picture = await importPicture(ownerScope, { path: picked[0], wake })
      $mediaFeedStale.set($mediaFeedStale.get() + 1)
      if (onImported) onImported(picture)
    } catch (error) { setNote(String((error && error.message) || error)) }
  }
  const drawer = col.narrow
  const v = col.view
  // The Cut source hook, readable on the column element (the page-live harness reads the atom the
  // Cut viewer reads, as the Cut module exposes it on its own root).
  const rootRef = useRef(null)
  useEffect(() => { if (rootRef.current) rootRef.current.__cutSourceRequest = $cutSourceRequest })
  // Lane w14-cut item 1 (GEM-087): on Cut the docked column resizes like Image's panes (shared pane frame).
  const cutOn = col.page === 'timeline' && !drawer && col.visible
  const cutPanes = useValue($cutPanes)
  const rowW = useRowWidth(rootRef, cutOn)
  const pane = useCutMediaPane(cutOn, rowW, cutPanes)
  useEffect(() => { publishCutPanes({ media: cutOn && rowW ? pane.width : 0 }) }, [cutOn, rowW, pane.width])
  // w32-fix5 GEM-203: the same handle and remembered width on Image, Video and Audio (Script keeps its own panes).
  const sideOn = !cutOn && !drawer && col.visible && ['image', 'shoot', 'music'].includes(col.page)
  const [sideRowW, sidePanelW] = useRowAndPanel(rootRef, sideOn, col.page)
  const side = useSideMediaPane(col.page, sideOn, sideRowW, sidePanelW)
  const handle = cutOn && rowW ? { pane, rowW } : sideOn && sideRowW ? { pane: side, rowW: sideRowW } : null
  // Files dropped from outside land in Media › Imported (the column then shows that bin).
  const drop = useFileDrop({ ownerScope, wake, onImported: () => col.setFilter({ bin: 'imported' }) })
  // w32-fix5 GEM-202: Ctrl+I = Import… (the title row's icon) while the column is shown and the keys are on the page.
  const importRef = useRef(null)
  importRef.current = doImport
  useEffect(() => {
    if (!col.visible) return undefined
    const onKey = event => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || (event.key !== 'i' && event.key !== 'I') || event.defaultPrevented) return
      const t = event.target, row = rootRef.current && rootRef.current.closest('.fsp-row')
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (!row || (t && t !== document.body && !row.contains(t))) return
      event.preventDefault(); void importRef.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [col.visible])
  return jsxs('aside', {
    ref: rootRef, ...drop.props,
    className: cn('fmc', drawer ? 'is-drawer' : 'is-docked'), style: handle ? { '--fsp-media-w': handle.pane.width + 'px', '--fw-dock-w': handle.pane.width + 'px' } : undefined, 'aria-label': 'Media', 'data-testid': 'media-column', 'data-page': col.page, 'data-tile': v.tile, 'data-bin': v.bin, 'data-types': col.types.join(','), 'data-bin-counts': MEDIA_BINS.filter(b => col.hasCut || (b !== 'cut' && b !== 'uncut')).map(b => `${b}:${col.binCounts[b]}`).join(','),
    onKeyDown: event => { if (event.key === 'Escape' && drawer && !event.defaultPrevented) { event.preventDefault(); col.setVisible(false) } },
    children: [
      jsx('style', { children: MEDIA_COLUMN_CSS + SHOT_PICKER_CSS + REFERENCE_CSS + MEDIA_CUTS_CSS }, 'css'),
      ...(handle ? PaneSplitters({ panes: handle.pane, fwW: handle.rowW, inspOpen: false, flip: true, dockLabel: 'Media width', testids: ['media-col-split-none', 'media-col-split'] }) : []),
      jsxs('div', { className: 'fmc-top', ref: pop.ref, children: [
      jsxs('header', { className: 'fmc-head', children: [
        jsx('h2', { className: 'fmc-title', children: 'Media' }, 't'),
        jsx('span', { className: 'fmc-grow' }, 'g'),
        // GEM-217 (approved) as changed by maintainer review (lane w39-p2-chrome, notes 1 and 2: the hide button
        // moves all the way down, the library opened from two places): the head is Media · Filter (search, show, type,
        // rating, sort, view in ONE menu). Show/hide is ONE toggle and the library ONE button, both in the bottom bar
        // (frame-bar.js), never moving; G still opens the library. The drawer (the column OVER the page) keeps its Close (Esc).
        jsx(IconButton, { icon: 'filter', label: 'Filter', title: 'Filter: search, show, type, rating, view', pressed: pop.open === 'filter' || filterActive(col) || Boolean(v.query), testid: 'media-col-filter', onClick: () => pop.toggle('filter') }, 'f'),
        drawer ? jsx(IconButton, { icon: 'close', label: 'Close Media', title: 'Close (Esc)', testid: 'media-col-close', onClick: () => col.setVisible(false) }, 'x') : null,
      ] }, 'head'),
      false ? jsx('div', { className: 'fmc-search', children: jsx('input', { ref: searchRef, type: 'search', className: 'fmc-input', 'data-testid': 'media-col-search', 'aria-label': 'Search prompts, names and tags', placeholder: 'Search', value: v.query, maxLength: 200,
        onChange: event => col.setFilter({ query: event.target.value }), onKeyDown: event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); col.setFilter({ query: '' }); setSearchOpen(false) } } }) }, 'search') : null,
      // w32-fix5 GEM-202: while a filter is set, one quiet line names what is shown and how many ("Kept · Pictures · 11").
      filterActive(col) ? jsx('p', { className: 'fmc-fline', 'data-testid': 'media-col-filter-line', children: filterLine(col) }, 'fline') : null,
      pop.open === 'filter' ? jsx(FilterMenu, { col, searchRef, onImport: () => void doImport(), close: () => pop.setOpen('') }, 'fm') : null
      ] }, 'top'),
      jsx('div', { className: 'fmc-body', ref: gridRef, 'data-testid': 'media-col-grid', children: [
        // Lane w23-bins (CUT-180): the project's cuts head the column (Resolve's Timelines bin), when videos are shown.
        jsx(CutsGroup, { project: col.project, ownerScope, on: col.visible && col.hasCut && col.types.includes('video') && (v.bin === 'all' || v.bin === 'cut'), query: v.query, showNames: v.showNames, files: col.cutFiles, onNote: setNote }, 'cuts'),
        // w39-face 8 (GEM-212, maintainer review): while the feed reads the first time
        // the column draws its day head and tiles as skeletons at their final size (the library's LibrarySkeleton is the
        // model), so nothing moves when the pictures arrive. No sentence, no spinner.
        col.shown.length || col.running.length || col.loading
          ? [
              col.running.length ? jsxs('section', { className: 'fmc-day', children: [jsx('h3', { className: 'fmc-dayh', children: 'Running' }, 'h'), jsx('ul', { className: 'fmc-grid', children: col.running.map(job => jsx(RunningTile, { job, jobs, now, takeLabels, showNames: v.showNames }, job.module + ':' + job.jobId)) }, 'g')] }, 'run') : null,
              col.loading && !col.shown.length ? jsx(ColumnSkeleton, { names: v.showNames }, 'skel') : null,
              ...col.groups.map(group => jsxs('section', { className: 'fmc-day', 'data-day': group.label, children: [
                jsx('h3', { className: 'fmc-dayh', 'data-testid': 'media-col-day', children: group.label }, 'h'),
                jsx('ul', { className: 'fmc-grid', children: group.entries.map(entry => jsx(Tile, { col, entry, ownerScope, current: col.page === 'image' ? current : col.current, takeLabels, onKey, onMenu, names: namesOf(references.references, entry.item) }, entry.item.id)) }, 'g')
              ] }, group.label))
            ]
          // w33-design GEM-201 point 11 (DESIGN.md Shared components 11): the shared quiet well, one button naming the next step;
          // a filter that hides everything offers Clear filter, an empty project Import…; no sentence (drops "Nothing matches this filter.").
          : jsx(EmptyWell, { testid: 'media-col-empty', icon: col.total ? 'search' : 'image', action: col.total
              ? { label: 'Clear filter', testid: 'media-col-empty-clear', run: () => col.setFilter({ bin: 'all', types: PAGE_TYPES[col.page] || MEDIA_TYPES, minRating: 0, query: '' }) }
              : { label: 'Import…', title: 'Import… (Ctrl+I)', testid: 'media-col-empty-import', run: () => void doImport() } }, 'empty')
      ] }, 'body'),
      note || col.issue ? jsx('p', { className: 'fmc-note', role: 'alert', 'data-testid': 'media-col-note', children: note || col.issue }, 'note') : null,
      drop.note ? jsx('p', { className: 'fmc-empty fmc-dropnote', role: 'status', 'data-testid': 'media-drop-note', children: drop.note }, 'dn') : null,
      jsx(DropVeil, { over: drop.over }, 'veil'),
      menu ? jsx(ItemMenu, { menu, script: script || { has: false }, onOpenLarge: id => col.openLarge(id, null), onOpenImage: col.canOpenInImage(menu.item) ? item => col.openInImage(item) : null, onOpenAudio: item => col.openSound(item), onAssign: item => onAssign && onAssign(item), onKeep: item => void keepClip(item), onReference: col.project && col.project.project_id && referenceKindOf(menu.item) && referenceIdOf(menu.item) ? item => setNamer({ item, x: menu.x, y: menu.y }) : null, onDelete: ownerScope ? item => setDeleting(item) : null, onClose: () => setMenu(null) }, 'menu') : null,
      deleting ? jsx(TakeDeleteDialog, { ownerScope, take: { id: deleting.id, label: (takeLabels && takeLabels[deleting.id]) || deleting.label }, onDeleted: () => {}, onClose: () => setDeleting(null),
        returnTo: () => gridRef.current && [...gridRef.current.querySelectorAll('[data-testid="media-col-item"]')].find(cell => cell.dataset.jobId === deleting.id)?.querySelector('.fmc-tile') }, 'delete') : null,
      namer ? jsx(ReferenceNamer, { at: namer, item: namer.item, project: col.project, script, onClose: () => setNamer(null), onNamed: () => { col.setSelected(namer.item.id); setNamer(null) } }, 'namer') : null,
      assign && script && script.has ? jsx(ShotPicker, { ownerScope, item: assign, script, onClose: () => onCloseAssign && onCloseAssign(), onAssigned: shot => { if (onCloseAssign) onCloseAssign(); setNote(''); col.setSelected(assign.id); setAssigned(`Assigned to shot ${shot.label}.`) } }, 'pick') : null,
      assigned ? jsx('p', { className: 'fmc-empty fmc-dropnote', role: 'status', 'data-testid': 'media-shot-note', children: assigned }, 'an') : null,
      jsxs('footer', { className: 'fmc-foot', children: [
        // p5d-med: with the folder files listed the footer counts what it shows ("24 items"; "6 of 24 items" filtered).
        jsx('span', { className: 'fmc-count', 'data-testid': 'media-col-count', title: `${col.count} shown of ${col.total} ${col.unit} in ${BIN_LABEL[v.bin]}${folderFiles && col.unit === 'results' ? ` · ${folderFiles} files in your folders` : ''}${col.runningCount ? ` · ${col.runningCount} running` : ''}`, children: footCount(col, folderFiles) }, 'c')
      ] }, 'foot')
    ]
  })
}

// Width: --fsp-media-w = 256 px, the inspector's default width (--fw-insp-w in workstation.js).
const MEDIA_COLUMN_CSS = `${JOB_NAME_CSS}
.fmc{${FW_TOKENS};--fmc-ctl:24px;--fmc-ic:16px;--fmc-run-ic:28px;--fmc-badge:18px;--fmc-badge-ic:12px;--fmc-check:14px;--fmc-prog:3px}
.fmc{position:relative;flex:0 0 var(--fsp-media-w,256px);width:var(--fsp-media-w,256px);display:flex;flex-direction:column;min-height:0;min-width:0;border-right:1px solid var(--fw-line);background:var(--ui-bg-chrome);color:var(--ui-text-secondary);font-size:var(--fw-fs);line-height:1.35}
/* Lane w14-cut item 1: the drag handle on the docked column's right edge (the shared .fw-split, side left). */
.fmc>.fw-split[data-side=left]{left:auto;right:-4px;margin-left:0}
.fmc.is-drawer{position:absolute;z-index:62;left:0;top:0;bottom:0;width:85%;flex:none;box-shadow:var(--fw-shadow)}
.fsp-scrim{position:absolute;z-index:61;inset:0;border:0;padding:0;margin:0;background:color-mix(in srgb,var(--ui-bg-sidebar) 55%,transparent);cursor:default}
.fmc-ic{width:var(--fmc-ic);height:var(--fmc-ic);flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.fmc-ib{display:inline-flex;align-items:center;justify-content:center;width:var(--fmc-ctl);height:var(--fmc-ctl);padding:0;margin:0;border:1px solid transparent;border-radius:var(--fw-r1);background:transparent;color:var(--ui-text-secondary);cursor:pointer}
.fmc-ib:hover{background:var(--fw-hover);color:var(--ui-text-primary)}
/* w12-o-frame M-158: on = Hermes SegmentedControl active (bg-background + shadow), no accent tint. */
.fmc-ib.is-on{background:var(--fw-sel-bg,var(--background,var(--ui-bg-chrome)));box-shadow:var(--fw-sel-shadow,0 0.0625rem 0.125rem color-mix(in srgb,#000 5%,transparent));border-color:transparent;color:var(--ui-text-primary)}
.fmc-ib:focus-visible,.fmc-tile:focus-visible,.fmc-btn:focus-visible,.fmc-select:focus-visible,.fmc-input:focus-visible,.fmc-seg button:focus-visible{outline:2px solid var(--dt-ring,var(--ui-accent));outline-offset:1px}
.fmc-vsec{display:flex;flex-direction:column;gap:6px;padding:0 4px 4px}
.fmc-vsec .fw-menu-h{padding-left:4px}
.fmc-msearch{display:block;width:auto;margin:6px 8px;box-sizing:border-box;align-self:stretch}
.fmc-head{position:relative;display:flex;align-items:center;gap:2px;box-sizing:border-box;height:var(--fw-bar-h,2.25rem);padding:0 6px 0 10px;border-bottom:1px solid var(--fw-line)} /* w32-fix5 GEM-202: the 36 px panel title row (DESIGN.md Shared components 3) */
.fmc-title{margin:0;font-size:var(--fw-fs);font-weight:600;color:var(--ui-text-primary)}
.fmc-grow{flex:1 1 auto;min-width:0}
.fmc-search{padding:0 8px 4px}
.fmc-input,.fmc-select{box-sizing:border-box;min-height:var(--fmc-ctl);height:var(--fmc-ctl);border:1px solid var(--fw-line-strong);border-radius:var(--fw-r1);background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs);padding:0 6px}
.fmc-input{width:100%}
.fmc-input::placeholder{color:var(--ui-text-secondary)}
.fmc-fline{margin:0;padding:4px 10px;border-bottom:1px solid var(--fw-line);color:var(--fw-t3,var(--ui-text-secondary));font-size:var(--fw-fs);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fmc-menu{position:absolute;z-index:81;display:flex;flex-direction:column;padding:4px;border-radius:var(--fw-r2);background:var(--fw-s3);box-shadow:var(--fw-shadow),0 0 0 1px var(--fw-line-2);right:6px;top:calc(var(--fw-bar-h,2.25rem) - 2px);width:220px;max-height:70vh;overflow-y:auto}
.fmc-menu .fw-menu-h{padding:8px 10px 2px;color:var(--fw-t3);font-size:var(--fw-fs,.75rem);font-weight:600}
.fmc-menu .fw-menu-sep{margin:4px 6px;border-top:1px solid var(--fw-line-2)}
.fmc-menu .fw-menu-i{display:flex;align-items:center;gap:8px;height:var(--fw-ctl-h,1.75rem);padding:0 10px;border:0;border-radius:var(--fw-r1);background:transparent;color:var(--fw-t1);font:inherit;font-size:var(--fw-fs,.75rem);text-align:left;cursor:default;width:100%}
.fmc-menu .fw-menu-i:hover,.fmc-menu .fw-menu-i:focus-visible{background:var(--fw-sel-bg);outline:none}
.fmc-mg{display:flex;flex-direction:column}
.fmc-mi-c{flex:none;display:inline-flex;width:var(--fmc-ic);height:var(--fmc-ic)}
.fmc-mrow{padding:2px 10px}
.fmc-bin{flex:1 1 auto;min-width:0;max-width:100%}
.fmc-types{display:inline-flex;gap:1px}
/* w12-look2 (decision 3): the type filter on the neutral track (look A visible). */
.fmc-types{padding:2px;border-radius:var(--fw-r-track,5px);background:var(--fw-track)}
.fmc-top{position:relative;flex:none}
.fmc-pop{position:absolute;z-index:70;right:6px;top:34px;width:220px;display:flex;flex-direction:column;gap:6px;padding:8px;border:1px solid var(--fw-line-strong);border-radius:var(--fw-r2);background:var(--ui-bg-chrome);background-image:linear-gradient(var(--fw-row-sel),var(--fw-row-sel));box-shadow:var(--fw-shadow);color:var(--ui-text-primary)}
.fmc-pop.is-filter{top:100%;margin-top:-4px}
.fmc-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.fmc-check{display:flex;align-items:center;gap:6px;min-height:var(--fmc-ctl);cursor:pointer}
.fmc-check input{width:var(--fmc-check);height:var(--fmc-check);margin:0;accent-color:var(--ui-accent)}
.fmc-seg{display:inline-flex;gap:2px}
.fmc-seg button{min-width:var(--fmc-ctl);min-height:var(--fmc-ctl);padding:0 6px;border:1px solid var(--fw-line-strong);border-radius:var(--fw-r1);background:transparent;color:var(--ui-text-secondary);font:inherit;font-size:var(--fw-fs);cursor:pointer}
.fmc-seg button[aria-pressed=true]{background:var(--fw-sel-bg,var(--background,var(--ui-bg-chrome)));box-shadow:var(--fw-sel-shadow,0 0.0625rem 0.125rem color-mix(in srgb,#000 5%,transparent));border-color:transparent;color:var(--ui-text-primary)}
.fmc-btn{min-height:var(--fmc-ctl);padding:0 8px;border:1px solid var(--fw-line-strong);border-radius:var(--fw-r1);background:transparent;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs);cursor:pointer;white-space:nowrap}
.fmc-btn:hover{background:var(--fw-hover)}
.fmc-body{flex:1 1 auto;min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:2px 8px 8px}
.fmc-day + .fmc-day{margin-top:12px}
.fmc-skel{display:block;background:var(--fw-track);border-radius:var(--fw-r1);color:transparent;animation:fmc-pulse 1.4s ease-in-out infinite}
.fmc-dayh .fmc-skel{width:30%}
.fmc-cell.is-skel .fmc-frame.fmc-skel{border-radius:0;box-shadow:none}
.fmc-cell.is-skel .fmc-name.fmc-skel{flex:0 1 auto;width:70%}
@keyframes fmc-pulse{0%,100%{opacity:.55}50%{opacity:1}}
@media (prefers-reduced-motion:reduce){.fmc-skel{animation:none}}
.fmc-dayh{margin:6px 0 6px;font-size:var(--fw-fs);font-weight:600;color:var(--ui-text-secondary)}
.fmc-grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 8px}
.fmc[data-tile=s] .fmc-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 4px}
.fmc[data-tile=l] .fmc-grid{grid-template-columns:minmax(0,1fr)}
.fmc.is-drawer[data-tile=s] .fmc-grid{grid-template-columns:repeat(4,minmax(0,1fr))}
.fmc.is-drawer[data-tile=l] .fmc-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
.fmc-cell{min-width:0}
.fmc-tile{display:flex;flex-direction:column;gap:3px;width:100%;padding:0;margin:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}
.fmc-frame{position:relative;display:block;overflow:hidden;background:var(--fw-track);box-shadow:inset 0 0 0 1px var(--fw-line)}
.fmc-cell .fmc-frame{width:100%;aspect-ratio:16 / 10}
.fmc-cell .fmc-frame > .fmc-img,.fmc-cell .fmc-frame > .fsp-m-img{position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover}
.fmc-cell .fmc-frame > .fsp-thumb-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:var(--fw-fs);color:var(--ui-text-secondary)}
.fmc-cell .fmc-frame > svg{width:100%;height:100%}
.fmc-cell.is-selected .fmc-frame{box-shadow:inset 0 0 0 2px var(--ui-text-primary)}
/* w12-o-frame M-163 (board 3): the selected / current tile = a 2 px ring in --ui-text-primary drawn over the picture, never the accent. */
.fmc-cell.is-selected .fmc-frame::after,.fmc-cell.is-current .fmc-frame::after{content:"";position:absolute;inset:0;box-shadow:inset 0 0 0 2px var(--ui-text-primary);pointer-events:none}
.fmc-tile:hover .fmc-frame{box-shadow:inset 0 0 0 1px var(--fw-line-strong)}
.fmc-cell.is-rejected .fmc-img{opacity:.45}
.fmc-badge{position:absolute;z-index:1;display:inline-flex;align-items:center;gap:2px;min-height:var(--fmc-badge);padding:0 4px;border-radius:var(--fw-r1);background:color-mix(in srgb,var(--ui-bg-chrome) 86%,transparent);color:var(--ui-text-primary);font-size:var(--fw-fs);font-weight:600;font-variant-numeric:tabular-nums}
.fmc-badge .fmc-ic{width:var(--fmc-badge-ic);height:var(--fmc-badge-ic)}
.fmc-badge.is-flag{left:3px;top:3px;padding:0 3px;color:var(--ui-accent)}
.fmc-badge.is-stack{right:3px;top:3px}
.fmc-badge.is-cut{left:3px;bottom:3px;padding:0 3px}
.fmc-badge.is-dur{right:3px;bottom:3px}
.fmc-badge.is-open{right:3px;top:3px;background:var(--ui-text-primary);color:var(--ui-bg-chrome)}
.fmc-badge.is-rej{left:3px;bottom:3px}
.fmc-badge.is-time{left:3px;top:3px}
.fmc-frame.is-job{aspect-ratio:16 / 10;width:100%}
.fmc-runkind{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--ui-text-secondary)}
.fmc-runkind .fmc-ic{width:var(--fmc-run-ic);height:var(--fmc-run-ic)}
/* A take that will be cancelled: its words where the kind glyph sits, centred, on as many lines as the tile needs. */
.fmc-runword{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:0 6px;text-align:center;color:var(--ui-text-secondary);font-size:var(--fw-fs)}
.fmc-prog{position:absolute;left:4px;right:4px;bottom:6px;height:var(--fmc-prog);background:var(--fw-line-strong);overflow:hidden}
.fmc-prog > i{display:block;height:100%;width:0;background:var(--ui-accent)}
.fmc-prog.is-open > i{width:35%;animation:fmc-run 1.4s ease-in-out infinite}
@keyframes fmc-run{from{transform:translateX(-100%)}to{transform:translateX(300%)}}
.fmc-cap{display:flex;align-items:center;gap:6px;min-width:0;padding-right:2px}
.fmc-name{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fw-fs);color:var(--ui-text-secondary)}
.fmc-stars{flex:none;font-size:var(--fw-fs);color:var(--ui-text-primary);letter-spacing:-1px}
.fmc-empty,.fmc-note{margin:8px 2px;font-size:var(--fw-fs);color:var(--ui-text-secondary)}
.fmc-note{margin:4px 8px;color:color-mix(in srgb,var(--fw-err) 55%,var(--ui-text-primary))}
.fmc-fail{display:flex;align-items:center;justify-content:space-between;gap:4px;min-height:var(--fw-ctl-h-sm);font-size:var(--fw-fs-meta);color:color-mix(in srgb,var(--fw-err) 55%,var(--ui-text-primary))}
.fmc-fail-t{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmc-retry{min-height:var(--fw-ctl-h-sm);padding:0 6px}
/* w39-p2-chrome (maintainer note 3): the foot is as tall as the page's bottom status row (.fw-cap,
   44 px), so its top line, its text and the row's line and text meet across the divider (content box = one control line,
   --fw-ctl-h 28 px, the caption row's: 1 + 7 + 28 + 8 = 44; no raw height, design-ratchet); text on the head title's 10 px inset. */
.fmc-foot{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:7px 8px 8px 10px;box-sizing:content-box;min-height:var(--fw-ctl-h);line-height:var(--fw-ctl-h);border-top:1px solid var(--fw-line)}
.fmc-count{font-size:var(--fw-fs);color:var(--ui-text-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}
.fmc .fml-drop{position:absolute;inset:6px;z-index:80;display:flex;align-items:center;justify-content:center;border:2px dashed var(--ui-accent);background:color-mix(in srgb,var(--ui-bg-chrome) 90%,transparent);color:var(--ui-text-primary);font-size:var(--fw-fs);pointer-events:none;text-align:center;padding:12px}
.fmc-dropnote{margin:4px 8px}
`

export { MEDIA_COLUMN_CSS, MediaColumn, RunningTile };
