// Migrated declarations: original text and comments preserved.
import { EmptyWell } from "../../shared/ui/components/empty-well.js";
import { currentGenerationCatalog } from "../../catalog/descriptors.js";
import { historicalModelDisplayName } from "../../catalog/legacy-state-migration.js";
import { imageProfileLabel } from "../../catalog/image-presentation.js";
import { shrinkPicture } from "../../image/kept/kept-thumb-limit.js";
import { loraShortName } from "../../image/vary/vary-max-cells.js";
import { FILM_SUITE_MEDIA_POLL_MS, FILM_SUITE_THUMB_PX, epochMs } from "../../page/jobs/film-suite-path.js";
import { MediaFilmAdd } from "../../project/film-add/film-add-key.js";
import { rest } from "../../shared/api/runtime.js";
import { $keptImageJobs, $mediaFeedStale } from "../../shared/api/state.js";
import { takeThumbOr } from "../../shared/api/take-thumb.js";
import { fimNumberText } from "../../shared/ui/primitives/slider.js";
import { mediaStreamUrl } from "../../shared/ui/thumbnails/media-stream-url.js";
import { ID } from "../../shared/util/constants.js";
import { desktopShell } from "../../shared/util/paths/is-url.js";
import { useEffect, useState } from "../../shared/util/react.js";
import { shootWorkState } from "../../shoot/workbench.js";
import { cn, relativeTime, useQuery, useValue } from "@hermes/plugin-sdk";
import { usePluginEvent, usePollInterval } from "../../shared/api/plugin-events.js";
import { jsx, jsxs } from "react/jsx-runtime";
import { FwIcon } from "../../shared/ui/icons.js";
import { SoundPlay, SoundWave, generatedSoundPath, soundClock, useSoundPlaying } from "../view/media-sound.js";


// --- Media feed (POST /media/feed): what this scope has made, both modules --
// One read-only list: published Image results (kept or not, with the prompt
// and render spec the ledger recorded) and the project's finished Shoot clips.
// No local path ever reaches the renderer through it; pictures and posters
// are read through their own owner-checked routes.

function normalizeMediaItem(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.item_id !== 'string') return null
  // kind audio: a finished generated sound (a take whose file is a sound file, lane fs-msnd).
  const kind = raw.kind === 'video' ? 'video' : raw.kind === 'image' ? 'image' : raw.kind === 'audio' ? 'audio' : null
  if (!kind) return null
  const spec = raw.render_spec && typeof raw.render_spec === 'object' ? raw.render_spec : null
  return {
    id: raw.item_id,
    kind,
    module: kind === 'image' ? 'image' : 'shoot',
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : kind === 'video' ? 'Video' : kind === 'audio' ? 'Sound' : 'Untitled',
    prompt: typeof raw.prompt === 'string' ? raw.prompt : '',
    spec,
    settings: raw.settings && typeof raw.settings === 'object' ? raw.settings : {},
    width: Number.isInteger(raw.width) ? raw.width : null,
    height: Number.isInteger(raw.height) ? raw.height : null,
    targetId: typeof raw.target_id === 'string' ? raw.target_id : '',
    finishedAt: epochMs(raw.finished_at),
    kept: raw.kept === true,
    keptName: typeof raw.kept_name === 'string' ? raw.kept_name : '',
    keptAt: epochMs(raw.kept_at),
    // The artist's marks (POST /media/marks/*), merged in by the feed.
    rating: Number.isInteger(raw.rating) && raw.rating >= 0 && raw.rating <= 5 ? raw.rating : 0,
    rejected: raw.rejected === true,
    tags: Array.isArray(raw.tags) ? raw.tags.filter(tag => typeof tag === 'string') : [],
    // Lane w25-cutfix: the bytes an imported picture was made from (one tile with a folder copy of the same file).
    contentSha: typeof raw.source_sha256 === 'string' && /^[0-9a-f]{64}$/.test(raw.source_sha256) ? raw.source_sha256 : '',
    // w31-fix4 item 1 (MED-100): a catalog workflow picture's model in the artist's words, its references and LoRAs.
    modelLabel: typeof raw.model_label === 'string' && raw.model_label.trim() ? raw.model_label.trim() : '',
    referenceCount: Number.isInteger(raw.reference_count) ? raw.reference_count : null,
    loras: Array.isArray(raw.loras) ? raw.loras.filter(l => l && typeof l.file === 'string') : [],
    // w36-media (GEM-231): who made it (the job's author note); Hermes' work carries the one shared mark.
    by: raw.by === 'hermes' ? 'hermes' : 'artist'
  }
}

