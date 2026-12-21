// The start screen B-S1 (approved, board B-start-s1; lockup A from C-lockup): the
// Continuo wordmark with "Film Suite" small and spaced above it, one line, two buttons,
// "Recent" as a picture grid with Loose work as the last tile, and the whole surface takes a
// dropped picture (the drop target shows only while something is dragged over it).
// It is the page's first view and, once decided, the bar's Start page.
import { BACKEND_SILENT, SAMPLE_INTERRUPTED, $projectChooser, $projectDecision, cancelCreateProject, loadRecent, chooseNoProject, closeProjectChooser, createProject, openDirectory, openRecent, recheckRecent, refuseWhileBusy, setCopyCurrentSetup, setProjectName } from "../session/project-session.js";
import { SHOOT_CONTEXT_PROJECT, resolveShootSession, shootSessionStorage } from "../context/project-state-keys.js";
import { FilmSuiteThumb, normalizeMediaItem } from "../../media/feed/normalize-media-item.js";
import { rest } from "../../shared/api/runtime.js";
import { usePluginEvent } from "../../shared/api/plugin-events.js";
import { FwIcon } from "../../shared/ui/icons.js";
import { SAMPLE_COVER } from "./sample-cover.js";
import { requestPage } from "../../page/page-request.js";
import { FW_TOKENS } from "../../shared/ui/theme.js";
import { dropHasMedia } from "../../shared/ui/thumbnails/media-stream-url.js";
import { useEffect, useRef, useState } from "../../shared/util/react.js";
import { Button, GlyphSpinner, Input, Tip, cn, host, pluginSettingsHref, useQuery, useValue } from "@hermes/plugin-sdk";
import { ID } from "../../shared/util/constants.js";
import { jsx, jsxs } from "react/jsx-runtime";

const SCRATCH = 'film_owner:scratch'
// A Recent tile whose folder or project file cannot be read: the fact; Open folder… beside it is the remedy.
const UNAVAILABLE = 'Project folder or project file unavailable'
// Project tiles before "All projects" (board: 3 × 2 with Loose work last; 2 × 2 when narrow).
const START_TILES_WIDE = 5
const START_TILES_NARROW = 3

