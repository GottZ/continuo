// Migrated declarations: original text and comments preserved.
import { isSoundControl, soundArg } from "./catalog-sound.js";
import { dropHasMedia, useThumbnail } from "../../shared/ui/thumbnails/media-stream-url.js";
import { DROP_NO_PATH, basename, droppedFiles, extensionOf, pathsFromDrop } from "../../shared/util/paths/is-url.js";
import { droppedPictures, stageDropped } from "../../shared/util/paths/drop-stage.js";
import { useState } from "../../shared/util/react.js";
import { deriveProviderTarget, generationIdentityState, generationSubmissionContract, historicalTargetLabel } from "../legacy-state-migration.js";
import { providerDescriptor } from "../descriptors.js";
import { catalogKeyframeArgs } from "./catalog-keyframes.js";
import { cn } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";


/** A target's admission interval in milliseconds, read from the catalog.
 *  FLUX declares 63s; H3 declares 0 (no interval — renderer disabling is
 *  advisory, backend ledger admission is authoritative).  Never duplicated
 *  as a renderer constant. */
const catalogAdmissionMs = (target, fallbackMs) => {
  const seconds = target && target.admission ? Number(target.admission.min_submit_interval_seconds) : NaN
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : fallbackMs
}

/** Key a draft by provider and target so switching targets retains each
 *  target's draft independently without reinterpreting fields across them. */
const draftKey = (providerId, targetId) => `${providerId}|${targetId}`

/** Find the selected target record in the flattened catalog. */
const selectedTargetFromCatalog = (catalog, providerId, targetId) => {
  if (!Array.isArray(catalog) || !providerId || !targetId) return null
  return (
    catalog.find(
      target => target && target.provider_id === providerId && target.id === targetId
    ) || null
  )
}

/** Current provider labels and selection nouns come from its descriptor. */
const providerLabelFromCatalog = (catalog, providerId) => {
  const descriptor = providerDescriptor(providerId, catalog)
  const sample = (catalog || []).find(target => target.provider_id === providerId)
  return descriptor.display_label || descriptor.label || sample?.provider_label || providerId || 'Provider'
}
// The Model select names a target by the first and last " · " part of its catalog
// label when it has three or more (the middle parts are in the select's title):
// a narrow inspector never cuts the part that tells two targets apart.
const targetOptionLabel = label => { const parts = String(label || '').split(' · '); return parts.length >= 3 ? parts[0] + ' · ' + parts[parts.length - 1] : String(label || '') }
const targetSelectorLabel = (providerId, catalog) => providerDescriptor(providerId, catalog).selector_kind === 'recipe' ? 'Workflow' : 'Model'
const generationDestinationLabel = item => {
  const entry = item && typeof item === 'object' ? item : {}
  return entry.targetLabel || historicalTargetLabel(entry)
}

// ---- Catalog-driven targets (every target except FLUX) ---------------------
// The catalog declares each target's controls; Shoot renders and submits them
// by kind (textarea / integer / select / boolean / image / video / audio).
// Nothing here knows a model: labels are a word list for the artist, limits
// and defaults come from the control records.
// Per-target drafts of these targets live in plugin storage (not project state).
const CATALOG_DRAFTS_KEY = 'filmSuite.shoot.targetDrafts'
const CATALOG_MEDIA_KINDS = { image: ['png', 'jpg', 'jpeg', 'webp'], video: ['mp4'], audio: ['mp3', 'wav'] }
const CATALOG_CONTROL_LABELS = {
  duration_seconds: 'Duration (s)', seed: 'Seed', aspect_ratio: 'Aspect', ratio: 'Aspect', megapixels: 'Megapixels',
  resolution: 'Resolution', negative_prompt: 'Avoid', first_frame: 'Opening frame', last_frame: 'Closing frame',
  reference_images: 'References', reference_videos: 'Reference clips', input_video: 'Clip to edit or extend', audio: 'Sound',
  steps: 'Steps', sampler_name: 'Sampler', scheduler: 'Scheduler'
}
// Short words for the role menu on a picture or clip (the slot heading names it in full).
const CATALOG_ROLE_WORDS = { first_frame: 'Opening frame', last_frame: 'Closing frame', reference_images: 'Reference', reference_videos: 'Reference', input_video: 'Edit or extend', control_video: 'Motion guide' }
// What a running take of a provider usually needs (measured, see the provider contract).

