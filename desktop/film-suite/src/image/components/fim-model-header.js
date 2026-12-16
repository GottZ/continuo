import { FieldRow } from "../../shared/ui/components/workstation.js";
// Migrated declarations: original text and comments preserved.
import { mediaSettingRows } from "../../media/feed/normalize-media-item.js";
import { IMAGE_PRESENTATION, imageProfileLabel } from "../../catalog/image-presentation.js";
import { rest } from "../../shared/api/runtime.js";
import { $shootOpeningFrameRequest } from "../../shared/api/state.js";
import { fimNumberText } from "../../shared/ui/primitives/slider.js";
import { cacheThumb, thumbCache } from "../../shared/ui/thumbnails/media-stream-url.js";
import { useCallback, useEffect, useRef, useState } from "../../shared/util/react.js";
import { FwIcon } from "../../shared/ui/icons.js";
import { FwButton } from "../../shared/ui/primitives/slider.js";
import { IMAGE_MODEL_FALLBACK, IMAGE_PRESET_IDS, imageFamilyRows, imageFileRoleLabel, imageModelFileName, imageModelVariant, imageModelView, imagePresetValues } from "../model/fim-controls-open-key.js";
import { loraShortName } from "../vary/vary-max-cells.js";
import { imageGroupedOptions, imageProviderGroup } from "../model/provider-group.js";
import { imageModelRecents, imagePickFamily, onOpenModelPicker } from "../panel/model-bridge.js";
import { ModelDownloadButton, ModelDownloadDialog, familyDownload, useModelDownloads } from "./model-download.js";
import { cn } from "@hermes/plugin-sdk";
import { jsx, jsxs } from "react/jsx-runtime";


// The picker's recents key lives in panel/model-bridge.js (one pick path for the hand and Hermes, w27-model).