const START_CSS = `
.fss{${FW_TOKENS};--fss-word:clamp(48px,9vw,112px);--fss-ic:16px;--fss-ic-l:24px;position:relative;display:flex;flex-direction:column;align-items:center;flex:1 1 auto;width:100%;height:100%;min-height:0;min-width:0;overflow:auto;box-sizing:border-box;padding:clamp(24px,9vh,112px) 32px 32px;font-size:var(--fw-fs,.75rem);line-height:1.45;color:var(--ui-text-secondary)}
.fss *{box-sizing:border-box}
.fss.is-first{justify-content:center;padding-top:32px}
/* w12-o-frame M-34: the content block sits in the middle of the free height (auto margins keep it scrollable), so two Recent tiles leave no empty band under them. */
.fss-in{display:flex;flex-direction:column;align-items:center;width:100%;max-width:1040px;min-width:0;margin:auto 0}
/* Kicker-to-wordmark ink gap as on C-lockup A (9 px over a 54 px wordmark ink = 0.17; the line box of .9 adds ~0.1 em). */
.fss-lock{display:flex;flex-direction:column;align-items:center;gap:calc(var(--fss-word) * .155);margin:0;min-width:0;max-width:100%}
.fss-kicker{margin:0;padding-left:.32em;font-size:var(--fw-fs,.75rem);font-weight:700;letter-spacing:.32em;text-transform:uppercase;color:var(--ui-text-secondary);white-space:nowrap}
.fss-word{margin:0;font-family:'Collapse',var(--font-sans,ui-sans-serif);font-weight:700;line-height:.9;text-transform:uppercase;letter-spacing:.04em;font-size:var(--fss-word);color:var(--ui-text-primary);white-space:nowrap}
.fss-line{margin:18px 0 0;text-align:center;color:var(--ui-text-secondary)}
.fss-bar{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:16px}
.fss-bar .fw-ic{width:var(--fss-ic);height:var(--fss-ic);flex:none;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.fss-act{display:inline-flex;align-items:center;gap:6px}
/* w39-p2-wins item 2: New project… is the one primary action of Start (accent fill), Open folder… stays secondary. */
.fss-bar .fss-primary{background:var(--fw-accent);border-color:transparent;color:var(--fw-on-accent)}
.fss-bar .fss-primary:hover{background:var(--fw-accent-hover);color:var(--fw-on-accent)}
.fss button,.fss input{font-size:var(--fw-fs,.75rem)}
/* w15-shell FRM-039 (board S1): Recent is as wide as the columns its cards fill (same column width as a full row), so a
   short list sits on the axis of the logotype and the buttons instead of hanging off the left edge. */
.fss-recent{--fss-cols:3;--fss-gap:16px;--fss-used:min(var(--fss-n,3),var(--fss-cols));width:calc((100% - (var(--fss-cols) - 1) * var(--fss-gap)) / var(--fss-cols) * var(--fss-used) + (var(--fss-used) - 1) * var(--fss-gap));margin-top:clamp(28px,6vh,64px);display:flex;flex-direction:column;gap:10px;min-width:0}
.fss.is-narrow .fss-recent{--fss-cols:2;--fss-gap:12px}
.fss-rhead{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.fss-h{margin:0;font-size:var(--fw-fs-title,.875rem);font-weight:600;color:var(--ui-text-primary)}
.fss-all{min-height:var(--fss-ic-l);margin:0 -4px 0 0;padding:2px 4px;border:0;border-radius:var(--fw-r1);background:transparent;color:var(--ui-text-secondary);cursor:pointer}
.fss-all:hover{color:var(--ui-text-primary)}
.fss-all:focus-visible,.fss-tile:focus-visible{outline:2px solid var(--dt-ring,var(--ui-accent));outline-offset:2px}
.fss-grid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(var(--fss-used),minmax(0,1fr));gap:var(--fss-gap)}
.fss-tile{display:flex;flex-direction:column;gap:6px;width:100%;margin:0;padding:4px;border:0;border-radius:var(--fw-r1,3px);background:transparent;color:var(--ui-text-primary);font:inherit;text-align:left;cursor:pointer;min-width:0}
.fss-tile:disabled,.fss-tile[aria-disabled="true"]{cursor:default}
/* w12-o-frame M-33: picture placeholders on a neutral well (Hermes editor surface), never the accent-mixed tier; neutral stroke. */
.fss-pic{position:relative;display:block;width:100%;aspect-ratio:16/9;overflow:hidden;border-radius:0;background:var(--ui-bg-editor,color-mix(in srgb,var(--ui-base) 6%,var(--ui-bg-chrome)));border:1px solid color-mix(in srgb,var(--ui-base) 10%,transparent)}
.fss-tile:hover:not(:disabled):not([aria-disabled="true"]) .fss-pic{border-color:color-mix(in srgb,var(--ui-base) 24%,transparent)}
/* w12-o-frame M-32: the current project = the selection look (Hermes Tabs active: bg-background + shadow-xs), no accent border. */
.fss-tile.is-current{background:var(--fw-row-sel);border-color:transparent;box-shadow:none;color:var(--ui-text-primary)}
.fss-pic img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.fss-pic .fsp-thumb-empty,.fss-pic .fss-noimg{display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:var(--ui-text-secondary)}
.fss-pic .fw-ic{width:var(--fss-ic-l);height:var(--fss-ic-l);fill:none;stroke:currentColor;stroke-width:1.5}
.fss-mosaic{position:absolute;inset:0;display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:1px}
.fss-mosaic>span{position:relative;overflow:hidden;background:color-mix(in srgb,var(--ui-base) 4%,var(--ui-bg-editor,color-mix(in srgb,var(--ui-base) 6%,var(--ui-bg-chrome))))}
.fss-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:var(--ui-text-primary)}
.fss-sub{margin-top:-4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ui-text-secondary)}
.fss-tile.is-missing .fss-name{color:var(--ui-text-secondary)}
.fss-tile.is-missing .fss-sub{color:var(--ui-text-primary)}
.fss-tile.is-missing .fss-noimg{color:var(--ui-red)}
.fss .fss-gear{align-self:center;display:inline-flex;align-items:center;justify-content:center;width:28px;aspect-ratio:1;padding:0;border:0;background:transparent;color:var(--ui-text-secondary);cursor:pointer}
.fss .fss-gear:hover{color:var(--ui-text-primary)}
.fss .fss-gear .fw-ic{width:var(--fss-ic);height:var(--fss-ic);fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}
.fss-status{display:flex;align-items:center;gap:10px;margin:16px 0 0;color:var(--ui-text-primary)}
.fss-error{margin:12px 0 0;color:var(--ui-red);text-align:center}
.fss-form{display:flex;flex-direction:column;gap:16px;width:100%;max-width:480px;margin-top:24px;padding:20px;border:1px solid var(--fw-line-strong);border-radius:var(--fw-r2);background:var(--fw-track)}
.fss-form-h{margin:0;font-size:var(--fw-fs-title,.875rem);font-weight:600;color:var(--ui-text-primary)}
.fss-dir{display:flex;align-items:center;gap:8px;min-width:0;margin:0;color:var(--ui-text-secondary)}
.fss-dir .fw-ic{width:var(--fss-ic);height:var(--fss-ic);flex:none;fill:none;stroke:currentColor;stroke-width:1.5}
.fss-dir>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fss-field{display:flex;flex-direction:column;gap:6px;color:var(--ui-text-secondary)}
.fss-field .fss-error{margin:0;text-align:left}
.fss-check{display:inline-flex;align-items:center;gap:8px;align-self:flex-start;color:var(--ui-text-primary);cursor:pointer}
.fss-check input{width:var(--fss-ic);height:var(--fss-ic);margin:0;accent-color:var(--ui-accent)}
.fss-form-act{display:flex;justify-content:flex-end;gap:8px}
.fss-drop{position:absolute;inset:8px;z-index:20;display:flex;align-items:center;justify-content:center;border:2px dashed var(--ui-accent);border-radius:var(--fw-r2);background:color-mix(in srgb,var(--fw-row-sel) 72%,transparent);backdrop-filter:blur(3px);pointer-events:none}
.fss-drop-t{font-size:var(--fw-fs,.75rem);font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--ui-text-primary)}
.fss.is-narrow{padding:24px 16px 16px}
.fss.is-narrow{--fss-word:clamp(40px,15vw,72px)}
`