const isCatalogMediaKind = kind => Object.prototype.hasOwnProperty.call(CATALOG_MEDIA_KINDS, kind)
function catalogControls(target) {
  return target && Array.isArray(target.controls) ? target.controls.filter(control => control && typeof control.id === 'string') : []
}
// Sound in the output does not imply a user-settable generation switch.
export const catalogTakesAudioSwitch = target => catalogControls(target).some(control => control.id === 'generate_audio' && control.kind === 'boolean')
function catalogControlLabel(target, control) {
  // A label that only repeats the id (sampler_name) is no label: use the word.
  if (control && control.label && !(control.label === control.id && CATALOG_CONTROL_LABELS[control.id])) return control.label
  return (control && CATALOG_CONTROL_LABELS[control.id]) || (control && control.id) || ''
}
const catalogMediaMax = control => Math.max(1, Math.floor(Number(control && control.max)) || 1)
// The H3 sound controls (catalog-sound.js) have their own section, never a plain media slot.
const catalogMediaControls = target => catalogControls(target).filter(control => isCatalogMediaKind(control.kind) && !isSoundControl(control))
// The picture slot that takes many pictures (References): Use in Shoot adds there.
const catalogReferenceControl = target => catalogMediaControls(target).find(control => control.kind === 'image' && catalogMediaMax(control) > 1) || null
const catalogHasDefault = control => control && control.default !== undefined && control.default !== null
function catalogSelectOption(control, raw) {
  const options = Array.isArray(control.options) ? control.options : []
  return options.find(option => String(option) === String(raw))
}
/** The /submit args of a catalog target, in catalog order. Empty optional
 *  fields are left out; an empty number falls back to its declared default. */