// WP6 M1-M3: one model row. A boxed family button (health dot beside it) opens
// a searchable popover of runnable families, recents first; the rest fold under
// "Not available (n)" with reason and missing files as tooltip. Preset chips sit
// in the row once. Files (per role, every file the engine lists) open from the
// icon button at the row's end; file names never show in the row itself.
function FimModelHeader({ modelCatalog, state, profile, onPreset, onRecheck, specV2 = null, specV2Off = false, files = null, choice = null, onChooseFile = null, imageTarget = null, liveFiles = null, onLoadFiles = null }) {
  const [open, setOpen] = useState('')
  const [query, setQuery] = useState('')
  const [fileQuery, setFileQuery] = useState('')
  const [showUnavailable, setShowUnavailable] = useState(false)
  const [recents, setRecents] = useState(imageModelRecents)
  const rootRef = useRef(null)
  // A model the engine cannot run for want of files: its row offers Download (model-download.js); a file that arrived
  // makes the picker read the catalog and the engine's file lists again.
  const downloads = useModelDownloads(() => { if (onRecheck) onRecheck(); if (onLoadFiles) onLoadFiles(true) })
  const [downloading, setDownloading] = useState('')
  const selected = imageTarget?.descriptor ? imageTarget.variant : null
  const selectedFamily = selected ? modelCatalog.families.find(f => f.id === imageTarget.familyId) : null
  const view = selected ? { familyLabel: selectedFamily.label, presetLabel: selected.label, fileName: imageModelFileName((Object.values(selected.files)[0] || [])[0]?.name || ''), files: Object.entries(selected.files).map(([role, items]) => ({ role, items })), health: { state: imageTarget.health?.state || 'loading', text: imageTarget.health?.state === 'ready_static' ? 'Static checks ready' : imageTarget.health?.state || 'Checking…', title: selected.evidence?.reason || 'Static checks do not prove inference' }, fromLayer: true } : imageModelView(modelCatalog, state, profile)
  if (selected) { specV2 = null; files = null }
  // R2: with render spec v2 the file per role is the artist's choice; the
  // model name carries the file really sent (data-line, tooltip), never as text.
  const chosenMain = files && files.diffusion_model ? imageModelFileName(files.diffusion_model) : view.fileName
  const chosenFull = files && files.diffusion_model ? String(files.diffusion_model) : `${view.fileName}.safetensors`
  const line = `${view.familyLabel} · ${view.presetLabel} · ${chosenMain}`
  const defaults = specV2 ? ((specV2.profiles[profile] || specV2.profiles.turbo) || {}).files || {} : {}
  const fileRoles = specV2 ? Object.keys(defaults) : []
  const rows = imageFamilyRows(modelCatalog)
  const currentFamily = imageTarget?.familyId || IMAGE_PRESENTATION.family.id
  const hState = view.health.state
  const canRecheck = (hState === 'unchecked' || hState === 'unknown') && state !== 'loading'
  const dotTitle = canRecheck ? `${view.health.title} · Recheck` : view.health.title
  useEffect(() => {
    if (open !== 'family') return undefined  // the popover floats; the files panel is in the flow and stays
    const away = event => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen('') }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [open])
  useEffect(() => { if (open === 'files' && specV2 && onLoadFiles && !liveFiles) onLoadFiles(false) }, [open, Boolean(specV2)])
  useEffect(() => onOpenModelPicker(() => { setRecents(imageModelRecents()); setOpen('family') }), []) // w27-model: Ctrl+K Choose model…
  useEffect(() => { if (open === 'family' && showUnavailable) void downloads.loadPlan() }, [open, showUnavailable])
  const presetLabel = id => {
    const variant = imageModelVariant(modelCatalog, IMAGE_PRESENTATION.family.id, id)
    const preset = variant ? variant.presets.find(item => item.id === id) || variant.presets[0] : null
    return preset ? preset.label : IMAGE_MODEL_FALLBACK[id].label
  }
  const presetTitle = id => {
    const v = imagePresetValues(modelCatalog, id, null)
    return [v.steps !== undefined ? `${v.steps} steps` : '', v.cfg !== undefined ? `CFG ${Number(v.cfg).toFixed(1)}` : '', v.sampler || '', v.scheduler || ''].filter(Boolean).join(' · ')
  }
  const pick = row => {
    setRecents(imagePickFamily(imageTarget, row.id)) // w27-model HER-013: the same pick as Hermes' set_model
    setOpen(''); setQuery('')
  }
  const q = query.trim().toLowerCase()
  const hit = row => !q || `${row.label} ${row.variants}`.toLowerCase().includes(q)
  const rank = row => { const i = recents.indexOf(row.id); return i < 0 ? 99 : i }
  const runnable = rows.filter(row => row.runnable && hit(row)).sort((a, b) => rank(a) - rank(b))
  const unavailable = rows.filter(row => !row.runnable && hit(row))
  const missingList = [...new Set(rows.flatMap(row => row.missing))]
  const option = row => {
    const button = familyOption(row)
    const info = row.runnable ? null : familyDownload(downloads, row.id)
    return info ? jsxs('div', { className: 'fim-model-row', 'data-family': row.id, children: [button, jsx(ModelDownloadButton, { info, familyLabel: row.label, onOpen: () => setDownloading(row.id) }, 'dl')] }, row.id) : button
  }
  const familyOption = row => jsxs('button', {
    type: 'button', role: 'option', className: 'fim-model-opt', 'data-testid': 'fim-family-option', 'data-family': row.id, 'data-runnable': row.runnable ? 'true' : 'false',
    'aria-selected': row.id === currentFamily, 'aria-pressed': row.id === currentFamily, disabled: !row.runnable,
    title: row.runnable ? `${row.label} · ${row.variants}${row.note ? ` · ${row.note}` : ''}${row.missing.length ? ` · missing: ${row.missing.join(', ')}` : ''}` : `${row.label} cannot be picked: ${row.reason}${row.missing.length && !row.reason.startsWith('Missing model files') ? ` · Missing: ${row.missing.join(', ')}` : ''}`, 'data-reason': row.runnable ? undefined : row.reason,
    onClick: () => pick(row),
    children: [
      // Entry item 1: the family name only (no badge, no generic icon).
      jsx('span', { className: 'fim-model-opt-n', children: row.label }, 'n'),
      // w6-gptimage: a subscription row says when its account is not connected.
      imageProviderGroup(modelCatalog, row.id) && !imageProviderGroup(modelCatalog, row.id).connected ? jsx('span', { className: 'fim-model-opt-v', 'data-testid': 'fim-model-opt-state', children: 'Not connected' }, 's') : null,
      row.id === currentFamily ? jsx(FwIcon, { name: 'check', className: 'fim-model-on' }, 'c') : null
    ]
  }, row.id)
  const live = liveFiles && liveFiles.roles ? liveFiles.roles : null
  const fq = fileQuery.trim().toLowerCase()
  return jsxs('section', { ref: rootRef, className: 'fim-model', 'data-testid': 'fim-model', 'data-source': view.fromLayer ? 'catalog' : 'local', onKeyDown: event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen('') } }, children: [
    jsxs('div', { className: 'fim-model-top', children: [
      jsxs('button', { type: 'button', className: 'fim-model-fam fw-select', 'data-testid': 'fim-family', 'aria-haspopup': 'listbox', 'aria-expanded': open === 'family', onClick: () => { if (open !== 'family') setRecents(imageModelRecents()); setOpen(open === 'family' ? '' : 'family') }, children: [
        jsx('span', { className: 'fim-model-name', 'data-testid': 'fim-model-line', 'data-line': line, title: `${view.familyLabel} · ${view.presetLabel} · model file ${chosenFull}`, children: view.familyLabel }, 'l'),
        jsx(FwIcon, { name: 'chev', className: 'fim-chev' }, 'c')
      ] }, 'fam'),
      canRecheck
        ? jsx('button', { type: 'button', className: 'fim-model-dot', 'data-testid': 'fim-health', 'data-state': hState, title: dotTitle, 'aria-label': `${view.health.text} · Recheck`, onClick: onRecheck, children: jsx('span', { 'data-testid': 'fim-health-recheck', 'aria-hidden': 'true' }) }, 'dot')
        : jsx('span', { className: 'fim-model-dot', 'data-testid': 'fim-health', 'data-state': hState, title: dotTitle, role: hState === 'ready' ? undefined : 'img', 'aria-label': hState === 'ready' ? undefined : view.health.text }, 'dot'),
      jsx('div', { className: 'fim-model-chips fw-seg', role: 'group', 'aria-label': 'Preset', 'data-testid': 'fim-presets', children: selected ? selectedFamily.variants.filter(v => v.suite_targets?.length).map(v => jsx('button', { type: 'button', className: 'fim-model-chip fw-seg-b', 'data-preset': v.id, 'aria-pressed': selected.id === v.id, onClick: () => imageTarget.select(selectedFamily.id, v.id), children: v.label }, v.id)) : IMAGE_PRESET_IDS.map(id =>
        jsx('button', { type: 'button', className: 'fim-model-chip fw-seg-b', 'aria-pressed': profile === id, 'data-preset': id, title: presetTitle(id), onClick: () => onPreset(id), children: presetLabel(id) }, id)) }, 'chips'),
      jsx(FwButton, { icon: 'layers', className: 'fim-model-files-btn', 'data-testid': 'fim-model-file-toggle', 'aria-expanded': open === 'files', 'aria-label': 'Model files', title: 'Model files', onClick: () => setOpen(open === 'files' ? '' : 'files') }, 'files')
    ] }, 'top'),
    hState === 'missing'
      ? jsx('p', { className: 'fim-model-health', 'data-testid': 'fim-health-row', role: 'alert', title: view.health.title, children: view.health.text }, 'health')
      : null,
    open === 'family'
      ? jsxs('div', { className: 'fim-model-pop', 'data-testid': 'fim-family-list', role: 'dialog', 'aria-label': 'Models', children: [
          rows.length ? jsxs('label', { className: 'fim-model-search', children: [
            jsx(FwIcon, { name: 'search' }, 'i'),
            jsx('input', { type: 'search', className: 'fw-input', 'data-testid': 'fim-model-search', 'aria-label': 'Search models', placeholder: 'Search models', autoFocus: true, value: query, onChange: event => setQuery(event.target.value) }, 'q')
          ] }, 'search') : null,
          rows.length
            ? jsx('div', { className: 'fim-model-opts', role: 'listbox', 'aria-label': 'Models', children: runnable.length ? imageGroupedOptions(modelCatalog, runnable, option) : jsx('p', { className: 'fim-model-note', 'data-testid': 'fim-model-none', children: 'No match' }, 'none') }, 'opts')
            : jsx('p', { className: 'fim-model-note', 'data-testid': 'fim-family-fallback', title: state === 'loading' ? undefined : 'The running Suite has no model list', children: state === 'loading' ? 'Loading…' : IMAGE_MODEL_FALLBACK.family.label }, 'none'),
          unavailable.length ? jsx('div', { className: 'fim-model-more', children: [
            jsxs('button', { type: 'button', className: 'fim-model-more-h', 'data-testid': 'fim-model-unavailable', 'aria-expanded': showUnavailable, onClick: () => setShowUnavailable(!showUnavailable), children: [
              jsx(FwIcon, { name: showUnavailable ? 'chev' : 'chev-r' }, 'c'), jsx('span', { children: `Not available (${unavailable.length})` }, 't')
            ] }, 'h')
          ] }, 'more') : null,
          // Carry-over: "Copy file list" lives inside the expanded Not available list.
          unavailable.length && showUnavailable ? jsxs('div', { className: 'fim-model-more-b', children: [
            jsx('div', { className: 'fim-model-opts is-off', role: 'listbox', 'aria-label': 'Not available', children: imageGroupedOptions(modelCatalog, unavailable, option) }, 'off'),
            missingList.length ? jsx(FwButton, { variant: 'ghost', className: 'fim-model-copy', 'data-testid': 'fim-model-copy-files', title: missingList.join('\n'), onClick: () => { try { navigator.clipboard.writeText(missingList.join('\n')) } catch { /* clipboard refused */ } }, children: 'Copy file list' }, 'copy') : null
          ] }, 'offb') : null
        ] }, 'fam-panel')
      : null,
    downloading ? jsx(ModelDownloadDialog, { familyId: downloading, familyLabel: (rows.find(row => row.id === downloading) || {}).label || downloading, downloads, onClose: () => setDownloading('') }, 'dl-dialog') : null,
    open === 'files' && specV2 && onChooseFile
      ? jsxs('div', { className: 'fim-model-panel', 'data-testid': 'fim-model-files', 'data-mode': 'choose', 'data-live': liveFiles ? liveFiles.state || 'loading' : 'off', children: [
          jsxs('div', { className: 'fim-model-ftools', children: [
            jsx('input', { type: 'search', className: 'fw-input', 'data-testid': 'fim-model-file-search', 'aria-label': 'Filter files', placeholder: 'Filter files', value: fileQuery, onChange: event => setFileQuery(event.target.value) }, 'q'),
            jsx(FwButton, { icon: 'restore', 'data-testid': 'fim-model-files-refresh', 'data-state': liveFiles ? liveFiles.state || 'loading' : 'off', 'aria-label': 'Refresh file list', title: liveFiles && liveFiles.state === 'unreachable' ? 'Image engine not reachable · Refresh' : 'Refresh file list', disabled: !onLoadFiles || Boolean(liveFiles && liveFiles.loading), onClick: () => onLoadFiles(true) }, 'r')
          ] }, 'tools'),
          ...fileRoles.map(role => {
            const offered = Array.isArray(specV2.files[role]) ? specV2.files[role] : []
            const known = new Set(offered.map(item => item.name))
            const current = files ? files[role] : defaults[role]
            const extra = (live && Array.isArray(live[role]) ? live[role] : []).filter(item => !known.has(item.name)).map(item => ({ name: item.name, installed: true, custom: true }))
            // w24-models: a chosen file the engine does not list stays the choice and shows as missing (ComfyUI keeps
            // a saved workflow's model name in its loader); it is never swapped for another file.
            const absent = current && !known.has(current) && live && !extra.some(item => item.name === current) ? [{ name: current, installed: false, custom: true }] : []
            const all = [...offered, ...extra, ...absent].filter(item => item.name === current || !fq || item.name.toLowerCase().includes(fq))
            const label = imageFileRoleLabel(role)
            return jsxs('div', { className: 'fim-model-role', 'data-role': role, children: [
              jsx('span', { className: 'fw-lbl', children: label }, 'k'),
              jsx('div', { className: 'fw-pctl', children: jsx('select', { className: 'fw-select', 'data-testid': 'fim-model-file-select', 'data-role': role, 'aria-label': `${label} file`, title: current, value: current, onChange: event => onChooseFile(profile, role, event.target.value === defaults[role] ? null : event.target.value), children: all.map(item =>
                jsx('option', { 'data-testid': 'fim-model-file', 'data-file': item.name, 'data-present': String(Boolean(item.installed)), 'data-custom': item.custom ? 'true' : undefined, value: item.name, disabled: !item.installed, title: item.installed ? item.name : `${item.name} · missing`, children: `${imageModelFileName(item.name)}${item.name === defaults[role] ? ' · default' : item.installed ? '' : ' · missing'}` }, item.name)) }) }, 'c')
            ] }, role)
          })
        ] }, 'files-panel')
      : open === 'files'
      ? jsxs('div', { className: 'fim-model-panel', 'data-testid': 'fim-model-files', 'data-mode': 'list', children: [
          ...view.files.map(entry => jsxs('div', { className: 'fim-model-role', 'data-role': entry.role, children: [
            jsx('span', { className: 'fim-model-k', children: imageFileRoleLabel(entry.role) }, 'k'),
            ...entry.items.map(item => jsxs('span', { className: 'fim-model-file', 'data-testid': 'fim-model-file', 'data-file': item.name, 'data-present': item.present === null ? 'unknown' : String(item.present), children: [
              jsx('span', { className: 'fim-model-glyph', 'aria-hidden': 'true', children: item.present === null ? '○' : item.present ? '✓' : '✕' }, 'g'),
              jsx('span', { className: 'fim-model-fname', title: item.name, children: imageModelFileName(item.name) }, 'n'),
              jsx('span', { className: 'fim-model-fstate', children: item.present === null ? 'Not checked' : item.present ? 'Present' : 'Missing' }, 's')
            ] }, item.name))
          ] }, entry.role)),
        ] }, 'files-panel')
      : null
  ] })
}