// opened_at is optional (today's /projects/recent sends id, name, available).
function openedText(value) {
  const at = typeof value === 'number' ? value * (value < 1e12 ? 1000 : 1) : typeof value === 'string' ? Date.parse(value) : NaN
  if (!Number.isFinite(at)) return ''
  try { return new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date(at)) } catch { return '' }
}

// The newest results of one scope and how many it holds (read-only POST /media/feed).
function useScopeCover(ownerScope, enabled, count) {
  return useQuery({
    queryKey: ['film-suite', 'start-cover', ownerScope, count],
    queryFn: async () => {
      const payload = await rest('/media/feed', { method: 'POST', body: { schema: 'studio.media-feed/1', owner_scope: ownerScope, limit: 120 }, timeoutMs: 20_000 })
      if (!payload || payload.error || !Array.isArray(payload.items)) throw new Error('unavailable')
      const items = payload.items.map(normalizeMediaItem).filter(Boolean)
      return { items: items.filter(i => i.kind !== 'audio').slice(0, count), total: typeof payload.total === 'number' ? payload.total : payload.items.length }
    },
    enabled: Boolean(rest) && enabled,
    staleTime: 30_000,
    retry: false
  })
}

const itemsText = n => `${n} ${n === 1 ? 'item' : 'items'}`

// Lane p5e-frm item 5 (FRM-029/031, frame decision 10): GET /projects/recent carries each project's cover (the newest
// picture of its folders, else a clip, drawn through POST /media/thumb = a clip's poster frame) and its item_count
// (pictures + clips + sounds + scenes). A project without a cover falls back to its newest generated result (feed).
function useRecentCover(project, enabled) {
  const cover = project && project.cover && typeof project.cover.path === 'string' ? project.cover : null
  return useQuery({
    queryKey: ['film-suite', 'start-recent-cover', project ? project.project_id : '', cover ? cover.path : ''],
    queryFn: async () => {
      const payload = await rest('/media/thumb', { method: 'POST', body: { path: cover.path, approved_roots: cover.root ? [cover.root] : [], project_ref: { project_id: project.project_id }, size: 320, format: 'data_url' }, timeoutMs: 30_000 })
      if (!payload || typeof payload.data_url !== 'string') throw new Error('unavailable')
      return payload.data_url
    },
    enabled: Boolean(rest) && enabled && Boolean(cover),
    staleTime: 30_000,
    retry: false
  })
}