function buildCatalogArgs(target, { prompt = '', values = {}, media = {}, keyframes = [], sound = null } = {}) {
  const args = {}
  for (const control of catalogControls(target)) {
    const id = control.id
    const raw = values ? values[id] : undefined
    if (isSoundControl(control)) {
      const value = soundArg(id, sound, media)
      if (Array.isArray(value) ? value.length : value) args[id] = value
      continue
    }
    if (control.kind === 'textarea') {
      if (id === 'prompt') { args.prompt = String(prompt || '').trim(); continue }
      const text = String(raw ?? '').trim()
      if (text) args[id] = text
      continue
    }
    if (isCatalogMediaKind(control.kind)) {
      const list = (Array.isArray(media && media[id]) ? media[id] : []).map(item => String(item || '').trim()).filter(Boolean)
      if (list.length) args[id] = catalogMediaMax(control) > 1 ? list : list[0]
      continue
    }
    // Keyframe rows (Shoot keyframe state) as [{source, frame}], in catalog order.
    if (control.kind === 'keyframes') {
      const list = catalogKeyframeArgs(keyframes, control.max)
      if (list.length) args[id] = list
      continue
    }
    if (control.kind === 'integer') {
      const text = String(raw ?? '').trim()
      if (text === '') { if (catalogHasDefault(control)) args[id] = Number(control.default); continue }
      args[id] = Number(text)
      continue
    }
    if (control.kind === 'select') {
      const picked = raw === undefined || raw === null || raw === '' ? control.default : raw
      const hit = catalogSelectOption(control, picked)
      args[id] = hit !== undefined ? hit : catalogHasDefault(control) ? control.default : ''
      continue
    }
    if (control.kind === 'boolean') args[id] = typeof raw === 'boolean' ? raw : Boolean(control.default)
  }
  return args
}
/** Why a catalog target cannot be generated yet ('' = it can). */
function catalogBlocker(target, { prompt = '', values = {}, media = {} } = {}) {
  const controls = catalogControls(target)
  const mediaControls = controls.filter(control => isCatalogMediaKind(control.kind))
  const hasMedia = mediaControls.some(control => (Array.isArray(media && media[control.id]) ? media[control.id] : []).some(Boolean))
  // A target with a keyframe track directs the take between its anchors with
  // words: its prompt is needed even when pictures are placed.
  const promptNeeded = controls.some(control => control.kind === 'keyframes')
  if (!String(prompt || '').trim() && (promptNeeded || !hasMedia)) return mediaControls.length && !promptNeeded ? 'No prompt or picture' : 'No prompt'
  for (const control of controls) {
    const label = catalogControlLabel(target, control)
    if (control.kind === 'integer') {
      const text = String((values && values[control.id]) ?? '').trim()
      if (!text) continue
      const n = Number(text)
      const min = Number(control.min), max = Number(control.max)
      const bounded = Number.isFinite(min) && Number.isFinite(max)
      if (!/^-?\d+$/.test(text) || (Number.isFinite(min) && n < min) || (Number.isFinite(max) && n > max)) {
        return bounded ? `${label} must be a whole number from ${min} to ${max}` : `${label} must be a whole number`
      }
    }
    if (isCatalogMediaKind(control.kind) && !isSoundControl(control)) {
      const count = (Array.isArray(media && media[control.id]) ? media[control.id] : []).filter(Boolean).length
      if (count > catalogMediaMax(control)) return `${label}: at most ${catalogMediaMax(control)}`
    }
  }
  return ''
}
// Stable text of an args object (key order ignored) to compare a take with the controls.
const catalogArgsKey = args => JSON.stringify(Object.keys(args || {}).sort().map(key => [key, args[key]]))
// Refuse a file for the wrong media slot by its name ('' = fine; URLs pass).
function catalogWrongKind(value, kind) {
  const ext = extensionOf(value)
  if (!ext || !CATALOG_MEDIA_KINDS[kind]) return ''
  if (CATALOG_MEDIA_KINDS[kind].includes(ext)) return ''
  const words = { image: 'a PNG, JPEG or WebP picture', video: 'an MP4 clip', audio: 'an MP3 or WAV file' }
  return `${basename(value)} is not ${words[kind]}.`
}

/** Target display label, resolved from the catalog (never hardcoded). */
const targetLabelFromCatalog = (catalog, providerId, targetId) => {
  const target = selectedTargetFromCatalog(catalog, providerId, targetId)
  return (target && target.label) || targetId || ''
}