// A result's own recorded settings, said once: only the fields that differ
// from what the controls hold now (the controls already show the rest).
const fimSpecDiff = (spec, current) => {
  if (!spec) return null
  if (spec.controls) {
    if (spec.target_id !== current.target_id) return [spec.target_id];
    return Object.entries(spec.controls).filter(([id, value]) => current.controls?.[id] !== value).map(([id, value]) => `${id.replace(/_/g, ' ')} ${value}`);
  }
  const out = []
  if (spec.profile !== current.profile) out.push(spec.profile === 'raw' ? 'Raw' : 'Turbo')
  if (spec.steps !== current.steps) out.push(`${spec.steps} steps`)
  if (spec.cfg !== current.cfg) out.push(`cfg ${fimNumberText(spec.cfg)}`)
  if (spec.sampler !== current.sampler || spec.scheduler !== current.scheduler) out.push(`${spec.sampler} / ${spec.scheduler}`)
  if (spec.seed !== current.seed) out.push(`seed ${spec.seed}`)
  const loraKey = list => (Array.isArray(list) ? list : []).map(item => `${item.file}@${item.strength}`).sort().join('|')
  if (loraKey(spec.loras) !== loraKey(current.loras)) out.push((spec.loras || []).length ? spec.loras.map(item => `${loraShortName(item.file)} ${fimNumberText(item.strength)}`).join(', ') : 'no LoRA')
  if (spec.profile === 'raw' && String(spec.negative || '') !== String(current.negative || '')) out.push('other negative')
  return out
}
const fimResultLine = (spec, current) => {
  const diff = fimSpecDiff(spec, current)
  if (!diff) return 'settings not recorded'
  return diff.length ? `made with ${diff.join(' · ')}` : ''
}