function ProjectTile({ project, current, onPick }) {
  const missing = project.available === false
  const scope = 'film_owner:' + project.project_id
  const counted = Number.isInteger(project.item_count)
  const pic = useRecentCover(project, !missing)
  const cover = useScopeCover(scope, !missing && !(project.cover && project.cover.path), 1)
  const first = cover.data && cover.data.items[0]
  const opened = openedText(project.opened_at)
  const count = counted ? itemsText(project.item_count) : cover.data ? itemsText(cover.data.total) : ''
  // w35-ui GEM-213 (maintainer review): the folder that tells equal names apart joins the one
  // sub line ("Sample film 2 · 29 items"), so every Recent caption is name + one line.
  const folder = typeof project.folder === 'string' && project.folder && project.folder !== project.name ? project.folder : ''
  const sub = missing ? (project.state === 'incomplete' ? 'Creation incomplete' : 'Project unavailable') : [current ? 'Open now' : opened, count].filter(Boolean).join(' · ')
  const tile = jsxs('button', {
    // PRJ-062 (lane w22-cut): a missing tile stays clickable (aria-disabled, not disabled): a click re-checks the folder.
    type: 'button', className: cn('fss-tile', current && 'is-current', missing && 'is-missing'), 'aria-disabled': missing ? 'true' : undefined,
    'aria-current': current ? 'true' : undefined, 'data-testid': 'project-recent', 'data-project': project.project_id, 'data-missing': missing ? 'true' : undefined,
    onClick: () => onPick(project, current),
    children: [
      jsx('span', { className: 'fss-pic', 'data-cover': pic.data ? 'recent' : first ? 'feed' : 'none', children: pic.data ? jsx('img', { src: pic.data, alt: '', draggable: false }) : first ? jsx(FilmSuiteThumb, { ownerScope: scope, item: first, className: '' }) : jsx('span', { className: 'fss-noimg', 'aria-hidden': 'true', children: jsx(FwIcon, { name: missing ? 'info' : 'film' }) }) }, 'p'),
      jsx('span', { className: 'fss-name', 'data-user-text': '1', children: project.name || project.project_id }, 'n'),
      // w25-cutfix (PRJ-063): equal names are told apart by their folder (the backend names it only then).
      folder || sub ? jsxs('span', { className: 'fss-sub', title: folder ? [folder, sub].filter(Boolean).join(' · ') : undefined, children: [
        folder ? jsx('span', { className: 'fss-folder', 'data-testid': 'project-recent-folder', 'data-user-text': '1', children: folder }, 'f') : null,
        folder && sub ? ' · ' : null, sub || null] }, 's') : null
    ]
  })
  // The hint hangs on a wrapper (as when the tile was a disabled button).
  return jsx('li', { children: missing ? jsx(Tip, { label: UNAVAILABLE, children: jsx('span', { style: { display: 'block' }, children: tile }) }) : tile })
}

function LooseTile({ current, onPick }) {
  const cover = useScopeCover(SCRATCH, true, 4)
  const items = cover.data ? cover.data.items : []
  const sub = ['Not in a project', cover.data ? itemsText(cover.data.total) : ''].filter(Boolean).join(' · ')
  return jsx('li', { children: jsxs('button', {
    type: 'button', className: cn('fss-tile fw-b', current && 'is-current'), 'aria-current': current ? 'true' : undefined, 'data-testid': 'project-loose', onClick: onPick,
    title: 'Work without a project', children: [
      jsx('span', { className: 'fss-pic', children: items.length
        ? jsx('span', { className: 'fss-mosaic', children: [0, 1, 2, 3].map(i => jsx('span', { children: items[i] ? jsx(FilmSuiteThumb, { ownerScope: SCRATCH, item: items[i], className: '' }) : null }, i)) })
        : jsx('span', { className: 'fss-noimg', 'aria-hidden': 'true', children: jsx(FwIcon, { name: 'folder' }) }) }, 'p'),
      jsx('span', { className: 'fss-name', children: 'Loose work' }, 'n'),
      jsx('span', { className: 'fss-sub', children: sub }, 's')
    ]
  }) })
}

// Lane w21-pkg item 4 (BCK-212; Resolve/Final Cut open their sample project from the start screen as a copy): while
// Recent is empty, one tile "Sample film" opens a new copy of the shipped sample (POST /projects/sample/open copies it
// into the user's projects and builds script, cut and music), then opens it like a Recent tile.
// Changed by w21-gatefix (UI text rule: the failure is a short fact named from the refusal code, not a sentence).
const SAMPLE_FAILURE = {
  sample_unavailable: 'Sample film not installed',
  sample_folder_unavailable: 'Sample folder not made',
  sample_media_unavailable: 'Sample media unreadable'
}
// w22-dlv (BCK-213): a missing tool by name ("ffmpeg not found", the backend's preflight), never "media unreadable".
const sampleFailure = payload => {
  const error = payload && payload.error
  if (error && error.code === 'dependencies_preparing') return 'Continuo is still setting up'
  if (error && error.code === 'ffmpeg_missing') return String(error.message || 'ffmpeg not found')
  return SAMPLE_FAILURE[error && error.code] || 'Sample film not opened'
}