// ---- Catalog-driven settings and media (every target except FLUX) ---------
// ONE renderer for the classic pane and the page: integer / select / boolean
// controls and an extra textarea (Avoid) come from the catalog record; the
// prompt has its own box. Values are read and written through the workbench.
const CATALOG_UI_CSS = `
.fsh-cat{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px;min-width:0;font-size:var(--fw-fs,.75rem)}
.fsh-cat .fim-field{display:flex;flex-direction:column;gap:3px;min-width:0;color:var(--fim-dim,var(--ui-text-secondary));font-size:var(--fw-fs,.75rem)}
.fsh-cat .fim-field input,.fsh-cat .fim-field select,.fsh-cat .fim-field textarea{width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--fim-edge,var(--fw-line-strong));border-radius:3px;background:var(--fw-track);color:var(--ui-text-primary);padding:3px 6px;font:inherit;font-size:var(--fw-fs,.75rem);font-variant-numeric:tabular-nums}
.fsh-cat .fim-field input,.fsh-cat .fim-field select{height:30px}
.fsh-cat .fim-field textarea{resize:vertical;min-height:44px;line-height:1.4}
.fsh-cat .fsh-cat-wide{grid-column:1/-1}
.fsh-cat .fsh-cat-check{flex-direction:row;align-items:center;gap:8px;color:var(--ui-text-secondary)}
.fsh-cat .fsh-cat-check input{accent-color:var(--fw-accent,#2c5fe6)}
.fsh-cat .fim-field input[aria-invalid=true]{border-color:var(--ui-red,#e75e78)}
.fsh-slots{display:flex;flex-direction:column;gap:12px;min-width:0;font-size:var(--fw-fs,.75rem)}
.fsh-slot{display:flex;flex-direction:column;gap:6px;min-width:0;padding:8px;border:1px dashed var(--fw-line-strong,#4a4e52);border-radius:4px}
.fsh-slot.is-over{border-color:var(--ui-accent);background:color-mix(in srgb,var(--ui-accent) 10%,transparent)}
.fsh-slot-h{display:flex;align-items:baseline;gap:8px;min-width:0}
.fsh-slot-name{flex:0 1 auto;min-width:0;font-weight:600;color:var(--ui-text-primary);overflow-wrap:anywhere}
.fsh-slot-count,.fsh-slot-kind{flex:0 0 auto;color:var(--ui-text-secondary);font-variant-numeric:tabular-nums}
.fsh-slot-kind{margin-left:auto}
.fsh-slot-list{display:flex;flex-wrap:wrap;gap:8px;min-width:0}
.fsh-slot-item{position:relative;display:flex;flex-direction:column;gap:4px;width:132px;min-width:0}
.fsh-slot-pic{position:relative;width:132px;height:80px;border-radius:3px;overflow:hidden;background:var(--fw-track);border:1px solid var(--fw-line);display:flex;align-items:center;justify-content:center}
.fsh-slot-pic img{width:100%;height:100%;object-fit:cover;display:block}
.fsh-slot-file{padding:0 6px;color:var(--ui-text-primary);text-align:center;overflow-wrap:anywhere;line-height:1.25}
.fsh-slot-n{position:absolute;left:3px;top:3px;min-width:18px;padding:0 4px;border-radius:3px;background:#000c;color:var(--ui-text-primary);font-size:var(--fw-fs,.75rem);line-height:18px;text-align:center}
.fsh-slot-x{position:absolute;right:3px;top:3px;width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:3px;background:#000c;color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);line-height:1;cursor:pointer;padding:0}
.fsh-slot-x:hover{background:var(--ui-red,#e75e78);color:#141618}
.fsh-slot-acts{display:flex;flex-wrap:wrap;align-items:center;gap:4px;min-width:0}
.fsh-slot-mv{flex:0 0 24px;width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;border:1px solid var(--fim-edge,var(--fw-line-strong));border-radius:3px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;padding:0}
.fsh-slot-mv:disabled{opacity:.4;cursor:default}
.fsh-slot-role{flex:1 1 100%;width:100%;min-width:0;height:26px;border:1px solid var(--fim-edge,var(--fw-line-strong));border-radius:3px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);padding:0 2px}
.fsh-slot-add{display:flex;align-items:center;gap:6px;min-width:0}
.fsh-slot-btn{flex:0 0 auto;min-width:84px;height:28px;padding:0 10px;border:1px solid var(--fim-edge,var(--fw-line-strong));border-radius:3px;background:var(--fw-track);color:var(--ui-text-primary);font:inherit;font-size:var(--fw-fs,.75rem);cursor:pointer;white-space:nowrap}
.fsh-slot-btn:disabled{opacity:.5;cursor:default}
.fsh-slot-btn:focus-visible,.fsh-slot-x:focus-visible,.fsh-slot-mv:focus-visible{outline:2px solid var(--ui-accent);outline-offset:1px}
.fsh-slot-path{flex:1 1 auto;min-width:0;height:28px;box-sizing:border-box;border:1px solid var(--fim-edge,var(--fw-line-strong));border-radius:3px;background:var(--fw-track);color:var(--ui-text-primary);padding:0 6px;font:inherit;font-size:var(--fw-fs,.75rem)}
.fsh-privacy{margin:0;color:var(--ui-text-secondary);font-size:var(--fw-fs,.75rem)}
`

function catalogOptionText(control, option) {
  return control.option_labels?.[String(option)] || String(option)
}