const fimSpecLine = spec => spec?.controls ? `${spec.target_id} · ${spec.width} × ${spec.height}` : (spec
  ? [spec.profile === 'raw' ? 'Raw' : 'Turbo', `${spec.steps} steps`, `cfg ${fimNumberText(spec.cfg)}`, `seed ${spec.seed}`].join(' · ')
  : 'settings not recorded')

// One Keep toggle for every place a picture can be kept (the result, each
// Vary cell): same look, same states, same words.
// w39-p2-open: a video take or a sound uses the same toggle (onUnkeep: a clip is kept in the marks and can be unkept).
function FimKeepToggle({ keptAs, disabled, busy, onKeep, onUnkeep = null, small = false, testid = 'fim-keep', what = 'picture' }) {
  if (keptAs && onUnkeep) {
    return jsxs('button', { type: 'button', className: cn('fim-keep fw-b is-kept', small && 'is-small'), 'data-testid': testid, 'aria-pressed': 'true', 'aria-keyshortcuts': 'K', title: 'Kept · Unkeep (K)', onClick: event => { if (busy) { event.preventDefault(); return } onUnkeep(event) }, children: [jsx('span', { 'aria-hidden': 'true', children: '★' }, 's'), ' Kept'] })
  }
  if (keptAs) {
    return jsxs('span', { className: cn('fim-keep is-kept', small && 'is-small'), role: 'status', 'data-testid': testid, title: `Kept as “${keptAs}”`, children: [jsx('span', { 'aria-hidden': 'true', children: '★' }, 's'), ' Kept'] })
  }
  // w36-disabled GEM-204: off stays focusable (aria-disabled + guard) and says why.
  const off = disabled || busy
  return jsxs('button', { type: 'button', className: cn('fim-keep fw-b', small && 'is-small'), 'data-testid': testid, 'aria-disabled': off ? 'true' : undefined, onClick: event => { if (off) { event.preventDefault(); return } onKeep(event) }, 'aria-pressed': onUnkeep ? 'false' : undefined, 'aria-keyshortcuts': onUnkeep ? 'K' : undefined, title: busy ? `Keep · Keeping this ${what}` : disabled ? (typeof disabled === 'string' ? `Keep · ${disabled}` : 'Keep · Nothing finished to keep') : onUnkeep ? `Keep this ${what} (K)` : 'Keep this picture in the project', children: [jsx('span', { 'aria-hidden': 'true', children: '☆' }, 's'), busy ? ' Keeping…' : ' Keep'] })
}