// Weg A1 event mode: media.changed re-reads at once; this is the safety net.
const FILM_SUITE_MEDIA_SAFETY_MS = 60_000
function useMediaFeed(ownerScope, { visible = true } = {}) {
  const every = usePollInterval(FILM_SUITE_MEDIA_POLL_MS, FILM_SUITE_MEDIA_SAFETY_MS, { visible })
  const query = useQuery({
    queryKey: [ID, 'film-suite', 'media', ownerScope],
    queryFn: async () => {
      const payload = await rest('/media/feed', {
        method: 'POST',
        body: { schema: 'studio.media-feed/1', owner_scope: ownerScope },
        timeoutMs: 30_000
      })
      if (!payload || payload.error || !Array.isArray(payload.items)) {
        throw new Error((payload && payload.error && payload.error.message) || 'The media list is unavailable.')
      }
      return {
        items: payload.items.map(normalizeMediaItem).filter(Boolean),
        sources: payload.sources && typeof payload.sources === 'object' ? payload.sources : {}
      }
    },
    refetchInterval: every == null ? false : every,
    enabled: Boolean(rest)
  })
  usePluginEvent('media.changed', payload => {
    if (payload.owner_scope && payload.owner_scope !== ownerScope) return
    void query.refetch()
  })
  // A picture finished or was kept here: read again now, not at the next poll.
  const stale = useValue($mediaFeedStale)
  const refetch = query.refetch
  useEffect(() => { if (stale) void refetch() }, [stale])
  // Kept state the Image module just wrote wins over a feed that has not
  // caught up yet, so a star never lags the Keep toggle.
  const liveKept = useValue($keptImageJobs) || {}
  const items = (query.data ? query.data.items : []).map(item =>
    !item.kept && liveKept[item.id] ? { ...item, kept: true, keptName: liveKept[item.id] } : item
  )
  return { query, items, sources: query.data ? query.data.sources : null }
}

const mediaThumbQuery = (ownerScope, item) => ({
  queryKey: [ID, 'film-suite', 'thumb', ownerScope, item.id],
  // The backend's kept preview first (a few KB); without one, the take's own read below as before. A tile that goes
  // away aborts the signal: a pending preview is not asked for again and the take's own read does not start.
  queryFn: ({ signal } = {}) => takeThumbOr(rest, ownerScope, item.id, FILM_SUITE_THUMB_PX, async () => {
    if (item.kind === 'video') {
      const payload = await rest('/media/feed/poster', {
        method: 'POST',
        body: { schema: 'studio.media-feed/1', kind: 'media_feed_poster', owner_scope: ownerScope, studio_job_id: item.id },
        timeoutMs: 60_000
      })
      if (!payload || payload.error || typeof payload.data_base64 !== 'string') throw new Error('unavailable')
      return `data:${payload.mime_type || 'image/jpeg'};base64,${payload.data_base64}`
    }
    const payload = await rest('/projects/image-producer/picture', {
      method: 'POST',
      body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_picture', owner_scope: ownerScope, image_producer_job_id: item.id },
      timeoutMs: 60_000
    })
    if (!payload || payload.error || typeof payload.data_base64 !== 'string') throw new Error('unavailable')
    return shrinkPicture(`data:${payload.mime_type || 'image/png'};base64,${payload.data_base64}`, FILM_SUITE_THUMB_PX)
  }, signal),
  staleTime: Infinity,
  retry: 1,
  enabled: Boolean(rest)
})

function FilmSuiteThumb({ ownerScope, item, className = 'fsp-thumb-img' }) {
  if (item.kind === 'audio' && item.source === 'file') return jsx(SoundWave, { source: item.itemId || item.path ? { item_id: item.itemId || undefined, path: item.path } : null })
  if (item.kind === 'audio') return jsx(SoundWave, { source: { owner_scope: ownerScope, studio_job_id: item.id } })
  return jsx(FilmSuitePictureThumb, { ownerScope, item, className })
}
function FilmSuitePictureThumb({ ownerScope, item, className }) {
  const thumb = useQuery(mediaThumbQuery(ownerScope, item))
  if (thumb.data) return jsx('img', { src: thumb.data, alt: item.label, draggable: false, className })
  return jsx('span', { className: 'fsp-thumb-empty', children: thumb.isError ? (item.kind === 'video' ? 'No poster' : 'Unavailable') : '…' })
}