function CatalogSettings({ wb, target }) {
  const controls = catalogControls(target).filter(control => control.id !== 'prompt' && !isCatalogMediaKind(control.kind) && !isSoundControl(control))
  return jsxs('div', { className: 'fsh-cat', 'data-testid': 'fsh-cat-settings', children: [
    jsx('style', { children: CATALOG_UI_CSS }, 'css'),
    ...controls.map(control => {
      const label = catalogControlLabel(target, control)
      const id = control.id
      const value = wb.catalogValue(id)
      const testid = 'fsh-ctl-' + id
      if (control.kind === 'textarea') {
        return jsxs('label', { className: 'fim-field fsh-cat-wide', children: [
          jsx('span', { children: label }, 'l'),
          jsx('textarea', { rows: 2, 'aria-label': label, 'data-testid': testid, spellCheck: false, value: String(value ?? ''), maxLength: Number(control.max_length) || undefined,
            placeholder: id === 'negative_prompt' ? 'What should not appear' : '', onChange: event => wb.setCatalogValue(id, event.target.value) }, 'i')
        ] }, id)
      }
      if (control.kind === 'integer') {
        const text = String(value ?? '')
        const n = Number(text)
        const min = Number(control.min), max = Number(control.max)
        const invalid = text.trim() !== '' && (!/^-?\d+$/.test(text.trim()) || (Number.isFinite(min) && n < min) || (Number.isFinite(max) && n > max))
        const range = Number.isFinite(min) && Number.isFinite(max) ? `${min} to ${max}` : ''
        return jsxs('label', { className: 'fim-field', title: range ? `${label}: a whole number from ${range}` : label, children: [
          jsx('span', { children: label }, 'l'),
          jsx('input', { type: 'number', 'aria-label': label, 'data-testid': testid, min: Number.isFinite(min) ? min : undefined, max: Number.isFinite(max) ? max : undefined, step: Number(control.step) || 1,
            placeholder: catalogHasDefault(control) ? '' : 'Random', 'aria-invalid': invalid ? 'true' : undefined, value: text, onChange: event => wb.setCatalogValue(id, event.target.value) }, 'i')
        ] }, id)
      }
      if (control.kind === 'select') {
        const options = Array.isArray(control.options) ? control.options : []
        return jsxs('label', { className: 'fim-field', children: [
          jsx('span', { children: label }, 'l'),
          jsx('select', { 'aria-label': label, 'data-testid': testid, value: String(value ?? ''), onChange: event => wb.setCatalogValue(id, event.target.value),
            children: options.map(option => jsx('option', { value: String(option), children: catalogOptionText(control, option) }, String(option))) }, 'i')
        ] }, id)
      }
      if (control.kind === 'boolean') {
        // F3b T-C: a setting that changes the take is a switch in the inspector.
        return jsxs('label', { className: 'fim-field fsh-cat-wide fsh-cat-check fsh-switch', children: [
          jsx('input', { type: 'checkbox', role: 'switch', 'aria-label': label, 'data-testid': testid, checked: Boolean(value), onChange: event => wb.setCatalogValue(id, event.target.checked) }, 'i'),
          jsx('span', { className: 'fsh-switch-t', children: label }, 'l')
        ] }, id)
      }
      return null
    })
  ] })
}

const CATALOG_KIND_HINTS = { image: 'PNG · JPEG · WebP', video: 'MP4', audio: 'MP3 · WAV' }

function CatalogMediaThumb({ path, kind }) {
  const { state, src } = useThumbnail(kind === 'image' ? path : '')
  if (kind === 'image' && state === 'ready' && src) return jsx('img', { src, alt: basename(path), draggable: false })
  return jsx('span', { className: 'fsh-slot-file', children: (kind === 'video' ? '▶︎ ' : kind === 'audio' ? '♪ ' : '') + basename(path) })
}