function SampleTile({ onDone }) {
  const [busy, setBusy] = useState(false)
  const pick = guarded(async () => {
    if (busy || !rest) return
    setBusy(true)
    try {
      const payload = await rest('/projects/sample/open', { method: 'POST', body: {}, timeoutMs: 120_000 })
      const project = payload && payload.project
      if (!project || typeof project.project_id !== 'string') { onDone(sampleFailure(payload)); return }
      onDone('')
      await openRecent(project)
      // w22-dlv (BCK-214; Resolve opens a sample project on its Edit page): a NEW sample lands on Cut, its playable
      // cut, through the frame's one page handler; any other project keeps its last page.
      const decided = $projectDecision.get()
      if (decided && decided.project && decided.project.project_id === project.project_id) requestPage('timeline')
    } catch { onDone(sampleFailure(null)) } finally { setBusy(false) }
  })
  return jsx('li', { children: jsxs('button', {
    type: 'button', className: 'fss-tile', 'data-testid': 'start-sample', 'aria-busy': busy ? 'true' : undefined, disabled: busy, onClick: pick,
    title: 'Open a copy of the sample film', children: [
      jsx('span', { className: 'fss-pic', children: jsx('img', { src: SAMPLE_COVER, alt: '', draggable: false }) }, 'p'),
      jsx('span', { className: 'fss-name', children: 'Sample film' }, 'n'),
      jsx('span', { className: 'fss-sub', children: busy ? 'Opening…' : '3 scenes · 6 shots' }, 's')
    ]
  }) })
}

// Arrow keys walk the grid: Left/Right the enabled tiles in order, Up/Down the nearest enabled
// tile of the row above/below (by position, so a disabled tile never shifts the column).
function moveFocus(event) {
  const key = event.key
  if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return
  const tiles = [...event.currentTarget.querySelectorAll('.fss-tile:not(:disabled):not([aria-disabled="true"])')]
  if (!tiles.length) return
  event.preventDefault()
  const at = tiles.indexOf(document.activeElement)
  let next = at < 0 ? tiles[0] : null
  if (!next && (key === 'Home' || key === 'End')) next = tiles[key === 'Home' ? 0 : tiles.length - 1]
  else if (!next && (key === 'ArrowRight' || key === 'ArrowLeft')) next = tiles[Math.max(0, Math.min(tiles.length - 1, at + (key === 'ArrowRight' ? 1 : -1)))]
  else if (!next) {
    const box = el => el.getBoundingClientRect()
    const from = box(tiles[at])
    const down = key === 'ArrowDown'
    const rows = tiles.filter(t => (down ? box(t).top > from.bottom - 1 : box(t).bottom < from.top + 1))
    const rowTop = rows.length ? (down ? Math.min(...rows.map(t => box(t).top)) : Math.max(...rows.map(t => box(t).top))) : null
    const row = rows.filter(t => Math.abs(box(t).top - rowTop) < 2)
    const cx = from.left + from.width / 2
    next = row.sort((a, b) => Math.abs(box(a).left + box(a).width / 2 - cx) - Math.abs(box(b).left + box(b).width / 2 - cx))[0] || tiles[at]
  }
  next.focus()
}

const guarded = action => () => { void refuseWhileBusy().then(busy => { if (!busy) return action() }) }