// The whole picture, for the detail preview and Compare.
function useFullPicture(ownerScope, item) {
  return useQuery({
    queryKey: [ID, 'film-suite', 'picture', ownerScope, item ? item.id : ''],
    queryFn: async () => {
      const payload = await rest('/projects/image-producer/picture', {
        method: 'POST',
        body: { schema: 'studio.image-producer-operation/1', kind: 'image_producer_picture', owner_scope: ownerScope, image_producer_job_id: item.id },
        timeoutMs: 60_000
      })
      if (!payload || payload.error || typeof payload.data_base64 !== 'string') throw new Error((payload && payload.error && payload.error.message) || 'The picture could not be loaded.')
      return { src: `data:${payload.mime_type || 'image/png'};base64,${payload.data_base64}`, width: payload.width, height: payload.height }
    },
    staleTime: Infinity,
    gcTime: 60_000,
    retry: 1,
    enabled: Boolean(rest && item && item.kind === 'image')
  })
}

// Model ids stay in payloads; the artist reads the model's name.
// A sound model is named only when the catalog knows it (never the video fallback word).
const soundModelName = targetId => { const target = currentGenerationCatalog().find(entry => entry.id === targetId); return (target && (target.media_label || target.display_label)) || '' }
function modelDisplayName(targetId) {
  const target = currentGenerationCatalog().find(target => target.id === targetId)
  return target?.media_label || target?.display_label || historicalModelDisplayName(targetId)
}

// --- Media screen ----------------------------------------------------------

const MEDIA_FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'image', label: 'Picture', test: item => item.kind === 'image' },
  { id: 'video', label: 'Video', test: item => item.kind === 'video' },
  { id: 'kept', label: 'Kept ★', test: item => item.kept },
  // Job-tile filters: they match no finished result; the chips count tiles.
  { id: 'progress', label: 'Running', test: () => false },
  { id: 'failed', label: 'Failed', test: () => false },
  // Files in the folders the artist approved (not takes); shown once a folder exists.
  { id: 'files', label: 'Your folders', test: () => false }
]
const MEDIA_FILTER_KEY = 'filmSuite.media.filter'
const MEDIA_SORT_KEY = 'filmSuite.media.sort'
const MEDIA_VIDEO_SETTING_LABELS = { duration_seconds: 'Duration', seed: 'Seed', aspect_ratio: 'Aspect', resolution: 'Resolution', fps: 'FPS', audio: 'Audio', generate_audio: 'Audio', grounding: 'Grounding', version: 'Version' }

// w31-fix4 item 1 (P1 MED-100): a picture from a catalog workflow (render spec studio.image-workflow-settings/1: P-H3-Image,
// Ideogram 4, Qwen-Image …) carries its own controls, never Krea's profile/steps/cfg. Its rows name the model it was made
// with (the backend's model_label, the Jobs row's words; else the catalog name of its target_id, like a video) and the
// controls it really had, in the descriptor's words. Reference: Lightroom's Metadata panel / Resolve's clip attributes
// list only the fields the source carries; nothing is shown as "undefined" and no other model is ever named.
const WORKFLOW_SPEC = 'studio.image-workflow-settings/1'
const WORKFLOW_ROW_LABELS = [['seed', 'Seed'], ['steps', 'Steps'], ['cfg', 'CFG'], ['sampler', 'Sampler'], ['scheduler', 'Schedule'], ['denoise', 'Denoise'],
  ['aspect_ratio', 'Format'], ['megapixels', 'Megapixels'], ['lora_strength', 'LoRA strength'], ['mu', 'Schedule mu'], ['std', 'Schedule std'],
  ['prompt_enhancer', 'Enhance prompt'], ['reference_resolution', 'Reference size'], ['negative', 'Negative'],
  // w46-c (MOD-056): MiniMax-H3-Image's recipe controls, in the descriptor's words.
  ['switch_at', 'Switch at'], ['lcm_noise', 'LCM start'], ['lcm_noise_end', 'LCM end'], ['second_pass_start', 'Pass 2 from']]