// A control layer dragged from Media (lane fs-ctrl, media/control/media-control.js) carries its file path.
const CONTROL_DRAG = 'application/x-fs-control'
const dropHasControl = event => [...((event.dataTransfer && event.dataTransfer.types) || [])].includes(CONTROL_DRAG)
const controlDrop = event => { try { const data = JSON.parse(event.dataTransfer.getData(CONTROL_DRAG) || 'null'); return data && typeof data.path === 'string' && data.path ? data : null } catch { return null } }
function CatalogMediaSlot({ wb, target, control }) {
  const [over, setOver] = useState(false)
  const [typed, setTyped] = useState('')
  const id = control.id
  const label = catalogControlLabel(target, control)
  const max = catalogMediaMax(control)
  const items = (Array.isArray(wb.catalogMedia[id]) ? wb.catalogMedia[id] : []).filter(Boolean)
  const roles = catalogMediaControls(target).filter(other => other.kind === control.kind)
  const full = items.length >= max
  const place = list => void wb.placeCatalogMedia(id, list)
  const setList = list => wb.setCatalogMedia(id, list)
  const move = (index, delta) => {
    const next = [...items]
    const to = index + delta
    if (to < 0 || to >= next.length) return
    ;[next[index], next[to]] = [next[to], next[index]]
    setList(next)
  }
  const addTyped = () => { const value = typed.trim(); if (!value) return; place([value]); setTyped('') }
  return jsxs('div', {
    className: cn('fsh-slot', over && 'is-over'), 'data-testid': 'fsh-slot', 'data-slot-id': id, 'data-count': items.length,
    onDragOver: event => { if (!dropHasMedia(event) && !dropHasControl(event)) return; event.preventDefault(); setOver(true) },
    onDragLeave: () => setOver(false),
    onDrop: event => { event.preventDefault(); setOver(false); if (dropHasControl(event)) { const layer = controlDrop(event); if (layer && control.kind === 'video') void wb.placeCatalogMedia(id, [layer.path], { label: layer.label || '' }); else wb.note('A layer clip goes into the Motion guide.', 'warn'); return } const dropped = pathsFromDrop(event); if (dropped.length) { place(max > 1 ? dropped : dropped.slice(0, 1)); return } const pictures = control.kind === 'image' ? droppedPictures(event) : []; if (pictures.length) { void stageDropped(max > 1 ? pictures : pictures.slice(0, 1)).then(({ paths, error }) => (paths.length ? place(paths) : wb.note(error || 'No readable file in the drop', 'warn'))); return } wb.note(droppedFiles(event).length ? DROP_NO_PATH : 'No readable file in the drop', 'warn') },
    children: [
      jsxs('div', { className: 'fsh-slot-h', children: [
        jsx('span', { className: 'fsh-slot-name', children: label }, 'n'),
        max > 1 ? jsx('span', { className: 'fsh-slot-count', 'data-testid': 'fsh-slot-count', children: `${items.length} / ${max}` }, 'c') : null,
        jsx('span', { className: 'fsh-slot-kind', children: CATALOG_KIND_HINTS[control.kind] || '' }, 'k')
      ] }, 'h'),
      items.length
        ? jsx('div', { className: 'fsh-slot-list', role: 'list', children: items.map((path, index) => jsxs('div', { className: 'fsh-slot-item', role: 'listitem', 'data-testid': 'fsh-slot-item', 'data-path': path, title: path, children: [
            jsxs('div', { className: 'fsh-slot-pic', children: [
              jsx(CatalogMediaThumb, { path, kind: control.kind }, 't'),
              max > 1 ? jsx('span', { className: 'fsh-slot-n', 'aria-hidden': 'true', children: String(index + 1) }, 'n') : null,
              jsx('button', { type: 'button', className: 'fsh-slot-x', 'data-testid': 'fsh-slot-remove', title: `Remove ${basename(path)}`, 'aria-label': `Remove ${basename(path)} of ${label}`, onClick: () => setList(items.filter((_, at) => at !== index)), children: '✕' }, 'x')
            ] }, 'p'),
            max > 1 || roles.length > 1
              ? jsxs('div', { className: 'fsh-slot-acts', children: [
                  max > 1 ? jsx('button', { type: 'button', className: 'fsh-slot-mv', 'data-testid': 'fsh-slot-up', disabled: index === 0, title: 'Move earlier', 'aria-label': `Move ${basename(path)} earlier`, onClick: () => move(index, -1), children: '‹' }, 'u') : null,
                  max > 1 ? jsx('button', { type: 'button', className: 'fsh-slot-mv', 'data-testid': 'fsh-slot-down', disabled: index === items.length - 1, title: 'Move later', 'aria-label': `Move ${basename(path)} later`, onClick: () => move(index, 1), children: '›' }, 'd') : null,
                  roles.length > 1
                    ? jsx('select', { className: 'fsh-slot-role', 'data-testid': 'fsh-slot-role', 'aria-label': `Role of ${basename(path)}`, title: 'Use this as …', value: id,
                        onChange: event => wb.moveCatalogMedia(id, index, event.target.value),
                        children: roles.map(role => jsx('option', { value: role.id, children: CATALOG_ROLE_WORDS[role.id] || catalogControlLabel(target, role) }, role.id)) }, 'r')
                    : null
                ] }, 'a')
              : null
          ] }, path + '|' + index)) }, 'l')
        : null,
      jsxs('div', { className: 'fsh-slot-add', children: [
        jsx('button', { type: 'button', className: 'fsh-slot-btn', 'data-testid': 'fsh-slot-add', disabled: full && max > 1, title: full && max > 1 ? `${label} hold at most ${max}` : `Choose ${max > 1 ? 'files' : 'a file'} for ${label}`, onClick: () => void wb.pickCatalogMedia(id), children: full && max === 1 ? 'Replace…' : 'Add…' }, 'b'),
        jsx('input', { type: 'text', className: 'fsh-slot-path', 'data-testid': 'fsh-slot-path', 'aria-label': `Paste a path or link for ${label}`, placeholder: 'Paste a path or https:// link', spellCheck: false, value: typed, disabled: full && max > 1,
          onChange: event => setTyped(event.target.value), onKeyDown: event => { if (event.key === 'Enter') { event.preventDefault(); addTyped() } } }, 'i'),
        typed.trim() ? jsx('button', { type: 'button', className: 'fsh-slot-btn', 'data-testid': 'fsh-slot-path-add', onClick: addTyped, children: 'Use' }, 'u') : null
      ] }, 'add')
    ]
  })
}