// The kept star drawn on a picture: on a dark pill so it reads on any image.
function FimKeptBadge({ className }) {
  return jsx('span', { className: cn('fim-star', className), role: 'img', 'aria-label': 'Kept', title: 'Kept', children: '★' })
}

const fimAutoName = text => {
  let raw = String(text || '').trim()
  // w35-ui-3 (critic run 3 #11): a built JSON caption is never a name; its one-sentence summary is (older runs, no title).
  if (raw.startsWith('{')) { try { const v = JSON.parse(raw); if (v && typeof v.high_level_description === 'string') raw = v.high_level_description } catch { /* plain text */ } }
  const words = raw.split(/\s+/).filter(Boolean)
  let name = ''
  for (const word of words) { if ((name + ' ' + word).trim().length > 48) break; name = (name + ' ' + word).trim() }
  return name || 'Untitled'
}

// "Use as opening frame": one shared path for every entry point (Image stage,
// Image kept rail, Media detail, lightbox). The backend stages the finished
// picture into its prepared cache and answers with a confined local path;
// that path goes to the Shoot workbench through $shootOpeningFrameRequest.
// The prompt is never touched. An older running backend has no such route
// (404 without a job answer): say so instead of failing silently.
const OPENING_FRAME_RESTART = 'Not available in this version'
async function stageOpeningFrame(ownerScope, jobId) {
  let payload
  try {
    payload = await rest('/projects/image-producer/stage-opening-frame', {
      method: 'POST',
      body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_stage_opening_frame', owner_scope: ownerScope, image_producer_job_id: jobId },
      timeoutMs: 60_000
    })
  } catch (error) {
    const text = String((error && error.message) || error || '')
    if (/job_unknown/.test(text)) return { error: 'This picture is not part of the open project.' }
    if ((error && error.statusCode === 404) || /\b404\b/.test(text)) return { error: OPENING_FRAME_RESTART, restart: true }
    return { error: 'The picture could not be prepared for Video' }
  }
  if (!payload || payload.error || typeof payload.path !== 'string' || !payload.path) {
    return { error: (payload && payload.error && payload.error.message) || 'The picture could not be prepared for Video.' }
  }
  return { path: payload.path, width: payload.width, height: payload.height }
}