const isWorkflowSpec = spec => Boolean(spec && spec.schema === WORKFLOW_SPEC && spec.controls && typeof spec.controls === 'object')
const workflowModelName = item => item.modelLabel || (item.spec && item.spec.target_id ? modelDisplayNameKnown(item.spec.target_id) : '') || modelDisplayNameKnown(item.targetId)
// The catalog's name only; never the video fallback word for a picture.
const modelDisplayNameKnown = targetId => { const target = currentGenerationCatalog().find(entry => entry.id === targetId); return (target && (target.media_label || target.display_label)) || '' }
const workflowValue = (key, value) => typeof value === 'boolean' ? (value ? 'on' : 'off') : typeof value === 'number' ? (key === 'megapixels' ? `${fimNumberText(value)} MP` : fimNumberText(value)) : String(value)
function workflowSettingRows(item) {
  const spec = item.spec, c = spec.controls
  const rows = [['Model', workflowModelName(item) || 'not recorded']]
  for (const [key, label] of WORKFLOW_ROW_LABELS) {
    const value = c[key]
    if (value === undefined || value === null || (key === 'negative' && value === '')) continue
    if (key === 'scheduler' && c.sampler !== undefined) continue // shown with the sampler
    // The second pass runs only above 16 MP (h3_image_workflow_adapter ONE_PASS_MP); a one-pass picture shows no such row.
    if (key === 'second_pass_start' && !(Number(c.megapixels) > 16)) continue
    // w46-c (MOD-056): a split recipe (Switch at) reads as its passes, "3 er_sde + 3 LCM", in place of the bare sampler.
    if (key === 'sampler' && Number.isInteger(c.switch_at) && Number.isInteger(c.steps) && c.switch_at > 0 && c.switch_at < c.steps) { rows.push(['Passes', `${c.switch_at} ${value} + ${c.steps - c.switch_at} LCM`]); continue }
    rows.push([label, key === 'sampler' && c.scheduler !== undefined ? `${value} / ${c.scheduler}` : workflowValue(key, value)])
  }
  const w = item.width || spec.width, h = item.height || spec.height
  if (w && h) rows.push(['Size', `${w} × ${h}`])
  if (item.loras.length) rows.push(['LoRA', item.loras.map(l => `${loraShortName(l.file)} @ ${fimNumberText(Number(l.strength))}`).join(', ')])
  if (item.referenceCount) rows.push(['References', String(item.referenceCount)])
  return rows
}

function mediaSettingRows(item) {
  if (item.kind === 'image') {
    const spec = item.spec
    if (!spec) return [['Settings', 'not recorded for this picture']]
    if (isWorkflowSpec(spec)) return workflowSettingRows(item)
    return [
      ['Model', imageProfileLabel(spec.profile)], ['Steps', String(spec.steps)], ['CFG', fimNumberText(spec.cfg)],
      ['Sampler', `${spec.sampler} / ${spec.scheduler}`], ['Seed', String(spec.seed)],
      ['Size', item.width && item.height ? `${item.width} × ${item.height}` : `${spec.width} × ${spec.height}`],
      ['LoRA', (spec.loras || []).length ? spec.loras.map(lora => `${loraShortName(lora.file)} @ ${fimNumberText(lora.strength)}`).join(', ') : 'none'],
      ...(spec.profile === 'raw' ? [['Negative', spec.negative || 'empty']] : [])
    ]
  }
  const rows = [['Model', modelDisplayName(item.targetId) || 'not recorded']]
  for (const [key, value] of Object.entries(item.settings)) {
    const label = MEDIA_VIDEO_SETTING_LABELS[key] || key
    const text = key === 'duration_seconds' ? `${fimNumberText(value)} s` : typeof value === 'boolean' ? (value ? 'on' : 'off') : typeof value === 'number' ? fimNumberText(value) : String(value)
    rows.push([label, text])
  }
  return rows
}

const mediaWhen = (item, now) => (item.finishedAt ? relativeTime(item.finishedAt, now) : item.keptAt ? `kept ${relativeTime(item.keptAt, now)}` : 'time not recorded')

// A finished clip plays from the file the Shoot workspace already knows
// (its ledger id is the same); the feed itself never carries a path.
const localClipPath = item => {
  if (!item || item.kind !== 'video' || !desktopShell()) return ''
  const jobs = Array.isArray(shootWorkState.jobs) ? shootWorkState.jobs : []
  const hit = jobs.find(job => job && job.id === item.id && job.savedPath)
  return hit ? hit.savedPath : ''
}