function CreateStep({ chooser }) {
  const empty = !chooser.name.trim()
  const submit = event => {
    if (event && event.preventDefault) event.preventDefault()
    if (empty && event?.currentTarget) event.currentTarget.querySelector('input[aria-label="Project name"]')?.focus()
    void createProject(chooser.create)
  }
  return jsxs('form', {
    className: 'fss-form', onSubmit: submit, 'data-testid': 'project-create',
    children: [
      jsx('h2', { className: 'fss-form-h', children: 'New project' }, 'h'),
      jsxs('p', { className: 'fss-dir', title: chooser.create.directory, children: [jsx(FwIcon, { name: 'folder' }, 'i'), jsx('span', { 'data-user-text': '1', children: chooser.create.directory }, 't')] }, 'dir'),
      jsxs('label', { className: 'fss-field', children: ['Project name', jsx(Input, { type: 'text', value: chooser.name, onChange: event => setProjectName(event.target.value), placeholder: 'Project name', 'aria-label': 'Project name', 'aria-invalid': chooser.error === 'No project name.' ? 'true' : undefined, 'aria-describedby': chooser.error === 'No project name.' ? 'project-name-error' : undefined }), chooser.error === 'No project name.' ? jsx('span', { id: 'project-name-error', className: 'fss-error', role: 'alert', children: chooser.error }) : null] }, 'name'),
      chooser.error && chooser.error !== 'No project name.' ? jsxs('p', { className: 'fss-error', role: 'alert', children: [chooser.error, chooser.errorCode ? jsx('small', { children: ` (${chooser.errorCode})` }) : null] }, 'error') : null,
      jsx(Tip, { label: 'Copy models, controls and folders (not takes or queue)', children: jsxs('label', { className: 'fss-check', children: [
        jsx('input', { type: 'checkbox', checked: chooser.copy, onChange: event => setCopyCurrentSetup(event.target.checked), 'aria-label': 'Copy current setup' }, 'c'),
        jsx('span', { children: 'Copy current setup' }, 't')
      ] }) }, 'copy'),
      jsxs('div', { className: 'fss-form-act', children: [
        jsx(Button, { type: 'button', variant: 'ghost', disabled: Boolean(chooser.create.sent && !chooser.error), onClick: cancelCreateProject, children: 'Cancel' }, 'cancel'),
        jsx(Tip, { label: empty ? 'Create · Enter a project name' : 'Create', children: jsx(Button, { type: 'submit', disabled: Boolean(chooser.create.checking || chooser.create.sent), className: 'fw-btn fw-btn-primary', 'aria-disabled': empty ? 'true' : undefined, title: empty ? 'Create · Enter a project name' : 'Create', children: 'Create' }) }, 'create')
      ] }, 'act')
    ]
  }, 'form')
}

// Use the panel border box: switching padding must not move the breakpoint.
// Keep the narrow layout up to its original 640px of content plus both insets.
const START_NARROW_PX = 640 + 2 * 16
// How long a re-opening project shows only its quiet "Opening" line.
const START_SLOW_RESTORE_MS = 1500