/** One in-flight guard per surface: a second click while staging is ignored. */
function useOpeningFrameAction(ownerScope, onOpened) {
  const [busyId, setBusyId] = useState('')
  const [issue, setIssue] = useState(null)
  const busyRef = useRef(false)
  const run = useCallback(async ({ jobId, label, previewSrc }) => {
    if (busyRef.current || !jobId || !ownerScope || !rest) return
    busyRef.current = true
    setBusyId(jobId)
    setIssue(null)
    try {
      const staged = await stageOpeningFrame(ownerScope, jobId)
      if (staged.error) { setIssue({ jobId, text: staged.error, restart: Boolean(staged.restart) }); return }
      // The Shoot field previews local paths through the desktop bridge; seed
      // it with the picture this surface already shows.
      if (previewSrc && !thumbCache.get(staged.path)) cacheThumb(staged.path, previewSrc)
      $shootOpeningFrameRequest.set({ path: staged.path, jobId, label: label || '', n: Date.now() })
      if (onOpened) onOpened()
    } finally {
      busyRef.current = false
      setBusyId('')
    }
  }, [ownerScope, onOpened])
  return { run, busyId, issue, clearIssue: () => setIssue(null) }
}

// The settings of a picture, one row per value (Info in the dock).
// One row per value: [label, value, missing file name or null].
const fimDetailCells = rows => rows.flatMap(([k, v, missing]) => [jsx('dt', { children: k }, k + 't'),
  jsxs('dd', { title: missing ? `${missing} · missing` : v, 'data-missing': missing ? 'true' : undefined, children: [v, missing ? jsx('span', { className: 'fw-missing-dot', 'data-testid': 'fim-missing-file', 'data-file': missing, role: 'img', 'aria-label': `${missing} · missing`, title: `${missing} · missing` }, 'm') : null] }, k + 'd')])