const MEDIA_SIZE_KEY = 'filmSuite.media.size'
const MEDIA_SIZES = [
  { id: 's', label: 'S', title: 'Small tiles' },
  { id: 'm', label: 'M', title: 'Medium tiles' },
  { id: 'l', label: 'L', title: 'Large tiles' }
]
const MEDIA_SORTS = [
  { id: 'newest', label: 'Newest' },
  { id: 'kept', label: 'Kept first' }
]

// The second caption line: what tells three takes of one prompt apart.
function mediaSubline(item) {
  if (item.kind === 'image') {
    const spec = item.spec
    if (isWorkflowSpec(spec)) return [workflowModelName(item), typeof spec.controls.steps === 'number' ? `${spec.controls.steps} steps` : '', Number.isSafeInteger(spec.controls.seed) ? `seed ${spec.controls.seed}` : ''].filter(Boolean).join(' · ') || 'settings not recorded'
    return spec ? [imageProfileLabel(spec.profile), `CFG ${fimNumberText(spec.cfg)}`, `seed ${spec.seed}`].join(' · ') : 'settings not recorded'
  }
  const duration = item.settings.duration_seconds
  const seed = item.settings.seed
  if (item.kind === 'audio') return ['Sound', soundClock(Number(duration)), soundModelName(item.targetId), typeof seed === 'number' && Number.isFinite(seed) ? `seed ${seed}` : ''].filter(Boolean).join(' · ')
  return [
    typeof duration === 'number' && Number.isFinite(duration) ? `${fimNumberText(duration)} s` : '',
    modelDisplayName(item.targetId) || 'video',
    typeof seed === 'number' && Number.isFinite(seed) ? `seed ${seed}` : ''
  ].filter(Boolean).join(' · ')
}

// w36-media (HANDWRITING 7): the tile's one sub line, the same grammar for every item: "Type · source", the source
// being the model that made it (Picture · Krea 2, Video · MiniMax H3) or, for a file (imported or in a folder), its
// format (Picture · PNG, Video · MP4), as a folder file's line reads. No seed, path, size or time on a tile.
const MEDIA_TYPE_WORD = { image: 'Picture', video: 'Video', audio: 'Sound' }
const mediaFormat = name => { const m = /\.([A-Za-z0-9]{1,5})$/.exec(String(name || '')); return m ? m[1].toUpperCase() : '' }
function mediaSource(item) {
  if (item.targetId === 'filmsuite-import-v1') return mediaFormat(item.label) || 'File'
  if (item.kind === 'image') return (isWorkflowSpec(item.spec) ? workflowModelName(item) : item.spec ? imageProfileLabel(item.spec.profile) : item.modelLabel) || 'Generated'
  return (item.kind === 'audio' ? soundModelName(item.targetId) : modelDisplayName(item.targetId)) || 'Generated'
}
const mediaTileLine = item => `${MEDIA_TYPE_WORD[item.kind] || 'Item'} · ${mediaSource(item)}`

// A short heading for the detail panel; the prompt has its own block.
function mediaHeading(item, now) {
  const model = item.kind === 'image' ? (isWorkflowSpec(item.spec) ? workflowModelName(item) : item.spec ? imageProfileLabel(item.spec.profile) : '') : item.kind === 'audio' ? soundModelName(item.targetId) : modelDisplayName(item.targetId)
  return [item.kind === 'video' ? 'Video' : item.kind === 'audio' ? 'Sound' : 'Picture', model, mediaWhen(item, now)].filter(Boolean).join(' · ')
}