function CatalogMediaSlots({ wb, target, providerLabel }) {
  const controls = catalogMediaControls(target)
  if (!controls.length) return null
  return jsxs('div', { className: 'fsh-slots', 'data-testid': 'fsh-slots', children: [
    jsx('style', { children: CATALOG_UI_CSS }, 'css'),
    providerDescriptor(wb.selectedProviderId).location === 'cloud'
      ? jsx('p', { className: 'fsh-privacy', 'data-testid': 'fsh-privacy', children: `Pictures and clips are uploaded to ${providerLabel} for this take.` }, 'pv')
      : null,
    ...controls.map(control => jsx(CatalogMediaSlot, { wb, target, control }, control.id))
  ] })
}

export { CATALOG_CONTROL_LABELS, CATALOG_DRAFTS_KEY, CATALOG_KIND_HINTS, CATALOG_MEDIA_KINDS, CATALOG_ROLE_WORDS, CATALOG_UI_CSS, CatalogMediaSlot, CatalogMediaSlots, CatalogMediaThumb, CatalogSettings, buildCatalogArgs, catalogAdmissionMs, catalogArgsKey, catalogBlocker, catalogControlLabel, catalogControls, catalogHasDefault, catalogMediaControls, catalogMediaMax, catalogOptionText, catalogReferenceControl, catalogSelectOption, catalogWrongKind, deriveProviderTarget, draftKey, generationDestinationLabel, generationIdentityState, generationSubmissionContract, isCatalogMediaKind, providerLabelFromCatalog, selectedTargetFromCatalog, targetLabelFromCatalog, targetOptionLabel, targetSelectorLabel };