// w31-fix4 item 1 (MED-100): a catalog workflow picture's Info is Media's rows (model name, its real controls), never its id.
const fimDetailRows = (spec, missing = []) => spec?.controls ? mediaSettingRows({ kind: 'image', spec, width: null, height: null, modelLabel: '', referenceCount: null, loras: [] }) : (spec ? [
  ['Model', imageProfileLabel(spec.profile)], ['Steps', String(spec.steps)], ['CFG', fimNumberText(spec.cfg)],
  ['Sampler', `${spec.sampler} / ${spec.scheduler}`], ['Seed', String(spec.seed)], ['Size', `${spec.width} × ${spec.height}`],
  // w24-models: the third value names a file this PC cannot load now; the row draws a small marker for it.
  ...(spec.files ? ['diffusion_model', 'text_encoder', 'vae'].filter(role => spec.files[role] && (role === 'diffusion_model' || missing.includes(spec.files[role])))
    .map(role => [role === 'diffusion_model' ? 'Model file' : role === 'vae' ? 'VAE' : 'Text encoder', imageModelFileName(spec.files[role]), missing.includes(spec.files[role]) ? spec.files[role] : null]) : []),
  ['LoRA', (spec.loras || []).length ? spec.loras.map(item => `${loraShortName(item.file)} @ ${fimNumberText(item.strength)}`).join(', ') : 'none'],
  ...(spec.profile === 'raw' ? [['Negative', spec.negative || 'empty']] : [])
] : [['Settings', 'not recorded for this picture']])

// w24-models: the files a stored recipe names that this PC cannot load now (catalog files the catalog marks not
// installed; other files once the engine's list is read and lacks them). History keeps the recipe; this only marks it.
const fimMissingFiles = (spec, specV2, liveFiles) => {
  if (!spec || !spec.files || typeof spec.files !== 'object') return []
  const live = liveFiles && liveFiles.roles ? liveFiles.roles : null
  return Object.entries(spec.files).filter(([role, name]) => {
    const offered = specV2 && Array.isArray(specV2.files?.[role]) ? specV2.files[role].find(item => item.name === name) : null
    if (offered) return offered.installed === false
    return Boolean(live && Array.isArray(live[role]) && !live[role].some(item => item.name === name))
  }).map(([, name]) => name)
}

const FW_DOCK_KEY = 'filmSuite.image.dockTab'
const FW_SEL_OPTS_KEY = 'filmSuite.image.selectionTools'
const FW_SEL_TINT_KEY = 'filmSuite.image.selectionShow'
const FW_QM_KEY = 'filmSuite.image.quickMaskOptions'
const FW_MOD_KEY = 'filmSuite.image.modifyValues'
const FW_SM_KEY = 'filmSuite.image.selectAndMask'
// R1.5 panes: width limits, remembered widths, the collapsed strip.
const FW_INSP_KEY = 'filmSuite.image.inspectorWidth'
const FW_DOCK_W_KEY = 'filmSuite.image.dockWidth'
const FW_DOCK_OPEN_KEY = 'filmSuite.image.dockOpen'

export { FW_DOCK_KEY, FW_DOCK_OPEN_KEY, FW_DOCK_W_KEY, FW_INSP_KEY, FW_MOD_KEY, FW_QM_KEY, FW_SEL_OPTS_KEY, FW_SEL_TINT_KEY, FW_SM_KEY, FimKeepToggle, FimKeptBadge, FimModelHeader, OPENING_FRAME_RESTART, fimAutoName, fimDetailCells, fimDetailRows, fimMissingFiles, fimResultLine, fimSpecDiff, fimSpecLine, stageOpeningFrame, useOpeningFrameAction };