// Keep / Kept (★). A picture keeps through Image; a clip keeps in the marks
// (onClipKeep) and toggles back with the same control and the same key (K).
// w15-shell MED-051: icons = the large view's ghost icon button (star; filled once kept); the words stay for screen readers.
function MediaKeep({ item, busy, onKeep, onClipKeep = null, testid = 'media-keep', icons = false }) {
  if (icons) {
    const kept = Boolean(item.kept), clip = item.kind !== 'image'
    if (clip && !onClipKeep) return null
    const words = kept ? 'Kept' : busy ? 'Keeping…' : 'Keep'
    const title = clip ? (kept ? 'Unkeep (K)' : `Keep this ${item.kind === 'audio' ? 'sound' : 'video'} (K)`) : kept ? `Kept${item.keptName ? ` as “${item.keptName}”` : ''}` : 'Keep in the project (K)'
    const body = [jsx(FwIcon, { name: 'flag', className: kept ? 'is-filled' : '' }, 'i'), jsx('span', { className: 'fw-sr', children: words }, 't')]
    if (kept && !clip) return jsxs('span', { className: 'fw-btn fw-btn-ghost fw-btn-icon fsp-lb-act is-kept', role: 'status', 'data-testid': testid, title, children: body })
    return jsxs('button', { type: 'button', className: 'fw-btn fw-btn-ghost fw-btn-icon fsp-lb-act' + (kept ? ' is-kept' : ''), 'data-testid': testid, 'aria-pressed': kept, 'aria-label': words, disabled: !clip && busy, title, onClick: clip ? () => onClipKeep(!kept) : onKeep, children: body })
  }
  // w36-media approval 2: Keep is the flag everywhere (tile, sidebar, this button); the star only rates.
  const flag = jsx(FwIcon, { name: 'flag', className: item.kept ? 'is-filled' : '' }, 'f')
  if (item.kind !== 'image') {
    if (!onClipKeep) return null
    return jsxs('button', { type: 'button', className: cn('fsp-m-keep fw-btn fw-btn-secondary fw-b', item.kept && 'is-kept is-toggle'), 'data-testid': testid, 'aria-pressed': Boolean(item.kept), onClick: () => onClipKeep(!item.kept),
      title: item.kept ? 'Unkeep (K)' : `Keep this ${item.kind === 'audio' ? 'sound' : 'video'} (K)`, children: [flag, item.kept ? 'Kept' : 'Keep'] })
  }
  if (item.kept) {
    return jsxs('span', { className: 'fsp-m-keep fw-btn fw-btn-secondary is-kept', role: 'status', 'data-testid': testid, title: `Kept${item.keptName ? ` as “${item.keptName}”` : ''}`, children: [flag, 'Kept'] })
  }
  return jsxs('button', { type: 'button', className: 'fsp-m-keep fw-btn fw-btn-secondary fw-b', 'data-testid': testid, 'aria-pressed': false, disabled: busy, onClick: onKeep, title: 'Keep this picture in the project (K)', children: [flag, busy ? 'Keeping…' : 'Keep'] })
}

// Real clipboard write; a refusal is said, not swallowed.
function MediaCopyPrompt({ text }) {
  const [state, setState] = useState({ kind: '', message: '' })
  useEffect(() => {
    if (!state.kind) return undefined
    const timer = setTimeout(() => setState({ kind: '', message: '' }), state.kind === 'ok' ? 2000 : 6000)
    return () => clearTimeout(timer)
  }, [state])
  const copy = async () => {
    try {
      const clip = typeof navigator !== 'undefined' ? navigator.clipboard : null
      if (!clip || typeof clip.writeText !== 'function') throw new Error('the clipboard is not available here')
      await clip.writeText(text)
      setState({ kind: 'ok', message: 'Copied' })
    } catch (error) {
      setState({ kind: 'fail', message: `Copy failed: ${String((error && error.message) || error)}` })
    }
  }
  return jsxs('span', { className: 'fsp-m-copy', children: [
    state.kind ? jsx('span', { className: cn('fsp-m-copied', state.kind === 'fail' && 'is-error'), role: 'status', 'data-testid': 'media-copy-status', children: state.message }, 's') : null,
    jsx('button', { type: 'button', className: 'fsp-m-btn is-small fw-b', 'data-testid': 'media-copy-prompt', onClick: copy, title: 'Copy the full prompt to the clipboard', children: 'Copy prompt' }, 'b')
  ] })
}