// onDropFiles(event): the page opens a dropped file; resolves to a note ('' when it worked).
function ProjectStartScreen({ onDropFiles = null } = {}) {
  const decision = useValue($projectDecision)
  const chooser = useValue($projectChooser)
  const rootRef = useRef(null)
  const [narrow, setNarrow] = useState(false)
  const [all, setAll] = useState(false)
  const [drag, setDrag] = useState(false)
  const [dropNote, setDropNote] = useState('')
  useEffect(() => {
    const node = rootRef.current
    if (!node || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => setNarrow(node.getBoundingClientRect().width < START_NARROW_PX)
    const observer = new ResizeObserver(measure)
    observer.observe(node, { box: 'border-box' })
    measure()
    return () => observer.disconnect()
  }, [])
  const decided = Boolean(decision)
  const saved = decided ? null : resolveShootSession(shootSessionStorage())
  const restoring = !decided && chooser.busy === 'restore' && saved?.kind === SHOOT_CONTEXT_PROJECT
  // A persisted project usually re-opens within a moment: only the quiet "Opening <name>…"
  // line shows. When it takes noticeably long, the rest appears so the artist can choose.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!restoring) { setSlow(false); return undefined }
    const timer = setTimeout(() => setSlow(true), START_SLOW_RESTORE_MS)
    return () => clearTimeout(timer)
  }, [restoring])
  const create = Boolean(chooser.create)
  const currentId = decision && decision.project ? decision.project.project_id : ''
  const looseNow = decided && !decision.project
  // Frame decision 10 (FRM-031): Start re-reads Recent when the project list or a project's content moves: a project
  // made or opened by a route (Hermes too) announces media.changed for its scope; a picture, clip or sound moves the
  // count (media.changed), a script write the scene count (script.changed). Coalesced, no polling.
  const reread = useRef(null)
  const rereadSoon = () => { clearTimeout(reread.current); reread.current = setTimeout(() => loadRecent(), 250) }
  useEffect(() => () => clearTimeout(reread.current), [])
  usePluginEvent('media.changed', payload => { if (!payload || !payload.owner_scope || String(payload.owner_scope).startsWith('film_owner:prj_')) rereadSoon() })
  usePluginEvent('script.changed', () => rereadSoon())
  const recent = chooser.recent || []
  const first = !recent.length
  const limit = all ? recent.length : narrow ? START_TILES_NARROW : START_TILES_WIDE
  const shown = recent.slice(0, limit)

  // Keyboard: focus starts on the first tile (else New project…), the name field in the
  // create step. Esc leaves the create step, then (once decided) returns to the page.
  const autoFocus = useRef(null)
  useEffect(() => {
    const node = rootRef.current
    const active = typeof document === 'undefined' ? null : document.activeElement
    if (!node || (node.contains(active) && active !== node && active !== autoFocus.current)) return
    const target = create
      ? node.querySelector('input[aria-label="Project name"]')
      : node.querySelector('.fss-tile:not(:disabled):not([aria-disabled="true"])') || node.querySelector('.fss-bar button')
    if (target && typeof target.focus === 'function') { target.focus(); autoFocus.current = target }
  }, [create, recent.length, restoring && !slow])
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onKey = event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const node = rootRef.current
      const target = event.target
      if (node && target && target !== document.body && target !== document.documentElement && !node.contains(target)) return
      if ($projectChooser.get().create) { event.preventDefault(); cancelCreateProject(); return }
      if ($projectDecision.get()) { event.preventDefault(); closeProjectChooser() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  const pick = (project, current) => {
    // The open project is already loaded: picking it just goes back to it.
    if (current && closeProjectChooser()) return
    // PRJ-062 (lane w22-cut): a folder Recent called missing is read again; when it is back it opens, else it stays.
    if (project.available === false) {
      guarded(async () => {
        const fresh = await recheckRecent(project.project_id)
        if (fresh && fresh.available !== false) { setDropNote(''); await openRecent(fresh) }
        else if (fresh && fresh.state === 'incomplete') setDropNote(SAMPLE_INTERRUPTED)
        else if (fresh) setDropNote(UNAVAILABLE)
        else setDropNote(BACKEND_SILENT)
      })()
      return
    }
    guarded(() => openRecent(project))()
  }
  const pickLoose = () => { if (looseNow && closeProjectChooser()) return; guarded(() => chooseNoProject())() }

  // Drop anywhere: the target shows only while something is dragged over the screen.
  const dropProps = onDropFiles ? {
    onDragEnter: event => { if (dropHasMedia(event)) { event.preventDefault(); setDrag(true) } },
    onDragOver: event => { if (!dropHasMedia(event)) return; event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; if (!drag) setDrag(true) },
    onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setDrag(false) },
    onDrop: event => {
      if (!dropHasMedia(event)) return
      event.preventDefault(); setDrag(false); setDropNote('')
      void Promise.resolve(onDropFiles(event)).then(note => setDropNote(note || ''))
    }
  } : {}

  const restoringName = restoring && saved ? ((recent.find(p => p.project_id === saved.project_id) || {}).name || '') : ''
  const opening = restoring
    ? jsxs('p', { className: 'fss-status', role: 'status', 'data-testid': 'project-restoring', children: [jsx(GlyphSpinner, { ariaLabel: 'Opening' }, 's'), jsx('span', { className: 'fss-status-t', children: restoringName ? `Opening ${restoringName}…` : 'Opening the last project…' }, 't')] }, 'restoring')
    : null
  const busy = chooser.busy === 'open'
    ? jsxs('p', { className: 'fss-status', role: 'status', children: [jsx(GlyphSpinner, { ariaLabel: 'Opening' }, 's'), jsx('span', { className: 'fss-status-t', children: 'Opening…' }, 't')] }, 'busy')
    : null
  const lockup = jsxs('div', { className: 'fss-lock', 'data-testid': 'start-lockup', children: [
    jsx('p', { className: 'fss-kicker', 'data-testid': 'start-kicker', children: 'Film Suite' }, 'k'),
    jsx('h1', { className: 'fss-word wordmark', 'data-testid': 'start-wordmark', children: 'Continuo' }, 'w')
  ] }, 'lock')
  // Lane w46-eg G-b (FRM-048): a quiet gear to Continuo's own page in Hermes Settings > Plugins; a host whose SDK
  // has no settings link shows none. Lane 1.2.6 (FRM-050, issue #18): the gear is the LAST button of the actions row, no
  // longer the screen's top right corner, which Hermes' self-drawn window buttons cover in its new look. Lane w47-q4 item 3: `fw-b` classifies it for the design gate (line 13) like New/Open; the class
  // carries no style, so the gear keeps Hermes' ghost Button look.
  const settingsHref = typeof pluginSettingsHref === 'function' && host && typeof host.navigate === 'function' ? pluginSettingsHref(ID) : ''
  const gear = settingsHref ? jsx(Tip, { label: 'Continuo settings', children: jsx(Button, { type: 'button', variant: 'ghost', className: 'fw-b fss-gear', 'data-testid': 'start-settings', 'aria-label': 'Continuo settings', onClick: () => host.navigate(settingsHref), children: jsx(FwIcon, { name: 'gear' }) }) }, 'gear') : null
  const actions = jsxs('div', { className: 'fss-bar', 'data-testid': 'start-actions', children: [
    jsx(Tip, { label: 'Pick a folder for a new project', children: jsx(Button, { type: 'button', className: 'fw-b fss-primary', onClick: guarded(() => openDirectory(true)), children: jsxs('span', { className: 'fss-act', children: [jsx(FwIcon, { name: 'plus' }, 'i'), 'New project…'] }) }) }, 'new'),
    jsx(Tip, { label: 'Open a folder that already holds a project', children: jsx(Button, { type: 'button', variant: 'secondary', className: 'fw-b', onClick: guarded(() => openDirectory(false)), children: jsxs('span', { className: 'fss-act', children: [jsx(FwIcon, { name: 'folder' }, 'i'), 'Open folder…'] }) }) }, 'open'),
    gear
  ] }, 'bar')
  const sample = (!decided && !recent.some(project => project.available !== false)) || recent.some(project => project.available === false && /^Sample film(?: \d+)?$/.test(project.name || '')) || chooser.error === SAMPLE_INTERRUPTED
  const grid = jsxs('section', { className: 'fss-recent', style: { '--fss-n': shown.length + (sample ? 2 : 1) }, 'aria-labelledby': 'fss-recent-h', 'data-testid': 'start-recent', children: [
    jsxs('div', { className: 'fss-rhead', children: [
      jsx('h2', { className: 'fss-h', id: 'fss-recent-h', children: 'Recent' }, 'h'),
      recent.length > limit || all ? jsx('button', { type: 'button', className: 'fss-all', 'data-testid': 'start-all', 'aria-expanded': all, onClick: () => setAll(!all), children: all ? 'Fewer' : 'All projects' }, 'a') : null
    ] }, 'h'),
    jsxs('ul', { className: 'fss-grid', 'data-testid': 'project-recent-list', onKeyDown: moveFocus, children: [
      ...shown.map(project => jsx(ProjectTile, { project, current: project.project_id === currentId, onPick: pick }, project.project_id)),
      sample ? jsx(SampleTile, { onDone: setDropNote }, 'sample') : null,
      jsx(LooseTile, { current: looseNow, onPick: pickLoose }, 'loose')
    ] }, 'g')
  ] }, 'recent')

  let body
  if (restoring && !slow) body = [lockup, opening]
  else if (create) body = [lockup, CreateStep({ chooser })]
  // Very first start (no project yet): centred, and Recent holds the Sample film and Loose work (w21-pkg): the
  // board shows no grid there, but work without a project must stay one click away (B2).
  // p0-fix item 2 (VISION Never 1): no instruction line under the lockup; the actions and the tiles are the page.
  else body = [lockup, opening, actions, busy, grid]
  return jsxs('section', {
    ref: rootRef,
    className: cn('fss', narrow && 'is-narrow', first && !decided && !create && 'is-first'),
    'data-testid': 'project-start', 'data-decided': decided ? 'true' : 'false', 'data-drag': drag ? 'true' : 'false',
    'aria-label': 'Start', tabIndex: -1,
    ...dropProps,
    children: [
      jsx('style', { children: START_CSS }, 'css'),
      jsxs('div', { className: 'fss-in', children: [
        ...body,
        !create && chooser.error ? jsxs('p', { className: 'fss-error', role: 'alert', children: [chooser.error, chooser.errorCode ? jsx('small', { children: ` (${chooser.errorCode})` }) : null] }, 'error') : null,
        chooser.hint ? jsx('p', { className: 'fss-status', role: 'status', children: chooser.hint }, 'hint') : null,
        // The project the page showed is gone from its folder (project-session.js): its timing draft could not be saved there.
        !create && chooser.draftLost ? jsx('p', { className: 'fss-error', role: 'alert', 'data-testid': 'start-draft-lost', children: 'Unsaved timing changes were not kept' }, 'draft') : null,
        dropNote ? jsx('p', { className: 'fss-error', role: 'alert', 'data-testid': 'start-drop-note', children: dropNote }, 'drop') : null
      ] }, 'in'),
      drag ? jsx('div', { className: 'fss-drop', 'data-testid': 'start-drop', 'aria-hidden': 'true', children: jsx('span', { className: 'fss-drop-t', children: 'Drop to open' }) }, 'drop') : null
    ]
  })
}

export { ProjectStartScreen };