function FilmSuiteMediaPreview({ ownerScope, item }) {
  if (item.kind === 'audio') return jsx(GeneratedSoundPreview, { ownerScope, item })
  return jsx(FilmSuiteMediaPicture, { ownerScope, item })
}
function GeneratedSoundPreview({ ownerScope, item }) {
  const playing = useSoundPlaying()
  return jsxs('div', { className: 'fsp-m-poster fsp-snd-prev', 'data-testid': 'media-sound-preview', children: [
    jsx(SoundWave, { source: { owner_scope: ownerScope, studio_job_id: item.id }, progress: playing.id === item.id ? playing.at : 0, testid: 'media-sound-wave-detail' }, 'w'),
    jsx(SoundPlay, { id: item.id, path: generatedSoundPath(item), name: item.label, testid: 'media-sound-play-detail', className: 'is-big' }, 'p')
  ] })
}
function FilmSuiteMediaPicture({ ownerScope, item }) {
  const picture = useFullPicture(ownerScope, item)
  const thumb = useQuery(mediaThumbQuery(ownerScope, item))
  if (item.kind === 'image') {
    if (picture.data) return jsx('img', { src: picture.data.src, alt: item.label, draggable: false })
    if (thumb.data) return jsx('img', { src: thumb.data, alt: item.label, draggable: false })
    return jsx('span', { className: 'fsp-thumb-empty', children: picture.isError ? 'Picture unavailable' : 'Loading…' })
  }
  const clip = localClipPath(item)
  if (clip) {
    return jsx('video', { src: mediaStreamUrl(clip), poster: thumb.data || undefined, controls: true, playsInline: true, preload: 'metadata', 'data-testid': 'media-video', 'aria-label': item.label })
  }
  return jsxs('div', { className: 'fsp-m-poster', 'data-testid': 'media-video-poster', children: [
    thumb.data ? jsx('img', { src: thumb.data, alt: item.label, draggable: false }, 'i') : jsx('span', { className: 'fsp-thumb-empty', children: thumb.isError ? 'No poster frame' : 'Loading…' }, 'e'),
    jsx('span', { className: 'fsp-m-poster-note', children: 'Poster frame · plays in Video' }, 'n')
  ] })
}

// w36-media (handwriting 18): "Use these settings" only where settings were recorded, never for an imported picture.
const mediaCanUse = item => item.kind === 'image' && item.targetId !== 'filmsuite-import-v1' && Boolean(item.spec || item.prompt.trim())

function MediaDetail({ ownerScope, item, now, busy, onKeep, onUseSettings, onOpenShoot, onOpenLarge, onClose, openingFrame = null, marks = null, onClipKeep = null, extra = null, emptyAction = null }) {
  if (!item) {
    // Nothing selected: the shared quiet well (DESIGN.md Shared components 11, w33-design), no status sentence (GEM-001).
    return jsx(EmptyWell, { as: 'aside', className: 'fsp-m-detail is-empty', testid: 'media-detail', 'aria-label': 'Details', icon: 'image', action: emptyAction })
  }
  const canUse = mediaCanUse(item)
  const heading = mediaHeading(item, now)
  const kept = item.kept && item.keptName
  return jsxs('aside', { className: 'fsp-m-detail', 'data-testid': 'media-detail', 'data-kind': item.kind, 'aria-label': 'Details', children: [
    jsxs('div', { className: 'fsp-m-dhead', children: [
      jsx('div', { className: cn('fsp-m-prev', item.kind === 'video' && 'is-video'), 'data-testid': 'media-preview', children: jsx(FilmSuiteMediaPreview, { ownerScope, item }) }, 'p'),
      jsxs('div', { className: 'fsp-m-dtitle', children: [
        jsx('h3', { className: 'fsp-m-title select-text', 'data-testid': 'media-title', title: kept ? item.keptName : heading, children: kept ? item.keptName : heading }, 't'),
        kept ? jsx('span', { className: 'fsp-m-meta', children: heading }, 'm') : null
      ] }, 'tt'),
      onClose ? jsx('button', { type: 'button', className: 'fsp-m-close fw-b', 'data-testid': 'media-detail-close', 'aria-label': 'Close details', title: 'Close details', onClick: onClose, children: '✕' }, 'x') : null
    ] }, 'head'),
    jsxs('section', { className: 'fsp-m-pblock', 'data-testid': 'media-prompt-block', 'aria-label': 'Prompt', children: [
      jsxs('div', { className: 'fsp-m-phead', children: [
        jsx('span', { className: 'fsp-m-dlabel', children: 'Prompt' }, 'l'),
        jsx('span', { className: 'fsp-spacer' }, 'g'),
        item.prompt ? jsx(MediaCopyPrompt, { text: item.prompt }, 'c') : null
      ] }, 'h'),
      jsx('p', { className: cn('fsp-m-prompt select-text', !item.prompt && 'is-missing'), 'data-testid': 'media-prompt', children: item.prompt || 'Prompt not recorded.' }, 'pr')
    ] }, 'prompt'),
    jsxs('section', { className: 'fsp-m-sblock', 'aria-label': 'Settings', children: [
      jsx('span', { className: 'fsp-m-dlabel', children: 'Settings' }, 'l'),
      jsx('dl', { className: 'fsp-m-kv select-text', 'data-testid': 'media-settings', children: mediaSettingRows(item).flatMap(([k, v]) => [jsx('dt', { children: k }, k + 't'), jsx('dd', { children: v }, k + 'd')]) }, 'kv')
    ] }, 'settings'),
    marks,
    jsxs('div', { className: 'fsp-m-actions', 'data-testid': 'media-actions', children: [
      canUse
        ? jsx('button', { type: 'button', className: 'fsp-m-btn is-primary fw-b', 'data-testid': 'media-use-settings', title: 'Load prompt, seed, sampling and LoRAs into Image', onClick: () => onUseSettings(item), children: 'Use these settings' }, 'u')
        : null,
      jsx(MediaKeep, { item, busy, onKeep: () => onKeep([item]), onClipKeep }, 'k'),
      onOpenLarge ? jsx('button', { type: 'button', className: 'fsp-m-btn fw-b', 'data-testid': 'media-open-large', title: 'Large view (← → results)', onClick: onOpenLarge, children: 'Open large' }, 'ol') : null,
      item.kind === 'video'
        ? jsx('button', { type: 'button', className: 'fsp-m-btn is-primary fw-b', 'data-testid': 'media-open-shoot', title: 'Show this take in Video', onClick: () => onOpenShoot(item), children: 'Open in Video' }, 'o')
        : null,
      jsx(MediaOpeningFrame, { ownerScope, item, openingFrame, testid: 'media-opening-frame' }, 'of')
    ] }, 'a'),
    jsx(MediaFilmAdd, { ownerScope, item }, 'film'),
    // Control layers of this result (lane fs-ctrl): Extract and the layers grouped under it.
    extra,
    openingFrame && openingFrame.issue && openingFrame.issue.jobId === item.id
      ? jsx('p', { className: 'fsp-m-hint is-error', role: 'alert', 'data-testid': 'media-opening-frame-issue', children: openingFrame.issue.text }, 'ofi')
      : null
  ] })
}

// "Use as opening frame" in Media: only for a picture the Image producer made
// (an image job id) whose picture actually loads - never a dead button.
const MEDIA_IMAGE_JOB_RE = /^imgjob_[0-9a-f]{32}$/
function MediaOpeningFrame({ ownerScope, item, openingFrame, testid, onBefore, icons = false }) {
  const offered = Boolean(openingFrame && openingFrame.ownerScope && item && item.kind === 'image' && MEDIA_IMAGE_JOB_RE.test(item.id))
  const picture = useFullPicture(ownerScope, offered ? item : null)
  if (!offered || picture.isError) return null
  const busy = openingFrame.busyId === item.id
  const words = busy ? 'Preparing…' : 'Use in Video'
  return jsxs('button', {
    type: 'button', className: icons ? 'fw-btn fw-btn-ghost fw-btn-icon fsp-lb-act' : 'fsp-m-btn fw-b', 'data-testid': testid, disabled: Boolean(openingFrame.busyId) || !picture.data,
    title: 'Open in Video (prompt kept)', 'aria-label': icons ? words : undefined,
    onClick: () => { if (onBefore) onBefore(); void openingFrame.run({ jobId: item.id, label: item.keptName || item.label, previewSrc: picture.data ? picture.data.src : '' }) },
    children: icons ? [jsx(FwIcon, { name: 'video' }, 'i'), jsx('span', { className: 'fw-sr', children: words }, 't')] : [words]
  })
}

export { MEDIA_TYPE_WORD, mediaCanUse, mediaSource, mediaTileLine, FilmSuiteMediaPreview, FilmSuiteThumb, MEDIA_FILTERS, MEDIA_FILTER_KEY, MEDIA_IMAGE_JOB_RE, MEDIA_SIZES, MEDIA_SIZE_KEY, MEDIA_SORTS, MEDIA_SORT_KEY, MEDIA_VIDEO_SETTING_LABELS, MediaCopyPrompt, MediaDetail, MediaKeep, MediaOpeningFrame, localClipPath, mediaHeading, mediaSettingRows, mediaSubline, mediaThumbQuery, mediaWhen, modelDisplayName, normalizeMediaItem, useFullPicture, useMediaFeed };
